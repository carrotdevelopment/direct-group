import { describe, expect, it } from "vitest";
import { cleanQuoteItems, defaultAdjustmentPct, newCustomQuoteItem, newQuoteItem, quoteLine, quoteTotals, type QuoteCatalogProduct } from "@/lib/quote";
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

  it("el incremento o descuento mueve el PVC base y el margen que queda se recalcula", () => {
    const up = quoteLine({ ...newQuoteItem(product, 20), adjustmentPct: 10 }, []);
    expect(up.basePvcNoVat).toBeCloseTo(1250, 1);
    expect(up.pvcNoVat).toBeCloseTo(1375, 1);
    expect(up.profitPct).toBeCloseTo((375 / 1375) * 100, 1);
    const down = quoteLine({ ...newQuoteItem(product, 20), adjustmentPct: -20 }, []);
    expect(down.pvcNoVat).toBeCloseTo(1000, 1);
    expect(down.profitPct).toBeCloseTo(0, 1);
  });

  it("un producto fuera de la base se cotiza con el costo escrito a mano", () => {
    const line = quoteLine({ ...newCustomQuoteItem(20), product: "Mate", costDg: 800 }, []);
    expect(line.custom).toBe(true);
    expect(line.pvcNoVat).toBeCloseTo(1000, 1);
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

describe("precio de Pampa (como su planilla)", () => {
  it("PVB = PP s/IVA +10%, menos 10% de descuento, más el flete", () => {
    // Auriculares TAH4209BK/00 de la planilla Enero Febrero Marzo: PP 74.999, costo 48.700,65, flete 23.000.
    const item = { ...newQuoteItem({ ...product, publicPrice: 74999, costDg: 48700.65, freightNoVat: 23000 }, 30, 10) };
    const line = quoteLine(item, [], { pampa: true });
    expect(line.publicPricePlus).toBeCloseTo(82498.9, 1);
    expect(line.publicPriceNoVat).toBeCloseTo(61982.64, 1);
    expect(line.publicPriceNoVatPlus).toBeCloseTo(68180.9, 1);
    expect(line.pvcNoVat).toBeCloseTo(84362.81, 1);
    expect(line.markUp).toBeCloseTo(1.27, 2);
    // Sin tasas, la ganancia es PVB menos costo y flete; el margen objetivo no se usa.
    expect(line.profit).toBeCloseTo(84362.81 - 48700.65 - 23000, 0);
  });
});

describe("defaultAdjustmentPct", () => {
  it("a Pampa se le cotiza siempre +10%; al resto, sin incremento", () => {
    expect(defaultAdjustmentPct("", "Pampa")).toBe(10);
    expect(defaultAdjustmentPct("Banco de la Pampa", "")).toBe(10);
    expect(defaultAdjustmentPct("Credicoop", "Credicoop")).toBe(0);
    expect(newQuoteItem(product, 20, defaultAdjustmentPct("Pampa")).adjustmentPct).toBe(10);
  });
});

describe("cleanQuoteItems", () => {
  it("descarta basura y completa valores", () => {
    const items = cleanQuoteItems([null, { uniqueCode: " A1 ", quantity: "3", adjustmentPct: "-5" }, {}, "x", { custom: true, product: " Mate ", costDg: "800" }, { custom: true, product: "" }]);
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({ uniqueCode: "A1", quantity: 3, adjustmentPct: -5, vatRate: 21, custom: false });
    expect(items[1]).toMatchObject({ uniqueCode: "", product: "Mate", costDg: 800, custom: true });
    expect(cleanQuoteItems("nada")).toEqual([]);
  });
});
