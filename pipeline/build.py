"""看板数据管线：抓取 → 计算 → 生成 assets/js/live.js。

用法（在项目根目录）：
    uv run python pipeline/build.py            # 20 小时内抓过的数据直接用缓存
    uv run python pipeline/build.py --refresh  # 全部重新抓取

数据全部来自免费公开接口（经 AkShare 取新浪、腾讯、东方财富、中证指数公司的数据，
以及 Hacker News 和几个公开 RSS）。口径见《看板修改方案》第三节：
    - 指数：成分取自 pipeline/indices.json（研报明确列出的相关标的），等权，基日 2026-01-02 = 100，
      上市满 20 个交易日后纳入
    - 事件回溯：超额收益 = 个股收益 − 基准收益；海外事件对 A 股和港股取下一交易日
"""
from __future__ import annotations

import argparse
import datetime as dt
import inspect
import bisect
import hashlib
import json
import os
import pathlib
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import warnings
import xml.etree.ElementTree as ET

import pandas as pd

warnings.filterwarnings("ignore")
import akshare as ak  # noqa: E402

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import ifind  # noqa: E402
import iwencai  # noqa: E402
import scan  # noqa: E402

ROOT = pathlib.Path(__file__).resolve().parent.parent
HERE = ROOT / "pipeline"
CACHE = HERE / "cache"
CACHE.mkdir(exist_ok=True)

START = "20230701"          # 指数基日前要有 60 个交易日算流动性；最早的回溯事件是 2024-02
INDEX_BASE = "2023-12-29"   # 指数基日，基点 1000（见 universe.json 的 rule）
INDEX_POINT = 1000.0
BASE = f"{dt.date.today().year - 1}-12-31"   # “年初至今”的起点：上年最后一个交易日（不晚于该日）
TODAY = dt.date.today().strftime("%Y%m%d")
PAUSE = 0.7                 # 每次请求后的停顿，避免触发限流
ISSUES: list[str] = []      # 取数失败或降级的记录，写进输出文件，页面上能看到
REFRESH = False

BENCH = {
    "A股": {"name": "中证全指", "code": "000985"},
    "港股": {"name": "恒生指数", "code": "HSI"},
    "美股": {"name": "标普 500", "code": ".INX"},
}
OFFICIAL = [
    {"key": "H30590", "name": "中证机器人指数", "publisher": "中证指数公司"},
    {"key": "930901", "name": "中证动漫游戏指数", "publisher": "中证指数公司"},
    {"key": "930851", "name": "中证云计算与大数据主题指数", "publisher": "中证指数公司"},
]
THEMES = ["世界模型", "物理AI", "机器人"]
POOL_CFG = json.loads((HERE / "pool.json").read_text(encoding="utf-8")) if (HERE / "pool.json").exists() else None   # 分析师整理的股票池


def _env() -> dict:
    """读取 pipeline/.env（不进仓库）里的配置，环境变量优先。"""
    cfg = {}
    f = HERE / ".env"
    if f.exists():
        for line in f.read_text(encoding="utf-8").splitlines():
            if "=" in line and not line.strip().startswith("#"):
                k, v = line.split("=", 1)
                cfg[k.strip()] = v.strip()
    cfg.update({k: v for k, v in os.environ.items() if k.startswith(("DASHSCOPE_", "LLM_", "IWENCAI_"))})
    return cfg


ENV = _env()
LLM_KEY = ENV.get("DASHSCOPE_API_KEY", "")
LLM_BASE = ENV.get("LLM_BASE_URL", "https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1")   # 阿里云百炼 Token Plan
LLM_MODEL = ENV.get("LLM_MODEL", "qwen3.6-flash")
LLM_STATE = {"ok": False, "model": LLM_MODEL, "note": "未配置密钥" if not LLM_KEY else ""}
IW_OK = iwencai.configure(ENV, CACHE)
MARKETS = ["全球", "美股", "港股", "A股"]


# ───────────────────────── 取数 ─────────────────────────
def call(fname: str, **kw):
    fn = getattr(ak, fname)
    ok = set(inspect.signature(fn).parameters)
    return fn(**{k: v for k, v in kw.items() if k in ok})


COLS = {"日期": "date", "收盘": "close", "最高": "high", "最低": "low", "开盘": "open", "成交量": "volume", "最新值": "close", "最新价": "close", "今开": "open"}


def norm(df: pd.DataFrame) -> pd.DataFrame:
    df = df.rename(columns=COLS)
    df["date"] = pd.to_datetime(df["date"]).dt.strftime("%Y-%m-%d")
    keep = [c for c in ["date", "open", "high", "low", "close", "volume"] if c in df.columns]
    df = df[keep].copy()
    for c in keep[1:]:
        df[c] = pd.to_numeric(df[c], errors="coerce")
    df = df.dropna(subset=["close"]).drop_duplicates("date").sort_values("date")
    return df[df["date"] >= f"{START[:4]}-{START[4:6]}-{START[6:]}"].reset_index(drop=True)


def cached(key: str, fetchers, max_age_h: float = 20) -> pd.DataFrame | None:
    f = CACHE / f"{key}.csv"
    max_age_h = float(os.environ.get("PAI_PX_MAX_AGE_H", max_age_h))   # 每日任务设为 2 小时：早上取美股收盘、下午取 A 股和港股收盘
    if f.exists() and not REFRESH and time.time() - f.stat().st_mtime < max_age_h * 3600:
        return pd.read_csv(f, dtype={"date": str})
    err = ""
    for name, fn in fetchers:
        try:
            df = norm(fn())
            if len(df) < 5:
                raise ValueError("返回行数过少")
            df.to_csv(f, index=False)
            time.sleep(PAUSE)
            return df
        except Exception as e:  # 换下一个数据源
            err = f"{name}: {type(e).__name__}: {str(e)[:60]}"
            time.sleep(PAUSE)
    if f.exists():
        ISSUES.append(f"{key} 本次取数失败，沿用旧缓存（{err}）")
        return pd.read_csv(f, dtype={"date": str})
    ISSUES.append(f"{key} 取数失败（{err}）")
    return None


def stock_px(market: str, code: str) -> pd.DataFrame | None:
    if market == "A股":
        pre = ("bj" if code[:2] in ("92", "43", "83", "87") else "sh" if code[0] in "69" else "sz") + code
        fetchers = [
            ("新浪", lambda: call("stock_zh_a_hist_sina", symbol=pre, start_date=START, end_date=TODAY, adjust="qfq")),
            ("腾讯", lambda: call("stock_zh_a_hist_tx", symbol=pre, start_date=START, end_date=TODAY, adjust="qfq")),
            ("东方财富", lambda: call("stock_zh_a_hist_em", symbol=code, period="daily", start_date=START, end_date=TODAY, adjust="qfq")),
        ]
    elif market == "港股":
        fetchers = [
            ("新浪", lambda: call("stock_hk_hist_sina", symbol=code, adjust="qfq")),
            ("东方财富", lambda: call("stock_hk_hist_em", symbol=code, period="daily", start_date=START, end_date=TODAY, adjust="qfq")),
        ]
    else:
        fetchers = [("新浪", lambda: call("stock_us_hist_sina", symbol=code, adjust="qfq"))]
    return cached(f"px3_{market}_{code}", fetchers)   # px3：去掉了旧的 2023-11 截断，从 START 起取数


def index_px(code: str) -> pd.DataFrame | None:
    if code == ".INX":
        return cached("idx_INX", [("新浪", lambda: call("index_us_daily_sina", symbol=".INX"))])
    if code == "HSI":
        return cached("idx_HSI", [
            ("新浪", lambda: call("stock_hk_hist_sina", symbol="HSI")),
            ("东方财富", lambda: call("index_global_hist_em", symbol="恒生指数")),
        ])
    return cached(f"idx_{code}", [("中证指数公司", lambda: call("index_hist_csindex", symbol=code, start_date=START, end_date=TODAY))])


def http_json(url: str, timeout: int = 15):
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (dashboard data job)"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"))


def http_text(url: str, timeout: int = 15) -> str:
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (dashboard data job)"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read().decode("utf-8", errors="ignore")


# ───────────────────────── 计算 ─────────────────────────
def r1(x, d: int = 1):
    return None if x is None or pd.isna(x) else round(float(x), d)


def returns(df: pd.DataFrame) -> pd.Series:
    s = df.set_index("date")["close"]
    return s.pct_change()


def ytd_slice(s: pd.Series) -> pd.Series:
    """从上年最后一个交易日起的序列（该股上市晚于此则从上市日起）。"""
    before = s[s.index <= BASE]
    start = before.index[-1] if len(before) else s.index[0]
    return s[s.index >= start]


def level_from_close(df: pd.DataFrame) -> pd.Series:
    s = ytd_slice(df.set_index("date")["close"])
    return s / s.iloc[0] * 100 if len(s) else s


def capped_weights(caps: dict, cap: float = 0.10) -> dict:
    """按市值算权重，单只不超过 cap；成分不足 1/cap 只时上限放宽到 1/n（即等权）。"""
    if not caps:
        return {}
    cap = max(cap, 1 / len(caps))
    w = {k: v / sum(caps.values()) for k, v in caps.items()}
    fixed: set = set()
    for _ in range(len(w)):
        over = [k for k in w if k not in fixed and w[k] > cap + 1e-12]
        if not over:
            break
        fixed.update(over)
        rest = [k for k in w if k not in fixed]
        free = 1 - cap * len(fixed)
        tot = sum(caps[k] for k in rest)
        w = {k: (cap if k in fixed else (caps[k] / tot * free if tot else 0)) for k in w}
    return w


def rebalance_dates(cal: list[str]) -> list[str]:
    """基日，以及之后每年 6 月、12 月的最后一个交易日。"""
    out = [d for d in cal if d >= INDEX_BASE][:1]
    for i, d in enumerate(cal[:-1]):
        if d > INDEX_BASE and d[5:7] in ("06", "12") and cal[i + 1][5:7] != d[5:7]:
            out.append(d)
    return out


def cap_index(members: list[dict], px: dict, caps_now: dict, market: str, liq: float) -> dict:
    """市值加权指数。每个调整日按当时的流动性和上市时间筛选成分，按（现价市值 × 当时价格 / 现价）估算当时市值，
    权重上限 10%，此后权重随价格漂移，到下一个调整日再重置。返回点位序列、当前成分权重和历次调整记录。"""
    closes, turn = {}, {}
    for m in members:
        df = px.get(m["id"])
        if df is None or len(df) < 2:
            continue
        s_ = df.set_index("date")
        closes[m["id"]] = s_["close"]
        turn[m["id"]] = (s_["close"] * s_["volume"]) if "volume" in s_ else None
    if not closes:
        return {"levels": pd.Series(dtype=float), "weights": {}, "rebal": []}
    P = pd.DataFrame(closes).sort_index()
    cal = [d for d in P.index if d >= P.index[0]]
    rdates = rebalance_dates(cal)
    if not rdates:
        return {"levels": pd.Series(dtype=float), "weights": {}, "rebal": []}
    Pf = P.ffill()
    med_cap = float(pd.Series([v for v in caps_now.values() if v]).median()) if any(caps_now.values()) else 1.0
    levels, rebal, weights = {}, [], {}
    level = INDEX_POINT
    started = False   # 第一次有 ≥3 只合格成分的调整日才开始计算，起点 1000
    last_elig: set = set()
    for k, r in enumerate(rdates):
        end = rdates[k + 1] if k + 1 < len(rdates) else cal[-1]
        elig = {}
        for sid in P.columns:
            hist = P[sid].loc[:r].dropna()
            if len(hist) < 60 or pd.isna(P[sid].get(r)):
                continue          # 上市不满 60 个交易日，或调整日停牌
            t = turn[sid]
            avg_turn = float(t.loc[:r].dropna().iloc[-60:].mean()) if t is not None else None
            if avg_turn is not None and avg_turn < liq:
                continue          # 流动性不达标
            last = P[sid].dropna()
            cap_r = (caps_now.get(sid) or med_cap) * float(P[sid][r]) / float(last.iloc[-1])
            elig[sid] = cap_r
        w = capped_weights(elig)
        last_elig = set(w)
        rebal.append({"d": r, "n": len(w)})
        seg = Pf.loc[r:end]
        if len(w) < 3:
            if started:   # 中途合格成分不足 3 只：这一期点位保持不变
                for d in seg.index:
                    levels[d] = level
            continue
        started = True
        h = {sid: w[sid] / float(Pf[sid][r]) for sid in w}
        val = sum(h[sid] * seg[sid] for sid in w)
        for d, v in val.items():
            levels[d] = level * float(v)
        level = levels[end]
        weights = {sid: float(h[sid] * Pf[sid][end] / val[end]) for sid in w}
    if not levels:   # 从未有过 ≥3 只合格成分
        return {"levels": pd.Series(dtype=float), "weights": weights, "rebal": rebal, "elig": last_elig}
    lv = pd.Series(levels, dtype=float).sort_index()
    return {"levels": lv[lv.index >= INDEX_BASE], "weights": weights, "rebal": rebal, "elig": last_elig}


def stat(series: pd.Series) -> dict:
    """一条点位序列的最新值与区间涨跌。"""
    series = series.dropna()
    last = series.iloc[-1]
    def chg(n):
        return r1((last / series.iloc[-1 - n] - 1) * 100, 2) if len(series) > n else None
    y = ytd_slice(series)
    return {"level": r1(last, 1), "day": chg(1), "m1": chg(21), "ytd": r1((last / y.iloc[0] - 1) * 100, 2), "asOf": series.index[-1],
            "since": r1((last / series.iloc[0] - 1) * 100, 1)}


def member_stat(df: pd.DataFrame) -> dict:
    """成分股自身的涨跌：年初至今从基日（或上市日）起算。"""
    c = df.set_index("date")["close"]
    ytd = ytd_slice(c)
    res = {"day": r1((c.iloc[-1] / c.iloc[-2] - 1) * 100, 2), "m1": r1((c.iloc[-1] / c.iloc[-22] - 1) * 100, 1) if len(c) > 21 else None,
           "ytd": r1((ytd.iloc[-1] / ytd.iloc[0] - 1) * 100, 1) if len(ytd) > 1 else None, "since": ""}
    if c.index[0] > BASE:
        res["since"] = c.index[0]  # 今年才上市，“年初至今”从上市首日起算
    return res


def trading_idx(dates: list[str], d: str, strictly_after: bool) -> int | None:
    for i, x in enumerate(dates):
        if (x > d) if strictly_after else (x >= d):
            return i
    return None


def event_cell(df: pd.DataFrame, bench: pd.DataFrame | None, market: str, ev: dict) -> dict | None:
    dates = df["date"].tolist()
    overseas = ev["origin"] == "海外"
    after = overseas and (market != "美股" or ev.get("after", False))
    i0 = trading_idx(dates, ev["d"], strictly_after=after)
    if i0 is None or i0 < 20:
        return None  # 未上市，或上市不足 20 个交易日
    close = df["close"].to_numpy()
    rs = pd.Series(close).pct_change().to_numpy()
    if bench is not None:
        b = bench.set_index("date")["close"].reindex(dates).ffill()
        rb = b.pct_change().fillna(0).to_numpy()
    else:
        rb = rs * 0
    def cum(a: int, b_: int):
        """区间 [a, b_] 的累计超额收益（%），两边各自复利后相减。"""
        if b_ >= len(dates):
            return None
        s = b_stock = 1.0
        for k in range(a, b_ + 1):
            s *= 1 + rs[k]
            b_stock *= 1 + rb[k]
        return (s - b_stock) * 100
    path = []
    for k in range(-5, 21):
        j = i0 + k
        if j >= len(dates):
            break
        if k < 0:  # 事件前：相对 T-1 收盘倒推
            s = bb = 1.0
            for q in range(j + 1, i0):
                s *= 1 + rs[q]
                bb *= 1 + rb[q]
            path.append(r1((1 / s - 1 / bb) * 100, 1))
        else:
            path.append(r1(cum(i0, j), 1))
    vol = None
    if "volume" in df.columns:
        v = df["volume"].to_numpy()
        base = pd.Series(v[i0 - 20:i0]).mean()
        if base and base > 0 and not pd.isna(v[i0]):
            vol = r1(v[i0] / base, 1)
    flag = ""
    if market == "A股" and {"high", "low"} <= set(df.columns):
        if df["high"].iloc[i0] == df["low"].iloc[i0] and abs(rs[i0]) > 0.045:
            flag = "一字板"
    # 显著性：当日超额收益除以事件前 60 个交易日超额收益的标准差
    ex = pd.Series(rs[max(1, i0 - 60):i0] - rb[max(1, i0 - 60):i0]).dropna()
    sd = ex.std() if len(ex) >= 20 else None
    z = r1((rs[i0] - rb[i0]) / sd, 2) if sd and sd > 0 and not pd.isna(rs[i0]) else None
    return {"t0": dates[i0], "d1": r1(cum(i0, i0)), "d5": r1(cum(i0, i0 + 4)), "d20": r1(cum(i0, i0 + 19)),
            "raw": r1(rs[i0] * 100), "vol": vol, "z": z, "flag": flag, "path": path}


# ───────────────────────── 新闻与舆情 ─────────────────────────
KEY_CN = re.compile(r"物理\s?AI|世界模型|具身|人形机器人|机器人|智驾|自动驾驶|仿真|数字孪生|激光雷达|灵巧手|Genie|Cosmos|Optimus|FSD")
KEY_EN = re.compile(r"world model|physical ai|embodied|humanoid|robot|cosmos|genie|autonomous|simulation|isaac|omniverse", re.I)
# 标题里出现这些海外公司、人物或国家时，新闻归为“海外”
OVERSEAS = re.compile(r"英伟达|NVIDIA|黄仁勋|特斯拉|Tesla|马斯克|Optimus|xAI|谷歌|Google|DeepMind|Gemini|Waymo|Meta|扎克伯格|微软|Microsoft|"
                      r"亚马逊|Amazon|苹果|Apple|OpenAI|奥特曼|Anthropic|Figure|波士顿动力|Boston Dynamics|Agility|Apptronik|Physical Intelligence|"
                      r"Skild|三星|Samsung|索尼|Sony|丰田|Toyota|现代汽车|Hyundai|高通|Qualcomm|英特尔|Intel|AMD|软银|SoftBank|Uber|"
                      r"美国|日本|韩国|欧洲|欧盟|英国|德国|法国|印度|硅谷")
# 海外科技巨头的 AI、芯片、算力动态（日报“海外行业要闻”的主要来源），标题里同时出现公司和 AI 相关词才收
KEY_AI = re.compile(r"AI|人工智能|大模型|模型|芯片|GPU|算力|智能体|Agent|数据中心|机器人|自动驾驶|Robotaxi|智驾")


def news_hit(text: str, title: str) -> bool:
    return bool(KEY_CN.search(text) or (OVERSEAS.search(title) and KEY_AI.search(title)))


TAGS = [
    ("资本", re.compile(r"融资|收购|并购|上市|IPO|定增|募资|估值|acqui|funding|raises", re.I)),
    ("市场", re.compile(r"涨停|跌停|股价|涨超|跌超|走强|拉升|概念股|异动|板块|领涨")),
    ("产品", re.compile(r"发布|推出|开源|上线|量产|推送|交付|订单|中标|launch|release|introduc|announc|unveil", re.I)),
]


def tag_of(title: str) -> str:
    for name, pat in TAGS:
        if pat.search(title):
            return name
    return "动态"


LLM_PROMPT = """下面是一组新闻或帖子标题。请逐条标注，只输出 JSON，格式为
{"items":[{"id":序号,"rel":true或false,"tag":"产品|资本|市场|政策|动态","sent":"正面|中性|负面","cat":true或false,"zh":"中文翻译"}]}

字段含义：
- rel：是否与物理AI、世界模型、具身智能、机器人或智能驾驶直接相关。
- tag：产品 = 发布、开源、量产、交付、订单；资本 = 融资、并购、上市；市场 = 股价与板块表现；政策 = 监管与产业政策；其余为动态。
- sent：对相关行业或公司是利好（正面）、利空（负面）还是中性。
- cat：是否可能成为股价催化，例如重要新品发布、重大订单、并购融资、政策落地。
- zh：标题是英文时给出简洁的中文翻译；标题本身是中文时填空字符串。

标题：
"""


CAL_HINT = re.compile(r"\d{1,2}月\d{1,2}日|\d{1,2}月[上中下]旬|将于|定档|即将(?:召开|举办|举行|发布|亮相|开幕)|下周|明日|明天|"
                      r"next week|later this month|upcoming|(?:on|this|next) (?:mon|tues|wednes|thurs|fri|satur|sun)day", re.I)
CAL_TYPES = ["模型发布", "产品发布", "开源发布", "车端量产或推送", "行业大会", "融资并购", "IPO", "政策", "演示与赛事", "财报"]
CAL_PROMPT = """下面是一组新闻标题，今天是 {today}。找出其中预告了未来日期将要发生的事件，只要与物理AI、机器人、智能驾驶、AI 大模型或算力相关的
（发布会、行业大会、新品或模型发布、量产交付、财报、政策会议、上市等）。只输出 JSON：
{{"items":[{{"id":序号,"date":"YYYY-MM-DD","precise":true或false,"title":"简洁的事件名称","co":"发起方简称","type":"{types}","region":"国内或海外"}}]}}
规则：没有明确未来日期的标题不要输出；日期早于今天的不要输出；只知道月份或旬的，date 填该段的中间一天、precise 填 false；同一事件只输出一次。

标题：
"""


def llm_calendar(titles: list[str], today: str) -> list[dict]:
    """从新闻标题里抽取未来日程。按标题缓存（cache/llm_cal.json）；抽到的日程累积在 cache/cal_auto.json，日期过去 14 天后清掉。"""
    cache_f, keep_f = CACHE / "llm_cal.json", CACHE / "cal_auto.json"
    store = json.loads(cache_f.read_text(encoding="utf-8")) if cache_f.exists() else {}
    kept = json.loads(keep_f.read_text(encoding="utf-8")) if keep_f.exists() else {}
    todo = [t for t in dict.fromkeys(titles) if t not in store and CAL_HINT.search(t)]
    if LLM_KEY and todo:
        try:
            for i in range(0, len(todo), 30):
                batch = todo[i:i + 30]
                body = {"model": LLM_MODEL, "temperature": 0, "response_format": {"type": "json_object"}, "enable_thinking": False,
                        "messages": [{"role": "system", "content": "你是严谨的财经日程整理员，只输出 JSON。"},
                                     {"role": "user", "content": CAL_PROMPT.format(today=today, types="|".join(CAL_TYPES)) + "\n".join(f"{k + 1}. {t}" for k, t in enumerate(batch))}]}
                req = urllib.request.Request(LLM_BASE.rstrip("/") + "/chat/completions", data=json.dumps(body).encode("utf-8"),
                                             headers={"Authorization": "Bearer " + LLM_KEY, "Content-Type": "application/json"})
                with urllib.request.urlopen(req, timeout=120) as r:
                    content = json.loads(r.read().decode("utf-8"))["choices"][0]["message"]["content"]
                m = re.search(r"\{.*\}", content, re.S)
                got = {k: [] for k in batch}
                for it in json.loads(m.group(0) if m else content).get("items", []):
                    k = int(it.get("id", 0)) - 1
                    d = str(it.get("date", ""))
                    if 0 <= k < len(batch) and re.fullmatch(r"\d{4}-\d{2}-\d{2}", d) and it.get("type") in CAL_TYPES:
                        got[batch[k]].append({"when": d, "precise": bool(it.get("precise")), "title": str(it.get("title", ""))[:60],
                                              "co": str(it.get("co", "") or "其他")[:20], "type": it["type"], "region": "海外" if it.get("region") == "海外" else "国内"})
                store.update(got)
            cache_f.write_text(json.dumps(store, ensure_ascii=False), encoding="utf-8")
        except Exception as e:
            ISSUES.append(f"新闻日程抽取未生效（{type(e).__name__}）")
    for t in titles:
        for it in store.get(t, []):
            if it["when"] > today:
                kept.setdefault(it["co"] + "|" + it["when"], dict(it, news=t, seen=today))
    kept = {k: v for k, v in kept.items() if (dt.date.fromisoformat(v["when"]) - dt.date.fromisoformat(today)).days >= -14}
    keep_f.write_text(json.dumps(kept, ensure_ascii=False), encoding="utf-8")
    return list(kept.values())


def llm_annotate(titles: list[str]) -> dict[str, dict]:
    """用大模型给标题打标签。已标注过的标题走缓存；接口不可用时返回已有缓存，调用方退回关键词规则。"""
    cache_f = CACHE / "llm.json"
    store = json.loads(cache_f.read_text(encoding="utf-8")) if cache_f.exists() else {}
    todo = [t for t in dict.fromkeys(titles) if t not in store]
    if not LLM_KEY:
        return store
    if not todo:
        LLM_STATE["ok"] = True
        return store
    try:
        for i in range(0, len(todo), 30):
            batch = todo[i:i + 30]
            body = {
                "model": LLM_MODEL, "temperature": 0, "response_format": {"type": "json_object"}, "enable_thinking": False,   # 标注不需要推理过程
                "messages": [
                    {"role": "system", "content": "你是严谨的财经新闻标注员，只输出 JSON。"},
                    {"role": "user", "content": LLM_PROMPT + "\n".join(f"{k + 1}. {t}" for k, t in enumerate(batch))},
                ],
            }
            req = urllib.request.Request(LLM_BASE.rstrip("/") + "/chat/completions", data=json.dumps(body).encode("utf-8"),
                                         headers={"Authorization": "Bearer " + LLM_KEY, "Content-Type": "application/json"})
            with urllib.request.urlopen(req, timeout=120) as r:
                content = json.loads(r.read().decode("utf-8"))["choices"][0]["message"]["content"]
            m = re.search(r"\{.*\}", content, re.S)  # 有的模型会在 JSON 外包一层代码块
            for it in json.loads(m.group(0) if m else content).get("items", []):
                k = int(it.get("id", 0)) - 1
                if 0 <= k < len(batch):
                    store[batch[k]] = {
                        "rel": bool(it.get("rel", True)),
                        "tag": it.get("tag") if it.get("tag") in ("产品", "资本", "市场", "政策", "动态") else "动态",
                        "sent": it.get("sent") if it.get("sent") in ("正面", "中性", "负面") else "中性",
                        "cat": bool(it.get("cat", False)),
                        "zh": str(it.get("zh") or "")[:120],
                    }
            cache_f.write_text(json.dumps(store, ensure_ascii=False), encoding="utf-8")
        LLM_STATE["ok"] = True
    except urllib.error.HTTPError as e:
        detail = ""
        try:
            detail = json.loads(e.read().decode("utf-8")).get("error", {}).get("message", "")
        except Exception:
            pass
        LLM_STATE["note"] = f"接口返回 {e.code}：{detail[:60]}"
        ISSUES.append(f"大模型标注未生效（{LLM_STATE['note']}），新闻类别退回关键词规则，情绪倾向不显示")
    except Exception as e:
        LLM_STATE["note"] = type(e).__name__
        ISSUES.append(f"大模型标注未生效（{type(e).__name__}），新闻类别退回关键词规则，情绪倾向不显示")
    return store


def mood(sents: list[str]) -> dict | None:
    if not sents:
        return None
    return {"n": len(sents), "pos": sents.count("正面"), "neu": sents.count("中性"), "neg": sents.count("负面")}


def fetch_news(pool: list[dict]) -> list[dict]:
    items: list[dict] = []

    def add(title, when, src, url, region, tk=None, text=None):
        title = re.sub(r"\s+", " ", str(title)).strip()
        if not title or not when:
            return
        # 入选理由：命中的关键词，以及（个股新闻）关联的标的，供后台回溯
        m = KEY_CN.search(text or title) or KEY_EN.search(text or title)
        # 摘要：正文去掉标题和“X月X日消息”之类的开头，留 220 字，给日报写正文用
        body = re.sub(r"<[^>]+>|&\w+;", " ", str(text or ""))
        body = re.sub(r"\s+", " ", body.replace(title, "", 1)).strip()
        body = re.sub(r"^[^，,。]{0,20}?\d{1,2}\s*月\s*\d{1,2}\s*日(?:电|讯|消息)?[，,：:\s]*", "", body)
        # 国内媒体报道的海外公司动态，按内容归到海外
        if region == "国内" and OVERSEAS.search(title):
            region = "海外"
        items.append({"t": str(when)[:16], "title": title[:120], "src": src, "url": url or "", "region": region,
                      "tag": tag_of(title), "tk": tk or [], "kw": m.group(0) if m else "", "sum": body[:220]})

    # 财联社电报：只有最新若干条
    try:
        df = call("stock_news_global_cls", symbol="全部")
        for _, r in df.iterrows():
            text = f"{r.get('标题', '')} {r.get('内容', '')}"
            scan.RAW.append({"t": f"{r.get('发布日期')} {r.get('发布时间')}"[:16], "title": str(r.get("标题") or str(r.get("内容"))[:80]), "src": "财联社", "url": "", "kind": "flash"})
            if news_hit(text, str(r.get('标题') or r.get('内容') or '')[:80]):
                add(r.get("标题") or str(r.get("内容"))[:60], f"{r.get('发布日期')} {r.get('发布时间')}", "财联社", "", "国内", text=text)
        time.sleep(PAUSE)
    except Exception as e:
        ISSUES.append(f"财联社电报取数失败（{type(e).__name__}）")

    # 东方财富、同花顺、富途的全球财经快讯
    for fname, src, tcol, ccol, wcol, ucol in [("stock_news_global_em", "东方财富", "标题", "摘要", "发布时间", "链接"),
                                               ("stock_news_global_ths", "同花顺", "标题", "内容", "发布时间", "链接"),
                                               ("stock_news_global_futu", "富途", "标题", "内容", "发布时间", "链接")]:
        try:
            df = call(fname)
            for _, r in df.iterrows():
                text = f"{r.get(tcol, '')} {r.get(ccol, '')}"
                scan.RAW.append({"t": str(r.get(wcol))[:16], "title": str(r.get(tcol) or str(r.get(ccol))[:80]), "src": src, "url": str(r.get(ucol, "")), "kind": "flash"})
                if news_hit(text, str(r.get(tcol) or r.get(ccol) or '')[:80]):
                    add(r.get(tcol) or str(r.get(ccol))[:60], r.get(wcol), src, str(r.get(ucol, "")), "国内", text=text)
            time.sleep(PAUSE)
        except Exception as e:
            ISSUES.append(f"{src}快讯取数失败（{type(e).__name__}）")

    # 东方财富个股新闻：标的池内的 A 股
    fails = 0
    for s in [p for p in pool if p["m"] == "A股" and (p.get("themes") or p["in"])]:   # 核心成分和研报点名的公司
        try:
            df = call("stock_news_em", symbol=s["c"])
            for _, r in df.iterrows():
                title = str(r.get("新闻标题", ""))
                scan.RAW.append({"t": str(r.get("发布时间"))[:16], "title": title, "src": str(r.get("文章来源", "东方财富")), "url": str(r.get("新闻链接", "")), "kind": "stock", "stock": s["n"]})
                if KEY_CN.search(title):
                    add(title, r.get("发布时间"), str(r.get("文章来源", "东方财富")), str(r.get("新闻链接", "")), "国内", [s["n"]],
                        text=title + " " + str(r.get("新闻内容", "") or ""))
            time.sleep(PAUSE)
        except Exception:
            fails += 1
            time.sleep(PAUSE)
    if fails:
        ISSUES.append(f"东方财富个股新闻有 {fails} 只取数失败")

    # 问财新闻检索：主题词进行业新闻；重点公司名只进事件扫描的原始池（RAW）
    if IW_OK:
        focus = json.loads((HERE / "events.json").read_text(encoding="utf-8")).get("focus", [])
        since = (dt.date.today() - dt.timedelta(days=14)).isoformat()
        for q, to_news in [(t, True) for t in IW_THEMES] + [(f"{c} 发布", False) for c in focus]:
            try:
                for x in iwencai.cached_search(q, "news", 8):   # 每天两次定时更新各刷新一次
                    if x["t"][:10] < since:
                        continue
                    src = "问财·" + (x["src"] or "新闻")
                    scan.RAW.append({"t": x["t"], "title": x["title"], "src": src, "url": x["url"], "kind": "flash"})
                    if to_news:
                        add(x["title"], x["t"], src, x["url"], "国内", text=x["title"] + " " + x["summary"])
                time.sleep(PAUSE)
            except Exception as e:
                ISSUES.append(f"问财新闻检索“{q}”失败（{e if isinstance(e, iwencai.QuotaError) else type(e).__name__}）")

    # RSS：国内科技媒体（TechWeb 是日报要求的首选来源），海外公司官方博客和 IEEE Spectrum 机器人频道
    feeds = [
        ("TechWeb", "http://www.techweb.com.cn/rss/allnews.xml", "国内", KEY_CN),
        ("IT之家", "https://www.ithome.com/rss/", "国内", KEY_CN),
        ("36氪", "https://www.36kr.com/feed", "国内", KEY_CN),
        ("Google DeepMind", "https://deepmind.google/blog/rss.xml", "海外", KEY_EN),
        ("NVIDIA Blog", "https://blogs.nvidia.com/feed/", "海外", KEY_EN),
        ("IEEE Spectrum", "https://spectrum.ieee.org/feeds/topic/robotics.rss", "海外", KEY_EN),
    ]
    for src, url, region, pat in feeds:
        try:
            root = ET.fromstring(http_text(url))
            for it in root.iter("item"):
                title = (it.findtext("title") or "").strip()
                pub = it.findtext("pubDate") or ""
                try:
                    when = pd.to_datetime(pub, utc=True).tz_convert("Asia/Shanghai").strftime("%Y-%m-%d %H:%M")
                except Exception:
                    continue
                scan.RAW.append({"t": when, "title": title, "src": src, "url": (it.findtext("link") or "").strip(), "kind": "rss"})
                if not (pat.search(title) or (pat is KEY_CN and news_hit(title, title))):
                    continue
                desc = re.sub(r"<[^>]+>", " ", it.findtext("description") or "")
                add(title, when, src, (it.findtext("link") or "").strip(), region, text=title + " " + desc)
        except Exception as e:
            ISSUES.append(f"{src} RSS 取数失败（{type(e).__name__}）")

    # 去重、只留近 7 天
    seen, out = set(), []
    for it in sorted(items, key=lambda x: x["t"], reverse=True):
        key = re.sub(r"\W", "", it["title"])[:24]
        if key in seen:
            continue
        seen.add(key)
        out.append(it)
    if out:
        newest = pd.to_datetime(out[0]["t"])
        out = [x for x in out if (newest - pd.to_datetime(x["t"])).days <= 7]
    return out[:90]


# 日报“公司公告”：池内 A 股公司当天发布的正式公告（东方财富公告大全），按日报要求的类型筛选
ANN_KEEP = re.compile(r"报告全文|业绩预告|业绩快报|收购|出售资产|并购|重组|吸收合并|要约|增发|再融资|募集说明书|增持|减持|权益变动|"
                      r"签订协议|重大合同|中标|对外项目投资|投资设立|增资扩股|获得补贴|处罚|立案|监管措施|回购预案|回购报告书|"
                      r"股权激励计划|员工持股计划|月度经营|产品价格|任职变动|股权转让|获得认证")
ANN_DROP = re.compile(r"独立董事|监事|法律意见|股东大会|股东会|核查意见|保荐|授信|担保|闲置|现金管理|理财|章程|制度|规则|"
                      r"提名人|候选人|英文版|摘要|更正|补充")
ANN_PEOPLE = re.compile(r"董事长|总经理|总裁|首席|CEO|辞职|实际控制人")
ANN_KEY = re.compile(r"营业收入|营收|归属于|净利润|同比|减持|增持|股份数|总股本|金额|万元|亿元|合同|收购|对价|投资|补助|补贴|中标|价格|辞职|聘任|回购|处罚")


def ann_excerpt(txt: str) -> str:
    """公告正文里和金额、业绩、股份变动有关的句子，最多 500 字。"""
    t = re.sub(r"\s+", " ", txt or "")
    t = re.sub(r"^.{0,200}?公告编号[:：]\s*[\w\-－]+\s*", "", t)   # 表头：证券代码、简称、公告编号
    sents = [x.strip() for x in re.split(r"(?<=[。；])", t) if x.strip()]
    sents = [x for x in sents if not re.search(r"虚假记载|法律责任|重大遗漏|敬请.{0,6}投资者", x)]   # 免责声明、风险提示套话
    picked = [x for x in sents if ANN_KEY.search(x) and len(x) < 400]
    return ("".join(picked) or t)[:500]


def fetch_annc(pool: list[dict], prev: list[dict]) -> list[dict]:
    codes = {p["c"]: p["n"] for p in pool if p["m"] == "A股"}
    old = {x["id"]: x for x in prev or []}
    out, fails, miss = [], 0, 0   # miss：正文连续取不到的次数，到 3 次就不再取（被限流时不拖慢整个管线）
    today = dt.date.today()
    for k in range(7):
        d = today - dt.timedelta(days=k)
        try:
            df = call("stock_notice_report", symbol="全部", date=d.strftime("%Y%m%d"))
        except Exception:
            fails += 1
            continue
        for _, r in df.iterrows():
            c, title, kind, url = str(r["代码"]), str(r["公告标题"]), str(r["公告类型"]), str(r["网址"])
            if c not in codes or not (ANN_KEEP.search(kind) or ANN_KEEP.search(title)) or ANN_DROP.search(title):
                continue
            if "任职变动" in kind and not ANN_PEOPLE.search(title):
                continue
            aid = url.rstrip("/").rsplit("/", 1)[-1].replace(".html", "")
            x = {"id": aid, "d": str(r["公告日期"])[:10], "c": c, "n": codes[c], "kind": kind, "title": title, "url": url}
            if aid in old and old[aid].get("text"):
                x["text"] = old[aid]["text"]
            elif miss < 3:
                x["text"] = ""
                for wait in (1, 5):   # 请求太密会被断开连接，歇一下再试一次；仍失败就留空，下次运行再取
                    time.sleep(wait)
                    try:
                        j = json.loads(http_text(f"https://np-cnotice-stock.eastmoney.com/api/content/ann?art_code={aid}&client_source=web&page_index=1"))
                        x["text"] = ann_excerpt(j["data"]["notice_content"])
                        break
                    except Exception:
                        pass
                miss = 0 if x["text"] else miss + 1
            out.append(x)
        time.sleep(PAUSE)
    if fails:
        ISSUES.append(f"东方财富公告大全有 {fails} 天取数失败")
    if miss >= 3:
        ISSUES.append("东方财富公告正文接口暂时取不到，部分公告只有标题，下次运行再补")
    return sorted(out, key=lambda x: x["d"], reverse=True)


def merge_news(new: list[dict], prev: list[dict]) -> list[dict]:
    """快讯接口每次只返回最新若干条：和上一次生成的新闻合并，两次运行之间的新闻不丢；只留近 7 天。"""
    key = lambda it: re.sub(r"\W", "", it["title"])[:24]
    seen = {key(x) for x in new}
    out = list(new)
    for x in prev:
        if key(x) in seen:
            continue
        seen.add(key(x))
        if x.get("region") == "国内" and OVERSEAS.search(x["title"]):
            x = x | {"region": "海外"}
        out.append(x)
    out.sort(key=lambda x: x["t"], reverse=True)
    if out:
        newest = pd.to_datetime(out[0]["t"])
        out = [x for x in out if (newest - pd.to_datetime(x["t"])).days <= 7]
    return out[:150]


IW_THEMES = ["世界模型", "物理AI", "具身智能", "人形机器人", "端到端智能驾驶"]


def fetch_research(pool: list[dict]) -> dict:
    """问财：近 90 天的主题研报；A 股公司公告与投资者关系活动记录（调研纪要）里提到主题的段落。"""
    res = {"ok": False, "reports": [], "notices": [], "rule": ""}
    if not IW_OK:
        res["note"] = "未配置问财密钥"
        return res
    since = (dt.date.today() - dt.timedelta(days=90)).isoformat()
    names = {p["c"]: p["n"] for p in pool if p["m"] == "A股"}
    in_pool = set(names.values())
    reps, nots, fails, last = {}, {}, 0, ""
    jobs = [(q, "report") for q in IW_THEMES] + [(q, ch) for ch in ("announcement", "investor") for q in IW_THEMES + ["机器人"]]
    for q, ch in jobs:
        try:
            for x in iwencai.cached_search(q, ch, 20):   # 研报和公告一天刷新一次
                if x["t"][:10] < since or not x["uid"]:
                    continue
                if ch == "report":
                    if x["uid"] not in reps:
                        reps[x["uid"]] = x | {"q": q}
                    continue
                if not KEY_CN.search(x["title"] + x["summary"]):   # 命中段落里要真的提到主题
                    continue
                co = next((n for c, n in x["stocks"] if c in names), "") or next((n for c, n in x["stocks"] if n), "")
                head = re.split(r"[：:]", x["title"], 1)
                co = co or (head[0].strip() if len(head) == 2 and len(head[0].strip()) <= 12 else "")
                if not co:
                    continue
                # 同一家公司同类文件的不同版本（申报稿、上会稿、注册稿等）只留最新一份
                key = (co, ch, re.sub(r"[（(][^）)]*[）)]|\d+|\s", "", head[-1])[:16])
                old = nots.get(key)
                if old is None or x["t"] > old["t"]:
                    nots[key] = x | {"q": q, "co": co, "kind": "公告" if ch == "announcement" else "调研", "pool": co in in_pool}
            time.sleep(PAUSE)
        except Exception as e:
            fails += 1
            last = str(e) if isinstance(e, iwencai.QuotaError) else type(e).__name__
    if fails:
        ISSUES.append(f"问财研报 / 公告检索有 {fails} 次失败（{last}）")
    if iwencai.STATE["quota_out"]:
        ISSUES.append("问财今日额度已用完，研报、公告和问财新闻沿用缓存")
    keep = ("t", "title", "url", "summary", "q")
    res["reports"] = [{k: x[k] for k in keep} | {"org": x["org"], "author": x["author"]} for x in sorted(reps.values(), key=lambda x: x["t"], reverse=True)][:40]
    res["notices"] = [{k: x[k] for k in keep} | {"co": x["co"], "kind": x["kind"], "pool": x["pool"]} for x in sorted(nots.values(), key=lambda x: x["t"], reverse=True)][:40]
    res["ok"] = bool(res["reports"] or res["notices"])
    res["rule"] = ("用同花顺问财综合检索。研报：按“" + "、".join(IW_THEMES) + "”分别检索，各取相关度最高的 30 段，保留近 90 天、同一篇去重。"
                   "公告与调研：再加“机器人”一词，检索 A 股公司公告和投资者关系活动记录，只留命中段落提到主题关键词的，同一公司同类文件的不同版本只留最新一份；"
                   "标“池内”的是标的池里的公司。检索按相关度而不是时间排序，所以不是近 90 天的全部文件。摘要是命中的段落，不是全文概括。")
    return res


def fetch_sentiment_cn(pool: list[dict]) -> dict:
    res = {"hot": [], "xq": [], "hotTotal": 0, "hotAsOf": ""}
    a_codes = {p["c"]: p["n"] for p in pool if p["m"] == "A股"}
    hot_f = CACHE / "hot_rank.json"
    try:
        df = ak.stock_hot_rank_em()
        res["hotTotal"] = len(df)
        res["hotAsOf"] = dt.datetime.now().strftime("%Y-%m-%d %H:%M")
        for _, r in df.iterrows():
            code = re.sub(r"\D", "", str(r.get("代码", "")))
            if code in a_codes:
                res["hot"].append({"n": a_codes[code], "rank": int(r.get("当前排名")), "chg": r1(r.get("涨跌幅"), 2)})
        hot_f.write_text(json.dumps({k: res[k] for k in ["hot", "hotTotal", "hotAsOf"]}, ensure_ascii=False))
        time.sleep(PAUSE)
    except Exception as e:
        if hot_f.exists():  # 接口限流时沿用上一次的结果，并在页面上注明时间
            res.update(json.loads(hot_f.read_text()))
            ISSUES.append(f"东方财富股吧人气榜本次取数失败，沿用 {res['hotAsOf']} 的结果")
        else:
            ISSUES.append(f"东方财富股吧人气榜取数失败（{type(e).__name__}）")
    try:
        df = ak.stock_hot_follow_xq(symbol="最热门")
        df["rank"] = range(1, len(df) + 1)
        total = len(df)
        for _, r in df.iterrows():
            code = re.sub(r"\D", "", str(r.get("股票代码", "")))
            if code in a_codes:
                res["xq"].append({"n": a_codes[code], "rank": int(r["rank"]), "follow": int(r.get("关注", 0)), "total": total})
        res["xq"].sort(key=lambda x: x["rank"])
    except Exception as e:
        ISSUES.append(f"雪球关注热度取数失败（{type(e).__name__}）")
    return res


def fetch_hn() -> dict:
    """Hacker News：两个关键词的周度帖子数，以及近 30 天的高分帖子。"""
    cache_f = CACHE / "hn_weeks.json"
    store = json.loads(cache_f.read_text()) if cache_f.exists() else {}
    queries = ["world model", "humanoid robot"]
    first = dt.date(2026, 1, 5)  # 周一
    today = dt.date.today()
    weeks = []
    d = first
    while d <= today:
        weeks.append(d)
        d += dt.timedelta(days=7)
    series = {q: [] for q in queries}
    missed = 0
    for q in queries:
        for w in weeks:
            k = f"{q}|{w.isoformat()}"
            complete = w + dt.timedelta(days=7) <= today
            if k not in store or not complete:
                a = int(time.mktime(w.timetuple()))
                b = a + 7 * 86400
                url = ("https://hn.algolia.com/api/v1/search_by_date?tags=story&hitsPerPage=0&query="
                       + urllib.parse.quote(f'"{q}"') + f"&numericFilters=created_at_i>={a},created_at_i<{b}")
                for attempt in range(2):
                    try:
                        store[k] = http_json(url, timeout=10).get("nbHits", 0)
                        break
                    except Exception:
                        time.sleep(1)
                else:
                    missed += 1
                time.sleep(0.15)
            series[q].append(store.get(k))
        cache_f.write_text(json.dumps(store))  # 每个关键词跑完就落盘，下次只补缺的周
    if missed:
        ISSUES.append(f"Hacker News 周度帖子数有 {missed} 周未取到，下次更新时补")
    top = []
    try:
        since = int(time.time()) - 30 * 86400
        seen = set()
        for q in ["world model", "humanoid", "robotics", "physical AI", "embodied AI", "self-driving"]:
            url = ("https://hn.algolia.com/api/v1/search?tags=story&hitsPerPage=20&query=" + urllib.parse.quote(q)
                   + f"&numericFilters=created_at_i>{since},points>30")
            for h in http_json(url).get("hits", []):
                if h["objectID"] in seen or not KEY_EN.search(h.get("title") or ""):
                    continue
                seen.add(h["objectID"])
                top.append({"title": h.get("title", "")[:110], "points": h.get("points", 0), "comments": h.get("num_comments", 0),
                            "t": h.get("created_at", "")[:10], "url": f"https://news.ycombinator.com/item?id={h['objectID']}"})
            time.sleep(0.2)
        top.sort(key=lambda x: x["points"], reverse=True)
    except Exception as e:
        ISSUES.append(f"Hacker News 高分帖子取数失败（{type(e).__name__}）")
    return {"weeks": [w.strftime("%m-%d") for w in weeks], "series": [{"q": q, "data": series[q]} for q in queries], "top": top[:8]}


# ───────────────────────── 估值 ─────────────────────────
def median(xs):
    xs = sorted(x for x in xs if x is not None)
    if not xs:
        return None
    n = len(xs)
    return xs[n // 2] if n % 2 else (xs[n // 2 - 1] + xs[n // 2]) / 2


IFD = {"ifd": None}


def valuation_snapshot(pool: list[dict]) -> dict:
    """iFinD 估值快照（总市值、倍数、一致预期），全部候选。指数按总市值加权也用这里的市值。"""
    key = ENV.get("IFIND_MCP_KEY", "")
    if not key:
        ISSUES.append("未配置 iFinD 密钥，估值模块不显示，指数退回等权")
        return {}
    IFD["ifd"] = ifind.IFind(key, CACHE, ISSUES)
    try:
        return ifind.snapshot(IFD["ifd"], [p for p in pool if not p["control"] or True])
    except Exception as e:
        ISSUES.append(f"iFinD 估值快照取数失败（{type(e).__name__}: {str(e)[:50]}），指数退回等权")
        return {}


def build_valuation(pool: list[dict], board: list[dict], snap: dict) -> dict:
    """口径见《看板修改方案》3.4：盈利且覆盖机构不少于 3 家用预测市盈率，否则用市销率 TTM。
    分位统一按近三年市销率 TTM 计算：免费账号取不到预测市盈率的历史序列，而市销率对亏损公司也有意义。
    只算指数成分、研报点名和对照组，观察池里只有官方来源的公司不算（控制 iFinD 调用量）。"""
    ifd = IFD["ifd"]
    if ifd is None or not snap:
        return {"ok": False}
    rows = []
    sel = [p for p in pool if p["themes"] or p["in"] or p["control"]]
    for i, p in enumerate(sel, 1):
        k = ifind.match_key(ifind.ifind_code(p["m"], p["c"]))
        d = snap.get(k, {})
        hist = ifind.ps_history(ifd, p)
        print(f"  估值 [{i}/{len(sel)}] {p['n']}: {'有' if d else '无'}快照，历史 {len(hist)} 点", flush=True)
        use_fpe = p["m"] == "A股" and (d.get("fpe1") or 0) > 0 and (d.get("nA") or 0) >= 3
        rows.append({
            "n": p["n"], "c": p["c"], "m": p["m"], "themes": p["themes"], "control": p["control"],
            "cap": r1(d.get("cap"), 1), "cur": d.get("cur", ""), "pe": r1(d.get("pe"), 1), "ps": r1(d.get("ps"), 2),
            "fpe1": r1(d.get("fpe1"), 1), "fpe2": r1(d.get("fpe2"), 1), "nA": int(d["nA"]) if d.get("nA") is not None else None,
            "main": "预测市盈率" if use_fpe else "市销率", "mainV": r1(d.get("fpe1") if use_fpe else d.get("ps"), 1),
            "pct": ifind.percentile(hist, d.get("ps")), "hist": [[h[0], r1(h[1], 2)] for h in hist[::2]],
        })
    by = {r["n"]: r for r in rows}
    summary = []
    for b in board:
        if b.get("level") is None or b.get("composite"):
            continue
        ms = [by[m["n"]] for m in b["members"] if m["n"] in by]
        fp = [r["fpe1"] for r in ms if r["main"] == "预测市盈率"]
        summary.append({"theme": b["theme"], "market": b["market"], "n": len(ms),
                        "medPct": r1(median([r["pct"] for r in ms]), 0), "nPct": sum(1 for r in ms if r["pct"] is not None),
                        "medFpe": r1(median(fp), 1), "nFpe": len(fp), "medPs": r1(median([r["ps"] for r in ms]), 1)})
        for m in b["members"]:  # 指数详情里的成分表也显示估值
            r = by.get(m["n"])
            if r:
                m.update(main=r["main"], mainV=r["mainV"], pct=r["pct"])
    print(f"  iFinD 本次调用 {ifd.calls} 次", flush=True)
    return {"ok": True, "asOf": dt.date.today().isoformat(), "rows": rows, "summary": summary, "calls": ifd.calls}


# ───────────────────────── 基本面 ─────────────────────────
def fetch_fx() -> dict:
    """美元计价的汇率：1 单位外币 = 多少美元。来源为中国外汇交易中心即期报价（经 AkShare）。"""
    f = CACHE / "fx.json"
    if f.exists() and time.time() - f.stat().st_mtime < 20 * 3600:
        return json.loads(f.read_text())
    try:
        df = ak.fx_spot_quote()
        mid = {r["货币对"]: (float(r["买报价"]) + float(r["卖报价"])) / 2 for _, r in df.iterrows() if pd.notna(r["买报价"])}
        usd_cny = mid["USD/CNY"]
        fx = {"USD": 1.0, "CNY": round(1 / usd_cny, 6), "HKD": round(mid["HKD/CNY"] / usd_cny, 6), "usdcny": round(usd_cny, 4),
              "asOf": dt.date.today().isoformat(), "src": "中国外汇交易中心即期报价"}
        f.write_text(json.dumps(fx))
        return fx
    except Exception as e:
        ISSUES.append(f"汇率取数失败（{type(e).__name__}），融资并购图按上次汇率折算")
        return json.loads(f.read_text()) if f.exists() else {"USD": 1.0, "CNY": None, "HKD": None}


def segments_of(code: str) -> pd.DataFrame | None:
    """东方财富主营构成，缓存 30 天。"""
    d = CACHE / "zygc"
    d.mkdir(exist_ok=True)
    f = d / f"{code}.csv"
    if f.exists() and time.time() - f.stat().st_mtime < 30 * 86400:
        return pd.read_csv(f, dtype={"股票代码": str})
    pre = ("SH" if code[0] in "69" else "BJ" if code[0] in "48" else "SZ") + code
    try:
        df = ak.stock_zygc_em(symbol=pre)
        df.to_csv(f, index=False)
        time.sleep(1.0)
        return df
    except Exception as e:
        ISSUES.append(f"{code} 主营构成取数失败（{type(e).__name__}）")
        return pd.read_csv(f, dtype={"股票代码": str}) if f.exists() else None


def tier_of(share: float | None) -> int | None:
    if share is None:
        return None
    return 5 if share >= 50 else 4 if share >= 20 else 3 if share >= 5 else 2 if share > 0 else 1


def build_fundamentals(pool: list[dict], px: dict) -> dict:
    res: dict = {"fx": fetch_fx(), "fin": {"ok": False}, "ipo": [], "purity": {"ok": False}}
    members = [p for p in pool if not p["control"] and (p["themes"] or p["in"])]   # 指数成分和研报点名的公司

    # 财务与 IPO（iFinD）
    key = ENV.get("IFIND_MCP_KEY", "")
    fin_map: dict = {}
    if key:
        ifd = ifind.IFind(key, CACHE, ISSUES)
        fin_map = ifind.financials(ifd, members)
        detail = ifind.fin_detail(ifd, [p for p in members if p["m"] == "A股" and p["themes"]])   # 只查核心成分，控制 iFinD 调用量
        pur = {r["c"]: r for r in PURITY.get("rows", [])}
        rows = []
        for p in members:
            k = ifind.match_key(ifind.ifind_code(p["m"], p["c"]))
            d = fin_map.get(k, {})
            if d:
                x = detail.get(k, {}) if p["m"] == "A股" else {}
                u = pur.get(p["c"]) if p["m"] == "A股" else None
                q = sorted((x.get("q") or {}).items())
                np_ = d.get("np")
                rows.append({"n": p["n"], "c": p["c"], "m": p["m"], "themes": p["themes"], "tier": p.get("tier"), "period": d.get("period", ""),
                             "cur": d.get("cur", "人民币" if p["m"] == "A股" else ""),
                             **{k2: r1(d.get(k2), 2) for k2 in ("rev", "revYoy", "gm", "np", "rd", "rdr")},
                             **{k2: r1(x.get(k2), 2) for k2 in ("ocf", "cl", "inv", "dar")},
                             "ocfr": r1(x["ocf"] / np_, 2) if x.get("ocf") is not None and np_ and np_ > 0 else None,
                             "q": [[qq, r1(v[0], 2), r1(v[1], 1)] for qq, v in q],
                             "share": u.get("share") if u else None, "ptier": u.get("tier") if u else None})
        res["fin"] = {"ok": bool(rows), "rows": rows, "asOf": dt.date.today().isoformat()}
        targets = [p for p in pool if p["n"] in ("群核科技", "宇树科技")]
        info = ifind.ipo_info(ifd, targets)
        for p in targets:
            d = info.get(ifind.match_key(ifind.ifind_code(p["m"], p["c"])), {})
            df = px.get(p["id"])
            day1 = None
            if d.get("price") and df is not None and d.get("d") and df["date"].iloc[0] == d["d"]:
                day1 = r1((df["close"].iloc[0] / d["price"] - 1) * 100, 1)
            res["ipo"].append({"n": p["n"], "m": p["m"], "d": d.get("d", ""), "price": d.get("price"), "raise": r1(d.get("raise"), 2),
                               "cur": d.get("cur", ""), "day1": day1})
        print(f"  iFinD 基本面调用 {ifd.calls} 次", flush=True)

    # 业务纯度在 build_purity 里已算好，这里补上营收增速
    for row in PURITY.get("rows", []):
        f = fin_map.get(ifind.match_key(ifind.ifind_code("A股", row["c"])), {})
        row["revYoy"] = r1(f.get("revYoy"), 1)
    res["purity"] = PURITY
    return res



# ───────────────────────── 候选池、业务纯度与分层 ─────────────────────────
PURITY: dict = {"ok": False, "rows": []}
REL_SEG = re.compile(r"机器人|减速器|灵巧手|关节模组|执行器|激光雷达|毫米波雷达|智能驾驶|自动驾驶|辅助驾驶|无人驾驶|ADAS|智驾|域控|仿真|数字孪生|机器视觉|3D视觉|具身|车载摄像|视觉感知")


def official_cons(code: str) -> list[dict]:
    """中证指数成分，缓存 7 天。返回 [{m, c, n}]。"""
    f = CACHE / f"cons_{code}.csv"
    df = None
    if f.exists() and time.time() - f.stat().st_mtime < 7 * 86400 and not REFRESH:
        df = pd.read_csv(f, dtype=str)
    else:
        try:
            df = ak.index_stock_cons_csindex(symbol=code)
            df.to_csv(f, index=False)
            time.sleep(PAUSE)
        except Exception as e:
            ISSUES.append(f"中证指数 {code} 成分取数失败（{type(e).__name__}），用上次的名单")
            df = pd.read_csv(f, dtype=str) if f.exists() else None
    out = []
    for _, r in (df.iterrows() if df is not None else []):
        c, ex, n = str(r["成分券代码"]), str(r["交易所"]), str(r["成分券名称"])
        if "香港" in ex:
            out.append({"m": "港股", "c": c.split(".")[0].zfill(5), "n": re.sub(r"-[A-Z]+$", "", n)})
        elif "纳斯达克" in ex or "纽约" in ex:
            out.append({"m": "美股", "c": c.split(".")[0].lstrip("0"), "n": n})
        else:
            out.append({"m": "A股", "c": c.zfill(6), "n": n})
    return out


def assemble_universe(cfg: dict, ucfg: dict) -> list[dict]:
    """候选池。有 pool.json（分析师整理的股票池）时以它为准，对照组照旧；否则按旧办法拼：研报点名 + 对照组 + 中证官方主题指数成分 + 人工补充。"""
    if POOL_CFG:
        reps = {f"{s['m']}:{s['c']}": s.get("in", []) for s in cfg["stocks"]}   # 保留研报点名的出处
        pool = []
        for s in POOL_CFG["stocks"]:
            k = f"{s['m']}:{s['c']}"
            pool.append({"n": s["n"], "c": s["c"], "m": s["m"], "l": ucfg["layer"].get(k, s["l"]), "in": reps.get(k, []), "control": False,
                         "off": [], "othemes": s["themes"], "why": "", "segs": s.get("segs", []), "desc": s.get("desc", ""), "src_pool": True})
        ids = {f"{p['m']}:{p['c']}" for p in pool}
        # 股票池之外的公司（含原对照组）一律不收
        return pool
    pool = [dict(s, control=False) for s in cfg["stocks"]] + [dict(c, control=True, **{"in": []}) for c in cfg["controls"]]
    by = {}
    for p in pool:
        p.update(off=[], othemes=[], why="")
        by[f"{p['m']}:{p['c']}"] = p
    for o in ucfg["official"]:
        for x in official_cons(o["code"]):
            k = ucfg["alias"].get(f"{x['m']}:{x['c']}", f"{x['m']}:{x['c']}")
            p = by.get(k)
            if p is None:
                m, c = k.split(":")
                name = ucfg["names"].get(c, x["n"]) if m == "美股" else x["n"]
                p = by[k] = {"n": name, "c": c, "m": m, "l": ucfg["layer"].get(k, o["layer"]), "in": [], "control": False, "off": [], "othemes": [], "why": ""}
                pool.append(p)
            p["control"] = False   # 进了官方主题指数的对照组公司，按候选处理
            if o["name"] not in p["off"]:
                p["off"].append(o["name"])
            p["othemes"] = list(dict.fromkeys(p["othemes"] + o["themes"]))
    for x in ucfg["extra"]:
        k = f"{x['m']}:{x['c']}"
        p = by.get(k)
        if p is None:
            p = by[k] = {"n": x["n"], "c": x["c"], "m": x["m"], "l": x["l"], "in": [], "control": False, "off": [], "othemes": [], "why": ""}
            pool.append(p)
        p["othemes"] = list(dict.fromkeys(p["othemes"] + x["themes"]))
        p["off"].append("人工补充")
    return pool


def build_purity(pool: list[dict]) -> dict:
    """A 股候选的业务纯度：东方财富主营构成。segments.json 有人工认定的按人工认定，其余按分部名称关键词自动识别（待核对）。"""
    seg_cfg = json.loads((HERE / "segments.json").read_text(encoding="utf-8"))
    rows = []
    for p in [x for x in pool if x["m"] == "A股" and (not x["control"] or x["n"] == "天娱数科")]:
        df = segments_of(p["c"])
        row = {"n": p["n"], "c": p["c"], "status": "nodata", "share": None, "rel": None, "tier": None, "segs": [], "period": "", "note": "", "how": ""}
        if p["n"] == "天娱数科":
            row.update(status="clarified", tier=0, note="公司公告澄清无物理AI相关收入", how="公告")
        if df is not None and len(df):
            df["报告日期"] = df["报告日期"].astype(str)
            latest = df["报告日期"].max()
            cur = df[df["报告日期"] == latest]
            kinds = [k for k in ("按产品分类", "按行业分类") if (cur["分类类型"] == k).any()]
            if kinds and row["status"] != "clarified":
                seg = cur[cur["分类类型"] == kinds[0]]
                cfg = seg_cfg["map"].get(p["c"])
                if cfg:
                    names = set(cfg["rel"])
                    hit = lambda nm: nm in names
                else:
                    hit = lambda nm: bool(REL_SEG.search(str(nm))) and not re.search(r"其他|合计|小计", str(nm))
                segs = [[r["主营构成"], r1(r["主营收入"] / 1e8, 2), hit(r["主营构成"])] for _, r in seg.iterrows()]
                total = sum(x[1] for x in segs if x[1] and x[1] > 0)
                relv = sum(x[1] for x in segs if x[2] and x[1])
                row.update(period=latest, kind=kinds[0], segs=segs, note=(cfg or {}).get("note", ""), how="人工认定" if cfg else "关键词识别")
                if cfg and not any(x[2] for x in segs):
                    row.update(status="changed", note="分部名称已变化，待重新核对")
                else:
                    share = r1(relv / total * 100, 1) if total else None
                    row.update(status="ok" if relv > 0 else "none", share=share if relv > 0 else 0.0, rel=r1(relv, 2), tier=tier_of(share if relv > 0 else 0.0))
            elif row["status"] != "clarified":
                row.update(status="nodisclose", period=latest, note="只按地区披露，没有产品或行业分部")
        rows.append(row)
    return {"ok": bool(rows), "rows": rows, "rule": seg_cfg["rule"]}


def classify(pool: list[dict], ucfg: dict, purity: dict) -> None:
    """给每只候选定层：p["themes"] = 进入核心指数的主题，p["watch"] = 只在观察池的主题，p["why"] = 理由。规则见 universe.json 的 rule。"""
    pur = {r["c"]: r for r in purity.get("rows", [])}
    for p in pool:
        k = f"{p['m']}:{p['c']}"
        rthemes = list(dict.fromkeys(x["theme"] for x in p["in"]))
        cand = list(dict.fromkeys(rthemes + p["othemes"]))
        u = pur.get(p["c"]) if p["m"] == "A股" else None
        # 关键词没识别出相关分部不等于没有相关业务（可能未单独披露），按“未认定”处理；人工认定为 0 或已公告澄清的才算 0
        share = u["share"] if u and u.get("status") == "ok" else (0.0 if u and (u.get("status") == "clarified" or (u.get("status") == "none" and u.get("how") == "人工认定")) else None)
        nohit = bool(u and u.get("status") == "none")
        sources = (["官方主题指数（" + "、".join(x for x in p["off"] if x != "人工补充") + "）"] if any(x != "人工补充" for x in p["off"]) else []) + \
                  (["券商研报"] if p["in"] else []) + (["人工补充"] if "人工补充" in p["off"] else [])
        if p["control"]:
            p.update(themes=[], watch=[], tier="control", why=p.get("note", ""))
            continue
        if p.get("src_pool"):   # 分析师股票池：核心名单之内为核心，其余观察池
            core = k in POOL_CFG["core"]
            seg = (p.get("segs") or [""])[0]
            why = ("核心：" + POOL_CFG["core"][k]) if core else ("观察池：未选入核心名单。股票池分类：" + seg + "；业务：" + p.get("desc", ""))
            cand = list(p["othemes"])   # 主题只按股票池分类，不叠加研报提及
            p.update(themes=cand if core else [], watch=[] if core else cand, tier="core" if core else "watch", why=why, sources=["股票池（" + seg + "）"], share=share)
            continue
        if k in ucfg["weak"]:
            core, why = False, ucfg["weak"][k]
        elif share is not None and share >= 20:
            core, why = True, f"物理AI相关收入占比 {share:.1f}%"
        elif k in ucfg["core"]:
            core, why = True, ucfg["core"][k]
        elif share is not None and 0 < share < 20:
            core, why = False, f"物理AI相关收入占比 {share:.1f}%，低于 20%"
        elif any(x != "人工补充" for x in p["off"]) and p["in"]:
            core, why = True, "官方主题指数与券商研报同时收录"
        else:
            core, why = False, "只有一个来源（" + "、".join(sources) + "）" + ("，主营构成中没有可识别的相关业务" if nohit else "")
        p.update(themes=cand if core else [], watch=[] if core else cand, tier="core" if core else "watch", why=why, sources=sources, share=share)


def limit_pct(code: str) -> float:
    """涨跌停幅度：创业板、科创板 20%，北交所 30%，其余 10%（ST 股按 10% 处理，标的池里基本没有）。"""
    return 0.20 if code[:3] in ("300", "301", "688", "689") else 0.30 if code[0] in "48" or code[:2] == "92" else 0.10


def limit_stats(pool: list[dict], px: dict, days: int = 60) -> dict:
    """候选池 A 股的打板情况：每日涨停、炸板（盘中触及涨停但收盘未封住）、跌停家数和最高连板。
    行情为前复权价，按涨跌幅判断（与涨停价相差 0.2 个百分点以内算触及），不是交易所的涨停价逐笔数据。"""
    rows = {}
    for p in pool:
        df = px.get(p["id"])
        if p["m"] != "A股" or df is None or len(df) < 3 or not {"high", "close"} <= set(df.columns):
            continue
        lim = limit_pct(p["c"]) - 0.002
        d = df.set_index("date")
        prev = d["close"].shift(1)
        up = (d["close"] / prev - 1) >= lim
        touch = (d["high"] / prev - 1) >= lim
        down = (d["close"] / prev - 1) <= -lim
        streak = up.astype(int).groupby((~up).cumsum()).cumsum()
        seasoned = pd.Series(range(len(d)), index=d.index) >= 5   # 上市前 5 个交易日不设涨跌幅限制，不计入
        up, touch, down = up & seasoned, touch & seasoned, down & seasoned
        streak = up.astype(int).groupby((~up).cumsum()).cumsum()
        rows[p["id"]] = pd.DataFrame({"up": up, "broke": touch & ~up, "down": down, "streak": streak, "ok": prev.notna()})
    if not rows:
        return {"ok": False}
    allp = pd.concat(rows, axis=1)
    dates = sorted(set(allp.index))[-days:]
    series = []
    for dte in dates:
        x = allp.loc[dte]
        up = int(x.xs("up", level=1).fillna(False).astype(bool).sum())
        br = int(x.xs("broke", level=1).fillna(False).astype(bool).sum())
        series.append({"d": dte, "up": up, "broke": br, "down": int(x.xs("down", level=1).fillna(False).astype(bool).sum()),
                       "height": int(x.xs("streak", level=1).fillna(0).max()), "n": int(x.xs("ok", level=1).fillna(False).astype(bool).sum()),
                       "rate": r1(br / (up + br) * 100, 0) if up + br else None})
    last = dates[-1]
    name = {p["id"]: p for p in pool}
    today = []
    for sid, df_ in rows.items():
        if last in df_.index and (bool(df_.at[last, "up"]) or bool(df_.at[last, "broke"])):
            p = name[sid]
            today.append({"n": p["n"], "c": p["c"], "board": int(df_.at[last, "streak"]) if bool(df_.at[last, "up"]) else 0,
                          "broke": bool(df_.at[last, "broke"]), "tier": p.get("tier"), "chg": r1((px[sid]["close"].iloc[-1] / px[sid]["close"].iloc[-2] - 1) * 100, 2)})
    today.sort(key=lambda r: (-r["board"], r["broke"]))
    return {"ok": True, "asOf": last, "series": series, "today": today, "n": len(rows)}


MOOD_LABELS = [(20, "冰点"), (40, "偏冷"), (60, "中性"), (80, "偏热"), (101, "高潮")]
MOOD_RULE = ("情绪分 = 下列指标在近 60 个交易日中的分位（0–100）的平均：上涨家数占比、涨停家数、封板率、赚钱效应（昨日涨停股今日涨跌幅中位数）、"
             "晋级率（昨日涨停股今日继续涨停的比例）。当天没有样本的指标（如昨天无人涨停）不参与平均。"
             "低于 20 为冰点，20–40 偏冷，40–60 中性，60–80 偏热，80 以上高潮。只反映物理AI候选池 A 股相对自身近期的冷热，不代表全市场。")


def market_mood(pool: list[dict], px: dict, board: list[dict], bench_df: pd.DataFrame | None = None, show: int = 20, win: int = 60) -> dict:
    """首页“今日盘面”：物理AI候选池 A 股（不含对照组）的涨跌面、涨跌停、封板率、连板、赚钱效应、晋级率、情绪分和板块强弱。
    全部由前复权日线推算，口径同 limit_stats。"""
    chg, up, touch, down, streak, vol, amt = {}, {}, {}, {}, {}, {}, {}
    meta, nrow = {}, {}
    for p in pool:
        df = px.get(p["id"])
        if p["m"] != "A股" or p["control"] or df is None or len(df) < 10 or not {"high", "close"} <= set(df.columns):
            continue
        d = df.set_index("date")
        prev = d["close"].shift(1)
        r = d["close"] / prev - 1
        lim = limit_pct(p["c"]) - 0.002
        ok = pd.Series(range(len(d)), index=d.index) >= 5
        u = (r >= lim) & ok
        chg[p["id"]], up[p["id"]] = r, u
        touch[p["id"]] = ((d["high"] / prev - 1) >= lim) & ok
        down[p["id"]] = (r <= -lim) & ok
        streak[p["id"]] = u.astype(int).groupby((~u).cumsum()).cumsum()
        if "volume" in d:
            vol[p["id"]] = d["volume"]
            amt[p["id"]] = d["close"] * d["volume"]   # 成交额估算：前复权收盘价 × 成交量
        meta[p["id"]] = p
        nrow[p["id"]] = len(d)
    if len(chg) < 10:
        return {"ok": False}
    C = pd.DataFrame(chg).sort_index()
    # 行情源盘后更新不同步：最新一天有行情的票不到前 20 日中位数的一半时，视为数据未到齐，先不算这一天
    cnt = C.notna().sum(axis=1)
    while len(C) > 21 and cnt.iloc[-1] < 0.5 * cnt.iloc[-21:-1].median():
        print(f"  ! 情绪：{C.index[-1]} 仅 {int(cnt.iloc[-1])} 只有行情（前 20 日中位 {int(cnt.iloc[-21:-1].median())}），暂不计入")
        C, cnt = C.iloc[:-1], cnt.iloc[:-1]
    U = pd.DataFrame(up).reindex(C.index).fillna(False).astype(bool)
    T = pd.DataFrame(touch).reindex(C.index).fillna(False).astype(bool)
    D = pd.DataFrame(down).reindex(C.index).fillna(False).astype(bool)
    S = pd.DataFrame(streak).reindex(C.index).fillna(0).astype(int)
    V = pd.DataFrame(vol).reindex(C.index)
    A = pd.DataFrame(amt).reindex(C.index)
    AMT = A.where(C.notna()).sum(axis=1) / 1e8   # 候选池当日成交额（亿元）
    BR = None
    if bench_df is not None and len(bench_df) > 5:
        BR = bench_df.set_index("date")["close"].pct_change().reindex(C.index)
    dates = C.index.tolist()

    def day(i: int) -> dict:
        dte, c = dates[i], C.iloc[i]
        live = c.notna()
        n = int(live.sum())
        zt, zb, dt_ = int(U.iloc[i].sum()), int((T.iloc[i] & ~U.iloc[i]).sum()), int(D.iloc[i].sum())
        o = {"d": dte, "n": n, "adv": int((c > 0).sum()), "dec": int((c < 0).sum()), "flat": int((c == 0).sum()),
             "avg": r1(float(c[live].mean()) * 100, 2) if n else None,
             "zt": zt, "zb": zb, "dt": dt_, "seal": r1(zt / (zt + zb) * 100, 0) if zt + zb else None,
             "height": int(S.iloc[i].max()), "ge2": int((S.iloc[i] >= 2).sum())}
        o["upRatio"] = r1(o["adv"] / n * 100, 1) if n else None
        o["amt"] = r1(float(AMT.iloc[i]), 1)
        past = AMT.iloc[max(0, i - 20):i]
        o["amtR"] = r1(float(AMT.iloc[i] / past.mean()), 2) if len(past) >= 10 and past.mean() > 0 else None   # 较前 20 日均值的倍数
        if BR is not None and pd.notna(BR.iloc[i]) and o["avg"] is not None:
            o["bench"] = r1(float(BR.iloc[i]) * 100, 2)
            o["rel"] = r1(o["avg"] - o["bench"], 2)
        if i > 0:
            yz = U.iloc[i - 1] & live
            m = int(yz.sum())
            if m:
                rr = c[yz] * 100
                o["me"] = {"n": m, "med": r1(float(rr.median()), 2), "avg": r1(float(rr.mean()), 2),
                           "red": r1(float((rr > 0).mean()) * 100, 0), "again": int((U.iloc[i] & yz).sum())}
                pr = {}
                ys = S.iloc[i - 1]
                for k, sel in (("1进2", ys == 1), ("2进3", ys == 2), ("3板以上", ys >= 3)):
                    sel = sel & yz
                    pr[k] = [int((U.iloc[i] & sel).sum()), int(sel.sum())]
                o["promo"] = pr
                o["promoAll"] = r1(o["me"]["again"] / m * 100, 0)
        return o

    lo = max(1, len(dates) - (show + win))
    hist = [day(i) for i in range(lo, len(dates))]

    def pctl(vals: list, v) -> float | None:
        xs = [x for x in vals if x is not None]
        if v is None or len(xs) < 20:
            return None
        return (sum(x < v for x in xs) + 0.5 * sum(x == v for x in xs)) / len(xs) * 100

    PARTS = [("upRatio", "上涨家数占比", lambda o: o.get("upRatio")), ("zt", "涨停家数", lambda o: o.get("zt")),
             ("seal", "封板率", lambda o: o.get("seal")), ("me", "赚钱效应", lambda o: (o.get("me") or {}).get("med")),
             ("promo", "晋级率", lambda o: o.get("promoAll"))]
    for j, o in enumerate(hist):
        w = hist[max(0, j - win + 1): j + 1]
        parts = []
        for k, label, f in PARTS:
            q = pctl([f(x) for x in w], f(o))
            parts.append({"k": k, "t": label, "v": f(o), "p": r1(q, 0)})
        ps = [x["p"] for x in parts if x["p"] is not None]
        o["score"] = r1(sum(ps) / len(ps), 0) if ps else None
        o["label"] = next(lb for th, lb in MOOD_LABELS if o["score"] is None or o["score"] < th) if o["score"] is not None else None
        o["parts"] = parts
    series = hist[-show:]
    today, yday = series[-1], series[-2] if len(series) > 1 else {}
    i = len(dates) - 1

    def snap(i: int) -> dict:
        """第 i 个交易日的盘面细节：连板天梯、炸板、跌停、趋势股、板块强弱、主题指数、近 5 日相对大盘、涨跌幅榜。"""
        # 连板天梯：今天每个高度的涨停股；每层附“昨天下面一层几只接上了”
        Z5 = U.iloc[max(0, i - 4): i + 1].sum()   # 近 5 个交易日（含今天）的涨停次数
        ladder = {}
        for sid in U.columns[U.iloc[i]]:
            h = int(S.iloc[i][sid])
            p = meta[sid]
            ladder.setdefault(h, []).append({"n": p["n"], "c": p["c"], "tier": p.get("tier"), "l": p.get("l"), "z5": int(Z5[sid])})
        lad = []
        for h in sorted(ladder, reverse=True):
            prev_n = int(((S.iloc[i - 1] == h - 1) & U.iloc[i - 1]).sum()) if h > 1 else None   # 昨天 h-1 板的家数
            lad.append({"h": h, "names": ladder[h], "from": prev_n})
        broke = [{"n": meta[s]["n"], "c": meta[s]["c"], "tier": meta[s].get("tier"), "chg": r1(float(C.iloc[i][s]) * 100, 2)}
                 for s in U.columns[T.iloc[i] & ~U.iloc[i]]]
        dts = [{"n": meta[s]["n"], "c": meta[s]["c"], "tier": meta[s].get("tier")} for s in U.columns[D.iloc[i]]]
        # 趋势股：近 5 日涨停 ≥2 次、今天没有涨停
        trend = sorted([{"n": meta[s]["n"], "c": meta[s]["c"], "tier": meta[s].get("tier"), "z5": int(Z5[s]),
                         "chg": r1(float(C.iloc[i][s]) * 100, 2) if pd.notna(C.iloc[i][s]) else None}
                        for s in U.columns[(Z5 >= 2) & ~U.iloc[i]]], key=lambda x: (-x["z5"], -(x["chg"] or -99)))

        # 板块强弱：产业链六个环节当日等权涨跌、上涨占比、涨停数、近 5 日涨跌
        w5 = slice(max(0, i - 4), i + 1)
        c5 = (1 + C.iloc[w5].fillna(0)).prod() - 1
        layers, la20 = [], {}
        for lname in ["算力", "数据", "仿真", "传感器", "本体", "应用"]:
            ids = [s for s in C.columns if meta[s].get("l") == lname and pd.notna(C.iloc[i][s])]
            if not ids:
                continue
            cc = C.iloc[i][ids]
            best = cc.idxmax()
            la = A[[x for x in ids if x in A]].where(C[[x for x in ids if x in A]].notna()).sum(axis=1) / 1e8
            lpast = la.iloc[max(0, i - 20):i]
            la20[lname] = r1(float(la.iloc[max(0, i - 19): i + 1].mean()), 1)   # 盘中实时：下一交易日的“前 20 日均值”
            layers.append({"l": lname, "n": len(ids), "avg": r1(float(cc.mean()) * 100, 2), "up": r1(float((cc > 0).mean()) * 100, 0),
                           "amt": r1(float(la.iloc[i]), 1), "amtR": r1(float(la.iloc[i] / lpast.mean()), 2) if len(lpast) >= 10 and lpast.mean() > 0 else None,
                           "zt": int(U.iloc[i][ids].sum()), "d5": r1(float(c5[ids].mean()) * 100, 2),
                           "lead": {"n": meta[best]["n"], "chg": r1(float(cc[best]) * 100, 2)}})
        layers.sort(key=lambda x: -(x["avg"] or -99))
        themes = []
        for b in board:
            if b.get("market") == "A股" and b.get("series") and b.get("dates"):
                k = bisect.bisect_right(b["dates"], dates[i]) - 1   # 该指数在第 i 天（或之前最近一天）的位置
                sr = b["series"]
                ok_ = lambda a: 0 <= a <= k and sr[a] is not None and sr[k] is not None
                themes.append({"t": b["theme"], "day": r1((sr[k] / sr[k - 1] - 1) * 100, 2) if ok_(k - 1) else None,
                               "d5": r1((sr[k] / sr[k - 5] - 1) * 100, 2) if ok_(k - 5) else None})
        # 近 5 日：候选池等权（各股 5 日涨跌的平均）对中证全指
        rel5 = None
        if BR is not None and i >= 4 and BR.iloc[w5].notna().all():
            p5 = float(c5[C.iloc[w5].notna().all()].mean()) * 100
            b5 = float((1 + BR.iloc[w5]).prod() - 1) * 100
            rel5 = {"pool": r1(p5, 2), "bench": r1(b5, 2), "rel": r1(p5 - b5, 2)}
        # 今日涨跌幅榜：涨幅、跌幅各前 5，附量比（今日成交量 ÷ 前 5 日均量）
        ci = C.iloc[i].dropna()
        def mover(sid: str) -> dict:
            p = meta[sid]
            vr = None
            if sid in V:
                pv = V[sid].iloc[max(0, i - 5):i].mean()
                vr = r1(float(V[sid].iloc[i] / pv), 2) if pd.notna(pv) and pv > 0 and pd.notna(V[sid].iloc[i]) else None
            return {"n": p["n"], "c": p["c"], "l": p.get("l"), "tier": p.get("tier"), "chg": r1(float(ci[sid]) * 100, 2), "vr": vr,
                    "amt": r1(float(A[sid].iloc[i]) / 1e8, 2) if sid in A and pd.notna(A[sid].iloc[i]) and A[sid].iloc[i] >= 1e6 else None,   # 不足 100 万多为成交量单位异常（北交所），不显示
                    "zt": bool(U.iloc[i][sid]), "zb": bool(T.iloc[i][sid] and not U.iloc[i][sid])}
        srt = ci.sort_values()
        movers = {"up": [mover(x) for x in srt.index[::-1][:5]], "down": [mover(x) for x in srt.index[:5]]}
        return {"ladder": lad, "broke": broke, "down": dts, "trend": trend, "layers": layers, "la20": la20, "themes": themes, "rel5": rel5, "movers": movers}

    i = len(dates) - 1
    cur = snap(i)
    lad, broke, dts, trend, layers, la20, themes, rel5, movers = (cur[k] for k in ("ladder", "broke", "down", "trend", "layers", "la20", "themes", "rel5", "movers"))
    # 交易日回看：近 show 个交易日（不含最新一天）每天的完整盘面
    days = {}
    for j in range(max(0, len(series) - show), len(series) - 1):
        o, ii = series[j], dates.index(series[j]["d"])
        x = snap(ii)
        x.pop("la20")
        yo = series[j - 1] if j > 0 else (hist[len(hist) - len(series) + j - 1] if len(hist) > len(series) - j else {})
        w20 = [h for h in hist[: len(hist) - len(series) + j + 1][-20:] if h.get("seal") is not None]
        days[o["d"]] = dict(x, today=o, yday={k: yo.get(k) for k in ("zt", "zb", "dt", "seal", "height", "upRatio", "score", "label", "promoAll")},
                              seal20=r1(sum(h["seal"] for h in w20) / len(w20), 0) if w20 else None)

    bt = mood_backtest(dates, hist, lo, day, PARTS, pctl, win, C, U, S, meta, board)
    tiers = [meta[s].get("tier") for s in C.columns]
    # 盘中实时（前端用腾讯实时价格按同一口径算“今天”）需要的、截至最近收盘日的状态：
    # base[代码] = [连板数, 近 4 日涨停次数, 近 5 日均量（股）, 近 4 日累计涨跌, 上市不足 5 日]
    base = {}
    for sid in C.columns:
        v5 = V[sid].iloc[max(0, i - 4): i + 1].mean() if sid in V else None
        r4 = C[sid].iloc[-4:]
        base[meta[sid]["c"]] = [int(S.iloc[i][sid]), int(U.iloc[max(0, i - 3): i + 1][sid].sum()),
                                r1(float(v5), 0) if v5 is not None and pd.notna(v5) else None,
                                r1(float((1 + r4.fillna(0)).prod() - 1), 5), 1 if nrow[sid] < 5 else 0]
    rt = {"base": base, "win": {k: [f(x) for x in hist[-(win - 1):]] for k, _, f in PARTS},
          "amt20": [r1(float(x), 1) for x in AMT.iloc[max(0, i - 19): i + 1]], "la20": la20,
          "br4": r1(float((1 + BR.iloc[-4:]).prod() - 1), 5) if BR is not None and BR.iloc[-4:].notna().all() else None,
          "bench": "sh000985", "labels": MOOD_LABELS}
    return {"ok": True, "asOf": today["d"], "n": today["n"], "nCore": tiers.count("core"), "nWatch": tiers.count("watch"),
            "today": today, "yday": {k: yday.get(k) for k in ("zt", "zb", "dt", "seal", "height", "upRatio", "score", "label", "promoAll")},
            "series": [{k: o.get(k) for k in ("d", "zt", "zb", "dt", "upRatio", "score", "promoAll", "avg", "amt", "amtR", "rel")} | {"me": (o.get("me") or {}).get("med")} for o in series],
            "rel5": rel5, "movers": movers,
            "seal20": r1(sum(o["seal"] for o in series if o.get("seal") is not None) / max(1, sum(o.get("seal") is not None for o in series)), 0),
            "ladder": lad, "broke": broke, "down": dts, "trend": trend, "layers": layers, "themes": themes, "rule": MOOD_RULE, "rt": rt, "days": days, "bt": bt}


CYC_HI, CYC_LO, CYC_EMA = 60, 40, 5   # 情绪周期：情绪分 5 日指数平滑后升破 60 进入升温，跌破 40 记退潮结束
PHASES = ["冰点", "修复", "发酵", "高潮", "分歧", "退潮"]
PH_TURN, PH_BANDS, PH_HY = 8, (35, 50, 62), 2   # 阶段：平滑值回撤/反弹超过 8 分才算转向；35/50/62 分档，越线 2 分才换档


def mood_phases(E: list) -> list:
    """每天的情绪阶段（PHASES 的序号）。方向：平滑值从最近的高点回落超过 PH_TURN 记为转弱，从最近的低点回升超过 PH_TURN 记为转强；
    档位：≤35 冰点区，35–50 低位，50–62 中高位，≥62 高位（带 PH_HY 的回滞，避免在线附近来回跳）。
    冰点区一律记冰点；转强时低位为修复、中高位为发酵、高位为高潮；转弱时中高位及以上为分歧、低位为退潮。"""
    out, d, ext, z = [], 0, None, None
    zone = lambda e: 0 if e <= PH_BANDS[0] else 1 if e < PH_BANDS[1] else 2 if e < PH_BANDS[2] else 3
    for e in E:
        if e is None:
            out.append(None)
            continue
        if ext is None:
            ext, d, z = e, (1 if e >= 50 else -1), zone(e)
        if d > 0:
            if e > ext:
                ext = e
            elif e < ext - PH_TURN:
                d, ext = -1, e
        else:
            if e < ext:
                ext = e
            elif e > ext + PH_TURN:
                d, ext = 1, e
        while z < 3 and e >= PH_BANDS[z] + PH_HY:
            z += 1
        while z > 0 and e <= PH_BANDS[z - 1] - PH_HY:
            z -= 1
        out.append(0 if z == 0 else (1 if z == 1 else 3 if z == 3 else 2) if d > 0 else (4 if z >= 2 else 5))
    return out


def mood_backtest(dates, hist, lo, day, PARTS, pctl, win, C, U, S, meta, board) -> dict:
    """情绪周期：把情绪分往前补算到行情起点（需满 win 个交易日才计分），做 5 日指数平滑，
    用 60/40 两条线切分出一轮轮“低点 → 高点 → 下一个低点”的周期；每轮给出升温和退潮天数、指数表现、龙头、主线环节和核心票。"""
    allh = [day(i) for i in range(1, lo)] + hist   # allh[k] 对应 dates[k + 1]
    I, Sc = [], []
    for k in range(win - 1, len(allh)):
        w = allh[k - win + 1: k + 1]
        ps = [pctl([f(x) for x in w], f(allh[k])) for _, _, f in PARTS]
        ps = [x for x in ps if x is not None]
        I.append(k + 1)
        Sc.append(r1(sum(ps) / len(ps), 0) if ps else None)
    if len(I) < 60:
        return {"ok": False}
    n, last = len(I), len(dates) - 1
    al, E, v = 2 / (CYC_EMA + 1), [], None
    for x in Sc:
        if x is not None:
            v = x if v is None else v + al * (x - v)
        E.append(v)
    pl = (1 + C.mean(axis=1, skipna=True).fillna(0)).cumprod()   # 候选池等权
    PL = [float(x) for x in pl]
    bA = next((b for b in board if b.get("market") == "A股" and b.get("theme") == "物理AI" and b.get("dates")), None)
    ixm = dict(zip(bA["dates"], bA["series"])) if bA else {}
    IX = [ixm.get(d) for d in dates]
    ret = lambda L, a, b: r1((L[b] / L[a] - 1) * 100, 2) if 0 <= a <= b <= last and L[a] and L[b] else None
    # 切分：下降状态里记最低点；升破 HI 时，从这个最低点开一轮；升温状态里记最高点；跌破 LO 时这一轮的升温结束、进入下一轮的寻底
    st, low, cur, cyc = "down", 0, None, []
    for k in range(n):
        x = E[k]
        if x is None:
            continue
        if st == "down":
            if E[low] is None or x < E[low]:
                low = k
            if x >= CYC_HI:
                st, cur = "up", {"a": low, "p": k}
        else:
            if x > E[cur["p"]]:
                cur["p"] = k
            if x <= CYC_LO:
                st, low = "down", k
                cyc.append(cur)
                cur = None
    if cur:
        cyc.append(dict(cur, ph="up"))
    for j, c in enumerate(cyc):
        c["b"] = cyc[j + 1]["a"] if j + 1 < len(cyc) else n - 1
        if j + 1 == len(cyc) and "ph" not in c:
            c["ph"] = "down"   # 最后一轮：还没出现下一次升温，低点未确认
    sm, out = {}, []
    H = [int(S.iloc[i].max()) for i in I]
    for c in cyc:
        ka, kp, kb = c["a"], c["p"], c["b"]
        ia, ip, ib = I[ka], I[kp], I[kb]
        seg = slice(ia + 1, ib + 1)
        zc, hm = U.iloc[seg].sum(), S.iloc[seg].max()
        up_r = (1 + C.iloc[ia + 1: ip + 1].fillna(0)).prod() - 1
        dn_r = (1 + C.iloc[ip + 1: ib + 1].fillna(0)).prod() - 1
        alive = C.iloc[seg].notna().any()
        hmax = int(hm.max()) if len(hm) else 0
        lead = []
        for x in [x for x in hm.index if hmax > 0 and hm[x] == hmax][:3]:
            j = int(S.iloc[seg][x].values.argmax()) + ia + 1   # 第一次达到最高板的那天
            sm[meta[x]["c"]] = [meta[x]["n"], meta[x].get("l") or "", meta[x].get("tier") or ""]
            lead.append({"c": meta[x]["c"], "d": dates[j], "a5": r1((float((1 + C[x].iloc[j + 1: j + 6].fillna(0)).prod()) - 1) * 100, 1) if j + 5 <= last else None})
        ids = sorted([x for x in zc.index if zc[x] > 0], key=lambda x: (-zc[x], -hm[x], -up_r[x]))[:15]
        if len(ids) < 10:
            ids += [x for x in up_r[alive].sort_values(ascending=False).index if x not in ids][: 10 - len(ids)]
        lay = {}
        for x in zc.index:
            if zc[x] > 0:
                k_ = meta[x].get("l") or "其他"
                lay[k_] = lay.get(k_, 0) + int(zc[x])
        st_ = []
        for x in ids:
            sm[meta[x]["c"]] = [meta[x]["n"], meta[x].get("l") or "", meta[x].get("tier") or ""]
            st_.append([meta[x]["c"], int(zc[x]), int(hm[x]), r1(float(up_r[x]) * 100, 1), r1(float(dn_r[x]) * 100, 1)])
        zs = [allh[i - 1]["zt"] for i in I[ka + 1: kb + 1]] or [0]
        km = ka + 1 + zs.index(max(zs)) if kb > ka else ka
        out.append({"ka": ka, "kp": kp, "kb": kb, "ph": c.get("ph", ""), "up": kp - ka, "dn": kb - kp,
                    "pkE": r1(E[kp], 0), "pkS": max([x for x in Sc[ka: kb + 1] if x is not None] or [0]),
                    "ztUp": int(U.iloc[ia + 1: ip + 1].values.sum()), "ztAll": int(zc.sum()), "ztMax": max(zs), "ztMaxD": dates[I[km]],
                    "h": hmax, "lead": lead, "ixU": ret(IX, ia, ip), "ixD": ret(IX, ip, ib), "plU": ret(PL, ia, ip), "plD": ret(PL, ip, ib),
                    "p5": ret(IX, ip, ip + 5), "lay": lay, "st": st_})
    def top(i: int) -> str:   # 当天连板最高的股票（≥2 板，最多 2 只）
        h = int(S.iloc[i].max())
        return "、".join(meta[x]["n"] for x in S.columns[S.iloc[i] == h][:2]) if h >= 2 else ""
    hh = [allh[i - 1] for i in I]
    return {"ok": True, "d": [dates[i] for i in I], "s": Sc, "e": [r1(x, 1) if x is not None else None for x in E],
            "ph": mood_phases(E), "phases": PHASES,
            "zt": [o["zt"] for o in hh], "dt": [o["dt"] for o in hh], "zb": [o["zb"] for o in hh], "seal": [o.get("seal") for o in hh],
            "pr": [o.get("promoAll") for o in hh], "top": [top(i) for i in I], "h": H, "ix": [r1(IX[i], 1) if IX[i] else None for i in I],
            "cyc": out, "sm": sm, "hi": CYC_HI, "lo": CYC_LO, "ema": CYC_EMA, "labels": MOOD_LABELS, "idxName": "A股物理AI指数", "win": win}


MOVE_TYPES = ["封涨停板", "打开涨停板", "火箭发射", "大笔买入", "高台跳水", "大笔卖出", "封跌停板"]


def tape_extras(tape: dict, pool: list[dict]) -> dict:
    """给“今日盘面”补三样只有当天才有的数据：东财涨停池的封板时间和炸板次数、iFinD 的涨停原因、东财盘口异动。"""
    if not tape.get("ok"):
        return tape
    d = tape["asOf"]
    by = {p["c"]: p for p in pool if p["m"] == "A股" and not p["control"]}
    hm = lambda v: (lambda x: f"{x[:2]}:{x[2:4]}")(str(v).split(".")[0].zfill(6)) if v is not None and str(v).strip() not in ("", "nan", "-") else None

    # 1. 东财涨停池、炸板池：首次和最后封板时间、炸板次数、封板资金
    info: dict[str, dict] = {}
    for fn in ("stock_zt_pool_em", "stock_zt_pool_zbgc_em"):
        try:
            df = call(fn, date=d.replace("-", ""))
            for _, r in df.iterrows():
                c = str(r["代码"]).zfill(6)
                if c in by:
                    info[c] = {"first": hm(r.get("首次封板时间")), "last": hm(r.get("最后封板时间")),
                               "open": int(r["炸板次数"]) if pd.notna(r.get("炸板次数")) else None,
                               "fund": r1(float(r["封板资金"]) / 1e8, 2) if pd.notna(r.get("封板资金")) else None}
            time.sleep(PAUSE)
        except Exception as e:
            ISSUES.append(f"东财{'涨停池' if fn == 'stock_zt_pool_em' else '炸板池'}取数失败（{type(e).__name__}），封板时间不显示")

    # 2. iFinD 涨停原因类别（按日缓存）
    zt_codes = [x["c"] for r in tape["ladder"] for x in r["names"]]
    f = CACHE / "ifind" / f"ztr_{d}.json"
    reasons: dict = json.loads(f.read_text(encoding="utf-8")) if f.exists() else {}
    need = [c for c in zt_codes if c not in reasons]
    key = ENV.get("IFIND_MCP_KEY", "")
    if need and key:
        ifd = IFD.get("ifd") or ifind.IFind(key, CACHE, ISSUES)
        try:
            for k in range(0, len(need), 30):
                q = "、".join(ifind.ifind_code("A股", c) for c in need[k:k + 30]) + f" {d[:4]}年{d[5:7]}月{d[8:]}日的涨停原因类别"
                for r in ifind.parse_tables(ifd.ask("stock", "search_stocks", q)):
                    c = str(r.get("股票代码", "")).split(".")[0]
                    v = next((str(v).strip() for kk, v in r.items() if kk.startswith("涨停原因")), "")
                    if c:
                        reasons[c] = v
            for c in need:
                reasons.setdefault(c, "")
            f.parent.mkdir(exist_ok=True)
            f.write_text(json.dumps(reasons, ensure_ascii=False), encoding="utf-8")
        except Exception as e:
            ISSUES.append(f"iFinD 涨停原因取数失败（{type(e).__name__}）")
    for r in tape["ladder"]:
        for x in r["names"]:
            x["why"] = reasons.get(x["c"]) or ""
            x.update({k: v for k, v in info.get(x["c"], {}).items() if v is not None})
    for x in tape["broke"]:
        x.update({k: v for k, v in info.get(x["c"], {}).items() if v is not None and k in ("first", "open")})
    for side in ("up", "down"):
        for x in tape["movers"][side]:
            if x.get("zt"):
                x["why"] = reasons.get(x["c"]) or ""
    # 交易日回看：往日的涨停原因只用已缓存的结果，不额外调用 iFinD
    for d_, day_ in (tape.get("days") or {}).items():
        f_ = CACHE / "ifind" / f"ztr_{d_}.json"
        if not f_.exists():
            continue
        rs_ = json.loads(f_.read_text(encoding="utf-8"))
        for r in day_["ladder"]:
            for x in r["names"]:
                x["why"] = rs_.get(x["c"]) or ""
        for side in ("up", "down"):
            for x in day_["movers"][side]:
                if x.get("zt"):
                    x["why"] = rs_.get(x["c"]) or ""

    # 3. 东财盘口异动：只反映最近一个交易日；交易时间内运行时数据不完整，跳过
    now = dt.datetime.now()
    tape["moves"] = None
    if not (now.weekday() < 5 and dt.time(9, 15) <= now.time() <= dt.time(15, 5)):
        agg: dict = {}
        ok = 0
        for t in MOVE_TYPES:
            try:
                df = call("stock_changes_em", symbol=t)
                ok += 1
                for _, r in df.iterrows():
                    c = str(r["代码"]).zfill(6)
                    if c not in by:
                        continue
                    tm = str(r["时间"])[:5]
                    k = (c, t)
                    if k not in agg:
                        agg[k] = {"t": tm, "c": c, "n": by[c]["n"], "tier": by[c].get("tier"), "type": t, "k": 0}
                    agg[k]["k"] += 1
                    agg[k]["t"] = min(agg[k]["t"], tm)
                time.sleep(PAUSE)
            except Exception as e:
                ISSUES.append(f"东财盘口异动（{t}）取数失败（{type(e).__name__}）")
        if ok:
            tape["moves"] = sorted(agg.values(), key=lambda x: x["t"])
            # 接口只给当天时间、不带日期：交易日收盘后取到的是今天的，其余时段是最近一个交易日（即日线最新一天）
            tape["movesD"] = dt.date.today().isoformat() if now.weekday() < 5 and now.time() > dt.time(15, 5) else d
    return tape


# ───────────────────────── 主流程 ─────────────────────────
def tech_out(tech: dict, events: list[dict], cal: list[dict]) -> dict:
    """重点公司技术链：techchain.json 的节点 + 事件库里该公司的事件（日期相差 3 天以内视为同一节点）+ 催化日历里还没发生的事件。"""
    today = dt.date.today().isoformat()
    out = {"routes": tech["routes"], "stages": tech["stages"], "companies": []}
    for c in tech["companies"]:
        nodes = [dict(g, kind="gen") for g in c["gens"]]
        for e in events:
            if e.get("co") != c["co"]:
                continue
            m = next((n for n in nodes if n["kind"] == "gen" and "ev" not in n
                      and abs((dt.date.fromisoformat(n["d"]) - dt.date.fromisoformat(e["d"])).days) <= 3), None)
            info = {"ev": e["name"], "evd": e["d"], "grade": e.get("grade"), "pass": e.get("pass"), "type": e["type"], "auto": e.get("auto", False)}
            if m:
                m.update(info)
            else:
                nodes.append({"d": e["d"], "n": e["name"], "line": "事件库", "route": "", "stage": "", "p": "", "src": e.get("src", ""), "kind": "ev"} | info)
        for it in cal:
            if it.get("co") == c["co"] and it["when"] >= today:
                nodes.append({"d": it["when"], "n": it["title"], "label": it["label"], "kind": "future", "grade": it.get("grade"), "type": it["type"]})
        nodes.sort(key=lambda n: n["d"])
        out["companies"].append({k: v for k, v in c.items() if k not in ("gens", "alias")} | {"nodes": nodes})
    return out


def _cal_match(it: dict, events: list[dict]) -> bool:
    """日程是否已在事件库里：前后 3 天内，同名（key 正则）或同一具体发起方。"""
    d0 = dt.date.fromisoformat(it["when"])
    re_ = re.compile(it["key"], re.I) if it.get("key") else None
    for e in events:
        if abs((dt.date.fromisoformat(e["d"]) - d0).days) <= 3 and ((re_ and re_.search(e["name"])) or
                                                                   (it.get("co") not in (None, "", "行业", "其他", "政府") and e.get("co") == it.get("co"))):
            return True
    return False


def merge_calendar(cal: list[dict], news: list[dict], pool: list[dict], events: list[dict], today: str) -> list[dict]:
    out = [dict(c) for c in cal]
    # 新闻里预告的日程（大模型抽取），和人工日程重复的不收
    try:
        auto = llm_calendar([n["title"] for n in news if n.get("cat")], today)   # 只看大模型标为“可能催化”的新闻，避免收进不相关的日程
    except Exception as e:
        auto = []
        ISSUES.append(f"新闻日程抽取失败（{type(e).__name__}）")
    known = set(json.loads((HERE / "events.json").read_text(encoding="utf-8")).get("focus", [])) | {p["n"] for p in pool} | \
        {c["co"] for c in json.loads((HERE / "techchain.json").read_text(encoding="utf-8"))["companies"]}
    for a in sorted(auto, key=lambda x: x["when"]):
        if a["co"] not in known:   # 只收重点公司、候选池公司和技术链公司发起的日程
            continue
        d0 = dt.date.fromisoformat(a["when"])
        if any(abs((dt.date.fromisoformat(c["when"]) - d0).days) <= 3 and (c.get("co") == a["co"] or c["title"][:6] == a["title"][:6]) for c in out):
            continue
        out.append({"when": a["when"], "label": a["when"][5:] if a["precise"] else f"{int(a['when'][5:7])} 月", "sure": a["precise"], "region": a["region"],
                    "type": a["type"], "title": a["title"], "co": a["co"], "src": "新闻：" + a["news"][:60], "auto": True})
    # 年报预约披露日期（iFinD）：指数成分按日期合并成一条
    key = ENV.get("IFIND_MCP_KEY", "")
    if key:
        try:
            ifd = IFD["ifd"] or ifind.IFind(key, CACHE, ISSUES)
            core = [p for p in pool if p["m"] == "A股" and p["themes"] and not p["control"]]
            dd = ifind.disclosure_dates(ifd, core)
            by: dict[str, list[str]] = {}
            for p in core:
                d = dd.get(ifind.match_key(p["c"]))
                if d and d >= today:
                    by.setdefault(d, []).append(p["n"])
            for d, ns in sorted(by.items()):
                out.append({"when": d, "label": d[5:], "sure": True, "region": "国内", "type": "财报", "co": "行业", "src": "iFinD 预约披露",
                            "title": "年报预约披露：" + "、".join(ns[:4]) + (f" 等 {len(ns)} 家" if len(ns) > 4 else "")})
        except Exception as e:
            ISSUES.append(f"年报预约披露日期取数失败（{type(e).__name__}）")
    # 已过去 1–14 天、事件库里还没有的日程：转为待确认事件，人工确认后进入事件回溯
    try:
        pend = scan._load(scan.PEND_F, [])
        ids = {x["id"] for x in pend}
        added = 0
        for c in out:
            gap = (dt.date.fromisoformat(today) - dt.date.fromisoformat(c["when"])).days
            if 1 <= gap <= 14 and c.get("sure") and c["type"] != "财报" and not _cal_match(c, events):
                pid = "c" + hashlib.md5((c["when"] + c["title"]).encode("utf-8")).hexdigest()[:8]
                if pid not in ids:
                    pend.append({"id": pid, "d": c["when"], "name": c["title"], "co": c.get("co", "其他"), "type": c["type"], "origin": c["region"],
                                 "src": "催化日历", "url": c["src"] if str(c.get("src", "")).startswith("http") else "", "key": c.get("key", ""), "status": "pending"})
                    added += 1
        if added:
            scan._save(scan.PEND_F, pend)
            print(f"  催化日历：{added} 条已过期日程转为待确认事件", flush=True)
    except Exception as e:
        ISSUES.append(f"催化日历过期检查失败（{type(e).__name__}）")
    return sorted(out, key=lambda c: c["when"])


def main() -> None:
    global REFRESH
    ap = argparse.ArgumentParser()
    ap.add_argument("--refresh", action="store_true", help="忽略缓存，全部重新抓取")
    ap.add_argument("--skip-social", action="store_true", help="跳过新闻和舆情（调试用）")
    args = ap.parse_args()
    REFRESH = args.refresh

    cfg = json.loads((HERE / "indices.json").read_text(encoding="utf-8"))
    ucfg = json.loads((HERE / "universe.json").read_text(encoding="utf-8"))
    evcfg = json.loads((HERE / "events.json").read_text(encoding="utf-8"))
    cal = json.loads((HERE / "calendar.json").read_text(encoding="utf-8"))["items"]
    reports = cfg["reports"]
    pool = assemble_universe(cfg, ucfg)
    for p in pool:
        p["id"] = f"{p['m']}:{p['c']}"
        p["show"] = p["n"] in cfg["show"]
    print(f"候选池 {len(pool)} 只（A 股 {sum(p['m'] == 'A股' for p in pool)}，港股 {sum(p['m'] == '港股' for p in pool)}，美股 {sum(p['m'] == '美股' for p in pool)}）", flush=True)

    # 代码与名称核对：A 股对照交易所的代码名称表；研报点名的对不上就剔除，官方成分直接用交易所名称
    try:
        tbl = ak.stock_info_a_code_name()
        names = dict(zip(tbl["code"], tbl["name"]))
        for p in list(pool):
            if p["m"] != "A股":
                continue
            real = re.sub(r"-[A-Z]+$", "", str(names.get(p["c"], "")).replace(" ", ""))
            if not real:
                ISSUES.append(f"{p['n']} 的代码 {p['c']} 不在交易所名称表中，已剔除，待核对")
                pool.remove(p)
            elif real != p["n"]:
                if (p["in"] or p["control"]) and not p.get("src_pool"):
                    ISSUES.append(f"{p['n']} 的代码 {p['c']} 在交易所名称表中对应“{real}”，已剔除，待核对")
                    pool.remove(p)
                else:
                    p["n"] = real
    except Exception as e:
        ISSUES.append(f"A 股代码名称表取数失败，未做核对（{type(e).__name__}）")

    # 1. 行情
    px: dict[str, pd.DataFrame] = {}
    for i, p in enumerate(pool, 1):
        df = stock_px(p["m"], p["c"])
        print(f"[{i}/{len(pool)}] {p['n']} {p['c']}: {'失败' if df is None else str(len(df)) + ' 行，至 ' + df['date'].iloc[-1]}", flush=True)
        if df is not None:
            px[p["id"]] = df
    bench = {m: index_px(b["code"]) for m, b in BENCH.items()}
    official = {o["key"]: index_px(o["key"]) for o in OFFICIAL}
    for m, b in bench.items():
        print(f"基准 {BENCH[m]['name']}: {'失败' if b is None else '至 ' + b['date'].iloc[-1]}", flush=True)

    # 2. 业务纯度（A 股候选）与分层
    global PURITY
    print("业务纯度…", flush=True)
    PURITY = build_purity(pool)
    classify(pool, ucfg, PURITY)
    snap = valuation_snapshot(pool)
    caps = {p["id"]: (snap.get(ifind.match_key(ifind.ifind_code(p["m"], p["c"])), {}) or {}).get("cap") for p in pool}

    # 3. 指数：核心成分，市值加权、权重上限 10%、半年调整一次，基日 2023-12-29 = 1000
    def norm_base(df):
        if df is None:
            return pd.Series(dtype=float)
        s_ = df.set_index("date")["close"]
        s_ = s_[s_.index >= INDEX_BASE]
        return s_ / s_.iloc[0] * INDEX_POINT if len(s_) else s_

    levels: dict[tuple[str, str], pd.Series] = {}
    board = []
    for th in THEMES:
        for m in ["美股", "港股", "A股"]:
            mem = [p for p in pool if p["m"] == m and th in p["themes"] and p["id"] in px]
            res = cap_index(mem, px, caps, m, ucfg["liquidity"][m])
            lv = res["levels"]
            levels[(th, m)] = lv
            ok_ids = res.get("elig") or set()   # 最近一次调整日通过流动性和上市时间筛选的成分
            watch = [p for p in pool if p["m"] == m and (th in p.get("watch", []) or (th in p["themes"] and p["id"] not in ok_ids))]
            if len(lv) < 2 or len(ok_ids) < 3:   # 成分不足 3 只不编制，避免“一两只股票的指数”
                levels[(th, m)] = pd.Series(dtype=float)
                board.append({"theme": th, "market": m, "level": None, "n": len(ok_ids),
                              "core": [p["n"] for p in mem if p["id"] in ok_ids],
                              "watch": [{"n": p["n"], "c": p["c"], "why": p["why"] if th in p.get("watch", []) else "流动性或上市时间未达标"} for p in watch]})
                continue
            rows = []
            for p in mem:
                if p["id"] not in res["weights"]:
                    continue
                ins = [x for x in p["in"] if x["theme"] == th]
                last_d = str(px[p["id"]]["date"].iloc[-1])
                stale = (pd.Timestamp(lv.index[-1]) - pd.Timestamp(last_d)).days > 14
                rows.append(dict(member_stat(px[p["id"]]), n=p["n"], c=p["c"], w=r1(res["weights"][p["id"]] * 100, 1),
                                 cat="、".join(p.get("segs") or []) if p.get("src_pool") else "；".join(dict.fromkeys(x["cat"] for x in ins)) or "、".join(x for x in p["off"] if x != "人工补充") or "人工补充",
                                 why=p["why"] + (f"；行情停更于 {last_d}（可能停牌），按最后价格保留至下次调整" if stale else ""),
                                 reps=list(dict.fromkeys(x["rep"] for x in ins))))
            rows.sort(key=lambda r: -(r["w"] or 0))
            wl = []
            for p in watch:
                if p.get("src_pool"):   # 股票池：原因只写事实，业务描述单列
                    why_ = "未选入核心名单" if th in p.get("watch", []) else "核心名单内，流动性或上市时间未达标"
                else:
                    why_ = p["why"] if th in p.get("watch", []) else "流动性或上市时间未达标"
                wl.append({"n": p["n"], "c": p["c"], "why": why_, "seg": "、".join(p.get("segs") or []), "biz": p.get("desc", ""),
                           "ytd": member_stat(px[p["id"]])["ytd"] if p["id"] in px else None})
            b = norm_base(bench.get(m)).reindex(lv.index).ffill()
            cell = dict(stat(lv), theme=th, market=m, name=f"{m}{th}指数", n=len(rows), members=rows, watch=wl, rebal=res["rebal"],
                        dates=lv.index.tolist(), series=[r1(v, 1) for v in lv.tolist()],
                        bench={"name": BENCH[m]["name"], "series": [r1(v, 1) for v in b.tolist()]})
            if th == "机器人" and m == "A股" and official["H30590"] is not None:
                ref = norm_base(official["H30590"]).reindex(lv.index).ffill()
                cell["ref"] = {"name": "中证机器人指数 H30590", "series": [r1(v, 1) for v in ref.tolist()]}
            board.append(cell)
        parts = {m: levels[(th, m)] for m in ["美股", "港股", "A股"] if len(levels[(th, m)]) > 1}
        if len(parts) >= 2:   # 至少两个市场有指数才合成全球指数
            # 各市场日收益等权平均后累乘；某市场指数起步较晚时，从它起步那天起才计入
            rets = pd.concat({m: v.pct_change() for m, v in parts.items()}, axis=1).sort_index()
            g = INDEX_POINT * (1 + rets.mean(axis=1).fillna(0)).cumprod()
            levels[(th, "全球")] = g
            subs = [dict({k: v for k, v in stat(parts[m]).items() if k in ("day", "m1", "ytd")}, n=f"{m}{th}指数", c="", cat="分市场指数", reps=[], since="") for m in parts]
            board.append(dict(stat(g), theme=th, market="全球", name=f"全球{th}指数", n=len(subs), members=subs, composite=True,
                              dates=g.index.tolist(), series=[r1(v, 1) for v in g.tolist()], bench=None))
        else:
            board.append({"theme": th, "market": "全球", "level": None, "n": len(parts), "core": [], "watch": []})
    order = {m: i for i, m in enumerate(MARKETS)}
    board.sort(key=lambda c: (THEMES.index(c["theme"]), order[c["market"]]))
    for c in board:
        print(f"  {c.get('name', c['theme'] + c['market'])}: 成分 {c.get('n', 0)}，观察池 {len(c.get('watch', []))}，点位 {c.get('level')}", flush=True)

    # 3.2 板块对比：统一成周度
    chart_src = {
        "物理AI（A 股物理AI指数）": (lambda x: x / x.iloc[0] * 100 if x is not None and len(x) else None)(ytd_slice(levels[("物理AI", "A股")]) if len(levels.get(("物理AI", "A股"), [])) else None),
        "机器人（中证机器人 H30590）": level_from_close(official["H30590"]) if official["H30590"] is not None else None,
        "游戏（中证动漫游戏 930901）": level_from_close(official["930901"]) if official["930901"] is not None else None,
        "云计算（中证云计算与大数据 930851）": level_from_close(official["930851"]) if official["930851"] is not None else None,
    }
    chart_df = pd.DataFrame({k: v for k, v in chart_src.items() if v is not None and len(v)}).sort_index().ffill()
    chart = {"dates": [d[5:] for d in chart_df.index.tolist()], "full": chart_df.index.tolist(),
             "series": [{"name": k, "data": [r1(x, 1) for x in chart_df[k].tolist()]} for k in chart_df.columns]}

    # 5. 新闻与舆情
    news, cn, hn = [], {"hot": [], "xq": [], "hotTotal": 0}, {"weeks": [], "series": [], "top": []}
    moods = {"cn": None, "ov": None}
    research = {"ok": False, "reports": [], "notices": [], "rule": ""}
    annc: list[dict] = []
    if not args.skip_social:
        print("抓取新闻…", flush=True)
        news = fetch_news(pool)
        try:
            prev_news = json.loads((ROOT / "assets" / "js" / "live.js").read_text(encoding="utf-8").split("=", 1)[1].rstrip().rstrip(";")).get("news") or []
        except Exception:
            prev_news = []
        news = merge_news(news, prev_news)
        print(f"  {len(news)} 条（含上次保留）", flush=True)
        print("检索研报与公告（问财）…", flush=True)
        research = fetch_research(pool)
        if not research["ok"]:   # 问财额度用完且没有缓存时，沿用上一次生成的结果
            try:
                prev = json.loads((ROOT / "assets" / "js" / "live.js").read_text(encoding="utf-8").split("=", 1)[1].rstrip().rstrip(";")).get("research") or {}
                if prev.get("ok"):
                    research = prev | {"stale": True}
                    ISSUES.append("问财研报与公告本次没有取到，沿用上一次的结果")
            except Exception:
                pass
        print(f"  研报 {len(research['reports'])} 篇，公告 {len(research['notices'])} 条", flush=True)
        print("抓取池内公司公告（东方财富）…", flush=True)
        try:
            prev_ann = json.loads((ROOT / "assets" / "js" / "live.js").read_text(encoding="utf-8").split("=", 1)[1].rstrip().rstrip(";")).get("annc") or []
        except Exception:
            prev_ann = []
        annc = fetch_annc(pool, prev_ann)
        print(f"  {len(annc)} 条", flush=True)
        print("抓取舆情…", flush=True)
        cn = fetch_sentiment_cn(pool)
        hn = fetch_hn()
        ann = llm_annotate([n["title"] for n in news] + [t["title"] for t in hn["top"]])
        if LLM_STATE["ok"]:
            kept = []
            for n in news:
                a = ann.get(n["title"])
                if a is None:
                    kept.append(n)
                elif a["rel"]:
                    kept.append(dict(n, tag=a["tag"], sent=a["sent"], cat=a["cat"], zh=a["zh"]))
            news = kept
            for t in hn["top"]:
                a = ann.get(t["title"])
                if a:
                    t.update(sent=a["sent"], zh=a["zh"])
            moods = {
                "cn": mood([n["sent"] for n in news if n["region"] == "国内" and "sent" in n]),
                "ov": mood([n["sent"] for n in news if n["region"] == "海外" and "sent" in n] + [t["sent"] for t in hn["top"] if "sent" in t]),
            }

    # 3. 事件回溯
    tech = json.loads((HERE / "techchain.json").read_text(encoding="utf-8"))
    today_s = dt.date.today().isoformat()
    scanres = {"auto": [], "pending": [], "log": None}
    if not args.skip_social:
        print("扫描新事件…", flush=True)
        try:
            scanres = scan.run(tech, evcfg["events"], today_s, ISSUES)
            print(f"  {scanres['log']}", flush=True)
        except Exception as e:
            ISSUES.append(f"事件自动扫描失败（{type(e).__name__}: {str(e)[:60]}）")
            scanres["auto"] = json.loads((HERE / "events_auto.json").read_text(encoding="utf-8")) if (HERE / "events_auto.json").exists() else []
    else:
        scanres["auto"] = json.loads((HERE / "events_auto.json").read_text(encoding="utf-8")) if (HERE / "events_auto.json").exists() else []
    events = evcfg["events"] + [{k: v for k, v in e.items() if k != "key"} for e in scanres["auto"]]
    events.sort(key=lambda e: e["d"])
    gcfg = evcfg.get("grading", {})
    ment = scan.mentions(events + scanres["pending"], tech, {p["n"] for p in pool if p["m"] == "A股"}, today_s) if not args.skip_social else scan._load(scan.MENT_F, {})
    jx = {p["n"]: j for j, p in enumerate(pool)}
    for e in events:
        ms = ment.get(e["d"] + "|" + e["name"])
        if ms:
            e["ment"] = [[jx.get(m[0], -1), m[0], m[1], m[2], m[3]] for m in ms]
    # 市场概念板块（同花顺）：事件后板块指数相对中证全指的超额，只作炒作口径参考
    cpt_px = {}
    for c in tech["companies"]:
        for name in c.get("concepts", []):
            cpt_px[name] = cached("ths_" + re.sub(r"\W", "", name), [("同花顺", lambda n=name: ak.stock_board_concept_index_ths(symbol=n, start_date="20230701", end_date=TODAY)
                                                                   .rename(columns={"收盘价": "收盘", "开盘价": "开盘", "最高价": "最高", "最低价": "最低"}))])
    co_cpt = {c["co"]: c.get("concepts", []) for c in tech["companies"]}
    for e in events:
        rows = []
        for name in co_cpt.get(e.get("co"), []):
            df = cpt_px.get(name)
            c_ = event_cell(df, bench.get("A股"), "A股", e) if df is not None else None
            if c_:
                rows.append([name, c_["d1"], c_["d5"], c_["d20"]])
        if rows:
            e["cpt"] = rows
    cells = []
    for ev in events:
        row = []
        for j, p in enumerate(pool):
            df = px.get(p["id"])
            # 候选池全部标的都做事件回溯（标的选择里可搜索添加任意一只）；成分均值和级别检验仍只用物理AI指数成分
            row.append(event_cell(df, bench.get(p["m"]), p["m"], ev) if df is not None else None)
        cells.append(row)

    # 事件筛选：用三个维度判断事件有没有引起市场反应，按各市场物理AI指数成分统计
    #   显著性：成分当日超额收益的 |z| 平均值 ≥ 1.0（无事件时约 0.8）
    #   广度：|z| ≥ 2 的成分占比 ≥ 20%（无事件时约 5%）
    #   成交：成分当日成交量 / 前 20 日均量 的中位数 ≥ 1.3
    # 任一相关市场满足其中两项即保留：海外事件看三个市场，国内事件只看 A 股和港股
    # events.json 里标 keep 的强制保留，标 drop（写明理由）的强制剔除；事件后还没有交易日的暂时保留
    def med(xs):
        xs = sorted(xs)
        return None if not xs else (xs[len(xs) // 2] if len(xs) % 2 else (xs[len(xs) // 2 - 1] + xs[len(xs) // 2]) / 2)
    screen = []
    for i, ev in enumerate(events):
        per = {}
        for m in ["A股", "港股", "美股"]:
            cs = [cells[i][j] for j, p in enumerate(pool) if p["m"] == m and "物理AI" in p["themes"] and cells[i][j]]
            zs = [abs(c["z"]) for c in cs if c.get("z") is not None]
            vs = [c["vol"] for c in cs if c.get("vol") is not None]
            if len(zs) < 3:
                continue
            mz, br, mv = sum(zs) / len(zs), sum(1 for z in zs if z >= 2) / len(zs), med(vs)
            hits = (mz >= 1.0) + (br >= 0.2) + (mv is not None and mv >= 1.3)
            per[m] = {"n": len(zs), "mz": r1(mz, 2), "br": r1(br * 100, 0), "mv": r1(mv, 2) if mv is not None else None, "hits": hits}
        rel = [m for m in per if ev["origin"] == "海外" or m != "美股"]
        best = max(per[m]["hits"] for m in rel) if rel else None
        if ev.get("drop"):
            keep, why = False, "人工剔除：" + ev["drop"]
        elif ev.get("fail"):
            keep, why = False, "人工判定不计入：" + ev["fail"]
        elif ev.get("keep"):
            keep, why = True, "人工标注保留"
        elif best is None:
            keep, why = True, "事件后的交易日还不够，暂时保留"
        else:
            keep = best >= 2
            why = ("满足" if keep else "不满足") + "“任一相关市场至少两项达标”"
        screen.append({"name": ev["name"], "d": ev["d"], "type": ev["type"], "origin": ev["origin"], "keep": keep, "why": why, "m": per})
    keep_idx = [i for i, s_ in enumerate(screen) if s_["keep"]]
    dropped = [s_ for s_ in screen if not s_["keep"]]

    def grade_of(ev: dict) -> tuple[str, str]:
        if ev.get("grade"):
            return ev["grade"], "人工改定：" + ev.get("gradeWhy", "")
        lv = next((k for k, ts in gcfg.get("levels", {}).items() if ev["type"] in ts), "低")
        head = ev.get("co") in gcfg.get("head", [])
        if ev["type"] == "政策" and ev.get("co") == "政府":
            return "S", "国家级政策"
        if head and lv == "高":
            return "S", "头部公司 × " + ev["type"]
        if (head and lv == "中") or (not head and lv == "高"):
            return "A", ("头部公司" if head else "其他公司") + " × " + ev["type"]
        return "B", ("头部公司" if head else "其他发起方") + " × " + ev["type"]

    def ev_summary(i: int) -> dict:
        """三地物理AI成分的平均超额，以及各市场实测超额（5 日，缺则 1 日）最高、最低的 3 只。"""
        agg, mv = {}, {}
        for m in ["美股", "港股", "A股"]:
            core = [cells[i][j] for j, p in enumerate(pool) if p["m"] == m and "物理AI" in p["themes"] and cells[i][j]]
            agg[m] = {k: (r1(sum(c[k] for c in core if c[k] is not None) / max(1, sum(c[k] is not None for c in core)), 1)
                          if any(c[k] is not None for c in core) else None) for k in ("d1", "d5", "d20")} | {"n": len(core)}
            rows = [(j, cells[i][j]["d5"] if cells[i][j]["d5"] is not None else cells[i][j]["d1"]) for j, p in enumerate(pool)
                    if p["m"] == m and cells[i][j] and not p["control"] and (cells[i][j]["d5"] is not None or cells[i][j]["d1"] is not None)]
            rows.sort(key=lambda x: -x[1])
            mv[m] = {"up": [[j, r1(v, 1)] for j, v in rows[:3] if v > 0], "down": [[j, r1(v, 1)] for j, v in rows[::-1][:3] if v < 0]}
        return {"agg": agg, "mv": mv}

    for i, ev in enumerate(events):
        g, gw = grade_of(ev)
        ev.update({"grade": g, "gradeWhy": gw, "pass": screen[i]["keep"]}, **ev_summary(i))
    # 未通过筛选的事件（不含人工剔除的个股公告）：只留 1/5/20 日超额，不带走势，控制体积
    evx = []
    for i, ev in enumerate(events):
        if screen[i]["keep"] or ev.get("drop"):
            continue
        evx.append(dict({k: v for k, v in ev.items() if k not in ("keep", "drop", "fail")}, why=screen[i]["why"],
                        cells=[[c["d1"], c["d5"], c["d20"]] if c else None for c in cells[i]]))
    # 级别检验：各级事件的三地平均 |1 日超额|（国内事件只看 A 股和港股），以及通过筛选的比例
    grade_check = []
    for g in ("S", "A", "B"):
        idx = [i for i, ev in enumerate(events) if ev["grade"] == g and not ev.get("drop")]
        absd = []
        for i in idx:
            ms = [m for m in ("美股", "港股", "A股") if events[i]["origin"] == "海外" or m != "美股"]
            xs = [abs(events[i]["agg"][m]["d1"]) for m in ms if events[i]["agg"][m]["d1"] is not None]
            if xs:
                absd.append(sum(xs) / len(xs))
        grade_check.append({"g": g, "n": len(idx), "pass": sum(screen[i]["keep"] for i in idx),
                            "abs1": r1(sum(absd) / len(absd), 2) if absd else None})
    events_all = list(events)   # 含未通过筛选的，供技术链用
    events = [events[i] for i in keep_idx]
    cells = [cells[i] for i in keep_idx]
    cal = merge_calendar(cal, news if not args.skip_social else [], pool, events_all, today_s)
    for it in cal:
        it["grade"] = grade_of({"type": it["type"], "co": it.get("co")})[0] if it["type"] in sum(gcfg.get("levels", {}).values(), []) or it["type"] == "政策" else None

    # 按“国内/海外 × 事件类型”汇总：各市场物理AI指数成分的平均超额；另给国内、海外两行合计
    def summarize(idx, label, origin, kind):
        row = {"type": label, "origin": origin, "kind": kind, "n": len(idx), "markets": {}, "evs": []}
        for m in ["A股", "港股", "美股"]:
            cols = [j for j, p in enumerate(pool) if p["m"] == m and "物理AI" in p["themes"]]
            vals = {"d1": [], "d5": [], "d20": []}
            for i in idx:
                for k in vals:
                    xs = [cells[i][j][k] for j in cols if cells[i][j] and cells[i][j][k] is not None]
                    if xs:
                        vals[k].append(sum(xs) / len(xs))
            row["markets"][m] = {"n": len(vals["d1"]), "up": sum(1 for v in vals["d1"] if v > 0),
                                 **{k: (r1(sum(v) / len(v)) if v else None) for k, v in vals.items()}}
        # 逐次结果：同类事件少于 5 次时前端只列逐次结果，不给平均值
        colsA = [j for j, p in enumerate(pool) if p["m"] == "A股" and "物理AI" in p["themes"]]
        for i in idx:
            xs = [cells[i][j]["d1"] for j in colsA if cells[i][j] and cells[i][j]["d1"] is not None]
            row["evs"].append({"name": events[i]["name"], "d": events[i]["d"], "a1": r1(sum(xs) / len(xs)) if xs else None})
        # 对这类事件 1D 反应最大的三只标的（至少出现在两次事件里）
        sens = []
        for j, p in enumerate(pool):
            xs = [cells[i][j]["d1"] for i in idx if cells[i][j] and cells[i][j]["d1"] is not None]
            if len(xs) >= 2:
                sens.append({"n": p["n"], "avg": r1(sum(xs) / len(xs)), "k": len(xs)})
        row["top"] = sorted(sens, key=lambda x: abs(x["avg"]), reverse=True)[:3]
        return row

    type_stats = []
    for origin in ["海外", "国内"]:
        oidx = [i for i, e in enumerate(events) if e["origin"] == origin]
        type_stats.append(summarize(oidx, origin + "事件合计", origin, "total"))
        for t in evcfg["types"]:
            idx = [i for i in oidx if events[i]["type"] == t]
            if idx:
                type_stats.append(summarize(idx, t, origin, "type"))

    # 打板统计
    limits = limit_stats(pool, px)
    tape = tape_extras(market_mood(pool, px, board, bench.get("A股")), pool)
    moodbt = tape.pop("bt", None) if tape.get("ok") else None   # 情绪回溯单独放，盘中实时不用复制它

    # 4. 近一月涨跌排行
    rankings = {}
    for m in ["A股", "港股", "美股"]:
        rows = []
        for p in pool:
            df = px.get(p["id"])
            if p["m"] == m and df is not None and len(df) > 21:
                rows.append({"n": p["n"], "v": r1((df["close"].iloc[-1] / df["close"].iloc[-22] - 1) * 100, 1)})
        rows.sort(key=lambda x: x["v"], reverse=True)
        rankings[m] = rows[:5] + [r for r in rows[-3:] if r not in rows[:5]]

    as_of = max(df["date"].iloc[-1] for df in px.values()) if px else ""

    # 标的池：指数成分加对照组，供事件回溯和标的池表格使用
    for p in pool:
        df = px.get(p["id"])
        p["last"] = None if df is None else {"d": df["date"].iloc[-1], "chg": r1((df["close"].iloc[-1] / df["close"].iloc[-2] - 1) * 100, 2)}
        if df is not None and len(df) > 2:
            ms = member_stat(df)
            p["last"].update(m1=ms["m1"], ytd=ms["ytd"])
        p["ok"] = df is not None
        p["reps"] = list(dict.fromkeys(x["rep"] for x in p["in"]))
        p["cats"] = list(dict.fromkeys(x["cat"] for x in p["in"]))

    # 6. 估值（iFinD）：当前倍数、一致预期、近三年市销率分位
    val = build_valuation(pool, board, snap)
    # 7. 基本面：财务（iFinD）、IPO（iFinD）、汇率、业务纯度（东方财富主营构成）
    fund = build_fundamentals(pool, px)

    out = {
        "generatedAt": dt.datetime.now().strftime("%Y-%m-%d %H:%M"),
        "asOf": as_of,
        "base": BASE,
        "bench": BENCH,
        "board": board,
        "chart": chart,
        "pool": [{k: p[k] for k in ["n", "c", "m", "l", "themes", "cats", "reps", "ok", "last", "show", "control"]} |
                 {"note": p.get("note", ""), "tier": p.get("tier"), "watch": p.get("watch", []), "why": p.get("why", ""), "off": p.get("off", []), "share": p.get("share"), "segs": p.get("segs", [])} for p in pool],
        "universe": {"rule": ucfg["rule"], "official": [] if POOL_CFG else [o["name"] + "（" + o["code"] + "）" for o in ucfg["official"]],
                     "source": (POOL_CFG["source"] + "（截至 " + POOL_CFG["asOf"] + "）") if POOL_CFG else "", "base": INDEX_BASE, "point": INDEX_POINT},
        "reports": reports,
        "rule": ucfg["rule"],
        "events": events,
        # 非指数成分（只能搜索添加的标的）只留 1D/5D/20D，不带走势，控制输出体积
        "cells": [[c if c is None or pool[j]["themes"] or pool[j]["in"] or pool[j]["control"] else {k: c[k] for k in ("t0", "d1", "d5", "d20", "flag")}
                   for j, c in enumerate(row)] for row in cells],
        "evx": evx,
        "evco": {"focus": evcfg.get("focus", []), "rule": gcfg.get("rule", ""), "check": grade_check},
        "scan": {"log": scanres["log"], "pending": [{k: v for k, v in e.items() if k != "key"} for e in scanres["pending"]],
                 "rule": scan.__doc__.split("\n\n", 1)[1].split("文件：")[0].strip()},
        "tech": tech_out(tech, events_all, cal),
        "types": type_stats,
        "screen": {"dropped": dropped, "all": screen},
        "rankings": rankings,
        "limits": limits,
        "tape": tape,   # 首页“今日盘面”（"mood" 已被舆情占用）
        "moodbt": moodbt,   # 首页“情绪回溯”
        "calendar": cal,
        "news": news,
        "research": research,
        "annc": annc,
        "cn": cn,
        "hn": hn,
        "mood": moods,
        "val": val,
        **fund,
        "llm": LLM_STATE,
        "issues": ISSUES,
    }
    js = "/* 由 pipeline/build.py 生成，请勿手工修改 */\nwindow.LIVE = " + json.dumps(out, ensure_ascii=False, separators=(",", ":")) + ";\n"
    (ROOT / "assets" / "js" / "live.js").write_text(js, encoding="utf-8")
    print(f"\n已生成 assets/js/live.js（{len(js.encode()) // 1024} KB），行情截至 {as_of}")
    print(f"标的 {len(px)}/{len(pool)}，事件 {len(events)}，新闻 {len(news)}，问题 {len(ISSUES)} 条")
    for x in ISSUES:
        print("  ! " + x)


if __name__ == "__main__":
    sys.exit(main())
