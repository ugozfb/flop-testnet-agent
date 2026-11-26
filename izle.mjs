// FLOP testnet izleyici v4 (anahtarsiz). Gorev Zamanlayici saatte bir calistirir.
// Resmi CLI ile zinciri ve faucet'i okur, her kontrolu izle-log.jsonl'e yazar, durum degisirse
// ntfy ile telefona bildirim yollar. Gonderilemeyen bildirimler kuyrukta bekler, sonraki kontrolde
// yeniden denenir. Hicbir anahtar ya da cuzdan kullanmaz.
import { execFile } from 'node:child_process';
import { readFile, writeFile, appendFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import crypto from 'node:crypto';

const DIR = process.env.IZLE_DIR || path.dirname(fileURLToPath(import.meta.url));
const CLI = process.env.IZLE_CLI || path.join(DIR, 'node_modules', '@flop-labs', 'cli', 'dist', 'cli.js');
const CLI_PKG = process.env.IZLE_CLI_PKG || path.join(DIR, 'node_modules', '@flop-labs', 'cli', 'package.json');
const NTFY = (process.env.IZLE_NTFY_URL || 'https://ntfy.sh').replace(/\/+$/, '');
const NPM_LATEST = process.env.IZLE_NPM_URL || 'https://registry.npmjs.org/@flop-labs/cli/latest';
const EXPECT = '0x918abd58fb16306b30ef3886514cfaebffecb4de43e82b6f8ec4795c43cfd800';
const STATE = path.join(DIR, 'izle-durum.json');
const LOG = path.join(DIR, 'izle-log.jsonl');
const AYAR = path.join(DIR, 'ayar.json');
const RPC_ALARM = 3;
const KUYRUK_MAX = 30;
const HASH = /^0x[0-9a-f]{64}$/i;
const GH_API = (process.env.IZLE_GH_URL || 'https://api.github.com/repos/flop-labs/network/issues').replace(/\/+$/, '');

function short(s, n) { return String(s || '').replace(/\s+/g, ' ').trim().slice(0, n || 300); }

async function readJson(file, fallback) {
  try { return JSON.parse(await readFile(file, 'utf8')); } catch (e) { return fallback; }
}

function runCli() {
  return new Promise((resolve) => {
    execFile(process.execPath, [CLI, '--network', 'testnet', '--output', 'agent', 'network', 'status'],
      { timeout: 120000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout, stderr) => resolve({
        kod: err ? (typeof err.code === 'number' ? err.code : String(err.code || err.signal || 'hata')) : 0,
        hata: err ? short(err.message, 500) : null,
        stdout: String(stdout || ''),
        stderr: String(stderr || ''),
      }));
  });
}

// stdout'taki son gecerli JSON satirini al
function parseLastJson(text) {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.startsWith('{'));
  for (let i = lines.length - 1; i >= 0; i--) {
    try { return JSON.parse(lines[i]); } catch (e) { /* sonrakine bak */ }
  }
  return null;
}

async function notify(topic, title, message, tags) {
  if (!topic) return 'ntfy konusu yok';
  try {
    const r = await fetch(NTFY + '/' + encodeURIComponent(topic), {
      method: 'POST', body: message, headers: { Title: title, Tags: tags || 'satellite' },
      signal: AbortSignal.timeout(15000),
    });
    return r.ok ? 'gonderildi' : 'HTTP ' + r.status;
  } catch (e) {
    return 'HATA ' + ((e.cause && (e.cause.code || e.cause.message)) || e.message);
  }
}

async function npmLatest() {
  try {
    const r = await fetch(NPM_LATEST, { signal: AbortSignal.timeout(15000) });
    if (!r.ok) return { hata: 'HTTP ' + r.status };
    const j = await r.json();
    return typeof j.version === 'string' ? { surum: j.version } : { hata: 'surum alani yok' };
  } catch (e) {
    return { hata: (e.cause && (e.cause.code || e.cause.message)) || e.message };
  }
}

const GH_HDR = { 'User-Agent': 'flop-izleyici', Accept: 'application/vnd.github+json' };
const BAKIMCI = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);

// GitHub issue durumu ve yorumlari (yalniz okuma, kimlik bilgisi yok)
async function issueDurum(n) {
  try {
    const r = await fetch(GH_API + '/' + n, { headers: GH_HDR, signal: AbortSignal.timeout(15000) });
    if (!r.ok) return { hata: 'HTTP ' + r.status };
    const j = await r.json();
    if (j.state !== 'open' && j.state !== 'closed') return { hata: 'durum alani yok' };
    const out = { durum: j.state, neden: j.state_reason || null, baslik: short(j.title, 90), yorumlar: null };
    const c = await fetch(GH_API + '/' + n + '/comments?per_page=100', { headers: GH_HDR, signal: AbortSignal.timeout(15000) });
    if (c.ok) {
      const list = await c.json();
      if (Array.isArray(list)) {
        out.yorumlar = list.filter((x) => x && Number.isFinite(x.id)).map((x) => ({
          id: x.id, yazar: (x.user && x.user.login) || '?', bakimci: BAKIMCI.has(x.author_association), metin: short(x.body, 140),
        }));
      }
    }
    return out;
  } catch (e) {
    return { hata: (e.cause && (e.cause.code || e.cause.message)) || e.message };
  }
}

// Resmi belge: tum metnin ve '#' basligiyla baslayan her bolumun ozeti
async function belgeDurum(url) {
  try {
    const r = await fetch(url, { headers: { 'User-Agent': 'flop-izleyici', 'Cache-Control': 'no-cache' }, signal: AbortSignal.timeout(20000) });
    if (!r.ok) return { hata: 'HTTP ' + r.status };
    const metin = await r.text();
    if (!metin.trim()) return { hata: 'bos icerik' };
    const bolumler = {};
    let baslik = '(giris)';
    let tampon = [];
    const kapat = () => { bolumler[baslik] = crypto.createHash('sha256').update(tampon.join('\n')).digest('hex').slice(0, 16); };
    for (const satir of metin.split(/\r?\n/)) {
      if (/^#{1,6}\s/.test(satir)) { kapat(); baslik = short(satir.replace(/^#+\s*/, ''), 80); tampon = []; }
      else tampon.push(satir);
    }
    kapat();
    return { ozet: crypto.createHash('sha256').update(metin).digest('hex').slice(0, 16), bolumler };
  } catch (e) {
    return { hata: (e.cause && (e.cause.code || e.cause.message)) || e.message };
  }
}

const ayar = await readJson(AYAR, {});
const topic = ayar.ntfyKonu || '';
const izlenenIssue = Array.isArray(ayar.izlenenIssue) ? ayar.izlenenIssue.filter((n) => Number.isInteger(n) && n > 0) : [1265];
const izlenenBelge = Array.isArray(ayar.izlenenBelge) ? ayar.izlenenBelge.filter((u) => typeof u === 'string' && /^https:\/\//.test(u))
  : ['https://flop.network/llms.txt'];
// Yalniz yerel sinama icin: IZLE_BELGE_TEST verilirse izlenen belge o adres olur
if (process.env.IZLE_BELGE_TEST) izlenenBelge.splice(0, izlenenBelge.length, process.env.IZLE_BELGE_TEST);

if (process.argv.includes('--test-bildirim')) {
  const s = await notify(topic, 'FLOP izleyici test', 'Bildirim calisiyor. ' + new Date().toISOString(), 'white_check_mark');
  console.log('test bildirimi: ' + s);
  process.exit(s === 'gonderildi' ? 0 : 1);
}

const prev = await readJson(STATE, null);
const run = await runCli();
const j = parseLastJson(run.stdout);

// CLI basarili sayilmasi icin: cikis kodu 0, ok:true, rpc ve faucet nesneleri var
const cliOk = run.kod === 0 && !!j && j.ok === true &&
  !!j.rpc && typeof j.rpc === 'object' && !!j.faucet && typeof j.faucet === 'object';
const rpc = cliOk ? j.rpc : {};
const faucet = cliOk ? j.faucet : {};
const rpcOk = cliOk && rpc.reachable === true && typeof rpc.genesis_hash === 'string' && HASH.test(rpc.genesis_hash);
const rpcGenesis = rpcOk ? rpc.genesis_hash.toLowerCase() : null;
const genesisOk = rpcGenesis === EXPECT;
const spec = rpcOk && Number.isFinite(rpc.spec_version) ? rpc.spec_version : null;

// Faucet uc durumlu: hazir / kapali / bilinmiyor
let faucetDurum;
let faucetNeden;
if (!rpcOk) { faucetDurum = 'bilinmiyor'; faucetNeden = cliOk ? 'RPC okunamadi' : 'CLI basarisiz'; }
else if (!genesisOk) { faucetDurum = 'bilinmiyor'; faucetNeden = 'RPC genesis resmi degerle eslesmiyor'; }
else if (faucet.reachable !== true) { faucetDurum = 'bilinmiyor'; faucetNeden = 'faucet okunamadi: ' + short(faucet.error || '-', 120); }
else if (typeof faucet.ready !== 'boolean') { faucetDurum = 'bilinmiyor'; faucetNeden = 'hazirlik bilgisi alinamadi'; }
else if (faucet.network === 'testnet' && faucet.matches_rpc === true && typeof faucet.genesis_hash === 'string' &&
         faucet.genesis_hash.toLowerCase() === EXPECT && faucet.ready === true) { faucetDurum = 'hazir'; faucetNeden = 'tum kosullar saglandi'; }
else {
  faucetDurum = 'kapali';
  faucetNeden = 'network=' + faucet.network + ' matches_rpc=' + faucet.matches_rpc + ' ready=' + faucet.ready +
    ' genesis=' + (faucet.genesis_hash ? String(faucet.genesis_hash).slice(0, 10) + '...' : '-');
}

const cliUyari = run.stderr.split(/\r?\n/).map((s) => s.trim())
  .filter((s) => /is available|below minimum|release check/i.test(s));

let kuruluSurum = null;
try { kuruluSurum = JSON.parse(await readFile(CLI_PKG, 'utf8')).version || null; } catch (e) { /* bos */ }
const npm = await npmLatest();
const gateway = cliOk ? (typeof j.gateway === 'string' && j.gateway ? j.gateway : null) : undefined;
const issueler = {};
for (const n of izlenenIssue) issueler[n] = await issueDurum(n);
const belgeler = {};
for (const u of izlenenBelge) belgeler[u] = await belgeDurum(u);

const now = {
  zaman: new Date().toISOString(),
  cliCikisKodu: run.kod,
  cliOk,
  rpcOk,
  genesis: rpcGenesis,
  genesisOk,
  spec,
  faucetDurum,
  faucetNeden,
  cliUyari: cliUyari.length ? short(cliUyari.join(' | ')) : null,
  kuruluSurum,
  npmSurum: npm.surum || null,
  npmHata: npm.hata || null,
  gateway: gateway === undefined ? 'bilinmiyor' : gateway,
  issueler: Object.fromEntries(Object.entries(issueler).map(([n, d]) => [n, d.hata ? { hata: d.hata } : { durum: d.durum, yorumSayisi: d.yorumlar ? d.yorumlar.length : null }])),
  belgeler: Object.fromEntries(Object.entries(belgeler).map(([u, d]) => [u, d.hata ? { hata: d.hata } : { ozet: d.ozet }])),
};
const p = prev || {};
now.rpcHataSayac = rpcOk ? 0 : (p.rpcHataSayac || 0) + 1;
// Son bilinen degerler; bilinmeyen kontrollerde korunur
now.sonSpec = spec !== null ? spec : (p.sonSpec ?? null);
now.sonGenesis = rpcGenesis || (p.sonGenesis ?? null);
now.sonFaucet = faucetDurum !== 'bilinmiyor' ? faucetDurum : (p.sonFaucet ?? null);
now.npmBildirilen = p.npmBildirilen ?? null;
// gateway: yalniz CLI basariliyken guncellenir (null = yayimlanmamis)
now.sonGateway = gateway !== undefined ? gateway : (p.sonGateway === undefined ? null : p.sonGateway);
// issue: son bilinen durum
const oncekiIssue = p.sonIssue || {};
now.sonIssue = { ...oncekiIssue };
for (const n of izlenenIssue) if (issueler[n].durum) now.sonIssue[n] = issueler[n].durum;
// gorulen yorum kimlikleri (issue basina)
const oncekiYorum = p.sonYorumlar || {};
now.sonYorumlar = { ...oncekiYorum };
for (const n of izlenenIssue) if (issueler[n].yorumlar) now.sonYorumlar[n] = issueler[n].yorumlar.map((y) => y.id);
// belge bolum ozetleri
const oncekiBelge = p.sonBelgeler || {};
now.sonBelgeler = { ...oncekiBelge };
for (const u of izlenenBelge) if (belgeler[u].bolumler) now.sonBelgeler[u] = belgeler[u].bolumler;

const olaylar = [];
if (!prev) {
  olaylar.push(['FLOP izleyici basladi',
    'CLI ' + (cliOk ? 'OK' : 'BASARISIZ (kod ' + run.kod + ')') + ', RPC ' + (rpcOk ? 'OK' : 'okunamadi') +
    ', genesis ' + (genesisOk ? 'resmi degerle ayni' : 'KONTROL ET') + ', spec ' + spec +
    ', faucet ' + faucetDurum + ' (' + faucetNeden + ')', 'information_source']);
} else {
  if (faucetDurum === 'hazir' && p.sonFaucet !== 'hazir') {
    olaylar.push(['Faucet hazir gorunuyor', 'Faucet hazir oldugunu bildiriyor (testnet, genesis resmi degerle ayni, ready=true). ' +
      'Resmi rehberdeki tarifle tek claim denenebilir; fonlama ancak finalized islemle dogrulanir.', 'rotating_light']);
  }
  if (faucetDurum === 'kapali' && p.sonFaucet === 'hazir') {
    olaylar.push(['Faucet artik hazir degil', faucetNeden, 'warning']);
  }
  if (spec !== null && p.sonSpec != null && spec !== p.sonSpec) {
    olaylar.push(['RUNTIME DEGISTI', 'spec ' + p.sonSpec + ' -> ' + spec + '. Aktivasyon blogu duyurusuna bak; yeni CLI gerekebilir.', 'rotating_light']);
  }
  if (rpcGenesis && p.sonGenesis && rpcGenesis !== p.sonGenesis) {
    olaylar.push(['GENESIS DEGISTI', 'Zincir sifirlanmis ya da farkli bir zincire baglanilmis olabilir. Yeni: ' + rpcGenesis, 'rotating_light']);
  }
  if (now.rpcHataSayac === RPC_ALARM) {
    olaylar.push(['RPC okunamiyor', 'Ust uste ' + RPC_ALARM + ' kontrolde zincir okunamadi. Son CLI kodu ' + run.kod + '. ' + short(run.hata || run.stderr, 200), 'warning']);
  }
  if (rpcOk && (p.rpcHataSayac || 0) >= RPC_ALARM) {
    olaylar.push(['RPC geri geldi', 'Zincir yeniden okunabiliyor.', 'white_check_mark']);
  }
  if (gateway !== undefined && 'sonGateway' in p && gateway !== p.sonGateway) {
    olaylar.push(['TESTNET GATEWAY DEGISTI', 'CLI profilindeki gateway: ' + (p.sonGateway || 'yok') + ' -> ' + (gateway || 'yok') +
      '. Gateway yayimlandiysa testnet inference mumkun olabilir.', 'rotating_light']);
  }
  for (const n of izlenenIssue) {
    const d = issueler[n];
    if (d.durum && oncekiIssue[n] && d.durum !== oncekiIssue[n]) {
      olaylar.push(['Issue #' + n + ' ' + d.durum, d.baslik + ' (' + oncekiIssue[n] + ' -> ' + d.durum + (d.neden ? ', ' + d.neden : '') +
        '). https://github.com/flop-labs/network/issues/' + n, 'memo']);
    }
  }
  for (const n of izlenenIssue) {
    const d = issueler[n];
    if (d.yorumlar && Array.isArray(oncekiYorum[n])) {
      const gorulen = new Set(oncekiYorum[n]);
      const yeni = d.yorumlar.filter((y) => !gorulen.has(y.id));
      if (yeni.length) {
        const bakimciVar = yeni.some((y) => y.bakimci);
        olaylar.push(['Issue #' + n + ': ' + yeni.length + ' yeni yorum' + (bakimciVar ? ' (BAKIMCI)' : ''),
          yeni.slice(0, 3).map((y) => (y.bakimci ? '[bakimci] ' : '') + y.yazar + ': ' + y.metin).join(' || ') +
          ' https://github.com/flop-labs/network/issues/' + n, bakimciVar ? 'rotating_light' : 'speech_balloon']);
      }
    }
  }
  for (const u of izlenenBelge) {
    const d = belgeler[u];
    const eski = oncekiBelge[u];
    if (d.bolumler && eski) {
      const degisen = [];
      for (const [b, h] of Object.entries(d.bolumler)) {
        if (!(b in eski)) degisen.push('+ ' + b);
        else if (eski[b] !== h) degisen.push('~ ' + b);
      }
      for (const b of Object.keys(eski)) if (!(b in d.bolumler)) degisen.push('- ' + b);
      if (degisen.length) {
        olaylar.push(['Resmi belge degisti', u + ' | ' + degisen.slice(0, 8).join(' ; ') + (degisen.length > 8 ? ' ; ...' : '') +
          ' (+ eklendi, ~ degisti, - silindi)', 'page_facing_up']);
      }
    }
  }
  if (now.cliUyari && now.cliUyari !== p.cliUyari) {
    olaylar.push(['CLI surum uyarisi', 'CLI kendi kontrolunde sunu yazdi: ' + now.cliUyari, 'warning']);
  }
}
if (npm.surum && kuruluSurum && npm.surum !== kuruluSurum && npm.surum !== now.npmBildirilen) {
  olaylar.push(['npm: yeni CLI surumu', 'npm latest ' + npm.surum + ', kurulu ' + kuruluSurum + '. Guncellemeden once surum notlarini okuyacagiz.', 'package']);
  now.npmBildirilen = npm.surum;
}

// Bildirim kuyrugu: eski bekleyenler + yeni olaylar; basarisizlar kuyrukta kalir
let kuyruk = Array.isArray(p.bekleyen) ? p.bekleyen.slice() : [];
for (const [title, msg, tags] of olaylar) kuyruk.push({ title, msg, tags, ilk: now.zaman, deneme: 0 });
const bildirimler = [];
const kalan = [];
for (const b of kuyruk) {
  const sonuc = await notify(topic, b.title, b.msg + (b.ilk !== now.zaman ? ' (ilk tespit ' + b.ilk + ')' : ''), b.tags);
  bildirimler.push(b.title + ': ' + sonuc);
  if (sonuc !== 'gonderildi') kalan.push({ ...b, deneme: b.deneme + 1 });
}
let atilan = 0;
while (kalan.length > KUYRUK_MAX) { kalan.shift(); atilan++; }
now.bekleyen = kalan;

await appendFile(LOG, JSON.stringify({
  ...now, olaylar: olaylar.map((o) => o[0]), bildirimler, kuyruktanAtilan: atilan,
  cliHata: run.hata, cliStdout: short(run.stdout, 3000), cliStderr: short(run.stderr, 1000),
}) + '\n');
await writeFile(STATE, JSON.stringify(now, null, 2));

console.log(now.zaman + ' cli=' + (cliOk ? 'OK' : 'BASARISIZ kod=' + run.kod) + ' rpc=' + (rpcOk ? 'OK' : 'YOK') +
  ' genesis=' + (genesisOk ? 'OK' : rpcGenesis) + ' spec=' + spec + ' faucet=' + faucetDurum + ' (' + faucetNeden + ')' +
  ' cli_kurulu=' + kuruluSurum + ' npm=' + (npm.surum || 'hata: ' + npm.hata) + ' gateway=' + now.gateway +
  ' issue=' + izlenenIssue.map((n) => '#' + n + ':' + (issueler[n].durum ? issueler[n].durum + '/' + (issueler[n].yorumlar ? issueler[n].yorumlar.length : '?') + ' yorum' : 'hata ' + issueler[n].hata)).join(',') +
  ' belge=' + izlenenBelge.map((u) => (belgeler[u].ozet || 'hata ' + belgeler[u].hata)).join(',') +
  (now.cliUyari ? ' uyari=' + now.cliUyari : ''));
for (const b of bildirimler) console.log('bildirim ' + b);
if (kalan.length) console.log('kuyrukta bekleyen bildirim: ' + kalan.length);
process.exit(0);
