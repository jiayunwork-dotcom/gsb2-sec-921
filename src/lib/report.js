// 页面错误上报：未捕获的异常和未处理的 Promise 拒绝都发到 /api/errors。
// 接收端把每个请求体原样存成一行 JSON，排查时交给 `npm run trace`。

const ENDPOINT = '/api/errors';

function send(payload) {
  const body = JSON.stringify({
    page: location.pathname + location.search,
    time: new Date().toISOString(),
    ...payload,
  });
  if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
    navigator.sendBeacon(ENDPOINT, body);
    return;
  }
  fetch(ENDPOINT, { method: 'POST', body, keepalive: true, headers: { 'content-type': 'application/json' } });
}

function describe(reason) {
  if (reason instanceof Error) {
    return { message: reason.message, stack: reason.stack || '' };
  }
  return { message: String(reason), stack: '' };
}

export function installReporter(target = window) {
  target.addEventListener('error', (event) => {
    send(event.error ? describe(event.error) : { message: event.message, stack: '' });
  });
  target.addEventListener('unhandledrejection', (event) => {
    send(describe(event.reason));
  });
}
