// izle.mjs testleri icin sahte servisler: gateway (/gw/health, /gw/v1/models), ntfy, npm, GitHub, belge.
// Gercek aga dokunmaz. Davranis POST /_ctl ile degistirilir. Gelen bildirimler ntfy.jsonl'e yazilir.
import http from 'node:http';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const DIR = process.env.IZLE_MOCK_DIR;
const PORT = Number(process.env.IZLE_MOCK_PORT || 8790);
if (!DIR) { console.error('IZLE_MOCK_DIR gerekli'); process.exit(1); }
mkdirSync(DIR, { recursive: true });

// health: ok | noag | degraded | devnet | notlive | e503json | e502html | e403 | drop
// models: ok | e500 | bad | drop
const c = { health: 'ok', models: 'ok', modelListesi: ['qwen/qwen3-14b'], ntfy: 'ok', npm: '0.9.1' };

function json(res, kod, govde) { res.writeHead(kod, { 'content-type': 'application/json' }); res.end(JSON.stringify(govde)); }

function health(res) {
  const ag = { network: 'testnet', status: 'live' };
  switch (c.health) {
    case 'ok': return json(res, 200, { status: 'ok', network: ag });
    case 'noag': return json(res, 200, { status: 'ok' });
    case 'degraded': return json(res, 200, { status: 'degraded', network: ag });
    case 'devnet': return json(res, 200, { status: 'ok', network: { network: 'devnet', status: 'live' } });
    case 'notlive': return json(res, 200, { status: 'ok', network: { network: 'testnet', status: 'paused' } });
    case 'e503json': return json(res, 503, { status: 'unavailable', network: ag });
    case 'e502html': res.writeHead(502, { 'content-type': 'text/html' }); return res.end('<html>bad gateway</html>');
    case 'e403': res.writeHead(403, { 'content-type': 'text/plain' }); return res.end('forbidden');
    default: return res.socket.destroy();
  }
}

function models(res) {
  if (c.models === 'drop') return res.socket.destroy();
  if (c.models === 'e500') return json(res, 500, { error: 'x' });
  if (c.models === 'bad') return json(res, 200, { foo: 1 });
  return json(res, 200, {
    object: 'list', total_count: c.modelListesi.length,
    data: c.modelListesi.map((id) => ({ id, 'x-flop': { capacity_tpm: 639, price_sources: [{ miner_address: '5Madenci1' }, { miner_address: '5Madenci2' }] } })),
  });
}

const srv = http.createServer((req, res) => {
  let govde = '';
  req.on('data', (d) => { govde += d; });
  req.on('end', () => {
    const u = new URL(req.url, 'http://x');
    if (req.method === 'POST' && u.pathname === '/_ctl') { Object.assign(c, JSON.parse(govde || '{}')); return json(res, 200, c); }
    if (u.pathname === '/gw/health') return health(res);
    if (u.pathname === '/gw/v1/models') return models(res);
    if (req.method === 'POST' && u.pathname.startsWith('/ntfy/')) {
      if (c.ntfy !== 'ok') return json(res, 500, { error: 'ntfy kapali' });
      appendFileSync(path.join(DIR, 'ntfy.jsonl'), JSON.stringify({ konu: decodeURIComponent(u.pathname.slice(6)), baslik: req.headers.title || '', govde }) + '\n');
      return json(res, 200, { ok: true });
    }
    if (u.pathname === '/npm') return json(res, 200, { version: c.npm });
    if (/^\/gh\/\d+$/.test(u.pathname)) return json(res, 200, { state: 'open', title: 'test issue' });
    if (/^\/gh\/\d+\/comments$/.test(u.pathname)) return json(res, 200, []);
    if (u.pathname === '/belge') { res.writeHead(200, { 'content-type': 'text/plain' }); return res.end('giris\n# Bolum\nmetin\n'); }
    json(res, 404, { error: 'yok' });
  });
});
srv.listen(PORT, '127.0.0.1', () => writeFileSync(path.join(DIR, 'ready'), 'ok'));
