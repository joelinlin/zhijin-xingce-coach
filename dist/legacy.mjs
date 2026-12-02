const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = value => value ?? '';
const imageMap = value => Object.fromEntries(Object.entries(value ?? {}).filter(([, id]) => id !== null && id !== ''));
const validatedParsed = new WeakSet();

export function parseLegacy(data) {
  if (!isObject(data) || !Array.isArray(data.wrongQuestions))
    throw new TypeError('不是有效的旧复盘备份：缺少 wrongQuestions 数组');
  const reviewRecords = data.reviewRecords ?? [];
  const images = data._images ?? {};
  if (!Array.isArray(reviewRecords) || reviewRecords.some(record => !isObject(record)))
    throw new TypeError('旧复盘日志格式不正确');
  if (!isObject(images) || Object.values(images).some(value => typeof value !== 'string'))
    throw new TypeError('旧复盘图片映射格式不正确');

  const missingImageReferences = [];
  const questions = data.wrongQuestions.map((question, index) => {
    if (!isObject(question) || typeof question.id !== 'string' || !question.id.trim())
      throw new TypeError(`第 ${index + 1} 条旧题缺少有效编号`);
    for (const field of ['module', 'point', 'paper', 'stem', 'correctAnswer', 'myAnswer', 'cause', 'material']) {
      if (question[field] !== undefined && question[field] !== null && typeof question[field] !== 'string')
        throw new TypeError(`第 ${index + 1} 条旧题的 ${field} 必须是文本`);
    }
    if (question.qno !== undefined && question.qno !== null && !['string', 'number'].includes(typeof question.qno))
      throw new TypeError(`第 ${index + 1} 条旧题的题号格式不正确`);
    for (const field of ['options', 'notes']) {
      if (question[field] !== undefined && question[field] !== null
          && (!Array.isArray(question[field]) || question[field].some(value => typeof value !== 'string')))
        throw new TypeError(`第 ${index + 1} 条旧题的 ${field} 必须是文本数组`);
    }
    if (question.steps !== undefined && question.steps !== null && !isObject(question.steps))
      throw new TypeError(`第 ${index + 1} 条旧题的复盘步骤格式不正确`);
    for (const field of ['materialImageId', 'stemImageId', 'questionImageId', 'combinedImageId']) {
      if (question[field] !== undefined && question[field] !== null && typeof question[field] !== 'string')
        throw new TypeError(`第 ${index + 1} 条旧题的图片编号格式不正确`);
    }
    for (const field of ['optionImageIds', 'noteImageIds']) {
      const value = question[field];
      if (value !== undefined && value !== null
          && ((!isObject(value) && !Array.isArray(value))
            || Object.values(value).some(id => id !== null && typeof id !== 'string')))
        throw new TypeError(`第 ${index + 1} 条旧题的图片引用格式不正确`);
    }
    for (const field of ['materialImageIds', 'stemImageIds', 'sourcePageImageIds']) {
      const value = question[field];
      if (value !== undefined && value !== null
          && (!Array.isArray(value) || value.some(id => id !== null && typeof id !== 'string')))
        throw new TypeError(`第 ${index + 1} 条旧题的附加图片引用必须是数组`);
    }

    const refs = {
      material: question.materialImageId || null,
      stem: question.stemImageId || null,
      options: imageMap(question.optionImageIds),
      notes: imageMap(question.noteImageIds),
      ...(Array.isArray(question.materialImageIds) ? { materialExtra: imageMap(question.materialImageIds) } : {}),
      ...(Array.isArray(question.stemImageIds) ? { stemExtra: imageMap(question.stemImageIds) } : {}),
    };
    const flags = [];
    if (question.demo === true) flags.push('示例题');
    if (question.materialSuspect === true) flags.push('材料可能有疑点');
    if (question.materialMismatch === true) flags.push('材料与题目可能不符');
    const references = [
      ['material', refs.material, '缺少材料图片'],
      ['stem', refs.stem, '缺少题干图片'],
      ['questionImageId', question.questionImageId, '缺少整题图片'],
      ['combinedImageId', question.combinedImageId, '缺少整题图片'],
      ...Object.entries(question.sourcePageImageIds ?? {}).map(([key,id]) => [`sourcePageImageIds.${key}`,id,'缺少原页图片']),
      ...Object.entries(refs.materialExtra ?? {}).map(([key, id]) => [`materialExtra.${key}`, id, '缺少材料图片']),
      ...Object.entries(refs.stemExtra ?? {}).map(([key, id]) => [`stemExtra.${key}`, id, '缺少题干图片']),
      ...Object.entries(refs.options).map(([key, id]) => [`options.${key}`, id, '缺少选项图片']),
      ...Object.entries(refs.notes).map(([key, id]) => [`notes.${key}`, id, '缺少笔记图片']),
    ];
    for (const [field, imageId, flag] of references) {
      if (imageId && (!Object.hasOwn(images, imageId) || !images[imageId])) {
        missingImageReferences.push({ questionId: question.id, field, imageId });
        if (!flags.includes(flag)) flags.push(flag);
      }
    }
    return {
      id: question.id, module: text(question.module), topic: text(question.point),
      paper: text(question.paper), qno: String(question.qno ?? ''), stem: text(question.stem),
      options: question.options ?? [], correctAnswer: text(question.correctAnswer),
      myAnswer: text(question.myAnswer), cause: text(question.cause), notes: question.notes ?? [],
      steps: question.steps ?? null, material: text(question.material), images: refs, flags, raw: question,
    };
  });
  const ids = new Set(questions.map(question => question.id));
  const parsed = {
    questions, reviewRecords, images,
    summary: {
      questionCount: questions.length,
      reviewCount: reviewRecords.length,
      imageCount: Object.keys(images).length,
      missingImageReferences,
      orphanReviewCount: reviewRecords.filter(record => !ids.has(record.wqid)).length,
      materialSuspectCount: data.wrongQuestions.filter(question => question.materialSuspect === true).length,
      materialMismatchCount: data.wrongQuestions.filter(question => question.materialMismatch === true).length,
    },
    raw: data,
  };
  validatedParsed.add(parsed);
  return parsed;
}

const DATABASE = 'zhijin.legacy.v1';
const STORE = 'archives';
const ARCHIVE = 'current';

function openDatabase() {
  return new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) {
      reject(new Error('当前浏览器不支持保存旧复盘资料所需的 IndexedDB'));
      return;
    }
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('无法打开旧复盘资料存储'));
  });
}

async function archiveTransaction(mode, action) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    let transaction;
    let request;
    try {
      transaction = db.transaction(STORE, mode);
      request = action(transaction.objectStore(STORE));
    } catch (error) {
      db.close();
      reject(error);
      return;
    }
    transaction.oncomplete = () => { db.close(); resolve(request.result); };
    transaction.onabort = transaction.onerror = () => {
      db.close();
      reject(transaction.error || request.error || new Error('旧复盘资料保存失败'));
    };
  });
}

export async function loadLegacy() {
  const raw = await archiveTransaction('readonly', store => store.get(ARCHIVE));
  return raw === undefined ? null : parseLegacy(raw);
}

export async function saveLegacy(parsed) {
  // parseLegacy 已在调用前完成全量校验；保存时不再重复解析数百道题和图片引用。
  const raw = validatedParsed.has(parsed) ? parsed.raw : parseLegacy(parsed?.raw).raw;
  await archiveTransaction('readwrite', store => store.put(raw, ARCHIVE));
}

export async function clearLegacy() {
  await archiveTransaction('readwrite', store => store.delete(ARCHIVE));
}
