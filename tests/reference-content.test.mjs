import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';
import {REFERENCE_CARDS,REFERENCE_SOURCES} from '../dist/reference-content.mjs';import{TOPIC_CATALOG}from'../dist/content-catalog.mjs';import{unreadableFragments}from'../dist/teaching-notes.mjs';
const audit=JSON.parse(fs.readFileSync(new URL('../scripts/reference-audit.json',import.meta.url)));
test('所有十份知识笔记都有来源和卡片，章节内容去重但保留教师补充',()=>{
 assert.equal(REFERENCE_SOURCES.length,10);assert.equal(REFERENCE_CARDS.length,301);assert.equal(TOPIC_CATALOG.length,330);assert.equal(new Set(REFERENCE_CARDS.map(c=>c.id)).size,301);
 for(const src of REFERENCE_SOURCES){assert.ok(src.url.startsWith('https://'));assert.equal(REFERENCE_CARDS.filter(c=>c.sourceId===src.id).length,src.cards);}
 for(const c of TOPIC_CATALOG){assert.ok(c.lines.length);for(const key of ['identify','steps','conditions','pitfalls','verify'])assert.ok(c.note[key].length);}
 const text=REFERENCE_CARDS.flatMap(c=>c.lines.map(l=>l.title)).join('\n');for(const f of unreadableFragments)assert.ok(!text.split('\n').includes(f.text));assert.match(text,/进出口总额.*进口.*出口|进出口总额.*出口.*进口/);assert.ok(TOPIC_CATALOG.some(c=>c.module==='申论延伸'));
 assert.equal(audit.excluded.length,13);assert.equal(audit.wordCorrections.length,6);assert.equal(audit.counts.topicOccurrences,993);
});
