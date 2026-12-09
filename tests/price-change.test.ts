import { describe, expect, it } from "vitest";
import { isBigCostChange } from "@/lib/price-change";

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
