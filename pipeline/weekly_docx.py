"""周报 Word：以团队样例周报为底稿，替换封面、第 1–5 部分，第 6 部分（历史报告回顾）往后原样保留。

段落、图表格式全部从样例里复制（深拷贝原段落再换文字），保证字体、缩进、编号和样例一致。
- 封面：日期、标题、本周观点（= 第 1 部分）、重点公司表（数据底稿生成的图）
- 第 1 部分：主题摘要；第 2 部分：2.1 / 2.2 正文 + 2.3 投资建议（来自 theme.json）
- 第 3 部分：本周行情回顾（market.json + 图）
- 第 4、5 部分：本周一至周五日报存档里的公司公告、国内 / 海外新闻
- 目录、图表目录：打开文档时由 Word 更新页码

用法：uv run python pipeline/weekly_docx.py [--date 2026-12-11]
"""
from __future__ import annotations

import argparse
import copy
import datetime as dt
import json
import pathlib
import re

import docx
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Emu
from docx.text.paragraph import Paragraph
from PIL import Image

ROOT = pathlib.Path(__file__).resolve().parents[1]
SAMPLE = ROOT / "pipeline" / "weekly_template.docx"
LIVE = ROOT / "assets" / "js" / "live.js"


def txt(p) -> str:
    return "".join(t.text or "" for t in p.iter(qn("w:t")))


def style_of(p) -> str:
    ppr = p.find(qn("w:pPr"))
    s = ppr.find(qn("w:pStyle")) if ppr is not None else None
    return s.get(qn("w:val")) if s is not None else ""


def set_runs(p, parts: list[tuple[str, bool | None]], keep_first_rpr=True):
    """把段落 p（lxml 元素）的文字换成 parts=[(文字, 是否加粗)]，沿用原段落第一个文字 run 的格式。"""
    runs = [r for r in p.iter(qn("w:r")) if r.find(qn("w:t")) is not None]
    rpr = copy.deepcopy(runs[0].find(qn("w:rPr"))) if runs and runs[0].find(qn("w:rPr")) is not None else None
    for child in list(p):
        if child.tag in (qn("w:r"), qn("w:hyperlink"), qn("w:bookmarkStart"), qn("w:bookmarkEnd"), qn("w:fldSimple"), qn("w:proofErr")):
            p.remove(child)
    for text, bold in parts:
        if not text:
            continue
        r = OxmlElement("w:r")
        if rpr is not None:
            rp = copy.deepcopy(rpr)
            for b in (qn("w:b"), qn("w:bCs")):
                for x in rp.findall(b):
                    rp.remove(x)
            if bold:
                rp.insert(0, OxmlElement("w:b"))
            elif bold is None and rpr.find(qn("w:b")) is not None:
                rp.insert(0, OxmlElement("w:b"))
            r.append(rp)
        t = OxmlElement("w:t")
        t.set(qn("xml:space"), "preserve")
        t.text = text
        r.append(t)
        p.append(r)
    return p


class Doc:
    def __init__(self):
        self.d = docx.Document(str(SAMPLE))
        self.body = self.d.element.body
        ps = self.d.paragraphs
        find = lambda s, start=0: next(i for i in range(start, len(ps)) if ps[i].text.strip().startswith(s))
        i_h1 = next(i for i, p in enumerate(ps) if p.style.name == "一级标题")
        i_h1b = next(i for i in range(i_h1 + 1, len(ps)) if ps[i].style.name == "一级标题")
        i_mkt = find("本周行情回顾")
        i_ann = find("本周重要公告汇总")
        i_news = find("本周重要新闻汇总")
        self.anchor = ps[find("历史报告回顾")]._p
        c = lambda i: copy.deepcopy(ps[i]._p)
        # 段落模板（深拷贝，原文删掉后仍可用）
        self.T = {
            "h1": c(i_h1), "p1_head": c(i_h1 + 1), "p1_body": c(i_h1 + 2), "p1_item": c(i_h1 + 3),
            "p1_invest": c(find("三、投资建议", i_h1)), "p1_list": c(find("受益标的", i_h1) + 1), "p1_benef": c(find("受益标的", i_h1)),
            "h1b": c(i_h1b), "h2": c(i_h1b + 1), "lead": c(i_h1b + 2), "sub": c(i_h1b + 3), "body": c(i_h1b + 4), "point": c(i_h1b + 5),
            "h1_3": c(i_mkt), "h2_3": c(i_mkt + 2), "txt3": c(i_mkt + 3),
            "h1_4": c(i_ann), "cat": c(i_ann + 1), "item": c(i_ann + 2), "itemb": c(i_ann + 3),
            "h1_5": c(i_news), "news_t": c(i_news + 1), "news_b": c(i_news + 2), "news_s": c(i_news + 3), "blank": c(i_news - 1),
        }
        tabs = self.d.tables
        shape = lambda t: (len(t.rows), len(t.columns))
        self.TB = {"one": copy.deepcopy(next(t for t in tabs if shape(t) == (3, 1))._tbl),
                   "two": copy.deepcopy(next(t for t in tabs if shape(t) == (3, 3) and "图" in t.rows[0].cells[0].text)._tbl),
                   "wide": copy.deepcopy(next(t for t in tabs if shape(t) == (3, 2) and "图" in t.rows[0].cells[0].text)._tbl)}
        # 删掉第 1–5 部分原文（含其中的图表）
        start = ps[i_h1]._p
        el, kill = start, []
        while el is not None and el is not self.anchor:
            kill.append(el)
            el = el.getnext()
        for e in kill:
            self.body.remove(e)
        self.fig_no = 0
        self.figs: list[str] = []
        self.heads: list[tuple[int, str]] = []

    # ── 基本插入 ──
    def put(self, el):
        self.anchor.addprevious(el)
        return el

    def para(self, key, parts):
        return self.put(set_runs(copy.deepcopy(self.T[key]), parts))

    def blank(self):
        return self.put(copy.deepcopy(self.T["blank"]))

    def heading(self, key, text, level):
        self.heads.append((level, text))
        return self.para(key, [(text, None)])

    # ── 图表 ──
    def _fill_cell_pic(self, tc, path, width_twips):
        cell_ps = tc.findall(qn("w:p"))
        p = cell_ps[0]
        for extra in cell_ps[1:]:
            tc.remove(extra)
        for child in list(p):
            if child.tag != qn("w:pPr"):
                p.remove(child)
        par = Paragraph(p, None)
        par._parent = self.d._body   # 让 add_picture 能找到文档 part
        w = Emu(int((width_twips - 200) / 1440 * 914400))
        with Image.open(path) as im:
            ratio = im.height / im.width
        run = par.add_run()
        run.add_picture(str(path), width=w, height=Emu(int(w * ratio)))

    def figure(self, items: list[tuple[str, str, str]], wide=False):
        """items=[(标题, 图片路径, 资料来源)]，一张或两张并排。"""
        kind = "two" if len(items) == 2 else ("wide" if wide else "one")
        tbl = copy.deepcopy(self.TB[kind])
        rows = tbl.findall(qn("w:tr"))
        grid = [int(g.get(qn("w:w"))) for g in tbl.find(qn("w:tblGrid")).findall(qn("w:gridCol"))]
        cols = [0, 2] if kind == "two" else [0]
        for k, (title, path, src) in enumerate(items):
            self.fig_no += 1
            cap = f"图 {self.fig_no} {title}"
            self.figs.append(cap)
            ci = cols[k]
            c0 = rows[0].findall(qn("w:tc"))[ci]
            set_runs(c0.find(qn("w:p")), [(cap, None)])
            bm_id = str(9000 + self.fig_no)
            bs, be = OxmlElement("w:bookmarkStart"), OxmlElement("w:bookmarkEnd")
            bs.set(qn("w:id"), bm_id)
            bs.set(qn("w:name"), f"_PaiFig{self.fig_no}")
            be.set(qn("w:id"), bm_id)
            p0 = c0.find(qn("w:p"))
            p0.insert(1 if p0.find(qn("w:pPr")) is not None else 0, bs)
            p0.append(be)
            self._fill_cell_pic(rows[1].findall(qn("w:tc"))[ci], path, grid[ci])
            c2 = rows[2].findall(qn("w:tc"))[ci]
            for extra in c2.findall(qn("w:p"))[1:]:
                c2.remove(extra)
            set_runs(c2.find(qn("w:p")), [(f"资料来源：{src}", None)])
        if kind == "two" and len(items) == 1:
            pass
        return self.put(tbl)

    # ── 封面 ──
    def cover(self, date: dt.date, title: str, summary: list[dict], invest: list[tuple[str, str]], cover_png: str | None):
        allp = list(self.body.iter(qn("w:p")))
        for p in allp:   # 日期文本框（正文和兼容版本各一份）
            for t in p.iter(qn("w:t")):
                if re.search(r"\d{4}年\d{1,2}月\d{1,2}日", t.text or ""):
                    t.text = re.sub(r"\d{4}年\d{1,2}月\d{1,2}日", f"{date.year}年{date.month}月{date.day}日", t.text)
        tb0 = self.d.tables[0]
        set_runs(tb0.rows[0].cells[0].paragraphs[0]._p, [(title, None)])
        i = next(k for k, p in enumerate(allp) if txt(p).startswith("本周观点"))
        j = next(k for k in range(i + 1, len(allp)) if txt(allp[k]).strip() == "风险提示")
        heads = [p for p in allp[i + 1:j] if txt(p).strip().startswith("►")]
        bodies = [p for p in allp[i + 1:j] if txt(p).strip() and not txt(p).strip().startswith("►")]
        T_head, T_body, T_empty = copy.deepcopy(heads[0]), copy.deepcopy(bodies[0]), copy.deepcopy(allp[i + 3])
        T_benef = copy.deepcopy(next(p for p in allp[i + 1:j] if txt(p).startswith("受益标的")))
        T_list = copy.deepcopy(next(p for p in allp[i + 1:j] if "：" in txt(p) and "、" in txt(p) and not txt(p).startswith("►")))
        anchor = allp[j]
        for p in allp[i + 1:j]:
            p.getparent().remove(p)
        ins = lambda el: anchor.addprevious(el)
        cn = "一二三四五六"
        for k, s in enumerate(summary):
            ins(set_runs(copy.deepcopy(T_head), [("►", None), (f"  {cn[k]}、{s['head']}", None)]))
            ins(set_runs(copy.deepcopy(T_body), [(s["text"], False)]))
            ins(copy.deepcopy(T_empty))
        ins(set_runs(copy.deepcopy(T_head), [("►", None), (f"  {cn[len(summary)]}、投资建议", None)]))
        ins(set_runs(copy.deepcopy(T_benef), [("受益标的:", None)]))
        for g, names in invest:
            ins(set_runs(copy.deepcopy(T_list), [(f"{g}：{names}", None)]))
        if cover_png:
            self._replace_cover_image(cover_png)

    def _replace_cover_image(self, path):
        """把封面「盈利预测与估值」下的表格图换成数据底稿生成的重点公司表。"""
        tb0 = self.d.tables[0]._tbl
        blip = next(tb0.iter(qn("a:blip")), None)
        if blip is None:
            return
        rid = blip.get(qn("r:embed"))
        part = self.d.part.related_parts[rid]
        part._blob = pathlib.Path(path).read_bytes()
        ext = next(tb0.iter(qn("wp:extent")))
        cx = int(ext.get("cx"))
        with Image.open(path) as im:
            cy = int(cx * im.height / im.width)
        ext.set("cy", str(cy))
        for a in tb0.iter(qn("a:ext")):
            if a.get("cx") == str(cx):
                a.set("cy", str(cy))

    # ── 目录、图表目录 ──
    def tocs(self):
        """正文目录换成新的 TOC 域（Word 打开时更新）；图表目录按本次图号重写，页码用 PAGEREF 域。"""
        allp = list(self.body.iter(qn("w:p")))
        toc = [p for p in allp if style_of(p) in ("TOC1", "TOC2")]
        figs = [p for p in allp if style_of(p) == "af"]
        if toc:
            T1 = copy.deepcopy(next(p for p in toc if style_of(p) == "TOC1"))
            T2 = copy.deepcopy(next((p for p in toc if style_of(p) == "TOC2"), T1))
            first = toc[0]
            # 找 TOC 域的结束标记所在段落
            depth, end_p = 0, None
            for p in allp[allp.index(first):]:
                for fc in p.iter(qn("w:fldChar")):
                    tpe = fc.get(qn("w:fldCharType"))
                    depth += 1 if tpe == "begin" else -1 if tpe == "end" else 0
                if depth == 0:
                    end_p = p
                    break
            span = allp[allp.index(first):allp.index(end_p) + 1]
            anchor = span[0]
            new, n1, n2 = [], 0, 0
            for k, (lv, text) in enumerate(self.heads):   # 先填好标题和编号，页码等 Word 更新域时补上
                n1, n2 = (n1 + 1, 0) if lv == 1 else (n1, n2 + 1)
                p = set_runs(copy.deepcopy(T1 if lv == 1 else T2), [((f"{n1}. " if lv == 1 else f"{n1}.{n2}. ") + text, None)])
                new.append(p)
            def fld(kind, instr=None):
                r = OxmlElement("w:r")
                if instr:
                    it = OxmlElement("w:instrText")
                    it.set(qn("xml:space"), "preserve")
                    it.text = instr
                    r.append(it)
                else:
                    f = OxmlElement("w:fldChar")
                    f.set(qn("w:fldCharType"), kind)
                    r.append(f)
                return r
            ppr = new[0].find(qn("w:pPr"))
            at = list(new[0]).index(ppr) + 1 if ppr is not None else 0
            for r in reversed([fld("begin"), fld(None, ' TOC \\o "1-2" \\h \\z \\u '), fld("separate")]):
                new[0].insert(at, r)
            new[-1].append(fld("end"))
            for p in new:
                anchor.addprevious(p)
            for p in span:
                p.getparent().remove(p)
        if figs:
            T = copy.deepcopy(figs[0])
            anchor = figs[0]
            for k, cap in enumerate(self.figs):
                p = set_runs(copy.deepcopy(T), [(cap, None)])
                tab = OxmlElement("w:r")
                tab.append(OxmlElement("w:tab"))
                p.append(tab)
                for kind, instr in (("begin", None), (None, f" PAGEREF _PaiFig{k + 1} \\h "), ("separate", None), ("end", None)):
                    r = OxmlElement("w:r")
                    if instr:
                        it = OxmlElement("w:instrText")
                        it.set(qn("xml:space"), "preserve")
                        it.text = instr
                        r.append(it)
                    else:
                        f = OxmlElement("w:fldChar")
                        f.set(qn("w:fldCharType"), kind)
                        r.append(f)
                    p.append(r)
                anchor.addprevious(p)
            for p in figs:
                p.getparent().remove(p)
        # 打开时提示更新域（目录页码、图表目录页码）
        st = self.d.settings.element
        uf = st.find(qn("w:updateFields"))
        if uf is None:
            uf = OxmlElement("w:updateFields")
            st.append(uf)
        uf.set(qn("w:val"), "true")

    def save(self, path):
        self.d.save(str(path))


# ───────────── 日报存档解析（第 4、5 部分） ─────────────
SRC = re.compile(r"（来源：(.+?)）\s*$")
LINK = re.compile(r"\[([^\]]+)\]\((https?://[^)\s]+)\)")


def parse_daily(md: str) -> dict:
    out, sec, cur = {"海外": [], "国内": [], "公告": []}, None, None
    md = re.split(r"\n\s*---\s*\n", md)[0]   # 去掉下载时附加的免责说明
    for line in md.splitlines():
        s = line.strip()
        if s.startswith("## "):
            sec = "海外" if "海外" in s else "国内" if "国内" in s else "公告" if "公告" in s else None
            cur = None
            continue
        if sec is None:
            continue
        m = re.match(r"►\s*\*\*(.+?)\*\*", s)
        if m:
            cur = {"title": m.group(1).strip(), "body": "", "src": []}
            out[sec].append(cur)
            continue
        if cur is not None and s and not s.startswith("（当日"):
            ms = SRC.search(s)
            if ms:
                cur["src"] = LINK.findall(ms.group(1)) or [(ms.group(1), "")]
                s = SRC.sub("", s).strip()
            cur["body"] = (cur["body"] + s).strip()
    return out


ANN_CAT = [("业绩披露", r"报告全文|业绩预告|业绩快报|年度报告|季度报告"), ("股东增减持", r"增持|减持|权益变动"),
           ("并购重组", r"收购|出售|并购|重组|吸收合并|要约|股权转让"), ("定增融资", r"增发|再融资|募集说明书"),
           ("股份回购", r"回购"), ("股权激励", r"股权激励|员工持股"), ("重大合同与合作", r"合同|协议|中标|合作"),
           ("对外投资", r"投资|增资"), ("政府补助", r"补贴|补助"), ("人事变动", r"任职|辞职|聘任")]


def ann_category(kind: str, title: str) -> str:
    for name, pat in ANN_CAT:
        if re.search(pat, kind) or re.search(pat, title):
            return name
    return "其他事件"


def week_dailies(days: list[str]) -> list[tuple[str, dict]]:
    out = []
    for d in days:
        f = ROOT / "data" / "daily" / f"{d}.md"
        if f.exists():
            out.append((d, parse_daily(f.read_text(encoding="utf-8"))))
    return out


def live_annc() -> dict:
    try:
        L = json.loads(LIVE.read_text(encoding="utf-8").split("=", 1)[1].rstrip().rstrip(";"))
        return {x["url"]: x for x in L.get("annc") or []}
    except Exception:
        return {}


# ───────────── 组装 ─────────────
def build(date: str):
    wdir = ROOT / "data" / "weekly" / date
    m = json.loads((wdir / "market.json").read_text(encoding="utf-8"))
    ch = m["charts"]
    theme = json.loads((wdir / "theme.json").read_text(encoding="utf-8")) if (wdir / "theme.json").exists() else None
    D = Doc()

    title = theme["title"] if theme else "（本周主题待选定）"
    summary = theme["summary"] if theme else [{"head": "（待生成）", "text": "本周主题选定后自动生成第 2 部分正文，并据此写出本周观点。"}]
    invest = [tuple(x) for x in theme["invest"]] if theme else [("（待生成）", "根据本周主题列出受益标的")]

    # 第 1 部分：本周观点（与封面相同）
    D.heading("h1", title, 1)
    cn = "一二三四五六"
    for k, s in enumerate(summary):
        D.para("p1_head", [(f"{cn[k]}、{s['head']}", True)])
        D.para("p1_body", [(s["text"], False)])
    D.para("p1_invest", [(f"{cn[len(summary)]}、投资建议：", True)])
    D.para("p1_benef", [("受益标的:", False)])
    for g, names in invest:
        D.para("p1_list", [(f"{g}：{names}", False)])

    # 第 2 部分：主题正文
    D.heading("h1b", title, 1)
    if theme:
        for sec in theme["sections"]:
            D.heading("h2", sec["title"], 2)
            if sec.get("lead"):
                D.para("lead", [(sec["lead"], True)])
            for sub in sec.get("subs", []):
                if sub.get("title"):
                    D.para("sub", [(sub["title"], True)])
                for blk in sub.get("blocks", []):
                    if blk["type"] == "point":
                        D.para("point", [(blk["text"], True)])
                    elif blk["type"] == "para":
                        D.para("body", [(blk["text"], False)])
                    elif blk["type"] == "figure":
                        D.figure([(f["title"], f["path"], f["src"]) for f in blk["items"]])
    else:
        D.para("body", [("（本周主题选定后生成 2.1、2.2 正文及 2.3 投资建议。）", False)])

    # 第 3 部分：本周行情回顾
    t = m["text"]
    y = m["year"]
    D.heading("h1_3", "本周行情回顾", 1)
    D.heading("h2_3", "行业周涨跌及成交情况", 2)
    D.para("txt3", [(t["3.1"][0], None)])
    D.figure([("申万一级行业指数涨跌幅（%）（本周）", ch["sw_wk"], "申万宏源研究，华西证券研究所")], wide=True)
    D.para("txt3", [(t["3.1"][1], None)])
    D.figure([(f"申万一级行业指数涨跌幅（%）（{y}年初至今）", ch["sw_ytd"], "申万宏源研究，华西证券研究所")], wide=True)
    D.para("txt3", [(t["3.1"][2], None)])
    D.figure([("计算机行业周平均日成交额（亿元）", ch["amt"], "申万宏源研究，华西证券研究所")], wide=True)
    D.heading("h2_3", "个股周涨跌、成交及换手情况", 2)
    D.para("txt3", [(t["3.2"][0], None)])
    D.figure([("申万计算机行业周涨幅前五（%）（本周）", ch["top_up"], "东方财富，华西证券研究所"),
              ("申万计算机行业周跌幅前五（%）（本周）", ch["top_dn"], "东方财富，华西证券研究所")])
    D.para("txt3", [(t["3.2"][1], None)])
    D.figure([("申万计算机行业日均成交额前五（亿元）", ch["top_amt"], "东方财富，华西证券研究所"),
              ("申万计算机行业周换手率前五（%）", ch["top_turn"], "东方财富，华西证券研究所")])
    D.heading("h2_3", "核心推荐标的行情跟踪", 2)
    D.para("txt3", [(t["3.3"][0], None)])
    D.figure([("本周核心推荐标的行情", ch["core"], "东方财富、腾讯行情，华西证券研究所")], wide=True)
    D.heading("h2_3", "整体估值情况", 2)
    D.para("txt3", [(t["3.4"][0], None)])
    D.figure([("申万计算机行业估值情况（2010年至今）", ch["pe"], "申万宏源研究，华西证券研究所")], wide=True)

    # 第 4 部分：本周重要公告汇总（日报公司公告，按类型归类）
    dailies = week_dailies(m["week"])
    annc = live_annc()
    D.heading("h1_4", "本周重要公告汇总", 1)
    cats: dict[str, list] = {}
    for d, x in dailies:
        for it in x["公告"]:
            url = next((u for _, u in it["src"] if u), "")
            a = annc.get(url, {})
            co = a.get("n") or it["title"].split("：")[0]
            head = re.sub(r"^[^:：]{1,12}[:：]", "", a.get("title", "")) or it["title"].split("：", 1)[-1]
            cats.setdefault(ann_category(a.get("kind", ""), a.get("title", it["title"])), []).append((co, head, it["body"]))
    order = [c for c, _ in ANN_CAT] + ["其他事件"]
    k = 0
    for c in order:
        if c not in cats:
            continue
        k += 1
        D.para("cat", [(f"{k}、{c}", None)])
        for co, head, body in cats[c]:
            D.para("item", [(f"【{co}】", True), (head, False)])
            D.para("itemb", [(body, None)])
    if not cats:
        D.para("itemb", [("（本周日报存档中没有公司公告）", None)])

    # 第 5 部分：本周重要新闻汇总（日报国内、海外新闻）
    D.heading("h1_5", "本周重要新闻汇总", 1)
    n = 0
    for d, x in dailies:
        for it in x["国内"] + x["海外"]:
            n += 1
            D.para("news_t", [(f"{n}．{it['title']}", None)])
            D.para("news_b", [(it["body"], None)])
            D.para("news_s", [("（来源：" + "、".join(s for s, _ in it["src"]) + "）", None)])
    if not n:
        D.para("news_b", [("（本周没有日报存档）", None)])

    D.cover(dt.date.fromisoformat(date), title, summary, invest, ch.get("cover"))
    D.tocs()
    out = wdir / f"【华西计算机】周观点：{title}.docx"
    D.save(out)
    return out, len(dailies)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--date")
    a = ap.parse_args()
    wk = sorted((ROOT / "data" / "weekly").glob("20*"))
    date = a.date or wk[-1].name
    out, nd = build(date)
    print(f"已生成 {out}（日报存档 {nd} 天）")


if __name__ == "__main__":
    main()
