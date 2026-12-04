/* api-v2 队列批量检查：从主契约文件拆出，行为不变。 */
module.exports = async function (deps) {
  const { BASE, fetchA, check, need } = deps;

  await check('队列批量按 fromStatus', async () => {
    await fetchA(BASE + '/api/queue', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Bulk One', status: 'pending', site: 'demo-a.example' })
    });
    await fetchA(BASE + '/api/queue', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Bulk Two', status: 'pending', site: 'demo-a.example' })
    });
    const j = await (await fetchA(BASE + '/api/queue/bulk', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ fromStatus: 'pending', action: 'approve' })
    })).json();
    need(j.ok && j.data.changed >= 2, '批量批准没生效：' + JSON.stringify(j));
    const g = await (await fetchA(BASE + '/api/queue?status=approved&q=Bulk')).json();
    need(g.ok && g.data.matched === 2, '批量后状态不对：' + g.data.matched);
  });

};
