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

ROOT = pathlib.Path(__file__).resolve().parent.parent
HERE = ROOT / "pipeline"
CACHE = HERE / "cache"
CACHE.mkdir(exist_ok=True)

START = "20231101"          # 最早的回溯事件是 2024-02，往前多留一段
BASE = "2026-01-02"         # 指数基日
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


def _env() -> dict:
    """读取 pipeline/.env（不进仓库）里的配置，环境变量优先。"""
    cfg = {}
    f = HERE / ".env"
    if f.exists():
        for line in f.read_text(encoding="utf-8").splitlines():
            if "=" in line and not line.strip().startswith("#"):
                k, v = line.split("=", 1)
                cfg[k.strip()] = v.strip()
    cfg.update({k: v for k, v in os.environ.items() if k.startswith(("DASHSCOPE_", "LLM_"))})
    return cfg


ENV = _env()
LLM_KEY = ENV.get("DASHSCOPE_API_KEY", "")
LLM_BASE = ENV.get("LLM_BASE_URL", "https://coding.dashscope.aliyuncs.com/v1")
LLM_MODEL = ENV.get("LLM_MODEL", "qwen3.7-plus")
LLM_STATE = {"ok": False, "model": LLM_MODEL, "note": "未配置密钥" if not LLM_KEY else ""}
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
    return df[df["date"] >= "2023-11-01"].reset_index(drop=True)


def cached(key: str, fetchers, max_age_h: float = 20) -> pd.DataFrame | None:
    f = CACHE / f"{key}.csv"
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
        pre = ("sh" if code[0] in "69" else "sz") + code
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
    return cached(f"px_{market}_{code}", fetchers)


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


def level_from_returns(ret: pd.Series) -> pd.Series:
    """由日收益序列得到以 BASE 为 100 的点位。"""
    ret = ret[ret.index >= BASE].copy()
    if ret.empty:
        return ret
    ret.iloc[0] = 0.0
    return (1 + ret.fillna(0)).cumprod() * 100


def level_from_close(df: pd.DataFrame) -> pd.Series:
    s = df.set_index("date")["close"]
    s = s[s.index >= BASE]
    return s / s.iloc[0] * 100 if len(s) else s


def basket_returns(members: list[dict], px: dict) -> pd.Series:
    """等权篮子的日收益。个股上市满 20 个交易日后才计入。"""
    cols = {}
    for m in members:
        df = px.get(m["id"])
        if df is None:
            continue
        r = returns(df)
        r.iloc[:20] = float("nan")
        cols[m["id"]] = r
    if not cols:
        return pd.Series(dtype=float)
    return pd.DataFrame(cols).sort_index().mean(axis=1, skipna=True)


def stat(series: pd.Series) -> dict:
    """一条点位序列的最新值与区间涨跌。"""
    series = series.dropna()
    last = series.iloc[-1]
    def chg(n):
        return r1((last / series.iloc[-1 - n] - 1) * 100, 2) if len(series) > n else None
    return {"level": r1(last, 1), "day": chg(1), "m1": chg(21), "ytd": r1((last / series.iloc[0] - 1) * 100, 2), "asOf": series.index[-1]}


def member_stat(df: pd.DataFrame) -> dict:
    """成分股自身的涨跌：年初至今从基日（或上市日）起算。"""
    c = df.set_index("date")["close"]
    ytd = c[c.index >= BASE]
    res = {"day": r1((c.iloc[-1] / c.iloc[-2] - 1) * 100, 2), "m1": r1((c.iloc[-1] / c.iloc[-22] - 1) * 100, 1) if len(c) > 21 else None,
           "ytd": r1((ytd.iloc[-1] / ytd.iloc[0] - 1) * 100, 1) if len(ytd) > 1 else None, "since": ""}
    if c.index[0] > BASE:
        res["since"] = c.index[0]  # 基日之后才上市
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
                "model": LLM_MODEL, "temperature": 0, "response_format": {"type": "json_object"},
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
        items.append({"t": str(when)[:16], "title": title[:120], "src": src, "url": url or "", "region": region,
                      "tag": tag_of(title), "tk": tk or [], "kw": m.group(0) if m else ""})

    # 财联社电报：只有最新若干条
    try:
        df = call("stock_news_global_cls", symbol="全部")
        for _, r in df.iterrows():
            text = f"{r.get('标题', '')} {r.get('内容', '')}"
            if KEY_CN.search(text):
                add(r.get("标题") or str(r.get("内容"))[:60], f"{r.get('发布日期')} {r.get('发布时间')}", "财联社", "", "国内", text=text)
        time.sleep(PAUSE)
    except Exception as e:
        ISSUES.append(f"财联社电报取数失败（{type(e).__name__}）")

    # 东方财富个股新闻：标的池内的 A 股
    fails = 0
    for s in [p for p in pool if p["m"] == "A股"]:
        try:
            df = call("stock_news_em", symbol=s["c"])
            for _, r in df.iterrows():
                title = str(r.get("新闻标题", ""))
                if KEY_CN.search(title):
                    add(title, r.get("发布时间"), str(r.get("文章来源", "东方财富")), str(r.get("新闻链接", "")), "国内", [s["n"]])
            time.sleep(PAUSE)
        except Exception:
            fails += 1
            time.sleep(PAUSE)
    if fails:
        ISSUES.append(f"东方财富个股新闻有 {fails} 只取数失败")

    # RSS：国内两家科技媒体，海外两家公司官方博客
    feeds = [
        ("36氪", "https://www.36kr.com/feed", "国内", KEY_CN),
        ("Google DeepMind", "https://deepmind.google/blog/rss.xml", "海外", KEY_EN),
        ("NVIDIA Blog", "https://blogs.nvidia.com/feed/", "海外", KEY_EN),
    ]
    for src, url, region, pat in feeds:
        try:
            root = ET.fromstring(http_text(url))
            for it in root.iter("item"):
                title = (it.findtext("title") or "").strip()
                if not pat.search(title):
                    continue
                pub = it.findtext("pubDate") or ""
                try:
                    when = pd.to_datetime(pub, utc=True).tz_convert("Asia/Shanghai").strftime("%Y-%m-%d %H:%M")
                except Exception:
                    continue
                add(title, when, src, (it.findtext("link") or "").strip(), region)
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
    return out[:60]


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


def build_valuation(pool: list[dict], board: list[dict]) -> dict:
    """口径见《看板修改方案》3.4：盈利且覆盖机构不少于 3 家用预测市盈率，否则用市销率 TTM。
    分位统一按近三年市销率 TTM 计算：免费账号取不到预测市盈率的历史序列，而市销率对亏损公司也有意义。"""
    key = ENV.get("IFIND_MCP_KEY", "")
    if not key:
        ISSUES.append("未配置 iFinD 密钥，估值模块不显示")
        return {"ok": False}
    ifd = ifind.IFind(key, CACHE, ISSUES)
    try:
        snap = ifind.snapshot(ifd, pool)
    except Exception as e:
        ISSUES.append(f"iFinD 估值快照取数失败（{type(e).__name__}: {str(e)[:50]}）")
        return {"ok": False}
    rows = []
    for i, p in enumerate(pool, 1):
        k = ifind.match_key(ifind.ifind_code(p["m"], p["c"]))
        d = snap.get(k, {})
        hist = ifind.ps_history(ifd, p)
        print(f"  估值 [{i}/{len(pool)}] {p['n']}: {'有' if d else '无'}快照，历史 {len(hist)} 点", flush=True)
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
    members = [p for p in pool if not p["control"]]

    # 财务与 IPO（iFinD）
    key = ENV.get("IFIND_MCP_KEY", "")
    fin_map: dict = {}
    if key:
        ifd = ifind.IFind(key, CACHE, ISSUES)
        fin_map = ifind.financials(ifd, members)
        rows = []
        for p in members:
            d = fin_map.get(ifind.match_key(ifind.ifind_code(p["m"], p["c"])), {})
            if d:
                rows.append({"n": p["n"], "c": p["c"], "m": p["m"], "themes": p["themes"], "period": d.get("period", ""),
                             "cur": d.get("cur", "人民币" if p["m"] == "A股" else ""),
                             **{k: r1(d.get(k), 2) for k in ("rev", "revYoy", "gm", "np", "rd", "rdr")}})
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

    # 业务纯度：A 股成分的主营构成 + 人工认定的相关分部
    seg_cfg = json.loads((HERE / "segments.json").read_text(encoding="utf-8"))
    rows = []
    for p in [x for x in pool if x["m"] == "A股" and (not x["control"] or x["n"] == "天娱数科")]:
        df = segments_of(p["c"])
        row = {"n": p["n"], "c": p["c"], "themes": p["themes"], "status": "nodata", "share": None, "rel": None, "tier": None,
               "segs": [], "period": "", "note": ""}
        if p["n"] == "天娱数科":
            row.update(status="clarified", tier=0, note="公司公告澄清无物理AI相关收入")
        if df is not None and len(df):
            df["报告日期"] = df["报告日期"].astype(str)
            latest = df["报告日期"].max()
            cur = df[df["报告日期"] == latest]
            kinds = [k for k in ("按产品分类", "按行业分类") if (cur["分类类型"] == k).any()]
            if kinds and row["status"] != "clarified":
                seg = cur[cur["分类类型"] == kinds[0]]
                cfg = seg_cfg["map"].get(p["c"])
                names = set(cfg["rel"]) if cfg else set()
                segs = [[r["主营构成"], r1(r["主营收入"] / 1e8, 2), r["主营构成"] in names] for _, r in seg.iterrows()]
                total = sum(x[1] for x in segs if x[1] and x[1] > 0)
                relv = sum(x[1] for x in segs if x[2])
                row.update(period=latest, kind=kinds[0], segs=segs, note=(cfg or {}).get("note", ""))
                if cfg and not any(x[2] for x in segs):
                    row.update(status="changed", note="分部名称已变化，待重新核对")
                else:
                    share = r1(relv / total * 100, 1) if total else None
                    row.update(status="ok" if relv > 0 else "none", share=share if relv > 0 else 0.0, rel=r1(relv, 2), tier=tier_of(share if relv > 0 else 0.0))
            elif row["status"] != "clarified":
                row.update(status="nodisclose", period=latest, note="只按地区披露，没有产品或行业分部")
        f = fin_map.get(ifind.match_key(ifind.ifind_code("A股", p["c"])), {})
        row["revYoy"] = r1(f.get("revYoy"), 1)
        rows.append(row)
    res["purity"] = {"ok": bool(rows), "rows": rows, "rule": seg_cfg["rule"]}
    return res


# ───────────────────────── 主流程 ─────────────────────────
def main() -> None:
    global REFRESH
    ap = argparse.ArgumentParser()
    ap.add_argument("--refresh", action="store_true", help="忽略缓存，全部重新抓取")
    ap.add_argument("--skip-social", action="store_true", help="跳过新闻和舆情（调试用）")
    args = ap.parse_args()
    REFRESH = args.refresh

    cfg = json.loads((HERE / "indices.json").read_text(encoding="utf-8"))
    evcfg = json.loads((HERE / "events.json").read_text(encoding="utf-8"))
    cal = json.loads((HERE / "calendar.json").read_text(encoding="utf-8"))["items"]
    reports = cfg["reports"]
    pool = [dict(s, control=False) for s in cfg["stocks"]] + [dict(c, control=True, **{"in": []}) for c in cfg["controls"]]
    for p in pool:
        p["id"] = f"{p['m']}:{p['c']}"
        p["themes"] = list(dict.fromkeys(x["theme"] for x in p["in"]))
        p["show"] = p["n"] in cfg["show"]

    # 代码与名称核对：A 股对照交易所的代码名称表，对不上的剔除并记录
    try:
        tbl = ak.stock_info_a_code_name()
        names = dict(zip(tbl["code"], tbl["name"]))
        for p in list(pool):
            if p["m"] != "A股":
                continue
            real = str(names.get(p["c"], "")).replace(" ", "")
            if not real:
                ISSUES.append(f"{p['n']} 的代码 {p['c']} 不在交易所名称表中，已剔除，待核对")
                pool.remove(p)
            elif re.sub(r"-[A-Z]+$", "", real) != p["n"]:
                ISSUES.append(f"{p['n']} 的代码 {p['c']} 在交易所名称表中对应“{real}”，已剔除，待核对")
                pool.remove(p)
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

    # 2. 指数：成分来自研报名单，等权
    def norm100(df):
        return level_from_close(df) if df is not None else pd.Series(dtype=float)

    levels: dict[tuple[str, str], pd.Series] = {}
    board = []
    for th in THEMES:
        for m in ["美股", "港股", "A股"]:
            mem = [p for p in pool if p["m"] == m and th in p["themes"] and p["id"] in px]
            lv = level_from_returns(basket_returns(mem, px))
            levels[(th, m)] = lv
            if len(lv) < 2:
                board.append({"theme": th, "market": m, "level": None})
                continue
            rows = []
            for p in mem:
                ins = [x for x in p["in"] if x["theme"] == th]
                rows.append(dict(member_stat(px[p["id"]]), n=p["n"], c=p["c"], cat="；".join(dict.fromkeys(x["cat"] for x in ins)),
                                 reps=list(dict.fromkeys(x["rep"] for x in ins))))
            rows.sort(key=lambda r: (-len(r["reps"]), r["cat"]))
            b = norm100(bench.get(m)).reindex(lv.index).ffill()
            cell = dict(stat(lv), theme=th, market=m, name=f"{m}{th}指数", n=len(rows), members=rows,
                        dates=lv.index.tolist(), series=[r1(v, 1) for v in lv.tolist()],
                        bench={"name": BENCH[m]["name"], "series": [r1(v, 1) for v in b.tolist()]})
            if th == "机器人" and m == "A股" and official["H30590"] is not None:
                ref = norm100(official["H30590"]).reindex(lv.index).ffill()
                cell["ref"] = {"name": "中证机器人指数 H30590", "series": [r1(v, 1) for v in ref.tolist()]}
            board.append(cell)
        parts = {m: levels[(th, m)] for m in ["美股", "港股", "A股"] if len(levels[(th, m)]) > 1}
        if parts:
            g = pd.concat(parts, axis=1).sort_index().ffill().mean(axis=1)
            levels[(th, "全球")] = g
            subs = [dict({k: v for k, v in stat(parts[m]).items() if k in ("day", "m1", "ytd")}, n=f"{m}{th}指数", c="", cat="分市场指数", reps=[], since="") for m in parts]
            board.append(dict(stat(g), theme=th, market="全球", name=f"全球{th}指数", n=len(subs), members=subs, composite=True,
                              dates=g.index.tolist(), series=[r1(v, 1) for v in g.tolist()], bench=None))
    order = {m: i for i, m in enumerate(MARKETS)}
    board.sort(key=lambda c: (THEMES.index(c["theme"]), order[c["market"]]))

    # 3.2 板块对比：统一成周度
    chart_src = {
        "物理AI（A 股物理AI指数）": levels.get(("物理AI", "A股")),
        "机器人（中证机器人 H30590）": level_from_close(official["H30590"]) if official["H30590"] is not None else None,
        "游戏（中证动漫游戏 930901）": level_from_close(official["930901"]) if official["930901"] is not None else None,
        "云计算（中证云计算与大数据 930851）": level_from_close(official["930851"]) if official["930851"] is not None else None,
    }
    chart_df = pd.DataFrame({k: v for k, v in chart_src.items() if v is not None and len(v)}).sort_index().ffill()
    chart = {"dates": [d[5:] for d in chart_df.index.tolist()], "full": chart_df.index.tolist(),
             "series": [{"name": k, "data": [r1(x, 1) for x in chart_df[k].tolist()]} for k in chart_df.columns]}

    # 3. 事件回溯
    events = evcfg["events"]
    cells = []
    for ev in events:
        row = []
        for p in pool:
            df = px.get(p["id"])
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
    events = [events[i] for i in keep_idx]
    cells = [cells[i] for i in keep_idx]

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

    # 5. 新闻与舆情
    news, cn, hn = [], {"hot": [], "xq": [], "hotTotal": 0}, {"weeks": [], "series": [], "top": []}
    moods = {"cn": None, "ov": None}
    if not args.skip_social:
        print("抓取新闻…", flush=True)
        news = fetch_news(pool)
        print(f"  {len(news)} 条", flush=True)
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

    # 标的池：指数成分加对照组，供事件回溯和标的池表格使用
    for p in pool:
        df = px.get(p["id"])
        p["last"] = None if df is None else {"d": df["date"].iloc[-1], "chg": r1((df["close"].iloc[-1] / df["close"].iloc[-2] - 1) * 100, 2)}
        p["ok"] = df is not None
        p["reps"] = list(dict.fromkeys(x["rep"] for x in p["in"]))
        p["cats"] = list(dict.fromkeys(x["cat"] for x in p["in"]))

    # 6. 估值（iFinD）：当前倍数、一致预期、近三年市销率分位
    val = build_valuation(pool, board)
    # 7. 基本面：财务（iFinD）、IPO（iFinD）、汇率、业务纯度（东方财富主营构成）
    fund = build_fundamentals(pool, px)

    out = {
        "generatedAt": dt.datetime.now().strftime("%Y-%m-%d %H:%M"),
        "asOf": as_of,
        "base": BASE,
        "bench": BENCH,
        "board": board,
        "chart": chart,
        "pool": [{k: p[k] for k in ["n", "c", "m", "l", "themes", "cats", "reps", "ok", "last", "show", "control"]} | {"note": p.get("note", "")} for p in pool],
        "reports": reports,
        "rule": cfg["rule"],
        "events": events,
        "cells": cells,
        "types": type_stats,
        "screen": {"dropped": dropped, "all": screen},
        "rankings": rankings,
        "calendar": cal,
        "news": news,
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
