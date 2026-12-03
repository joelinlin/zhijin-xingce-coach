#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""扫描 HTML 中所有 p/td/li/h 块，找出前 16 字符内含 ASCII & < > 的块。

原因：docx 转换引擎会把 ASCII 的 & < > 写成 XML 实体（&amp; &lt; &gt;），
而 verify_output.py 比对 docx 时只做去空白、不做实体解码，HTML 侧却做了解码。
因此凡"前 16 字符含实体字符"的块，C-1 必报转换丢段（实测误报）。
"""
import html as _html
import re
import sys

HTML = sys.argv[1]
_TAG_RE = re.compile(r"<[^>]+>")
_WS_RE = re.compile(r"\s+")

d = open(HTML, encoding="utf-8").read()
body = re.search(r"<body[^>]*>(.*?)</body>", d, re.S | re.I).group(1)

blocks = []
for m in re.finditer(r"<(p|h[1-6]|td|li|blockquote)\b[^>]*>(.*?)</\1>", body, re.S | re.I):
    blocks.append((m.group(1), m.group(2)))
# li 平衡扫描（与 verify 一致）
events = []
for m in re.finditer(r"<li\b[^>]*(?<!/)>", body, re.I):
    events.append((m.start(), True, m.end()))
for m in re.finditer(r"</li\s*>", body, re.I):
    events.append((m.start(), False, 0))
events.sort()
stack = []
for pos, is_open, after in events:
    if is_open:
        stack.append(after)
    elif stack:
        s = stack.pop()
        blocks.append(("li", body[s:pos]))

bad = []
for tag, inner in blocks:
    text = _WS_RE.sub("", _html.unescape(_TAG_RE.sub("", inner)))
    if len(text) >= 8:
        feat = text[:16]
        if any(c in feat for c in "&<>"):
            bad.append((tag, feat, text[:70]))

print(f"总块数 {len(blocks)}，前16字符含实体字符的块 {len(bad)}")
for tag, feat, full in bad:
    print(f"  <{tag}> feat={feat!r}")
    print(f"      full={full!r}")
