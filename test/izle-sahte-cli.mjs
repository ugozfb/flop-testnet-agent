// izle.mjs testleri icin sahte CLI: `network status` ciktisi yerine IZLE_SAHTE_CLI_JSON dosyasini basar.
import { readFileSync } from 'node:fs';
process.stdout.write(readFileSync(process.env.IZLE_SAHTE_CLI_JSON, 'utf8').trim() + '\n');
