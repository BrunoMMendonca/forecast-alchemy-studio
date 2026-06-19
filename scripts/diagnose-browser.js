const endpoint = process.env.CDP_ENDPOINT || 'http://127.0.0.1:9223';
const appUrl = process.env.APP_URL || 'http://127.0.0.1:8080';
const token = process.env.SESSION_TOKEN;

const target = await fetch(`${endpoint}/json/new?${encodeURIComponent(`${appUrl}/`)}`, {
  method: 'PUT'
}).then(response => response.json());
const socket = new WebSocket(target.webSocketDebuggerUrl);
const pending = new Map();
const events = [];
let sequence = 0;

const send = (method, params = {}) => new Promise((resolve, reject) => {
  const id = ++sequence;
  pending.set(id, { resolve, reject });
  socket.send(JSON.stringify({ id, method, params }));
});

socket.addEventListener('message', event => {
  const message = JSON.parse(event.data);
  if (message.id && pending.has(message.id)) {
    const request = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) request.reject(new Error(message.error.message));
    else request.resolve(message.result);
    return;
  }
  if (
    message.method === 'Runtime.exceptionThrown'
    || message.method === 'Log.entryAdded'
    || message.method === 'Runtime.consoleAPICalled'
  ) {
    events.push(message);
  }
});

await new Promise((resolve, reject) => {
  socket.addEventListener('open', resolve, { once: true });
  socket.addEventListener('error', reject, { once: true });
});

await send('Runtime.enable');
await send('Log.enable');
await send('Page.enable');
await new Promise(resolve => setTimeout(resolve, 1000));
if (token) {
  await send('Runtime.evaluate', {
    expression: `localStorage.setItem('sessionToken', ${JSON.stringify(token)})`
  });
}
await send('Page.navigate', { url: `${appUrl}/forecast` });
await new Promise(resolve => setTimeout(resolve, 5000));

const state = await send('Runtime.evaluate', {
  expression: `JSON.stringify({
    url: location.href,
    title: document.title,
    text: document.body.innerText.slice(0, 1000),
    html: document.getElementById('root')?.innerHTML.slice(0, 1000),
    bodyBackground: getComputedStyle(document.body).backgroundColor
  })`,
  returnByValue: true
});

console.log(state.result.value);
for (const event of events) {
  console.log(JSON.stringify(event));
}
socket.close();
