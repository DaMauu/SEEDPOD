/* api-v2 配置契约检查：从主契约文件拆出，行为不变。 */
module.exports = async function (deps) {
  const { BASE, fetchA, check, need } = deps;

  await check('config 有 sys/user/limits', async () => {
    const j = await (await fetchA(BASE + '/api/config')).json();
    need(j.ok && j.data.sys && j.data.user && j.data.limits, '结构不完整');
    need(j.data.sys.audit === true, 'sys.audit 不为 true');
    const schema = require('../../src/features/settings/config-schema');
    Object.keys(schema.DEFAULTS).forEach(function (k) {
      const got = j.data.user[k], want = schema.DEFAULTS[k];
      const same = (got && typeof got === 'object') || (want && typeof want === 'object')
        ? JSON.stringify(got) === JSON.stringify(want)
        : got === want;
      need(same, '默认值漂移：' + k + '=' + JSON.stringify(got));
    });
  });

  await check('publishTargets 保存时 targetHost 跟随第一个站', async () => {
    const before = (await (await fetchA(BASE + '/api/config')).json()).data.user;
    const r = await (await fetchA(BASE + '/api/config/user', {
      method: 'PATCH', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ publishTargets: ['a.example', 'b.example'] })
    })).json();
    need(r.ok, '保存失败：' + JSON.stringify(r));
    need(r.data.targetHost === 'a.example', 'targetHost 没跟随：' + JSON.stringify(r.data.targetHost));
    await fetchA(BASE + '/api/config/user', {
      method: 'PATCH', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ targetHost: before.targetHost || '', publishTargets: Array.isArray(before.publishTargets) ? before.publishTargets : [] })
    });
  });

};
