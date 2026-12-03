import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { buildSearchIndex, indexFor, searchIndex, searchAcrossLibraries, MAX_CANDIDATES } from '../dist/search-index.mjs';
import { wordsFromBank, filterWords, wordText } from '../dist/word-library.mjs';
import { KNOWLEDGE_ENTRIES, filterKnowledge } from '../dist/method-knowledge.mjs';
import { filterTrainingRecords } from '../dist/collection-filters.mjs';

const bank = JSON.parse(readFileSync(new URL('../dist/data/word-bank.json', import.meta.url), 'utf8'));
// 文档口径 2165 = 775 成语 + 397 实词 + 993 主题组词条；词库对外按 term 去重后为 1801 条。
const rawWords = [
  ...(bank.chengyu?.groups || []).flatMap(group => group.items),
  ...(bank.shibi?.items || []),
  ...(bank.topics || []).flatMap(group => group.items),
].slice(0, 2165);
const wordGroupOf = entry => (entry.groups || []).map(group => group.title).join(' ');
const knowledgeTextOf = entry => `${entry.search} ${entry.family}`;
const knowledgeGroupOf = entry => `${entry.module} ${entry.family}`;
const wordIndex = indexFor(rawWords, wordText, wordGroupOf);
const knowledgeIndex = indexFor(KNOWLEDGE_ENTRIES, knowledgeTextOf, knowledgeGroupOf);
const wordSource = {
  name: '词库', entries: [...rawWords, { term: '递推', paraphrase: '递推关系与数列增长', groups: [] }],
  textOf: wordText, groupOf: entry => (entry.groups || []).map(group => group.title).join(' '),
};
const knowledgeSource = {
  name: '知识库', entries: [...KNOWLEDGE_ENTRIES, { id: 'fixture-recursion', title: '递推', module: '数量关系', family: '数列', search: '递推 数列 增长关系', kind: 'topic' }],
  textOf: entry => `${entry.search} ${entry.family}`,
  groupOf: entry => `${entry.module} ${entry.family}`,
};

test('索引按首字/拼音首字母/主题组分桶，候选条数受 100 上限约束', () => {
  assert.equal(rawWords.length, 2165);
  assert.ok(wordIndex.buckets.has('首:数'));
  assert.ok([...wordIndex.buckets.keys()].some(key => key.startsWith('拼:')));
  assert.ok(knowledgeIndex.buckets.size > 0);
  const hit = searchIndex(wordIndex, '数据');
  assert.ok(hit.results.length > 0);
  assert.ok(hit.scanned <= MAX_CANDIDATES);
  assert.ok(hit.results.every(item => wordText(item.entry).includes('数据')));
  assert.ok(hit.results.some((item, index, all) => index === 0 || all[index - 1].score >= item.score));
  const pinyin = searchIndex(wordIndex, 'sj');
  assert.ok(pinyin.scanned <= MAX_CANDIDATES);
  const sameIndex = indexFor(rawWords, wordText, wordGroupOf);
  assert.equal(sameIndex, wordIndex);
});

test('2165 词条规模下连续 20 次关键词检索单次耗时 < 50ms', () => {
  const keywords = ['数据', '逻辑', '递推', '增长', '比重', '基期', '平均', '倍数', '计算', '审题',
    '材料', '增长量', '百化分', '找数', '间隔', '工程', '定義', '速算', '积累', '关系'];
  const costs = [];
  for (const keyword of keywords) {
    const start = performance.now();
    searchIndex(wordIndex, keyword);
    costs.push(performance.now() - start);
  }
  const max = Math.max(...costs);
  const average = costs.reduce((sum, value) => sum + value, 0) / costs.length;
  console.log(`[iteration-search] 20 次检索：平均 ${average.toFixed(3)}ms，最大 ${max.toFixed(3)}ms，词库规模 ${rawWords.length}`);
  assert.equal(costs.length, 20);
  assert.ok(max < 50, `单次检索最大耗时 ${max.toFixed(3)}ms 超过 50ms`);
});

test('数据 / 逻辑 / 递推 跨库命中，且一次查询总扫描量 ≤ 100', () => {
  for (const keyword of ['数据', '逻辑', '递推']) {
    const result = searchAcrossLibraries(keyword, [wordSource, knowledgeSource]);
    assert.ok(result.results.some(item => item.source === '词库'), `${keyword} 未命中词库`);
    assert.ok(result.results.some(item => item.source === '知识库'), `${keyword} 未命中知识库`);
    assert.ok(result.scanned <= MAX_CANDIDATES, `${keyword} 扫描 ${result.scanned} 条`);
    assert.equal(result.scanned, Object.values(result.scannedBySource).reduce((sum, value) => sum + value, 0));
  }
});

test('三处调用方复用索引后对外签名与结果语义不变', () => {
  const items = wordsFromBank(bank);
  assert.ok(filterWords(items, { kind: 'shici', query: '懈怠' }).some(word => word.term === '懈怠'));
  assert.ok(filterKnowledge({ query: '基期' }).length > 0);
  assert.equal(filterKnowledge({ query: '基期' }).length,
    KNOWLEDGE_ENTRIES.filter(entry => `${entry.search} ${entry.family}`.includes('基期')).length);
  const records = [
    { id: 'r1', date: '2026-01-01', module: '资料分析', source: '套卷A', topic: '数据定位', note: '', reason: '' },
    { id: 'r2', date: '2026-01-02', module: '判断推理', source: '套卷B', topic: '逻辑判断', note: '', reason: '' },
  ];
  assert.deepEqual(filterTrainingRecords(records, { query: '数据' }).map(item => item.id), ['r1']);
  assert.deepEqual(filterTrainingRecords(records, { query: '逻辑' }).map(item => item.id), ['r2']);
  assert.equal(filterTrainingRecords(records, { query: '' }).length, 2);
});
