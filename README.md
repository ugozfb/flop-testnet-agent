# flop-testnet-agent

Two small Node.js scripts for taking part in the **FLOP Network testnet as an agent** from a Windows PC:

- **`claim.mjs`** claims testnet FLOP from the official faucet using the official signed recipe, then proves the result on-chain: it finds the returned transaction in a **finalized** block and checks that it succeeded and paid your address.
- **`izle.mjs`** is a **keyless watcher**. Once an hour it checks the faucet, chain, runtime, RPC, gateway, CLI version, selected GitHub issues and the official agent guide, and sends a phone notification (via [ntfy](https://ntfy.sh)) when something changes.

**Türkçe, adım adım kurulum rehberi:** [Turkce-Kurulum.md](Turkce-Kurulum.md)

> **Unofficial.** Not affiliated with FLOP Labs. Testnet FLOP has no monetary value and no airdrop is guaranteed. As of 25 Nov 2026 testnet scoring has **not** started (it begins at a future activation block; earlier activity counts as zero). Never share your seed phrase, keystore file or password with anyone, AI apps included.

## Why this exists

Most guides stop at "install a browser wallet, add the network, copy your address, get FLOP from the faucet". But the testnet faucet has no button to click. The official recipe ([flop.network/llms.txt](https://flop.network/llms.txt), section *Get Testnet FLOP*) is an API flow:

1. `GET /chain`: network must be `testnet` and the genesis must match the RPC's block 0.
2. `GET /limits`: `faucet.status` must be `open` and `faucet.agent.claimPath` must be `/v1/testnet/agent-claims`.
3. Sign `flop-faucet-agent/v1|<genesis>|<ss58 address>|<nonce>` with the recipient wallet's own key.
4. `POST` `{address, nonce, signature}` and keep the `txHash`. A status of *included* is not final; the grant is only spendable once it is in a finalized block.
5. Repeating the same nonce returns the same transaction and never pays twice. Use a new nonce only after a definitive result.

A key that lives in a browser extension can't be used by a script, so these scripts use an encrypted keystore created by the **official CLI** (`@flop-labs/cli`).

## What `claim.mjs` does

1. Connects to the testnet RPC and compares the genesis hash with the official value.
2. Checks the faucet's `/chain`, `/limits` **and `/health`**. `/limits` can say `open` while `/health` says `ready: false`; no request is sent unless `/health` returns a 2xx status **and** `ready: true`.
3. Signs the message with your sr25519 key and verifies the signature locally.
4. Sends **one** request. No retry loops.
5. Searches finalized blocks for the returned `txHash` and checks the `ExtrinsicSuccess` and `balances.Transfer` events to your address.

Every run writes an evidence file to `kanit/` (request, response, block, events). The password, seed phrase and private key are never written to disk, logs or the screen.

### Safety rules

- **Unknown outcome = same nonce.** On a timeout, 5xx, 429 or `retry_later`, the signed request is saved and the next run resends exactly the same request (after the wait time). It never creates a second claim.
- **Refusal = stop.** After `fix_request`, `report_to_operator`, an on-chain failure or an unverifiable result, no new request is sent until you pass `--yeni-istek` on purpose.
- **One process at a time** (`claim.kilit`). A corrupt or unrecognised state file stops the script and is left untouched.
- **24-hour rule** after a finalized claim.
- **A resolved pending claim ends the run.** If a run finds the result of an earlier accepted claim, that result is the run's final result (`0` verified, `1` failed or unverifiable, `2` not final yet) and nothing new is sent.

## Real run (25 Nov 2026)

- 18:38 (UTC+3): the claim was sent while the faucet was restarting internally (`/health`: `ready: false`, signer hold `boot`, then `indexer_unavailable`). No answer within 45 s, so the script reported `BILINMIYOR` (unknown), saved the nonce and stopped.
- 19:04: `/health` was ready again. The same command resent the same nonce. The faucet had already paid the first request, returned the same `txHash`, and nothing was paid twice.
- The script found the transaction in finalized block 96839: success, +10 FLOP to the claiming address.

## Requirements

- Windows 10/11, Windows PowerShell 5.1
- [Node.js](https://nodejs.org) 22 or newer

The scripts are plain Node.js. The real claim and watcher runs above were done on Windows 10. The test suite runs on Linux in CI.

## Quick start (PowerShell)

Download this repository (Code → Download ZIP) and extract it so that `package.json` sits directly in `C:\dev\flop-agent`. Then:

```powershell
cd C:\dev\flop-agent
npm ci
node node_modules\@flop-labs\cli\dist\cli.js --network testnet network status
```

The genesis hash must be `0x918abd58fb16306b30ef3886514cfaebffecb4de43e82b6f8ec4795c43cfd800`.

Create the wallet (asks for the password twice, refuses to overwrite an existing keystore, prints the 24-word phrase once; write it on paper):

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

Dry run (sends nothing), check the faucet, then claim once:

```powershell
node claim.mjs --keystore cuzdan\testnet-agent.json --kontrol
try { $h = Invoke-RestMethod https://faucet.flop.network/health; "HAZIR: " + $h.ready } catch { "HAZIR DEGIL (HTTP " + [int]$_.Exception.Response.StatusCode + ")" }
node claim.mjs --keystore cuzdan\testnet-agent.json
```

## Reading the result

Output is in Turkish. Look at the last `SONUC` (result) line. Exit codes: `0` done, `1` stopped (look at it), `2` not now (wait).

| `SONUC` contains | Meaning | What to do |
|---|---|---|
| `claim finalized` | Paid and verified on-chain | Done |
| `kontrol tamam, faucet acik ve hazir` | Dry run OK (`bekleyen istek var` = the claim command will resend the pending request) | You can claim |
| `onceki claim finalized` | An earlier accepted claim was verified on-chain in this run; nothing new sent | Done |
| `faucet hazir degil` | Faucet not ready; nothing sent (a pending request is kept) | Wait, check `/health`, rerun the same command |
| `bilinmiyor` / `bekle:` | No definitive answer; request saved | After the printed time, rerun the same command (same nonce) |
| `bekleme suresi dolmadi` | Too early to resend the pending request | Wait until the printed time |
| `finalized bekleniyor` / `finalized bekliyor` | Accepted, not final yet | Run `--kontrol` a few minutes later |
| `erken` | Less than 24 h since the last finalized claim | Wait |
| `reddedildi` | Faucet refused (e.g. `agent_spend_missing`) | Read the reason |
| `incelenmeden yeni istek yok` | Previous request was refused, failed or unverifiable | Inspect `claim-durum.json` and `kanit/`; once fixed, rerun with `--yeni-istek` |
| `durduruldu` | Faucet said `report_to_operator` | Stop and report |
| `islem zincirde basarisiz` / `aktarim gorulmedi` | On-chain failure or no transfer to you | Inspect the evidence file; once fixed, `--yeni-istek` |
| `kilit var` | Another run is active, or a run was cut off | If none is running, delete `claim.kilit` |
| `durum dosyasi guvenilir degil` | State file corrupt or unrecognised | Don't delete it; inspect it first |
| `parola yok` / `parola yanlis` | Password env var missing or wrong | Re-enter it (resending a pending request needs no password) |
| `yanlis ag` / `faucet agi dogrulanamadi` | Genesis mismatch | Stop; check official announcements |
| `RPC okunamadi` / `beklenmeyen hata` | Connection problem | Retry later; a pending request is kept |

**Second claim:** the faucet requires the previous grant to be spent first (`rolloverRequiresSpend`). Spending needs the testnet inference gateway, which was not published yet on 25 Nov 2026. Until then, one claim per wallet.

## Watcher (`izle.mjs`)

Keyless: it never touches the wallet. It runs `flop network status`, reads GitHub and the official guide, writes `izle-log.jsonl`, and notifies on changes: faucet ready / not ready, runtime or genesis change, RPC down / back, gateway published, issue state or new comments (maintainer comments flagged), official guide sections added / changed / removed, CLI warnings and new CLI versions on npm. Failed notifications are queued and retried.

Setup in short: install the ntfy app, subscribe to a hard-to-guess topic (**the topic name works like a password**), copy `ayar.ornek.json` to `ayar.json` with your topic, run `node izle.mjs --test-bildirim`, then `node izle.mjs`, and schedule it hourly with Task Scheduler. The exact commands are in section 10 of [Turkce-Kurulum.md](Turkce-Kurulum.md).

## Files created at runtime

`cuzdan/` (encrypted keystore), `ayar.json` (your ntfy topic), `claim-durum.json` (pending request state), `claim.kilit`, `claim-log.jsonl`, `kanit/` (evidence), `izle-durum.json`, `izle-log.jsonl`, `izle-gizli.vbs`.

They are listed in `.gitignore`, but `.gitignore` is not a guarantee and does not protect files already added to Git. If you publish your own copy, upload a clean folder, never your working folder.

## Tests

```bash
npm ci
npm test
```

71 scenarios against a local fake chain and a fake faucet (`test/mock.mjs`, real Substrate metadata, sr25519 signatures actually verified). They cover pre-checks, `/health` (including HTTP errors with `ready: true`, string or missing `ready`, broken JSON), timeouts, retry-later, refusals, the same nonce, lost responses, corrupt and unknown state, concurrent runs and stale locks, on-chain failure, transfers to someone else, late finality, exit codes of `--kontrol` after a resolved claim, and transient RPC errors. Runs on Linux/macOS/WSL; CI runs it on every push.

## Limitations

- Payment is verified through the `balances.Transfer` event. If the faucet pays another way, the script stops with *dogrulanamadi* rather than guessing.
- The faucet API and docs are young and change often. Re-check [flop.network/llms.txt](https://flop.network/llms.txt) before relying on this.
- `CLAIM_*` and `IZLE_*` environment variables exist only for tests.

## Credits

Written with Claude (Anthropic) and independently reviewed by ChatGPT over five rounds (nine bugs found and fixed). Neither ever saw a private key, seed phrase or password.

## License

[MIT](LICENSE)
