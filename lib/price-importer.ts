import { isBigCostChange, listWideCostChange } from "@/lib/price-change";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { pathToFileURL } from "node:url";
import * as XLSX from "xlsx";
import { PDFParse } from "pdf-parse";
import {
  readPricesFromExcel,
  readProductsFromExcel,
  type ExcelPrice,
  type ExcelProduct,
} from "@/lib/local-excel-db";
import { usesPostgres } from "@/lib/data-source";
import { readPricesFromPostgres, readProductsFromPostgres } from "@/lib/postgres-replica-db";
import {
  matchSupplierCode,
  readSupplierPriceList,
  supplierPriceFormat,
  type SupplierList,
  type SupplierListRow,
  type SupplierPriceFormat,
} from "@/lib/supplier-price-list";

type ImportInput = {
  supplier: string;
  month: number;
  year: number;
  fileName: string;
  buffer: Buffer;
  // Lista ya leída (por ejemplo, por Claude): se cruza con los productos sin volver a leer el archivo.
  list?: SupplierList;
};

type PriceValues = Pick<ExcelPrice, "informedAt" | "costDg" | "vatRate" | "publicPrice">;

export type PricePreviewRow = ExcelPrice & {
  productName: string;
  // Markup fijo del proveedor, si tiene: no cambia al editar los precios.
  fixedMarkup: number | null;
  // Código como viene en el archivo del proveedor.
  sourceCode: string;
  // El código del archivo no es igual al del producto: hay que confirmarlo.
  needsReview: boolean;
  // Cruzado por descripción (lo propuso Claude): también hay que confirmarlo.
  byDescription?: boolean;
  // Precio ya cargado para el mismo producto y fecha: si se confirma, se reemplaza.
  existing: PriceValues | null;
  // Último precio anterior a la fecha de la lista.
  previous: PriceValues | null;
};

type ParsedImport = {
  prices: ExcelPrice[];
  message: string;
  warnings: string[];
  unmatched?: SupplierListRow[];
  sources?: Map<string, { sourceCode: string; needsReview: boolean; byDescription?: boolean }>;
  notes?: string[];
  // Mes que dice el documento ("2026-10"), si lo dice.
  period?: string | null;
};

export type PriceImportPreview = {
  prices: PricePreviewRow[];
  message: string;
  warnings: string[];
  // Cómo se leyó la lista (columnas, condiciones): se muestra plegado, no hay que revisarlo.
  notes: string[];
  // Filas del archivo que no son de ningún producto cargado.
  unmatched: SupplierListRow[];
  // Meses que dicen los documentos ("2026-10").
  periods?: string[];
  // Variación típica de los costos contra lo cargado en los últimos 6 meses, si es grande.
  wideChange?: number | null;
};

type ParsedPdf = {
  prices: ExcelPrice[];
  productCount: number;
  unmatchedCount: number;
  warnings?: string[];
};

PDFParse.setWorker(
  pathToFileURL(
    path.resolve(
      process.cwd(),
      "node_modules",
      "pdf-parse",
      "dist",
      "pdf-parse",
      "esm",
      "pdf.worker.mjs",
    ),
  ).href,
);

function normalizeHeader(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function normalizeCode(value: string) {
  return value.trim().toLowerCase().replace(/\s+/g, "");
}

function text(value: unknown) {
  return String(value ?? "").trim();
}

function number(value: unknown) {
  const raw = text(value).replace(/[^\d,.-]/g, "");
  if (!raw) return 0;
  let normalized = raw;
  if (raw.includes(".") && raw.includes(",")) {
    normalized =
      raw.lastIndexOf(",") > raw.lastIndexOf(".")
        ? raw.replace(/\./g, "").replace(",", ".")
        : raw.replace(/,/g, "");
  } else if (/^\d{1,3}(\.\d{3})+$/.test(raw)) {
    normalized = raw.replace(/\./g, "");
  } else if (/^\d{1,3}(,\d{3})+$/.test(raw)) {
    normalized = raw.replace(/,/g, "");
  } else {
    normalized = raw.replace(",", ".");
  }
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : 0;
}

function percent(value: unknown) {
  const raw = text(value).replace(/[^\d,.-]/g, "");
  if (/^[12][,.]\d{2,4}$/.test(raw)) {
    const multiplier = Number(raw.replace(",", "."));
    if (Number.isFinite(multiplier)) return roundMoney((multiplier - 1) * 100);
  }
  const parsed = number(value);
  if (parsed > 0 && parsed <= 1) return roundMoney(parsed * 100);
  if (parsed > 1 && parsed <= 3) return roundMoney((parsed - 1) * 100);
  return parsed;
}

function roundMoney(value: number) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function calculateMarkup(costDg: number, vatRate: number, publicPrice: number) {
  if (!costDg || !publicPrice) return 0;
  const netPublicPrice = publicPrice / (1 + vatRate / 100);
  return roundMoney(((netPublicPrice - costDg) / costDg) * 100);
}

function informedAt(year: number, month: number) {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-01`;
}

function readAlias(row: Record<string, unknown>, aliases: string[]) {
  const normalizedAliases = new Set(aliases.map(normalizeHeader));
  const entry = Object.entries(row).find(([key]) =>
    normalizedAliases.has(normalizeHeader(key)),
  );
  return entry?.[1] ?? "";
}

function rowsFromSheet(sheet: XLSX.WorkSheet) {
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    defval: "",
    header: 1,
    raw: false,
  });
  const headerIndex = matrix.findIndex((row) => {
    const headers = row.map((cell) => normalizeHeader(text(cell)));
    const hasProductPriceHeader =
      headers.includes("producto") &&
      (headers.includes("preciounitario") ||
        headers.includes("preciosugeridodeventa") ||
        headers.includes("preciopublico"));
    const hasCodePriceHeader =
      headers.includes("codigo") &&
      (headers.includes("pvp") ||
        headers.includes("preciovtasiva") ||
        headers.includes("preciovtasiniva") ||
        headers.includes("precioventasiniva"));
    return hasProductPriceHeader || hasCodePriceHeader;
  });

  if (headerIndex === -1) {
    return XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
      defval: "",
    });
  }

  const headers = matrix[headerIndex].map((cell) => text(cell));
  return matrix.slice(headerIndex + 1).map((row) => {
    const record: Record<string, unknown> = {};
    headers.forEach((header, index) => {
      if (header) record[header] = row[index] ?? "";
    });
    return record;
  });
}

function sheetsForImport(input: ImportInput, workbook: XLSX.WorkBook) {
  const supplier = input.supplier.trim().toUpperCase();
  if (supplier === "ACEGAME") {
    const orderSheet = workbook.SheetNames.find(
      (sheetName) => normalizeHeader(sheetName) === "notadepedido",
    );
    if (orderSheet) return [orderSheet];
  }

  return workbook.SheetNames;
}

function isLikelyProductCode(value: string) {
  const normalized = normalizeHeader(value);
  return /\d/.test(normalized) && normalized !== "observaciones";
}

function productsForSupplier(supplier: string, allProducts: ExcelProduct[]) {
  const canonicalSupplier = supplier.trim().toLowerCase();
  const exactMatches = allProducts.filter(
    (product) => product.supplier.trim().toLowerCase() === canonicalSupplier,
  );
  if (exactMatches.length) return exactMatches;
  if (canonicalSupplier === "alpaca") {
    return allProducts.filter((product) =>
      product.supplier.trim().toLowerCase().includes("alpaca"),
    );
  }
  return [];
}

function productLookup(products: ExcelProduct[]) {
  const map = new Map<string, ExcelProduct>();
  for (const product of products) {
    for (const code of [product.code, product.supplierCode]) {
      const normalized = normalizeCode(code);
      if (normalized) map.set(normalized, product);
    }
  }
  return map;
}

function priceId(supplier: string, date: string, code: string, index: number) {
  const safeSupplier = supplier.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const safeCode = code.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  return `import-${safeSupplier}-${date}-${safeCode || index}-${randomUUID().slice(0, 8)}`;
}

function amountAfter(textValue: string, startIndex: number) {
  const segment = textValue.slice(startIndex, startIndex + 80);
  const match = segment.match(
    /(?:\$|ARS|\bPRECIO\b|\bLISTA\b|\bNETO\b)?\s*(\d{1,3}(?:[.,]\d{3})*(?:[.,]\d{2})|\d{4,})/i,
  );
  return match ? number(match[1]) : 0;
}

function amountMatches(textValue: string) {
  const matches: Array<{ amount: number; index: number; vatRate: number }> = [];
  const pattern = /\$\s*(\d{1,3}(?:[.,]\d{3})*(?:[.,]\d{2}))/g;
  for (const match of textValue.matchAll(pattern)) {
    const index = match.index ?? 0;
    const context = textValue.slice(index, index + 120);
    matches.push({
      amount: number(match[1]),
      index,
      vatRate: /10[,.]5/.test(context) ? 10.5 : 21,
    });
  }
  return matches;
}

function rowToPrice(
  input: ImportInput,
  product: ExcelProduct,
  index: number,
  values: Partial<
    Pick<ExcelPrice, "costDg" | "vatRate" | "publicPrice" | "markup">
  >,
): ExcelPrice {
  const date = informedAt(input.year, input.month);
  // Cuando el archivo no matchea ningún patrón de headers conocido, se lee
  // con sheet_to_json sin "raw:false": los valores llegan con la precisión
  // completa del float de Excel (ej. 19672.727272727272) en vez del valor
  // redondeado que se ve en la celda. Se redondea acá, en el único lugar
  // donde se arma el registro final, sin importar el camino de parseo.
  const costDg = roundMoney(values.costDg ?? 0);
  const vatRate = roundMoney(values.vatRate && values.vatRate > 0 ? values.vatRate : 21);
  const publicPrice = roundMoney(values.publicPrice ?? 0);
  return {
    id: priceId(input.supplier, date, product.code, index),
    supplier: input.supplier,
    uniqueCode: product.code,
    informedAt: date,
    costDg,
    vatRate,
    publicPrice,
    markup: supplierPriceFormat(input.supplier)?.markup ?? calculateMarkup(costDg, vatRate, publicPrice),
  };
}

function parseSupplierList(input: ImportInput, format: SupplierPriceFormat, allProducts: ExcelProduct[]): ParsedImport {
  const list = readSupplierPriceList(input.buffer, format);
  if (!list.sheets.length) {
    return {
      prices: [],
      message: `El archivo no tiene el formato de lista de ${input.supplier}.`,
      warnings: [`Busqué las columnas "${format.code[0]}", "${format.costDg[0]}", "${format.vatRate[0]}" y "${format.publicPrice[0]}" y no están. Si el proveedor cambió la lista, avisá para actualizarla.`],
    };
  }
  return matchSupplierList(input, list, allProducts, format.markup);
}

const LEGACY_NOTE = "Condición de la lista: ";
const LEGACY_ROW_WARNINGS = ["La lista no dice el IVA", "Sin precio público en la lista", "Sin precio de compra en la lista", "Repetidos en la lista con otro precio"];

// Cruza las filas de una lista con los productos del proveedor y arma los precios (y los avisos).
function matchSupplierList(input: ImportInput, list: SupplierList, allProducts: ExcelProduct[], markup?: number): ParsedImport {
  const products = productsForSupplier(input.supplier, allProducts);
  const productByCode = new Map(products.map((product) => [product.code, product]));
  const matches = list.rows.map((row) => {
    const proposed = row.proposedCode ? productByCode.get(row.proposedCode) : undefined;
    const byCode = matchSupplierCode(row.sourceCode, products);
    return { row, match: byCode ?? (proposed ? { product: proposed, exact: false } : null), byDescription: !byCode && Boolean(proposed) };
  });
  // Primero los códigos iguales: un parecido nunca ocupa el lugar de un producto que ya está en la lista.
  const taken = new Set<string>();
  const chosen = new Set<SupplierListRow>();
  for (const exact of [true, false]) {
    for (const { row, match } of matches) {
      if (!match || match.exact !== exact || taken.has(match.product.code)) continue;
      taken.add(match.product.code);
      chosen.add(row);
    }
  }
  const sources: ParsedImport["sources"] = new Map();
  const unmatched: SupplierListRow[] = [];
  const prices: ExcelPrice[] = [];
  const vatAssumed: string[] = [];
  const repeatedPrice: string[] = [];
  for (const { row, match, byDescription } of matches) {
    if (!match || !chosen.has(row)) {
      unmatched.push(row);
      continue;
    }
    const price = rowToPrice(input, match.product, prices.length, row);
    prices.push(price);
    if (row.vatAssumed) vatAssumed.push(price.uniqueCode);
    if (row.repeatedPrice) repeatedPrice.push(price.uniqueCode);
    sources.set(price.id, { sourceCode: row.sourceCode || row.description, needsReview: !match.exact, byDescription });
  }

  // Los avisos hablan solo de los productos que se cargan; cómo se leyó la lista va aparte, plegado.
  // (Las lecturas viejas traían esas notas y los avisos de toda la lista mezclados en warnings.)
  const notes = [...(list.notes ?? [])];
  const warnings: string[] = [];
  for (const warning of list.warnings) {
    if (warning.startsWith(LEGACY_NOTE)) notes.push(warning.slice(LEGACY_NOTE.length));
    else if (!LEGACY_ROW_WARNINGS.some((prefix) => warning.startsWith(prefix))) warnings.push(warning);
  }
  if (vatAssumed.length) warnings.push(`La lista no dice el IVA; se toma 21%: ${vatAssumed.join(", ")}.`);
  if (repeatedPrice.length) warnings.push(`Repetidos en la lista con otro precio (se toma el primero): ${repeatedPrice.join(", ")}.`);
  if (list.period && (list.period.month !== input.month || list.period.year !== input.year)) {
    warnings.push(`El archivo dice ${list.period.label} y se va a cargar con fecha 01/${String(input.month).padStart(2, "0")}/${input.year}. Si no corresponde, cambiá el mes y volvé a procesar.`);
  }
  const real = (price: ExcelPrice) => calculateMarkup(price.costDg, price.vatRate, price.publicPrice);
  const belowCost = prices.filter((price) => real(price) <= 0).map((price) => price.uniqueCode);
  if (belowCost.length) warnings.push(`El precio público no supera el costo con IVA: ${belowCost.join(", ")}.`);
  if (markup !== undefined) {
    const different = prices.filter((price) => Math.abs(real(price) - markup) > 0.5).map((price) => price.uniqueCode);
    if (different.length) warnings.push(`Se cargan con markup ${markup}%, pero los precios del archivo dan otro: ${different.join(", ")}.`);
  }
  return {
    prices,
    unmatched,
    sources,
    warnings,
    notes,
    period: list.period ? `${list.period.year}-${String(list.period.month).padStart(2, "0")}` : null,
    message: prices.length
      ? `${list.rows.length} precios leídos de ${input.fileName}: ${prices.length} son de productos cargados.`
      : `Leí ${list.rows.length} precios de ${input.fileName}, pero ninguno es de un producto activo de ${input.supplier}.`,
  };
}

function parseExcel(input: ImportInput, allProducts: ExcelProduct[]): ParsedImport {
  const format = supplierPriceFormat(input.supplier);
  if (format) return parseSupplierList(input, format, allProducts);

  const products = productsForSupplier(input.supplier, allProducts);
  const lookup = productLookup(products);
  const workbook = XLSX.read(input.buffer, {
    type: "buffer",
    cellDates: false,
  });
  const sheetNames = sheetsForImport(input, workbook);
  const rows = sheetNames.flatMap((sheetName) =>
    rowsFromSheet(workbook.Sheets[sheetName] ?? {}),
  );
  let unmatchedCount = 0;
  const unmatchedCodes = new Set<string>();
  const prices = rows
    .map((row, index) => {
      const sourceCode = text(
        readAlias(row, [
          "Codigo Unico",
          "Codigo",
          "SKU",
          "Modelo",
          "Producto",
          "Cod Producto",
          "Codigo Producto",
        ]),
      );
      if (!sourceCode || !isLikelyProductCode(sourceCode)) return null;
      const product = lookup.get(normalizeCode(sourceCode));
      if (!product) {
        unmatchedCount += 1;
        unmatchedCodes.add(sourceCode);
        return null;
      }
      return rowToPrice(input, product, index, {
        costDg: number(
          readAlias(row, [
            "Costo DG",
            "Costo",
            "Neto",
            "Precio",
            "Precio Unitario",
            "Precio Vta S IVA",
            "Precio VTA. S/IVA",
            "PRECIO VTA. S/IVA",
            "Precio Venta S IVA",
            "Precio Vta Sin IVA",
            "Precio Venta Sin IVA",
            "Contado",
            "Precio Contado",
          ]),
        ),
        vatRate: percent(readAlias(row, ["IVA", "Alicuota IVA", "IMP"])),
        publicPrice: number(
          readAlias(row, [
            "Precio Publico",
            "PVP",
            "Precio Lista",
            "Lista",
            "Precio Sugerido de Venta",
          ]),
        ),
        markup: percent(readAlias(row, ["Mark Up", "Markup", "Margen"])),
      });
    })
    .filter((row): row is ExcelPrice => Boolean(row));
  const message = prices.length
    ? `Se detectaron ${prices.length} filas validas desde ${input.fileName}.`
    : unmatchedCount > 0
      ? `No hay precios para cargar: los codigos del archivo no existen en Productos DG para ${input.supplier}.`
      : `No pude detectar filas de precios en ${input.fileName}. Revisá si el formato del proveedor está preparado.`;

  return {
    prices,
    message,
    warnings: [
      `${products.length} productos de ${input.supplier} encontrados en Base Productos DG.`,
      `Hojas procesadas: ${sheetNames.join(", ")}.`,
      `${unmatchedCount} filas se omitieron porque el codigo no existe en productos.`,
      ...(unmatchedCodes.size
        ? [
            `Codigos no encontrados: ${Array.from(unmatchedCodes)
              .slice(0, 12)
              .join(", ")}${unmatchedCodes.size > 12 ? "..." : ""}.`,
          ]
        : []),
      ...(prices.length
        ? []
        : ["No encontre filas que crucen contra el listado de productos."]),
    ],
  };
}

function parseSilvestrinCatalogText(
  textContent: string,
  input: ImportInput,
  allProducts: ExcelProduct[],
): ParsedPdf {
  const products = productsForSupplier(input.supplier, allProducts);
  const lookup = productLookup(products);
  const seen = new Set<string>();
  const unmatched = new Set<string>();
  const prices: ExcelPrice[] = [];
  const entryPattern =
    /([A-Z0-9][A-Z0-9 /+&-]{1,70}?)\s*\.\s*([A-Z0-9][A-Z0-9/-]*[A-Z0-9i])\b/g;

  for (const line of textContent
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .split(/\r?\n/)) {
    for (const match of line.matchAll(entryPattern)) {
      const sourceCode = match[2].replace(/\s+/g, "").trim();
      if (!/[A-Z]/.test(sourceCode) || !/\d/.test(sourceCode)) continue;
      const normalizedCode = normalizeCode(sourceCode);
      if (seen.has(normalizedCode)) continue;
      const product = lookup.get(normalizedCode);
      if (!product) {
        unmatched.add(sourceCode);
        continue;
      }
      seen.add(normalizedCode);
      prices.push(
        rowToPrice(input, product, prices.length, {
          costDg: amountAfter(line, (match.index ?? 0) + match[0].length),
          vatRate: 21,
        }),
      );
    }
  }

  return {
    prices,
    unmatchedCount: unmatched.size,
    productCount: products.length,
  };
}

function findAlpacaPriceNearCode(textContent: string, code: string) {
  const normalizedText = textContent.toUpperCase();
  const normalizedCode = code.toUpperCase();
  const codeIndex = normalizedText.indexOf(normalizedCode);
  if (codeIndex === -1) return null;

  const afterCode = normalizedText.slice(codeIndex, codeIndex + 260);
  const agotadoIndex = afterCode.indexOf("AGOTADO");
  const nextBarcodeIndex = afterCode.indexOf("CÓDIGODEBARRAS");
  if (
    agotadoIndex >= 0 &&
    (nextBarcodeIndex === -1 || agotadoIndex < nextBarcodeIndex)
  ) {
    return null;
  }

  const windowStart = Math.max(0, codeIndex - 520);
  const windowEnd = Math.min(textContent.length, codeIndex + 520);
  const windowText = textContent.slice(windowStart, windowEnd);
  const localCodeIndex = codeIndex - windowStart;
  const matches = amountMatches(windowText)
    .filter((match) => match.amount > 0)
    .map((match) => ({
      ...match,
      distance: Math.abs(match.index - localCodeIndex),
    }))
    .sort((left, right) => left.distance - right.distance);

  return matches[0] ?? null;
}

function parseAlpacaCatalogText(
  textContent: string,
  input: ImportInput,
  allProducts: ExcelProduct[],
): ParsedPdf {
  const products = productsForSupplier(input.supplier, allProducts);
  const prices: ExcelPrice[] = [];
  let unmatchedCount = 0;

  for (const product of products) {
    const codes = Array.from(
      new Set([product.supplierCode, product.code].map(text).filter(Boolean)),
    ).sort((left, right) => right.length - left.length);
    const match = codes
      .map((code) => findAlpacaPriceNearCode(textContent, code))
      .find(Boolean);

    if (!match) {
      unmatchedCount += 1;
      continue;
    }

    const grossPrice = match.amount;
    const vatRate = match.vatRate;
    prices.push(
      rowToPrice(input, product, prices.length, {
        costDg: roundMoney(grossPrice / (1 + vatRate / 100)),
        vatRate,
        publicPrice: 0,
      }),
    );
  }

  return {
    prices,
    unmatchedCount,
    productCount: products.length,
    warnings: [
      "ALPACA se procesa por cercanía entre código y precio dentro del PDF ilustrado; revisá el preview antes de confirmar.",
      "El PDF informa costo con IVA incluido: se carga Costo DG neto calculado y Precio público en 0 porque no figura.",
    ],
  };
}

async function parsePdf(
  input: ImportInput,
  allProducts: ExcelProduct[],
): Promise<ParsedImport> {
  const parser = new PDFParse({ data: input.buffer });
  try {
    const result = await parser.getText();
    const supplier = input.supplier.trim().toUpperCase();
    const parsed = supplier.includes("ALPACA")
      ? parseAlpacaCatalogText(result.text || "", input, allProducts)
      : supplier === "SILVESTRIN"
        ? parseSilvestrinCatalogText(result.text || "", input, allProducts)
        : { prices: [], unmatchedCount: 0, productCount: 0, warnings: [] };

    return {
      prices: parsed.prices,
      message: `Se proceso ${input.fileName}.`,
      warnings: [
        `${parsed.productCount} productos de ${input.supplier} encontrados en Base Productos DG.`,
        ...(parsed.warnings ?? []),
        `${parsed.unmatchedCount} codigos/modelos del PDF se omitieron porque no existen en productos.`,
        ...(parsed.prices.length
          ? []
          : [
              "No pude detectar codigos que existan en el listado de productos.",
            ]),
        ...(parsed.prices.some((price) => price.costDg > 0)
          ? []
          : [
              "No detecte importes asociados a los codigos validados. Si el PDF tiene precios como imagen, cargalos manualmente en el preview o usa un Excel con importes.",
            ]),
      ],
    };
  } finally {
    await parser.destroy();
  }
}

const priceValues = ({ informedAt, costDg, vatRate, publicPrice }: ExcelPrice): PriceValues => ({ informedAt, costDg, vatRate, publicPrice });

// Productos activos, para cruzar varias listas sin volver a leer el catálogo en cada una.
export async function activeProducts() {
  const productSource = usesPostgres() ? await readProductsFromPostgres() : readProductsFromExcel();
  return productSource.filter((product) => product.active);
}

export async function previewPriceImport(
  input: ImportInput,
  products?: ExcelProduct[],
): Promise<PriceImportPreview> {
  const allProducts = products ?? (await activeProducts());
  const extension = input.fileName.split(".").pop()?.toLowerCase();
  let parsed: ParsedImport;
  if (input.list) parsed = matchSupplierList(input, input.list, allProducts);
  else if (extension === "pdf") parsed = await parsePdf(input, allProducts);
  else if (["xlsx", "xls", "xlsm", "csv"].includes(extension || "")) parsed = parseExcel(input, allProducts);
  else parsed = { prices: [], message: "Formato no soportado.", warnings: ["Usa PDF, XLSX, XLS, XLSM o CSV."] };

  const stored = !parsed.prices.length
    ? []
    : usesPostgres()
      ? await readPricesFromPostgres(parsed.prices.map((price) => price.uniqueCode))
      : readPricesFromExcel();
  const storedByCode = new Map<string, ExcelPrice[]>();
  for (const price of stored) {
    const key = price.uniqueCode.trim().toLowerCase();
    storedByCode.set(key, [...(storedByCode.get(key) ?? []), price]);
  }
  const names = new Map(allProducts.map((product) => [product.code, product.name]));

  let keptPublicPrice = 0;
  const rows: PricePreviewRow[] = parsed.prices.map((listed) => {
      let price = listed;
      const history = storedByCode.get(price.uniqueCode.trim().toLowerCase()) ?? [];
      const existing = history.find((item) => item.informedAt === price.informedAt);
      const previous = history
        .filter((item) => item.informedAt && item.informedAt < price.informedAt)
        .reduce<ExcelPrice | null>((last, item) => (!last || item.informedAt > last.informedAt ? item : last), null);
      const source = parsed.sources?.get(price.id);
      // La lista no trae PVP: se mantiene el mark up del último precio en vez de cargar el PVP en 0.
      const base = existing ?? previous;
      if (price.publicPrice <= 0 && price.costDg > 0 && base && base.costDg > 0 && base.publicPrice > 0) {
        const keptMarkup = calculateMarkup(base.costDg, base.vatRate, base.publicPrice);
        price = { ...price, markup: keptMarkup, publicPrice: roundMoney(price.costDg * (1 + keptMarkup / 100) * (1 + price.vatRate / 100)) };
        keptPublicPrice += 1;
      }
      return {
        ...price,
        productName: names.get(price.uniqueCode) ?? "",
        fixedMarkup: supplierPriceFormat(price.supplier)?.markup ?? null,
        sourceCode: source?.sourceCode ?? price.uniqueCode,
        needsReview: source?.needsReview ?? false,
        byDescription: source?.byDescription ?? false,
        existing: existing ? priceValues(existing) : null,
        previous: previous ? priceValues(previous) : null,
      };
    });
  const jumps = rows.filter((row) => isBigCostChange(row.costDg, (row.existing ?? row.previous)?.costDg));
  const shown = jumps.slice(0, 15).map((row) => row.uniqueCode).join(", ");
  const wide = listWideCostChange(rows.map((row) => ({ costDg: row.costDg, informedAt: row.informedAt, base: row.existing ?? row.previous })));
  const general = wide
    ? [`Los costos dan en general ${wide.change > 0 ? "+" : ""}${wide.change}% contra lo cargado en los últimos 6 meses (${wide.count} productos). Revisá si la lista tiene un descuento o bonificación que no se aplicó, o si el costo está en otra unidad.`]
    : [];
  const warnings = keptPublicPrice
    ? [...general, ...parsed.warnings, `La lista no trae precio público para ${keptPublicPrice} productos: se calculó con el mismo mark up del último precio cargado. Revisalo antes de confirmar.`]
    : [...general, ...parsed.warnings];
  const noPublic = rows.filter((row) => !(row.publicPrice > 0)).map((row) => row.uniqueCode);
  if (noPublic.length) warnings.push(`Sin precio público en la lista ni uno anterior para calcularlo (queda en 0): ${noPublic.join(", ")}.`);
  return {
    message: parsed.message,
    warnings: jumps.length
      ? [
          ...warnings,
          `Costo a menos de la mitad o a más del doble del último cargado (puede ser precio por unidad en vez de por set, o al revés); quedan sin marcar: ${shown}${jumps.length > 15 ? ` y ${jumps.length - 15} más` : ""}.`,
        ]
      : warnings,
    notes: parsed.notes ?? [],
    unmatched: parsed.unmatched ?? [],
    periods: parsed.period ? [parsed.period] : [],
    wideChange: wide?.change ?? null,
    prices: rows,
  };
}
