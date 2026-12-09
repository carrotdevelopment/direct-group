import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import type Anthropic from "@anthropic-ai/sdk";
import { applyDiscount, proposeDescriptionMatches, readSheetRows, sheetPreview, toSupplierList, type PriceListExtraction } from "@/lib/price-list-ai";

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
  discount: 0,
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

  it("entiende el IVA escrito como texto (\"IVA 10.5%\")", () => {
    const withText = XLSX.utils.aoa_to_sheet([
      ["Lista"],
      ["Código", "Descripción", "Neto", "IVA", "PVP"],
      ["A10", "Tablet", 221687.65, "IVA 10.5%", 369999],
      ["B20", "Notebook", 1000, "IVA 21%", 2000],
      ["C30", "Otro", 1000, "sin dato", 2000],
    ]);
    expect(readSheetRows(withText, layout).map((row) => row.vatRate)).toEqual([10.5, 21, null]);
  });

  it("aplica el descuento general que dice la hoja al costo, no al PVP", () => {
    const [row] = readSheetRows(sheet(), { ...layout, discount: 25 });
    expect(row.costNoVat).toBe(16289.18);
    expect(row.publicPrice).toBe(49999);
    expect(applyDiscount(41097, 25)).toBe(30822.75);
    expect(applyDiscount(41097, 0)).toBe(41097);
    expect(applyDiscount(null, 25)).toBeNull();
  });

  it("el principio de la hoja va con número de fila y letra de columna", () => {
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, sheet(), "Lista");
    expect(sheetPreview(workbook)).toContain('3: A=PE-AF100 | B=Freidora 5 L | C=$ 21.718,91 | D=21% | E=49999');
  });

  it("arma la lista para el importador: sin costo no entra, sin IVA toma 21%, sin código queda para cruzar por descripción", () => {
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
    // Los avisos por fila van marcados en la fila: el importador los muestra solo para los productos que se cargan.
    expect(list.rows).toEqual([
      { sourceCode: "PE-AF100", description: "Freidora", costDg: 1000, vatRate: 21, publicPrice: 2500, vatAssumed: true, repeatedPrice: true },
      { sourceCode: "", description: "Combo verano", costDg: 500, vatRate: 21, publicPrice: 0 },
    ]);
    expect(list.period).toEqual({ month: 12, year: 2026, label: "12/2026" });
    expect(list.warnings).toEqual([]);
    expect(list.notes).toEqual(["Bonificación 10% por pago contado"]);
  });

  it("propone por descripción solo productos libres, de filas sin cruce y que existan", async () => {
    const list = {
      period: null,
      sheets: ["lista"],
      warnings: [],
      rows: [
        { sourceCode: "PE-AF100", description: "Freidora", costDg: 1000, vatRate: 21, publicPrice: 2500 },
        { sourceCode: "", description: "Mochila Elemental negra", costDg: 13403, vatRate: 21, publicPrice: 0 },
        { sourceCode: "X-99", description: "Mochila Smith", costDg: 9000, vatRate: 21, publicPrice: 0 },
        { sourceCode: "", description: "Botella térmica", costDg: 5000, vatRate: 21, publicPrice: 0 },
      ],
    };
    const products = [
      { code: "PE-AF100", supplierCode: "PE-AF100", name: "Freidora de aire" },
      { code: "OG-ELEM", supplierCode: "OG-ELEM", name: "Mochila Elemental" },
      { code: "OG-SMITH", supplierCode: "OG-SMITH", name: "Mochila Smith" },
    ];
    let prompt = "";
    // Claude responde: fila 1 → OG-ELEM (bien), fila 0 → ya cruzó por código, fila 3 → producto que no existe,
    // fila 2 → PE-AF100 (ya tomado por código).
    const reply = { matches: [{ row: 1, product: "OG-ELEM", quantityNote: "", unitsPerProduct: 1 }, { row: 0, product: "OG-SMITH", quantityNote: "", unitsPerProduct: 1 }, { row: 3, product: "NO-EXISTE", quantityNote: "", unitsPerProduct: 1 }, { row: 2, product: "PE-AF100", quantityNote: "pack de 2", unitsPerProduct: 0.5 }] };
    const client = {
      beta: {
        messages: {
          stream: (params: { messages: { content: { text?: string }[] }[] }) => {
            prompt = params.messages[0].content.map((block) => block.text ?? "").join(" / ");
            return { finalMessage: async () => ({ stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(reply) }], usage: { input_tokens: 10, output_tokens: 5 } }) };
          },
        },
      },
    } as unknown as Anthropic;
    const result = await proposeDescriptionMatches(list, products, client);
    expect(result.proposed).toBe(1);
    expect(list.rows.map((row) => (row as { proposedCode?: string }).proposedCode)).toEqual([undefined, "OG-ELEM", undefined, undefined]);
    expect(list.warnings).toEqual([]);
    expect(prompt).not.toContain("PE-AF100 | ");
    expect(prompt).toContain("1: Mochila Elemental negra");
    expect(prompt).toContain("2: X-99 | Mochila Smith");
  });

  it("cruzado por descripción con otra cantidad: el precio se lleva a la cantidad del producto", async () => {
    const list = {
      period: null,
      sheets: ["lista"],
      warnings: [] as string[],
      rows: [{ sourceCode: "", description: "Lagarde Malbec", costDg: 14876, vatRate: 21, publicPrice: 18000 }],
    };
    const products = [{ code: "8066030001", supplierCode: "8066030001", name: "Set x6 botellas Malbec Lagarde" }];
    const reply = { matches: [{ row: 0, product: "8066030001", quantityNote: "la lista es por botella y el producto es un set de 6", unitsPerProduct: 6 }] };
    const client = {
      beta: { messages: { stream: () => ({ finalMessage: async () => ({ stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(reply) }], usage: { input_tokens: 10, output_tokens: 5 } }) }) } },
    } as unknown as Anthropic;
    await proposeDescriptionMatches(list, products, client);
    expect(list.rows[0]).toMatchObject({ proposedCode: "8066030001", costDg: 89256, publicPrice: 108000 });
    expect(list.warnings[0]).toContain("precio × 6");
  });
});
