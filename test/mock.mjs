// TEST ICIN sahte zincir (WS JSON-RPC) + sahte faucet (HTTP). Gercek aga dokunmaz. test/test.sh calistirir.
// - Faucet imzayi resmi tarifteki metin uzerinden sr25519 ile gercekten dogrular, nonce string olmali.
// - Zincir: bloklar, extrinsic'ler ve system.events gercek metadata ile kodlanir; claim islemi
//   faucetin dondurdugu txHash ile ayni hash'e sahip bir extrinsic olarak bir bloga konur.
import http from 'node:http';
import { writeFileSync, appendFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { WebSocketServer } from 'ws';
import { TypeRegistry, Metadata } from '@polkadot/types';
import metaHex from '@polkadot/types-support/metadata/static-substrate';
import { cryptoWaitReady, signatureVerify, blake2AsHex, decodeAddress } from '@polkadot/util-crypto';
import { u8aConcat } from '@polkadot/util';

const GEN = '0x918abd58fb16306b30ef3886514cfaebffecb4de43e82b6f8ec4795c43cfd800';
const WS_PORT = Number(process.env.MOCK_WS_PORT || 9944), HTTP_PORT = Number(process.env.MOCK_HTTP_PORT || 8787);
const MOCK_DIR = process.env.MOCK_DIR || '/tmp/flop-mock';
mkdirSync(MOCK_DIR, { recursive: true });
const POSTLOG = path.join(MOCK_DIR, 'posts.jsonl');
const EVENTS_KEY = '0x26aa394eea5630e07c48ae0c9558cef780d41e5e16056765bc8461851072c9d7';
const FAUCET_HESAP = '5Dz3dkFP8yvbFysDYemEx1jagExCLVm8BpeSVaBVGi9zfFEs';
const BASKA = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const BIR_FLOP = 10n ** 18n;

await cryptoWaitReady();
const registry = new TypeRegistry();
const metadata = new Metadata(registry, metaHex);
registry.setMetadata(metadata);
const pallets = metadata.asLatest.pallets;
function eventU8a(palletName, method, values) {
  const p = pallets.find((x) => x.name.toString() === palletName);
  const v = registry.lookup.getSiType(p.events.unwrap().type).def.asVariant.variants.find((x) => x.name.toString() === method);
  return u8aConcat(new Uint8Array([p.index.toNumber(), v.index.toNumber()]), ...v.fields.map((f, i) => registry.createType(registry.createLookupType(f.type), values[i]).toU8a()));
}
const sysIdx = pallets.find((p) => p.name.toString() === 'System').index.toNumber();
function remarkExt(metin) { return registry.createType('Extrinsic', registry.createType('Call', { callIndex: [sysIdx, 0], args: { remark: metin } })); }
const DI = { weight: { refTime: 1, proofSize: 1 }, class: 'Normal', paysFee: 'Yes' };

const ctl = { queue: [], eventsHata: 0, healthReady: true, healthMode: null, finalizeAfter: 2, faucetStatus: 'open', chainGenesis: GEN, rpcGenesis: GEN };
let blok = 1000;                 // finalized blok numarasi
const bloklar = new Map();       // n -> { ext: [hex], events: hex }
const krediler = [];             // { blok, adres, miktar }
const txByNonce = new Map();
const hashToN = new Map();
function hashOf(n) { const h = n === 0 ? ctl.rpcGenesis : blake2AsHex('blok' + n); hashToN.set(h, n); return h; }
function nOf(h) { if (h === undefined || h === null) return blok; if (!hashToN.has(h)) { for (let i = Math.max(0, blok - 5000); i <= blok + 500; i++) hashOf(i); } return hashToN.has(h) ? hashToN.get(h) : blok; }
const dolgu = remarkExt('dolgu').toHex();
function blokIcerik(n) { return bloklar.get(n) || { ext: [dolgu], events: registry.createType('Vec<FrameSystemEventRecord>', []).toHex() }; }
function header(n) { return { parentHash: hashOf(Math.max(0, n - 1)), number: '0x' + n.toString(16), stateRoot: blake2AsHex('s' + n), extrinsicsRoot: blake2AsHex('e' + n), digest: { logs: [] } }; }
function bakiye(adres, n) { let b = 0n; for (const k of krediler) if (k.adres === adres && k.blok <= n) b += k.miktar; return b; }
let sorguAdres = null;  // son claim adresi (hesap anahtarindan adres cozmek yerine)
function accountHex(n) { return registry.createType('AccountInfo', { nonce: 0, consumers: 0, providers: 1, sufficients: 0, data: { free: sorguAdres ? bakiye(sorguAdres, n) : 0n, reserved: 0, frozen: 0, flags: 0 } }).toHex(); }

// Claim islemini bir sonraki bloklardan birine koy. tur: ok | fail | other | none
function islemKoy(nonce, adres, tur) {
  const ext = remarkExt('faucet-claim-' + nonce);
  const tx = ext.hash.toHex();
  if (tur === 'none') return tx;
  const n = blok + Math.max(1, ctl.finalizeAfter);
  const kayit = [];
  if (tur === 'ok') kayit.push({ phase: { ApplyExtrinsic: 1 }, event: eventU8a('Balances', 'Transfer', [FAUCET_HESAP, adres, 10n * BIR_FLOP]), topics: [] });
  if (tur === 'other') kayit.push({ phase: { ApplyExtrinsic: 1 }, event: eventU8a('Balances', 'Transfer', [FAUCET_HESAP, BASKA, 10n * BIR_FLOP]), topics: [] });
  // ayni blokta baska bir islemin bize aktarimi: index 2 (yaniltici olmamali)
  kayit.push({ phase: { ApplyExtrinsic: 2 }, event: eventU8a('Balances', 'Transfer', [FAUCET_HESAP, adres, 7n]), topics: [] });
  kayit.push({ phase: { ApplyExtrinsic: 2 }, event: eventU8a('System', 'ExtrinsicSuccess', [DI]), topics: [] });
  kayit.push({ phase: { ApplyExtrinsic: 1 }, event: tur === 'fail' ? eventU8a('System', 'ExtrinsicFailed', [{ Other: null }, DI]) : eventU8a('System', 'ExtrinsicSuccess', [DI]), topics: [] });
  bloklar.set(n, { ext: [dolgu, ext.toHex(), remarkExt('baska-' + nonce).toHex()], events: registry.createType('Vec<FrameSystemEventRecord>', kayit).toHex() });
  if (tur === 'ok') krediler.push({ blok: n, adres, miktar: 10n * BIR_FLOP });
  krediler.push({ blok: n, adres, miktar: 7n });
  return tx;
}

const methods = ['chain_getBlockHash', 'chain_getFinalizedHead', 'chain_getHeader', 'chain_getBlock', 'state_getMetadata', 'state_getRuntimeVersion',
  'state_getStorage', 'state_subscribeRuntimeVersion', 'state_unsubscribeRuntimeVersion', 'system_chain', 'system_properties', 'system_name', 'system_version', 'rpc_methods'];
const version = { specName: 'flop-testnet', implName: 'flop-testnet', authoringVersion: 1, specVersion: 1014035, implVersion: 0, apis: [], transactionVersion: 2, stateVersion: 1 };
let istatistik = { getBlock: 0 };

const wss = new WebSocketServer({ port: WS_PORT });
wss.on('connection', (ws) => {
  ws.on('message', (raw) => {
    const m = JSON.parse(String(raw));
    const reply = (result) => ws.send(JSON.stringify({ jsonrpc: '2.0', id: m.id, result }));
    const p = m.params || [];
    switch (m.method) {
      case 'rpc_methods': return reply({ methods });
      case 'chain_getBlockHash': { const n = p[0] === undefined || p[0] === null ? blok : Number(p[0]); return reply(n > blok + 50 ? null : hashOf(n)); }
      case 'chain_getFinalizedHead': blok += 1; return reply(hashOf(blok));
      case 'chain_getHeader': return reply(header(nOf(p[0])));
      case 'chain_getBlock': { istatistik.getBlock++; const n = nOf(p[0]); return reply({ block: { header: header(n), extrinsics: blokIcerik(n).ext }, justifications: null }); }
      case 'state_getMetadata': return reply(metaHex);
      case 'state_getRuntimeVersion': return reply(version);
      case 'state_subscribeRuntimeVersion': reply('sub-rv'); return ws.send(JSON.stringify({ jsonrpc: '2.0', method: 'state_runtimeVersion', params: { subscription: 'sub-rv', result: version } }));
      case 'state_unsubscribeRuntimeVersion': return reply(true);
      case 'state_getStorage': {
        const n = nOf(p[1]);
        if (p[0] === EVENTS_KEY && bloklar.has(n) && ctl.eventsHata > 0) { ctl.eventsHata -= 1; return ws.send(JSON.stringify({ jsonrpc: '2.0', id: m.id, error: { code: -32000, message: 'gecici hata (test)' } })); }
        return reply(p[0] === EVENTS_KEY ? blokIcerik(n).events : accountHex(n));
      }
      case 'system_chain': return reply('FLOP Testnet');
      case 'system_name': return reply('mock');
      case 'system_version': return reply('0.0.0');
      case 'system_properties': return reply({ ss58Format: 42, tokenDecimals: 18, tokenSymbol: 'FLOP' });
      default: return ws.send(JSON.stringify({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'yok: ' + m.method } }));
    }
  });
});

function send(res, code, obj, headers) { res.writeHead(code, { 'content-type': 'application/json', ...(headers || {}) }); res.end(JSON.stringify(obj)); }
const srv = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    if (req.url === '/_ctl' && req.method === 'POST') {
      const c = JSON.parse(body || '{}');
      if (c.adres) sorguAdres = c.adres;
      if (c.planckEkle) krediler.push({ blok: blok + 1, adres: sorguAdres, miktar: BigInt(c.planckEkle) });
      Object.assign(ctl, c);
      return send(res, 200, { ...ctl, blok });
    }
    if (req.url === '/_state') return send(res, 200, { ...ctl, blok, istatistik });
    if (req.url === '/chain') return send(res, 200, { network: 'testnet', genesisHash: ctl.chainGenesis, caip2: 'polkadot:' + ctl.chainGenesis.slice(2, 34) });
    if (req.url === '/health') {
      // healthMode: 503true (HTTP hata kodu ama ready:true), string (ready:"true"), missing (ready yok), badjson
      if (ctl.healthMode === '503true') return send(res, 503, { status: 'degraded', ready: true });
      if (ctl.healthMode === 'string') return send(res, 200, { status: 'ok', ready: 'true' });
      if (ctl.healthMode === 'missing') return send(res, 200, { status: 'ok' });
      if (ctl.healthMode === 'badjson') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end('{"ready": tru'); }
      if (ctl.healthReady) return send(res, 200, { status: 'ok', live: true, ready: true, dependencies: { signer: { ok: true }, indexer: { ok: true } }, signing: { held: false, reason: null } });
      return send(res, 503, { status: 'degraded', live: true, ready: false, dependencies: { signer: { ok: true }, indexer: { ok: false, reason: 'indexer_unavailable' } }, signing: { held: true, reason: 'boot', sinceSeconds: 120 } });
    }
    if (req.url === '/limits') return send(res, 200, { asOf: new Date().toISOString(), faucet: { status: ctl.faucetStatus, agent: { claimPath: '/v1/testnet/agent-claims', amount: 10, rolloverRequiresSpend: true } } });
    if (req.url === '/v1/testnet/agent-claims' && req.method === 'POST') {
      let b;
      try { b = JSON.parse(body); } catch (e) { return send(res, 400, { error: 'bad_json' }); }
      const sen = ctl.queue.length ? ctl.queue.shift() : 'ok';
      appendFileSync(POSTLOG, JSON.stringify({ t: new Date().toISOString(), sen, body: b, nonceType: typeof b.nonce }) + '\n');
      sorguAdres = b.address;
      if (sen === 'drop') return req.socket.destroy();
      if (sen === 'hang') return;
      if (typeof b.nonce !== 'string') return send(res, 401, { error: 'claim_signature_invalid', reason: 'Sign the D10 versioned claim', action: 'fix_request' });
      const msg = 'flop-faucet-agent/v1|' + GEN + '|' + b.address + '|' + b.nonce;
      let ok = false;
      try { const v = signatureVerify(msg, b.signature, b.address); ok = v.isValid && v.crypto === 'sr25519'; } catch (e) { ok = false; }
      if (!ok || sen === 'badsig') return send(res, 401, { error: 'claim_signature_invalid', reason: 'claim_signature_invalid', action: 'fix_request' });
      if (sen === 'e503') return send(res, 503, { error: 'unavailable', reason: 'indexer_unavailable', action: 'retry_later', retryAfterSeconds: 2 }, { 'retry-after': '2' });
      if (sen === 'e429') return send(res, 429, { error: 'rate_limited', reason: 'address_cooldown', action: 'retry_later', retryAfterSeconds: 3600 }, { 'retry-after': '3600' });
      if (sen === 'operator') return send(res, 403, { error: 'blocked', reason: 'operator_review', action: 'report_to_operator' });
      if (sen === 'spend') return send(res, 403, { error: 'forbidden', reason: 'agent_spend_missing', action: 'fix_request' });
      if (sen === 'notx') return send(res, 200, { success: true, status: 'queued' });
      if (txByNonce.has(b.nonce)) return send(res, 200, { success: true, amount: 10, tier: 'anon_agent', txHash: txByNonce.get(b.nonce), status: 'included', ayniNonce: true });
      const tur = { ok: 'ok', okdrop: 'ok', okfail: 'fail', okother: 'other', nevertx: 'none' }[sen] || 'ok';
      const tx = islemKoy(b.nonce, b.address, tur);
      txByNonce.set(b.nonce, tx);
      if (sen === 'okdrop') return req.socket.destroy();
      return send(res, 200, { success: true, amount: 10, tier: 'anon_agent', txHash: tx, status: 'included' });
    }
    send(res, 404, { error: 'not_found' });
  });
});
srv.listen(HTTP_PORT, () => { writeFileSync(path.join(MOCK_DIR, 'ready'), 'ok'); console.log('mock hazir'); });
