#!/usr/bin/env bash
# claim.mjs senaryo testleri: sahte zincir + sahte faucet (test/mock.mjs). Gercek aga dokunmaz.
# Kullanim (depo kokunde, once `npm ci`):   bash test/test.sh
# Gerekenler: Linux/macOS kabugu, node 22+, curl, timeout. Toplam sure ~4-5 dakika.
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
TMP="$(mktemp -d)"
export MOCK_DIR="$TMP/mock" MOCK_WS_PORT=9944 MOCK_HTTP_PORT=8787
export CLAIM_RPC=ws://127.0.0.1:9944 CLAIM_FAUCET=http://127.0.0.1:8787 CLAIM_POLL_MS=200 CLAIM_FINAL_BEKLE_SN=6 CLAIM_TIMEOUT_MS=2500
export FLOP_KEY_PASSWORD='deneme-parola-123'
GEN_TESTNET=0x918abd58fb16306b30ef3886514cfaebffecb4de43e82b6f8ec4795c43cfd800
GEN_DEVNET=0x99c172c095340ace980631f9123544c6bebd4839f3437e463533422d8be2d631
POSTS="$MOCK_DIR/posts.jsonl"; OUT="$TMP/o.txt"
GECTI=0; KALDI=0; MOCK_PID=

# Test cuzdani: resmi CLI ile her calistirmada sifirdan, ag gerektirmeden
KS0="$TMP/ks0.json"
node node_modules/@flop-labs/cli/dist/cli.js --offline keys generate --type sr25519 --name test --out "$KS0" --password-env FLOP_KEY_PASSWORD > /dev/null || { echo "test cuzdani uretilemedi"; exit 1; }

mockdurdur(){ if [ -n "$MOCK_PID" ]; then kill "$MOCK_PID" 2>/dev/null; wait "$MOCK_PID" 2>/dev/null; MOCK_PID=; fi; }
mockbaslat(){ mockdurdur; rm -rf "$MOCK_DIR"; node test/mock.mjs > "$TMP/mock.log" 2>&1 & MOCK_PID=$!; for i in $(seq 1 50); do [ -f "$MOCK_DIR/ready" ] && return; sleep 0.2; done; echo "mock baslamadi"; cat "$TMP/mock.log"; exit 1; }
trap 'mockdurdur; rm -rf "$TMP"' EXIT
yeni(){ export CLAIM_DIR="$TMP/s-$1"; rm -rf "$CLAIM_DIR"; mkdir -p "$CLAIM_DIR"; cp "$KS0" "$CLAIM_DIR/ks.json"; KS="$CLAIM_DIR/ks.json"; ST="$CLAIM_DIR/claim-durum.json"; mockbaslat; }
ctl(){ curl -s -X POST "localhost:$MOCK_HTTP_PORT/_ctl" -d "$1" > /dev/null; }
r(){ timeout 150 node claim.mjs --keystore "$KS" "$@" > "$OUT" 2>&1; KOD=$?; SON=$(grep '^SONUC' "$OUT"); }
posts(){ [ -f "$POSTS" ] && wc -l < "$POSTS" | tr -d ' ' || echo 0; }
durum(){ node -e "try{const s=JSON.parse(require('fs').readFileSync(process.argv[1],'utf8'));console.log(typeof s.durum==='string'?s.durum:JSON.stringify(s.durum))}catch(e){console.log('yok')}" "$ST"; }
gecmis(){ node -e "const fs=require('fs');const f=process.argv[1];const ms=Number(process.argv[2]);const s=JSON.parse(fs.readFileSync(f));for(const k of process.argv.slice(3)){ if(s[k]) s[k]=new Date(Date.parse(s[k])-ms).toISOString(); } fs.writeFileSync(f,JSON.stringify(s,null,2))" "$ST" "$@"; }
finalizeIlerlet(){ node -e "const {WebSocket}=require('ws');const w=new WebSocket('ws://127.0.0.1:$MOCK_WS_PORT');let n=0;w.on('open',()=>{const f=()=>{w.send(JSON.stringify({jsonrpc:'2.0',id:++n,method:'chain_getFinalizedHead',params:[]}));if(n<$1)setTimeout(f,2);else setTimeout(()=>w.close(),100)};f()})"; }
kaldi(){ KALDI=$((KALDI+1)); echo "KALDI  $1"; }
# bekle <ad> <beklenen cikis kodu> <beklenen POST sayisi> <beklenen durum> [SONUC icinde aranacak metin] [kilitkalsin]
bekle(){
  local ok=1; [ "$KOD" = "$2" ] || ok=0; [ "$(posts)" = "$3" ] || ok=0; [ "$(durum)" = "$4" ] || ok=0
  [ -z "${5:-}" ] || echo "$SON" | grep -q -- "$5" || ok=0
  [ -f "$CLAIM_DIR/claim.kilit" ] && [ "${6:-}" != "kilitkalsin" ] && ok=0
  if [ $ok = 1 ]; then GECTI=$((GECTI+1)); echo "GECTI  $1 | kod $KOD | POST $(posts) | $(durum)";
  else KALDI=$((KALDI+1)); echo "KALDI  $1 | kod $KOD (beklenen $2) | POST $(posts) (beklenen $3) | durum $(durum) (beklenen $4) | $SON"; tail -8 "$OUT"; fi; }

echo "== on kontroller"
yeni on; r --kontrol; bekle "kontrol, istek yok" 0 0 yok "kontrol tamam, faucet acik ve hazir"
FLOP_KEY_PASSWORD=yanlis r --kontrol; bekle "kontrol, yanlis parola" 1 0 yok "parola yanlis"
FLOP_KEY_PASSWORD=yanlis r; bekle "claim, yanlis parola" 1 0 yok "parola yanlis"
ctl '{"faucetStatus":"closed"}'; r; bekle "faucet kapali" 2 0 yok "istek gonderilmedi"
ctl "{\"faucetStatus\":\"open\",\"chainGenesis\":\"$GEN_DEVNET\"}"; r; bekle "faucet devnet genesis" 1 0 yok "faucet agi"
ctl "{\"chainGenesis\":\"$GEN_TESTNET\",\"rpcGenesis\":\"$GEN_DEVNET\"}"; r; bekle "RPC devnet genesis" 1 0 yok "yanlis ag"
ctl "{\"rpcGenesis\":\"$GEN_TESTNET\",\"healthReady\":false}"; r --kontrol; bekle "/health hazir degil -> kontrol" 2 0 yok "faucet hazir degil"
r; bekle "/health hazir degil -> claim istek gondermez" 2 0 yok "faucet hazir degil"
for hm in 503true string missing badjson; do
  yeni "h-$hm"; ctl "{\"healthMode\":\"$hm\"}"; r; bekle "/health $hm -> hazir sayilmaz, istek yok" 2 0 yok "faucet hazir degil"
done

echo "== bekleyen istek + faucet hazir degil"
yeni saglik; ctl '{"queue":["drop"]}'; r; bekle "cevap koptu -> bilinmiyor" 2 1 bilinmiyor
ctl '{"healthReady":false}'; gecmis 61000 tekrarSonra; r; bekle "faucet hazir degil -> tekrar gonderilmez" 2 1 bilinmiyor "faucet hazir degil"
ctl '{"healthReady":true}'; r; bekle "faucet hazir -> ayni nonce, finalized" 0 2 finalized "+10.0000"
node -e "const l=require('fs').readFileSync(process.argv[1],'utf8').trim().split('\n').map(JSON.parse);process.exit(l[0].body.nonce===l[1].body.nonce?0:1)" "$POSTS" && echo "       iki POST ayni nonce" || kaldi "nonce farkli"

echo "== normal claim ve 24 saat"
yeni normal; r; bekle "ok -> finalized, yalniz kendi islemimizin 10 FLOP'u" 0 1 finalized "+10.0000 FLOP"
grep -q '"aktarim": "10000000000000000000"' "$ST" && echo "       aktarim tam 10 FLOP (ayni bloktaki 7 planck sayilmadi)" || kaldi "aktarim tutari"
r; bekle "24 saat dolmadan" 2 1 finalized "erken"
r --yeni-istek; bekle "--yeni-istek normal durumda reddedilir" 1 1 finalized "gecersiz kullanim"
gecmis 90000000 ilkGonderim; ctl '{"queue":["spend"]}'; r; bekle "24 sa sonra agent_spend_missing" 1 2 reddedildi "agent_spend_missing"

echo "== faucet isledi, cevap koptu, durum dosyasi bozuldu"
yeni bozuk; ctl '{"queue":["okdrop"]}'; r; bekle "okdrop -> bilinmiyor" 2 1 bilinmiyor "AYNI nonce"
printf '{"adres": "5HnNwkGV7KNC' > "$ST"; r; bekle "bozuk durum -> dur, yeni istek yok" 1 1 yok "guvenilir degil"
echo '' > "$ST"; r; bekle "bos durum dosyasi -> dur" 1 1 yok "guvenilir degil"

echo "== okdrop sonrasi saglam durumla ayni nonce"
yeni okdrop; ctl '{"queue":["okdrop"],"finalizeAfter":1}'; r; bekle "okdrop -> bilinmiyor" 2 1 bilinmiyor
gecmis 61000 tekrarSonra; r; bekle "ayni nonce tekrar -> islem ilk denemeden bulunur" 0 2 finalized "+10.0000"
node -e "const l=require('fs').readFileSync(process.argv[1],'utf8').trim().split('\n').map(JSON.parse);process.exit(l[0].body.nonce===l[1].body.nonce?0:1)" "$POSTS" && echo "       iki POST ayni nonce" || kaldi "nonce farkli"

echo "== iki surec ayni anda"
yeni eszamanli; ctl '{"queue":["hang","ok"]}'
( timeout 60 node claim.mjs --keystore "$KS" > "$TMP/o1.txt" 2>&1 ) & P1=$!
sleep 0.15
for i in $(seq 1 40); do [ -f "$CLAIM_DIR/claim.kilit" ] && break; sleep 0.05; done
r; K2=$KOD; S2=$SON; wait $P1
KOD=$K2; SON=$S2; bekle "ikinci surec kilide takilir, tek POST" 2 1 bilinmiyor "kilit var"
echo '{"pid":99999,"zaman":"2026-11-25T00:00:00Z"}' > "$CLAIM_DIR/claim.kilit"; r; bekle "yarim kalmis kilit -> dur" 2 1 bilinmiyor "kilit var" kilitkalsin
rm -f "$CLAIM_DIR/claim.kilit"

echo "== fix_request sonrasi duzeltmeden tekrar"
yeni fix; ctl '{"queue":["badsig"]}'; r; bekle "imza reddi" 1 1 reddedildi "sebep giderilmeden"
r; bekle "duzeltmeden tekrar -> istek yok" 1 1 reddedildi "incelenmeden yeni istek yok"
r --yeni-istek; bekle "--yeni-istek ile yeni nonce" 0 2 finalized "+10.0000"

echo "== islem zincirde yok, bakiye 1 planck artiyor"
yeni sahte; ctl '{"queue":["nevertx"]}'; r; bekle "txHash zincirde yok -> finalized SAYILMAZ" 2 1 kabul "finalized bekleniyor"
ctl '{"planckEkle":"1"}'; r --kontrol; bekle "1 planck artis + kontrol -> hala bekliyor" 2 1 kabul "finalized bekliyor"
r; bekle "kabul varken yeni claim yok" 2 1 kabul "yeni istek gonderilmedi"

echo "== zincirde basarisiz / baskasina aktarim"
yeni fail; ctl '{"queue":["okfail"]}'; r; bekle "ExtrinsicFailed -> basarisiz" 1 1 basarisiz "basarisiz"
r; bekle "basarisiz sonrasi istek yok" 1 1 basarisiz "incelenmeden"
yeni other; ctl '{"queue":["okother"]}'; r; bekle "basari ama aktarim baskasina -> dogrulanamadi" 1 1 dogrulanamadi "aktarim gorulmedi"

echo "== kontrol, bekleyen islemin sonucunu nihai sonuc yapar"
yeni kfail; ctl '{"queue":["okfail"],"finalizeAfter":100}'; r; bekle "basarisiz olacak islem -> kabul" 2 1 kabul "finalized bekleniyor"
finalizeIlerlet 120; r --kontrol; bekle "kontrol: islem zincirde basarisiz -> cikis 1" 1 1 basarisiz "basarisiz"
r --kontrol; bekle "tekrar kontrol: basarisiz durum -> cikis 1" 1 1 basarisiz "incelenmeden"
yeni kother; ctl '{"queue":["okother"],"finalizeAfter":100}'; r; bekle "baskasina aktarim olacak islem -> kabul" 2 1 kabul "finalized bekleniyor"
finalizeIlerlet 120; r --kontrol; bekle "kontrol: aktarim baskasina -> cikis 1" 1 1 dogrulanamadi "aktarim gorulmedi"
yeni kok; ctl '{"queue":["ok"],"finalizeAfter":100}'; r; bekle "basarili olacak islem -> kabul" 2 1 kabul "finalized bekleniyor"
ctl '{"healthReady":false}'; finalizeIlerlet 120; r --kontrol; bekle "kontrol: finalized + faucet hazir degil -> yine cikis 0" 0 1 finalized "onceki claim finalized"
yeni kok2; ctl '{"queue":["ok"],"finalizeAfter":100}'; r; bekle "basarili olacak islem -> kabul" 2 1 kabul "finalized bekleniyor"
finalizeIlerlet 120; gecmis 90000000 ilkGonderim; r; bekle "claim modu: onceki islem simdi finalized -> yeni istek yok, cikis 0" 0 1 finalized "onceki claim finalized"

echo "== gec finality + kontrol ile cozum"
yeni gec; ctl '{"queue":["ok"],"finalizeAfter":200}'; r; bekle "finality gec -> kabul" 2 1 kabul "finalized bekleniyor"
finalizeIlerlet 220
r --kontrol; bekle "kontrol -> islem bulundu, finalized" 0 1 finalized "onceki claim finalized"

echo "== retry_later, cevap yok, txHash yok"
yeni retry; ctl '{"queue":["e503","hang","notx","e429","ok"]}'; r; bekle "503 -> bekle" 2 1 bekle
r; bekle "bekleme dolmadan -> istek yok" 2 1 bekle "dolmadi"
gecmis 61000 tekrarSonra; r; bekle "cevap yok -> bilinmiyor" 2 2 bilinmiyor
gecmis 61000 tekrarSonra; r; bekle "200 txHash yok -> bilinmiyor" 2 3 bilinmiyor
gecmis 61000 tekrarSonra; r; bekle "429 -> 1 saat bekle" 2 4 bekle
gecmis 3700000 tekrarSonra; r; bekle "sonunda ok -> finalized" 0 5 finalized
node -e "const l=require('fs').readFileSync(process.argv[1],'utf8').trim().split('\n').map(JSON.parse);process.exit(new Set(l.map(p=>p.body.nonce)).size===1&&l.every(p=>p.nonceType==='string')?0:1)" "$POSTS" && echo "       5 POST'un hepsi ayni nonce, hepsi string" || kaldi "nonce tutarliligi"

echo "== taninmayan ya da eksik durum -> dur, dosyaya dokunma"
yeni durumbozuk; ctl '{"queue":["okdrop"],"finalizeAfter":1}'; r; bekle "okdrop -> bilinmiyor" 2 1 bilinmiyor
cp "$ST" "$TMP/st-yedek.json"
duzenle(){ node -e "const fs=require('fs');const s=JSON.parse(fs.readFileSync(process.argv[2]));$1;fs.writeFileSync(process.argv[1],JSON.stringify(s,null,2))" "$ST" "$TMP/st-yedek.json"; cp "$ST" "$TMP/st-son.json"; }
ayni(){ cmp -s "$ST" "$TMP/st-son.json" && echo "       durum dosyasi degismedi" || kaldi "durum dosyasi degisti"; }
duzenle "s.durum='bilinmiyo';s.tekrarSonra=new Date(Date.now()-1000).toISOString()"; r; bekle "durum 'bilinmiyo' -> dur, POST yok" 1 1 bilinmiyo "guvenilir degil"; ayni
duzenle "s.tekrarSonra=new Date(Date.now()-1000).toISOString();delete s.signature"; r; bekle "imza alani yok -> dur" 1 1 bilinmiyor "guvenilir degil"; ayni
duzenle "s.tekrarSonra=new Date(Date.now()-1000).toISOString();s.nonce='123'"; r; bekle "nonce mesajla uyusmuyor -> dur" 1 1 bilinmiyor "guvenilir degil"; ayni
duzenle "s.tekrarSonra=new Date(Date.now()-1000).toISOString();s.signature='0x'+'ab'.repeat(64)"; r; bekle "imza gecersiz -> dur" 1 1 bilinmiyor "guvenilir degil"; ayni
duzenle "s.durum='kabul';s.tekrarSonra=undefined"; r --kontrol; bekle "kabul ama txHash yok -> dur" 1 1 kabul "guvenilir degil"; ayni
for v in 'null' '["bilinmiyor"]' '["kabul"]' '42' '{"a":1}' '"toString"' '"__proto__"'; do
  duzenle "s.durum=$v;s.tekrarSonra=new Date(Date.now()-1000).toISOString()"; r
  if [ "$KOD" = 1 ] && [ "$(posts)" = 1 ] && echo "$SON" | grep -q "guvenilir degil" && cmp -s "$ST" "$TMP/st-son.json"; then GECTI=$((GECTI+1)); echo "GECTI  durum $v -> dur, POST yok, dosya korundu"; else kaldi "durum $v | kod $KOD | POST $(posts) | $SON"; fi
done
duzenle "s.tekrarSonra=new Date(Date.now()-1000).toISOString()"; r; bekle "saglam dosyayla ayni nonce -> finalized" 0 2 finalized "+10.0000"

echo "== islemin blogunda olaylar bir kez okunamiyor"
yeni olayhata; ctl '{"queue":["ok"],"finalizeAfter":3,"eventsHata":1}'; r; bekle "claim beklerken gecici hata -> baglanti yenilenir, finalized" 0 1 finalized "+10.0000"
grep -q "gecici hata (test)" "$OUT" && echo "       gecici hata gercekten olustu" || kaldi "hata enjekte edilmedi"
yeni olayhata2; ctl '{"queue":["ok"],"finalizeAfter":100}'; r; bekle "finality gec -> kabul" 2 1 kabul "finalized bekleniyor"
finalizeIlerlet 120
ctl '{"eventsHata":1}'; r --kontrol; bekle "kontrolde gecici hata -> dur, ilerleme kaydedilmez" 1 1 kabul "beklenmeyen hata"
r --kontrol; bekle "ikinci kontrol -> ayni blok bulunur, finalized" 0 1 finalized "onceki claim finalized"

echo "== uzun bekleme (70 sn): zaman asimi zamanlayicilari calismayi bozmamali"
yeni uzun; ctl '{"queue":["nevertx"]}'; CLAIM_FINAL_BEKLE_SN=70 CLAIM_POLL_MS=2000 r; bekle "70 sn finality bekleme" 2 1 kabul "finalized bekleniyor"
grep -q "beklenmeyen" "$OUT" && kaldi "beklenmeyen hata goruldu" || echo "       beklenmeyen hata yok"

echo "== gizlilik"
grep -rl "deneme-parola-123" "$TMP" 2>/dev/null && kaldi "parola bir dosyada" || echo "       parola hicbir dosyada yok"
ls "$TMP"/s-*/claim-durum.json.*.tmp 2>/dev/null && kaldi "gecici dosya kaldi" || echo "       gecici durum dosyasi kalmadi"

echo "TOPLAM: $GECTI gecti, $KALDI kaldi"
[ "$KALDI" = 0 ]
