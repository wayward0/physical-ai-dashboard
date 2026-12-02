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
    if hit is not None:
        return hit
    out: dict[str, dict] = {}

    def batch(items, size=5):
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
