import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { extractPriceList, isPdf, isSpreadsheet, type PriceListExtraction } from "@/lib/price-list-ai";

// Prueba el lector de listas con IA sobre una carpeta de documentos, sin tocar la base:
//   npx tsx scripts/test-price-list-ai.ts <carpeta> [carpeta-resultados]
// Deja un JSON por documento y un resumen con lo que encontró y lo que costó.
// Como Next: .env.local manda sobre .env (loadEnvFile no pisa lo ya cargado).
for (const file of [".env.local", ".env"]) {
  try {
    process.loadEnvFile(file);
  } catch {}
}

const [folder, outArg] = process.argv.slice(2);
if (!folder) {
  console.error("Uso: npx tsx scripts/test-price-list-ai.ts <carpeta> [carpeta-resultados]");
  process.exit(1);
}
const out = outArg ?? path.join(folder, "_resultados");
mkdirSync(out, { recursive: true });

const files = readdirSync(folder).filter((name) => isPdf(name) || isSpreadsheet(name)).sort();
const CONCURRENCY = 4;
// Opus 5.5: USD 4 por millón de tokens de entrada y 20 por millón de salida.
const cost = (usage: PriceListExtraction["usage"]) => (usage.inputTokens * 4 + usage.outputTokens * 20) / 1_000_000;

type Line = { file: string; seconds: number; result?: PriceListExtraction; error?: string };
const lines: Line[] = [];

async function run(file: string) {
  const started = Date.now();
  try {
    const result = await extractPriceList(file, new Uint8Array(readFileSync(path.join(folder, file))));
    writeFileSync(path.join(out, `${file}.json`), JSON.stringify(result, null, 2));
    lines.push({ file, seconds: (Date.now() - started) / 1000, result });
  } catch (error) {
    lines.push({ file, seconds: (Date.now() - started) / 1000, error: error instanceof Error ? error.message : String(error) });
  }
  const last = lines[lines.length - 1];
  console.log(`${last.error ? "ERROR" : "ok   "} ${file} (${last.seconds.toFixed(0)} s)${last.error ? ` ${last.error}` : ""}`);
}

async function main() {
  const queue = [...files];
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    for (let file = queue.shift(); file; file = queue.shift()) await run(file);
  }));
  lines.sort((a, b) => a.file.localeCompare(b.file));
  const summary = lines.map((line) => {
    if (!line.result) return { archivo: line.file, error: line.error };
    const { result } = line;
    return {
      archivo: line.file,
      tipo: result.kind,
      proveedor: result.supplier,
      periodo: result.period ? `${result.period.month}/${result.period.year}` : "",
      moneda: result.currency,
      productos: result.rows.length,
      conCosto: result.rows.filter((row) => row.costNoVat !== null).length,
      conPvp: result.rows.filter((row) => row.publicPrice !== null).length,
      sinCodigo: result.rows.filter((row) => !row.code).length,
      avisos: result.warnings,
      notas: result.notes,
      segundos: Math.round(line.seconds),
      usd: Number(cost(result.usage).toFixed(3)),
    };
  });
  writeFileSync(path.join(out, "_resumen.json"), JSON.stringify(summary, null, 2));
  const total = lines.reduce((sum, line) => sum + (line.result ? cost(line.result.usage) : 0), 0);
  console.log(`\n${files.length} documentos, costo aproximado USD ${total.toFixed(2)}. Resultados en ${out}`);
}

void main();
