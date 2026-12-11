// Parsea el dump de Wikipedia y genera la lista de tickers del S&P 500
import fs from "fs";

const raw = fs.readFileSync(process.argv[2], "utf8");
const lines = raw.split(/\r?\n/);

const isTicker = l => /^[A-Z][A-Z0-9.]{0,5}$/.test(l.trim()) && /[A-Z]/.test(l.trim());
const rows = [];
for (let i = 0; i < lines.length; i++) {
  const t = lines[i].trim();
  if (!isTicker(t)) continue;
  const name = lines[i + 1]?.trim();
  const sector = lines[i + 2]?.trim();
  // validacion: la linea siguiente debe ser nombre (empieza por mayuscula, no es sector puro repetido de patron numerico)
  if (!name || name.length < 3 || /^[0-9]/.test(name)) continue;
  if (!sector || sector.length < 5) continue;
  rows.push([t, name, sector]);
}

// normalizar tickers para Yahoo Finance
const yahooFix = { "BRK.B": "BRK-B", "BF.B": "BF-B" };
// quitar duplicados (mismas empresas con dos clases se mantienen: GOOGL y GOOG son distintos valores)
const seen = new Set();
const out = [];
for (const [t, n, s] of rows) {
  const y = yahooFix[t] || t;
  if (seen.has(y)) continue;
  seen.add(y);
  const shortName = n.replace(/ \(The\)/, "").replace(/ Inc\.?$/, "").replace(/ Corp\.?$/, "").replace(/ Company$/, "").replace(/ plc$/, "").replace(/ Limited$/, "");
  out.push([y, shortName, s]);
}
console.error(`parseados: ${out.length}`);
const js = `// Universo S&P 500 completo (Wikipedia, ${out.length} valores) + sector GICS
export const UNIVERSE = [
${out.map(([t, n, s]) => `  ["${t}","${n.replace(/"/g, "")}","${s}"],`).join("\n")}
];

export const TICKERS = UNIVERSE.map(r => r[0]);
export const NAMES = Object.fromEntries(UNIVERSE.map(r => [r[0], r[1]]));
export const SECTORS = Object.fromEntries(UNIVERSE.map(r => [r[0], r[2]]));

export const BENCHMARK = { ticker: "SPY", name: "SPDR S&P 500 ETF" };
`;
fs.writeFileSync("src-universe.js", js);
console.error("escrito src-universe.js");
