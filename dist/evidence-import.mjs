// 历史作答是来源证据，不是本应用里的重做、独立新题或三关成绩。
const clean = value => String(value || '').normalize('NFKC').replace(/[\s，,。:：;；（）()]/g, '');
const paperKey = q => `${clean(q.paper)}|${String(q.qno ?? '')}`;
const optionsText = q => (q.options||[]).map((value,i) => clean(String(value).replace(new RegExp('^\\s*'+ 'ABCD'[i] +'[.、．：:]\\s*'),'')));
const sameText = (a,b) => {
  const left=optionsText(a),right=optionsText(b);
  return !/图形|如图|图示|下图|上图/.test(a.stem+' '+b.stem) && left.length===4 && left.every(Boolean) && right.length===4 && right.every(Boolean)
    && clean(a.stem) === clean(b.stem) && JSON.stringify(left) === JSON.stringify(right);
};
export function matchEvidenceQuestion(questions, incoming) {
  const exact = questions.filter(q => q.id === incoming.id || q.sourceQuestionKey && q.sourceQuestionKey === incoming.sourceQuestionKey);
  if (exact.length === 1) return { question:exact[0] };
  if (exact.length > 1) return { conflict:'来源编号对应多条已有题，待核对' };
  const sameNumber = questions.filter(q => q.paper && incoming.paper && String(q.qno||'') && paperKey(q) === paperKey(incoming));
  const same = sameNumber.filter(q => sameText(q,incoming));
  if (same.length === 1) return { question:same[0] };
  if (sameNumber.length) return { conflict:'同卷同题号的题面不同或存在多条，请人工关联；不自动覆盖或重复收题' };
  return {};
}
export function appendEvidence(existing, incoming) {
  const result=structuredClone(existing), known=new Map((result.sourceAttempts||[]).map(a=>[a.id,a]));
  let added=0;const conflicts=[];
  for(const row of incoming.sourceAttempts||[]) {
    if(!row || typeof row.id!=='string' || !row.id || !['错误','未作答','正确'].includes(row.result) || !/^[A-D]$/.test(row.standardAnswer||'')) throw new TypeError('历史作答缺少稳定编号、结果或可靠答案');
    if(!['', 'A','B','C','D'].includes(row.answer??'') || (row.result==='未作答' ? !!row.answer : !row.answer || (row.answer===row.standardAnswer)!==(row.result==='正确')))throw new TypeError('历史结果与答案记录不一致');
    if(row.seconds!=null || row.independent!=null)throw new TypeError('PDF历史作答不能附带未经确认的用时或独立性');
    if(known.has(row.id)) {if(JSON.stringify(known.get(row.id))!==JSON.stringify(row))conflicts.push(row.id);continue;}
    // 同一原PDF同一题可能从日常解析或旧导入包进入，编号不同也不能重复记账。
    const sameSource=row.sourceHash&&row.questionNumber!=null?[...known.values()].find(a=>a.sourceHash===row.sourceHash&&String(a.questionNumber)===String(row.questionNumber)):null;
    if(sameSource){if(sameSource.answer!==row.answer||sameSource.standardAnswer!==row.standardAnswer||sameSource.result!==row.result)conflicts.push(row.id);continue;}
    const copy=structuredClone(row);known.set(row.id,copy);added++;
  }
  result.sourceAttempts=[...known.values()];
  // 原分类、笔记、错因、三关及复习日志均保留；新线索另存，不替换已确认项。
  const evidence=result.importEvidence||[];
  for(const item of incoming.importEvidence||[])if(!evidence.some(e=>e.id===item.id))evidence.push(structuredClone(item));
  if(evidence.length)result.importEvidence=evidence;
  return {question:result,added,conflicts};
}
