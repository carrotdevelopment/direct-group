import { describe, expect, it } from "vitest";
import { isBigCostChange, listWideCostChange } from "@/lib/price-change";

describe("isBigCostChange", () => {
  it("marca un costo por unidad leído en lugar del costo por set de 6", () => {
    expect(isBigCostChange(4100, 24600)).toBe(true);
    expect(isBigCostChange(24600, 4100)).toBe(true);
  });

  it("no marca aumentos normales ni filas sin precio previo", () => {
    expect(isBigCostChange(26000, 24600)).toBe(false);
    expect(isBigCostChange(43560, 39600)).toBe(false);
    expect(isBigCostChange(4100, null)).toBe(false);
    expect(isBigCostChange(0, 24600)).toBe(false);
  });
});

describe("listWideCostChange", () => {
  const row = (costDg: number, base: number, baseDate = "2026-09-01") => ({ costDg, informedAt: "2026-12-01", base: { costDg: base, informedAt: baseDate } });

  it("avisa cuando toda la lista da +33% (descuento de lista sin aplicar)", () => {
    expect(listWideCostChange([row(133, 100), row(133, 100), row(132, 100), row(140, 100)])).toEqual({ change: 33, count: 4 });
  });

  it("no avisa por aumentos normales, pocos productos o precios viejos", () => {
    expect(listWideCostChange([row(105, 100), row(110, 100), row(104, 100), row(108, 100)])).toBeNull();
    expect(listWideCostChange([row(133, 100), row(133, 100)])).toBeNull();
    expect(listWideCostChange([row(300, 100, "2024-01-01"), row(300, 100, "2024-01-01"), row(300, 100, "2024-01-01"), row(300, 100, "2024-01-01")])).toBeNull();
  });
});
