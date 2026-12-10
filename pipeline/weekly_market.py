"""周报第 3 部分「本周行情回顾」（申万计算机）：取数 → 计算 → 数据底稿 Excel + 图 + 文字。

数据（全部来自公开接口，口径与样例的 Wind 底稿一致）：
- 申万一级 31 个行业的周涨跌幅、年初至今涨跌幅：申万指数日线（index_hist_sw）
- 沪深300：新浪指数日线
- 计算机行业周平均日成交额：申万计算机日线成交额
- 计算机成分股（index_component_sw）的周涨跌幅、周成交额、周换手率：东方财富个股日线（前复权）
- 核心推荐标的、封面重点公司：pipeline/weekly_config.json 里的清单，收盘价和总市值来自腾讯行情
- 计算机行业 PE（TTM）：申万周度分析（2018 年起）+ 样例底稿里 2010–2017 年的数据

用法：uv run python pipeline/weekly_market.py [--date 2026-12-11]
输出：data/weekly/<周五日期>/ 下的「数据底稿.xlsx」、charts/*.png、market.json
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import pathlib
import time
import urllib.request

import akshare as ak
import matplotlib
import pandas as pd

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
from matplotlib import font_manager  # noqa: E402

ROOT = pathlib.Path(__file__).resolve().parents[1]
HERE = ROOT / "pipeline"
CACHE = HERE / "cache"
CFG = json.loads((HERE / "weekly_config.json").read_text(encoding="utf-8"))
IND = CFG["industry"]["code"]

# 图表字体：服务器没有常见中文字体，用 TeX Live 自带的 Fandol 黑体
for f in ("/data/iah_ai/texlive/2026/texmf-dist/fonts/opentype/public/fandol/FandolHei-Regular.otf",
          "/data/iah_ai/texlive/tl/texmf-dist/fonts/opentype/public/fandol/FandolHei-Regular.otf"):
    if pathlib.Path(f).exists():
        font_manager.fontManager.addfont(f)
        plt.rcParams["font.family"] = font_manager.FontProperties(fname=f).get_name()
        break
plt.rcParams["axes.unicode_minus"] = False
RED, GREY, BLUE = "#C00000", "#A6A6A6", "#1F4E79"


def http_text(url: str, enc: str = "utf-8") -> str:
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (dashboard weekly job)", "Referer": "https://gu.qq.com/"})
    with urllib.request.urlopen(req, timeout=15) as r:
        return r.read().decode(enc, errors="ignore")


def retry(fn, *a, tries=3, **kw):
    for k in range(tries):
        try:
            return fn(*a, **kw)
        except Exception:
            if k == tries - 1:
                raise
            time.sleep(2 + 3 * k)


# ───────────── 交易周 ─────────────
def week_of(date: dt.date, days: list[dt.date]) -> tuple[list[dt.date], dt.date]:
    """date 所在周（周一到周五）的交易日，以及上一周最后一个交易日。"""
    mon = date - dt.timedelta(days=date.weekday())
    wk = [d for d in days if mon <= d <= date]
    prev = max(d for d in days if d < mon)
    return wk, prev


# ───────────── 取数 ─────────────
def sw_close(day: dt.date) -> dict[str, tuple[str, float]]:
    """申万一级 31 个行业某一交易日的收盘点位：{代码: (名称, 收盘)}。一次请求取全部行业（逐个拉日线很慢）。"""
    ds = day.strftime("%Y%m%d")
    df = retry(ak.index_analysis_daily_sw, symbol="一级行业", start_date=ds, end_date=ds)
    return {str(r["指数代码"]): (str(r["指数名称"]), float(r["收盘指数"])) for _, r in df.iterrows()}


def sw_hist(code: str) -> pd.DataFrame:
    df = retry(ak.index_hist_sw, symbol=code, period="day")
    df["日期"] = pd.to_datetime(df["日期"]).dt.date
    return df.set_index("日期").sort_index()


def hs300() -> pd.Series:
    df = retry(ak.index_zh_daily_sina, symbol="sh000300")
    df["date"] = pd.to_datetime(df["date"]).dt.date
    return df.set_index("date")["close"].sort_index()


def pe_weekly(fridays: list[dt.date]) -> dict[str, float]:
    """申万计算机周度 PE（TTM），按周缓存（历史周不会变）。"""
    f = CACHE / "weekly_sw_pe.json"
    store = json.loads(f.read_text(encoding="utf-8")) if f.exists() else {}
    for d in fridays:
        k = d.isoformat()
        if k in store:
            continue
        try:
            df = retry(ak.index_analysis_weekly_sw, symbol="一级行业", date=d.strftime("%Y%m%d"))
            x = df[df["指数代码"].astype(str) == IND]
            if len(x):
                store[k] = float(x.iloc[0]["市盈率"])
        except Exception:
            pass
        time.sleep(0.15)
    f.write_text(json.dumps(store, ensure_ascii=False), encoding="utf-8")
    return store


def stock_week(code6: str, prev: dt.date, wk: list[dt.date]) -> dict | None:
    """一只股票本周的涨跌幅（前复权）、成交额（亿元）、换手率（本周合计，%）。"""
    df = retry(ak.stock_zh_a_hist_em, symbol=code6, period="daily", start_date=(prev - dt.timedelta(days=15)).strftime("%Y%m%d"),
               end_date=wk[-1].strftime("%Y%m%d"), adjust="qfq")
    if df is None or not len(df):
        return None
    df["日期"] = pd.to_datetime(df["日期"]).dt.date
    df = df.set_index("日期").sort_index()
    cur = df[(df.index >= wk[0]) & (df.index <= wk[-1])]
    base = df[df.index <= prev]
    if not len(cur):
        return {"chg": 0.0, "amt": 0.0, "turn": 0.0, "close": float(base["收盘"].iloc[-1]) if len(base) else None, "days": 0}
    c0 = float(base["收盘"].iloc[-1]) if len(base) else float(cur["开盘"].iloc[0])   # 本周新上市的按首日开盘价
    c1 = float(cur["收盘"].iloc[-1])
    return {"chg": (c1 / c0 - 1) * 100, "amt": float(cur["成交额"].sum()) / 1e8, "turn": float(cur["换手率"].sum()), "close": c1, "days": len(cur)}


def tencent_quotes(codes: list[str]) -> dict[str, dict]:
    """腾讯行情：收盘价、总市值（亿元）。codes 形如 600570.SH。"""
    sym = [("sh" if c.endswith(".SH") else "bj" if c.endswith(".BJ") else "sz") + c[:6] for c in codes]
    out = {}
    for i in range(0, len(sym), 60):
        txt = http_text("https://qt.gtimg.cn/q=" + ",".join(sym[i:i + 60]), "gbk")
        for line in txt.split(";"):
            if "~" not in line:
                continue
            f = line.split('"')[1].split("~")
            try:
                out[f[2]] = {"name": f[1], "close": float(f[3]), "mcap": float(f[45]) if f[45] else None}
            except (IndexError, ValueError):
                pass
    return out


# ───────────── 主流程 ─────────────
def build(date: dt.date) -> dict:
    print("申万计算机日线…", flush=True)
    comp_hist = sw_hist(IND)
    days = list(comp_hist.index)
    date = max(d for d in days if d <= date)
    wk, prev = week_of(date, days)
    fri = wk[-1]
    year0 = max(d for d in days if d.year < fri.year)   # 上一年最后一个交易日
    print(f"  本周 {wk[0]} ~ {fri}（{len(wk)} 个交易日），上周收盘 {prev}", flush=True)

    # 1. 申万一级周涨跌、年初至今
    print("申万一级 31 个行业…", flush=True)
    rows = []
    c1, c0, cy = sw_close(fri), sw_close(prev), sw_close(year0)
    for code, (name, v) in c1.items():
        if code in c0 and code in cy:
            rows.append({"code": code + ".SI", "name": name + "(申万)", "wk": (v / c0[code][1] - 1) * 100, "ytd": (v / cy[code][1] - 1) * 100})
    hs = hs300()
    hs_wk, hs_ytd = (hs[fri] / hs[prev] - 1) * 100, (hs[fri] / hs[year0] - 1) * 100
    wk_rank = sorted(rows, key=lambda r: -r["wk"])
    ytd_rank = sorted(rows, key=lambda r: -r["ytd"])
    me = next(r for r in rows if r["code"].startswith(IND))
    r_wk = [r["code"] for r in wk_rank].index(me["code"]) + 1
    r_ytd = [r["code"] for r in ytd_rank].index(me["code"]) + 1

    # 2. 计算机行业周平均日成交额（亿元）
    a = comp_hist["成交额"].astype(float)   # 申万日线成交额单位：亿元
    base_1519 = float(a[(a.index >= dt.date(2015, 1, 1)) & (a.index <= dt.date(2019, 12, 31))].mean())
    s = pd.Series(a.values, index=pd.to_datetime(list(a.index)))
    wk_sum = s.groupby(s.index.to_period("W-FRI")).agg(["sum", "count"])
    wk_sum.index = [p.end_time.date() for p in wk_sum.index]
    amt = [{"date": d, "sum": float(r["sum"]), "days": int(r["count"]), "avg": float(r["sum"]) / int(r["count"])}
           for d, r in wk_sum.iterrows() if dt.date(2018, 10, 8) <= d <= fri + dt.timedelta(days=2)]
    for i in range(1, len(amt)):
        amt[i]["qoq"] = amt[i]["avg"] / amt[i - 1]["avg"] - 1
    amt[0]["qoq"] = None

    # 3. 成分股
    print("计算机成分股周行情…", flush=True)
    comp = retry(ak.index_component_sw, symbol=IND)
    stocks, fails = [], []
    for _, r in comp.iterrows():
        c6, nm = str(r["证券代码"]).zfill(6), str(r["证券名称"])
        try:
            x = stock_week(c6, prev, wk)
            if x:
                stocks.append({"code": c6, "name": nm} | x)
        except Exception:
            fails.append(nm)
        time.sleep(0.25)
    print(f"  {len(stocks)} 只，失败 {len(fails)} 只", flush=True)
    up = [x for x in stocks if x["chg"] > 0.0001]
    dn = [x for x in stocks if x["chg"] < -0.0001]
    flat = len(stocks) - len(up) - len(dn)
    top_up = sorted(stocks, key=lambda x: -x["chg"])[:5]
    top_dn = sorted(stocks, key=lambda x: x["chg"])[:5]
    top_amt = sorted(stocks, key=lambda x: -x["amt"])[:5]
    top_turn = sorted(stocks, key=lambda x: -x["turn"])[:5]
    for x in top_amt:
        x["avg_amt"] = x["amt"] / max(1, len(wk))

    # 4. 核心推荐标的 + 封面重点公司
    by = {x["code"]: x for x in stocks}
    q = tencent_quotes([c["code"] for c in CFG["core"]] + [c["code"] for c in CFG["cover"]])
    core = []
    for c in CFG["core"]:
        x = by.get(c["code"][:6]) or {}
        qq = q.get(c["code"][:6], {})
        core.append({"code": c["code"], "name": c["name"], "mcap": qq.get("mcap"), "close": qq.get("close", x.get("close")),
                     "chg": x.get("chg"), "avg_amt": (x.get("amt") or 0) / max(1, len(wk)), "turn": x.get("turn")})
    cover = []
    for c in CFG["cover"]:
        close = q.get(c["code"][:6], {}).get("close")
        pe = {y: (close / e if close and e else None) for y, e in c["eps"].items()}
        cover.append(c | {"close": close, "pe": pe})

    # 5. PE（TTM）
    print("计算机行业 PE…", flush=True)
    fridays = [p.end_time.date() for p in pd.period_range("2018-01-05", fri, freq="W-FRI")]
    pe_map = pe_weekly([d for d in fridays if d <= fri])
    pe = [(dt.date.fromisoformat(d), v) for d, v in CFG["pe_seed_2010_2017"]] + sorted((dt.date.fromisoformat(k), v) for k, v in pe_map.items())
    pe = [p for p in pe if p[0] <= fri]
    pe_now = pe[-1][1]
    pe_mean = sum(v for _, v in pe) / len(pe)
    low18 = min((p for p in pe if p[0].year == 2018), key=lambda p: p[1])

    m = {"date": fri.isoformat(), "week": [d.isoformat() for d in wk], "prev": prev.isoformat(), "year": fri.year,
         "hs_wk": hs_wk, "hs_ytd": hs_ytd, "me": me, "r_wk": r_wk, "r_ytd": r_ytd, "n_ind": len(rows),
         "wk_rank": wk_rank, "ytd_rank": ytd_rank, "amt": amt, "base_1519": base_1519,
         "n": len(stocks), "up": len(up), "dn": len(dn), "flat": flat, "fails": fails,
         "top_up": top_up, "top_dn": top_dn, "top_amt": top_amt, "top_turn": top_turn, "stocks": stocks,
         "core": core, "cover": cover, "pe": pe, "pe_now": pe_now, "pe_mean": pe_mean, "pe_low18": low18}
    m["text"] = texts(m)
    return m


# ───────────── 文字（对应 Word 第 3 部分，句式照样例） ─────────────
def f2(v):
    return f"{abs(v):.2f}"


def texts(m: dict) -> dict:
    me, y = m["me"], m["year"]
    d = me["wk"] - m["hs_wk"]
    t31 = (f"本周市场{'涨' if me['wk'] >= 0 else '跌'}幅较{'大' if abs(me['wk']) >= 3 else '小'}，计算机位列第{m['r_wk']}位。"
           f"本周沪深300指数{'上涨' if m['hs_wk'] >= 0 else '下跌'}{f2(m['hs_wk'])}%，申万计算机行业周{'涨' if me['wk'] >= 0 else '跌'}幅{f2(me['wk'])}%，"
           f"{'高于' if d >= 0 else '低于'}指数{f2(d)}个pct，在申万一级行业中排名第{m['r_wk']}位。")
    dy = me["ytd"] - m["hs_ytd"]
    t31y = (f"{y}年初至今申万计算机行业涨跌幅在申万一级{m['n_ind']}个行业中排名第{m['r_ytd']}名，{'高于' if dy >= 0 else '低于'}指数{f2(dy)}个百分点。"
            f"年初至今申万计算机行业累计{'上涨' if me['ytd'] >= 0 else '下跌'}{f2(me['ytd'])}%，在申万一级{m['n_ind']}个行业中排名第{m['r_ytd']}位，"
            f"沪深300{'上涨' if m['hs_ytd'] >= 0 else '下降'}{f2(m['hs_ytd'])}%，{'高于' if dy >= 0 else '低于'}沪深300 {f2(dy)}个百分点。")
    a = m["amt"][-1]
    t31a = (f"本周计算机行业周平均日成交额为{a['avg']:.2f}亿元，环比{'增长' if (a['qoq'] or 0) >= 0 else '下降'}{f2((a['qoq'] or 0) * 100)}%，"
            f"{'高于' if a['avg'] >= m['base_1519'] else '低于'}2015年至2019年平均日成交额（{m['base_1519']:.2f}亿元）。")
    names = lambda xs: "、".join(x["name"] for x in xs)
    big = m["up"] >= m["dn"]
    t32 = (f"本周计算机板块表现出较{'大涨幅' if big else '大跌幅'}，整体交投相对{'活跃' if a['qoq'] and a['qoq'] > 0 else '平淡'}。"
           f"{m['n']}只个股中，{m['up']}只个股上涨，{m['dn']}只个股下跌，{m['flat']}只个股持平。"
           f"上涨股票数占比{m['up'] / m['n'] * 100:.2f}%，下跌股票数占比{m['dn'] / m['n'] * 100:.2f}%。"
           f"行业涨幅前五的公司分别为：{names(m['top_up'])}；跌幅前五的公司分别为：{names(m['top_dn'])}。")
    t32b = f"从周成交额的角度来看，{names(m['top_amt'])}位列前五。从周换手率的角度来看，{names(m['top_turn'])}位列前五。"
    core = [c for c in m["core"] if c["chg"] is not None]
    n_up = sum(1 for c in core if c["chg"] > 0)
    hi, lo = max(core, key=lambda c: c["chg"]), min(core, key=lambda c: c["chg"])
    lead = "本周板块整体呈现普遍上涨的情况下，" if m["up"] > m["n"] * 0.6 else "本周板块整体呈现普遍下跌的情况下，" if m["dn"] > m["n"] * 0.6 else "本周板块涨跌互现，"
    t33 = (f"{lead}我们的{len(core)}只核心推荐标的{n_up}只上涨。其中涨幅最大的为{hi['name']}，"
           f"{'涨' if hi['chg'] >= 0 else '跌'}幅为{f2(hi['chg'])}%，"
           + (f"跌幅最大的为{lo['name']}，跌幅为{f2(lo['chg'])}%。" if lo["chg"] < 0 else f"涨幅最小的为{lo['name']}，涨幅为{f2(lo['chg'])}%。"))
    low_d, low_v = m["pe_low18"]
    t34 = (f"从估值情况来看，SW计算机行业PE（TTM）从2018年低点{low_v:.2f}倍{'升至' if m['pe_now'] >= low_v else '降至'}{m['pe_now']:.2f}倍，"
           f"{'高于' if m['pe_now'] >= m['pe_mean'] else '低于'}2010-{y}年历史均值{m['pe_mean']:.2f}倍，行业估值{'高于' if m['pe_now'] >= m['pe_mean'] else '低于'}历史中枢水平。")
    return {"3.1": [t31, t31y, t31a], "3.2": [t32, t32b], "3.3": [t33], "3.4": [t34]}


# ───────────── 图 ─────────────
def bar_rank(rows, key, title, path, hl):
    fig, ax = plt.subplots(figsize=(10, 3.6), dpi=200)
    xs = [r["name"].replace("(申万)", "") for r in rows]
    ys = [r[key] for r in rows]
    ax.bar(range(len(xs)), ys, color=[RED if r["code"].startswith(hl) else BLUE for r in rows], width=0.65)
    ax.set_xticks(range(len(xs)), xs, rotation=90, fontsize=8)
    for i, v in enumerate(ys):
        ax.text(i, v + (0.08 if v >= 0 else -0.08) * max(1, max(map(abs, ys)) / 5), f"{v:.2f}", ha="center", va="bottom" if v >= 0 else "top", fontsize=6)
    ax.axhline(0, color="#666", lw=0.6)
    ax.spines[["top", "right"]].set_visible(False)
    ax.tick_params(axis="y", labelsize=8)
    fig.tight_layout()
    fig.savefig(path)
    plt.close(fig)


def bar_top(items, key, path, color, fmt="{:.2f}"):
    fig, ax = plt.subplots(figsize=(5, 3), dpi=200)
    xs = [x["name"] for x in items]
    ys = [x[key] for x in items]
    ax.bar(xs, ys, color=color, width=0.55)
    for i, v in enumerate(ys):
        ax.text(i, v, fmt.format(v), ha="center", va="bottom" if v >= 0 else "top", fontsize=8)
    ax.axhline(0, color="#666", lw=0.6)
    ax.spines[["top", "right"]].set_visible(False)
    ax.tick_params(labelsize=8)
    fig.tight_layout()
    fig.savefig(path)
    plt.close(fig)


def chart_amt(m, path):
    xs = m["amt"][-104:]   # 近两年
    fig, ax = plt.subplots(figsize=(10, 3.6), dpi=200)
    d = [x["date"] for x in xs]
    ax.bar(d, [x["avg"] for x in xs], width=4.5, color=BLUE, label="周平均日成交额（亿元），左轴")
    ax.plot(d, [m["base_1519"]] * len(d), color=GREY, lw=1.2, label="2015年至2019年平均日成交额（亿元），左轴")
    ax2 = ax.twinx()
    ax2.plot(d, [(x["qoq"] or 0) * 100 for x in xs], color=RED, lw=1, label="环比变动（%），右轴")
    ax.spines[["top"]].set_visible(False)
    ax2.spines[["top"]].set_visible(False)
    ax.tick_params(labelsize=8)
    ax2.tick_params(labelsize=8)
    h1, l1 = ax.get_legend_handles_labels()
    h2, l2 = ax2.get_legend_handles_labels()
    ax.legend(h1 + h2, l1 + l2, fontsize=7, loc="upper left", frameon=False, ncol=3)
    fig.tight_layout()
    fig.savefig(path)
    plt.close(fig)


def chart_pe(m, path):
    fig, ax = plt.subplots(figsize=(10, 3.6), dpi=200)
    d = [p[0] for p in m["pe"]]
    ax.plot(d, [p[1] for p in m["pe"]], color=RED, lw=1.2, label="PE（TTM）")
    ax.plot(d, [m["pe_mean"]] * len(d), color=GREY, lw=1.2, ls="--", label=f"2010年至{m['year']}年均值")
    ax.legend(fontsize=8, frameon=False, loc="upper right")
    ax.spines[["top", "right"]].set_visible(False)
    ax.tick_params(labelsize=8)
    fig.tight_layout()
    fig.savefig(path)
    plt.close(fig)


def table_png(head, rows, path, title=None, colw=None):
    """表格图（核心推荐标的行情、封面重点公司），配色接近样例。"""
    n = len(rows)
    fig, ax = plt.subplots(figsize=(10, 0.36 * (n + 2 + (1 if title else 0))), dpi=200)
    ax.axis("off")
    tb = ax.table(cellText=rows, colLabels=head, loc="center", cellLoc="center", colWidths=colw)
    tb.auto_set_font_size(False)
    tb.set_fontsize(8.5)
    tb.scale(1, 1.35)
    for (r, c), cell in tb.get_celld().items():
        cell.set_edgecolor("#FFFFFF")
        if r == 0:
            cell.set_facecolor(RED)
            cell.get_text().set_color("white")
            cell.get_text().set_weight("bold")
        else:
            cell.set_facecolor("#E8D3A9" if r % 2 else "#FFFFFF")
            t = cell.get_text().get_text()
            if t.startswith("-") or t.startswith("("):
                cell.get_text().set_color(RED)
    if title:
        ax.set_title(title, fontsize=10, color="white", backgroundcolor=RED, pad=2)
    fig.tight_layout()
    fig.savefig(path, bbox_inches="tight")
    plt.close(fig)


def num(v, nd=2, paren=False):
    if v is None:
        return "—"
    return f"({abs(v):.{nd}f})" if paren and v < 0 else f"{v:.{nd}f}"


def charts(m: dict, out: pathlib.Path) -> dict:
    out.mkdir(parents=True, exist_ok=True)
    p = {k: out / f"{k}.png" for k in ("sw_wk", "sw_ytd", "amt", "top_up", "top_dn", "top_amt", "top_turn", "core", "pe", "cover")}
    bar_rank(m["wk_rank"], "wk", "", p["sw_wk"], IND)
    bar_rank(m["ytd_rank"], "ytd", "", p["sw_ytd"], IND)
    chart_amt(m, p["amt"])
    bar_top(m["top_up"], "chg", p["top_up"], RED)
    bar_top(m["top_dn"], "chg", p["top_dn"], "#548235")
    bar_top(m["top_amt"], "avg_amt", p["top_amt"], BLUE)
    bar_top(m["top_turn"], "turn", p["top_turn"], BLUE)
    chart_pe(m, p["pe"])
    table_png(["序号", "股票代码", "公司简称", "总市值（亿元）", "收盘价（元）", "周涨跌幅（%）", "日均成交额（亿元）", "换手率（%）"],
              [[i + 1, c["code"], c["name"], num(c["mcap"]), num(c["close"]), num(c["chg"]), num(c["avg_amt"]), num(c["turn"])] for i, c in enumerate(m["core"])],
              p["core"])
    ys = CFG["cover_years"]
    table_png(["股票代码", "股票名称", "收盘价（元）", "投资评级"] + [f"EPS {y}" for y in ys] + [f"P/E {y}" for y in ys],
              [[c["code"], c["name"], num(c["close"]), c["rating"]] + [num(c["eps"][y], paren=True) for y in ys] + [num(c["pe"][y], paren=True) for y in ys] for c in m["cover"]],
              p["cover"], title="重点公司")
    return {k: str(v) for k, v in p.items()}


# ───────────── 数据底稿 Excel ─────────────
def workbook(m: dict, path: pathlib.Path):
    from openpyxl import Workbook
    from openpyxl.chart import BarChart, LineChart, Reference
    from openpyxl.styles import Alignment, Font, PatternFill

    wb = Workbook()
    hfill, hfont = PatternFill("solid", fgColor="C00000"), Font(color="FFFFFF", bold=True)

    def sheet(title, head, rows, widths=None):
        ws = wb.create_sheet(title)
        ws.append(head)
        for c in ws[1]:
            c.fill, c.font, c.alignment = hfill, hfont, Alignment(horizontal="center", vertical="center", wrap_text=True)
        for r in rows:
            ws.append(r)
        for i, w in enumerate(widths or []):
            ws.column_dimensions[chr(65 + i)].width = w
        return ws

    def bar(ws, title, col, n, anchor, cats_col=2, y_title=None):
        ch = BarChart()
        ch.title, ch.style, ch.height, ch.width, ch.legend = title, 10, 8, 22, None
        ch.add_data(Reference(ws, min_col=col, min_row=1, max_row=n + 1), titles_from_data=True)
        ch.set_categories(Reference(ws, min_col=cats_col, min_row=2, max_row=n + 1))
        if y_title:
            ch.y_axis.title = y_title
        ws.add_chart(ch, anchor)

    wb.remove(wb.active)
    info = wb.create_sheet("说明")
    for r in [["周报数据底稿", ""], ["统计周", f"{m['week'][0]} 至 {m['date']}（{len(m['week'])} 个交易日），上周最后交易日 {m['prev']}"],
              ["行业", "申万计算机（801750.SI）"], ["数据来源", "申万宏源研究指数日线与周度分析、新浪（沪深300）、东方财富（个股日线，前复权）、腾讯行情（收盘价、总市值）"],
              ["口径", "周涨跌幅 = 本周最后交易日收盘 / 上周最后交易日收盘 − 1；年初至今 = 本周最后交易日收盘 / 上年最后交易日收盘 − 1；周换手率为本周各交易日换手率之和；日均成交额 = 周成交额 / 交易日数"],
              ["生成时间", dt.datetime.now().strftime("%Y-%m-%d %H:%M")]]:
        info.append(r)
    info.column_dimensions["A"].width, info.column_dimensions["B"].width = 14, 110
    info.append([])
    info.append(["Word 第 3 部分文字", ""])
    for k, v in m["text"].items():
        for t in v:
            info.append([k, t])
    for row in info.iter_rows(min_row=1):
        for c in row:
            c.alignment = Alignment(wrap_text=True, vertical="top")

    ws = sheet("SW一级周涨跌幅", ["证券代码", "证券简称", "周涨跌幅（%）"], [[r["code"], r["name"], round(r["wk"], 4)] for r in m["wk_rank"]], [12, 16, 14])
    ws["E1"], ws["F1"], ws["E2"], ws["F2"] = "沪深300周涨跌幅（%）", round(m["hs_wk"], 4), "计算机 − 沪深300（pct）", round(m["me"]["wk"] - m["hs_wk"], 4)
    bar(ws, "申万一级行业指数涨跌幅（%）（本周）", 3, len(m["wk_rank"]), "H2")
    ws = sheet("SW一级年涨跌", ["证券代码", "证券简称", "年初至今涨跌幅（%）"], [[r["code"], r["name"], round(r["ytd"], 4)] for r in m["ytd_rank"]], [12, 16, 16])
    ws["E1"], ws["F1"], ws["E2"], ws["F2"] = "沪深300年初至今（%）", round(m["hs_ytd"], 4), "计算机 − 沪深300（pct）", round(m["me"]["ytd"] - m["hs_ytd"], 4)
    bar(ws, f"申万一级行业指数涨跌幅（%）（{m['year']}年初至今）", 3, len(m["ytd_rank"]), "H2")

    ws = sheet("SW成交额", ["日期", "周成交额（亿元）", "周平均日成交额（亿元），左轴", "环比变动，右轴", "2015年至2019年平均日成交额（亿元），左轴", "周交易日数"],
               [[x["date"], round(x["sum"], 2), round(x["avg"], 2), None if x["qoq"] is None else round(x["qoq"], 4), round(m["base_1519"], 2), x["days"]] for x in m["amt"]],
               [12, 16, 22, 14, 26, 12])
    n = len(m["amt"])
    lc = LineChart()
    lc.title, lc.height, lc.width = "计算机行业周平均日成交额（亿元）", 9, 26
    lc.add_data(Reference(ws, min_col=3, min_row=1, max_row=n + 1), titles_from_data=True)
    lc.add_data(Reference(ws, min_col=5, min_row=1, max_row=n + 1), titles_from_data=True)
    lc.set_categories(Reference(ws, min_col=1, min_row=2, max_row=n + 1))
    ws.add_chart(lc, "H2")

    ws = sheet("涨跌幅前5", ["涨幅前五", "周涨跌幅（%）", "", "跌幅前五", "周涨跌幅（%）"],
               [[a["name"], round(a["chg"], 4), "", b["name"], round(b["chg"], 4)] for a, b in zip(m["top_up"], m["top_dn"])], [14, 14, 4, 14, 14])
    bar(ws, "申万计算机行业周涨幅前五（%）（本周）", 2, 5, "G2", cats_col=1)
    bar(ws, "申万计算机行业周跌幅前五（%）（本周）", 5, 5, "G20", cats_col=4)

    st = sorted(m["stocks"], key=lambda x: -x["chg"])
    ws = sheet("个股涨跌幅", ["证券代码", "证券简称", "周涨跌幅（%）", "本周收盘价（元，前复权）", "本周交易日数"],
               [[x["code"], x["name"], round(x["chg"], 4), x["close"], x["days"]] for x in st], [12, 14, 14, 22, 12])
    ws["H1"], ws["I1"], ws["J1"], ws["K1"] = "上涨", "下跌", "持平", "个股总数"
    ws["H2"], ws["I2"], ws["J2"], ws["K2"] = m["up"], m["dn"], m["flat"], m["n"]
    ws["H3"], ws["I3"] = round(m["up"] / m["n"], 4), round(m["dn"] / m["n"], 4)
    if m["fails"]:
        ws["H5"] = "取数失败：" + "、".join(m["fails"])

    sa = sorted(m["stocks"], key=lambda x: -x["amt"])
    ws = sheet("个股成交额", ["证券代码", "证券简称", "周成交额（亿元）", "周平均日成交额（亿元）"],
               [[x["code"], x["name"], round(x["amt"], 4), round(x["amt"] / max(1, len(m["week"])), 4)] for x in sa], [12, 14, 16, 20])
    bar(ws, "申万计算机行业日均成交额前五（亿元）", 4, 5, "G2")
    stt = sorted(m["stocks"], key=lambda x: -x["turn"])
    ws = sheet("个股换手率", ["证券代码", "证券简称", "周换手率（%）"], [[x["code"], x["name"], round(x["turn"], 4)] for x in stt], [12, 14, 14])
    bar(ws, "申万计算机行业周换手率前五（%）", 3, 5, "G2")

    ws = sheet("覆盖公司", ["序号", "股票代码", "公司简称", "总市值（亿元）", "收盘价（元）", "周涨跌幅（%）", "日均成交额（亿元）", "换手率（%）"],
               [[i + 1, c["code"], c["name"], c["mcap"], c["close"], None if c["chg"] is None else round(c["chg"], 4), round(c["avg_amt"], 4), None if c["turn"] is None else round(c["turn"], 4)]
                for i, c in enumerate(m["core"])], [6, 12, 12, 14, 12, 14, 18, 12])
    ys = CFG["cover_years"]
    ws = sheet("封面", ["股票代码", "股票名称", "收盘价（元）", "投资评级"] + [f"EPS {y}" for y in ys] + [f"P/E {y}" for y in ys],
               [[c["code"], c["name"], c["close"], c["rating"]] + [c["eps"][y] for y in ys] + [None if c["pe"][y] is None else round(c["pe"][y], 2) for y in ys] for c in m["cover"]],
               [12, 12, 12, 10] + [10] * 8)
    ws.append([])
    ws.append([CFG["cover_note"]])
    ws.append(["EPS 与评级来自 pipeline/weekly_config.json（沿用 2025-06-28 样例），P/E = 最新收盘价 / EPS"])

    ws = sheet("SW计算机PE趋势", ["日期", "市盈率PE(TTM)", f"2010年至{m['year']}年均值"], [[d, v, round(m["pe_mean"], 2)] for d, v in m["pe"]], [12, 16, 18])
    n = len(m["pe"])
    lc = LineChart()
    lc.title, lc.height, lc.width = f"申万计算机行业估值情况（2010年至今）", 9, 26
    lc.add_data(Reference(ws, min_col=2, min_row=1, max_row=n + 1), titles_from_data=True)
    lc.add_data(Reference(ws, min_col=3, min_row=1, max_row=n + 1), titles_from_data=True)
    lc.set_categories(Reference(ws, min_col=1, min_row=2, max_row=n + 1))
    ws.add_chart(lc, "E2")
    for w in wb.worksheets:
        for row in w.iter_rows():
            for c in row:
                if isinstance(c.value, dt.date):
                    c.number_format = "yyyy-mm-dd"
    wb.save(path)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--date", help="周报对应的周五，默认最近一个周五；当周还没到周五时取到最新交易日")
    a = ap.parse_args()
    t = dt.date.today()
    d = dt.date.fromisoformat(a.date) if a.date else t - dt.timedelta(days=max(0, t.weekday() - 4))   # 周末取本周五，周中取到最新交易日
    m = build(d)
    out = ROOT / "data" / "weekly" / m["date"]
    out.mkdir(parents=True, exist_ok=True)
    m["charts"] = charts(m, out / "charts")
    workbook(m, out / f"{m['date'].replace('-', '')}周报数据底稿.xlsx")
    (out / "market.json").write_text(json.dumps(m, ensure_ascii=False, default=str, indent=1), encoding="utf-8")
    print(f"\n已生成 {out}")
    for k, v in m["text"].items():
        for t in v:
            print(f"[{k}] {t}")


if __name__ == "__main__":
    main()
