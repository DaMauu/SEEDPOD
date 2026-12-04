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

};
