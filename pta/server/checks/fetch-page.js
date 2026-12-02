/* 页面 GET 夹具：浏览器头 + Connection: close；ECONNRESET 退避重试一次。 */
const http = require('http');
const { fetchPage } = require('../src/infra/fetch-page');
const results = [];
function check(name, fn) {
  return Promise.resolve().then(fn)
    .then(function () { results.push([true, name, '']); })
    .catch(function (e) { results.push([false, name, e && e.message ? e.message : String(e)]); });
}
function need(c, m) { if (!c) throw new Error(m); }

(async function () {
  let hits = 0;
  let seen = null;
  const server = http.createServer(function (req, res) {
    hits++;
    if (hits === 1) { seen = req.headers; try { req.socket.destroy(); } catch (e) { /* 忽略 */ } return; }
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end('ok');
  });
  await new Promise(function (r) { server.listen(0, '127.0.0.1', r); });
  const base = 'http://127.0.0.1:' + server.address().port;

  await check('连接被重置后退避重试一次', async function () {
    hits = 0;
    const r = await fetchPage(base + '/page', { retries: 1, retryDelayMs: 0, timeoutMs: 5000, referer: base + '/list' });
    need(r.status === 200, '重试后没成功：' + r.status);
    need(hits === 2, '请求次数不对：' + hits);
    need(seen && seen.connection === 'close', '没带 Connection: close：' + JSON.stringify(seen));
    need(seen && seen.referer === base + '/list', '没带 Referer：' + JSON.stringify(seen));
    need(seen && /text\/html/.test(String(seen.accept || '')), '没带 Accept：' + JSON.stringify(seen));
  });

  await check('HTTP 404 不重试', async function () {
    hits = 0;
    const s2 = http.createServer(function (req, res) { hits++; res.writeHead(404); res.end('missing'); });
    await new Promise(function (r) { s2.listen(0, '127.0.0.1', r); });
    const u = 'http://127.0.0.1:' + s2.address().port + '/missing';
    const r = await fetchPage(u, { retries: 1, retryDelayMs: 0, timeoutMs: 5000 });
    s2.close();
    need(r.status === 404, '404 状态不对：' + r.status);
    need(hits === 1, '404 不该重试：' + hits);
  });

  server.close();
  const pass = results.filter(function (r) { return r[0]; }).length;
  results.forEach(function (r) { console.log((r[0] ? 'PASS  ' : 'FAIL  ') + r[1] + (r[2] ? '  → ' + r[2] : '')); });
  console.log('\n' + pass + '/' + results.length + ' 通过');
  process.exit(pass === results.length ? 0 : 1);
})();
