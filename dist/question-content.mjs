import { responseType } from './question-response.mjs';
/** 题库里的原文可能是字符串、分行数组或键值对；统一摊平成可显示的文本。 */
export const plainText = value => typeof value === 'string' ? value.trim()
  : Array.isArray(value) ? value.map(plainText).filter(Boolean).join('\n')
  : value && typeof value === 'object' ? Object.entries(value).map(([key, item]) => `${key}：${plainText(item)}`).join('\n')
  : '';
const text = plainText;
export const materialLikely = (module, stem) => module === '资料分析' || /(?:根据|阅读)(?:下[列面述]|以下).*?(?:材料|图表|表格)|(?:以下|下列|上[述表图]|右[图表]|左[图表])(?:材料|柱状图|折线图|饼图|表格|图表)|材料中/.test(text(stem || ''));
const unique = values => [...new Set(values.filter(value => typeof value === 'string' && value.trim()))];
const imageValues = value => typeof value === 'string' ? [value] : Object.values(value || {});
const meaningful = value => Boolean(text(value)) && !/^(?:图片题|截图题|题干待补|待补充|见图片|见原图)[。.]?$/.test(text(value));

export function resolveQuestionContent(raw, question) {
  const q = question || {}, archive = raw?.raw || raw || {}, images = archive._images || {};
  const ref = q.materialRef || q.materialId || q.materialGroupId;
  const collection = archive.materials || archive.sharedMaterials || {};
  const shared = ref ? Array.isArray(collection) ? collection.find(m => m.id === ref) : collection[ref] : null;
  const materialText = plainText(q.material) || plainText(q.materialText) || text(shared?.text) || text(shared?.material);
  const ownMaterialIds = unique([q.materialImageId, ...imageValues(q.materialImageIds)]);
  const materialIds = ownMaterialIds.length ? ownMaterialIds : unique([shared?.imageId, shared?.materialImageId, ...imageValues(shared?.imageIds)]);
  const stemIds = unique([q.stemImageId, ...imageValues(q.stemImageIds), q.imageId]);
  const wholeImageIds = unique([q.questionImageId, q.combinedImageId]);
  // 图片存在判定：dataURL（未外置）或 img-<hash> 引用（外置后）都算存在；
  // 引用的 blob 是否可读由渲染层 resolveImageSrc 负责，这里只判引用链完整。
  const exists = id => { const value = images[id]; return typeof value === 'string' && (/^data:image\/(?:png|jpe?g|webp|gif);base64,/i.test(value) || /^img-/.test(value)); };
  const safe = q.imageAnswerSafe !== false;
  const wholeConfirmed = q.contentConfirmed === true && q.imageAnswerSafe === true && wholeImageIds.some(exists);
  const coverage = q.wholeCoverage || {};
  const fullStem = wholeConfirmed && coverage.stem === true;
  const fullOptions = wholeConfirmed && coverage.options === true;
  const fullMaterial = wholeConfirmed && coverage.material === true;
  const missing = [];
  const materialRequired = typeof q.materialRequired === 'boolean' ? q.materialRequired
    : Boolean(ref || materialText || materialIds.length) || materialLikely(q.module, q.stem);
  const materialAvailable = meaningful(materialText) || safe && materialIds.some(exists) || fullMaterial;
  const stemAvailable = meaningful(q.stem) || safe && stemIds.some(exists) || fullStem;
  if (materialRequired && !materialAvailable) missing.push(ref && !shared ? '关联材料未找到，请重新选择或补充材料' : '缺少本题需要的材料文字或材料图');
  if (materialRequired && (q.materialMismatch === true || q.materialSuspect === true)) missing.push('材料归属有疑点，请对照原题核对');
  if (!stemAvailable) missing.push('缺少完整题干文字或题干图');
  const options = [...(responseType(q)==='boolean'?'AB':'ABCD')].map((letter, index) => {
    const ids = unique([q.optionImageIds?.[letter], q.optionImageIds?.[index], ...imageValues(q.optionExtraImageIds?.[letter])]);
    const value = plainText(q.options?.[index] || q.options?.[letter] || q.optionTexts?.[letter] || (responseType(q)==='boolean'?['正确','错误'][index]:'')).replace(new RegExp(`^${letter}[.．、：:\\s]+`), '');
    const available = meaningful(value) || safe && ids.some(exists) || fullOptions;
    if (!available && q.responseType !== 'number') missing.push(`缺少选项 ${letter} 的文字或图片`);
    return { letter, text: value, imageIds: ids, available, inWholeImage: !meaningful(value) && !ids.some(exists) && fullOptions };
  });
  const requiredIds = [...materialIds, ...stemIds, ...wholeImageIds, ...options.flatMap(o => o.imageIds)];
  const missingImageIds = unique(requiredIds.filter(id => !exists(id)));
  const usesImages = (!meaningful(materialText) && materialRequired && materialIds.some(exists)) || (!meaningful(q.stem) && stemIds.some(exists)) || options.some(o => !meaningful(o.text) && o.imageIds.some(exists));
  // N-3 降级层：整页兜底样张（regionReviewRequired=true）必须人工确认，与勾选框无关。
  const requiresConfirmation = usesImages && q.imageAnswerSafe !== true || wholeImageIds.some(exists) && !wholeConfirmed || Boolean(q.contentConfirmed === false) || q.regionReviewRequired === true;
  if (requiresConfirmation) missing.push('请核对题面完整且题图不含答案标记');
  return { material: { text: materialText, imageIds: materialIds, required: materialRequired, missing: materialRequired && !materialAvailable, ref: ref || null },
    stem: { text: plainText(q.stem) || plainText(q.question) || plainText(q.title), imageIds: stemIds }, options, wholeImageIds, missingImageIds,
    missing: unique(missing), complete: missing.length === 0, requiresConfirmation };
}

/** resolveQuestionContent 中"需要人工确认"类提示，不是题面实体缺失。 */
const CONFIRMATION_ISSUES = new Set(['请核对题面完整且题图不含答案标记']);

/**
 * 重做入口的程序自动初判。
 *
 * 与 resolveQuestionContent 的区别：
 *   1. 不把"尚未逐项勾选确认"视为缺失；整题图只要可读取，就视为承载了题干、选项与材料；
 *   2. 只对"文字与图片都不存在"的实体缺失给出提示，数字题无选项属正常形态；
 *   3. 旧题缺少 materialRequired 等字段时，不再因模块/题干推断就强制要求单列材料。
 * 判定结果只用于轻量提示与提交后的证据标记，不拦截重做。
 */
export function precheckQuestionContent(raw, question) {
  const resolved = resolveQuestionContent(raw, question);
  const q = question || {}, archive = raw?.raw || raw || {}, images = archive._images || {};
  const exists = id => {
    const value = images[id];
    return typeof value === 'string' && (/^data:image\/(?:png|jpe?g|webp|gif);base64,/i.test(value) || /^img-/.test(value));
  };
  const wholeAvailable = resolved.wholeImageIds.some(exists);
  const hasText = value => meaningful(value);
  // 旧数据未声明 materialRequired 时，只有在确实存在材料引用/文字/图片时才判材料缺失。
  const materialRequired = typeof q.materialRequired === 'boolean' ? q.materialRequired
    : Boolean(resolved.material.ref || hasText(resolved.material.text) || resolved.material.imageIds.some(exists));
  const gaps = [];
  if (materialRequired && resolved.material.required) {
    if (!hasText(resolved.material.text) && !resolved.material.imageIds.some(exists) && !wholeAvailable)
      gaps.push(resolved.material.ref ? '关联材料未找到，请重新选择或补充材料' : '缺少本题需要的材料文字或材料图');
  }
  if (q.materialMismatch === true || q.materialSuspect === true) gaps.push('材料归属有疑点，请对照原题核对');
  if (!hasText(resolved.stem.text) && !resolved.stem.imageIds.some(exists) && !wholeAvailable)
    gaps.push('缺少完整题干文字或题干图');
  if (q.responseType !== 'number') for (const option of resolved.options) {
    if (!hasText(option.text) && !option.imageIds.some(exists) && !wholeAvailable)
      gaps.push(`缺少选项 ${option.letter} 的文字或图片`);
  }
  const uniqueGaps = unique(gaps);
  const complete = uniqueGaps.length === 0;
  return {
    ...resolved,
    gaps: uniqueGaps,
    needsAttention: !complete,
    complete,
    materialGap: materialRequired && resolved.material.required && !hasText(resolved.material.text)
      && !resolved.material.imageIds.some(exists) && !wholeAvailable,
    // 提交后证据标记：实体缺失、明确标过答案标记的题图、材料归属疑点都降级，但不阻止提交。
    contentComplete: complete && q.imageAnswerSafe !== false && q.materialMismatch !== true && q.materialSuspect !== true,
    confirmationOnly: resolved.missing.filter(item => CONFIRMATION_ISSUES.has(item)),
  };
}

