import * as XLSX from "xlsx";

// Formato de la lista de cada proveedor: en qué columnas vienen los datos que se cargan en Precios.
// Los títulos se comparan sin acentos, espacios ni signos. Para sumar un proveedor, agregar su entrada.
export type SupplierPriceFormat = {
  code: string[];
  description: string[];
  costDg: string[];
  vatRate: string[];
  publicPrice: string[];
  // Markup fijo del proveedor en % (65 = 1,65). Sin esto, se calcula con los precios.
  markup?: number;
  // Listas sin columna de IVA: la alícuota sale de dividir el costo con IVA por el costo sin IVA.
  vatFrom?: { net: string[]; gross: string[] };
};

const FORMATS: Record<string, SupplierPriceFormat> = {
  RAYOVAC: {
    code: ["Código SAP"],
    description: ["Descripción"],
    costDg: ["Precio Factura Sin IVA"],
    vatRate: ["IVA"],
    publicPrice: ["Precio Público"],
    markup: 65,
  },
  // Planilla de Google que BIDCOM mantiene actualizada (se baja sola, ver lib/supplier-sheets.ts). El costo DG es el
  // contado sin IVA, como se cargó siempre; las columnas a plazo traen el IVA incluido.
  BIDCOM: {
    code: ["Codigo"],
    description: ["Titulo"],
    costDg: ["Costo Sin IVA"],
    vatRate: ["IVA"],
    publicPrice: ["PVP"],
  },
  // Nota de pedido de GA.MA (hoja HOGAR). El costo DG es el "costo sin IVA x prod", que ya tiene el descuento base y
  // el bono de cada producto; el PP es el PVP de lista (no el mínimo de publicación). No trae IVA: sale de los costos.
  ARIMEX: {
    code: ["Código Corto"],
    description: ["Descripción"],
    costDg: ["Costo sin IVA x Prod"],
    vatRate: [],
    publicPrice: ["PVP Lista"],
    vatFrom: { net: ["Costo sin IVA"], gross: ["Costo con IVA"] },
  },
};

export function supplierPriceFormat(supplier: string): SupplierPriceFormat | null {
  return FORMATS[supplier.trim().toUpperCase()] ?? null;
}

export type SupplierListRow = {
  sourceCode: string;
  description: string;
  costDg: number;
  vatRate: number;
  publicPrice: number;
  // Producto que propuso Claude por descripción cuando el código no cruza: queda para confirmar.
  proposedCode?: string;
  // La lista no dice el IVA de esta fila: se tomó 21%.
  vatAssumed?: boolean;
  // El mismo producto aparece más de una vez con otro precio: quedó el primero.
  repeatedPrice?: boolean;
};

export type SupplierList = {
  rows: SupplierListRow[];
  // Mes que dice el título de la lista, si lo dice.
  period: { month: number; year: number; label: string } | null;
  sheets: string[];
  warnings: string[];
  // Cómo se leyó la lista (columnas, condiciones): informativo, no hay que revisarlo.
  notes?: string[];
};

const plain = (value: unknown) =>
  String(value ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
const compact = (value: unknown) => plain(value).replace(/[^a-z0-9]/g, "");
const clean = (value: unknown) => String(value ?? "").replace(/\s+/g, " ").trim();
const round = (value: number, decimals: number) => Math.round((value + Number.EPSILON) * 10 ** decimals) / 10 ** decimals;

// Importe de una celda: número, o texto con formato argentino ("$ 21.718,91").
function amount(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const raw = clean(value).replace(/[$\s]/g, "");
  if (!/^-?[\d.,]+%?$/.test(raw)) return null;
  const digits = raw.replace("%", "");
  const normalized = digits.includes(",")
    ? digits.replace(/\./g, "").replace(",", ".")
    : /^-?\d{1,3}(\.\d{3})+$/.test(digits) ? digits.replace(/\./g, "") : digits;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

const KNOWN_VAT_RATES = [2.5, 5, 10.5, 21, 27];

// 0,105 y 10,5 son la misma alícuota. También entiende texto como "IVA 10.5%" o "10,5 %".
function vat(value: unknown): number | null {
  let parsed = amount(value);
  if (parsed === null && typeof value === "string") {
    const found = value.match(/\d+(?:[.,]\d+)?/);
    const rate = found ? Number(found[0].replace(",", ".")) : NaN;
    if (KNOWN_VAT_RATES.includes(rate)) parsed = rate;
  }
  if (parsed === null || parsed <= 0) return null;
  return round(parsed <= 1 ? parsed * 100 : parsed, 3);
}

// Alícuota conocida más cercana a costo con IVA / costo sin IVA (139.549 / 115.330 = 21%).
function vatFromCosts(net: unknown, gross: unknown): number | null {
  const without = amount(net);
  const withVat = amount(gross);
  if (!without || !withVat || without <= 0 || withVat < without) return null;
  const ratio = (withVat / without - 1) * 100;
  const closest = KNOWN_VAT_RATES.reduce((best, rate) => (Math.abs(rate - ratio) < Math.abs(best - ratio) ? rate : best));
  return Math.abs(closest - ratio) <= 0.5 ? closest : null;
}

// Para leer otras listas (las que lee Claude) con el mismo criterio.
export const parseAmount = amount;
export const parseVatRate = vat;

const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const PERIOD = new RegExp(`\\b(${MONTHS.join("|")}|setiembre)\\b\\D{0,6}(20\\d{2})\\b`);

function periodIn(matrix: unknown[][]): SupplierList["period"] {
  for (const row of matrix) {
    for (const cell of row) {
      const match = plain(cell).match(PERIOD);
      if (!match) continue;
      const name = match[1] === "setiembre" ? "septiembre" : match[1];
      return { month: MONTHS.indexOf(name) + 1, year: Number(match[2]), label: `${name} ${match[2]}` };
    }
  }
  return null;
}

export function readSupplierPriceList(buffer: Buffer, format: SupplierPriceFormat): SupplierList {
  const workbook = XLSX.read(buffer, { type: "buffer", cellDates: false });
  const aliases = {
    code: format.code.map(compact),
    description: format.description.map(compact),
    costDg: format.costDg.map(compact),
    vatRate: format.vatRate.map(compact),
    publicPrice: format.publicPrice.map(compact),
    vatNet: (format.vatFrom?.net ?? []).map(compact),
    vatGross: (format.vatFrom?.gross ?? []).map(compact),
  };
  const vatFields = format.vatFrom ? (["vatNet", "vatGross"] as const) : (["vatRate"] as const);
  const result: SupplierList = { rows: [], period: null, sheets: [], warnings: [] };
  const incomplete: string[] = [];
  const repeated = new Set<string>();
  const seen = new Map<string, SupplierListRow>();

  workbook.SheetNames.forEach((sheetName, sheetIndex) => {
    // Las hojas ocultas son listas viejas que el proveedor deja en el archivo.
    if (workbook.Workbook?.Sheets?.[sheetIndex]?.Hidden) return;
    const matrix = XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[sheetName], { header: 1, defval: "", raw: true });
    const headerIndex = matrix.findIndex((row) => {
      const headers = row.map(compact);
      return (["code", "costDg", "publicPrice", ...vatFields] as const).every((field) => aliases[field].some((name) => headers.includes(name)));
    });
    if (headerIndex === -1) return;
    const headers = matrix[headerIndex].map(compact);
    const column = (field: keyof typeof aliases) => headers.findIndex((header) => aliases[field].includes(header));
    const at = { code: column("code"), description: column("description"), costDg: column("costDg"), vatRate: column("vatRate"), publicPrice: column("publicPrice"), vatNet: column("vatNet"), vatGross: column("vatGross") };
    result.sheets.push(sheetName);
    result.period ??= periodIn(matrix.slice(0, headerIndex + 1));

    for (const row of matrix.slice(headerIndex + 1)) {
      const sourceCode = clean(row[at.code]);
      if (!sourceCode) continue;
      const costDg = amount(row[at.costDg]);
      const publicPrice = amount(row[at.publicPrice]);
      const vatRate = format.vatFrom ? vatFromCosts(row[at.vatNet], row[at.vatGross]) : vat(row[at.vatRate]);
      // Títulos de sección y pie de página: no traen ningún valor.
      if (costDg === null && publicPrice === null && vatRate === null) continue;
      if (costDg === null || costDg <= 0 || publicPrice === null || publicPrice <= 0 || vatRate === null) {
        incomplete.push(sourceCode);
        continue;
      }
      // La descripción suele ocupar dos columnas (nombre y detalle) bajo el mismo título.
      const description = at.description < 0
        ? ""
        : [row[at.description], headers[at.description + 1] ? "" : row[at.description + 1]].map(clean).filter(Boolean).join(" · ");
      const item = { sourceCode, description, costDg: round(costDg, 2), vatRate, publicPrice: round(publicPrice, 2) };
      const previous = seen.get(compact(sourceCode));
      if (previous) {
        if (previous.costDg !== item.costDg || previous.publicPrice !== item.publicPrice || previous.vatRate !== item.vatRate) repeated.add(sourceCode);
        continue;
      }
      seen.set(compact(sourceCode), item);
      result.rows.push(item);
    }
  });

  if (incomplete.length) result.warnings.push(`Sin costo, IVA o precio público en el archivo (no se cargan): ${incomplete.join(", ")}.`);
  if (repeated.size) result.warnings.push(`Repetidos en el archivo con otro precio (se toma el primero): ${[...repeated].join(", ")}.`);
  return result;
}

// Modelo sin las terminaciones de voltaje que cada lista escribe distinto: "MB20A (BV) A" y "mb20a(bv" son "mb20a".
function model(code: string) {
  return compact(code).replace(/(220a?|bva?)$/, "");
}

type Matchable = { code: string; supplierCode: string };

// Cruza un código de la lista con los productos: primero el mismo código (sin importar espacios ni signos) y,
// si no hay, un único producto del mismo modelo, que queda para confirmar a mano.
export function matchSupplierCode<T extends Matchable>(sourceCode: string, products: T[]): { product: T; exact: boolean } | null {
  const key = compact(sourceCode);
  if (!key) return null;
  const exact = products.find((product) => compact(product.code) === key) ?? products.find((product) => compact(product.supplierCode) === key);
  if (exact) return { product: exact, exact: true };
  const sameModel = products.filter((product) => model(product.code) === model(sourceCode));
  return sameModel.length === 1 ? { product: sameModel[0], exact: false } : null;
}
