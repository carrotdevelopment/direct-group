import { describe, expect, it } from "vitest";
import { cleanQuoteItems, newQuoteItem, quoteLine, quoteTotals, type QuoteCatalogProduct } from "@/lib/quote";
import type { CostRate } from "@/lib/cost-structure-calculation";

const product: QuoteCatalogProduct = {
  code: "421000005", name: "Freidora", brand: "Smart Tek", supplier: "ACEGAME", category: "ELECTRO",
  imageUrl: "", costDg: 1000, costDgDate: null, vatRate: 21, publicPrice: 0, freightNoVat: 0,
};
const rate = (id: string, valuePct: number, appliesTo: CostRate["appliesTo"]): CostRate =>
  ({ id, rateName: id, rateKey: id, applies: true, valuePct, appliesTo, sortOrder: 0 });

describe("quoteLine", () => {
  it("por margen, sin tasas: el PVC deja el margen pedido", () => {
    const line = quoteLine(newQuoteItem(product, 20), []);
    expect(line.pvcNoVat).toBeCloseTo(1250, 1);
    expect(line.pvcWithVatResult).toBeCloseTo(1512.5, 1);
    expect(line.profitPct).toBeCloseTo(20, 1);
  });

  it("por margen, con tasas sobre el precio: sigue dejando el margen pedido", () => {
    const line = quoteLine(newQuoteItem(product, 30), [rate("iibb", 5, "PRECIO")]);
    expect(line.invalid).toBe(false);
    expect(line.profitPct).toBeCloseTo(30, 0);
  });

  it("por precio: calcula el margen desde el PVC con IVA", () => {
    const line = quoteLine({ ...newQuoteItem(product, 0), mode: "price", pvcWithVat: 1512.5 }, []);
    expect(line.pvcNoVat).toBeCloseTo(1250, 2);
    expect(line.profitPct).toBeCloseTo(20, 1);
  });

  it("los totales van por la cantidad", () => {
    const lines = [
      quoteLine({ ...newQuoteItem(product, 20), quantity: 2 }, []),
      quoteLine({ ...newQuoteItem({ ...product, code: "x", costDg: 500 }, 20), quantity: 1 }, []),
    ];
    const totals = quoteTotals(lines);
    expect(totals.totalNoVat).toBeCloseTo(3125, 0);
    expect(totals.profit).toBeCloseTo(625, 0);
    expect(totals.profitPct).toBeCloseTo(20, 1);
  });
});

describe("cleanQuoteItems", () => {
  it("descarta basura y completa valores", () => {
    const items = cleanQuoteItems([null, { uniqueCode: " A1 ", quantity: "3", mode: "price", pvcWithVat: "100" }, {}, "x"]);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ uniqueCode: "A1", quantity: 3, mode: "price", pvcWithVat: 100, vatRate: 21 });
    expect(cleanQuoteItems("nada")).toEqual([]);
  });
});
