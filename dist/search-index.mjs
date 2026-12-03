/**
 * N-6：跨库统一检索层。
 *
 * 倒排索引按「首字 / 拼音首字母 / 主题组 / 汉字单字 / 汉字二元组 / 英文前缀」分桶；
 * 检索只扫描命中桶，参与匹配的候选条目最多 MAX_CANDIDATES 条（默认 100），
 * 再在候选内做分词命中校验与相关度排序。词库与知识库可一次查询。
 * 索引按数组与文本函数身份缓存，重复输入 20 次不会重复建索引。
 */

export const MAX_CANDIDATES = 100;

/** 常见汉字的拼音首字母；未收录的汉字退化为原字符，不影响中文子串检索。 */
export const PINYIN_INITIALS = Object.freeze({
  数: 's', 据: 'j', 逻: 'l', 辑: 'j', 递: 'd', 推: 't', 资: 'z', 料: 'l', 分: 'f', 析: 'x',
  判: 'p', 断: 'd', 言: 'y', 语: 'y', 理: 'l', 解: 'j', 基: 'j', 期: 'q', 平: 'p', 均: 'j',
  增: 'z', 长: 'z', 比: 'b', 重: 'z', 速: 's', 算: 's', 规: 'g', 律: 'l', 识: 's',
  常: 'c', 政: 'z', 治: 'z', 实: 's', 词: 'c', 成: 'c', 例: 'l', 题: 't',
  方: 'f', 法: 'f', 知: 'z', 能: 'n', 点: 'd', 考: 'k', 错: 'c', 因: 'y', 复: 'f', 盘: 'p',
  工: 'g', 程: 'c', 经: 'j', 济: 'j', 利: 'l', 润: 'r', 行: 'x', 和: 'h', 差: 'c',
  倍: 'b', 容: 'r', 斥: 'c', 概: 'g', 率: 'l', 几: 'j', 何: 'h', 最: 'z', 值: 'z', 周: 'z',
  思: 's', 路: 'l', 记: 'j', 忆: 'y', 对: 'd', 比二: 'b', 边: 'b', 界: 'j', 现: 'x', 场: 'c',
  一: 'y', 二: 'e', 三: 's', 四: 's', 五: 'w', 六: 'l', 七: 'q', 八: 'b', 九: 'j', 十: 's',
});

const CJK = /[\u3400-\u9fff]/;
const LATIN = /[a-z0-9]/;
const defaultTextOf = entry => entry?.text ?? entry?.search ?? entry?.term ?? entry?.title ?? '';

/** 把文本切成单字、相邻二元组、英文前缀与完整词，保证中文子串查询不会漏候选。 */
export function tokenize(text) {
  const chars = [...String(text ?? '').toLocaleLowerCase()];
  const tokens = new Set();
  for (let index = 0; index < chars.length; index++) {
    const char = chars[index];
    if (/\s/.test(char)) continue;
    if (CJK.test(char)) {
      tokens.add(char);
      if (PINYIN_INITIALS[char]) tokens.add(PINYIN_INITIALS[char]);
      const next = chars[index + 1];
      if (next && CJK.test(next)) tokens.add(char + next);
      continue;
    }
    if (LATIN.test(char)) {
      let word = '';
      while (index < chars.length && LATIN.test(chars[index])) word += chars[index++];
      index -= 1;
      tokens.add(word);
      for (let size = 2; size <= word.length; size++) tokens.add(word.slice(0, size));
    }
  }
  return [...tokens];
}

function firstCharacter(text) {
  return [...String(text ?? '').trim()][0]?.toLocaleLowerCase() ?? '';
}

function initialString(text, prefix) {
  const letters = [...String(text ?? '').trim()].slice(0, 4).map(char => {
    const lower = char.toLocaleLowerCase();
    return PINYIN_INITIALS[char] ?? (LATIN.test(lower) ? lower : '');
  }).filter(Boolean).join('');
  return letters ? [`${prefix}:${letters}`, letters] : [];
}

/**
 * 建立倒排索引。返回对象持有 buckets / records / byId，查询时只遍历命中桶。
 */
export function buildSearchIndex(entries = [], options = {}) {
  const textOf = options.textOf ?? defaultTextOf;
  const groupOf = options.groupOf ?? null;
  const idOf = options.idOf ?? ((entry, index) => index);
  const buckets = new Map();
  const records = [];
  (entries || []).forEach((entry, index) => {
    const id = idOf(entry, index);
    const text = String(textOf(entry) ?? '').toLocaleLowerCase();
    const tokens = new Set(tokenize(text));
    const first = firstCharacter(text);
    if (first) tokens.add(`首:${first}`);
    for (const initial of initialString(text, '拼')) tokens.add(initial);
    const group = groupOf ? groupOf(entry) : (entry?.family ?? entry?.module ?? entry?.kind ?? '');
    if (group) {
      const groupText = String(group).toLocaleLowerCase();
      tokens.add(`组:${groupText}`);
      tokens.add(groupText);
    }
    const record = { id, entry, text, tokens, scoreBase: textOf(entry) === entry?.title || textOf(entry) === entry?.term ? 2 : 0 };
    records.push(record);
    for (const token of tokens) {
      if (!buckets.has(token)) buckets.set(token, []);
      buckets.get(token).push(id);
    }
  });
  return { buckets, records, byId: new Map(records.map(record => [record.id, record])),
    size: records.length, textOf, groupOf: groupOf ?? null };
}

const cache = new WeakMap();

/**
 * 以（文本函数 → 条目数组 → 分组函数）为键缓存索引；同一批数据重复查询不重建。
 */
export function indexFor(entries, textOf = defaultTextOf, groupOf = null) {
  if (!entries || typeof entries !== 'object') return buildSearchIndex(entries, { textOf, groupOf });
  let byEntries = cache.get(textOf);
  if (!byEntries) { byEntries = new WeakMap(); cache.set(textOf, byEntries); }
  let byGroup = byEntries.get(entries);
  if (!byGroup) { byGroup = new Map(); byEntries.set(entries, byGroup); }
  const key = groupOf ?? '';
  if (!byGroup.has(key)) byGroup.set(key, buildSearchIndex(entries, { textOf, groupOf }));
  return byGroup.get(key);
}

function tokensOfQuery(term) {
  return String(term ?? '').toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
}

function bucketIds(index, token) {
  return index?.buckets.get(token) ?? [];
}

function relevance(record, keys) {
  let score = record.scoreBase;
  for (const key of keys) {
    if (record.text.startsWith(key)) score += 12;
    else if (record.text.includes(key)) score += 8;
    const occurrences = record.text.split(key).length - 1;
    score += Math.min(4, Math.max(0, occurrences - 1));
    if ([...tokenize(key)].every(token => record.tokens.has(token))) score += 3;
  }
  return score;
}

/**
 * 查询单个索引。先按查询词各分词取命中桶并求交，候选上限 MAX_CANDIDATES，
 * 再在候选内做命中校验和相关度排序。
 *
 * @returns {{results: Array<{id, entry, score}>, scanned: number, total: number, keys: string[]}}
 */
export function searchIndex(index, term, options = {}) {
  const keys = tokensOfQuery(term);
  const limit = Number.isInteger(options.limit) && options.limit > 0 ? Math.min(options.limit, MAX_CANDIDATES) : MAX_CANDIDATES;
  if (!index || !keys.length) return { results: [], scanned: 0, total: index?.size ?? 0, keys };
  let candidate = null;
  for (const key of keys) {
    const ids = new Set();
    for (const token of tokenize(key)) for (const id of bucketIds(index, token)) ids.add(id);
    for (const token of [`首:${key}`, `拼:${key}`, `组:${key}`]) for (const id of bucketIds(index, token)) ids.add(id);
    candidate = candidate === null ? ids : new Set([...candidate].filter(id => ids.has(id)));
    if (!candidate.size) break;
  }
  const scannedIds = [...(candidate ?? [])].slice(0, limit);
  const results = [];
  for (const id of scannedIds) {
    const record = index.byId.get(id);
    if (!record) continue;
    const verified = keys.every(key => record.text.includes(key)
      || tokenize(key).every(token => record.tokens.has(token)));
    if (!verified) continue;
    results.push({ id, entry: record.entry, score: relevance(record, keys) });
  }
  results.sort((a, b) => b.score - a.score || String(a.id).localeCompare(String(b.id)));
  // 候选超过上限时标记截断：调用方据此回退到原有全量判定，避免改变既有筛选结果。
  return { results, scanned: scannedIds.length, total: index.size, keys, truncated: (candidate?.size ?? 0) > limit };
}

/**
 * 跨库统一检索：词库 + 知识库一次查询。总扫描候选数不超过 limit（默认 100），
 * 每个来源平均分配预算，保证两侧都有机会命中。
 *
 * @param {string} term 查询词
 * @param {Array<{name: string, entries: Array, textOf?: Function, groupOf?: Function, index?: Object}>} sources 数据源
 */
export function searchAcrossLibraries(term, sources = [], options = {}) {
  const totalLimit = Number.isInteger(options.limit) && options.limit > 0 ? options.limit : MAX_CANDIDATES;
  const perSource = Math.max(1, Math.floor(totalLimit / Math.max(1, (sources || []).length)));
  const results = [];
  const scannedBySource = {};
  let scanned = 0;
  for (const source of sources || []) {
    if (scanned >= totalLimit) break;
    const index = source.index ?? indexFor(source.entries, source.textOf, source.groupOf);
    const local = searchIndex(index, term, { limit: Math.min(perSource, totalLimit - scanned) });
    scannedBySource[source.name] = (scannedBySource[source.name] ?? 0) + local.scanned;
    scanned += local.scanned;
    for (const hit of local.results) results.push({ source: source.name, id: hit.id, entry: hit.entry, score: hit.score });
  }
  results.sort((a, b) => b.score - a.score || String(a.source).localeCompare(String(b.source)));
  return { results, scanned, scannedBySource, totalSources: (sources || []).length };
}
