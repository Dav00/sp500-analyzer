// Descarga el dominio web de cada empresa del S&P 500 para los logos
import fs from "fs";
import { getFundamentals } from "./data.js";
import { TICKERS } from "./universe.js";

const out = {};
let idx = 0, ok = 0;
const CONC = 8;
async function worker() {
  while (idx < TICKERS.length) {
    const t = TICKERS[idx++];
    try {
      const f = await getFundamentals(t);
      if (f?.domain) { out[t] = f.domain; ok++; }
    } catch { }
  }
}
await Promise.all(Array.from({ length: CONC }, worker));
const js = `// Dominios de las empresas del S&P 500 (para logos via favicon de Google)\nexport const DOMAINS = ${JSON.stringify(out, null, 0)};\n`;
fs.writeFileSync("lib/domains.js", js);
console.error(`dominios obtenidos: ${ok}/${TICKERS.length}`);
