import test from 'node:test';
import assert from 'node:assert/strict';
import { topicDirectory, topicMatches, topicDetail } from '../web/topic-library-view.mjs';
import { TOPIC_REGISTRY } from '../web/topic-system.mjs';

// 考点索引交互重构 v1：可在 DOM 字符串层断言的结构契约。
// 浏览器端 18 条验收行为另见 topic-index-ux-browser.mjs。

const maxDetailsNesting=html=>{const tokens=html.match(/<\/?details\b[^>]*>/g)||[];let depth=0,worst=0;for(const token of tokens){if(token.startsWith('</'))depth=Math.max(0,depth-1);else{depth+=1;worst=Math.max(worst,depth);}}return worst;};
const TOPIC_A=TOPIC_REGISTRY.find(n=>n.module==='资料分析'&&n.title==='两期比重');
const QUESTION={id:'q1',module:'资料分析',point:'两期比重',examProfile:'职测A',paper:'验收构造卷',qno:'1',status:'待复盘',stage:1};

test('考点目录：全部模块下呈「模块→考点」两层，无分组层 details，组名下放到考点项 small',()=>{
  const html=topicDirectory('','').split('<h3>考点学习路径')[1];
  assert.equal(maxDetailsNesting(html),1);
  assert.match(html,/data-topic-open="[^"]+" aria-current="false">[^<]+<small>[^<]+ · (题型或领域|细分考点)<\/small>/);
});

test('考点目录：选中模块 tab 后保留「分组→考点」两层，分组计数可见且默认收起',()=>{
  const html=topicDirectory('资料分析','').split('<h3>考点学习路径')[1];
  assert.equal(maxDetailsNesting(html),2);
  assert.match(html,/data-kb-folder="topic\|资料分析\|[^"]+"/);
  assert.ok(!/<details data-kb-folder="topic\|资料分析\|[^"]+" open>/.test(html),'分组 details 默认收起');
  assert.match(html,/<summary>[^<]+<small>\d+<\/small>/,'各层计数保留');
});

test('考点目录：展开记忆经 folderState 生效，翻考点/换模块不强制重置',()=>{
  const html=topicDirectory('资料分析','','',(key,def)=>key.endsWith('|复盘体系')?true:def);
  assert.match(html,/<details data-kb-folder="topic\|资料分析\|复盘体系" open>/);
  assert.ok(!/<details data-kb-folder="topic\|资料分析\|公式主类（细分待核）" open>/.test(html),'未指定的分组保持默认收起');
  const modOpen=topicDirectory('资料分析','','').includes('<details data-kb-folder="topic|资料分析" open>');
  assert.ok(modOpen,'选中模块 tab 时该模块层默认展开');
});

test('考点目录：考点项 aria-current 定位唯一且指向选中考点',()=>{
  const html=topicDirectory('资料分析','',TOPIC_A.id);
  assert.match(html,new RegExp(`data-topic-open="${TOPIC_A.id}" aria-current="true"`));
  assert.equal((html.match(/aria-current="true"/g)||[]).length,1);
});

test('考点目录：无匹配考点时保留目录块并显示占位，不整体隐藏',()=>{
  const html=topicDirectory('','无匹配xyzqq');
  assert.match(html,/考点学习路径 <small>0<\/small>/);
  assert.match(html,/无匹配考点/);
});

test('考点详情：返回按钮与面包屑直出，识别线索/边界/步骤直出，两个 details 默认收起，练习按钮唯一 primary',()=>{
  const html=topicDetail(TOPIC_A.id,[QUESTION],[],'职测A','返回搜索结果');
  assert.match(html,/class="kb-detail-head"><button type="button" class="btn ghost small" data-kb-overview>返回搜索结果<\/button>/);
  assert.ok(html.includes(`class="kb-breadcrumb">${TOPIC_A.module} / ${TOPIC_A.group} / ${TOPIC_A.level}<`),'面包屑直出（模块不可点）');
  assert.ok(html.includes('<h4>识别线索</h4>'));
  assert.ok(!html.includes('<details class="kb-section" open><summary>错因、纠正动作与核验问题'),'错因 details 默认收起');
  assert.ok(!html.includes('<details class="kb-section" open><summary>原题复习与新题迁移'),'原题复习 details 默认收起');
  assert.equal((html.match(/data-topic-practice=/g)||[]).length,1);
  assert.match(html,/class="btn primary" data-topic-practice/);
  const fallback=topicDetail(TOPIC_A.id,[],[],'');
  assert.match(fallback,/data-kb-overview>返回知识全貌<\/button>/,'来源栈空兜底=概览');
});

test('口径不变：topicMatches 匹配语义与注册顺序不因重构改变',()=>{
  const rows=topicMatches('资料分析','');
  assert.ok(rows.length===68);
  assert.equal(topicMatches('资料分析','两期比重')[0].id,TOPIC_A.id);
  assert.equal(topicMatches('','无匹配xyzqq').length,0);
});
