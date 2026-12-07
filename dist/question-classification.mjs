import { careerCCandidate } from './career-c.mjs';
import { topicIdentity } from './topic-system.mjs';
// 分类只给候选；原卷模块、人工标签和作答/归因记录分开保存。
const clean = value => String(value || '').normalize('NFKC').replace(/\s+/g, '');
import { normalizeQuestionModule, normalizeQuestionPoint } from './question-vocabulary.mjs';
export { normalizeQuestionModule, normalizeQuestionPoint } from './question-vocabulary.mjs';
const find = (text, rules) => rules.find(([pattern]) => pattern.test(text))?.[1] || '';
const analogyStem = stem => !/下列|以下|正确|错误|哪项|多少|几个|何种|什么|说法|观点/.test(stem) && /^[^。！？?:：]{1,18}[:：][^。！？?:：]{1,18}(?:[:：][^。！？?:：]{1,18})?[。.]?$/.test(stem);
const definitionCount = stem => (stem.match(/是指|指的是|定义为|是(?:一种|一类|一个)/g)||[]).length;
const deductionAsk = ask => /可以(?:确定|推出)|能够推出|必然|一定为真|必定/.test(ask);
const conditional = stem => /如果|只有|只要|若|除非|所有|有的/.test(stem);
const arrangement = stem => /甲.*乙.*丙/.test(stem)&&/座位|名次|排名|排列|分配/.test(stem);
const shapeAsk = stem => /(?:选项|图形).*填入问号.*(?:规律|变化)/.test(stem);
const askOf = text => text.match(/(?:以下|下列|上述文段|这段文字|这段话|填入|依次填入|将以上|将上述)[^。！？]*[？?:：。]?$/)?.[0] || text.slice(-100);
function languagePoint(stem, ask, options) {
  if (/排序|排列.*语序|语句.*顺序/.test(ask)) return '语句排序';
  if (/接下来|接着.*讲|下文|紧接.*阐述/.test(ask)) return '接语选择';
  if (/标题/.test(ask)) return '标题填入';
  if (/意在|意图|旨在|意在强调/.test(ask)) return '中心理解-意图判断';
  if (/主旨|主要.*(?:说明|介绍|强调|表达|讲)|核心观点|概括.*恰当/.test(ask)) return '中心理解-主旨概括';
  if (/符合文意|不符合|理解.*正确|推断|无法.*得出/.test(ask)) return '细节判断';
  if (/最适合放在文中|填入.*(?:位置|哪一处)/.test(ask)) return '语句填空';
  if (/词语.*意思|含义|指的是/.test(ask)) return '词句理解';
  if (/填入|横线|空缺/.test(ask)) {
    if (/语句|句子/.test(ask) || (options.length === 4 && options.every(x => clean(x).length > 10))) return '语句填空';
    // 成语/实词不能仅凭四字长度确认，保留末端待核。
    return '';
  }
  return '';
}
function dataPoint(stem, material) {
  // 先判最后所求量；背景中出现“增速最高”不等于问增长率。
  const tail = stem.split(/[，,；;]/).at(-1), question = tail.length > 8 ? tail : stem;
  if (/以下|下列|上述资料/.test(stem) && /正确|错误|能够.*推出|不能.*推出/.test(stem)) return '综合判断';
  if (/年均/.test(question) && /增长率|增速/.test(question)) return '年均增长率';
  if (/年均/.test(question) && /增长|增加/.test(question)) return '年均增长量';
  if (/间隔.*增长率/.test(stem)) return '间隔增长率';
  if (/平均|每(?:人|家|户|个|位)|单位面积|单价|月均|人均|均值/.test(stem)) {
    if (/倍/.test(question)) return '平均数的倍数';
    if (/增长率|增速/.test(question)) return '两期平均数';
    if (/比上年|较上年|同比|比去年|比(?:19|20)\d{2}年/.test(question)) return '两期平均数'; // 统一父考点，增量/增率仍须结合选项单位复核。
    return /基期|上年同期/.test(stem) ? '基期平均数' : '现期平均数';
  }
  if (/比重|占比|占/.test(stem)) {
    if (/(?:比|较)(?:上年|去年|基期)(?:同期)?|百分点|高于|低于|上升|下降|提高|降低/.test(question)) return /上年|去年|同期|基期/.test(stem) ? '两期比重' : '比重差';
    return /基期|上年同期/.test(stem) ? '基期比重' : '识别与比重计算';
  }
  if (/倍/.test(question)) return '问法先行';
  if (/贡献率|拉动/.test(question)) return '增长贡献率与拉动';
  if (/增长量|增量/.test(stem) && /最大|最小|高低|从高到低|最多|最少/.test(question)) return '增长量比较';
  if (/(?:增加|增长|减少|下降|增减|多|少)了?(?:约|超过|不到)?多少|增长量|增量/.test(question)) return '增长量计算';
  if (/增长率|增速|增幅|增长.*%/.test(question)) return /最快|最慢|高低|从高到低|最高|最大/.test(question) ? '增长率比较' : '增长率计算';
  if (/之和|合计|累计/.test(stem)) return '加减法';
  if (/基期|上年同期.*(?:为|约|多少)/.test(stem)) return '基期量计算';
  const years=[...new Set((material.match(/(?:19|20)\d{2}(?=年)/g)||[]).map(Number))],target=Number(stem.match(/((?:19|20)\d{2})年/)?.[1]);
  if(years.length===1&&years[0]===target+1&&/同比(?:增长|下降|减少|增加)|增长率/.test(material)&&/(?:约为|多少|为多少)/.test(question))return '基期量计算';
  return '';
}
function quantityPoint(stem) {
  return find(stem, [
    [/工程|工效|效率|修路|合作.*完成|单独.*完成|完成.*天/, '工程问题'],
    [/利润|售价|定价|进价|折扣|折促销|打.*折|每年.*(?:支出|收入)/, '经济利润'],
    [/浓度|溶液.*(?:转移|混合)/, '浓度问题'],
    [/概率|可能性.*多少|随机.*(?:抽|取|选)/, '概率问题'],
    [/相遇|追及|车速|时速|路程|速度|出发.*到达/, '行程问题'],
    [/面积|体积|周长|直角|圆柱|圆锥|正方体|三角形/, '几何问题'],
    [/排列|排成|种.*(?:方案|方法)|(?:安排|选派).*种|多少种.*路线/, '排列组合'],
    [/至少.*(?:同时|参加)|两项.*都|至少.*一项|三项.*都/, '容斥原理'],
    [/年龄|岁数|今年.*岁/, '年龄问题'],
    [/每隔|星期|周期/, '周期问题'],
    [/最少|最多|最大|最小/, '最值问题'],
    [/倍|总共|合计|共\d+|一共/, '和差倍比'],
  ]);
}
function pointFor(module, stem, ask, options, material='') {
  if (module === '资料分析') return dataPoint(stem, material);
  if (module === '数量关系') return quantityPoint(stem);
  if (module === '言语理解') return languagePoint(stem, ask, options);
  if(module==='判断推理'){
    if(/根据(?:上述|以上|该).*?(?:定义|规定)|符合.*定义|属于.*定义/.test(stem)){
      if(/不属于|不符合/.test(ask))return '选非类定义';
      if(definitionCount(stem)>1)return '多定义辨析';
      if(definitionCount(stem)===1)return '单定义要件拆解';
    }
    if(deductionAsk(ask)&&arrangement(stem))return '组合排列（匹配与排序）';
    if(deductionAsk(ask)&&conditional(stem))return /所有|有的|有些/.test(stem)&&!/如果|只有|只要|若|除非/.test(stem)?'集合推理（所有/有些）':'翻译推理（假言与逆否）';
    if(shapeAsk(stem))return '图形推理';
    if(/正视图|主视图|左视图|俯视图|侧视图|三视图|六面体|四面体|立方体.*(?:展开|折叠)|(?:展开|折叠).*立方体|多面体.*展开图/.test(stem))return '空间重构（六面体/四面体/三视图）';
  }
  if (module === '判断推理') return /根据(?:上述|以上|该).*?(?:定义|规定)/.test(stem) ? '定义判断' : find(ask, [
    [/符合.*定义|属于.*定义|根据.*定义/, '定义判断'],
    [/削弱|质疑|反驳/, '逻辑判断-削弱'], [/前提|假设/, '逻辑判断-前提'], [/支持|加强/, '逻辑判断-加强'],
    [/真假|真话|假话/, '逻辑判断-真假话'],
  ]) || (/图形|折叠|立方体|纸盒|填入问号.*规律/.test(stem) ? '图形推理' : /对于|对应关系|之于.*相当于/.test(stem) || analogyStem(stem) ? '类比推理' : /定义|是指/.test(stem) && /属于|不属于|符合/.test(ask) ? '定义判断' : /只有|只要|如果.*那么|所有|有的/.test(stem) && /推出|推知|必然|得出/.test(ask) ? '逻辑判断-翻译推理' : '');
  if (module === '政治理论') return find(stem, [[/党的(?:二十|十九)届.*全会|党的二十大/,'党的二十大与重要全会精神'],[/习近平|新时代|党的十九大/,'习近平新时代中国特色社会主义思想'],[/党史|建党|党章/,'党史党建'],[/马克思|唯物|辩证/,'马原'],[/毛泽东|邓小平/,'毛中特']]);
  if (module === '常识判断') return find(stem, [[/宪法|民法|刑法|行政法|诉讼|法律|违法|广告法|隐私权/,'法律常识'],[/诗词|诗句|作家|文学|朝代|历史|成语|典故|对联|瓷器|宣言/,'历史人文'],[/地理|地形|气候|山脉|河流|经纬/,'地理常识'],[/货币|财政|经济|通货|税收/,'经济常识'],[/物理|化学|生物|细胞|元素|科学|光学|电流|能源|溶液|抗生素|伤口/,'科技常识'],[/军事|国防|军队/,'国防军事']]);
  return '';
}
export function classifyQuestion(q, { provided = false } = {}) {
  const stem = clean(q.stem), material = clean(q.material), options = q.options || [], ask = askOf(stem);
  const rawModule = q.originalModule || (provided || q.classificationConfirmed ? q.module : '') || '';
  const rawPoint = q.originalPoint || (provided || q.classificationConfirmed ? q.point : '') || '';
  const sourceModule = normalizeQuestionModule(rawModule), suppliedPoint = normalizeQuestionPoint(rawPoint);
  const explicitExam=q.examProfile||({'career-c':'职测C','career-a':'职测A',national:'行测',hainan:'行测'}[q.examId||q.exam])||'';
  const examText = clean(explicitExam || q.paper);
  const examProfile = ['行测','职测A','职测C'].includes(explicitExam)?explicitExam:/(?:职测|职业能力倾向测验|综合应用).*C类|联考C类.*职业能力倾向测验/.test(examText) ? '职测C' : /(?:职测|职业能力倾向测验).*A类|联考A类.*职业能力倾向测验/.test(examText) ? '职测A' : /国考|公务员|省考/.test(examText) ? '行测' : '待确认';
  const evidence = [], warnings = [];
  let candidate = '';
  const missing = !stem || /题目正在.*征集|题目暂缺|本题.*缺失/.test(stem);
  if (!missing) {
    if (/填入.*(?:横线|画横线)|文段|这段文字|这段话|语句.*排序|语序/.test(stem)) candidate = '言语理解';
    else if (/根据(?:上述|以上|该).*?(?:定义|规定)/.test(stem) || /符合.*定义|根据.*定义|属于.*定义|削弱|质疑|反驳|前提|加强|支持.*(?:论|观点)/.test(ask) || /图形|折叠|立方体.*展开|填入问号.*规律|之于.*相当于/.test(stem) || (/(?:主|左|正|俯|侧)视图/.test(stem) && !quantityPoint(stem)) || analogyStem(stem) || shapeAsk(stem) || deductionAsk(ask)&&(conditional(stem)||arrangement(stem))) candidate = '判断推理';
    else if ((material && /同比|亿元|万人|统计|增长率/.test(material) && /多少|比重|占|增长|平均|倍|排序|正确|错误/.test(stem)) || /根据.*(?:材料|资料|表|图).*(?:正确|错误|推出|多少)|同比.*(?:增长|增加).*多少|比重.*百分点|(?:19|20)\d{2}年.*(?:同比|占比|比重)/.test(stem)) candidate = '资料分析';
    else if (/习近平|党的(?:二十|十九)大|党的(?:二十|十九)届.*全会|马克思主义|党章|中国共产党/.test(stem)) candidate = '政治理论';
    else if (sourceModule !== '资料分析' && /几|多少|最少|最多|至少|种/.test(ask) && quantityPoint(stem)) candidate = '数量关系';
    else if (/下列|以下|关于/.test(stem) && /正确|错误|属于|不属于|对应/.test(ask) && pointFor('常识判断',stem,ask,options)) candidate = '常识判断';
  }
  const career = examProfile==='职测C'&&!missing?careerCCandidate({stem,material,originalModule:rawModule}):null;
  if(career)candidate=career.module;
  let module = career?.module || sourceModule || candidate;
  if(rawModule==='数量分析'&&!['资料分析','数量关系'].includes(module))module='';
  // 源卷常识内政治题仍保存源模块，标准映射可拆政治理论。
  if (sourceModule === '常识判断' && candidate === '政治理论' && !provided && !q.classificationConfirmed) module = '政治理论';
  if (rawModule) evidence.push(`原模块：${rawModule}`);
  if (candidate) evidence.push(`题面候选：${candidate}`);
  if(material)evidence.push('已结合关联材料文字；材料归属仍需核对');
  if(deductionAsk(ask)&&conditional(stem))evidence.push('条件命题＋必然推断设问');
  if(/根据.*定义/.test(stem)&&definitionCount(stem))evidence.push(`定义结构：${definitionCount(stem)}处定义表达`);
  const conflict = !career && !!(sourceModule && candidate && sourceModule !== candidate && !(sourceModule === '常识判断' && candidate === '政治理论'));
  if (conflict) warnings.push('原模块与题面候选不同，保留原模块，请人工核对。');
  let point = suppliedPoint || (missing || conflict ? '' : career?.point || pointFor(module, stem, ask, options, material));
  point = normalizeQuestionPoint(point);
  if (q.classificationConfirmed) { module = normalizeQuestionModule(q.module) || q.module || ''; point = q.point || ''; }
  if (missing) warnings.push('题面缺失：不根据默认答案推断考点。');
  if (!module) warnings.push('模块证据不足，待核对。');
  if (!point) warnings.push('细分考点证据不足，待核对；不使用默认标签补齐。');
  if (point === '图形推理') warnings.push('图形规律须结合原图确认，文字设问不能证明点线面或位置规律。');
  if (point === '类比推理') warnings.push('一级关系与二级辨析须核对选项，不能从短题干自动确认。');
  if (examProfile === '职测C') {evidence.push('C类独立档案；原卷数量分析含数学运算与资料分析，综合分析保留独立分类');if(career)evidence.push('C类结构候选；科学推理为学习分类，原卷模块保留');warnings.push('C类候选仍需核对题面、共享材料与图示；不以历史答对确认掌握。');}
  return { ...topicIdentity({module,point}), module, point, originalModule:rawModule, originalPoint:rawPoint, examProfile,
    classification: { version:1, source:provided?'表格提供':rawModule?'原卷模块':'题面候选', candidateModule:candidate, evidence, reviewRequired:!q.classificationConfirmed, conflict, moduleConfidence:sourceModule&&!conflict?'来源明确':candidate&&!conflict?'候选':'待核对', pointConfidence:suppliedPoint?'提供值待核':point?'候选':'待核对', finePointPending:!point||['图形推理','类比推理'].includes(point) }, warnings };
}
export function confirmQuestionClassification(q, module, point) {
  return { ...topicIdentity({module,point}), module, point, classificationConfirmed:!!(module && point), classification:{...q.classification,reviewRequired:!(module&&point),confirmedModule:module,confirmedPoint:point} };
}
