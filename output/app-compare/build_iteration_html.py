#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""把对比分析报告 Markdown 转成符合 workbuddy-docx html_rules 的完整 HTML。"""
import html
import re
import sys

SRC = "/Users/admin/WorkBuddy/xingce-coach/output/app-compare/知进行测产品优化迭代文档.md"
OUT = "/Users/admin/WorkBuddy/xingce-coach/output/app-compare/stage2/formatted-知进行测产品优化迭代文档.html"


def esc(t):
    # 只转义 & 与 <：'>' 在 XML 文本节点中是合法裸字符（仅 ]]> 需转义）。
    # 若转成 &gt;，引擎会把它原样写入 docx XML，而校验器按原文比对 docx 文本，
    # 导致含 '>' 的单元格被判"转换丢段"（2026-12-02 实测 C-1 误报）。
    return t.replace("&", "&amp;").replace("<", "&lt;")


def inline(t):
    t = esc(t)
    t = re.sub(r"`([^`]+)`", r'<code class="doc-code">\1</code>', t)
    t = re.sub(r"\*\*([^*]+)\*\*", r'<strong>\1</strong>', t)
    t = re.sub(r"(?<!\*)\*([^*\n]+)\*(?!\*)", r'<em>\1</em>', t)
    return t


def slug(h1_no, h2_no):
    return f"section-{h1_no}" + (f"-{h2_no}" if h2_no else "")


def parse_table(lines, i):
    rows = []
    header = None
    while i < len(lines) and lines[i].strip().startswith("|"):
        raw = lines[i].strip()
        cells = [c.strip() for c in raw.strip("|").split("|")]
        if re.fullmatch(r"[\s:\-|]+", raw):
            i += 1
            continue
        if header is None:
            header = cells
        else:
            rows.append(cells)
        i += 1
    return header, rows, i


def convert(md):
    lines = md.split("\n")
    body = []
    i = 0
    h1_no = 0
    h2_no = 0
    toc = []
    cur_h1 = None
    cur_h2 = None
    first_para_after_h = {}

    while i < len(lines):
        ln = lines[i]
        s = ln.strip()

        if not s:
            i += 1
            continue

        if s.startswith("```"):
            lang = s[3:].strip()
            i += 1
            buf = []
            while i < len(lines) and not lines[i].strip().startswith("```"):
                buf.append(lines[i])
                i += 1
            i += 1
            body.append(
                '<pre class="doc-pre"><code class="doc-code-block">'
                + esc("\n".join(buf))
                + "</code></pre>"
            )
            continue

        if s.startswith("|"):
            header, rows, i = parse_table(lines, i)
            if not header:
                continue
            out = ['<table class="doc-table">', "<thead><tr>"]
            for c in header:
                out.append(f"<th>{inline(c)}</th>")
            out.append("</tr></thead><tbody>")
            for r in rows:
                out.append("<tr>")
                for c in r:
                    out.append(f"<td>{inline(c)}</td>")
                out.append("</tr>")
            out.append("</tbody></table>")
            body.append("".join(out))
            continue

        m = re.match(r"^(#{1,4})\s+(.*)$", s)
        if m:
            level = len(m.group(1))
            text = m.group(2).strip()
            if level == 1:
                i += 1
                continue  # 文档标题交给封面
            if level == 2:
                h1_no += 1
                h2_no = 0
                cur_h1 = (h1_no, text)
                sid = slug(h1_no, None)
                body.append(f'<h1 class="doc-h1" id="{sid}">{inline(text)}</h1>')
                toc.append({"lvl": 1, "text": text, "id": sid, "html": inline(text)})
            elif level == 3:
                h2_no += 1
                cur_h2 = (h2_no, text)
                sid = slug(h1_no, h2_no)
                body.append(f'<h2 class="doc-h2" id="{sid}">{inline(text)}</h2>')
                toc.append({"lvl": 2, "text": text, "id": sid, "html": inline(text)})
            else:
                body.append(f'<h3 class="doc-h3">{inline(text)}</h3>')
            i += 1
            continue

        if re.match(r"^[-*]\s+", s):
            items = []
            while i < len(lines) and re.match(r"^[-*]\s+", lines[i].strip()):
                items.append(re.sub(r"^[-*]\s+", "", lines[i].strip()))
                i += 1
            body.append('<ul class="doc-list">' + "".join(f"<li>{inline(x)}</li>" for x in items) + "</ul>")
            continue

        if re.match(r"^\d+\.\s+", s):
            items = []
            while i < len(lines) and re.match(r"^\d+\.\s+", lines[i].strip()):
                items.append(re.sub(r"^\d+\.\s+", "", lines[i].strip()))
                i += 1
            body.append('<ol class="doc-list">' + "".join(f"<li>{inline(x)}</li>" for x in items) + "</ol>")
            continue

        if s.startswith(">"):
            # 引用块内以空引用行（">"）分段，每段独立成 <p>，不合并
            paras, cur = [], []
            while i < len(lines) and lines[i].strip().startswith(">"):
                ln = re.sub(r"^>\s?", "", lines[i].strip())
                if not ln:
                    if cur:
                        paras.append(" ".join(cur)); cur = []
                else:
                    cur.append(ln)
                i += 1
            if cur:
                paras.append(" ".join(cur))
            for txt in paras:
                body.append(f'<p class="doc-lead">{inline(txt)}</p>')
            continue

        if set(s) <= {"-"} and len(s) >= 3:
            i += 1
            continue

        buf = [s]
        i += 1
        while i < len(lines):
            nxt = lines[i].strip()
            if (not nxt or nxt.startswith("|") or nxt.startswith("#")
                    or nxt.startswith("```") or nxt.startswith(">")
                    or re.match(r"^[-*]\s+", nxt) or re.match(r"^\d+\.\s+", nxt)
                    or set(nxt) <= {"-"}):
                break
            buf.append(nxt)
            i += 1
        txt = " ".join(buf)
        body.append(f'<p class="doc-p">{inline(txt)}</p>')

    return body, toc


def build_toc(toc):
    """两级目录：一级 <li> 内嵌二级 <ol>（html_rules §6 要求 <ol> 只含 <li>）。"""
    out = ['<nav class="doc-toc" aria-label="文档目录">', '<p class="toc-title">目录</p>', '<ol class="toc-list">']
    group = []  # 当前一级条目下的二级条目
    for e in toc:
        if e["lvl"] == 2:
            group.append(e)
            continue
        if group:
            out.append("<ol>")
            for g in group:
                out.append(f'<li><a href="#{g["id"]}">{g["html"]}</a></li>')
            out.append("</ol>")
            group = []
        out.append(f'<li><a href="#{e["id"]}">{e["html"]}</a>')
    if group:
        out.append("<ol>")
        for g in group:
            out.append(f'<li><a href="#{g["id"]}">{g["html"]}</a></li>')
        out.append("</ol>")
    out.append("</li>")
    out.append("</ol>")
    out.append("</nav>")
    return "".join(out)


CSS = """
:root {
  --fs-h1: 20px;
  --fs-h2: 17px;
  --fs-h3: 15px;
  --fs-body: 16px;
  --fs-small: 14px;
  --fs-tiny: 13px;
  --fs-cover-title: 32pt;
  --ff-heading: "SimHei", "Microsoft YaHei", sans-serif;
  --ff-body: "SimSun", "Songti SC", serif;
  --ff-mono: "Menlo", "Consolas", monospace;
  --lh-body: 1.75;
  --lh-heading: 1.45;
  --fw-bold: 700;
  --fw-normal: 400;
  --color-primary: #1565C0;
  --color-text: #212121;
  --color-muted: #616161;
  --color-border: #D6DBE1;
  --color-bg: #F4F6F9;
  --color-highlight: #00897B;
  --color-callout-bg: #EEF4FB;
  --color-code-bg: #F5F6F8;
  --spacing-paragraph: 0.7em;
  --spacing-section: 2.1em;
  --spacing-block: 1.1em;
  --margin-page: 2.2cm;
  --page-content-width: 15.6cm;
}
@page { @bottom-center { content: counter(page); } }
@page cover { @bottom-center { content: none; } @top-center { content: none; } }
section[role="cover"] { page: cover; }
body {
  max-width: var(--page-content-width);
  margin-left: auto;
  margin-right: auto;
  font-family: var(--ff-body);
  font-size: var(--fs-body);
  line-height: var(--lh-body);
  color: var(--color-text);
  text-align: justify;
}
p.doc-p {
  font-family: var(--ff-body);
  font-size: var(--fs-body);
  line-height: var(--lh-body);
  text-indent: 2em;
  text-align: justify;
  margin: 0 0 var(--spacing-paragraph) 0;
}
p.doc-lead {
  font-family: var(--ff-body);
  font-size: var(--fs-body);
  line-height: var(--lh-body);
  text-indent: 2em;
  text-align: justify;
  margin: 0 0 var(--spacing-paragraph) 0;
  color: var(--color-muted);
}
h1.doc-h1 {
  font-family: var(--ff-heading);
  font-size: var(--fs-h1);
  font-weight: var(--fw-bold);
  line-height: var(--lh-heading);
  color: var(--color-primary);
  text-align: left;
  margin: var(--spacing-section) 0 var(--spacing-block) 0;
}
h2.doc-h2 {
  font-family: var(--ff-heading);
  font-size: var(--fs-h2);
  font-weight: var(--fw-bold);
  line-height: var(--lh-heading);
  color: var(--color-text);
  text-align: left;
  margin: 1.6em 0 0.7em 0;
}
h3.doc-h3 {
  font-family: var(--ff-heading);
  font-size: var(--fs-h3);
  font-weight: var(--fw-bold);
  line-height: var(--lh-heading);
  color: var(--color-text);
  text-align: left;
  margin: 1.2em 0 0.5em 0;
}
ul.doc-list, ol.doc-list {
  font-family: var(--ff-body);
  font-size: var(--fs-body);
  line-height: var(--lh-body);
  text-align: justify;
  margin: 0 0 var(--spacing-paragraph) 0;
  padding-left: 2em;
}
ul.doc-list li, ol.doc-list li { margin: 0.35em 0; }
table.doc-table {
  width: 100%;
  border-collapse: collapse;
  font-family: var(--ff-body);
  font-size: var(--fs-small);
  line-height: 1.55;
  text-align: left;
  margin: 0 0 var(--spacing-block) 0;
}
table.doc-table th {
  background: var(--color-bg);
  border: 1px solid var(--color-border);
  padding: 6px 8px;
  font-family: var(--ff-heading);
  font-weight: var(--fw-bold);
  text-align: left;
  vertical-align: top;
}
table.doc-table td {
  border: 1px solid var(--color-border);
  padding: 6px 8px;
  vertical-align: top;
  text-align: left;
}
code.doc-code {
  font-family: var(--ff-mono);
  font-size: var(--fs-tiny);
  background: var(--color-code-bg);
  color: var(--color-highlight);
}
pre.doc-pre {
  background: var(--color-code-bg);
  border: 1px solid var(--color-border);
  border-left: 3px solid var(--color-primary);
  padding: 10px 12px;
  margin: 0 0 var(--spacing-block) 0;
  text-align: left;
}
code.doc-code-block {
  font-family: var(--ff-mono);
  font-size: var(--fs-tiny);
  line-height: 1.55;
  white-space: pre-wrap;
  text-align: left;
}
p.cover-kicker {
  font-family: var(--ff-heading);
  font-size: var(--fs-small);
  color: var(--color-primary);
  letter-spacing: 2px;
  text-align: center;
  margin: 0 0 0.6em 0;
}
p.cover-title {
  font-family: var(--ff-heading);
  font-size: var(--fs-cover-title);
  font-weight: var(--fw-bold);
  line-height: 1.3;
  color: var(--color-text);
  text-align: center;
  margin: 0 0 0.5em 0;
}
p.cover-subtitle {
  font-family: var(--ff-body);
  font-size: var(--fs-body);
  color: var(--color-muted);
  text-align: center;
  margin: 0 0 1.8em 0;
}
p.cover-meta {
  font-family: var(--ff-body);
  font-size: var(--fs-small);
  color: var(--color-muted);
  text-align: center;
  margin: 0 0 0.3em 0;
}
table.exec-table {
  width: 100%;
  border-collapse: collapse;
  font-family: var(--ff-body);
  font-size: var(--fs-small);
  line-height: 1.6;
  text-align: left;
  margin: 0 0 var(--spacing-block) 0;
}
table.exec-table th {
  background: var(--color-bg);
  border: 1px solid var(--color-border);
  padding: 7px 9px;
  font-family: var(--ff-heading);
  font-weight: var(--fw-bold);
  text-align: left;
  vertical-align: top;
}
table.exec-table td {
  border: 1px solid var(--color-border);
  padding: 7px 9px;
  vertical-align: top;
  text-align: left;
}
div.executive-summary {
  margin: 0 0 var(--spacing-block) 0;
}
p.exec-title {
  font-family: var(--ff-heading);
  font-size: var(--fs-h2);
  font-weight: var(--fw-bold);
  color: var(--color-primary);
  text-align: left;
  margin: 0 0 0.6em 0;
}
p.exec-note {
  font-family: var(--ff-body);
  font-size: var(--fs-small);
  color: var(--color-muted);
  text-align: justify;
  margin: 0.6em 0 0 0;
}
nav.doc-toc { font-family: var(--ff-body); font-size: var(--fs-body); }
p.toc-title {
  font-family: var(--ff-heading);
  font-size: var(--fs-h1);
  font-weight: var(--fw-bold);
  color: var(--color-text);
  text-align: center;
  margin: 0 0 1em 0;
}
.toc-list, .toc-list ol, .toc-list ul { list-style: none; }
.toc-list { margin: 0; padding: 0; }
.toc-list ol { margin: 0 0 0.4em 0; padding-left: 1.4em; }
.toc-list li { margin: 0.32em 0; text-align: left; }
.toc-list a { color: var(--color-text); text-decoration: none; }
"""

EXEC_ROWS = [
    ("文档版本", "v2.0（本轮迭代版）　编制日期 2026-12-02"),
    ("评估对象", "知进 · 行测督学 v4.9.4　+　旧版「行测错题复盘 · 资料分析特训」V4.1.3"),
    ("基线来源", "上一轮《产品评估与优化优先级清单》17 项（P0-1…P3-4）　+　本轮「两款应用源码级对比复盘」结论"),
    ("本轮变更规模", "共 25 个迭代项：沿用 6 · 调整 9 · 新增 8 · 纠正 2"),
    ("最需警惕的 3 项", "① 迁移表名与真实数据路径错位（部署即错）　② D1/R2 快照无清理（成本单调增长）　③ 旧版 Excel 考点/错因的 JS 注入面（导入即执行）"),
    ("已纠正的上一轮误判", "① 历史版本管理界面：上一轮判为「未提供」，实际 web/app.js:700-735 已有完整 UI，工作量降级　② 演示副本：上一轮判为「两套」，实为三套"),
    ("文档性质", "可交付执行版。所有结论均来自源码行级核查与线上实测，证据带「文件:行号」"),
    ("边界声明", "本地实现与自动化验收不能代替真实考试提分效果"),
]
def build_exec():
    out = ['<div class="executive-summary">', '<p class="exec-title">执行摘要</p>', '<table class="exec-table">', "<tbody>"]
    for k, v in EXEC_ROWS:
        out.append(f"<tr><td>{esc(k)}</td><td>{inline(v)}</td></tr>")
    out.append("</tbody></table>")
    out.append(
        '<p class="exec-note">本文所有判断均来自源码行级核查或线上实测，证据以「文件:行号」形式随文标注。'
        "事实底稿见同目录 facts.md，可逐条溯源。凡未标注证据的判断，均为对已标注证据的直接推论。</p>"
    )
    out.append("</div>")
    return "".join(out)


def main():
    md = open(SRC, encoding="utf-8").read()
    body, toc = convert(md)

    cover = (
        '<section role="cover">'
        '<p class="cover-kicker">ITERATION PLAN / 产品优化迭代</p>'
        '<p class="cover-title">知进 · 行测督学 —— 产品优化迭代文档</p>'
        '<p class="cover-subtitle">知进 · 行测督学 v4.9.4　·　25 个迭代项　·　S1–S5 五轮排期</p>'
        '<p class="cover-meta">基于上一轮优化清单 + 本轮源码级对比复盘　·　2026 年 12 月 2 日</p>'
        "</section>"
    )
    toc_sec = '<section role="cover">' + build_toc(toc) + "</section>"
    body_sec = (
        '<section role="body" data-page-restart="1">'
        + build_exec()
        + "".join(body)
        + '<p class="doc-lead">本文所有事实均可在 facts.md 中逐条溯源。凡本文未标注证据的判断，均为对已标注证据的直接推论。</p>'
        + "</section>"
    )

    doc = (
        '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">'
        '<meta name="docx-page-size" content="A4">'
        "<title>知进 · 行测督学 —— 产品优化迭代文档</title>"
        f"<style>{CSS}</style></head><body>"
        + cover
        + toc_sec
        + body_sec
        + "</body></html>"
    )
    with open(OUT, "w", encoding="utf-8") as f:
        f.write(doc)
    print("written:", OUT, len(doc), "bytes,", len(toc), "toc entries")


if __name__ == "__main__":
    main()
