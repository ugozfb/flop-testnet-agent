#!/usr/bin/env bash
# izle.mjs senaryo testleri: sahte gateway/ntfy/npm/GitHub (test/izle-mock.mjs) ve sahte CLI. Gercek aga dokunmaz.
# Kullanim (depo kokunde, once `npm ci`):   bash test/izle-test.sh
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
TMP="$(mktemp -d)"
B=http://127.0.0.1:8790
export IZLE_MOCK_DIR="$TMP/mock" IZLE_MOCK_PORT=8790
export IZLE_DIR="$TMP/izle" IZLE_CLI="$ROOT/test/izle-sahte-cli.mjs" IZLE_CLI_PKG="$TMP/cli-pkg.json" IZLE_SAHTE_CLI_JSON="$TMP/cli.json"
export IZLE_NTFY_URL=$B/ntfy IZLE_NPM_URL=$B/npm IZLE_GH_URL=$B/gh IZLE_BELGE_TEST=$B/belge IZLE_GW_URL=$B/gw
KONU='gizli-konu-test-7f3a'
NT="$IZLE_MOCK_DIR/ntfy.jsonl"; ST="$IZLE_DIR/izle-durum.json"; OUT="$TMP/o.txt"
GECTI=0; KALDI=0; MOCK_PID=
GEN=0x918abd58fb16306b30ef3886514cfaebffecb4de43e82b6f8ec4795c43cfd800

mkdir -p "$IZLE_DIR"
echo '{"ntfyKonu":"'"$KONU"'","izlenenIssue":[1265]}' > "$IZLE_DIR/ayar.json"
echo '{"version":"0.9.1"}' > "$IZLE_CLI_PKG"
# cli <spec> <gateway alani: url ya da null>
cli(){ local g='null'; [ "$2" != null ] && g="\"$2\""; echo '{"ok":true,"network":"testnet","rpc":{"reachable":true,"genesis_hash":"'$GEN'","spec_version":'$1'},"gateway":'$g',"faucet":{"reachable":true,"ready":true,"network":"testnet","genesis_hash":"'$GEN'","matches_rpc":true}}' > "$IZLE_SAHTE_CLI_JSON"; }
cli 1014039 https://gateway.testnet.flop.network

mockdurdur(){ if [ -n "$MOCK_PID" ]; then kill "$MOCK_PID" 2>/dev/null; wait "$MOCK_PID" 2>/dev/null; MOCK_PID=; fi; }
trap 'mockdurdur; rm -rf "$TMP"' EXIT
rm -rf "$IZLE_MOCK_DIR"; node test/izle-mock.mjs > "$TMP/mock.log" 2>&1 & MOCK_PID=$!
for i in $(seq 1 50); do [ -f "$IZLE_MOCK_DIR/ready" ] && break; sleep 0.2; done
[ -f "$IZLE_MOCK_DIR/ready" ] || { echo "mock baslamadi"; cat "$TMP/mock.log"; exit 1; }
ctl(){ curl -s -X POST "$B/_ctl" -d "$1" > /dev/null; }
say(){ [ -f "$NT" ] && wc -l < "$NT" | tr -d ' ' || echo 0; }
# calis: izleyiciyi bir kez calistirir; YENI = bu calismada gelen bildirimler (baslik | govde)
calis(){ local once; once=$(say); timeout 120 node izle.mjs > "$OUT" 2>&1; KOD=$?; YENI=$(tail -n +$((once+1)) "$NT" 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{for(const l of s.split("\n").filter(Boolean)){const j=JSON.parse(l);console.log(j.baslik+" | "+j.govde)}})'); ADET=$(printf '%s' "$YENI" | grep -c . ); }
# bak <ad> <beklenen bildirim adedi> [bildirimlerde aranacak metin]
bak(){
  local ok=1; [ "$KOD" = 0 ] || ok=0; [ "$ADET" = "$2" ] || ok=0
  [ -z "${3:-}" ] || printf '%s' "$YENI" | grep -q -- "$3" || ok=0
  if [ $ok = 1 ]; then GECTI=$((GECTI+1)); echo "GECTI  $1 | bildirim $ADET"; [ -n "$YENI" ] && printf '%s\n' "$YENI" | cut -c1-150 | sed 's/^/       /';
  else KALDI=$((KALDI+1)); echo "KALDI  $1 | kod $KOD | bildirim $ADET (beklenen $2) | aranan: ${3:-}"; printf '%s\n' "$YENI" | sed 's/^/       /'; tail -5 "$OUT"; fi; }
alan(){ node -e "const s=JSON.parse(require('fs').readFileSync(process.argv[1],'utf8'));console.log(JSON.stringify(s[process.argv[2]]))" "$ST" "$1"; }

echo "== ilk calisma ve sakin durum"
calis; bak "ilk calisma: tek baslangic bildirimi, gateway ve model bilgisiyle" 1 "gateway acik (status=ok, testnet/live).*qwen/qwen3-14b"
calis; bak "degisiklik yok -> bildirim yok" 0
[ "$(alan gwDurum)" = '"acik"' ] && [ "$(alan gwKapasite)" = 639 ] && [ "$(alan gwMadenci)" = 2 ] && { GECTI=$((GECTI+1)); echo "GECTI  durum dosyasinda gateway alanlari (acik, 639, 2)"; } || { KALDI=$((KALDI+1)); echo "KALDI  gateway alanlari: $(alan gwDurum) $(alan gwKapasite) $(alan gwMadenci)"; }

echo "== model listesi: degisiklik iki kontrolde ayni gorulmeli"
ctl '{"modelListesi":["meta/llama-3","qwen/qwen3-14b"]}'
calis; bak "yeni model ilk kez gorundu -> henuz bildirim yok" 0
calis; bak "yeni model ikinci kez -> bildirim" 1 "Gateway model listesi degisti.*+ meta/llama-3"
ctl '{"modelListesi":["qwen/qwen3-14b"]}'
calis; bak "model bir kontrolluk kayboldu -> bildirim yok" 0
ctl '{"modelListesi":["meta/llama-3","qwen/qwen3-14b"]}'
calis; bak "model geri geldi (dalgalanma) -> bildirim yok" 0
ctl '{"modelListesi":[]}'
calis; bak "liste bosaldi ilk kez -> bildirim yok" 0
calis; bak "liste bos ikinci kez -> bildirim" 1 "- meta/llama-3.*hazir model yok"
ctl '{"modelListesi":["qwen/qwen3-14b"]}'
calis; calis; bak "model geri geldi ikinci kontrol -> bildirim" 1 "+ qwen/qwen3-14b"

echo "== araya okuma hatasi giren model degisikligi"
ctl '{"modelListesi":["meta/llama-3","qwen/qwen3-14b"]}'
calis; bak "yeni liste ilk kez -> bildirim yok" 0
ctl '{"models":"e500"}'
calis; bak "araya model 500 girdi -> bildirim yok" 0
ctl '{"models":"ok"}'
calis; bak "ayni yeni liste hatadan sonra -> sayac sifirdan, bildirim yok" 0
calis; bak "ayni yeni liste ust uste ikinci basarili okuma -> bildirim" 1 "+ meta/llama-3"
ctl '{"modelListesi":["qwen/qwen3-14b"]}'
calis; ctl '{"models":"drop"}'; calis; ctl '{"models":"ok"}'
calis; bak "geri donus: kopan baglanti araya girince yine bildirim yok" 0
calis; bak "geri donus ikinci basarili okuma -> bildirim" 1 "- meta/llama-3"

echo "== gateway saglik durumu (iki kontrol esigi)"
ctl '{"health":"e503json"}'
calis; bak "503 ilk kez -> bildirim yok" 0
calis; bak "503 ikinci kez -> kapali bildirimi" 1 "Testnet gateway kapali.*HTTP 503"
calis; bak "503 ucuncu kez -> tekrar bildirim yok" 0
ctl '{"health":"ok"}'
calis; bak "geri acildi -> bildirim" 1 "Testnet gateway yeniden acik"
calis; bak "acik kaldi -> bildirim yok" 0
ctl '{"health":"e503json"}'
calis; ctl '{"health":"ok"}'
calis; bak "tek kontrolluk 503 sonra acik -> bildirim yok" 0
ctl '{"health":"drop"}'
calis; calis; bak "baglanti kopuyor x2 -> okunamiyor bildirimi" 1 "Testnet gateway okunamiyor.*health okunamadi"
ctl '{"health":"e502html"}'
calis; bak "okunamiyor iken HTML 502 -> yeni bildirim yok" 0
ctl '{"health":"ok"}'
calis; bak "acildi" 1 "yeniden acik"
for m in degraded devnet notlive; do
  ctl '{"health":"'$m'"}'
  calis; calis
  case $m in degraded) a="status=degraded";; devnet) a="baska ag bildiriyor: devnet/live";; notlive) a="ag durumu testnet/paused";; esac
  bak "health $m x2 -> kapali" 1 "Testnet gateway kapali.*$a"
  ctl '{"health":"ok"}'; calis
done
ctl '{"health":"e403"}'
calis; calis; bak "403 x2 -> okunamiyor (kapali degil)" 1 "Testnet gateway okunamiyor.*HTTP 403"
ctl '{"health":"ok"}'; calis
ctl '{"health":"noag"}'
calis; bak "ag bilgisi olmayan status=ok -> acik sayilir, bildirim yok" 0
[ "$(alan gwNeden)" = '"status=ok (ag bilgisi yok)"' ] && { GECTI=$((GECTI+1)); echo "GECTI  ag bilgisi yok notu durum dosyasinda"; } || { KALDI=$((KALDI+1)); echo "KALDI  gwNeden: $(alan gwNeden)"; }
ctl '{"health":"ok"}'

echo "== model ucu bozuk"
for m in e500 bad drop; do
  ctl '{"models":"'$m'"}'
  calis; bak "models $m -> bildirim yok" 0
done
[ "$(alan sonGwModeller)" = '["qwen/qwen3-14b"]' ] && { GECTI=$((GECTI+1)); echo "GECTI  model okunamazken son bilinen liste korundu"; } || { KALDI=$((KALDI+1)); echo "KALDI  sonGwModeller: $(alan sonGwModeller)"; }
ctl '{"models":"ok"}'
calis; bak "model ucu duzeldi -> bildirim yok" 0

echo "== v4 durum dosyasindan gecis"
node -e "const fs=require('fs');const f=process.argv[1];const s=JSON.parse(fs.readFileSync(f));for(const k of Object.keys(s))if(/^(gw|sonGw)/.test(k))delete s[k];fs.writeFileSync(f,JSON.stringify(s,null,2))" "$ST"
calis; bak "v4 durumundan ilk v5 calismasi -> 'gateway acik' bildirimi" 1 "Testnet gateway acik | .*qwen/qwen3-14b"
calis; bak "sonraki calisma sakin" 0
node -e "const fs=require('fs');const f=process.argv[1];const s=JSON.parse(fs.readFileSync(f));s.sonGateway=null;fs.writeFileSync(f,JSON.stringify(s,null,2))" "$ST"
cli 1014039 https://gateway.testnet.flop.network
calis; bak "CLI guncellenince profil gateway'i null -> url" 1 "CLI gateway adresi degisti.*yok -> https://gateway.testnet.flop.network"

echo "== eski davranislar"
cli 1014040 https://gateway.testnet.flop.network
calis; bak "runtime degisti" 1 "RUNTIME DEGISTI.*1014039 -> 1014040"
ctl '{"ntfy":"kapali"}'
cli 1014041 https://gateway.testnet.flop.network
calis; bak "ntfy kapali -> bildirim gelmez" 0
grep -q 'kuyrukta bekleyen bildirim: 1' "$OUT" && { GECTI=$((GECTI+1)); echo "GECTI  bildirim kuyrukta"; } || { KALDI=$((KALDI+1)); echo "KALDI  kuyruk yok"; tail -3 "$OUT"; }
ctl '{"ntfy":"ok"}'
calis; bak "ntfy acildi -> kuyruktaki bildirim gider" 1 "RUNTIME DEGISTI.*ilk tespit"
ctl '{"npm":"0.9.2"}'
calis; bak "npm yeni surum" 1 "npm: yeni CLI surumu.*0.9.2"
calis; bak "ayni npm surumu tekrar bildirilmez" 0

echo "== ilk model okumasi basarisiz (yeni kurulum)"
export IZLE_DIR="$TMP/izle2"; ST="$IZLE_DIR/izle-durum.json"; mkdir -p "$IZLE_DIR"; cp "$TMP/izle/ayar.json" "$IZLE_DIR/"
ctl '{"npm":"0.9.1","health":"ok","models":"e500","modelListesi":["qwen/qwen3-14b"]}'
calis; bak "ilk calisma: baslangic bildirimi modelin okunamadigini yaziyor" 1 "model: okunamadi (HTTP 500)"
calis; bak "model hala okunamiyor -> bildirim yok" 0
ctl '{"models":"ok"}'
calis; bak "model listesi ilk kez okundu -> bildirim" 1 "Gateway model listesi okundu.*qwen/qwen3-14b"
calis; bak "sonra sakin" 0

echo "== v4 durumundan gecis, model ucu bozuk"
node -e "const fs=require('fs');const f=process.argv[1];const s=JSON.parse(fs.readFileSync(f));for(const k of Object.keys(s))if(/^(gw|sonGw)/.test(k))delete s[k];fs.writeFileSync(f,JSON.stringify(s,null,2))" "$ST"
ctl '{"models":"bad"}'
calis; bak "gateway acik bildirimi modelin okunamadigini yaziyor" 1 "Testnet gateway acik | .*okunamadi (data alani yok)"
ctl '{"models":"ok"}'
calis; bak "model listesi sonradan okundu -> bildirim" 1 "Gateway model listesi okundu"
calis; bak "sonra sakin" 0

echo "== gizlilik"
if grep -q "$KONU" "$TMP"/izle*/izle-log.jsonl "$TMP"/izle*/izle-durum.json; then KALDI=$((KALDI+1)); echo "KALDI  ntfy konusu log ya da durum dosyasinda"; else GECTI=$((GECTI+1)); echo "GECTI  ntfy konusu log ve durum dosyasinda yok"; fi
if node -e "const fs=require('fs');for(const l of fs.readFileSync(process.argv[1],'utf8').split('\n').filter(Boolean)){const j=JSON.parse(l);if(j.konu!==process.argv[2])process.exit(1)}" "$NT" "$KONU"; then GECTI=$((GECTI+1)); echo "GECTI  tum bildirimler dogru konuya gitti"; else KALDI=$((KALDI+1)); echo "KALDI  yanlis konu"; fi

echo "TOPLAM: $GECTI gecti, $KALDI kaldi"
[ "$KALDI" = 0 ]
