import ExcelJS from "exceljs";

// Propuesta de productos para un cliente (formato de la que se le envía a Banco de la Pampa):
// una fila por producto con código, categoría, producto, modelo, marca, precio, descripción y foto.

export type ProposalImage = {
  buffer: Buffer;
  extension: "png" | "jpeg";
  width: number;
  height: number;
};

export type ProposalRow = {
  clientCode: string;
  category: string;
  product: string;
  model: string;
  brand: string;
  price: number;
  description: string;
  image?: ProposalImage | null;
  // Datos de la estructura de costos, para los formatos propios de cada cliente (Amex, Credicoop).
  publicPrice?: number;
  vatRate?: number;
  freightNoVat?: number;
  pvcNoVat?: number;
  stock?: number;
};

export type ProposalInput = {
  client: string;
  title: string;
  validity: string;
  rows: ProposalRow[];
  // Amex: porcentaje del período que se suma al PPS y al PVC s/IVA.
  amexPct?: number;
  // false: siempre el formato general (Cotizar arma propuestas para cualquier destinatario).
  clientFormat?: boolean;
  // Cliente cuyo formato se usa, si no es el mismo que client (Cotizar: el destinatario puede tener otro nombre).
  layoutClient?: string;
};

const HEADERS = ["CÓDIGO", "Categoría", "Producto", "Modelo", "Marca", "PVB", "Descripción", "Imagen"];
const WIDTHS = [18, 24.5, 46, 23, 22, 18, 64, 38];
const HEADER_ROW = 5;
const ROW_HEIGHT_PT = 176.4;
const MONEY_FORMAT = '_-"$"\\ * #,##0.00_-;\\-"$"\\ * #,##0.00_-;_-"$"\\ * "-"??_-;_-@_-';

const YELLOW = "FFFFFF00";
const LIGHT_YELLOW = "FFFFFF99";
const HEADER_BLUE = "FFDDEBF7";

// Ancho de columna en caracteres → píxeles (Calibri 11, como Excel).
function columnPixels(width: number) {
  return Math.floor(width * 7 + 5);
}

function fill(argb: string): ExcelJS.Fill {
  return { type: "pattern", pattern: "solid", fgColor: { argb } };
}

const THIN: Partial<ExcelJS.Borders> = {
  top: { style: "thin", color: { argb: "FFBFBFBF" } },
  left: { style: "thin", color: { argb: "FFBFBFBF" } },
  bottom: { style: "thin", color: { argb: "FFBFBFBF" } },
  right: { style: "thin", color: { argb: "FFBFBFBF" } },
};

export function proposalFileName(client: string, title: string) {
  const name = `Propuesta de Productos ${client.trim()}${title.trim() ? ` - ${title.trim()}` : ""}`;
  return `${name.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim()}.xlsx`;
}

export function sortProposalRows<T extends { category: string; product: string }>(rows: T[]) {
  return [...rows].sort(
    (a, b) =>
      a.category.localeCompare(b.category, "es", { sensitivity: "base" }) ||
      a.product.localeCompare(b.product, "es", { sensitivity: "base" }),
  );
}

export async function buildProductProposalWorkbook(input: ProposalInput): Promise<Buffer> {
  const layout = input.clientFormat === false ? null : clientLayout(input);
  if (layout) return buildLayoutWorkbook(input, layout);
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Direct Group";
  const sheetName = (input.title.trim() || "Propuesta").replace(/[\\/?*[\]:]/g, " ").slice(0, 31).toUpperCase();
  const sheet = workbook.addWorksheet(sheetName, {
    views: [{ state: "frozen", ySplit: HEADER_ROW, showGridLines: false }],
    pageSetup: { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 },
  });
  sheet.columns = WIDTHS.map((width) => ({ width }));

  sheet.mergeCells("C2:E2");
  const title = sheet.getCell("C2");
  title.value = `Propuesta de Productos ${input.client.trim()}${input.title.trim() ? ` - ${input.title.trim()}` : ""}`;
  title.font = { bold: true, size: 14, color: { argb: "FF10233F" } };
  const validity = sheet.getCell("C3");
  validity.value = `Vigencia: ${input.validity.trim()}`;
  validity.font = { bold: true, size: 11 };
  sheet.getCell("F3").value = "Precios con IVA incluido";
  sheet.getCell("F3").font = { italic: true, size: 10, color: { argb: "FF5A6A82" } };

  const header = sheet.getRow(HEADER_ROW);
  header.values = HEADERS;
  header.height = 22;
  header.eachCell((cell, col) => {
    cell.font = { bold: true, size: 11 };
    cell.fill = fill(col === 1 || col === 6 ? YELLOW : HEADER_BLUE);
    cell.alignment = { vertical: "middle", horizontal: "center" };
    cell.border = THIN;
  });

  const imageColPx = columnPixels(WIDTHS[7]);
  const rowPx = (ROW_HEIGHT_PT * 96) / 72;
  const pad = 8;

  input.rows.forEach((item, index) => {
    const rowNumber = HEADER_ROW + 1 + index;
    const row = sheet.getRow(rowNumber);
    row.values = [
      item.clientCode.trim() || "NUEVO",
      item.category,
      item.product,
      item.model,
      item.brand,
      item.price,
      item.description,
      "",
    ];
    row.height = ROW_HEIGHT_PT;
    row.eachCell({ includeEmpty: true }, (cell, col) => {
      cell.alignment = {
        vertical: "middle",
        horizontal: col === 7 ? "left" : "center",
        wrapText: true,
      };
      cell.border = THIN;
      cell.font = { size: 11 };
      if (col === 1 || col === 6) {
        cell.fill = fill(LIGHT_YELLOW);
        cell.font = { size: 11, bold: true };
      }
      if (col === 7) cell.font = { size: 10 };
    });
    row.getCell(6).numFmt = MONEY_FORMAT;

    const image = item.image;
    if (image && image.width > 0 && image.height > 0) {
      const scale = Math.min((imageColPx - pad * 2) / image.width, (rowPx - pad * 2) / image.height);
      const width = Math.round(image.width * scale);
      const height = Math.round(image.height * scale);
      const imageId = workbook.addImage({ buffer: image.buffer as unknown as ExcelJS.Buffer, extension: image.extension });
      // Centrado en la celda: el ancla usa fracciones de columna/fila (base 0).
      sheet.addImage(imageId, {
        tl: {
          col: 7 + (imageColPx - width) / 2 / imageColPx,
          row: rowNumber - 1 + (rowPx - height) / 2 / rowPx,
        } as ExcelJS.Anchor,
        ext: { width, height },
        editAs: "oneCell",
      });
    }
  });

  if (input.rows.length > 0) {
    sheet.autoFilter = { from: { row: HEADER_ROW, column: 1 }, to: { row: HEADER_ROW, column: 7 } };
  }

  return Buffer.from(await workbook.xlsx.writeBuffer());
}

// ── Formatos propios de cada cliente ─────────────────────────────────────────────────────────────────────────
// Copian la planilla que el equipo le manda a cada cliente: mismas columnas, títulos y orden. Las columnas que
// completa el cliente (PVA, puntos, CPP y descuento de Amex) quedan vacías.

type LayoutColumn = {
  header: string;
  width: number;
  value?: (row: ProposalRow) => string | number;
  format?: string;
  image?: boolean;
  wide?: boolean;
  // Color propio del título de la columna y de sus celdas (Santander pinta los precios; Umiles el SKU y el precio).
  headerFill?: string;
  fill?: string;
  bold?: boolean;
};

type ClientLayout = {
  sheetName: string;
  firstColumn: number;
  headerRow: number;
  rowHeight: number;
  title?: { cell: string; text: string; size: number };
  headerFill: string;
  headerFont: string;
  columns: LayoutColumn[];
  notes?: string[];
  font?: { name?: string; size: number; headerSize?: number };
  headerHeight?: number;
};

const PLAIN_MONEY = '"$"#,##0.00';
const num = (value: number | undefined) => (Number.isFinite(value) ? Number(value) : 0);
const round2 = (value: number) => Math.round(value * 100) / 100;
const plusPct = (value: number, pct: number) => round2(value * (1 + pct / 100));
const pctLabel = (pct: number) => String(pct).replace(".", ",");

function clientLayout(input: ProposalInput): ClientLayout | null {
  const client = (input.layoutClient || input.client).trim().replace(/\s+/g, " ").toLowerCase();
  const title = input.title.trim();
  const validity = input.validity.trim();
  if (client === "amex") {
    const pct = num(input.amexPct);
    return {
      sheetName: (title || "Propuesta").replace(/[\\/?*[\]:]/g, " ").slice(0, 31),
      firstColumn: 2,
      headerRow: 6,
      rowHeight: 84,
      title: { cell: "C5", text: ` American Express - Propuesta ${[title, validity].filter(Boolean).join(" ")}`.trimEnd(), size: 16 },
      headerFill: "FF0070C0",
      headerFont: "FFFFFFFF",
      columns: [
        { header: "Código", width: 14.9, value: (row) => row.clientCode.trim() || "NUEVOS" },
        { header: "Nombre", width: 43, value: (row) => row.product },
        { header: "Marca", width: 19.4, value: (row) => row.brand },
        { header: "PPS", width: 16, value: (row) => num(row.publicPrice), format: PLAIN_MONEY },
        { header: `PPS +${pctLabel(pct)}%`, width: 16.1, value: (row) => plusPct(num(row.publicPrice), pct), format: PLAIN_MONEY },
        { header: "IVA", width: 6.1, value: (row) => num(row.vatRate) / 100, format: "0.0%" },
        { header: `PPS s/IVA +${pctLabel(pct)}`, width: 19, value: (row) => plusPct(num(row.pvcNoVat), pct), format: PLAIN_MONEY },
        { header: "Delivery", width: 13.6, value: (row) => num(row.freightNoVat), format: PLAIN_MONEY },
        { header: "PVA", width: 14 },
        { header: "PUNTOS", width: 9 },
        { header: "CPP", width: 9.4 },
        { header: "Dto", width: 11.9 },
        { header: "Descripción", width: 44.3, value: (row) => row.description, wide: true },
        { header: "Foto", width: 30.7, image: true },
        { header: "Stock", width: 8.6, value: (row) => row.stock ?? "" },
        { header: "Código unico", width: 21.7, value: (row) => row.model },
      ],
    };
  }
  if (client === "credicoop" || client === "massalin") {
    // Massalin usa las mismas columnas sin las del flete: su "Costo" es el PVC sin IVA completo.
    const withFreight = client === "credicoop";
    const today = new Date().toLocaleDateString("es-AR", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "America/Argentina/Buenos_Aires" });
    // "Costo" es el precio a Credicoop sin el flete; "Costo total" suma el flete (el PVC sin IVA).
    const cost = (row: ProposalRow) => round2(num(row.pvcNoVat) - (withFreight ? num(row.freightNoVat) : 0));
    const vatFactor = (row: ProposalRow) => 1 + num(row.vatRate) / 100;
    return {
      sheetName: "Cotización",
      firstColumn: 3,
      headerRow: 5,
      rowHeight: 120,
      title: { cell: "C1", text: [title, validity && `Vigencia: ${validity}`].filter(Boolean).join(" · ") || "Propuesta", size: 14 },
      headerFill: "FFDDEBF7",
      headerFont: "FF000000",
      columns: [
        { header: "Categoría", width: 20.7, value: (row) => row.category },
        { header: "Código", width: 10, value: (row) => { const code = row.clientCode.trim(); return /^\d+$/.test(code) ? Number(code) : code || "NUEVO"; } },
        { header: "Producto", width: 39.3, value: (row) => row.product },
        { header: "Descripcion", width: 39.3, value: (row) => row.description, wide: true },
        { header: "Precio Público", width: 17.1, value: (row) => num(row.publicPrice), format: MONEY_FORMAT },
        { header: "Costo", width: 13.7, value: cost, format: MONEY_FORMAT },
        { header: "IVA", width: 10.3, value: vatFactor, format: "0.000" },
        { header: "Costo con IVA", width: 16.4, value: (row) => round2(cost(row) * vatFactor(row)), format: MONEY_FORMAT },
        ...(withFreight
          ? [
              { header: "Flete", width: 14.3, value: (row: ProposalRow) => num(row.freightNoVat), format: MONEY_FORMAT },
              { header: "Flete + IVA", width: 14.1, value: (row: ProposalRow) => round2(num(row.freightNoVat) * 1.21), format: MONEY_FORMAT },
              { header: "Costo total", width: 14.3, value: (row: ProposalRow) => round2(cost(row) + num(row.freightNoVat)), format: MONEY_FORMAT },
            ]
          : []),
        { header: "Foto", width: 30, image: true },
      ],
      notes: [`Buenos Aires ${today}`],
    };
  }
  if (client === "santander") {
    // Formato del "Anexo I - Reemplazos y Nuevos" del catálogo Superclub: precio propuesto (el PVC) contra el
    // de la tienda oficial (el precio público) y la dispersión entre los dos. Origen, link de la tienda y el
    // producto al que reemplaza los completa el equipo.
    const SANTANDER_MONEY = '_-"$"\\ * #,##0_-;\\-"$"\\ * #,##0_-;_-"$"\\ * "-"??_-;_-@_-';
    const GRAY = "FFC0C0C0";
    const YELLOW_FILL = "FFFFFF00";
    const GREEN = "FFCCFFCC";
    const vat = (row: ProposalRow) => 1 + num(row.vatRate) / 100;
    const publicNoVat = (row: ProposalRow) => round2(num(row.publicPrice) / vat(row));
    return {
      sheetName: "Anexo I - Reemplazos y Nuevos",
      firstColumn: 2,
      headerRow: 2,
      rowHeight: 50.1,
      headerHeight: 45.75,
      headerFill: GRAY,
      headerFont: "FF000000",
      font: { name: "Calibri", size: 10, headerSize: 10 },
      columns: [
        { header: "CODIGO PROVEEDOR", width: 12, value: (row) => row.clientCode.trim() || "NUEVO" },
        { header: "PRODUCTO", width: 59.7, value: (row) => row.product },
        { header: "MARCA", width: 10.7, value: (row) => row.brand },
        { header: "SKU", width: 12.6, value: (row) => row.model },
        { header: "ORIGEN", width: 9.7 },
        { header: `PRECIO ${validity || title || "PROPUESTO"} SIN IVA`, width: 11.7, value: (row) => num(row.pvcNoVat), format: SANTANDER_MONEY, headerFill: YELLOW_FILL },
        { header: `PRECIO ${validity || title || "PROPUESTO"} CON IVA`, width: 11.7, value: (row) => num(row.price), format: SANTANDER_MONEY, headerFill: YELLOW_FILL },
        { header: "PRECIO CON IVA TIENDA OFICIAL (NO PROMOCIONAL)", width: 11.7, value: (row) => num(row.publicPrice), format: SANTANDER_MONEY, headerFill: GREEN },
        { header: "PRECIO SIN IVA TIENDA OFICIAL (NO PROMOCIONAL)", width: 11.7, value: publicNoVat, format: SANTANDER_MONEY, headerFill: GREEN },
        { header: "LINK TIENDA OFICIAL", width: 11.7, headerFill: GREEN },
        { header: "IMAGEN", width: 15.6, image: true },
        {
          header: "DISPERSION CONTRA PRECIO PROPUESTO",
          width: 15.6,
          value: (row) => { const store = publicNoVat(row); return store > 0 ? (num(row.pvcNoVat) - store) / store : 0; },
          format: "0.0%",
        },
        { header: "Código al que reemplaza", width: 12 },
        { header: "Descripción", width: 42.1, wide: true },
      ],
    };
  }
  if (client === "umiles") {
    // Planilla de "Nuevos productos Umiles": sin título ni fotos, precio de venta sin IVA y stock inicial.
    return {
      sheetName: (title || "Hoja1").replace(/[\\/?*[\]:]/g, " ").slice(0, 31),
      firstColumn: 1,
      headerRow: 1,
      rowHeight: 85.15,
      headerFill: "FF4E95D9",
      headerFont: "FFFFFFFF",
      font: { name: "Aptos Narrow", size: 11 },
      columns: [
        { header: "SKU", width: 11.6, value: (row) => row.clientCode.trim() || "NUEVO", fill: "FFD9D9D9" },
        { header: "PRODUCTO", width: 46.3, value: (row) => row.product },
        { header: "MODELO", width: 21.1, value: (row) => row.model },
        { header: "MARCA", width: 12.7, value: (row) => row.brand },
        { header: "CATEGORIA", width: 20.7, value: (row) => row.category },
        { header: "Precio de Venta ", width: 11.6, value: (row) => num(row.pvcNoVat), format: '"$"\\ #,##0', fill: "FFC1E5F5", bold: true },
        { header: "DESCRIPCIÓN", width: 68.1, value: (row) => row.description, wide: true },
        { header: "Stock Incial", width: 11.6, value: (row) => row.stock ?? "" },
      ],
    };
  }
  return null;
}

async function buildLayoutWorkbook(input: ProposalInput, layout: ClientLayout): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Direct Group";
  const sheet = workbook.addWorksheet(layout.sheetName, {
    views: [{ state: "frozen", ySplit: layout.headerRow, showGridLines: false }],
    pageSetup: { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 },
  });
  const first = layout.firstColumn;
  for (let col = 1; col < first; col++) sheet.getColumn(col).width = 4;
  layout.columns.forEach((column, index) => { sheet.getColumn(first + index).width = column.width; });

  if (layout.title) {
    const title = sheet.getCell(layout.title.cell);
    title.value = layout.title.text;
    title.font = { bold: true, size: layout.title.size };
  }
  const fontName = layout.font?.name;
  const dataSize = layout.font?.size;

  const header = sheet.getRow(layout.headerRow);
  header.height = layout.headerHeight ?? 30;
  layout.columns.forEach((column, index) => {
    const cell = header.getCell(first + index);
    cell.value = column.header;
    cell.font = { name: fontName, bold: true, size: layout.font?.headerSize ?? 11, color: { argb: layout.headerFont } };
    cell.fill = fill(column.headerFill ?? layout.headerFill);
    cell.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
    cell.border = THIN;
  });

  const rowPx = (layout.rowHeight * 96) / 72;
  const pad = 6;
  input.rows.forEach((item, index) => {
    const rowNumber = layout.headerRow + 1 + index;
    const row = sheet.getRow(rowNumber);
    row.height = layout.rowHeight;
    layout.columns.forEach((column, colIndex) => {
      const col = first + colIndex;
      const cell = row.getCell(col);
      if (column.value) cell.value = column.value(item);
      if (column.format) cell.numFmt = column.format;
      cell.alignment = { vertical: "middle", horizontal: column.wide ? "left" : "center", wrapText: true };
      cell.border = THIN;
      cell.font = dataSize
        ? { name: fontName, size: dataSize, bold: !!column.bold }
        : { size: column.wide ? 9 : 11, bold: colIndex === 0 };
      if (column.fill) cell.fill = fill(column.fill);
      const image = item.image;
      if (column.image && image && image.width > 0 && image.height > 0) {
        const colPx = columnPixels(column.width);
        const scale = Math.min((colPx - pad * 2) / image.width, (rowPx - pad * 2) / image.height);
        const width = Math.round(image.width * scale);
        const height = Math.round(image.height * scale);
        const imageId = workbook.addImage({ buffer: image.buffer as unknown as ExcelJS.Buffer, extension: image.extension });
        sheet.addImage(imageId, {
          tl: { col: col - 1 + (colPx - width) / 2 / colPx, row: rowNumber - 1 + (rowPx - height) / 2 / rowPx } as ExcelJS.Anchor,
          ext: { width, height },
          editAs: "oneCell",
        });
      }
    });
  });

  let noteRow = layout.headerRow + input.rows.length + 3;
  for (const note of layout.notes ?? []) {
    sheet.getCell(noteRow, 1).value = note;
    sheet.getCell(noteRow, 1).font = { size: 11 };
    noteRow += 2;
  }
  return Buffer.from(await workbook.xlsx.writeBuffer());
}
