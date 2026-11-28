import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const history = JSON.parse(await readFile(new URL('../dist/data/history.json', import.meta.url), 'utf8'));
const { summary, records } = history;

test('historical records and exam-type totals reconcile with the source summary', () => {
  assert.equal(records.length, 805);
  assert.equal(summary.records, records.length);
  assert.equal(summary.papers, 18);
  assert.equal(new Set(records.map(record => record.paper)).size, summary.papers);
  assert.equal(summary.types.reduce((total, type) => total + type.records, 0), records.length);
  for (const type of summary.types) {
    const matching = records.filter(record => record.type === type.type);
    assert.equal(matching.length, type.records);
    assert.equal(new Set(matching.map(record => record.paper)).size, type.papers);
  }
});

test('each imported record has a unique ID tied to its original Excel row', () => {
  assert.equal(new Set(records.map(record => record.id)).size, records.length);
  for (const record of records) {
    assert.equal(record.id, `history-${record.row}`);
    assert.ok(Number.isInteger(record.row) && record.row >= 2 && record.row <= 806);
    assert.ok(Number.isInteger(record.question) && record.question > 0);
  }
});

test('both records in every duplicate paper/question group remain flagged', () => {
  const groups = new Map();
  for (const record of records) {
    const key = JSON.stringify([record.paper, record.question]);
    groups.set(key, [...(groups.get(key) ?? []), record]);
  }
  const duplicates = [...groups.values()].filter(group => group.length > 1);
  assert.equal(duplicates.length, 4);
  assert.equal(summary.duplicateGroups, duplicates.length);
  assert.equal(records.filter(record => record.flags.includes('题号重复')).length, 8);
  for (const group of groups.values()) {
    for (const record of group) {
      assert.equal(record.flags.includes('题号重复'), group.length > 1);
    }
  }
});

test('confirmed classification conflicts and mixed question content are retained as flags', () => {
  const conflicts = records.filter(record => record.flags.includes('标签与题干冲突'));
  assert.deepEqual(conflicts.map(record => record.row), [12, 33, 66, 153, 232, 272]);
  const mixed = records.filter(record => record.flags.includes('混入相邻题目与答案'));
  assert.deepEqual(mixed.map(record => record.row), [232]);
});

test('source truncation evidence is retained and exported nicknames are removed', () => {
  assert.equal(summary.truncatedStems, 107);
  assert.equal(records.filter(record => record.flags.includes('题干可能截断')).length, summary.truncatedStems);
  assert.ok(records.every(record => !record.stem.includes('粉笔用户')));
});

test('imported history never claims that records have been verified', () => {
  for (const record of records) {
    assert.equal(Object.hasOwn(record, 'verified'), false);
    assert.equal(Object.hasOwn(record, 'status'), false);
  }
});
