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
import threading
import time
from concurrent.futures import ThreadPoolExecutor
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


LIVE: dict = {"file": None, "streams": {}}   # 写作过程实时落盘（可多路并行），内网页面轮询显示
LIVE_LOCK = threading.Lock()
LIVE_ORDER: list = []   # 并行撰写时两节在页面上的先后（按专题里的顺序，而不是谁先开始）


def live_to(wdir: Path | None, tag: str = ""):
    """切换到新阶段：清空实时内容。tag 仅作兼容，实际按每次 llm(tag=...) 分路记录。"""
    with LIVE_LOCK:
        LIVE["file"] = (wdir / "work" / "live.json") if wdir else None
        LIVE["streams"] = {}
        _live_write()


def _live_write():
    if LIVE["file"]:
        LIVE["file"].parent.mkdir(parents=True, exist_ok=True)
        order = ["专题候选", "自定义专题", "专题提纲"] + LIVE_ORDER + ["本周观点与投资建议"]
        ss = sorted((dict(tag=k, **v) for k, v in LIVE["streams"].items()), key=lambda x: order.index(x["tag"]) if x["tag"] in order else 99)
        first = ss[0] if ss else {"tag": "", "think": "", "text": "", "done": False}
        d = {"streams": ss, "tag": first["tag"], "think": first["think"], "text": first["text"], "done": all(x["done"] for x in ss) if ss else False, "t": time.time()}
        tmp = LIVE["file"].with_suffix(f".{threading.get_ident()}.tmp")
        tmp.write_text(json.dumps(d, ensure_ascii=False), encoding="utf-8")
        tmp.replace(LIVE["file"])


def _live_dump(tag: str, think: list, out: list, done=False):
    with LIVE_LOCK:
        LIVE["streams"][tag] = {"think": "".join(think)[-4000:], "text": "".join(out)[-60000:], "done": done}
        _live_write()


def llm(prompt: str, system: str = "", think: bool = True, tries: int = 3, budget: int | None = None, tag: str = "") -> str:
    """流式调用（百炼的思考模式只支持流式），拼出完整回答；过程每秒写进 work/live.json。
    budget：思考长度上限（token），限制模型在开始写之前想太久；tag：实时显示里这一路的名字。"""
    body = {"model": MAX, "stream": True, "enable_thinking": think, "temperature": 0.4,
            "messages": ([{"role": "system", "content": system}] if system else []) + [{"role": "user", "content": prompt}]}
    if think and budget:
        body["thinking_budget"] = budget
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
                        _live_dump(tag, th, out)
                        last = time.time()
            _live_dump(tag, th, out, True)
            return "".join(out)
        except Exception as e:
            log("模型调用失败", type(e).__name__, str(e)[:120])
            time.sleep(10 * (k + 1))
    raise RuntimeError("模型连续调用失败")


QUOTE_FIX = re.compile(r'(?<=[\u4e00-\u9fff，。；：、（）])"([^"\n{}\[\],:]{1,40})"(?=[\u4e00-\u9fff，。；：、（）])')


def jparse(s: str):
    s = re.sub(r"^```(?:json)?|```$", "", s.strip(), flags=re.M).strip()
    s = QUOTE_FIX.sub(r"「\1」", s)   # 中文句子里夹的英文引号会把 JSON 弄坏，换成中文引号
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

只输出 JSON（文字中需要引号时一律用中文引号「」，不要用英文双引号）：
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
W_STEPS = ["拟定检索词", "检索公开资料", "提取原文段落", "拟定专题提纲", "撰写专题正文", "提炼观点与建议", "截取原文证据", "整理底稿", "生成 Word"]


def propose(date: dt.date):
    wdir = ROOT / "data" / "weekly" / date.isoformat()
    wdir.mkdir(parents=True, exist_ok=True)
    status(wdir, stage="propose", msg="正在读取本周日报、新闻和公告", steps=P_STEPS, step=0)
    mat, L = material(date)
    pool = "、".join(sorted({p["n"] for p in L["pool"] if p.get("m") == "A股" or re.fullmatch(r"\d{6}", str(p.get("c", "")))}))
    days = week_days(date)
    status(wdir, msg="模型正在提出 3 个专题候选", step=1)
    live_to(wdir)
    out = ask_json(PROPOSE.format(w0=days[0], w1=days[-1], pool=pool, material=mat[:60000]), budget=3000, tag="专题候选")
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
OUTLINE = """你是华西证券计算机行业分析师，本周行业周报专题是「{title}」，正文分 2.1、2.2 两节。
第一节（2.1）方向：{s21}
第二节（2.2）方向：{s22}
请先通读下面的资料，为两节定好提纲，保证两节分工清楚、内容不重复，每个小节都有资料支撑。
只输出 JSON（文字中需要引号时一律用中文引号「」，不要用英文双引号）：
{{"s1":{{"title":"2.1 节标题（10~22 字，观点句）","lead":"导语要点（一句话）","subs":[{{"title":"2.1.1 小节标题","points":["要点句1","要点句2"],"sources":["S3","S7"]}}]}},
 "s2":{{"title":"2.2 节标题","lead":"导语要点","subs":[{{"title":"2.2.1 小节标题","points":["…"],"sources":["…"]}}]}}}}
每节 2~3 个小节；sources 写这一小节要用的资料编号（S 开头）。

资料：
{digest}"""

WRITE = """你是华西证券计算机行业分析师，正在写本周行业周报的专题「{title}」中的第 {no} 节。
本节提纲（标题、小节可以微调措辞，但不要偏离）：
{plan}
另一节的提纲（只用来避免重复，不要写它的内容）：
{other}
写作要求：
1. 篇幅 2800~3300 字（约 4 页），这是硬性要求：3 个小节，每个小节 1~2 句要点 + 4~5 个正文段落，每段 180~260 字，把资料里的数据、时间、公司动作和背景写充分。结构：节标题（10~22 字，观点句）→ 一段导语（加粗，2~3 句，概括本节结论）→ 2~3 个小节（小节标题形如“2.{n}.1 xxx”）→ 每个小节下若干“要点句”（加粗的一句话观点）+ 正文段落。
2. 只能使用下面资料里的事实和数据。每个正文段落必须用 cite 列出它用到的资料段落编号（如 "S3-P4"），一段可引用多个；没有资料支撑的事实不要写。可以有分析和判断，但数字、日期、公司动作必须来自资料。
3. 不要写“据××报道”“××月××日消息”，直接陈述事实；口吻同券商研报，客观、简练。
4. 插图：从资料的图片（如 "S5-I2"）里挑 2~4 张和正文紧密相关的（产品图、数据图、架构图、现场图），放在相关段落后面；不要用股价 K 线图、行情截图、广告和人物头像。可以两张并排（items 放两张）。图标题要写清内容，src 写资料媒体名。
5. 文字里不要用 ** 等加粗符号。
6. 按下面的逐行格式输出，每行一个元素，不要输出别的说明，不要用 JSON：
标题：节标题
导语：导语文字
## 2.{n}.1 小节标题
要点：要点句
段落[S3-P4 S3-P5]：正文段落（方括号里是本段引用的资料段落编号，用空格隔开）
图[S5-I2｜媒体名]：图标题
图[S5-I2｜媒体名]：图标题 ‖ [S6-I1｜媒体名]：图标题（两张并排时用 ‖ 隔开）
## 2.{n}.2 小节标题
……

资料：
{digest}"""

SUMMARY = """下面是本周行业周报专题「{title}」的 2.1、2.2 两节正文。请写：
1. 本周观点（放在首页和第 1 部分）：{k} 条，每条一个加粗标题（10~20 字观点句）+ 一段 150~250 字的正文，概括 2.1、2.2 的核心结论；最后一条之后是投资建议。
2. 投资建议（2.3）：一段 150~250 字，说明逻辑和关注方向；然后给受益标的分组（2~4 组，每组一个方向名 + 标的名称，用“、”隔开），标的只能从候选名单里选。
只输出 JSON（文字中需要引号时一律用中文引号「」，不要用英文双引号）：
{{"summary":[{{"head":"标题","text":"正文"}}],"invest_text":"投资建议段落","invest":[["方向","标的1、标的2"]]}}

候选标的：{stocks}

正文：
{body}"""


def parse_sec(txt: str) -> dict:
    """解析逐行格式的正文（比 JSON 稳：个别引号、括号写错不会整篇失败）。"""
    sec = {"title": "", "lead": "", "subs": []}
    cur = None

    def sub():
        nonlocal cur
        if cur is None:
            cur = {"title": "", "blocks": []}
            sec["subs"].append(cur)
        return cur
    for line in txt.splitlines():
        l = line.strip().strip("`").strip()
        if not l or l.startswith("……"):
            continue
        if re.match(r"^标题\s*[：:]", l):
            sec["title"] = re.sub(r"^标题\s*[：:]\s*", "", l)
        elif re.match(r"^导语\s*[：:]", l):
            sec["lead"] = re.sub(r"^导语\s*[：:]\s*", "", l)
        elif l.startswith("#"):
            cur = {"title": l.lstrip("#").strip(), "blocks": []}
            sec["subs"].append(cur)
        elif re.match(r"^要点\s*[：:]", l):
            sub()["blocks"].append({"type": "point", "text": re.sub(r"^要点\s*[：:]\s*", "", l)})
        elif l.startswith("图"):
            items = [{"img": a, "src": b.strip(), "title": c.strip(" ：:")}
                     for a, b, c in re.findall(r"[\[［](S\d+-I\d+)\s*[|｜]?\s*([^\]］]*)[\]］]\s*[：:]?\s*([^‖\[［]+)", l)]
            if items:
                sub()["blocks"].append({"type": "figure", "items": items})
        else:
            m = re.match(r"^段落\s*[\[［]([^\]］]*)[\]］]\s*[：:]?\s*(.+)$", l)
            if m:
                cite, text = re.findall(r"S\d+-P\d+", m.group(1)), m.group(2)
            else:   # 没按格式写的段落：从文中抽引用编号
                text = re.sub(r"^段落\s*[：:]\s*", "", l)
                cite = re.findall(r"S\d+-P\d+", text)
                text = re.sub(r"[（(\[［]?\s*(?:S\d+-P\d+[\s,，、]*)+[）)\]］]?", "", text).strip()
            if text:
                sub()["blocks"].append({"type": "para", "text": text, "cite": cite})
    return sec


def ask_json(prompt: str, tries: int = 3, **kw):
    """要求 JSON 的调用：解析失败就重试（短 JSON 偶尔也会多一个引号）。"""
    for k in range(tries):
        txt = llm(prompt, **kw)
        try:
            return jparse(txt)
        except (ValueError, json.JSONDecodeError) as e:
            log("JSON 解析失败，重试", type(e).__name__, str(e)[:80])
    raise RuntimeError("模型连续返回格式不对的结果")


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
        live_to(wdir)
        t = ask_json((f"本周计算机行业周报专题题目是「{custom}」。只输出 JSON（文字里的引号用「」）："
                       '{"title":"周报标题（8~16 字，两个短语逗号隔开）","s21":"2.1 节标题与要点","s22":"2.2 节标题与要点",'
                       '"keywords":["4~6 个中文检索词"],"stocks":[]}'), think=False, tag="自定义专题")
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

    # 先定提纲（两节分工、各用哪些资料），再两节同时撰写——比一节写完再写另一节快一倍
    status(wdir, msg=f"正在通读 {len(srcs)} 篇资料，拟定专题提纲", step=3)
    live_to(wdir)
    ol = unmd(ask_json(OUTLINE.format(title=t["title"], s21=t["s21"], s22=t["s22"], digest=dig), budget=2500, tag="专题提纲"))
    log("提纲", ol["s1"]["title"], "|", ol["s2"]["title"])
    by_id = {x["id"]: x for x in srcs}

    def plan_txt(o):
        return "\n".join([o["title"], "导语：" + o.get("lead", "")] + [f"{u['title']}：{'；'.join(u.get('points', []))}（资料 {'、'.join(u.get('sources', []))}）" for u in o.get("subs", [])])

    def one(n: int):
        o, other = ol[f"s{n}"], ol[f"s{3 - n}"]
        name = NAME[n]
        use = [by_id[i] for u in o.get("subs", []) for i in u.get("sources", []) if i in by_id]
        use = list(dict.fromkeys(x["id"] for x in use))
        sub_srcs = [by_id[i] for i in use]
        if len(sub_srcs) < 6:   # 提纲给的资料太少就补上其余资料，保证写得出来
            sub_srcs += [x for x in srcs if x["id"] not in use][:6 - len(sub_srcs)]
        d = digest(sub_srcs, words, cap=3200)
        for attempt in range(2):
            sec = unmd(parse_sec(llm(WRITE.format(title=t["title"], no=f"2.{n}", n=n, plan=plan_txt(o), other=plan_txt(other), digest=d),
                                     budget=1200, tag=name)))
            sec["title"] = sec["title"] or o["title"]
            probs = check(sec, ids)
            log(name, chars(sec), "字", f"无引用段落 {len(probs)}")
            if chars(sec) >= 2300:
                break
            log(name, "篇幅不足，重写")
        for sub in sec["subs"]:   # 没有引用的段落删掉（底稿要求每段可追溯）
            sub["blocks"] = [b for b in sub["blocks"] if b["type"] != "para" or b["cite"]]
        return sec

    # 页面上用两节的实际标题称呼它们
    NAME = {1: ol["s1"]["title"][:30], 2: ol["s2"]["title"][:30]}
    if NAME[1] == NAME[2]:
        NAME = {1: "2.1 " + NAME[1], 2: "2.2 " + NAME[2]}
    LIVE_ORDER[:] = [NAME[1], NAME[2]]
    status(wdir, msg=f"正在同时撰写「{ol['s1']['title']}」和「{ol['s2']['title']}」两节", step=4)
    live_to(wdir)
    with ThreadPoolExecutor(2) as ex:
        secs = list(ex.map(one, (1, 2)))
    # 同一张图全文只用一次；漏写的图标题用原网页的图片说明（没有就用文章标题）补上
    seen = set()
    for sec in secs:
        for sub in sec["subs"]:
            for b in sub["blocks"]:
                if b["type"] == "figure":
                    keep = []
                    for it in b["items"]:
                        if it["img"] in seen:
                            continue
                        seen.add(it["img"])
                        if not it.get("title"):
                            src, im = ids[it["img"]]
                            cap = (im.get("caption") or "").strip()
                            it["title"] = cap if len(cap) >= 4 and not re.search(r"K图|行情|广告", cap) else src["title"][:30]
                        keep.append(it)
                    b["items"] = keep
            sub["blocks"] = [b for b in sub["blocks"] if b["type"] != "figure" or b["items"]]

    status(wdir, msg="正在提炼本周观点和投资建议", step=5)
    live_to(wdir)
    body = "\n\n".join(flat(s) for s in secs)
    sm = unmd(ask_json(SUMMARY.format(title=t["title"], k=2, stocks="、".join(t["stocks"]), body=body), think=False, tag="本周观点与投资建议"))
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
