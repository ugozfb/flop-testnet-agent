// FLOP testnet agent faucet claim v6. Resmi tarif: flop.network/llms.txt "Get Testnet FLOP".
// Kullanim (C:\dev\flop-agent icinde):
//   node claim.mjs --keystore <dosya> --kontrol      Yalniz kontrol: zincir, faucet (/chain, /limits, /health), bakiye, parola.
//                                                    Claim istegi GONDERMEZ.
//                                                    Kabul edilmis bir claim varsa islemi finalized zincirde arar.
//   node claim.mjs --keystore <dosya>                Tek claim gonderir (tek istek, dongu yok), islemi finalized zincirde dogrular.
//                                                    Sonuclanmamis istek varsa yeni nonce URETMEZ, ayni istegi tekrarlar.
//   node claim.mjs --keystore <dosya> --yeni-istek   Onceki istek reddedildiyse ya da zincirde basarisizsa, sebep incelenip
//                                                    giderildikten sonra yeni nonce'a izin verir. Baska hicbir kurali delmez.
// Parola FLOP_KEY_PASSWORD ortam degiskeninden okunur (--password-env ile degistirilebilir).
// Parola, 24 kelime ya da gizli anahtar hicbir dosyaya, loga ya da ekrana yazilmaz.
// CLAIM_RPC, CLAIM_FAUCET, CLAIM_DIR ve diger CLAIM_* ortam degiskenleri yalniz testler icindir (test/test.sh).
import { readFile, writeFile, appendFile, mkdir, rename, open, unlink } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { ApiPromise, WsProvider } from '@polkadot/api';
import { Keyring } from '@polkadot/keyring';
import { stringToU8a, u8aToHex } from '@polkadot/util';
import { cryptoWaitReady, signatureVerify } from '@polkadot/util-crypto';

const SURUM = 'claim v6';
const DIR = process.env.CLAIM_DIR || path.dirname(fileURLToPath(import.meta.url));
const FAUCET = (process.env.CLAIM_FAUCET || 'https://faucet.flop.network').replace(/\/+$/, '');
const RPC = process.env.CLAIM_RPC || 'wss://testnet.flop.network';
const EXPECT = '0x918abd58fb16306b30ef3886514cfaebffecb4de43e82b6f8ec4795c43cfd800';
const CLAIM_PATH = '/v1/testnet/agent-claims';
const STATE = path.join(DIR, 'claim-durum.json');
const LOCK = path.join(DIR, 'claim.kilit');
const LOG = path.join(DIR, 'claim-log.jsonl');
const KANIT = path.join(DIR, 'kanit');
const FINAL_BEKLE_SN = Number(process.env.CLAIM_FINAL_BEKLE_SN || 180);
const POLL_MS = Number(process.env.CLAIM_POLL_MS || 6000);
const POST_TIMEOUT_MS = Number(process.env.CLAIM_TIMEOUT_MS || 45000);
const MAX_TARAMA = Number(process.env.CLAIM_MAX_TARAMA || 5000);
const BILINMIYOR_BEKLE_SN = 60;
const GUN_MS = 24 * 3600 * 1000;

const BEKLEYEN = ['gonderiliyor', 'bilinmiyor', 'bekle'];             // ayni nonce ile tekrar edilir
const KESIN_HATA = ['reddedildi', 'basarisiz', 'durduruldu', 'dogrulanamadi']; // yeni istek icin --yeni-istek gerekir

function short(s, n) { return String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n || 300); }
function argVal(name) { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const KONTROL = process.argv.includes('--kontrol');
const YENI_ISTEK = process.argv.includes('--yeni-istek');
const KEYSTORE = argVal('--keystore');
const PASS_ENV = argVal('--password-env') || 'FLOP_KEY_PASSWORD';

const kanit = { surum: SURUM, baslangic: new Date().toISOString(), mod: KONTROL ? 'kontrol' : (YENI_ISTEK ? 'claim --yeni-istek' : 'claim'), adimlar: [] };
function adim(ad, ok, detay) {
  kanit.adimlar.push({ ad, ok, detay });
  console.log((ok ? '[OK]   ' : '[HATA] ') + ad + (detay !== undefined ? ': ' + (typeof detay === 'string' ? detay : JSON.stringify(detay)) : ''));
}
function bilgi(ad, detay) { kanit.adimlar.push({ ad, bilgi: detay }); console.log('[BILGI] ' + ad + ': ' + (typeof detay === 'string' ? detay : JSON.stringify(detay))); }

let api;
let kilitBizde = false;
let bitiyor = false;
async function bitir(kod, sonuc) {
  if (bitiyor) return new Promise(() => {});
  bitiyor = true;
  kanit.bitis = new Date().toISOString();
  kanit.cikisKodu = kod;
  kanit.sonuc = sonuc;
  console.log('SONUC: ' + sonuc + ' (cikis kodu ' + kod + ')');
  try {
    await mkdir(KANIT, { recursive: true });
    const ad = 'claim-' + kanit.baslangic.replace(/[-:]/g, '').replace(/\..*$/, '').replace('T', '-') + '-' + (KONTROL ? 'kontrol' : 'claim') + '.json';
    await writeFile(path.join(KANIT, ad), JSON.stringify(kanit, null, 2));
    await appendFile(LOG, JSON.stringify({ zaman: kanit.bitis, surum: SURUM, mod: kanit.mod, kod, adres: kanit.adres || null, sonuc }) + '\n');
    console.log('kanit dosyasi: ' + path.join(KANIT, ad));
  } catch (e) { console.log('[HATA] kanit yazilamadi: ' + e.message); }
  try { if (api) await api.disconnect(); } catch (e) { /* bos */ }
  if (kilitBizde) { try { await unlink(LOCK); } catch (e) { console.log('[HATA] kilit silinemedi: ' + e.message); } }
  process.exit(kod);
}
process.on('uncaughtException', (e) => { console.log('[HATA] beklenmeyen: ' + (e && e.message)); bitir(1, 'beklenmeyen hata: ' + short(e && e.message, 200)); });
process.on('unhandledRejection', (e) => { console.log('[HATA] beklenmeyen: ' + (e && e.message)); bitir(1, 'beklenmeyen hata: ' + short(e && e.message, 200)); });
process.on('SIGINT', () => { bitir(130, 'kullanici durdurdu (Ctrl+C); durum dosyasi korunuyor'); });

// Durum dosyasi: yoksa null; okunamiyor, bozuk ya da TANINMAYAN durumdaysa HATA (asla "yok" sayilmaz, dosyaya dokunulmaz)
const ISO = (v) => typeof v === 'string' && Number.isFinite(Date.parse(v));
const ALAN = {
  adres: (v) => typeof v === 'string' && /^5[1-9A-HJ-NP-Za-km-z]{46,47}$/.test(v),
  nonce: (v) => typeof v === 'string' && /^(0|[1-9][0-9]{0,18})$/.test(v),
  mesaj: (v) => typeof v === 'string' && v.startsWith('flop-faucet-agent/v1|'),
  signature: (v) => typeof v === 'string' && /^0x[0-9a-f]{128}$/.test(v),
  ilkGonderim: ISO,
  zaman: ISO,
  taramaBas: (v) => Number.isInteger(v) && v >= 1,
  oncekiFree: (v) => typeof v === 'string' && /^[0-9]+$/.test(v),
  tekrarSonra: ISO,
  txHash: (v) => typeof v === 'string' && /^0x[0-9a-f]{64}$/.test(v),
};
const TEMEL = ['adres', 'nonce', 'mesaj', 'signature', 'ilkGonderim', 'zaman', 'taramaBas', 'oncekiFree'];
const DURUM_ALANLARI = {
  gonderiliyor: [...TEMEL, 'tekrarSonra'],
  bilinmiyor: [...TEMEL, 'tekrarSonra'],
  bekle: [...TEMEL, 'tekrarSonra'],
  kabul: [...TEMEL, 'txHash'],
  finalized: [...TEMEL, 'txHash'],
  basarisiz: [...TEMEL, 'txHash'],
  dogrulanamadi: [...TEMEL, 'txHash'],
  reddedildi: TEMEL,
  durduruldu: TEMEL,
};
function durumDogrula(s) {
  if (!s || typeof s !== 'object' || Array.isArray(s)) return 'nesne degil';
  if (typeof s.durum !== 'string' || !Object.prototype.hasOwnProperty.call(DURUM_ALANLARI, s.durum)) return 'taninmayan durum: ' + JSON.stringify(s.durum);
  for (const a of DURUM_ALANLARI[s.durum]) if (!ALAN[a](s[a])) return s.durum + ' durumunda eksik ya da gecersiz alan: ' + a;
  if (s.taramaSon !== undefined && !(Number.isInteger(s.taramaSon) && s.taramaSon >= s.taramaBas - 1)) return 'gecersiz alan: taramaSon';
  if (s.mesaj !== 'flop-faucet-agent/v1|' + EXPECT + '|' + s.adres + '|' + s.nonce) return 'mesaj, adres ve nonce ile uyusmuyor';
  return null;
}
async function durumOku() {
  let text;
  try { text = await readFile(STATE, 'utf8'); } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw new Error('durum dosyasi okunamadi (' + (e.code || e.message) + ')');
  }
  let s;
  try { s = JSON.parse(text); } catch (e) { throw new Error('durum dosyasi bozuk (JSON degil)'); }
  const hata = durumDogrula(s);
  if (hata) throw new Error('durum dosyasi gecersiz (' + hata + ')');
  return s;
}
// Atomik yazim: once gecici dosya, sonra yerine tasima
async function durumYaz(obj) {
  const tmp = STATE + '.' + process.pid + '.tmp';
  await writeFile(tmp, JSON.stringify(obj, null, 2));
  for (let i = 0; ; i++) {
    try { await rename(tmp, STATE); return; } catch (e) {
      if (i >= 5 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) throw e;
      await sleep(200);
    }
  }
}

// Zaman asimi: zamanlayici is bitince temizlenir (kaybeden zamanlayici sonradan "yakalanmamis hata" uretmesin)
function zamanAsimi(p, ms, mesaj) {
  let t;
  return Promise.race([p, new Promise((_, rej) => { t = setTimeout(() => rej(new Error(mesaj)), ms); })]).finally(() => clearTimeout(t));
}
// RPC baglantisi kur ve genesis'i dogrula. Okuma hatasindan sonra da YENI baglanti kurulur:
// polkadot.js WsProvider blok hash'li cagrilarin sonucunu (hatayi da) onbellekte tutup her eriste tazeliyor.
async function apiKur() {
  const provider = new WsProvider(RPC, false);
  try {
    await zamanAsimi(provider.connect(), 30000, 'RPC baglanti zaman asimi');
    const a = await zamanAsimi(ApiPromise.create({ provider, noInitWarn: true }), 60000, 'RPC API hazir olmadi');
    const g = a.genesisHash.toHex().toLowerCase();
    if (g !== EXPECT) { await a.disconnect(); throw new Error('yanlis ag: genesis ' + g + ' (beklenen ' + EXPECT + ')'); }
    return a;
  } catch (e) {
    try { await provider.disconnect(); } catch (e2) { /* bos */ }
    throw e;
  }
}

async function getJson(url) {
  try {
    const r = await fetch(url, { headers: { 'User-Agent': 'flop-claim', 'Cache-Control': 'no-cache' }, signal: AbortSignal.timeout(20000) });
    const text = await r.text();
    let j = null;
    try { j = JSON.parse(text); } catch (e) { /* bos */ }
    return { status: r.status, j, text: short(text, 500) };
  } catch (e) {
    return { status: 0, j: null, text: (e.cause && (e.cause.code || e.cause.message)) || e.message };
  }
}

let DEC = 18;
function flop(bi) {
  const d = 10n ** BigInt(DEC);
  const kesir = (bi % d).toString().padStart(DEC, '0').slice(0, 4);
  return (bi / d).toString() + '.' + kesir;
}

async function finalizedBakiye(adres) {
  const h = await api.rpc.chain.getFinalizedHead();
  const header = await api.rpc.chain.getHeader(h);
  const at = await api.at(h);
  const acc = await at.query.system.account(adres);
  return { free: acc.data.free.toBigInt(), blok: header.number.toNumber(), hash: h.toHex() };
}

// Faucet'in dondurdugu txHash'i FINALIZED zincirde arar; bulursa olaylarini okur.
// d: durum nesnesi (txHash, taramaBas, taramaSon). d.taramaSon guncellenir.
async function txDogrula(d, PUB) {
  const finHash = await api.rpc.chain.getFinalizedHead();
  const finNo = (await api.rpc.chain.getHeader(finHash)).number.toNumber();
  const bas = (Number.isInteger(d.taramaSon) ? d.taramaSon : d.taramaBas - 1) + 1;
  const son = Math.min(finNo, bas + MAX_TARAMA - 1);
  const aranan = d.txHash.toLowerCase();
  for (let n = bas; n <= son; n++) {
    const h = await api.rpc.chain.getBlockHash(n);
    const blk = await api.rpc.chain.getBlock(h);
    const idx = blk.block.extrinsics.findIndex((ex) => ex.hash.toHex().toLowerCase() === aranan);
    if ((n - bas) % 500 === 499) console.log('  ' + (n - bas + 1) + ' finalized blok tarandi (blok ' + n + ')');
    if (idx < 0) { d.taramaSon = n; continue; }   // blok tamamen incelendi, islem yok
    // Islem bu blokta: olaylar okunamazsa hata yukari cikar, taramaSon ILERLEMEZ, ayni blok yeniden denenir
    const at = await api.at(h);
    const kayitlar = await at.query.system.events();
    d.taramaSon = n;
    const olaylar = kayitlar.filter((r) => r.phase.isApplyExtrinsic && r.phase.asApplyExtrinsic.toNumber() === idx).map((r) => r.event);
    const basari = olaylar.some((e) => api.events.system.ExtrinsicSuccess.is(e));
    const hata = olaylar.some((e) => api.events.system.ExtrinsicFailed.is(e));
    let aktarim = 0n;
    const TR = api.events.balances && api.events.balances.Transfer;
    for (const e of olaylar) {
      if (TR && TR.is(e) && u8aToHex(e.data[1].toU8a()) === PUB) aktarim += e.data[2].toBigInt();
    }
    const ozet = { blok: n, blokHash: h.toHex(), extrinsicIndex: idx, olaylar: olaylar.map((e) => e.section + '.' + e.method), aktarim: aktarim.toString() };
    if (hata) return { sonuc: 'basarisiz', ...ozet };
    if (basari && aktarim > 0n) return { sonuc: 'finalized', ...ozet };
    return { sonuc: 'dogrulanamadi', ...ozet };
  }
  return { sonuc: 'bulunamadi', taranan: son >= bas ? (son - bas + 1) : 0, sonBlok: d.taramaSon ?? null, finalizedBlok: finNo, kalan: Math.max(0, finNo - son) };
}

// ---------- 0. kilit: ayni anda tek claim sureci ----------
if (!KEYSTORE) { adim('girdi', false, '--keystore <dosya> gerekli'); await bitir(1, 'girdi eksik'); }
try {
  const fh = await open(LOCK, 'wx');
  await fh.writeFile(JSON.stringify({ pid: process.pid, zaman: new Date().toISOString() }));
  await fh.close();
  kilitBizde = true;
} catch (e) {
  if (e.code !== 'EEXIST') { adim('kilit', false, e.message); await bitir(1, 'kilit alinamadi'); }
  let ic = '';
  try { ic = await readFile(LOCK, 'utf8'); } catch (e2) { /* bos */ }
  adim('kilit', false, 'baska bir claim sureci calisiyor ya da onceki surec yarida kesildi: ' + short(ic, 120) +
    '. Calisan claim penceresi yoksa ' + LOCK + ' dosyasini sil ve tekrar calistir.');
  await bitir(2, 'kilit var; hicbir sey yapilmadi');
}

// ---------- 1. durum dosyasi (bozuksa dur) ----------
let durum;
try { durum = await durumOku(); } catch (e) {
  adim('durum dosyasi', false, e.message + ': ' + STATE);
  await bitir(1, 'durum dosyasi guvenilir degil; yeni istek gonderilmedi. Dosyayi silmeden once Claude/ChatGPT ile incele');
}

// ---------- 2. keystore ----------
let ksJson = null;
try { ksJson = JSON.parse(await readFile(KEYSTORE, 'utf8')); } catch (e) { /* asagida */ }
if (!ksJson || !ksJson.address || !ksJson.encoded || !ksJson.encoding) { adim('keystore', false, 'okunamadi ya da Polkadot JSON keystore degil: ' + KEYSTORE); await bitir(1, 'keystore yok'); }
await cryptoWaitReady();
const keyring = new Keyring({ type: 'sr25519', ss58Format: 42 });
let pair;
try { pair = keyring.addFromJson(ksJson); } catch (e) { adim('keystore', false, e.message); await bitir(1, 'keystore okunamadi'); }
if (pair.type !== 'sr25519') { adim('anahtar tipi', false, pair.type + ' (bu betik yalniz sr25519 kullanir)'); await bitir(1, 'anahtar tipi uygun degil'); }
const ADRES = keyring.encodeAddress(pair.publicKey, 42);
const PUB = u8aToHex(pair.publicKey);
kanit.adres = ADRES;
adim('keystore', true, { adres: ADRES, tip: pair.type });
if (durum && durum.adres !== ADRES) { adim('durum dosyasi', false, 'claim-durum.json baska bir adrese ait (' + durum.adres + ')'); await bitir(1, 'durum dosyasi uyusmuyor'); }
if (durum && !signatureVerify(durum.mesaj, durum.signature, ADRES).isValid) {
  adim('durum dosyasi', false, 'kayitli imza bu adres ve mesajla dogrulanmiyor');
  await bitir(1, 'durum dosyasi guvenilir degil; yeni istek gonderilmedi. Dosyayi silmeden once Claude/ChatGPT ile incele');
}

// ---------- 3. zincir: RPC genesis ----------
try { api = await apiKur(); } catch (e) {
  adim('RPC', false, e.message);
  await bitir(1, e.message.startsWith('yanlis ag') ? 'yanlis ag' : 'RPC okunamadi');
}
const rpcGenesis = api.genesisHash.toHex().toLowerCase();
kanit.rpcGenesis = rpcGenesis;
adim('RPC genesis', true, rpcGenesis);
DEC = (api.registry.chainDecimals && api.registry.chainDecimals[0]) || 18;

// ---------- 4. finalized bakiye (bilgi; karar islem dogrulamasiyla verilir) ----------
let once;
try { once = await finalizedBakiye(ADRES); } catch (e) { adim('finalized bakiye', false, e.message); await bitir(1, 'bakiye okunamadi'); }
kanit.oncekiBakiye = { free: once.free.toString(), flop: flop(once.free), blok: once.blok };
adim('finalized bakiye', true, flop(once.free) + ' FLOP (finalized blok ' + once.blok + ')');

// ---------- 5. kabul edilmis claim varsa once onu dogrula (yalniz RPC gerekir) ----------
async function kabulCoz(d) {
  const v = await txDogrula(d, PUB);
  kanit.dogrulama = v;
  if (v.sonuc === 'bulunamadi') {
    await durumYaz(d);
    return v;
  }
  Object.assign(d, { durum: v.sonuc, dogrulama: v, dogrulamaZamani: new Date().toISOString() });
  await durumYaz(d);
  return v;
}
if (durum && durum.durum === 'kabul') {
  const v = await kabulCoz(durum);
  if (v.sonuc === 'bulunamadi') {
    adim('onceki claim', false, 'txHash ' + durum.txHash + ' finalized zincirde henuz yok (' + v.taranan + ' blok tarandi, son blok ' + v.sonBlok + ', kalan ' + v.kalan + ')');
    await bitir(2, 'onceki claim finalized bekliyor; yeni istek gonderilmedi');
  }
  // Bekleyen islemin sonucu bu calismanin NIHAI sonucudur; faucet kontrollerine ve yeni istege gecilmez.
  if (v.sonuc === 'finalized') {
    adim('onceki claim', true, 'finalized blok ' + v.blok + ', +' + flop(BigInt(v.aktarim)) + ' FLOP bize aktarildi, txHash ' + durum.txHash);
    await bitir(0, 'onceki claim finalized: +' + flop(BigInt(v.aktarim)) + ' FLOP (blok ' + v.blok + '); yeni istek gonderilmedi');
  }
  adim('onceki claim', false, v.sonuc.toUpperCase() + ': ' + JSON.stringify({ blok: v.blok, olaylar: v.olaylar }));
  await bitir(1, (v.sonuc === 'basarisiz' ? 'onceki claim: islem zincirde basarisiz oldu' : 'onceki claim: islem bulundu ama bize aktarim gorulmedi') + '; incelenmeden yeni istek yok');
}

// ---------- 6. faucet /chain ve /limits ----------
const chain = await getJson(FAUCET + '/chain');
kanit.faucetChain = chain.j || { http: chain.status, metin: chain.text };
const chainOk = !!chain.j && chain.j.network === 'testnet' && String(chain.j.genesisHash || '').toLowerCase() === EXPECT;
if (!chainOk) {
  adim('faucet /chain', false, { http: chain.status, network: chain.j && chain.j.network, genesisHash: chain.j && chain.j.genesisHash, hata: chain.j ? undefined : chain.text });
  await bitir(1, 'faucet agi dogrulanamadi');
}
adim('faucet /chain', true, 'network testnet, genesis resmi degerle ve RPC ile ayni');

const limits = await getJson(FAUCET + '/limits');
const fau = limits.j && limits.j.faucet;
const agent = fau && fau.agent;
kanit.faucetLimits = fau ? { asOf: limits.j.asOf ?? null, status: fau.status, agent: agent || null } : { http: limits.status, metin: limits.text };
const limitOk = !!fau && fau.status === 'open' && !!agent && agent.claimPath === CLAIM_PATH;
adim('faucet /limits', limitOk, { status: fau && fau.status, claimPath: agent && agent.claimPath, asOf: limits.j && limits.j.asOf });

// /limits "open" derken faucet hazir olmayabilir (25.11: imzalayici "boot" beklemesi, sonra indexer_unavailable).
// /health ready:true degilse istek gonderilmez. Hazir degilken faucet HTTP 503 ile JSON govde dondurur.
const saglik = await getJson(FAUCET + '/health');
const sj = saglik.j;
const hazir = saglik.status >= 200 && saglik.status < 300 && !!sj && sj.ready === true;   // HTTP hata kodunda ready:true olsa da hazir degil
const nedenler = [];
if (sj && sj.signing && sj.signing.held === true) nedenler.push('imzalayici beklemede (' + (sj.signing.reason || '?') + ')');
if (sj && sj.dependencies && typeof sj.dependencies === 'object') {
  for (const [ad, d] of Object.entries(sj.dependencies)) if (d && d.ok === false) nedenler.push(ad + ': ' + (d.reason || d.error || 'ok=false'));
}
if (!sj) nedenler.push('saglik sayfasi okunamadi: ' + saglik.text);
kanit.faucetSaglik = sj ? { http: saglik.status, status: sj.status ?? null, ready: sj.ready ?? null, nedenler } : { http: saglik.status, metin: saglik.text };
adim('faucet /health', hazir, hazir ? { http: saglik.status, ready: true } : { http: saglik.status, ready: sj ? sj.ready : null, status: sj ? sj.status : null, nedenler });
const faucetHazir = limitOk && hazir;

if (KONTROL) {
  const parola = process.env[PASS_ENV];
  if (parola) {
    try { pair.decodePkcs8(parola); pair.lock(); adim('parola', true, 'keystore bu parolayla aciliyor'); }
    catch (e) { adim('parola', false, 'keystore bu parolayla acilmiyor'); await bitir(1, 'parola yanlis'); }
  } else {
    bilgi('parola', PASS_ENV + ' bos, parola denenmedi');
  }
  if (durum) bilgi('son claim', { durum: durum.durum, nonce: durum.nonce, txHash: durum.txHash || null, zaman: durum.zaman, tekrarSonra: durum.tekrarSonra || null });
  if (agent && agent.rolloverRequiresSpend === true) bilgi('kural', 'faucet sonraki grant icin oncekinin harcanmasini istiyor (rolloverRequiresSpend)');
  if (durum && KESIN_HATA.includes(durum.durum)) {
    await bitir(1, 'kontrol: onceki sonuc (' + durum.durum + ') incelenmeden yeni istek yok. Sebep giderildiyse --yeni-istek ile calistir');
  }
  const bekleyenNot = durum && BEKLEYEN.includes(durum.durum) ? '; bekleyen istek var, claim komutu ayni nonce ile tekrarlar' : '';
  await bitir(faucetHazir ? 0 : 2, (faucetHazir ? 'kontrol tamam, faucet acik ve hazir' : 'kontrol tamam, faucet hazir degil') + bekleyenNot + '; istek gonderilmedi');
}

// ---------- 7. istegi hazirla ----------
if (!faucetHazir) { adim('claim', false, limitOk ? 'faucet acik ama hazir degil (/health)' : 'faucet acik degil ya da claim yolu farkli'); await bitir(2, 'faucet hazir degil; istek gonderilmedi. Bekleyen istek varsa kaydi korunuyor'); }

if (durum && KESIN_HATA.includes(durum.durum) && !YENI_ISTEK) {
  adim('onceki claim', false, durum.durum.toUpperCase() + ': ' + JSON.stringify({ hata: durum.hata, sebep: durum.sebep, action: durum.action, dogrulama: durum.dogrulama && durum.dogrulama.olaylar }));
  await bitir(1, 'onceki sonuc incelenmeden yeni istek yok. Sebep giderildiyse --yeni-istek ile calistir');
}
if (YENI_ISTEK && !(durum && KESIN_HATA.includes(durum.durum))) {
  adim('--yeni-istek', false, 'yalniz reddedilmis/basarisiz bir claim sonrasinda kullanilir (simdiki durum: ' + (durum ? durum.durum : 'yok') + ')');
  await bitir(1, 'gecersiz kullanim; istek gonderilmedi');
}

let nonce, signature, mesaj, ilkGonderim, taramaBas, tabanFree;
if (durum && BEKLEYEN.includes(durum.durum)) {
  const sonra = durum.tekrarSonra ? Date.parse(durum.tekrarSonra) : 0;
  if (Date.now() < sonra) { adim('bekleyen claim', false, 'ayni istek en erken ' + durum.tekrarSonra + ' tekrarlanabilir'); await bitir(2, 'bekleme suresi dolmadi; istek gonderilmedi'); }
  ({ nonce, signature, mesaj, ilkGonderim, taramaBas } = durum);
  if (!Number.isInteger(taramaBas)) taramaBas = Math.max(1, once.blok - 2000);
  tabanFree = BigInt(durum.oncekiFree);
  adim('bekleyen claim', true, 'sonuclanmamis istek (' + durum.durum + ') AYNI nonce ' + nonce + ' ile tekrarlaniyor');
} else {
  if (durum && durum.durum === 'finalized') {
    const gecen = Date.now() - Date.parse(durum.ilkGonderim || durum.zaman);
    if (gecen < GUN_MS) {
      adim('24 saat kurali', false, 'son basarili claim ' + (durum.ilkGonderim || durum.zaman) + '; 24 saat dolmadi');
      await bitir(2, 'erken; istek gonderilmedi');
    }
  }
  const parola = process.env[PASS_ENV];
  if (!parola) { adim('parola', false, PASS_ENV + ' ortam degiskeni bos'); await bitir(1, 'parola yok; istek gonderilmedi'); }
  try { pair.decodePkcs8(parola); } catch (e) { adim('parola', false, 'keystore bu parolayla acilmiyor'); await bitir(1, 'parola yanlis; istek gonderilmedi'); }
  nonce = String(Date.now());
  if (!/^(0|[1-9][0-9]{0,18})$/.test(nonce)) { adim('nonce', false, nonce); await bitir(1, 'nonce hatali'); }
  mesaj = 'flop-faucet-agent/v1|' + EXPECT + '|' + ADRES + '|' + nonce;
  signature = u8aToHex(pair.sign(stringToU8a(mesaj)));
  pair.lock();
  const v = signatureVerify(mesaj, signature, ADRES);
  if (!v.isValid || v.crypto !== 'sr25519') { adim('imza', false, 'yerel dogrulama basarisiz'); await bitir(1, 'imza hatali; istek gonderilmedi'); }
  adim('imza', true, { mesaj, yerelDogrulama: 'gecerli', tip: v.crypto });
  ilkGonderim = new Date().toISOString();
  taramaBas = once.blok + 1;   // islem, ilk gonderimden onceki finalized bloktan sonra olabilir
  tabanFree = once.free;
}
kanit.istek = { url: FAUCET + CLAIM_PATH, govde: { address: ADRES, nonce, signature }, mesaj };

const taban = { surum: SURUM, adres: ADRES, nonce, mesaj, signature, ilkGonderim, taramaBas, oncekiFree: tabanFree.toString() };
// Gondermeden once kaydet: cevap gelmezse bir sonraki calisma ayni nonce'u kullansin
await durumYaz({ ...taban, durum: 'gonderiliyor', zaman: new Date().toISOString(), tekrarSonra: new Date(Date.now() + BILINMIYOR_BEKLE_SN * 1000).toISOString() });

// ---------- 8. tek gonderim ----------
let cevap;
try {
  const r = await fetch(FAUCET + CLAIM_PATH, {
    method: 'POST', headers: { 'content-type': 'application/json', 'User-Agent': 'flop-claim' },
    body: JSON.stringify({ address: ADRES, nonce, signature }), signal: AbortSignal.timeout(POST_TIMEOUT_MS),
  });
  const text = await r.text();
  let j = null;
  try { j = JSON.parse(text); } catch (e) { /* bos */ }
  cevap = { http: r.status, j, metin: j ? undefined : short(text, 800), retryAfter: r.headers.get('retry-after') };
} catch (e) {
  cevap = { http: 0, hata: (e.cause && (e.cause.code || e.cause.message)) || e.name + ': ' + e.message };
}
kanit.cevap = cevap;

const j = cevap.j || {};
const beklemeSn = Number.isFinite(Number(j.retryAfterSeconds)) ? Number(j.retryAfterSeconds) : (Number(cevap.retryAfter) || null);
const yeni = { ...taban, zaman: new Date().toISOString(), http: cevap.http, cevap: cevap.j || cevap.metin || cevap.hata };
let kod, sonuc;
if (cevap.http >= 200 && cevap.http < 300 && typeof j.txHash === 'string' && /^0x[0-9a-fA-F]{64}$/.test(j.txHash)) {
  Object.assign(yeni, { durum: 'kabul', txHash: j.txHash.toLowerCase(), miktar: j.amount ?? null, tier: j.tier ?? null, faucetDurum: j.status ?? null });
  adim('claim', true, { http: cevap.http, txHash: j.txHash, miktar: j.amount, tier: j.tier, durum: j.status });
} else if (j.action === 'fix_request') {
  Object.assign(yeni, { durum: 'reddedildi', hata: j.error, sebep: j.reason, action: j.action });
  adim('claim', false, { sonuc: 'REDDEDILDI (fix_request)', http: cevap.http, hata: j.error, sebep: j.reason });
  kod = 1; sonuc = 'reddedildi: ' + (j.reason || j.error || 'HTTP ' + cevap.http) + '; sebep giderilmeden yeni istek yok';
} else if (j.action === 'report_to_operator') {
  Object.assign(yeni, { durum: 'durduruldu', hata: j.error, sebep: j.reason, action: j.action });
  adim('claim', false, { sonuc: 'DURDUR (report_to_operator)', http: cevap.http, hata: j.error, sebep: j.reason });
  kod = 1; sonuc = 'durduruldu: ' + (j.reason || j.error) + '; bunu insana bildir';
} else if (j.action === 'retry_later' || cevap.http === 0 || cevap.http === 429 || cevap.http >= 500 || (cevap.http >= 200 && cevap.http < 300)) {
  const sn = Math.max(beklemeSn || 0, BILINMIYOR_BEKLE_SN);
  Object.assign(yeni, { durum: j.action === 'retry_later' ? 'bekle' : 'bilinmiyor', hata: j.error || cevap.hata, sebep: j.reason || null, action: j.action || null,
    retryAfterSeconds: beklemeSn, tekrarSonra: new Date(Date.now() + sn * 1000).toISOString() });
  adim('claim', false, { sonuc: yeni.durum.toUpperCase(), http: cevap.http, hata: yeni.hata, sebep: yeni.sebep, retryAfterSeconds: beklemeSn });
  kod = 2; sonuc = yeni.durum + ': sonraki calisma ' + yeni.tekrarSonra + ' sonrasinda AYNI nonce ile tekrarlar; yeni nonce yok';
} else {
  Object.assign(yeni, { durum: 'reddedildi', hata: j.error || null, sebep: j.reason || null, action: j.action || null });
  adim('claim', false, { sonuc: 'REDDEDILDI', http: cevap.http, hata: j.error, sebep: j.reason, metin: cevap.metin });
  kod = 1; sonuc = 'reddedildi: HTTP ' + cevap.http + (j.reason ? ' ' + j.reason : '') + '; sebep giderilmeden yeni istek yok';
}
await durumYaz(yeni);
if (yeni.durum !== 'kabul') await bitir(kod, sonuc);

// ---------- 9. islemi finalized zincirde dogrula ----------
const bekleBitis = Date.now() + FINAL_BEKLE_SN * 1000;
let sonOkumaHatali = false;
while (Date.now() < bekleBitis) {
  await sleep(sonOkumaHatali ? Math.max(POLL_MS, 3000) : POLL_MS);
  let v;
  try { v = await kabulCoz(yeni); sonOkumaHatali = false; } catch (e) {
    sonOkumaHatali = true;
    console.log('  finalized zincir okunamadi: ' + e.message + '; RPC baglantisi yenileniyor');
    try { await api.disconnect(); } catch (e2) { /* bos */ }
    try { api = await apiKur(); } catch (e2) { console.log('  RPC yeniden kurulamadi: ' + e2.message); }
    continue;
  }
  if (v.sonuc === 'bulunamadi') { console.log('  islem henuz finalized degil (son taranan blok ' + v.sonBlok + ')'); continue; }
  try { const b = await finalizedBakiye(ADRES); kanit.sonrakiBakiye = { free: b.free.toString(), flop: flop(b.free), blok: b.blok }; } catch (e) { /* bilgi amacli */ }
  if (v.sonuc === 'finalized') {
    adim('finalized', true, 'islem finalized blok ' + v.blok + ' icinde, basarili, bize +' + flop(BigInt(v.aktarim)) + ' FLOP aktarildi, txHash ' + yeni.txHash);
    await bitir(0, 'claim finalized: +' + flop(BigInt(v.aktarim)) + ' FLOP (blok ' + v.blok + ')');
  }
  adim('finalized', false, v.sonuc.toUpperCase() + ': ' + JSON.stringify({ blok: v.blok, olaylar: v.olaylar, aktarim: v.aktarim }));
  await bitir(1, v.sonuc === 'basarisiz' ? 'islem zincirde basarisiz oldu' : 'islem bulundu ama bize aktarim gorulmedi; incele');
}
adim('finalized', false, FINAL_BEKLE_SN + ' sn icinde islem finalized zincirde bulunamadi (txHash ' + yeni.txHash + ')');
await bitir(2, 'faucet kabul etti, finalized bekleniyor; birkac dakika sonra --kontrol calistir');
