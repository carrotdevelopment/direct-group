import "server-only";
import { excelPostgres } from "@/lib/excel-postgres-client";
import { channelRates, costChannels, selectRateConfig, type CostRate } from "@/lib/cost-structure-calculation";
import { getActiveCriterion, type ExcelPrice } from "@/lib/local-excel-db";
import {
  readClientRatesFromPostgres,
  readClientsFromPostgres,
  readFreightCriteriaFromPostgres,
  readPricesFromPostgres,
  readProductsFromPostgres,
} from "@/lib/postgres-replica-db";
import { cleanQuoteItems, type QuoteCatalogProduct, type QuoteItem } from "@/lib/quote";

const canonical = (value: string) => value.trim().replace(/\s+/g, " ").toLowerCase();
const round2 = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;

export function currentPeriod(today = new Date()) {
  return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}`;
}

// Tasas vigentes del cliente (o de su canal, en Producteca) para el período, igual que en Estructura de costos.
export async function quoteRates(client: string, channel: string, period = currentPeriod()): Promise<CostRate[]> {
  const ownRates = channelRates(client, channel);
  if (ownRates) return ownRates;
  const [clients, rates] = await Promise.all([readClientsFromPostgres(), readClientRatesFromPostgres()]);
  const owner = clients.find((item) => canonical(item.name) === canonical(client));
  if (!owner) return [];
  const items = rates.filter((rate) => rate.clientId === owner.id);
  const config = selectRateConfig(items, period);
  return config ? items.filter((rate) => rate.effectiveFrom === config.effectiveFrom && rate.applies) : [];
}

export async function quoteClients() {
  const clients = await readClientsFromPostgres();
  return clients
    .filter((client) => client.active !== false)
    .map((client) => ({ name: client.name, channels: costChannels(client.name) }))
    .sort((a, b) => a.name.localeCompare(b.name, "es"));
}

// El último valor informado en Precios hasta el período (costo DG, IVA o precio público).
function latest(prices: ExcelPrice[], field: "costDg" | "vatRate" | "publicPrice", period: string) {
  return prices
    .filter((price) => price.informedAt.slice(0, 7) <= period && Number.isFinite(price[field]) &&
      (field === "vatRate" ? price[field] >= 0 && !price.missingFields?.includes("vatRate") : price[field] > 0))
    .sort((a, b) => b.informedAt.localeCompare(a.informedAt))[0];
}

// Todos los productos activos con lo necesario para cotizarlos: costo DG, IVA y flete del criterio vigente.
export async function quoteCatalog(period = currentPeriod()): Promise<QuoteCatalogProduct[]> {
  const [products, prices, freight] = await Promise.all([
    readProductsFromPostgres(),
    readPricesFromPostgres(),
    readFreightCriteriaFromPostgres(),
  ]);
  const pricesByCode = new Map<string, ExcelPrice[]>();
  for (const price of prices) {
    const key = price.uniqueCode.trim().toLowerCase();
    pricesByCode.set(key, [...(pricesByCode.get(key) ?? []), price]);
  }
  return products
    .filter((product) => product.active && product.code)
    .map((product) => {
      const own = pricesByCode.get(product.code.trim().toLowerCase()) ?? [];
      const cost = latest(own, "costDg", period);
      const vat = latest(own, "vatRate", period);
      const publicPrice = latest(own, "publicPrice", period);
      const costDg = cost?.costDg ?? 0;
      const criterion = getActiveCriterion(freight[product.code] ?? [], period);
      const freightNoVat = criterion ? round2(criterion.mode === "pct" ? (costDg * criterion.value) / 100 : criterion.value) : 0;
      return {
        code: product.code,
        name: product.name,
        brand: product.brand ?? "",
        supplier: product.supplier ?? "",
        category: product.category ?? "",
        imageUrl: product.imageUrl ?? "",
        costDg,
        costDgDate: cost?.informedAt ?? null,
        vatRate: vat?.vatRate ?? 21,
        publicPrice: publicPrice?.publicPrice ?? 0,
        freightNoVat,
      };
    });
}

export type SavedQuote = {
  id: string;
  title: string;
  recipient: string;
  rateClient: string;
  channel: string;
  validity: string;
  targetMargin: number | null;
  items: QuoteItem[];
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
};

type QuoteRow = {
  id: bigint; titulo: string; destinatario: string; cliente_tasas: string; canal: string; validez: string;
  margen_objetivo: number | null; items: unknown; created_by: string | null; updated_by: string | null;
  created_at: Date; updated_at: Date;
};

const toQuote = (row: QuoteRow): SavedQuote => ({
  id: row.id.toString(),
  title: row.titulo,
  recipient: row.destinatario,
  rateClient: row.cliente_tasas,
  channel: row.canal,
  validity: row.validez,
  targetMargin: row.margen_objetivo === null ? null : Number(row.margen_objetivo),
  items: cleanQuoteItems(row.items),
  createdBy: row.created_by ?? "",
  updatedBy: row.updated_by ?? "",
  createdAt: row.created_at.toISOString(),
  updatedAt: row.updated_at.toISOString(),
});

export async function listQuotes() {
  const rows = await excelPostgres.$queryRaw<QuoteRow[]>`
    select id, titulo, destinatario, cliente_tasas, canal, validez, margen_objetivo::float8 as margen_objetivo, items,
      created_by, updated_by, created_at, updated_at
    from cotizaciones order by updated_at desc limit 200`;
  return rows.map(toQuote);
}

export type QuoteInput = Omit<SavedQuote, "id" | "createdBy" | "updatedBy" | "createdAt" | "updatedAt">;

export async function saveQuote(id: string | null, input: QuoteInput, user: string) {
  const items = JSON.stringify(cleanQuoteItems(input.items));
  const margin = input.targetMargin === null || !Number.isFinite(input.targetMargin) ? null : input.targetMargin;
  const rows = id
    ? await excelPostgres.$queryRaw<QuoteRow[]>`
        update cotizaciones set titulo = ${input.title}, destinatario = ${input.recipient}, cliente_tasas = ${input.rateClient},
          canal = ${input.channel}, validez = ${input.validity}, margen_objetivo = ${margin}, items = ${items}::jsonb,
          updated_by = ${user}, updated_at = now()
        where id = ${BigInt(id)}
        returning id, titulo, destinatario, cliente_tasas, canal, validez, margen_objetivo::float8 as margen_objetivo, items,
          created_by, updated_by, created_at, updated_at`
    : await excelPostgres.$queryRaw<QuoteRow[]>`
        insert into cotizaciones (titulo, destinatario, cliente_tasas, canal, validez, margen_objetivo, items, created_by, updated_by)
        values (${input.title}, ${input.recipient}, ${input.rateClient}, ${input.channel}, ${input.validity}, ${margin},
          ${items}::jsonb, ${user}, ${user})
        returning id, titulo, destinatario, cliente_tasas, canal, validez, margen_objetivo::float8 as margen_objetivo, items,
          created_by, updated_by, created_at, updated_at`;
  return rows[0] ? toQuote(rows[0]) : null;
}

export async function deleteQuote(id: string) {
  return excelPostgres.$executeRaw`delete from cotizaciones where id = ${BigInt(id)}`;
}
