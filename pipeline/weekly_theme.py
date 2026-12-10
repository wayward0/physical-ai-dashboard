"""周报第 1、2 部分：本周主题候选 → 选定主题后找公开资料、写 2.1 / 2.2 / 2.3 和本周观点、截底稿图。

  uv run python pipeline/weekly_theme.py propose [--date 2026-12-11]
      读本周新闻、日报、公告，让模型给出 3 个主题候选，写 data/weekly/<date>/themes.json
  uv run python pipeline/weekly_theme.py write --pick 1 | --custom "主题" [--date ...]
      搜索公开资料 → 无头浏览器打开原文并给段落/图片编号 → 模型按编号引用写正文
      → 回原网页截取引用的段落和图片 → theme.json + 文字图片底稿 xlsx → 调 weekly_docx 出 Word

每段正文都必须引用资料段落（S3-P4 这样的编号）；底稿 2.1 / 2.2 两个 sheet 按引用顺序排“链接 + 截图”。
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import re
import subprocess
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
BROWSER = HERE / "browser"


def _env() -> dict:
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
KEY = ENV.get("DASHSCOPE_API_KEY", "")
BASE = ENV.get("LLM_BASE_URL", "https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1")
MAX = ENV.get("LLM_MODEL_MAX", "qwen3.8-max")


def log(*a):
    print(time.strftime("%H:%M:%S"), *a, flush=True)


def status(wdir: Path, **kw):
    """写进度文件，内网页面轮询它显示进度。"""
    f = wdir / "status.json"
    s = json.loads(f.read_text(encoding="utf-8")) if f.exists() else {}
    s.update(kw, t=time.strftime("%Y-%m-%d %H:%M:%S"))
    f.write_text(json.dumps(s, ensure_ascii=False), encoding="utf-8")


LIVE: dict = {"file": None, "tag": ""}   # 写作过程实时落盘，内网页面轮询显示


def live_to(wdir: Path | None, tag: str = ""):
    LIVE["file"] = (wdir / "work" / "live.json") if wdir else None
    LIVE["tag"] = tag
    if LIVE["file"]:
        LIVE["file"].parent.mkdir(parents=True, exist_ok=True)
        LIVE["file"].write_text(json.dumps({"tag": tag, "think": "", "text": "", "t": time.time()}, ensure_ascii=False), encoding="utf-8")


def _live_dump(think: list, out: list, done=False):
    if LIVE["file"]:
        d = {"tag": LIVE["tag"], "think": "".join(think)[-4000:], "text": "".join(out)[-60000:], "done": done, "t": time.time()}
        tmp = LIVE["file"].with_suffix(".tmp")
        tmp.write_text(json.dumps(d, ensure_ascii=False), encoding="utf-8")
        tmp.replace(LIVE["file"])


def llm(prompt: str, system: str = "", think: bool = True, tries: int = 3) -> str:
    """流式调用（百炼的思考模式只支持流式），拼出完整回答；过程每秒写进 work/live.json。"""
    body = {"model": MAX, "stream": True, "enable_thinking": think, "temperature": 0.4,
            "messages": ([{"role": "system", "content": system}] if system else []) + [{"role": "user", "content": prompt}]}
    for k in range(tries):
        try:
            req = urllib.request.Request(BASE.rstrip("/") + "/chat/completions", data=json.dumps(body).encode("utf-8"),
                                         headers={"Authorization": "Bearer " + KEY, "Content-Type": "application/json"})
            out, th, last = [], [], 0.0
            with urllib.request.urlopen(req, timeout=900) as r:
                for line in r:
                    line = line.decode("utf-8", "ignore").strip()
                    if not line.startswith("data:") or line == "data: [DONE]":
                        continue
                    d = json.loads(line[5:])
                    for ch in d.get("choices", []):
                        dl = ch.get("delta") or {}
                        th.append(dl.get("reasoning_content") or "")
                        out.append(dl.get("content") or "")
                    if time.time() - last > 1:
                        _live_dump(th, out)
                        last = time.time()
            _live_dump(th, out, True)
            return "".join(out)
        except Exception as e:
            log("模型调用失败", type(e).__name__, str(e)[:120])
            time.sleep(10 * (k + 1))
    raise RuntimeError("模型连续调用失败")


def jparse(s: str):
    s = re.sub(r"^```(?:json)?|```$", "", s.strip(), flags=re.M).strip()
    i, j = min([x for x in (s.find("{"), s.find("[")) if x >= 0]), max(s.rfind("}"), s.rfind("]"))
    return json.loads(s[i:j + 1])


def live() -> dict:
    s = (ROOT / "assets" / "js" / "live.js").read_text(encoding="utf-8")
    return json.loads(s[s.index("{"):s.rindex("}") + 1])


def week_days(date: dt.date) -> list[str]:
    mon = date - dt.timedelta(days=date.weekday())
    return [(mon + dt.timedelta(days=k)).isoformat() for k in range(5)]


def default_date() -> dt.date:
    """本周已有周报目录（行情脚本按本周最后一个交易日命名）就用它，否则工作日取当天、周末取周五。"""
    t = dt.date.today()
    mon = t - dt.timedelta(days=t.weekday())
    have = sorted(d.name for d in (ROOT / "data" / "weekly").glob("20*") if mon.isoformat() <= d.name <= (mon + dt.timedelta(days=6)).isoformat())
    return dt.date.fromisoformat(have[-1]) if have else t - dt.timedelta(days=max(0, t.weekday() - 4))


# ───────────── 主题候选 ─────────────
PROPOSE = """你是华西证券计算机行业分析师，正在准备本周（{w0} 至 {w1}）的行业周报。周报第 2 部分是一个约 8 页的专题（2.1、2.2 两节各约 4 页，2.3 投资建议），题目每周不同，要紧扣本周产业动态，能落到 A 股计算机/物理 AI 相关标的。

下面是本周素材：日报、新闻标题、重要公告、券商研报标题。请提出 3 个候选专题，彼此方向要有区别（例如一个产业事件驱动、一个技术趋势、一个政策或海外映射）。

只输出 JSON：
{{"themes":[{{"title":"周报标题，格式同“链上资产，RWA应用深”，8~16 字，两个短语用逗号隔开",
"why":"为什么本周写这个（2~3 句，引用本周具体事件）",
"s21":"2.1 节标题与要点（一句话）","s22":"2.2 节标题与要点（一句话）",
"keywords":["4~6 个中文检索词，用来搜公开资料，具体到事件/技术/公司"],
"stocks":["可能的受益标的（只能从给出的股票池名称里选，4~10 个）"]}}]}}

股票池名称：{pool}

本周素材：
{material}"""


def material(date: dt.date) -> tuple[str, dict]:
    days = week_days(date)
    L = live()
    parts = []
    for d in days:
        f = ROOT / "data" / "daily" / f"{d}.md"
        if f.exists():
            parts.append(f"## 日报 {d}\n" + f.read_text(encoding="utf-8")[:6000])
    news = [n for n in L.get("news", []) if n["t"][:10] >= days[0]]
    parts.append("## 本周新闻标题\n" + "\n".join(f"- {n['t'][:10]} [{n.get('region', '')}] {n.get('zh') or n['title']}" for n in news[:150]))
    an = [a for a in L.get("annc", []) if a["d"] >= days[0]]
    parts.append("## 本周公告\n" + "\n".join(f"- {a['d']} {a['title']}" for a in an[:60]))
    rep = L.get("research", {})
    reps = rep.get("items", rep) if isinstance(rep, dict) else rep
    if isinstance(reps, list):
        parts.append("## 研报标题\n" + "\n".join(f"- {r.get('title', '')}" for r in reps[:40] if isinstance(r, dict)))
    return "\n\n".join(parts), L


P_STEPS = ["读取本周素材", "模型提出候选"]
W_STEPS = ["拟定检索词", "检索公开资料", "提取原文段落", "撰写专题上篇", "撰写专题下篇", "提炼观点与建议", "截取原文证据", "整理底稿", "生成 Word"]
PART = {1: "专题上篇", 2: "专题下篇"}


def propose(date: dt.date):
    wdir = ROOT / "data" / "weekly" / date.isoformat()
    wdir.mkdir(parents=True, exist_ok=True)
    status(wdir, stage="propose", msg="正在读取本周日报、新闻和公告", steps=P_STEPS, step=0)
    mat, L = material(date)
    pool = "、".join(sorted({p["n"] for p in L["pool"] if p.get("m") == "A股" or re.fullmatch(r"\d{6}", str(p.get("c", "")))}))
    days = week_days(date)
    status(wdir, msg="模型正在提出 3 个专题候选", step=1)
    live_to(wdir, "专题候选")
    out = jparse(llm(PROPOSE.format(w0=days[0], w1=days[-1], pool=pool, material=mat[:60000])))
    names = {p["n"] for p in L["pool"]}
    for t in out["themes"]:
        for k in ("s21", "s22"):
            t[k] = re.sub(r"^\s*2\.[12][\s:：、]*", "", t.get(k, ""))
        t["stocks"] = [s for s in t.get("stocks", []) if s in names]
    (wdir / "themes.json").write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
    status(wdir, stage="themes", msg="主题候选已生成，等待选择", step=len(P_STEPS))
    for k, t in enumerate(out["themes"], 1):
        log(k, t["title"], "|", t["why"][:60])


# ───────────── 资料检索 ─────────────
def em_search(kw: str, n: int = 10) -> list[dict]:
    """东方财富资讯搜索（按时间排序），返回 [{title, url, date, media}]。"""
    p = {"uid": "", "keyword": kw, "type": ["cmsArticleWebOld"], "client": "web", "clientType": "web", "clientVersion": "curr",
         "param": {"cmsArticleWebOld": {"searchScope": "default", "sort": "default", "pageIndex": 1, "pageSize": n, "preTag": "", "postTag": ""}}}
    url = "https://search-api-web.eastmoney.com/search/jsonp?cb=cb&param=" + urllib.parse.quote(json.dumps(p, ensure_ascii=False))
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0", "Referer": "https://so.eastmoney.com/"})
    try:
        s = urllib.request.urlopen(req, timeout=20).read().decode("utf-8", "ignore")
        d = json.loads(s[s.index("(") + 1:s.rindex(")")])
        res = d.get("result", {}).get("cmsArticleWebOld", []) or []
        return [{"title": re.sub(r"<[^>]+>", "", r.get("title", "")), "url": r.get("url", ""), "date": r.get("date", "")[:10],
                 "media": r.get("mediaName", "")} for r in res if r.get("url")]
    except Exception as e:
        log("搜索失败", kw, type(e).__name__)
        return []


JUNK = re.compile(r"ETF|基金|涨超|跌超|盘中|标的指数|午评|收评|早盘|尾盘|龙虎榜|资金流|主力|涨停|跌停|异动|板块拉升|概念股")


def collect(theme: dict, date: dt.date, L: dict, limit: int = 28) -> list[dict]:
    since = (date - dt.timedelta(days=45)).isoformat()
    seen, out = set(), []

    def add(x):
        k = re.sub(r"\W", "", x["title"])[:24]
        if JUNK.search(x["title"]):
            return
        if x["url"] and x["url"] not in seen and k not in seen and x.get("date", "9") >= since:
            seen.update([x["url"], k])
            out.append(x)

    kws = theme.get("keywords") or [theme["title"]]
    words = [w for kw in kws for w in re.split(r"[\s，,、]+", kw) if len(w) >= 2]
    for n in L.get("news", []):   # 本周看板新闻里命中关键词、带链接的先放进来
        text = (n.get("zh") or "") + n["title"]
        if n.get("url") and sum(w in text for w in words) >= 1 and n["t"][:10] >= since:
            add({"title": n.get("zh") or n["title"], "url": n["url"], "date": n["t"][:10], "media": n.get("src", "")})
    log(f"看板本周新闻命中 {len(out)} 篇")
    for kw in kws:
        n0 = len(out)
        for x in em_search(kw, 12):
            add(x)
        log(f"检索「{kw}」新增 {len(out) - n0} 篇")
        time.sleep(1.5)
    return out[:limit]


def extract(srcs: list[dict], wdir: Path) -> list[dict]:
    inp = wdir / "work" / "sources.json"
    inp.parent.mkdir(parents=True, exist_ok=True)
    inp.write_text(json.dumps([{"id": s["id"], "url": s["url"]} for s in srcs], ensure_ascii=False), encoding="utf-8")
    out = wdir / "work" / "pages.json"
    subprocess.run(["node", "pages.js", "extract", str(inp), str(out)], cwd=BROWSER, check=True, timeout=1800)
    pages = {p["id"]: p for p in json.loads(out.read_text(encoding="utf-8"))}
    res = []
    for s in srcs:
        p = pages.get(s["id"], {})
        if p.get("ok"):
            res.append(dict(s, page_title=p.get("title", ""), blocks=p["blocks"], images=p["images"]))
    return res


def digest(srcs: list[dict], words: list[str], cap: int = 2600) -> str:
    """给模型看的资料：每篇只留和主题相关的段落（保留编号），控制总长度。"""
    out = []
    for s in srcs:
        bl = s["blocks"]
        score = [sum(w in b["text"] for w in words) for b in bl]
        keep, n = [], 0
        for b, sc in sorted(zip(bl, score), key=lambda x: (-x[1], x[0]["i"])):
            if n > cap:
                break
            keep.append(b)
            n += len(b["text"])
        keep.sort(key=lambda b: b["i"])
        lines = [f"### {s['id']}｜{s['media']}｜{s['date']}｜{s['title']}"]
        lines += [f"{s['id']}-P{b['i']}: {b['text'][:600]}" for b in keep]
        lines += [f"{s['id']}-I{im['i']}: [图片 {im['w']}x{im['h']}] {im['caption']}" for im in s["images"][:8]]
        out.append("\n".join(lines))
    return "\n\n".join(out)


# ───────────── 写作 ─────────────
WRITE = """你是华西证券计算机行业分析师，正在写本周行业周报的专题「{title}」中的第 {no} 节。
本节主题：{brief}
{other}
写作要求：
1. 篇幅 2500~3200 字，结构：节标题（10~22 字，观点句）→ 一段导语（加粗，2~3 句，概括本节结论）→ 2~3 个小节（小节标题形如“2.{n}.1 xxx”）→ 每个小节下若干“要点句”（加粗的一句话观点）+ 正文段落。
2. 只能使用下面资料里的事实和数据。每个正文段落必须用 cite 列出它用到的资料段落编号（如 "S3-P4"），一段可引用多个；没有资料支撑的事实不要写。可以有分析和判断，但数字、日期、公司动作必须来自资料。
3. 不要写“据××报道”“××月××日消息”，直接陈述事实；口吻同券商研报，客观、简练。
4. 插图：从资料的图片（如 "S5-I2"）里挑 2~4 张和正文紧密相关的（产品图、数据图、架构图、现场图），放在相关段落后面；不要用股价 K 线图、行情截图、广告和人物头像。可以两张并排（items 放两张）。图标题要写清内容，src 写资料媒体名。
5. 文字里不要用 Markdown 符号（** # 等），加粗由 type 决定。
6. 输出 JSON，不要别的文字：
{{"title":"节标题","lead":"导语","subs":[{{"title":"2.{n}.1 小节标题","blocks":[
 {{"type":"point","text":"要点句"}},
 {{"type":"para","text":"正文段落","cite":["S3-P4","S3-P5"]}},
 {{"type":"figure","items":[{{"title":"图标题","img":"S5-I2","src":"媒体名"}}]}}
]}}]}}

资料：
{digest}"""

SUMMARY = """下面是本周行业周报专题「{title}」的 2.1、2.2 两节正文。请写：
1. 本周观点（放在首页和第 1 部分）：{k} 条，每条一个加粗标题（10~20 字观点句）+ 一段 150~250 字的正文，概括 2.1、2.2 的核心结论；最后一条之后是投资建议。
2. 投资建议（2.3）：一段 150~250 字，说明逻辑和关注方向；然后给受益标的分组（2~4 组，每组一个方向名 + 标的名称，用“、”隔开），标的只能从候选名单里选。
只输出 JSON：
{{"summary":[{{"head":"标题","text":"正文"}}],"invest_text":"投资建议段落","invest":[["方向","标的1、标的2"]]}}

候选标的：{stocks}

正文：
{body}"""


def unmd(x):
    """去掉模型偶尔加的 Markdown 加粗、标题符号（Word 里由样式控制加粗）。"""
    if isinstance(x, str):
        return re.sub(r"^\s*#+\s*", "", x.replace("**", "").replace("__", "")).strip()
    if isinstance(x, list):
        return [unmd(v) for v in x]
    if isinstance(x, dict):
        return {k: (v if k in ("type", "img", "cite") else unmd(v)) for k, v in x.items()}
    return x


def flat(sec: dict) -> str:
    lines = [sec["title"], sec.get("lead", "")]
    for sub in sec.get("subs", []):
        lines.append(sub.get("title", ""))
        lines += [b["text"] for b in sub.get("blocks", []) if b["type"] in ("point", "para")]
    return "\n".join(x for x in lines if x)


def check(sec: dict, ids: dict) -> list[str]:
    """去掉不存在的引用编号；返回问题列表。"""
    probs = []
    for sub in sec.get("subs", []):
        keep = []
        for b in sub.get("blocks", []):
            if b["type"] == "para":
                b["cite"] = [c for c in b.get("cite", []) if c in ids]
                if not b["cite"]:
                    probs.append("无引用：" + b["text"][:30])
            if b["type"] == "figure":
                b["items"] = [it for it in b.get("items", []) if it.get("img") in ids]
                if not b["items"]:
                    continue
            keep.append(b)
        sub["blocks"] = keep
    return probs


def chars(sec: dict) -> int:
    return len(re.sub(r"\s", "", flat(sec)))


def write(date: dt.date, pick: int | None, custom: str | None):
    wdir = ROOT / "data" / "weekly" / date.isoformat()
    wdir.mkdir(parents=True, exist_ok=True)
    L = live()
    status(wdir, steps=W_STEPS, step=0, msg="正在准备", theme=custom or "")
    live_to(wdir, "")
    if custom:
        status(wdir, stage="write", msg="正在为自定义主题拟定提纲和检索词", theme=custom)
        live_to(wdir, "自定义主题提纲")
        t = jparse(llm(f"本周计算机行业周报专题题目是「{custom}」。只输出 JSON："
                       '{"title":"周报标题（8~16 字，两个短语逗号隔开）","s21":"2.1 节标题与要点","s22":"2.2 节标题与要点",'
                       '"keywords":["4~6 个中文检索词"],"stocks":[]}', think=False))
        t["stocks"] = []
    else:
        t = json.loads((wdir / "themes.json").read_text(encoding="utf-8"))["themes"][pick - 1]
    if not t.get("stocks"):
        t["stocks"] = [p["n"] for p in L["pool"] if re.fullmatch(r"\d{6}", str(p.get("c", "")))][:60]
    status(wdir, stage="write", msg="正在检索公开资料：" + "、".join(t.get("keywords", [])), theme=t["title"], step=1)
    log("主题", t["title"])

    srcs = collect(t, date, L)
    for k, s in enumerate(srcs, 1):
        s["id"] = f"S{k}"
    log("候选资料", len(srcs), "篇，打开原文提取段落")
    status(wdir, msg=f"正在打开 {len(srcs)} 篇原文，提取段落和图片并编号", step=2)
    srcs = extract(srcs, wdir)
    log("可用资料", len(srcs), "篇")
    if len(srcs) < 4:
        status(wdir, stage="error", msg="可用公开资料太少（<4 篇），换个主题或检索词")
        raise SystemExit("可用资料太少")
    words = [w for kw in t.get("keywords", []) for w in re.split(r"[\s，,、]+", kw) if len(w) >= 2] + re.split(r"[，,]", t["title"])
    dig = digest(srcs, words)
    ids = {f"{s['id']}-P{b['i']}": (s, b) for s in srcs for b in s["blocks"]}
    ids.update({f"{s['id']}-I{im['i']}": (s, im) for s in srcs for im in s["images"]})

    secs = []
    for n, brief in ((1, t["s21"]), (2, t["s22"])):
        status(wdir, msg=f"正在撰写{PART[n]}：{re.split(r'[：:]', brief)[0][:24]}（依据 {len(srcs)} 篇资料）", step=2 + n)
        live_to(wdir, PART[n])
        other = f"上一节（2.1）已写内容的标题和导语：{secs[0]['title']}；{secs[0].get('lead', '')}。本节不要重复。" if secs else ""
        for attempt in range(2):
            sec = unmd(jparse(llm(WRITE.format(title=t["title"], no=f"2.{n}", n=n, brief=brief, other=other, digest=dig))))
            probs = check(sec, ids)
            log(PART[n], sec["title"], chars(sec), "字", f"无引用段落 {len(probs)}")
            if chars(sec) >= 1800:
                break
        # 没有引用的段落删掉（底稿要求每段可追溯）
        for sub in sec["subs"]:
            sub["blocks"] = [b for b in sub["blocks"] if b["type"] != "para" or b["cite"]]
        secs.append(sec)

    status(wdir, msg="正在提炼本周观点和投资建议", step=5)
    live_to(wdir, "本周观点与投资建议")
    body = "\n\n".join(flat(s) for s in secs)
    sm = unmd(jparse(llm(SUMMARY.format(title=t["title"], k=2, stocks="、".join(t["stocks"]), body=body))))
    names = set(t["stocks"])
    invest = []
    for g, ns in sm["invest"]:
        ok = [x for x in re.split(r"[、，,\s]+", ns) if x in names]
        if ok:
            invest.append([g, "、".join(ok)])

    # 截图：按正文引用顺序
    status(wdir, msg="正在回到原网页，截取正文引用的段落和图片", step=6)
    plan, order = shoot_plan(secs, srcs)
    shots_dir = wdir / "work" / "shots"
    pf = wdir / "work" / "plan.json"
    pf.write_text(json.dumps(plan, ensure_ascii=False), encoding="utf-8")
    subprocess.run(["node", "pages.js", "shoot", str(pf), str(shots_dir)], cwd=BROWSER, check=True, timeout=1800)
    shots = {s["id"]: s for s in json.loads((shots_dir / "shots.json").read_text(encoding="utf-8"))}

    # 图片换成截图文件；截不到的图删掉
    img_file = {f"{sid}-I{im['idx']}": im["file"] for sid, s in shots.items() for im in s["images"]}
    for sec in secs:
        for sub in sec["subs"]:
            for b in sub["blocks"]:
                if b["type"] == "figure":
                    b["items"] = [dict(it, path=img_file[it["img"]], src=(it.get("src") or ids[it["img"]][0]["media"]) + "，华西证券研究所")
                                  for it in b["items"] if it["img"] in img_file]
            sub["blocks"] = [b for b in sub["blocks"] if b["type"] != "figure" or b["items"]]

    theme = {"title": t["title"], "summary": sm["summary"], "invest": invest, "invest_text": sm.get("invest_text", ""),
             "sections": secs + [{"title": "投资建议", "subs": [{"blocks": [{"type": "para", "text": sm.get("invest_text", "")}]}]}],
             "sources": [{k: s[k] for k in ("id", "title", "url", "media", "date")} for s in srcs]}
    (wdir / "theme.json").write_text(json.dumps(theme, ensure_ascii=False, indent=1), encoding="utf-8")
    status(wdir, msg="正在整理文字图片底稿（链接 + 原文截图）", step=7)
    xl = paper(date, secs, order, srcs, shots, wdir)
    log("底稿", xl)
    status(wdir, msg="正在按团队模板生成 Word", step=8)
    import weekly_docx
    out, nd = weekly_docx.build(date.isoformat())
    log("Word", out)
    status(wdir, stage="done", msg="周报已生成", theme=t["title"], step=len(W_STEPS))


def shoot_plan(secs: list[dict], srcs: list[dict]):
    """按正文顺序整理每节用到的资料段落/图片；连续段落合成一张截图。"""
    use: dict[str, dict] = {}
    order = {"2.1": [], "2.2": []}   # 每节：[(sid, kind, idx列表, 对应正文)]
    for no, sec in zip(("2.1", "2.2"), secs):
        for sub in sec["subs"]:
            for b in sub["blocks"]:
                if b["type"] == "para":
                    per: dict[str, list[int]] = {}
                    for c in b["cite"]:
                        sid, p = c.split("-P")
                        per.setdefault(sid, []).append(int(p))
                    for sid, ps in per.items():
                        ps = sorted(set(ps))
                        grp = [[ps[0]]]
                        for x in ps[1:]:
                            (grp[-1].append(x) if x - grp[-1][-1] <= 2 else grp.append([x]))
                        for g in grp:
                            g = list(range(g[0], g[-1] + 1))
                            u = use.setdefault(sid, {"blocks": [], "images": []})
                            if g not in u["blocks"]:
                                u["blocks"].append(g)
                            order[no].append((sid, "P", g, b["text"]))
                elif b["type"] == "figure":
                    for it in b["items"]:
                        sid, i = it["img"].split("-I")
                        u = use.setdefault(sid, {"blocks": [], "images": []})
                        if int(i) not in u["images"]:
                            u["images"].append(int(i))
                        order[no].append((sid, "I", [int(i)], it["title"]))
    url = {s["id"]: s["url"] for s in srcs}
    plan = [{"id": sid, "url": url[sid], **u} for sid, u in use.items()]
    return plan, order


def paper(date: dt.date, secs, order, srcs, shots, wdir: Path) -> Path:
    """文字图片底稿：2.1 / 2.2 两个 sheet 按引用顺序“链接 + 截图”；3 = 本周日报截图。"""
    from openpyxl import Workbook
    from openpyxl.drawing.image import Image as XImg
    from openpyxl.styles import Alignment, Font
    from PIL import Image as PImg

    src = {s["id"]: s for s in srcs}
    files = {}
    for sid, s in shots.items():
        for b in s["blocks"]:
            files[(sid, "P", tuple(b["idx"]))] = b["file"]
        for im in s["images"]:
            files[(sid, "I", (im["idx"],))] = im["file"]
    wb = Workbook()
    wb.remove(wb.active)
    ROW_PX = 20

    def put_img(ws, path, row, max_w=900):
        im = PImg.open(path)
        w, h = im.size
        k = min(1.0, max_w / w)
        x = XImg(path)
        x.width, x.height = int(w * k), int(h * k)
        ws.add_image(x, f"B{row}")
        return row + int(x.height / ROW_PX) + 2

    for no, sec in zip(("2.1", "2.2"), secs):
        ws = wb.create_sheet(no)
        ws.column_dimensions["A"].width = 8
        ws.column_dimensions["B"].width = 120
        ws["A1"], ws["B1"] = no, sec["title"]
        ws["B1"].font = Font(bold=True, size=13)
        r, last = 3, None
        for k, (sid, kind, idx, used) in enumerate(order[no], 1):
            s = src[sid]
            if sid != last:   # 换资料时写一行链接
                ws.cell(r, 1, sid)
                c = ws.cell(r, 2, f"{s['media']} {s['date']}｜{s['title']}")
                c.hyperlink = s["url"]
                c.font = Font(color="0563C1", underline="single", bold=True)
                ws.cell(r + 1, 2, s["url"]).font = Font(color="808080", size=9)
                r += 2
                last = sid
            note = ("引用段落 P" + "-".join(map(str, idx)) if kind == "P" else f"引用图片 I{idx[0]}") + "　对应正文：" + used[:80]
            ws.cell(r, 2, note).alignment = Alignment(wrap_text=True)
            ws.cell(r, 2).font = Font(size=9, color="404040")
            r += 1
            f = files.get((sid, kind, tuple(idx)))
            if f and Path(f).exists():
                r = put_img(ws, f, r)
            else:
                ws.cell(r, 2, "（截图失败，请按链接核对原文）").font = Font(color="C00000")
                r += 2
    ws = wb.create_sheet("3")
    ws.column_dimensions["B"].width = 120
    r = 1
    for d in week_days(date):
        f = ROOT / "data" / "daily" / f"{d}.png"
        ws.cell(r, 1, d).font = Font(bold=True)
        ws.cell(r, 2, f"物理AI日报 {d}（看板“深度分析-日报”生成，链接均已核验）")
        r += 1
        if f.exists():
            r = put_img(ws, str(f), r, 700)
        else:
            ws.cell(r, 2, "（当日没有日报存档）")
            r += 2
    out = wdir / f"{date.strftime('%Y%m%d')}周报底稿.xlsx"
    wb.save(out)
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("mode", choices=["propose", "write"])
    ap.add_argument("--date")
    ap.add_argument("--pick", type=int)
    ap.add_argument("--custom")
    a = ap.parse_args()
    date = dt.date.fromisoformat(a.date) if a.date else default_date()
    wdir = ROOT / "data" / "weekly" / date.isoformat()
    wdir.mkdir(parents=True, exist_ok=True)
    status(wdir, pid=os.getpid(), stage=a.mode, t0=time.strftime("%Y-%m-%d %H:%M:%S"), steps=[], step=0)
    try:
        if a.mode == "propose":
            propose(date)
        else:
            if not a.pick and not a.custom:
                sys.exit("write 需要 --pick N 或 --custom 主题")
            write(date, a.pick, a.custom)
    except BaseException as e:
        if not isinstance(e, SystemExit):
            status(wdir, stage="error", msg=f"出错：{type(e).__name__} {str(e)[:120]}")
        raise


if __name__ == "__main__":
    sys.path.insert(0, str(HERE))
    main()
