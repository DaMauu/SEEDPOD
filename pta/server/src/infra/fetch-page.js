/* 页面 GET 统一出口：浏览器头、Connection: close、ECONNRESET 退避重试一次。
   只用于 GET；上传/删除等写请求不要走这里，避免重试造成重复提交。 */
const DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const RETRY_CODES = ['ECONNRESET', 'ETIMEDOUT', 'ECONNREFUSED', 'EPIPE', 'UND_ERR_SOCKET', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT'];

function sleep(ms) {
  return new Promise(function (resolve) { setTimeout(resolve, ms); });
}

function errorCode(e) {
  if (!e) return '';
  return String(e.code || (e.cause && e.cause.code) || '');
}

async function fetchPage(url, opts) {
  const o = opts || {};
  const retries = o.retries === undefined ? 1 : Math.max(0, Number(o.retries) || 0);
  const retryDelayMs = o.retryDelayMs === undefined ? 30000 : Math.max(0, Number(o.retryDelayMs) || 0);
  const headers = Object.assign({
    'user-agent': DEFAULT_UA,
    accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
    'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
    'cache-control': 'no-cache',
    pragma: 'no-cache',
    connection: 'close'
  }, o.headers || {});
  if (o.referer && !headers.referer) headers.referer = o.referer;
  let last = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fetch(url, {
        method: 'GET',
        headers: headers,
        redirect: o.redirect || 'manual',
        signal: AbortSignal.timeout(Number(o.timeoutMs) || 25000)
      });
    } catch (e) {
      last = e;
      const code = errorCode(e);
      if (attempt >= retries || RETRY_CODES.indexOf(code) < 0) throw e;
      if (typeof o.onRetry === 'function') {
        try { o.onRetry({ attempt: attempt + 1, code: code }); } catch (e2) { /* 日志失败不影响重试 */ }
      }
      if (retryDelayMs) await sleep(retryDelayMs);
    }
  }
  throw last;
}

module.exports = { fetchPage, errorCode, RETRY_CODES };
