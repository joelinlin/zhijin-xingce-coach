/**
 * 掌握分级单一来源（P1-4 / 主理人 Q5 裁决）。
 *
 * 新版对外统一使用 4 级：未掌握 / 部分掌握 / 基本掌握 / 已掌握。
 * 旧版为 3 态（关1/关2/关3），两产品各自口径一致即可。
 * 运行时的 status / stage 字符串保持不变，仅为兼容既有备份与测试，
 * 任何需要展示“掌握程度”的入口都应调用 masteryLevelOf() 而不是直接判断 stage。
 */

/** 4 级掌握程度枚举（只读）。 */
export const MASTERY = Object.freeze({
  UNMASTERED: '未掌握',
  PARTIAL: '部分掌握',
  BASIC: '基本掌握',
  MASTERED: '已掌握',
});

/** 4 级名称的展示顺序（只读）。 */
export const MASTERY_LEVELS = Object.freeze([
  MASTERY.UNMASTERED, MASTERY.PARTIAL, MASTERY.BASIC, MASTERY.MASTERED,
]);

/** 掌握程度 → 现有运行时 stage 的默认映射（只读）。 */
export const STAGE_BY_MASTERY = Object.freeze({
  [MASTERY.UNMASTERED]: 0,
  [MASTERY.PARTIAL]: 2,
  [MASTERY.BASIC]: 3,
  [MASTERY.MASTERED]: 5,
});

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

/** 判断一个字符串是否是合法的 4 级掌握程度。 */
export function isMasteryLevel(value) {
  return typeof value === 'string' && MASTERY_LEVELS.includes(value);
}

/**
 * 把一道题的运行时 status / stage 映射为新版 4 级掌握程度。
 * 判定顺序固定：已掌握 → 基本掌握 → 部分掌握 → 未掌握。
 * 未掌握覆盖 status 待复盘与 stage ∈ {0,1}；stage 4 属于五档递进中的在读关卡，仍按部分掌握之前处理。
 *
 * @param {{status?: string, stage?: number}} question 题目（允许 null / undefined）
 * @returns {string} MASTERY 中的一个值
 */
export function masteryLevelOf(question) {
  if (!isObject(question)) return MASTERY.UNMASTERED;
  const status = String(question.status ?? '');
  const stage = Number.isFinite(question.stage) ? question.stage : 0;
  if (status === '已掌握' || stage === 5) return MASTERY.MASTERED;
  if (status === '复习中' && stage === 3) return MASTERY.BASIC;
  if (status === '复习中' && (stage === 2 || stage === 4)) return MASTERY.PARTIAL;
  return MASTERY.UNMASTERED;
}

/**
 * 掌握程度 → 运行时 stage。未知程度一律回落到未掌握，不产生非法关卡。
 *
 * @param {string} level 4 级掌握程度之一
 * @returns {number} 现有运行时 stage
 */
export function stageForMastery(level) {
  return isMasteryLevel(level) ? STAGE_BY_MASTERY[level] : STAGE_BY_MASTERY[MASTERY.UNMASTERED];
}
