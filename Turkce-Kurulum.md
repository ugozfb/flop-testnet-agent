# FLOP Testnet Agent: Türkçe Kurulum (Windows)

Bu rehber, FLOP Network testnet'ine **agent** olarak katılmak için iki betiğin Windows'ta adım adım kurulumunu anlatır. Hiç komut satırı kullanmamış biri düşünülerek yazıldı.

- **claim.mjs:** Faucet'ten resmî tarifle testnet FLOP alır. Sonucu faucet'in sözüne bırakmaz; işlemi zincirde kesinleşmiş (finalized) bir blokta bulup paranın gerçekten senin adresine geldiğini doğrular.
- **izle.mjs:** Anahtarsız izleyici. Saatte bir faucet'e, zincire, testnet gateway'ine (açık mı, hangi modeli sunuyor) ve resmî belgelere bakar, bir şey değişince telefonuna bildirim atar.

> **Önce oku:** Bu proje resmî değildir, FLOP Labs ile bağı yoktur. Test FLOP'un parasal değeri yoktur, airdrop garanti değildir. 25.11.2026 itibarıyla puanlama başlamadı; puanlı dönem ileride duyurulacak bir aktivasyon bloğunda başlıyor ve öncesi sıfır sayılıyor. **24 kelimeni, cüzdan dosyanı ve parolanı kimseyle, yapay zeka uygulamaları dahil, paylaşma.**

Son güncelleme: 26.11.2026 · CLI 0.9.1

---

## Nasıl okunur?

Her komutun üstünde **⌨️** işareti var. O satırın altındaki komutu kopyala, PowerShell penceresine **sağ tıkla** (yapıştırır), **Enter**'a bas ve satır başındaki `PS C:\...>` yazısının geri gelmesini bekle. Komutları tek tek çalıştır.

---

## 0. Gerekenler

Bilgisayarında **Node.js 22 veya üstü** kurulu olmalı. Yoksa [nodejs.org](https://nodejs.org) adresinden **LTS** sürümünü indirip kur.

**PowerShell'i aç:** Başlat menüsüne `PowerShell` yaz ve **Windows PowerShell**'e tıkla. Yönetici olarak açmana gerek yok.

⌨️ Node sürümünü kontrol et (`v22` ya da daha büyük bir sayı görmelisin):
```powershell
node -v
```

## 1. Dosyaları indir

1. Bu sayfanın üstündeki yeşil **Code** düğmesine bas, **Download ZIP**'i seç.
2. ZIP'i aç. İçindeki **dosyaları** `C:\dev\flop-agent` klasörüne kopyala. `package.json` doğrudan bu klasörün içinde olmalı (`C:\dev\flop-agent\package.json`).

⌨️ Klasöre geç:
```powershell
cd C:\dev\flop-agent
```

⌨️ Gerekli paketleri kur (resmî FLOP CLI dahil; ~1 dakika sürer):
```powershell
npm ci
```

> **Sorun giderme:** "running scripts is disabled on this system" hatası alırsan `npm` yerine `npm.cmd` yaz: `npm.cmd ci`

## 2. Doğru ağda mısın?

⌨️
```powershell
node node_modules\@flop-labs\cli\dist\cli.js --network testnet network status
```

Çıktıdaki genesis şu olmalı:
`0x918abd58fb16306b30ef3886514cfaebffecb4de43e82b6f8ec4795c43cfd800`

Başka bir değer görürsen yanlış ağdasın, devam etme.

## 3. Cüzdanı oluştur

Neden Talisman değil de resmî CLI? Tarayıcı eklentisindeki anahtarı bir betik kullanamaz. CLI, parolanla şifrelenmiş bir **anahtar dosyası** üretir ve betik imzayı bu dosyayla atar.

Aşağıdaki blok:
- `cuzdan\testnet-agent.json` zaten varsa **durur** (CLI var olan dosyanın üstüne sormadan yazar, bu blok buna izin vermez),
- parolayı **iki kez** sorar, en az 12 karakter ister,
- 24 kelimeyi ekrana **bir kez** basar.

Parolada Türkçe harf kullanma ve parolayı da kâğıda yaz.

⌨️ Bloğun **tamamını** tek seferde yapıştır ve Enter'a bas. Satır başında `>>` görürsen bir kez daha Enter:
```powershell
& {
    $hedef = "C:\dev\flop-agent\cuzdan\testnet-agent.json"
    Remove-Item Env:FLOP_KEY_PASSWORD -ErrorAction SilentlyContinue
    if (Test-Path -LiteralPath $hedef) { throw "Cuzdan zaten var. Yeniden olusturma." }
    $p1 = $null; $p2 = $null
    try {
        $p1 = Read-Host "Cuzdan parolasi" -AsSecureString
        $p2 = Read-Host "Parola tekrar" -AsSecureString
        $d1 = [System.Net.NetworkCredential]::new("", $p1).Password
        $d2 = [System.Net.NetworkCredential]::new("", $p2).Password
        if (($d1 -cne $d2) -or ($d1.Length -lt 12)) { throw "Parolalar ayni degil veya 12 karakterden kisa." }
        $env:FLOP_KEY_PASSWORD = $d1
        node "C:\dev\flop-agent\node_modules\@flop-labs\cli\dist\cli.js" --offline keys generate --type sr25519 --name testnet-agent --out $hedef --password-env FLOP_KEY_PASSWORD --show-secret
        if ($LASTEXITCODE -ne 0) { throw "CLI hata verdi. Yeniden olusturmadan once dosyanin durumunu kontrol edelim." }
    }
    catch { Remove-Item Env:FLOP_KEY_PASSWORD -ErrorAction SilentlyContinue; throw }
    finally {
        if ($null -ne $p1) { $p1.Dispose() }
        if ($null -ne $p2) { $p2.Dispose() }
        Remove-Variable d1, d2 -ErrorAction SilentlyContinue
    }
}
```

Ekrana gelen **24 kelimeyi kâğıda yaz** ve iki kez karşılaştır. Bu ekranın **görüntüsünü alma**.

⌨️ Sonra ekranı temizle:
```powershell
Clear-Host
```

⌨️ Adresini gör (bu ekranı paylaşabilirsin; adres herkese açık bir bilgidir):
```powershell
node node_modules\@flop-labs\cli\dist\cli.js keys inspect cuzdan\testnet-agent.json
```

**Kasa benzetmesi:** `cuzdan\testnet-agent.json` kilitli bir kasa, parola anahtarıdır. Dosya tek başına işe yaramaz; dosya ve parola birlikte cüzdanın tam kontrolünü verir. 24 kelime ise **tek başına** tam kontrol verir. Dosyayı bir USB'ye yedekle ama parolayı aynı yerde tutma.

## 4. Kuru deneme (hiçbir istek göndermez)

⌨️
```powershell
node claim.mjs --keystore cuzdan\testnet-agent.json --kontrol
```

Görmen gerekenler:
- `[OK] parola: keystore bu parolayla aciliyor`
- `[OK] faucet /health`
- en altta `SONUC: kontrol tamam, faucet acik ve hazir; istek gonderilmedi`

En üstte birkaç uyarı satırı çıkabilir, onlar önemli değil. Önemli olanlar `[OK]`, `[HATA]` ve `SONUC` satırları.

## 5. Faucet hazır mı?

Faucet'in `/limits` sayfası "open" derken `/health` sayfası "hazır değilim" diyebiliyor. 25.11'de tam claim anında bu oldu. Betik bunu zaten kontrol ediyor; elle bakmak istersen:

⌨️
```powershell
try { $h = Invoke-RestMethod https://faucet.flop.network/health; "HAZIR: " + $h.ready } catch { "HAZIR DEGIL (HTTP " + [int]$_.Exception.Response.StatusCode + ")" }
```

`HAZIR: True` görmeden claim atma.

## 6. Claim

⌨️ **Bir kez** çalıştır:
```powershell
node claim.mjs --keystore cuzdan\testnet-agent.json
```

Sırayla şunları görürsün:
1. `[OK] imza`
2. `[OK] claim` (yanında txHash, yani işlemin kimlik numarası)
3. Birkaç kez `islem henuz finalized degil` ya da `... finalized blok tarandi`
4. En sonda `SONUC: claim finalized: +10.0000 FLOP (blok ...)`

Birkaç dakika sürebilir. **Sonucu görmeden ikinci kez çalıştırma.** Aynı anda ikinci bir pencerede çalıştırmaya kalkarsan betik kendisi durdurur (`kilit var`).

> **Resmî CLI'nin kendi komutu da var.** CLI 0.9.0'dan (25.11.2026) beri şu komut da aynı imzalı claim'i atabiliyor:
> ```powershell
> node node_modules\@flop-labs\cli\dist\cli.js --network testnet --keystore cuzdan\testnet-agent.json --password-env FLOP_KEY_PASSWORD faucet request
> ```
> O komut isteği bir kez gönderir, nonce'u ve işlem numarasını ekrana yazar. Cevap gelmezse nonce'u **senin** not edip `--nonce` ile tekrar çalıştırman gerekir; "finalized" bilgisini de faucet'in cevabından alır.
> claim.mjs bunları senin yerine yapar: imzalı isteği diske kaydedip aynı nonce'la kendisi tekrar gönderir, faucet hazır değilse hiç göndermez, işlemi kendi bağlantısıyla kesinleşmiş blokta bulur, kanıt dosyası yazar.
> İstediğini kullan ama **aynı talep için ikisini karıştırma**: claim.mjs'te bekleyen istek varsa onu claim.mjs ile bitir.
> (Bu karşılaştırma CLI 0.9.1'in kodu okunarak ve komut testlerdeki sahte faucet'e karşı çalıştırılarak yapıldı. Resmî komut gerçek faucet'te denenmedi.)

Pencereyi kapatınca parola bellekten silinir. Pencereyi açık bırakacaksan iş bitince parolayı sil:

⌨️
```powershell
Remove-Item Env:FLOP_KEY_PASSWORD
```

## 7. SONUC satırı ne diyor?

En alttaki `SONUC` satırına bak:

| SONUC'ta şu geçiyorsa | Anlamı | Ne yapacaksın |
|---|---|---|
| `claim finalized` | Para geldi ve zincirde doğrulandı | Bitti |
| `kontrol tamam, faucet acik ve hazir` | Kuru deneme temiz. Sonunda `bekleyen istek var` yazıyorsa claim komutu yeni talep değil, önceki isteği aynı nonce ile tekrarlar | Claim atabilirsin |
| `onceki claim finalized` | Önceki kabul edilmiş claim bu çalışmada zincirde doğrulandı; yeni istek gönderilmedi | Bitti |
| `faucet hazir degil` | Faucet hazır değil, istek gönderilmedi. Bekleyen bir istek varsa kaydı korunur | Bekle, 5. adımla bak, hazır olunca aynı komutu çalıştır |
| `bilinmiyor` ya da `bekle:` | Kesin cevap gelmedi, istek kaydedildi | Yazan saatten sonra, faucet hazırken **aynı komutu** çalıştır. Betik aynı isteği (aynı nonce) gönderir, ikinci ödeme olmaz |
| `bekleme suresi dolmadi` | Bekleyen isteği tekrar göndermenin zamanı gelmedi | Yazan saati bekle |
| `finalized bekleniyor` ya da `finalized bekliyor` | Faucet kabul etti, işlem henüz kesinleşmedi | Birkaç dakika sonra `--kontrol` ile çalıştır |
| `erken` | Son başarılı claim'den bu yana 24 saat geçmedi | Bekle |
| `reddedildi` | Faucet reddetti | Sebebi oku. `agent_spend_missing` = önce önceki 10 FLOP harcanmalı (8. adım) |
| `incelenmeden yeni istek yok` | Önceki istek reddedildi, zincirde başarısız oldu ya da doğrulanamadı | `claim-durum.json` ve `kanit\` klasörüne bak. Sebebi giderdiysen `--yeni-istek` ile çalıştır |
| `durduruldu` | Faucet "operatöre bildir" dedi | Dur, kanıt dosyasıyla bildir |
| `islem zincirde basarisiz` ya da `aktarim gorulmedi` | İşlem zincirde başarısız oldu ya da para sana gelmedi | `kanit\` klasöründeki son dosyayı incele. Sebebi giderdiysen `--yeni-istek` |
| `kilit var` | Başka bir pencerede çalışıyor ya da önceki çalışma yarıda kesildi | Çalışan pencere yoksa `claim.kilit` dosyasını sil |
| `durum dosyasi guvenilir degil` | `claim-durum.json` bozuk ya da tanınmıyor | **Silme**, önce incele |
| `parola yok` ya da `parola yanlis` | Parola girilmemiş (pencere kapanınca silinir) ya da yanlış | Parolayı tekrar gir (aşağıda) |
| `yanlis ag` ya da `faucet agi dogrulanamadi` | Genesis resmî değerle tutmuyor | Devam etme, resmî duyurulara bak |
| `RPC okunamadi` ya da `beklenmeyen hata` | Bağlantı ya da ağ sorunu | Biraz sonra tekrar dene; bekleyen istek varsa kaydı korunur |
| `kullanici durdurdu` | Ctrl+C ile durdurdun | Bekleyen istek kaydı korunur, aynı komutla devam edilir |

⌨️ Pencereyi kapattıysan ve **yeni** bir claim atacaksan parolayı tekrar gir. Bekleyen bir isteği tekrar göndermek için parola gerekmez; betik kayıtlı imzayı kullanır.
```powershell
$p = Read-Host "Cuzdan parolasi" -AsSecureString; $env:FLOP_KEY_PASSWORD = [System.Net.NetworkCredential]::new("", $p).Password; $p.Dispose(); Remove-Variable p
```
(Bu tek satırlık hâl Windows'ta ayrıca denenmedi; 3. adımdaki blokla aynı yöntemi kullanır.)

Çıkış kodları: `0` bitti, `1` durdu (bakman gerek), `2` şimdi değil (bekle).

**Nonce nedir?** Her talebe verilen benzersiz bir numara. Faucet aynı nonce'la gelen ikinci isteğe yeni para göndermez, aynı işlemi geri verir. Betik, sonucu belirsiz kalan istekte bu yüzden hep aynı nonce'u kullanır.

## 8. İkinci claim ne zaman?

Faucet, ikinci 10 FLOP'u vermeden önce ilkinin **harcanmasını** istiyor (`rolloverRequiresSpend`). Neyin harcama sayıldığını faucet yazmıyor; resmî rehber devnet için "kesinleşmiş, ödemeli bir compute kanalı ya da başka bir hesaba settle edilmiş HTLC" diyor. Gateway'de API anahtarıyla yapılan inference'ı anahtarın sağlayıcısı (broker) öder, senin cüzdanın değil. CLI'ın cüzdandan ödeyen yolları (`session run`, `launch --pay wallet`, `hermes direct`) bir miner'ın oturum adresini istiyor ve 26.11.2026 itibarıyla testnet için böyle bir adres yayımlanmadı. Bu değişene kadar cüzdan başına tek claim. Bu dönemde betiği tekrar çalıştırırsan ilk 24 saatte betiğin kendisi `erken` deyip durur; sonrasında faucet `agent_spend_missing` ile reddeder ve betik yine durur. İkisinin de zararı yok.

## 9. Hangi dosya ne?

Bu dosyalar çalışırken senin klasöründe oluşur ve `.gitignore`'da listelidir. `.gitignore` bir garanti değildir; daha önce Git'e eklenmiş dosyaları korumaz. Kendi kopyanı GitHub'a yükleyeceksen **çalışma klasörünü değil**, ZIP'ten çıkardığın temiz klasörü yükle.

| Dosya | Ne |
|---|---|
| `cuzdan\testnet-agent.json` | Şifreli anahtar dosyan. Kimseyle paylaşma |
| `claim-durum.json` | Son talebin durumu. Bekleyen istek varsa nonce ve imza burada |
| `claim.kilit` | Betik çalışırken var olur, bitince silinir |
| `claim-log.jsonl` | Her çalışmanın tek satırlık özeti |
| `kanit\` | Her çalışmanın ayrıntılı kanıt dosyası (istek, cevap, blok, olaylar) |
| `ayar.json` | İzleyici ayarı (ntfy konu adın) |
| `izle-durum.json`, `izle-log.jsonl` | İzleyicinin durum ve kayıt dosyaları |

## 10. İzleyici (isteğe bağlı)

İzleyici cüzdana hiç dokunmaz. Saatte bir şunlara bakar ve değişiklik olunca telefonuna bildirim atar: faucet hazır mı, runtime ya da genesis değişti mi, RPC çalışıyor mu, testnet gateway açık mı ve hangi modelleri sunuyor, takip ettiğin GitHub issue'larında yeni yorum var mı (bakımcı yorumları işaretlenir), resmî agent rehberinde hangi bölüm değişti, npm'de yeni CLI sürümü çıktı mı.

Gateway'e anahtarsız bakar, inference göndermez. Gateway iki kontrol üst üste açık değilse bir kez haber verir, açılınca yine haber verir. Model listesindeki değişikliği de ancak iki başarılı okumada üst üste aynı görürse bildirir; araya okuma hatası girerse sayım baştan başlar, yani bir saatlik dalgalanmada telefonun ötmez. Liste ilk başta okunamadıysa, ilk okunduğunda haber verir.

**a) Telefona ntfy uygulamasını kur** (App Store / Google Play). Uygulamada **+** ile bir konuya (topic) abone ol. Konu adını **kimsenin tahmin edemeyeceği** bir şey seç, örneğin `flop-` ve arkasına rastgele 20 harf-rakam. **Konu adı parola gibidir:** bilen herkes sana bildirim gönderebilir ya da bildirimlerini okuyabilir. Ekran görüntülerinde görünmemesine dikkat et.

⌨️ **b) Ayar dosyasını oluştur.** `KONU-ADIN` yerine kendi konu adını yaz:
```powershell
'{"ntfyKonu":"KONU-ADIN","izlenenIssue":[1265]}' | Set-Content -Encoding ascii C:\dev\flop-agent\ayar.json
```

⌨️ **c) Deneme bildirimi.** Telefonuna "FLOP izleyici test" gelmeli:
```powershell
node izle.mjs --test-bildirim
```

⌨️ **d) İlk kontrol turu.** Telefonuna "FLOP izleyici basladi" gelmeli (içinde gateway'in durumu ve modeli de yazar):
```powershell
node izle.mjs
```

**e) Saatte bir, pencere açmadan çalışsın (Görev Zamanlayıcı).** Aşağıdaki komutları sırayla çalıştır.

⌨️ Node'un yerini bul:
```powershell
$node = (Get-Command node.exe -ErrorAction Stop).Source
```

⌨️ Pencereyi gizleyen küçük başlatıcıyı oluştur (bloğun tamamını yapıştır):
```powershell
@"
Set sh = CreateObject("WScript.Shell")
rc = sh.Run("""$node"" ""C:\dev\flop-agent\izle.mjs""", 0, True)
WScript.Quit rc
"@ | Set-Content -Encoding Unicode C:\dev\flop-agent\izle-gizli.vbs
```

⌨️ Görevi tanımla (dört satırı sırayla):
```powershell
$act = New-ScheduledTaskAction -Execute "wscript.exe" -Argument '"C:\dev\flop-agent\izle-gizli.vbs"'
$trg = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(2) -RepetitionInterval (New-TimeSpan -Hours 1)
$set = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 10) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName "FLOP izleyici" -Action $act -Trigger $trg -Settings $set -Description "FLOP testnet izleyici (anahtarsiz), saatte bir"
```

⌨️ Görevi hemen bir kez başlat:
```powershell
Start-ScheduledTask -TaskName "FLOP izleyici"
```

Bu komut görevi başlatır ama **bitmesini beklemez**. 1-2 dakika bekle, sonra iki şeye bak:

⌨️ Görevin son çalışması: `LastRunTime` az önceki saat olmalı, `LastTaskResult : 0` olmalı:
```powershell
Get-ScheduledTaskInfo -TaskName "FLOP izleyici"
```

⌨️ İzleyicinin son kayıt satırı: başındaki `"zaman"` az önceki saat olmalı (saat UTC'dir, Türkiye saatinden 3 saat geridir):
```powershell
Get-Content C:\dev\flop-agent\izle-log.jsonl -Tail 1
```

Bilgisayar kapalıyken kaçan çalışmayı, açılıp oturum açınca bir kez yapar, sonra saatte bir devam eder. İzleyici her çalıştığında o anki durumu bir önceki çalışmada gördüğüyle karşılaştırır ve farkı bildirir. Bu yüzden bilgisayar kapalıyken değişip yeniden eski hâline dönen bir durumu göremez.

Klasörün `C:\dev\flop-agent` değilse komutlardaki yolları kendi klasörüne göre değiştir.

## 11. Güncelleme (önceki sürümü kurduysan)

Cüzdanın, `ayar.json` ve durum dosyaların ZIP'te yok, yani üstlerine yazılmaz. Görev Zamanlayıcı'ya dokunmana gerek yok.

1. Yeni ZIP'i indir, aç, içindeki dosyaları `C:\dev\flop-agent` klasörüne kopyala ve "üzerine yaz" de.
2. ⌨️ Klasöre geç:
```powershell
cd C:\dev\flop-agent
```
3. ⌨️ Paketleri yeniden kur:
```powershell
npm ci
```
4. ⌨️ CLI sürümüne bak (`0.9.1` görmelisin):
```powershell
node node_modules\@flop-labs\cli\dist\cli.js --version
```
5. ⌨️ İzleyiciyi bir kez elle çalıştır. Satırda `gw=acik` görmelisin:
```powershell
node izle.mjs
```

Eski izleyiciden geçişte telefonuna bir kez "Testnet gateway acik" gelir; CLI de güncellendiyse ayrıca "CLI gateway adresi degisti" gelir. İkisi de beklenen bildirim.

## Güvenlik özeti

- Anahtar dosyası, 24 kelime ve parola bilgisayarından çıkmaz. Betik bunları hiçbir dosyaya, loga ya da ekrana yazmaz.
- Betik her çalışmada **tek** istek gönderir, döngüye girmez.
- Sonucu belirsiz kalan istekte yeni nonce üretmez. Faucet reddederse sen bakmadan yeni istek göndermez.
- Aynı anda tek kopya çalışır. Durum dosyası bozuksa durur ve dosyaya dokunmaz.
- Sonucu zincirden doğrular: işlem kesinleşmiş blokta, başarılı ve sana aktarım olmalı. Önceki bir isteğin sonucu çıktıysa o çalışma o sonuçla biter, yeni istek göndermez.
- Faucet'in sağlık sayfası hem başarılı bir HTTP kodu hem `ready: true` döndürmüyorsa istek gönderilmez.

## Testler

Gerçek faucet'e dokunmadan önce claim.mjs, sahte bir zincir ve sahte bir faucet üzerinde **71 senaryoda** sınandı. İzleyici de sahte gateway, ntfy, npm ve GitHub sunucularına karşı **54 senaryoda** sınandı (gateway kapanması, bağlantı kopması, yanlış ağ, model listesi dalgalanması, araya okuma hatası giren değişiklik, ilk başta okunamayan model listesi, eski durum dosyasından geçiş, ntfy konusunun hiçbir dosyaya yazılmaması). Testler Linux/macOS/WSL'de çalışır ve GitHub Actions her yüklemede yeniden çalıştırır:

```bash
npm ci
npm test
```

## Teşekkür

Betikler Claude (Anthropic) ile yazıldı. claim.mjs ChatGPT'ye bağımsız olarak denetletildi; 5 turda bulunan 9 hata düzeltildi. İzleyici v5 bir tur daha denetlendi; bulunan 2 bildirim hatası düzeltildi. İkisi de hiçbir anahtar, kelime ya da parola görmedi. Resmî tarif: [flop.network/llms.txt](https://flop.network/llms.txt) ("Get Testnet FLOP").

Lisans: [MIT](LICENSE)
