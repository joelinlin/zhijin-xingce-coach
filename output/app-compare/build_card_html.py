#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""把选型决策卡 Markdown 转成合规 HTML（一页纸，横向紧凑版式）。"""
import html
import re
import sys

SRC = "/Users/admin/WorkBuddy/xingce-coach/output/app-compare/选型决策卡.md"
OUT = "/Users/admin/WorkBuddy/xingce-coach/output/app-compare/stage2/formatted-选型决策卡.html"


def esc(t):
    return t.replace("&", "&amp;").replace("<", "&lt;")


def inline(t):
    t = esc(t)
    t = re.sub(r"`([^`]+)`", r'<code class="doc-code">\1</code>', t)
    t = re.sub(r"\*\*([^*]+)\*\*", r'<strong>\1</strong>', t)
    return t


def convert(md):
    lines = md.split("\n")
    body, i = [], 0
    while i < len(lines):
        s = lines[i].strip()
        if not s:
            i += 1
            continue
        if s.startswith("|"):
            header, rows = None, []
            while i < len(lines) and lines[i].strip().startswith("|"):
                raw = lines[i].strip()
                if re.fullmatch(r"[\s:\-|]+", raw):
                    i += 1
                    continue
                cells = [c.strip() for c in raw.strip("|").split("|")]
                if header is None:
                    header = cells
                else:
                    rows.append(cells)
                i += 1
            out = ['<table class="doc-table">', "<thead><tr>"]
            out += [f"<th>{inline(c)}</th>" for c in header]
            out.append("</tr></thead><tbody>")
            for r in rows:
                out.append("<tr>" + "".join(f"<td>{inline(c)}</td>" for c in r) + "</tr>")
            out.append("</tbody></table>")
            body.append("".join(out))
            continue
        m = re.match(r"^(#{1,4})\s+(.*)$", s)
        if m:
            lvl, text = len(m.group(1)), m.group(2).strip()
            if lvl == 1:
                i += 1
                continue
            if lvl == 2:
                body.append(f'<h1 class="doc-h1">{inline(text)}</h1>')
            elif lvl == 3:
                body.append(f'<h2 class="doc-h2">{inline(text)}</h2>')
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
            buf = []
            while i < len(lines) and lines[i].strip().startswith(">"):
                buf.append(re.sub(r"^>\s?", "", lines[i].strip()))
                i += 1
            body.append(f'<p class="doc-lead">{" ".join(x for x in buf if x)}</p>')
            continue
        if set(s) <= {"-"} and len(s) >= 3:
            i += 1
            continue
        buf = [s]
        i += 1
        while i < len(lines):
            nxt = lines[i].strip()
            if (not nxt or nxt.startswith("|") or nxt.startswith("#")
                    or re.match(r"^[-*]\s+", nxt) or re.match(r"^\d+\.\s+", nxt)
                    or set(nxt) <= {"-"}):
                break
            buf.append(nxt)
            i += 1
        body.append(f'<p class="doc-p">{inline(" ".join(buf))}</p>')
    return body


CSS = """
:root {
  --fs-h1: 18px;
  --fs-h2: 15px;
  --fs-h3: 14px;
  --fs-body: 15px;
  --fs-small: 13px;
  --fs-tiny: 12px;
  --fs-cover-title: 28pt;
  --ff-heading: "SimHei", "Microsoft YaHei", sans-serif;
  --ff-body: "SimSun", "Songti SC", serif;
  --ff-mono: "Menlo", "Consolas", monospace;
  --lh-body: 1.65;
  --lh-heading: 1.4;
  --fw-bold: 700;
  --fw-normal: 400;
  --color-primary: #1565C0;
  --color-text: #212121;
  --color-muted: #5A6470;
  --color-border: #D6DBE1;
  --color-bg: #F4F6F9;
  --color-highlight: #00897B;
  --color-code-bg: #F5F6F8;
  --spacing-paragraph: 0.5em;
  --spacing-section: 1.4em;
  --spacing-block: 0.8em;
  --margin-page: 1.8cm;
  --page-content-width: 17.4cm;
}
@page { @bottom-center { content: counter(page); } }
@page cover { @bottom-center { content: none; } }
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
  font-size: var(--fs-small);
  line-height: var(--lh-body);
  text-indent: 2em;
  text-align: justify;
  color: var(--color-muted);
  margin: 0 0 var(--spacing-paragraph) 0;
}
h1.doc-h1 {
  font-family: var(--ff-heading);
  font-size: var(--fs-h1);
  font-weight: var(--fw-bold);
  color: var(--color-primary);
  text-align: left;
  margin: var(--spacing-section) 0 var(--spacing-block) 0;
}
h2.doc-h2 {
  font-family: var(--ff-heading);
  font-size: var(--fs-h2);
  font-weight: var(--fw-bold);
  color: var(--color-text);
  text-align: left;
  margin: 1.1em 0 0.5em 0;
}
h3.doc-h3 {
  font-family: var(--ff-heading);
  font-size: var(--fs-h3);
  font-weight: var(--fw-bold);
  color: var(--color-text);
  text-align: left;
  margin: 0.9em 0 0.4em 0;
}
ul.doc-list, ol.doc-list {
  font-family: var(--ff-body);
  font-size: var(--fs-body);
  line-height: var(--lh-body);
  text-align: justify;
  margin: 0 0 var(--spacing-paragraph) 0;
  padding-left: 2em;
}
ul.doc-list li, ol.doc-list li { margin: 0.28em 0; }
table.doc-table {
  width: 100%;
  border-collapse: collapse;
  font-family: var(--ff-body);
  font-size: var(--fs-small);
  line-height: 1.5;
  text-align: left;
  margin: 0 0 var(--spacing-block) 0;
}
table.doc-table th {
  background: var(--color-bg);
  border: 1px solid var(--color-border);
  padding: 5px 7px;
  font-family: var(--ff-heading);
  font-weight: var(--fw-bold);
  text-align: left;
  vertical-align: top;
}
table.doc-table td {
  border: 1px solid var(--color-border);
  padding: 5px 7px;
  vertical-align: top;
  text-align: left;
}
code.doc-code {
  font-family: var(--ff-mono);
  font-size: var(--fs-tiny);
  background: var(--color-code-bg);
  color: var(--color-highlight);
}
p.cover-kicker {
  font-family: var(--ff-heading);
  font-size: var(--fs-small);
  color: var(--color-primary);
  letter-spacing: 2px;
  text-align: center;
  margin: 0 0 0.5em 0;
}
p.cover-title {
  font-family: var(--ff-heading);
  font-size: var(--fs-cover-title);
  font-weight: var(--fw-bold);
  color: var(--color-text);
  text-align: center;
  margin: 0 0 0.4em 0;
}
p.cover-subtitle {
  font-family: var(--ff-body);
  font-size: var(--fs-body);
  color: var(--color-muted);
  text-align: center;
  margin: 0 0 1.2em 0;
}
p.cover-meta {
  font-family: var(--ff-body);
  font-size: var(--fs-small);
  color: var(--color-muted);
  text-align: center;
  margin: 0;
}
"""


def main():
    md = open(SRC, encoding="utf-8").read()
    body = convert(md)
    cover = (
        '<section role="cover">'
        '<p class="cover-kicker">DECISION CARD / 一页看完</p>'
        '<p class="cover-title">选型决策卡</p>'
        '<p class="cover-subtitle">行测错题复盘 V4.1.3　对　知进·行测督学 V4.9.4</p>'
        '<p class="cover-meta">给林娇英自己用：随时能决定　·　2026 年 12 月 2 日</p>'
        "</section>"
    )
    body_sec = '<section role="body" data-page-restart="1">' + "".join(body) + "</section>"
    doc = (
        '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">'
        '<meta name="docx-page-size" content="A4">'
        "<title>选型决策卡</title>"
        f"<style>{CSS}</style></head><body>"
        + cover + body_sec + "</body></html>"
    )
    open(OUT, "w", encoding="utf-8").write(doc)
    print("written:", OUT, len(doc), "bytes")


if __name__ == "__main__":
    main()
