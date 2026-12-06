"""同花顺问财 OpenAPI 的最小客户端：研报、公告、新闻检索。

密钥从 pipeline/.env 的 IWENCAI_API_KEY 读取（不进仓库）。接口要求带 X-Claw-* 请求头（问财 SkillHub 的调用约定），
缺了会返回 401“Skill 版本过低”。检索结果按相关度排序、不按时间，调用方需要自己按日期过滤。
  POST /v1/comprehensive/search  {"query", "channels": [news|report|announcement|investor], "app_id": "AIME_SKILL", "size"}
免费额度按天计（用完返回 401“您今天的次数已用完”）。所以每个检索词的结果都缓存在 cache/iwencai.json，
未过期就不调接口；额度用完后本次运行不再调用，沿用缓存（可能过期）。
返回 data[]：title、url、summary、publish_date、uid（同一篇文档的不同段落 uid 相同）、extra（Python 字面量字符串，
研报里有 organization、author，新闻里有 publish_source）、stock_infos（公告的相关股票，同样是字面量字符串）。
"""
from __future__ import annotations

import ast
import json
import pathlib
import secrets
import time
import urllib.error
import urllib.request

API_KEY = ""
BASE_URL = "https://openapi.iwencai.com"
CACHE_F: pathlib.Path | None = None
STATE = {"calls": 0, "cached": 0, "quota_out": False}


class QuotaError(RuntimeError):
    pass


def configure(env: dict, cache_dir: pathlib.Path | None = None) -> bool:
    global API_KEY, BASE_URL, CACHE_F
    API_KEY = env.get("IWENCAI_API_KEY", "")
    BASE_URL = env.get("IWENCAI_BASE_URL", BASE_URL).rstrip("/")
    CACHE_F = cache_dir / "iwencai.json" if cache_dir else None
    return bool(API_KEY)


def _post(path: str, body: dict, timeout: int = 40) -> dict:
    req = urllib.request.Request(BASE_URL + path, data=json.dumps(body).encode("utf-8"), headers={
        "Authorization": "Bearer " + API_KEY, "Content-Type": "application/json",
        "X-Claw-Call-Type": "normal", "X-Claw-Skill-Id": "hithink-zhishu-query", "X-Claw-Skill-Version": "1.0.0",
        "X-Claw-Plugin-Id": "none", "X-Claw-Plugin-Version": "none", "X-Claw-Trace-Id": secrets.token_hex(32),
    })
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            d = json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        msg = e.read().decode("utf-8", "replace")
        if "次数已用完" in msg:
            STATE["quota_out"] = True
            raise QuotaError("问财今日额度已用完") from None
        raise
    STATE["calls"] += 1
    if str(d.get("status_code", "0")) != "0":
        raise RuntimeError(f"问财返回 {d.get('status_code')}：{str(d.get('status_msg'))[:60]}")
    return d


def _lit(s, default):
    if isinstance(s, (dict, list)):
        return s
    try:
        return ast.literal_eval(s) if s else default
    except (ValueError, SyntaxError):
        return default


def search(query: str, channel: str, size: int = 30) -> list[dict]:
    """返回整理过的条目：t（YYYY-MM-DD HH:MM）、title、url、summary、uid、org、author、src、stocks[(code, name)]。"""
    d = _post("/v1/comprehensive/search", {"query": query, "channels": [channel], "app_id": "AIME_SKILL", "size": size})
    out = []
    for x in d.get("data") or []:
        url = str(x.get("url") or "")
        if x.get("data_source") == "UNIVERSAL" or "baidu.com/s?" in url:   # 通用网页搜索结果（多为百度搜索页），不要
            continue
        ex = _lit(x.get("extra"), {})
        out.append({
            "t": str(x.get("publish_date") or "")[:16], "title": str(x.get("title") or "").strip(), "url": url,
            "summary": " ".join(str(x.get("summary") or "").split())[:160], "uid": str(x.get("uid") or x.get("id") or ""),
            "org": str(ex.get("organization") or ""), "author": str(ex.get("author") or ""),
            "src": str(ex.get("real_publish_source") or ex.get("publish_source") or ""),
            "stocks": [(str(s.get("code", "")), str(s.get("name", ""))) for s in _lit(x.get("stock_infos"), []) if isinstance(s, dict)],
        })
    return out


def cached_search(query: str, channel: str, max_age_h: float, size: int = 30) -> list[dict]:
    """带缓存的 search：缓存未过期直接返回；过期则调用接口，失败或额度用完时退回旧缓存（没有缓存才抛出异常）。"""
    store = {}
    if CACHE_F and CACHE_F.exists():
        try:
            store = json.loads(CACHE_F.read_text(encoding="utf-8"))
        except ValueError:
            store = {}
    key = f"{channel}|{query}"
    hit = store.get(key)
    if hit and time.time() - hit["ts"] < max_age_h * 3600:
        STATE["cached"] += 1
        return hit["items"]
    try:
        if STATE["quota_out"]:
            raise QuotaError("问财今日额度已用完")
        items = search(query, channel, size)
    except Exception:
        if hit:
            STATE["cached"] += 1
            return hit["items"]
        raise
    store[key] = {"ts": time.time(), "items": items}
    if CACHE_F:
        CACHE_F.write_text(json.dumps(store, ensure_ascii=False), encoding="utf-8")
    return items

