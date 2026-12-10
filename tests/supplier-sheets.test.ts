import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { sheetContentHash } from "@/lib/supplier-sheets";
import { readSupplierPriceList, supplierPriceFormat } from "@/lib/supplier-price-list";

function bidcomSheet(cost: number) {
  const sheet = XLSX.utils.aoa_to_sheet([
    ["", "", "", "", "", "", "", "", "", "", "Vigencia", "10/12/2026"],
    ["Imagen", "Codigo", "Categoría", "Marca", "Titulo", "Garantía", "PVP", "Costo Sin IVA", "IVA", "Costo Final CONTADO", "Costo Final Plazo 30-60 dias"],
    ["", "ANTIFAZ3", "Viaje", "Gadnic", "Almohada de cuello", 12, 24999, cost, 0.21, cost * 1.21, cost * 1.21 * 1.045],
    [],
    ["", "REPOS001", "Hogar", "Gadnic", "Repostero", 12, 28999, 19552.44211421084, 0.105, 21605.45, 22577.6],
  ]);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheet, "Lista GADNIC");
  return XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer;
}

describe("planilla de Google de BIDCOM", () => {
  it("toma el costo contado sin IVA, el IVA de la fila y el PVP", () => {
    const list = readSupplierPriceList(bidcomSheet(14248.50384724993), supplierPriceFormat("BIDCOM")!);
    expect(list.rows).toEqual([
      { sourceCode: "ANTIFAZ3", description: "Almohada de cuello", costDg: 14248.5, vatRate: 21, publicPrice: 24999 },
      { sourceCode: "REPOS001", description: "Repostero", costDg: 19552.44, vatRate: 10.5, publicPrice: 28999 },
    ]);
  });

  it("reconoce que es la misma planilla aunque el archivo bajado cambie, y no si cambia un precio", () => {
    expect(sheetContentHash(bidcomSheet(1000))).toBe(sheetContentHash(bidcomSheet(1000)));
    expect(sheetContentHash(bidcomSheet(1000))).not.toBe(sheetContentHash(bidcomSheet(1001)));
  });
});
