import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { readSheetRows, sheetPreview, toSupplierList, type PriceListExtraction } from "@/lib/price-list-ai";

const layout = {
  sheet: "Lista",
  hasPrices: true,
  headerRow: 2,
  codeColumn: "A",
  descriptionColumn: "B",
  costColumn: "C",
  costIncludesVat: false,
  vatColumn: "D",
  fixedVatRate: null,
  publicPriceColumn: "E",
  publicPriceIncludesVat: true,
};

function sheet() {
  return XLSX.utils.aoa_to_sheet([
    ["LISTA DE PRECIOS DICIEMBRE 2026"],
    ["Código", "Descripción", "Neto", "IVA", "PVP"],
    ["PE-AF100", "Freidora 5 L", "$ 21.718,91", "21%", 49999],
    ["HELADERAS"],
    ["PE-HL200", "Heladera", 350000, 0.105, ""],
    ["", "", "", "", ""],
  ]);
}

describe("lector de listas con IA", () => {
  it("lee las filas de la hoja con la ubicación que dio Claude y saltea títulos de sección", () => {
    const rows = readSheetRows(sheet(), layout);
    expect(rows).toEqual([
      { code: "PE-AF100", description: "Freidora 5 L", costNoVat: 21718.91, vatRate: 21, publicPrice: 49999, note: "", sheet: "Lista", sourceRow: 3 },
      { code: "PE-HL200", description: "Heladera", costNoVat: 350000, vatRate: 10.5, publicPrice: null, note: "", sheet: "Lista", sourceRow: 5 },
    ]);
  });

  it("si el costo viene con IVA le saca la alícuota", () => {
    const [row] = readSheetRows(sheet(), { ...layout, costIncludesVat: true });
    expect(row.costNoVat).toBe(17949.51);
  });

  it("el principio de la hoja va con número de fila y letra de columna", () => {
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, sheet(), "Lista");
    expect(sheetPreview(workbook)).toContain('3: A=PE-AF100 | B=Freidora 5 L | C=$ 21.718,91 | D=21% | E=49999');
  });

  it("arma la lista para el importador: sin costo o sin código no entra, sin IVA toma 21%", () => {
    const extraction: PriceListExtraction = {
      fileName: "lista.pdf",
      kind: "lista_precios",
      supplier: "Peabody",
      period: { month: 12, year: 2026 },
      currency: "ARS",
      notes: ["Bonificación 10% por pago contado"],
      rows: [
        { code: "PE-AF100", description: "Freidora", costNoVat: 1000, vatRate: null, publicPrice: 2500, note: "" },
        { code: "PE-AF100", description: "Freidora", costNoVat: 1100, vatRate: 21, publicPrice: 2500, note: "" },
        { code: "PE-XX", description: "Sin precio", costNoVat: null, vatRate: 21, publicPrice: 2000, note: "" },
        { code: "", description: "Combo verano", costNoVat: 500, vatRate: 21, publicPrice: null, note: "" },
      ],
      warnings: [],
      usage: { inputTokens: 0, outputTokens: 0 },
    };
    const list = toSupplierList(extraction);
    expect(list.rows).toEqual([{ sourceCode: "PE-AF100", description: "Freidora", costDg: 1000, vatRate: 21, publicPrice: 2500 }]);
    expect(list.period).toEqual({ month: 12, year: 2026, label: "12/2026" });
    expect(list.warnings).toEqual([
      "Sin código en la lista (no se pueden cruzar): Combo verano.",
      "Sin precio de compra en la lista (no se cargan): PE-XX.",
      "La lista no dice el IVA; se toma 21%: PE-AF100.",
      "Repetidos en la lista con otro precio (se toma el primero): PE-AF100.",
      "Condición de la lista: Bonificación 10% por pago contado",
    ]);
  });
});
