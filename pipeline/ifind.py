"""iFinD MCP 取数：估值快照、一致预期、三年估值历史。

密钥从 pipeline/.env 的 IFIND_MCP_KEY 读取（不进仓库）。iFinD 的工具接受自然语言问句，
返回 Markdown 表格，这里负责发请求、解析表格、按证券代码对齐，并做本地缓存：
    - 估值快照与一致预期：每次运行刷新（20 小时内有缓存则复用）
    - 三年估值历史：30 天刷新一次
免费试用账号每秒最多 2 个请求，所以每次请求后停顿 0.7 秒。
"""
from __future__ import annotations

import datetime as dt
import json
import pathlib
import re
import time
import urllib.error
import urllib.request

BASE = "https://api-mcp.51ifind.com:8643/ds-mcp-servers"
SERVERS = {"stock": "hexin-ifind-ds-stock-mcp", "global_stock": "hexin-ifind-ds-global-stock-mcp"}
PAUSE = 0.7


class IFind:
    def __init__(self, key: str, cache_dir: pathlib.Path, issues: list[str]):
        self.key = key
        self.cache = cache_dir / "ifind"
        self.cache.mkdir(parents=True, exist_ok=True)
        self.issues = issues
        self.sessions: dict[str, str] = {}
        self.rid = 0
        self.calls = 0

    # ── MCP 协议 ──
    def _post(self, server: str, payload: dict, timeout: int = 60):
        req = urllib.request.Request(
            f"{BASE}/{SERVERS[server]}", data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json", "Accept": "application/json, text/event-stream",
                     "Authorization": self.key, "User-Agent": "claude code",
                     **({"Mcp-Session-Id": self.sessions[server]} if server in self.sessions else {})})
        with urllib.request.urlopen(req, timeout=timeout) as r:
            body = r.read().decode("utf-8")
            return r.headers, (json.loads(body) if body.strip() else None)

    def _init(self, server: str) -> None:
        if server in self.sessions:
            return
        self.rid += 1
        headers, _ = self._post(server, {"jsonrpc": "2.0", "id": self.rid, "method": "initialize", "params": {
            "protocolVersion": "2025-03-26", "capabilities": {}, "clientInfo": {"name": "dashboard-pipeline", "version": "1.0"}}}, 30)
        sid = headers.get("Mcp-Session-Id")
        if not sid:
            raise RuntimeError("initialize 未返回 Mcp-Session-Id")
        self.sessions[server] = sid
        self._post(server, {"jsonrpc": "2.0", "method": "notifications/initialized"}, 10)

    def ask(self, server: str, tool: str, query: str) -> str:
        """发一个自然语言问句，返回 answer 文本（Markdown）。"""
        self._init(server)
        self.rid += 1
        _, data = self._post(server, {"jsonrpc": "2.0", "id": self.rid, "method": "tools/call",
                                      "params": {"name": tool, "arguments": {"query": query}}})
        self.calls += 1
        time.sleep(PAUSE)
        if not data or "error" in data:
            raise RuntimeError(f"工具调用失败：{(data or {}).get('error')}")
        inner = json.loads(data["result"]["content"][0]["text"])
        if inner.get("code") != 1:
            raise RuntimeError(f"查询失败：{inner.get('msg')}")
        return (inner.get("data") or {}).get("answer") or ""


# ── 解析 ──
def parse_tables(md: str) -> list[dict]:
    """把回答里所有 Markdown 表格解析成行字典。表头里的“（单位：亿元）”会单独记下。"""
    rows, header = [], None
    for line in md.splitlines():
        line = line.strip()
        if not line.startswith("|"):
            header = None
            continue
        cells = [c.strip() for c in line.strip("|").split("|")]
        if header is None:
            header = cells
        elif set("".join(cells)) <= set("-: "):
            continue
        else:
            rows.append(dict(zip(header, cells)))
    return rows


def col(row: dict, *patterns: str):
    """按表头关键词取值，返回 (数值或 None, 表头)。"""
    for p in patterns:
        for k, v in row.items():
            if re.search(p, k):
                try:
                    return float(v), k
                except (TypeError, ValueError):
                    return None, k
    return None, ""


UNIT = {"万亿元": 1e4, "千亿元": 1e3, "亿元": 1.0, "万元": 1e-4, "元": 1e-8}


def to_yi(v: float | None, header: str) -> float | None:
    """把带单位的金额统一成“亿”。"""
    if v is None:
        return None
    m = re.search(r"单位：([^；）)]+)", header)
    return v * UNIT.get(m.group(1).strip(), 1.0) if m else v


def ifind_code(market: str, code: str) -> str:
    if market == "A股":
        return code + (".SH" if code[0] in "69" else ".BJ" if code[0] in "48" else ".SZ")
    if market == "港股":
        return f"{int(code):04d}.HK"
    return code


def match_key(c: str) -> str:
    """对齐用的代码：去掉后缀和港股前导 0。"""
    base = c.split(".")[0].upper()
    return base.lstrip("0") if base.isdigit() else base


# ── 取数 ──
def _cached(f: pathlib.Path, max_age_h: float):
    if f.exists() and time.time() - f.stat().st_mtime < max_age_h * 3600:
        return json.loads(f.read_text(encoding="utf-8"))
    return None


def snapshot(ifd: IFind, stocks: list[dict]) -> dict[str, dict]:
    """当前估值与一致预期，按 match_key 返回。stocks 的元素要有 m（市场）和 c（代码）。"""
    f = ifd.cache / "snapshot.json"
    hit = _cached(f, 20)
    out: dict[str, dict] = dict(hit or {})
    # 缓存未过期时只补查缓存里没有的标的（候选池扩充后会出现）
    stocks = [s for s in stocks if match_key(ifind_code(s["m"], s["c"])) not in out]
    if not stocks:
        return out

    def batch(items, size=8):
        for i in range(0, len(items), size):
            yield items[i:i + size]

    a = [s for s in stocks if s["m"] == "A股"]
    g = [s for s in stocks if s["m"] != "A股"]
    for grp in batch(a):
        codes = "、".join(ifind_code(s["m"], s["c"]) for s in grp)
        for q in (f"{codes}的最新总市值、市盈率TTM、市销率TTM",
                  f"{codes}的预测市盈率(FY1)、预测市盈率(FY2)、每股收益预测机构家数"):
            try:
                for r in parse_tables(ifd.ask("stock", "get_stock_performance" if "总市值" in q else "get_stock_financials", q)):
                    k = match_key(r.get("证券代码", ""))
                    if not k:
                        continue
                    d = out.setdefault(k, {})
                    v, h = col(r, r"总市值")
                    if v is not None:
                        d["cap"], d["cur"] = to_yi(v, h), "人民币"
                    for name, pats in {"pe": [r"市盈率\(PE,\s*TTM\)", r"市盈率.*TTM"], "ps": [r"市销率.*TTM"],
                                       "fpe1": [r"预测市盈率.*FY1"], "fpe2": [r"预测市盈率.*FY2"], "nA": [r"预测机构家数"]}.items():
                        v, _ = col(r, *pats)
                        if v is not None:
                            d[name] = v
            except Exception as e:
                ifd.issues.append(f"iFinD 估值快照有一批取数失败（{type(e).__name__}: {str(e)[:40]}）")
    # 机构家数在多指标问句里时有时无，缺的单独再问一次
    miss = [s for s in a if "nA" not in out.get(match_key(ifind_code(s["m"], s["c"])), {})]
    for grp in batch(miss):
        codes = "、".join(ifind_code(s["m"], s["c"]) for s in grp)
        try:
            for r in parse_tables(ifd.ask("stock", "get_stock_financials", f"{codes}的每股收益预测机构家数")):
                v, _ = col(r, r"预测机构家数")
                k = match_key(r.get("证券代码", ""))
                if k and v is not None:
                    out.setdefault(k, {})["nA"] = v
        except Exception as e:
            ifd.issues.append(f"iFinD 预测机构家数补查失败（{type(e).__name__}）")
    for grp in batch(g):
        codes = "、".join(ifind_code(s["m"], s["c"]) for s in grp)
        try:
            for r in parse_tables(ifd.ask("global_stock", "global_stock_financial", f"{codes}的最新总市值、市盈率PE(TTM)、市销率PS(TTM)")):
                k = match_key(r.get("证券代码", ""))
                if not k:
                    continue
                d = out.setdefault(k, {})
                v, h = col(r, r"总市值")
                if v is not None:
                    d["cap"], d["cur"] = to_yi(v, h), r.get("交易币种", "")
                for name, pats in {"pe": [r"市盈率.*TTM"], "ps": [r"市销率.*TTM"]}.items():
                    v, _ = col(r, *pats)
                    if v is not None:
                        d[name] = v
        except Exception as e:
            ifd.issues.append(f"iFinD 港美股估值取数失败（{type(e).__name__}: {str(e)[:40]}）")
    if out:
        f.write_text(json.dumps(out, ensure_ascii=False), encoding="utf-8")
    return out


def ps_history(ifd: IFind, s: dict) -> list[list]:
    """近三年市销率 TTM 的采样序列 [[日期, 值], ...]。iFinD 对长序列只返回约 100 个采样点。"""
    k = match_key(ifind_code(s["m"], s["c"]))
    f = ifd.cache / f"ps_{s['m']}_{k}.json"
    hit = _cached(f, 24 * 30)
    if hit is not None:
        return hit
    server, tool = ("stock", "get_stock_performance") if s["m"] == "A股" else ("global_stock", "global_stock_quotes")
    rows, err = [], ""
    for subject in (ifind_code(s["m"], s["c"]), s["n"]):  # 代码查不到或请求失败时，用名称再试一次
        try:
            rows = [r for r in parse_tables(ifd.ask(server, tool, f"{subject}近三年每月最后一个交易日的市销率TTM")) if r.get("日期")]
        except Exception as e:
            err = type(e).__name__
        if rows:
            break
    if not rows:
        ifd.issues.append(f"{s['n']} 的估值历史取数失败（{err or '返回为空'}）")
        return json.loads(f.read_text()) if f.exists() else []
    pts = []
    for r in rows:
        v, _ = col(r, r"市销率")
        d = r.get("日期", "")
        if v is not None and re.fullmatch(r"\d{8}", d):
            pts.append([f"{d[:4]}-{d[4:6]}-{d[6:]}", v])
    pts = sorted({p[0]: p for p in pts}.values())
    f.write_text(json.dumps(pts), encoding="utf-8")
    return pts


def percentile(hist: list[list], current: float | None, min_days: int = 365, min_pts: int = 20) -> float | None:
    """当前值在自身历史中的百分位（0–100）。历史不足一年或样本太少时返回 None。"""
    if current is None or len(hist) < min_pts:
        return None
    first = dt.date.fromisoformat(hist[0][0])
    if (dt.date.today() - first).days < min_days:
        return None
    vals = [v for _, v in hist if v is not None and v > 0]
    if len(vals) < min_pts or current <= 0:
        return None
    return round(sum(1 for v in vals if v <= current) / len(vals) * 100, 1)


def latest_period(market: str, today: dt.date | None = None) -> str:
    """按法定披露截止日推算已披露的最新报告期。A 股：一季报和年报 4 月底、中报 8 月底、三季报 10 月底；
    港股：中报 8 月底、年报 3 月底。美股财年各不相同，单独查询。"""
    t = today or dt.date.today()
    y, m = t.year, t.month
    if market == "A股":
        return f"{y}-09-30" if m >= 11 else f"{y}-06-30" if m >= 9 else f"{y}-03-31" if m >= 5 else f"{y - 1}-09-30"
    return f"{y}-06-30" if m >= 9 else f"{y - 1}-12-31" if m >= 4 else f"{y - 1}-06-30"


FIN_FIELDS = "营业收入、营业收入同比增长率、销售毛利率、归属于母公司股东的净利润、研发费用"


def financials(ifd: IFind, stocks: list[dict]) -> dict[str, dict]:
    """最新报告期的营收、增速、毛利率、归母净利润、研发费用，按 match_key 返回。缓存 7 天。"""
    f = ifd.cache / "financials.json"
    hit = _cached(f, 24 * 7)
    out: dict[str, dict] = dict(hit or {})
    stocks = [s for s in stocks if match_key(ifind_code(s["m"], s["c"])) not in out]   # 缓存未过期时只补查新标的
    if not stocks:
        return out

    def absorb(md: str, period: str = ""):
        for r in parse_tables(md):
            k = match_key(r.get("证券代码", ""))
            if not k:
                continue
            d = out.setdefault(k, {})
            per = r.get("最新报告期") or r.get("日期") or ""
            if re.fullmatch(r"\d{8}", per):
                d["period"] = f"{per[:4]}-{per[4:6]}-{per[6:]}"
            elif period and "period" not in d:
                d["period"] = period
            if r.get("记账本位币"):
                d["cur"] = r["记账本位币"]
            for name, pats in {"rev": [r"^营业收入（"], "revYoy": [r"^营业收入\(同比"], "gm": [r"毛利率"],
                               "np": [r"^归属于?母公司.*净利润（"], "rd": [r"^研发费用（"], "rdr": [r"研发费用／营业总收入"]}.items():
                v, h = col(r, *pats)
                if v is not None:
                    d[name] = to_yi(v, h) if name in ("rev", "np", "rd") else v

    plan = [("A股", "stock", "get_stock_financials"), ("港股", "global_stock", "global_stock_financial"), ("美股", "global_stock", "global_stock_financial")]
    for market, server, tool in plan:
        items = [s for s in stocks if s["m"] == market]
        for i in range(0, len(items), 5):
            grp = items[i:i + 5]
            codes = "、".join(ifind_code(s["m"], s["c"]) for s in grp)
            try:
                if market == "美股":
                    absorb(ifd.ask(server, tool, f"{codes}的最新报告期"))
                    absorb(ifd.ask(server, tool, f"{codes}的最新报告期{FIN_FIELDS}"))
                else:
                    per = latest_period(market)
                    absorb(ifd.ask(server, tool, f"{codes}的{per}{FIN_FIELDS}"), per)
            except Exception as e:
                ifd.issues.append(f"iFinD 财务数据有一批取数失败（{type(e).__name__}）")
    for d in out.values():  # 港美股没有直接给研发费用率时自己算
        if d.get("rdr") is None and d.get("rd") and d.get("rev"):
            d["rdr"] = d["rd"] / d["rev"] * 100
    if out:
        f.write_text(json.dumps(out, ensure_ascii=False), encoding="utf-8")
    return out


def disclosure_dates(ifd: IFind, stocks: list[dict]) -> dict[str, str]:
    """A 股定期报告预约披露日期（交易所一般在年底前后公布年报预约时间）。每 8 只一问，缓存 3 天。返回 {代码: YYYY-MM-DD}，未公布的不返回。"""
    f = ifd.cache / "disclosure.json"
    hit = _cached(f, 24 * 3)
    if hit is not None:
        return hit
    out: dict[str, str] = {}
    a = [s for s in stocks if s["m"] == "A股"]
    for i in range(0, len(a), 8):
        q = ",".join(ifind_code(s["m"], s["c"]) for s in a[i:i + 8]) + "的年报预约披露日期"
        try:
            md = ifd.ask("stock", "get_stock_events", q)
        except Exception as e:
            ifd.issues.append(f"年报预约披露日期取数失败（{type(e).__name__}）")
            break
        for r in parse_tables(md):
            code = match_key(str(r.get("证券代码", "")))
            day = next((str(v).strip() for k, v in r.items() if re.search(r"预计披露日期|预约披露", k) and str(v).strip()), "")
            day = day.replace("-", "").replace("/", "")[:8]
            if code and re.fullmatch(r"\d{8}", day):
                out[code] = f"{day[:4]}-{day[4:6]}-{day[6:]}"
    f.write_text(json.dumps(out, ensure_ascii=False), encoding="utf-8")
    return out


def ipo_info(ifd: IFind, stocks: list[dict]) -> dict[str, dict]:
    """首发日期、发行价、募资额。缓存 30 天。"""
    f = ifd.cache / "ipo.json"
    hit = _cached(f, 24 * 30)
    if hit is not None:
        return hit
    out: dict[str, dict] = {}
    for s in stocks:
        server, tool, q = (("stock", "get_stock_events", "的首发上市日期、首发价格、首发募集资金") if s["m"] == "A股"
                           else ("global_stock", "global_stock_events", "的IPO上市日期、发行价格、募集资金总额"))
        try:
            md = ifd.ask(server, tool, ifind_code(s["m"], s["c"]) + q)
        except Exception as e:
            ifd.issues.append(f"{s['n']} 的 IPO 数据取数失败（{type(e).__name__}）")
            continue
        d = out.setdefault(match_key(ifind_code(s["m"], s["c"])), {"cur": "人民币" if s["m"] == "A股" else ""})
        for r in parse_tables(md):
            day = r.get("首发上市日期") or r.get("上市日期") or ""
            if re.fullmatch(r"\d{8}", day):
                d["d"] = f"{day[:4]}-{day[4:6]}-{day[6:]}"
            v, _ = col(r, r"发行价格|首发价格")
            if v is not None:
                d["price"] = v
            v, h = col(r, r"募集资金")
            if v is not None:
                d["raise"] = to_yi(v, h if "单位：亿" not in h else "单位：亿元")
            if r.get("货币种类"):
                d["cur"] = r["货币种类"]
    if out:
        f.write_text(json.dumps(out, ensure_ascii=False), encoding="utf-8")
    return out


def quarters_back(per: str, n: int) -> list[str]:
    """从报告期 per（YYYY-MM-DD）往前数 n 个季度末，含 per 本身，按时间先后排列。"""
    y, m = int(per[:4]), int(per[5:7])
    out = []
    for _ in range(n):
        out.append(f"{y}-{m:02d}-{ {3: 31, 6: 30, 9: 30, 12: 31}[m] }")
        m -= 3
        if m == 0:
            y, m = y - 1, 12
    return out[::-1]


def fin_detail(ifd: IFind, stocks: list[dict]) -> dict[str, dict]:
    """A 股的财务细项：最新报告期的经营现金流、合同负债、存货、资产负债率，以及近 4 个季度的单季营收和单季毛利率。缓存 7 天。"""
    f = ifd.cache / "fin_detail.json"
    hit = _cached(f, 24 * 7)
    out: dict[str, dict] = dict(hit or {})
    stocks = [s for s in stocks if s["m"] == "A股" and match_key(ifind_code(s["m"], s["c"])) not in out]
    if not stocks:
        return out
    per = latest_period("A股")
    qs = quarters_back(per, 4)
    for i in range(0, len(stocks), 5):
        grp = stocks[i:i + 5]
        codes = "、".join(ifind_code(s["m"], s["c"]) for s in grp)
        for s in grp:
            out.setdefault(match_key(ifind_code(s["m"], s["c"])), {"q": {}})
        try:
            for r in parse_tables(ifd.ask("stock", "get_stock_financials", f"{codes}的{per}经营活动产生的现金流量净额、合同负债、存货、资产负债率")):
                k = match_key(r.get("证券代码", ""))
                if k not in out:
                    continue
                for name, pats in {"ocf": [r"经营活动.*现金流量净额"], "cl": [r"^合同负债"], "inv": [r"^存货"], "dar": [r"资产负债率"]}.items():
                    v, h = col(r, *pats)
                    if v is not None:
                        out[k][name] = to_yi(v, h) if name != "dar" else v
            # 单季字段直接问会返回空值；改为一次取 5 个报告期的累计营收与累计毛利率，再差分出单季毛利率
            ps = quarters_back(per, 5)
            cum: dict[str, dict] = {}
            for r in parse_tables(ifd.ask("stock", "get_stock_financials", f"{codes}的" + "，".join(f"{p}销售毛利率、营业收入" for p in ps))):
                k = match_key(r.get("证券代码", ""))
                d = str(r.get("日期", ""))
                if k not in out or len(d) != 8:
                    continue
                rv, h = col(r, r"^营业收入（")
                qrv, qh = col(r, r"单季度.*营业收入（")
                gm, _ = col(r, r"销售毛利率")
                cum.setdefault(k, {})[f"{d[:4]}-{d[4:6]}-{d[6:]}"] = (to_yi(rv, h) if rv is not None else None, gm, to_yi(qrv, qh) if qrv is not None else None)
            for k, byp in cum.items():
                for j, q in enumerate(ps):
                    if q not in qs or q not in byp:
                        continue
                    rv, gm, qrv = byp[q]
                    if q.endswith("03-31"):
                        out[k]["q"][q] = [rv, gm]
                        continue
                    prev = byp.get(ps[j - 1]) if j > 0 else None
                    if qrv is None and rv is not None and prev and prev[0] is not None:
                        qrv = rv - prev[0]
                    qgm = None
                    if None not in (rv, gm, qrv) and prev and None not in (prev[0], prev[1]) and qrv:
                        qgm = (rv * gm - prev[0] * prev[1]) / qrv
                    out[k]["q"][q] = [round(qrv, 4) if qrv is not None else None, round(qgm, 2) if qgm is not None else None]
        except Exception as e:
            ifd.issues.append(f"iFinD 财务细项有一批取数失败（{type(e).__name__}: {str(e)[:40]}）")
    f.write_text(json.dumps(out, ensure_ascii=False), encoding="utf-8")
    return out
