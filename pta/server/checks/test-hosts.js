/* 额外测试目标站：test./本机默认算测试站；配置白名单里的 host 也算。 */
const { isTestHost } = require('../src/features/publish/test-hosts');
const { normalizeTargets, DEFAULTS } = require('../src/features/settings/config-schema');
const results = [];
function check(name, fn) { try { fn(); results.push([true, name, '']); } catch (e) { results.push([false, name, e && e.message ? e.message : String(e)]); } }
function need(c, m) { if (!c) throw new Error(m); }

check('默认 test./127./localhost 算测试站', function () {
  need(isTestHost('test.pterclub.net', {}) === true, 'test. 前缀没认');
  need(isTestHost('127.0.0.1', {}) === true, '本机没认');
  need(isTestHost('localhost', {}) === true, 'localhost 没认');
  need(isTestHost('darkland.top', {}) === false, '普通站不该默认算测试');
});

check('配置 testTargets 后额外测试站生效', function () {
  const cfg = { testTargets: ['darkland.top'] };
  need(isTestHost('darkland.top', cfg) === true, '白名单没生效');
  need(isTestHost('DARKLAND.TOP', cfg) === true, '大小写没归一');
  need(isTestHost('other.example', cfg) === false, '白名单外不该放行');
  need(DEFAULTS.testTargets.length === 0, '默认白名单应为空');
});

check('testTargets 归一：去协议/路径、小写、去重、拒绝坏值', function () {
  const out = normalizeTargets([' DarkLand.Top ', 'https://darkland.top/path', 'darkland.top', 'not a host', '', 'a.example']);
  need(out.length === 2 && out[0] === 'darkland.top' && out[1] === 'a.example', '归一结果不对：' + JSON.stringify(out));
  need(normalizeTargets('a.example,b.example').length === 2, '逗号字符串没拆');
});

for (const [ok, name, why] of results) console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok ? '' : '  → ' + why));
const failed = results.filter(function (r) { return !r[0]; }).length;
console.log('\n' + (results.length - failed) + '/' + results.length + ' 通过');
process.exit(failed ? 1 : 0);
