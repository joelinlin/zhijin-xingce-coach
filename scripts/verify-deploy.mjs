// 部署后访问验证：检查线上链接是否正常（每次部署后必须运行）
// 用法：node scripts/verify-deploy.mjs <url>
// 检查项：HTTP 200、无 "Local access only"、返回的是应用 HTML
import assert from 'node:assert';

const url = process.argv[2];
if (!url) { console.error('用法：node scripts/verify-deploy.mjs <线上链接>'); process.exit(1); }

const res = await fetch(url, { redirect: 'follow' });
const body = await res.text();

assert.equal(res.status, 200, `HTTP 状态异常：${res.status}`);
assert.ok(!/local access only/i.test(body), '出现 "Local access only"——服务以本地模式启动，公网访问被拒（检查 server.mjs 的 PUBLIC_DEPLOY/PORT 判定）');
assert.ok(/<html|<!doctype/i.test(body), '返回内容不是 HTML 页面');

console.log(`✅ 部署验证通过：HTTP ${res.status}，页面 ${body.length} 字节，无 Local access only`);
