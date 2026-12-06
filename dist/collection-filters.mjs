// Collection filters operate on copies; searching never changes saved study evidence.
import { indexFor, searchIndex } from './search-index.mjs';
export const PAGE_SIZES = [10, 50, 100, 500, 1000];
export function normalizePageSize(value) {
  const size = Math.floor(Number(value));
  return PAGE_SIZES.includes(size) ? size : PAGE_SIZES[0];
}
export function pageSizeSelect(attribute, current = PAGE_SIZES[0]) {
  const size = normalizePageSize(current);
  return `<label class="page-size screen-reader-only-text"><span class="screen-reader-only">每页显示数量</span><select ${attribute} aria-label="每页显示数量">${PAGE_SIZES.map(n => `<option value="${n}" ${n === size ? 'selected' : ''}>${n} 条/页</option>`).join('')}</select></label>`;
}
export const collectionValues = (items, field) => [...new Set(items.map(item => String(item[field] || '').trim()).filter(Boolean))].sort((a,b) => a.localeCompare(b,'zh-CN'));
const text = values => values.flat(Infinity).map(value => typeof value === 'object' && value !== null ? JSON.stringify(value) : String(value ?? '')).join(' ').toLowerCase();
const matches = (query, values) => String(query || '').trim().toLowerCase().split(/\s+/).filter(Boolean).every(term => text(values).includes(term));
// N-6：字段扫描复用统一索引；候选条数 ≤ 100，命中后仍用 matches 做精确核对。
const candidateIndexes = (items, query, fieldsOf) => {
  if (!String(query || '').trim()) return null;
  const index = indexFor(items, item => text(fieldsOf(item)));
  const found = searchIndex(index, query);
  if (found.truncated) return null;
  return new Set(found.results.map(hit => hit.id));
};
const included = (indexes, position) => !indexes || indexes.has(position);
const selected = (value, filter) => !filter || filter === 'all' || value === filter;
export function collectionPage(items, page = 1, size = PAGE_SIZES[0]) {
  size = normalizePageSize(size);
  const pages = Math.max(1, Math.ceil(items.length / size)), current = Math.max(1, Math.min(pages, Math.floor(Number(page) || 1)));
  return { items: items.slice((current-1)*size, current*size), total: items.length, page: current, pages, size };
}
export function filterTrainingRecords(items, filters = {}) {
  const indexes = candidateIndexes(items, filters.query, item => [item.source,item.module,item.topic,item.note,item.reason,item.date]);
  return items.filter((item, position) => included(indexes, position) && selected(item.exam, filters.exam) && selected(item.module, filters.module)
    && selected(item.familiarity || 'unknown', filters.familiarity) && selected(item.validity, filters.validity)
    && (!filters.from || item.date >= filters.from) && (!filters.to || item.date <= filters.to)
    && matches(filters.query, [item.source,item.module,item.topic,item.note,item.reason,item.date]))
    .slice().reverse().sort((a,b) => String(b.date || '').localeCompare(String(a.date || '')));
}
export function filterOriginalQuestions(items, filters = {}) {
  const indexes = candidateIndexes(items, filters.query, item => [item.paper,item.topic,item.module,item.stem,item.material,item.cause,item.qno,...(item.notes||[]),...(item.raw?.tags||[]),item.raw?.trainingPriority,...(item.raw?.importEvidence||[]).flatMap(e=>[e.priority,...(e.tags||[]),e.note])]);
  return items.filter((item, position) => included(indexes, position) && selected(item.module,filters.module) && selected(item.topic,filters.topic)
    && selected(item.cause,filters.cause) && selected(item.raw?.status || '待核对',filters.status)
    && selected(item.raw?.trainingPriority || '未设定',filters.priority)
    && matches(filters.query,[item.paper,item.topic,item.module,item.stem,item.material,item.cause,item.qno,...(item.notes||[]),...(item.raw?.tags||[]),item.raw?.trainingPriority,...(item.raw?.importEvidence||[]).flatMap(e=>[e.priority,...(e.tags||[]),e.note])]));
}
export function filterReviewActions(items, filters = {}, now = '') {
  const indexes = candidateIndexes(items, filters.query, item => [item.module,item.topic,item.cause,item.action,item.condition,item.evidence]);
  return items.filter((item, position) => included(indexes, position) && selected(item.exam,filters.exam) && selected(item.module,filters.module)
    && selected(item.status,filters.status) && (filters.due !== 'due' || !!item.dueDate && item.dueDate <= now)
    && matches(filters.query,[item.module,item.topic,item.cause,item.action,item.condition,item.evidence]))
    .slice().sort((a,b) => String(a.dueDate || '9999').localeCompare(String(b.dueDate || '9999')));
}
export function filterLearningCards(items, filters = {}, now = '') {
  const indexes = candidateIndexes(items, filters.query, item => [item.term,item.meaning,item.prompt,item.answer,item.context,item.contrast,item.source,item.category,item.module]);
  return items.filter((item, position) => included(indexes, position) && selected(item.category || '未分类',filters.category) && selected(item.module || '未分类',filters.module)
    && (filters.scope !== 'due' || !item.nextReview || item.nextReview <= now)
    && (filters.scope !== 'learning' || (item.stage || 0) < 3)
    && (filters.scope !== 'remembered' || (item.stage || 0) >= 3)
    && matches(filters.query,[item.term,item.meaning,item.prompt,item.answer,item.context,item.contrast,item.source,item.category,item.module]))
    .slice().sort((a,b) => String(a.nextReview || '').localeCompare(String(b.nextReview || '')) || String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
}
