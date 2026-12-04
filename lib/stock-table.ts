// Columnas, orden, filtros y Excel de la pantalla de Stock, para que se exporte lo mismo que se ve.
import { CODE_TYPE_LABEL, type CodeType } from "@/lib/code-type";
import { PRODUCTECA_BANK_KEYS, usesBankColumns } from "@/lib/producteca-banks";

export type StockRow = {
  id: string;
  vigente: boolean;
  // Regular o especial (solo Credicoop; null = sin clasificar).
  type?: CodeType | null;
  clientCode: string;
  uniqueCode: string;
  product: string;
  supplier: string;
  category: string;
  totalOrder: number;
  physicalIncome: number;
  egress: number;
  theoreticalStock: number;
  realStock: number;
  pendingDeliveries: number;
  // Cant. Física según el último reporte de Urbano y su diferencia con el stock real
  // (null si no hay cargas de Urbano para el cliente).
  urbanoStock: number | null;
  urbanoDifference: number | null;
  // Producteca: canjes por banco (el resto de los clientes no los trae).
  canjesBna?: number;
  canjesProvincia?: number;
  canjesIcbc?: number;
  canjesCredicoop?: number;
  totalTransactions: number;
  firstIncomeDate: string;
  // Lo que se le informó a la web del cliente (null = sin informar) y quién lo cambió por última vez.
  reportedStock: number | null;
  reportedBy?: { fixed: boolean; user: string; at: string } | null;
  // Últimos cambios del informado, el más nuevo primero.
  reportedHistory?: { before: number | null; after: number | null; detail: string; user: string; at: string }[];
  validity: number;
  transactionsPerDay: number;
  stockDays: number;
  packageSize: number;
  costDgNoVat: number;
  totalCost: number;
  stockValue: number;
  unitProfit: number;
  salePrice: number;
  hasStockData: boolean;
  // Línea que junta varios códigos cliente del mismo producto (Agrupar por producto): sus códigos.
  mergedCodes?: string[];
};

export function packageRound(value: number, size: number) {
  if (!Number.isFinite(value) || value === 0) return 0;
  if (!size || size <= 1) return Math.ceil(value);
  const rounded = Math.ceil(Math.abs(value) / size) * size;
  return value < 0 ? -rounded : rounded;
}

export function stockCalc(row: StockRow, months: number) {
  const webAvailable = row.reportedStock === null ? null : row.reportedStock - row.totalTransactions;
  const adjustment = webAvailable === null ? null : row.realStock - webAvailable;
  const requiredStock = row.transactionsPerDay * months * 30;
  const surplusShortage = row.theoreticalStock - requiredStock;
  const surplusShortageByPackage = packageRound(surplusShortage, row.packageSize);
  const finalPurchase = surplusShortageByPackage < 0 ? Math.abs(surplusShortageByPackage) : 0;
  return { webAvailable, adjustment, requiredStock, surplusShortage, surplusShortageByPackage, finalPurchase };
}

export type StockLine = StockRow & ReturnType<typeof stockCalc>;

export const STOCK_COLUMNS = [
  { key: "clientCode", label: "Código" },
  { key: "uniqueCode", label: "Código único" },
  { key: "product", label: "Producto" },
  { key: "type", label: "Tipo" },
  { key: "supplier", label: "Proveedor" },
  { key: "category", label: "Categoría" },
  { key: "totalOrder", label: "Pedido tot." },
  { key: "physicalIncome", label: "Ing. físico" },
  { key: "egress", label: "Egreso" },
  { key: "theoreticalStock", label: "Stk. teórico" },
  { key: "realStock", label: "Stk. real" },
  { key: "pendingDeliveries", label: "Entg. pend." },
  { key: "urbanoStock", label: "Stk. Urbano" },
  { key: "urbanoDifference", label: "Dif. Urbano" },
  { key: "reportedStock", label: "Stk. inf." },
  { key: "webAvailable", label: "Disp. WEB" },
  { key: "adjustment", label: "Ajuste" },
  { key: "canjesBna", label: "BNA" },
  { key: "canjesProvincia", label: "Provincia" },
  { key: "canjesIcbc", label: "ICBC" },
  { key: "canjesCredicoop", label: "T. Credicoop" },
  { key: "totalTransactions", label: "Trans. tot." },
  { key: "firstIncomeDate", label: "Fecha 1° ing." },
  { key: "validity", label: "Vigencia" },
  { key: "transactionsPerDay", label: "Trans./día" },
  { key: "stockDays", label: "Días stk." },
  { key: "requiredStock", label: "Stk. nec." },
  { key: "surplusShortage", label: "Sobra/Falta" },
  { key: "surplusShortageByPackage", label: "S/F bulto" },
  { key: "packageSize", label: "Bulto" },
  { key: "finalPurchase", label: "Compra final" },
  { key: "costDgNoVat", label: "Costo DG" },
  { key: "totalCost", label: "Costo tot." },
  { key: "stockValue", label: "Val. stock" },
  { key: "unitProfit", label: "Util. unit." },
  { key: "salePrice", label: "PV" },
] as const;

export type StockColumn = (typeof STOCK_COLUMNS)[number]["key"];
export type StockSort = { key: StockColumn; direction: "asc" | "desc" } | null;

const TEXT_COLUMNS: StockColumn[] = ["clientCode", "uniqueCode", "product", "type", "supplier", "category"];

// El primer clic ordena los números de mayor a menor y los textos de la A a la Z; el segundo, al revés; el
// tercero vuelve al orden por código.
export function nextSort(current: StockSort, key: StockColumn): StockSort {
  const first = TEXT_COLUMNS.includes(key) ? "asc" : "desc";
  if (current?.key !== key) return { key, direction: first };
  return current.direction === first ? { key, direction: first === "asc" ? "desc" : "asc" } : null;
}

function sortValue(line: StockLine, key: StockColumn): string | number | null {
  const value = line[key];
  if (key !== "firstIncomeDate") return value === "" || value === undefined ? null : value;
  const parts = line.firstIncomeDate.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  return parts ? Number(parts[3]) * 10000 + Number(parts[2]) * 100 + Number(parts[1]) : null;
}

// Suma de una columna; null si ninguna fila tiene dato.
export function sumColumn(lines: StockLine[], key: StockColumn) {
  const values = lines.map((line) => line[key]).filter((value): value is number => typeof value === "number");
  return values.length ? values.reduce((sum, value) => sum + value, 0) : null;
}

// Lo que no tiene dato queda siempre al final.
export function sortLines(lines: StockLine[], sort: StockSort) {
  if (!sort) return lines;
  const sign = sort.direction === "asc" ? 1 : -1;
  return [...lines].sort((a, b) => {
    const left = sortValue(a, sort.key);
    const right = sortValue(b, sort.key);
    if (left === null || right === null) return left === right ? 0 : left === null ? 1 : -1;
    if (typeof left === "number" && typeof right === "number") return (left - right) * sign;
    return String(left).localeCompare(String(right), "es", { numeric: true, sensitivity: "base" }) * sign;
  });
}

// Proveedores de la A a la Z, sin proveedor al final; adentro se respeta el orden que traen las filas.
export function groupBySupplier(lines: StockLine[]) {
  const groups = new Map<string, { supplier: string; lines: StockLine[] }>();
  for (const line of lines) {
    const supplier = line.supplier.trim().replace(/\s+/g, " ");
    const key = supplier.toLowerCase();
    const group = groups.get(key) ?? { supplier, lines: [] };
    group.lines.push(line);
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) =>
    !a.supplier !== !b.supplier ? (a.supplier ? -1 : 1) : a.supplier.localeCompare(b.supplier, "es", { sensitivity: "base" }),
  );
}

// Amex: los códigos OFED van en un bloque aparte, al fondo; el resto (DG) arriba.
export function isAmexClient(client: string) {
  return client.trim().toLowerCase() === "amex";
}

export function amexCodeGroup(clientCode: string): "DG" | "OFED" {
  return /^ofed/i.test(clientCode.trim()) ? "OFED" : "DG";
}

// Columnas fijas a la izquierda (siempre visibles) y las que cada usuario elige y ordena.
export const STICKY_STOCK_COLUMNS = ["clientCode", "uniqueCode", "product", "supplier"] as const satisfies readonly StockColumn[];
export const CONFIGURABLE_STOCK_COLUMNS = STOCK_COLUMNS.map((column) => column.key).filter(
  (key) => !(STICKY_STOCK_COLUMNS as readonly string[]).includes(key),
);

const BANK_COLUMNS = new Set<StockColumn>(PRODUCTECA_BANK_KEYS);
export const isBankColumn = (key: string) => BANK_COLUMNS.has(key as StockColumn);

// Columnas que existen para el cliente: el tipo solo en Credicoop y los canjes por banco solo en Producteca.
export function stockColumnAvailable(key: StockColumn, client: string, withType: boolean) {
  if (key === "type") return withType;
  if (BANK_COLUMNS.has(key)) return usesBankColumns(client);
  return true;
}

// Columnas guardadas antes de que existieran los canjes por banco: se agregan antes de la transacción total.
export function withBankColumns(columns: string[], client: string): string[] {
  if (!usesBankColumns(client) || columns.some(isBankColumn)) return columns;
  const at = columns.indexOf("totalTransactions");
  if (at < 0) return columns;
  return [...columns.slice(0, at), ...PRODUCTECA_BANK_KEYS, ...columns.slice(at)];
}

// Santander no trabaja con Urbano ni con stock informado: esas columnas arrancan ocultas.
export function defaultStockColumns(client: string, withType: boolean): StockColumn[] {
  const hidden = new Set<StockColumn>(CONFIGURABLE_STOCK_COLUMNS.filter((key) => !stockColumnAvailable(key, client, withType)));
  if (client.trim().toLowerCase() === "santander") {
    for (const key of ["urbanoStock", "urbanoDifference", "reportedStock", "webAvailable", "adjustment"] as const) hidden.add(key);
  }
  return CONFIGURABLE_STOCK_COLUMNS.filter((key) => !hidden.has(key));
}

// Filtro de una columna: en las de texto, que contenga lo escrito; en las de números, también acepta
// >, <, >=, <= y = (por ejemplo "<0" o ">=10"). Un número solo busca ese valor.
export function matchesColumnFilter(line: StockLine, key: StockColumn, filter: string) {
  const wanted = filter.trim();
  if (!wanted) return true;
  const raw = key === "type" ? (line.type ? CODE_TYPE_LABEL[line.type] : "Sin clasificar") : line[key];
  if (typeof raw === "number" || raw === null) {
    const match = wanted.replace(",", ".").match(/^(>=|<=|>|<|=)?\s*(-?\d+(?:\.\d+)?)$/);
    if (!match) return raw !== null && String(raw).includes(wanted);
    if (raw === null) return false;
    const target = Number(match[2]);
    switch (match[1]) {
      case ">": return raw > target;
      case "<": return raw < target;
      case ">=": return raw >= target;
      case "<=": return raw <= target;
      default: return Math.round(raw * 100) === Math.round(target * 100);
    }
  }
  return String(raw ?? "").toLowerCase().includes(wanted.toLowerCase());
}

export type BalanceFilter = "" | "falta" | "sobra";
export type TypeFilter = "" | CodeType | "SIN";

export function matchesFilters(line: StockLine, balance: BalanceFilter, type: TypeFilter) {
  if (balance === "falta" && !(line.surplusShortage < 0)) return false;
  if (balance === "sobra" && !(line.surplusShortage > 0)) return false;
  return !type || (type === "SIN" ? !line.type : line.type === type);
}

// Excel con las filas que se ven, en el mismo orden. Vigente va como columna porque en pantalla es una sección.
export function stockExportSheet(lines: StockLine[], withType: boolean, client = ""): (string | number)[][] {
  const columns = STOCK_COLUMNS.filter((column) => stockColumnAvailable(column.key, client, withType));
  return [
    [...columns.map((column) => column.label), "Vigente"],
    ...lines.map((line) => [
      ...columns.map(({ key }) => (key === "type" ? (line.type ? CODE_TYPE_LABEL[line.type] : "Sin clasificar") : (line[key] ?? ""))),
      line.vigente ? "Sí" : "No",
    ]),
  ];
}

export function stockExportFileName(client: string, date: Date) {
  const safe = client.trim().replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "") || "cliente";
  const day = [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
  return `stock-${safe}-${day}.xlsx`;
}

// Un código no vigente se sigue mostrando mientras tenga stock: en la plataforma (teórico o real) o en Urbano
// (por ejemplo, un código migrado que Urbano todavía reporta con el código viejo).
export function hasLeftoverStock(row: { theoreticalStock: number; realStock: number; urbanoStock?: number | null }) {
  return row.theoreticalStock > 0 || row.realStock > 0 || (row.urbanoStock ?? 0) > 0;
}

const SUMMED_FIELDS = [
  "totalOrder", "physicalIncome", "egress", "theoreticalStock", "realStock", "pendingDeliveries", "totalTransactions",
  "stockValue", "transactionsPerDay",
] as const;
const OPTIONAL_SUMS = ["canjesBna", "canjesProvincia", "canjesIcbc", "canjesCredicoop"] as const;

const sumOrNull = (values: (number | null)[]) => {
  const present = values.filter((value): value is number => value !== null);
  return present.length ? present.reduce((sum, value) => sum + value, 0) : null;
};

const incomeDateKey = (value: string) => {
  const parts = value.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  return parts ? Number(parts[3]) * 10000 + Number(parts[2]) * 100 + Number(parts[1]) : Infinity;
};

// Agrupar por producto: los códigos cliente con el mismo código único se juntan en una línea. Se suman las
// cantidades (pedido, ingresos, egresos, stock, Urbano, informado, canjes, valorizado) y lo demás (producto,
// costos, bulto) sale del código vigente. La línea es vigente si alguno de sus códigos lo es.
export function mergeByProduct(rows: StockRow[]): StockRow[] {
  const groups = new Map<string, StockRow[]>();
  const order: (string | StockRow)[] = [];
  for (const row of rows) {
    const key = row.uniqueCode.trim().toLowerCase();
    if (!key) {
      order.push(row);
      continue;
    }
    if (!groups.has(key)) {
      groups.set(key, []);
      order.push(key);
    }
    groups.get(key)!.push(row);
  }
  return order.map((entry) => {
    if (typeof entry !== "string") return entry;
    const members = groups.get(entry)!;
    if (members.length === 1) return members[0];
    const sorted = [...members].sort((a, b) => Number(b.vigente) - Number(a.vigente));
    const main = sorted[0];
    const merged: StockRow = {
      ...main,
      id: `producto:${entry}`,
      vigente: members.some((row) => row.vigente),
      type: members.every((row) => row.type === main.type) ? main.type : null,
      clientCode: sorted.map((row) => row.clientCode).join(" · "),
      reportedBy: null,
      reportedHistory: [],
      hasStockData: members.some((row) => row.hasStockData),
      mergedCodes: sorted.map((row) => row.clientCode),
    };
    for (const field of SUMMED_FIELDS) merged[field] = members.reduce((sum, row) => sum + (Number(row[field]) || 0), 0);
    for (const field of OPTIONAL_SUMS) {
      if (members.some((row) => row[field] !== undefined)) merged[field] = members.reduce((sum, row) => sum + (row[field] ?? 0), 0);
    }
    merged.urbanoStock = sumOrNull(members.map((row) => row.urbanoStock));
    merged.urbanoDifference = merged.urbanoStock === null ? null : merged.urbanoStock - merged.realStock;
    merged.reportedStock = sumOrNull(members.map((row) => row.reportedStock));
    const first = [...members].sort((a, b) => incomeDateKey(a.firstIncomeDate) - incomeDateKey(b.firstIncomeDate))[0];
    merged.firstIncomeDate = first.firstIncomeDate;
    merged.validity = Math.max(...members.map((row) => row.validity));
    merged.stockDays = merged.transactionsPerDay === 0 ? 0 : merged.theoreticalStock / merged.transactionsPerDay;
    return merged;
  });
}
