"""事件自动扫描（2026-12-06 起），由 build.py 调用。

流程：扫描 → 识别 → 去重 → 分级（沿用 events.json 的规则，在 build.py 里做）→ 收录或进待确认队列。
  - 扫描来源：build.fetch_news 抓到的全部快讯和 RSS 原文（RAW），OpenAI News RSS，Hugging Face 机构页的新模型。
  - 识别：标题里要有重点公司的名称或产品名、发布类动词；带“将、拟、计划、传闻”等的预告和传闻，
    以及“概念股、涨停、股价”等行情类标题一律不算。“接入、合作、采用”类标题算作个股提及，不算事件。
  - 去重：同一公司、同一产品和版本、日期相差 3 天以内视为同一事件；同一事件被多家媒体报道时合并来源。
  - 收录口径（方案甲）：重点公司 + 模型/产品/量产类 + （官方来源，或两家以上媒体报道）→ 自动收录，标“待复核”；
    其余进待确认队列。Hugging Face 的新开源模型一律进待确认队列。
  - 人工处理：内网页面上点“收录 / 忽略 / 撤回 / 确认”，写入 data/review.json（serve.py 提供接口），下次运行时生效。
文件：events_auto.json（自动收录的事件）、events_pending.json（待确认和已忽略的）、scan_state.json（Hugging Face 已见过的模型系列）、
mentions.json（个股新闻里提到事件公司或产品的记录）。
"""
from __future__ import annotations

import datetime as dt
import hashlib
import json
import pathlib
import re
import urllib.request
import xml.etree.ElementTree as ET

HERE = pathlib.Path(__file__).resolve().parent
AUTO_F = HERE / "events_auto.json"
PEND_F = HERE / "events_pending.json"
STATE_F = HERE / "scan_state.json"
MENT_F = HERE / "mentions.json"
REVIEW_F = HERE.parent / "data" / "review.json"

RAW: list[dict] = []   # build.fetch_news 填充：{"t", "title", "src", "url", "kind": flash|stock|rss, "stock": 股票名或 None}

VERB = re.compile(r"发布|推出|上线|亮相|开源|量产|下线|交付|推送|开放|首发|launch|unveil|releas|introduc|debut|announc|open[- ]?sourc|rolls? out", re.I)
SPEC = re.compile(r"将于|将在|将要|即将|拟|计划|预计|或将|有望|传闻|据悉|消息称|曝光|曝|传出|下周|明年|rumou?r|plans? to|\bwill\b|expected|\bcould\b|reportedly|\bmay\b", re.I)
NOISE = re.compile(r"概念股|涨停|跌停|股价|市值|板块|ETF|大涨|大跌|收涨|收跌|研报|评级|目标价|盘中|午后|开盘|主力资金|龙虎榜|\bstock|\bshares\b|investor", re.I)
THIRD = re.compile(r"接入|合作|携手|采用|基于|适配|签约|战略|供应商|订单|中标|入选|伙伴")
# 相关性：标题里要有该公司的产品名，或物理AI相关词（排除车价、财务、人事等与本看板无关的公司新闻）
RELEVANT = re.compile(r"机器人|人形|具身|智驾|自动驾驶|辅助驾驶|世界模型|大模型|视频生成|生成模型|VLA|robot|humanoid|autonom|self-driving|world model|foundation model|video generation", re.I)
CAR = re.compile(r"车|FSD|ADS|智驾|Robotaxi|Cybercab|自动驾驶|乾崑", re.I)
TYPES = [
    ("开源发布", re.compile(r"开源|open[- ]?sourc|开放权重|open weights", re.I)),
    ("融资并购", re.compile(r"融资|收购|并购|acqui|funding|raises", re.I)),
    ("IPO", re.compile(r"上市|IPO|招股", re.I)),
    ("财报", re.compile(r"财报|季报|业绩|earnings", re.I)),
    ("行业大会", re.compile(r"大会|峰会|\bGTC\b|\bCES\b|Computex|主题演讲|keynote", re.I)),
    ("车端量产或推送", re.compile(r"量产|下线|交付|推送|上车|OTA|rolls? out|deliver", re.I)),
    ("模型发布", re.compile(r"模型|\bmodels?\b(?! ?[3SXYL]\b)|VLA|Seedance|Seedream|豆包|GR-?\d|Genie|Gemini Robotics|Cosmos|GR00T|Sora|V-JEPA|WEWA", re.I)),
]
OFFICIAL_SRC = {"OpenAI News", "NVIDIA Blog", "Google DeepMind", "Hugging Face"}
HIGH = {"模型发布", "产品发布", "车端量产或推送"}
HF_ORGS = {   # 机构 → (公司, 只看名称里带这些词的模型)
    "nvidia": ("英伟达", r"cosmos|gr00t|isaac"),
    "facebook": ("Meta", r"jepa"),
    "ByteDance-Seed": ("字节", r"gr-?\d|robot|vla|seedance|world"),
    "google-deepmind": ("谷歌", r"genie|robotics"),
}


def _load(f: pathlib.Path, fb):
    try:
        return json.loads(f.read_text(encoding="utf-8"))
    except (FileNotFoundError, ValueError):
        return fb


def _save(f: pathlib.Path, obj) -> None:
    f.write_text(json.dumps(obj, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


def _get(url: str, timeout: int = 15) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (dashboard scan)"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()


def _days(a: str, b: str) -> int:
    return abs((dt.date.fromisoformat(a[:10]) - dt.date.fromisoformat(b[:10])).days)


def _clean(title: str) -> str:
    t = re.sub(r"^【[^】]{0,30}】", "", title).strip()
    t = re.sub(r"^(财联社|快讯|突发)\S{0,6}[：:]", "", t).strip()
    return t[:48]


def prod_key(co: str, title: str, products: list[str]) -> str:
    """公司 + 产品 + 版本，用来判断是不是同一事件，如“字节|seedance2.5”。没有产品名时用标题前 10 个字。"""
    for p in sorted(products, key=len, reverse=True):
        m = re.search(re.escape(p) + r"\s*[-—]?\s*(V?\d+(?:\.\d+)?|[A-Z]\d+(?:\.\d+)?)?", title, re.I)
        if m:
            return f"{co}|{(p + (m.group(1) or '')).lower().replace(' ', '')}"
    m = re.search(r"(?<![A-Za-z])([A-Z][A-Za-z]?-?\d+(?:\.\d+)?)(?!\d)", title)   # 新型号，如 H3、GR-4
    if m:
        return f"{co}|{m.group(1).lower()}"
    return f"{co}|" + re.sub(r"\W", "", title)[:10].lower()


def _id(key: str, d: str) -> str:
    return "s" + hashlib.md5(f"{key}|{d}".encode()).hexdigest()[:8]


def relevant(co: str, title: str, products: list[str]) -> bool:
    return bool(RELEVANT.search(title) or any(re.search(re.escape(p) + (r"(?![A-Za-z])" if p[-1].isalnum() else ""), title, re.I) for p in products))


def type_of(co: str, title: str) -> str:
    for t, pat in TYPES:
        if pat.search(title):
            if t == "车端量产或推送" and not (co in ("特斯拉", "华为") or CAR.search(title)):
                return "产品发布"
            return t
    return "产品发布"


def _openai_rss() -> list[dict]:
    out = []
    root = ET.fromstring(_get("https://openai.com/news/rss.xml"))
    for it in root.iter("item"):
        title = (it.findtext("title") or "").strip()
        if not re.search(r"Sora|robot|world model|physical|video", title, re.I):
            continue
        try:
            when = dt.datetime.strptime((it.findtext("pubDate") or "")[:25].strip(), "%a, %d %b %Y %H:%M:%S").strftime("%Y-%m-%d %H:%M")
        except ValueError:
            continue
        out.append({"t": when, "title": title, "src": "OpenAI News", "url": (it.findtext("link") or "").strip(), "kind": "rss"})
    return out


def _hf(state: dict, issues: list[str]) -> list[dict]:
    """Hugging Face 机构页：只看新出现的模型系列（去掉参数规模等后缀）。第一次运行只记录，不出候选。"""
    out, seen = [], state.setdefault("hf_seen", {})
    for org, (co, pat) in HF_ORGS.items():
        try:
            rows = json.loads(_get(f"https://hf-mirror.com/api/models?author={org}&sort=createdAt&direction=-1&limit=50"))
        except Exception as e:
            issues.append(f"Hugging Face {org} 扫描失败（{type(e).__name__}）")
            continue
        first = org not in seen
        known = set(seen.get(org, []))
        for r in rows:
            name = r.get("id", "").split("/")[-1]
            if not re.search(pat, name, re.I):
                continue
            fam = re.split(r"[-_](?:\d+(?:\.\d+)?[bBmM]|fp8|fp4|int8|gguf|onnx|instruct|base|hf|lora)\b", name.lower())[0]
            if fam in known:
                continue
            known.add(fam)
            if not first:
                out.append({"t": (r.get("createdAt") or "")[:16].replace("T", " "), "title": f"{co}在 Hugging Face 开源 {name}",
                            "src": "Hugging Face", "url": f"https://huggingface.co/{r.get('id')}", "kind": "hf", "co": co, "type": "开源发布"})
        seen[org] = sorted(known)
    return out


def run(tech: dict, library: list[dict], today: str, issues: list[str]) -> dict:
    """扫描并更新 events_auto.json / events_pending.json，返回 {"auto": [...], "pending": [...], "log": {...}}。"""
    comps = {c["co"]: c for c in tech["companies"]}
    alias = {co: re.compile(c["alias"]) for co, c in comps.items()}
    region = {co: ("海外" if c["region"] == "海外" else "国内") for co, c in comps.items()}
    auto = _load(AUTO_F, [])
    pend = _load(PEND_F, [])
    state = _load(STATE_F, {})
    review = _load(REVIEW_F, {})
    log = {"at": dt.datetime.now().strftime("%Y-%m-%d %H:%M"), "raw": 0, "cand": 0, "dup": 0, "auto": 0, "pending": 0, "applied": 0}

    # 1. 先应用人工处理结果
    for it in list(pend):
        r = review.get(it["id"])
        if not r or it.get("status") != "pending":
            continue
        if r.get("act") == "accept":
            pend.remove(it)
            auto.append({k: it[k] for k in ("id", "d", "name", "co", "type", "origin", "src", "url")} | {"type": r.get("type") or it["type"], "auto": True, "review": "已确认"})
        elif r.get("act") == "reject":
            it["status"] = "rejected"
        log["applied"] += 1
    for it in list(auto):
        r = review.get(it["id"])
        if not r:
            continue
        if r.get("act") == "reject" and it.get("review") != "已撤回":
            auto.remove(it)
            pend.append(dict(it, status="rejected"))
            log["applied"] += 1
        elif r.get("act") == "confirm" and it.get("review") != "已确认":
            it["review"] = "已确认"
            if r.get("type"):
                it["type"] = r["type"]
            log["applied"] += 1

    # 2. 扫描
    items = [x for x in RAW if x["kind"] in ("flash", "rss")]
    try:
        items += _openai_rss()
    except Exception as e:
        issues.append(f"OpenAI News RSS 扫描失败（{type(e).__name__}）")
    items += _hf(state, issues)
    log["raw"] = len(items)
    cands: dict[str, dict] = {}
    for x in items:
        title, d = x["title"], x["t"][:10]
        if not d or _days(d, today) > 14:
            continue
        co = x.get("co")
        if not co:
            hits = sorted(((m.start(), c) for c, pat in alias.items() if (m := pat.search(title))), key=lambda h: h[0])
            if not hits:
                continue
            co = hits[0][1]
            if THIRD.search(title) or not VERB.search(title) or SPEC.search(title) or NOISE.search(title):
                continue
            if not relevant(co, title, comps[co]["products"]):
                continue
        key = prod_key(co, title, comps[co]["products"])
        same = next((c for c in cands.values() if c["key"] == key and _days(c["d"], d) <= 3), None)
        if same:
            if x["src"] not in same["srcs"]:
                same["srcs"].append(x["src"])
            same["d"] = min(same["d"], d)
            if x["src"] in OFFICIAL_SRC and not same["url"]:
                same["url"] = x["url"]
            continue
        cands[key + d] = {"key": key, "d": d, "co": co, "type": x.get("type") or type_of(co, title), "name": _clean(title),
                          "srcs": [x["src"]], "url": x.get("url", ""), "origin": region[co]}
    log["cand"] = len(cands)

    # 3. 去重：对照事件库、已自动收录的、待确认和已忽略的
    known = [(e.get("co"), prod_key(e.get("co", ""), e["name"], comps.get(e.get("co"), {}).get("products", [])), e["d"]) for e in library]
    known += [(e["co"], e.get("key") or prod_key(e["co"], e["name"], comps[e["co"]]["products"]), e["d"]) for e in auto + pend if e.get("co") in comps]
    for c in cands.values():
        dup = any(co == c["co"] and ((k == c["key"] and _days(d, c["d"]) <= 3) or _days(d, c["d"]) <= 1 and k.split("|")[1][:4] == c["key"].split("|")[1][:4])
                  for co, k, d in known)
        if dup:
            log["dup"] += 1
            continue
        official = any(s in OFFICIAL_SRC for s in c["srcs"])
        ev = {"id": _id(c["key"], c["d"]), "d": c["d"], "name": c["name"], "co": c["co"], "type": c["type"], "origin": c["origin"],
              "src": "、".join(c["srcs"][:3]), "url": c["url"], "key": c["key"]}
        if c["type"] in HIGH and (official or len(set(c["srcs"])) >= 2) and "Hugging Face" not in c["srcs"]:
            auto.append(ev | {"auto": True, "review": "待复核"})
            log["auto"] += 1
        else:
            pend.append(ev | {"status": "pending"})
            log["pending"] += 1
        known.append((c["co"], c["key"], c["d"]))

    pend = [p for p in pend if p["status"] != "pending" or _days(p["d"], today) <= 30]   # 待确认超过 30 天未处理的自动清掉
    _save(AUTO_F, auto)
    _save(PEND_F, pend)
    _save(STATE_F, state)
    return {"auto": auto, "pending": [p for p in pend if p["status"] == "pending"], "log": log}


def mentions(events: list[dict], tech: dict, pool_names: set[str], today: str) -> dict:
    """个股新闻提及：事件前 3 天到后 10 天内，标的池个股的新闻标题里提到事件公司或产品。只对近 30 天的事件做，结果累积保存。"""
    comps = {c["co"]: c for c in tech["companies"]}
    store = _load(MENT_F, {})
    news = [x for x in RAW if x["kind"] == "stock" or (x["kind"] == "flash" and THIRD.search(x["title"]))]
    for e in events:
        c = comps.get(e.get("co"))
        if not c or _days(e["d"], today) > 30:
            continue
        pat = re.compile(c["alias"] + "|" + "|".join(re.escape(p) for p in c["products"]), re.I)
        k = e["d"] + "|" + e["name"]
        got = {m[0] + m[1] for m in store.get(k, [])}
        for x in news:
            d = x["t"][:10]
            if not d or not (-3 <= (dt.date.fromisoformat(d) - dt.date.fromisoformat(e["d"])).days <= 10) or not pat.search(x["title"]):
                continue
            stock = x.get("stock") or next((n for n in pool_names if len(n) >= 3 and n in x["title"]), None)
            if not stock or stock + x["title"] in got:
                continue
            store.setdefault(k, []).append([stock, x["title"][:80], x.get("url", ""), d])
            got.add(stock + x["title"])
        if k in store:
            store[k] = store[k][:8]
    _save(MENT_F, store)
    return store
