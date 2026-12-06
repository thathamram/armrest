// Offline check: load the game once with a server up, stop the server,
// then open a board link and confirm it renders from the service worker cache.
import { spawn, execSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = process.argv[2] || '/tmp';
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const WEB = 8765, DBG = 9333, ORIGIN = `http://127.0.0.1:${WEB}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));

const srv = spawn('python3', ['-m', 'http.server', String(WEB), '--bind', '127.0.0.1'], { cwd: root, stdio: 'ignore' });
const prof = execSync('mktemp -d /tmp/armrest-prof.XXXX').toString().trim();
const chrome = spawn(CHROME, ['--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-gpu',
  '--hide-scrollbars', `--remote-debugging-port=${DBG}`, `--user-data-dir=${prof}`, 'about:blank'], { stdio: 'ignore' });
const done = code => { try { chrome.kill(); srv.kill(); } catch {}
  setTimeout(() => { execSync(`rm -rf ${prof} || true`); process.exit(code); }, 500); };
process.on('uncaughtException', e => { console.log('ERROR', e.message); done(1); });
setTimeout(() => { console.log('TIMEOUT'); done(2); }, 60000);

let page;
for (let i = 0; i < 40 && !page; i++) {
  await sleep(250);
  try { page = (await (await fetch(`http://127.0.0.1:${DBG}/json`)).json()).find(t => t.type === 'page'); } catch {}
}
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise(r => ws.onopen = r);
let id = 0; const pend = new Map();
ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
const cdp = (method, params = {}) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async expr => {
  const m = await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (m.result?.exceptionDetails) throw new Error(JSON.stringify(m.result.exceptionDetails));
  return m.result?.result?.value;
};
const go = async url => {
  await cdp('Page.navigate', { url: 'about:blank' }); await sleep(200);
  await cdp('Page.navigate', { url });
  for (let i = 0; i < 40; i++) { await sleep(150); if (await ev('document.readyState') === 'complete') return; }
};
const shot = async name => {
  const m = await cdp('Page.captureScreenshot', { format: 'png' });
  writeFileSync(path.join(out, name), Buffer.from(m.result.data, 'base64'));
};
const check = (label, ok) => { console.log((ok ? 'PASS ' : 'FAIL ') + label); if (!ok) failed++; };
let failed = 0;

await cdp('Page.enable'); await cdp('Runtime.enable');
await cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });

// 1. First visit online: service worker installs and caches the page.
await go(ORIGIN + '/');
const cached = await ev(`navigator.serviceWorker.ready.then(async () => {
  for (let i = 0; i < 40; i++) { if (await caches.match('index.html')) return true; await new Promise(r => setTimeout(r, 100)); }
  return false; })`);
check('service worker cached index.html', cached);
await sleep(400);
check('badge says saved', (await ev(`document.querySelector('#offline').textContent`)).includes('Saved for offline'));
await shot('armrest-setup.png');

// 2. Rules: play full random games and check the scoring invariants.
const rules = await ev(`(() => {
  const A = window.__armrest, res = [];
  for (const [rows, names] of [[2, ['A','B']], [3, ['A','B','C']], [4, ['A','B','C','D']]]) {
    for (let t = 0; t < 50; t++) {
      A.open('#1/test/' + rows + '/' + names.join(',') + '/');
      const g = A.geo(rows), order = [...Array(g.total).keys()].sort(() => Math.random() - .5);
      try { for (const m of order) A.move(m); } catch (e) { return JSON.stringify({rows, t, Grows: A.G && A.G.rows, hash: location.hash, err: String(e)}); }
      const s = A.replay(), back = A.dec(A.enc());
      res.push(s.done && s.scores.reduce((a, b) => a + b, 0) === g.boxes.length
        && s.owner.every(o => o >= 0) && back && back.moves.join() === A.G.moves.join());
    }
  }
  // A move that closes a seat keeps the same player; one that doesn't passes the turn.
  A.open('#1/test/2/A,B/');
  const g = A.geo(2), sides = g.boxes[0].sides;
  A.move(sides[0]); const p1 = A.replay().p;
  A.move(sides[1]); A.move(sides[2]); const before = A.replay().p;
  A.move(sides[3]); const after = A.replay();
  res.push(p1 === 1 && after.p === before && after.owner[0] === before);
  return res.every(Boolean) ? 'ok' : res.map(Number).join('');
})()`);
console.log('rules:', rules); check('150 random games score correctly, links round-trip, extra turn on a claim', rules === 'ok');

// 3. Make a mid-game board to use as the "AirDropped" link.
const link = await ev(`(() => {
  const A = window.__armrest;
  A.open('#1/k7qz/3/Ram,Wes,Jon/');
  const g = A.geo(3); let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const order = [...Array(g.total).keys()].sort(() => rnd() - .5);
  for (const m of order.slice(0, 31)) A.move(m);
  return "#" + A.enc();
})()`);

// 4. Server off. Open the link fresh, as Safari would after an AirDrop.
srv.kill(); await sleep(400);
check('server is down', (await ev(`fetch('/nope?' + Math.random()).then(() => 'up', () => 'down')`)) === 'down');
await go(ORIGIN + '/' + link);
const st = await ev(`({ game: !document.querySelector('#game').hidden, moves: window.__armrest.G && window.__armrest.G.moves.length,
  status: document.querySelector('#status').textContent, scores: [...document.querySelectorAll('#score .s')].map(e => e.textContent) })`);
console.log('offline board:', JSON.stringify(st));
check('board link opens offline with the right state', st.game && st.moves === 31);
await shot('armrest-offline-board.png');

// 5. Make one move offline so the Send state shows.
await ev(`(() => { const A = window.__armrest, s = A.replay();
  for (let i = 0; i < s.g.total; i++) if (s.by[i] < 0) { A.move(i); if (A.replay().p !== s.p) break; } })()`);
await shot('armrest-after-move.png');
console.log('after move:', await ev(`document.querySelector('#status').textContent + ' | ' + document.querySelector('#send').textContent`));

done(failed ? 1 : 0);
