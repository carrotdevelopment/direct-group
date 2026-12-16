// Importar a Cotizar una planilla de cotización en Excel (el formato de la de Banco de la Pampa): una fila de
// títulos con "Codigo Unico", "CÓDIGO" (código cliente), "PRODUCTO", "PROVEEDOR", "CATEGORÍA", "IVA",
// "Precio Público", "Costo DG sin iva" y "FLETE DG". Las columnas se buscan por el título, no por la letra.
// Un código cliente "NUEVO" es un producto que no está en la plataforma: entra como producto fuera de la base,
// solo para la cotización. Lo mismo pasa con un código único que no está en Productos.
import { newCustomQuoteItem, newQuoteItem, type QuoteCatalogProduct, type QuoteItem } from "@/lib/quote";

export type QuoteImportRow = {
  row: number;
  uniqueCode: string;
  clientCode: string;
  product: string;
  supplier: string;
  category: string;
  costDg: number | null;
  freightNoVat: number | null;
  vatRate: number | null;
  publicPrice: number | null;
};

const plain = (value: unknown) =>
  String(value ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim().toLowerCase();

const COLUMNS: Record<keyof Omit<QuoteImportRow, "row">, (title: string) => boolean> = {
  uniqueCode: (title) => title === "codigo unico",
  clientCode: (title) => title === "codigo" || title === "codigo cliente",
  product: (title) => title === "producto",
  supplier: (title) => title === "proveedor",
  category: (title) => title === "categoria",
  costDg: (title) => title.startsWith("costo dg"),
  freightNoVat: (title) => title.startsWith("flete"),
  vatRate: (title) => title === "iva",
  publicPrice: (title) => title === "precio publico",
};

function number(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const text = String(value ?? "").trim().replace(/\$/g, "").replace(/\s/g, "");
  if (!text) return null;
  const parsed = Number(text.includes(",") ? text.replace(/\./g, "").replace(",", ".") : text);
  return Number.isFinite(parsed) ? parsed : null;
}

// La planilla trae el IVA como factor (1,21) y a veces como porcentaje (21 o 0,21).
function vatPct(value: unknown): number | null {
  const parsed = number(value);
  if (parsed === null || parsed <= 0) return null;
  const pct = parsed >= 1 && parsed < 2 ? (parsed - 1) * 100 : parsed < 1 ? parsed * 100 : parsed;
  return Math.round(pct * 100) / 100;
}

const text = (value: unknown) => String(value ?? "").replace(/\s+/g, " ").trim();

// Lee la primera hoja que tenga la fila de títulos. Devuelve null si ninguna la tiene.
export function parseQuoteSheet(matrix: unknown[][]): QuoteImportRow[] | null {
  const headerIndex = matrix.slice(0, 30).findIndex((cells) => {
    const titles = (cells ?? []).map(plain);
    return titles.includes("producto") && titles.some((title) => COLUMNS.uniqueCode(title) || COLUMNS.clientCode(title));
  });
  if (headerIndex < 0) return null;
  const titles = matrix[headerIndex].map(plain);
  const column = Object.fromEntries(
    Object.entries(COLUMNS).map(([key, matches]) => [key, titles.findIndex(matches)]),
  ) as Record<keyof typeof COLUMNS, number>;
  const cell = (cells: unknown[], key: keyof typeof COLUMNS) => (column[key] >= 0 ? cells[column[key]] : "");

  const rows: QuoteImportRow[] = [];
  matrix.slice(headerIndex + 1).forEach((cells, offset) => {
    if (!cells) return;
    const row: QuoteImportRow = {
      row: headerIndex + offset + 2,
      uniqueCode: text(cell(cells, "uniqueCode")),
      clientCode: text(cell(cells, "clientCode")),
      product: text(cell(cells, "product")),
      supplier: text(cell(cells, "supplier")),
      category: text(cell(cells, "category")),
      costDg: number(cell(cells, "costDg")),
      freightNoVat: number(cell(cells, "freightNoVat")),
      vatRate: vatPct(cell(cells, "vatRate")),
      publicPrice: number(cell(cells, "publicPrice")),
    };
    if (row.uniqueCode || row.product) rows.push(row);
  });
  return rows;
}

export type QuoteImportResult = {
  items: QuoteItem[];
  fromCatalog: number;
  newProducts: number;
  // Códigos únicos que no están en Productos (y no venían como NUEVO): entran como fuera de la base.
  notFound: string[];
  // Ya estaban en la cotización o repetidos en el archivo.
  skipped: number;
};

const positive = (value: number | null) => (value !== null && value > 0 ? value : null);

// Arma los renglones de la cotización. El costo, el flete y el precio público de la planilla, si vienen, mandan
// sobre los de Precios.
export function quoteItemsFromImport(
  rows: QuoteImportRow[],
  catalog: QuoteCatalogProduct[],
  marginPct: number,
  alreadyInQuote: Set<string> = new Set(),
  adjustmentPct = 0,
): QuoteImportResult {
  const byCode = new Map(catalog.map((product) => [plain(product.code), product]));
  const seen = new Set([...alreadyInQuote].map(plain));
  const result: QuoteImportResult = { items: [], fromCatalog: 0, newProducts: 0, notFound: [], skipped: 0 };
  for (const row of rows) {
    const key = plain(row.uniqueCode);
    if (key) {
      if (seen.has(key)) { result.skipped += 1; continue; }
      seen.add(key);
    }
    const isNew = plain(row.clientCode) === "nuevo";
    // Un NUEVO (sin código cliente) que igual está en Productos se toma de Productos: trae costo y foto.
    const product = key ? byCode.get(key) : undefined;
    if (product) {
      const item = newQuoteItem(product, marginPct, adjustmentPct);
      result.items.push({
        ...item,
        costDg: positive(row.costDg) ?? item.costDg,
        freightNoVat: positive(row.freightNoVat) ?? item.freightNoVat,
        vatRate: row.vatRate ?? item.vatRate,
        publicPrice: positive(row.publicPrice) ?? item.publicPrice,
      });
      result.fromCatalog += 1;
      continue;
    }
    if (!isNew && key) result.notFound.push(row.uniqueCode);
    result.items.push({
      ...newCustomQuoteItem(marginPct, adjustmentPct),
      uniqueCode: row.uniqueCode,
      product: row.product || row.uniqueCode,
      supplier: row.supplier,
      category: row.category,
      costDg: positive(row.costDg) ?? 0,
      freightNoVat: positive(row.freightNoVat) ?? 0,
      vatRate: row.vatRate ?? 21,
      publicPrice: positive(row.publicPrice) ?? 0,
    });
    result.newProducts += 1;
  }
  return result;
}
