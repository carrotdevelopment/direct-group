import { describe, expect, it } from "vitest";
import { parseInformado, parseInformadoInput, resolveInformado } from "@/lib/stock-informado";
import { stockCalc, type StockRow } from "@/lib/stock-table";

describe("stock informado", () => {
  it("sin informar queda vacío, salvo los clientes que informan el ingreso físico", () => {
    expect(resolveInformado("Pampa", undefined, 50)).toBeNull();
    expect(resolveInformado(" UMILES", undefined, 50)).toBe(50);
    expect(resolveInformado("Pampa", { quantity: 0, overIncome: false }, 50)).toBe(0);
    expect(resolveInformado("Santander", { quantity: -16, overIncome: true }, 50)).toBe(34);
    expect(resolveInformado("Santander", { quantity: 20, overIncome: false }, 50)).toBe(20);
    expect(resolveInformado("Santander", { quantity: null, overIncome: false }, 50)).toBe(50);
  });
  it("lee enteros y vacíos, y no adivina", () => {
    expect(["31", "", null, "abc", "1.000", undefined].map(parseInformado)).toEqual([31, null, null, undefined, undefined, undefined]);
  });
  it("la celda acepta un número, una cuenta o un movimiento sobre lo que hay", () => {
    expect(parseInformadoInput("58", 73)).toEqual({ value: 58, detail: "58" });
    expect(parseInformadoInput("73-15", 73)).toEqual({ value: 58, detail: "73 - 15" });
    expect(parseInformadoInput("10 + 63", null)).toEqual({ value: 73, detail: "10 + 63" });
    expect(parseInformadoInput("-15", 73)).toEqual({ value: 58, detail: "73 - 15" });
    expect(parseInformadoInput("+6", 58)).toEqual({ value: 64, detail: "58 + 6" });
    expect(parseInformadoInput("−15", 73)).toEqual({ value: 58, detail: "73 - 15" });
    expect(parseInformadoInput("+6", null)).toEqual({ value: 6, detail: "0 + 6" });
    expect(parseInformadoInput("", 73)).toEqual({ value: null, detail: "Borrado" });
  });
  it("no adivina ni deja el informado en negativo", () => {
    expect(parseInformadoInput("abc", 5)).toHaveProperty("error");
    expect(parseInformadoInput("1.000", 5)).toHaveProperty("error");
    expect(parseInformadoInput("73*2", 5)).toHaveProperty("error");
    expect(parseInformadoInput("-15", 10)).toEqual({ error: "Queda en -5: el stock informado no puede ser negativo." });
  });
  it("sin informado no calcula disponible ni ajuste", () => {
    const row = { reportedStock: null, totalTransactions: 24, realStock: -4, transactionsPerDay: 0, theoreticalStock: 16, packageSize: 1 } as StockRow;
    expect(stockCalc(row, 2)).toMatchObject({ webAvailable: null, adjustment: null });
    expect(stockCalc({ ...row, reportedStock: 31 }, 2)).toMatchObject({ webAvailable: 7, adjustment: -11 });
  });
});

describe("marca del último cambio del informado", async () => {
  const { informadoMoveText } = await import("@/lib/stock-informado");
  it("muestra cuánto se movió, la primera carga o si se borró", () => {
    expect(informadoMoveText({ before: 73, after: 58 })).toEqual({ short: "-15", diff: -15, change: "73 → 58" });
    expect(informadoMoveText({ before: 58, after: 64 })).toEqual({ short: "+6", diff: 6, change: "58 → 64" });
    expect(informadoMoveText({ before: null, after: 20 })).toEqual({ short: "+20", diff: 20, change: "primera carga: 20" });
    expect(informadoMoveText({ before: 20, after: null })).toEqual({ short: "borrado", diff: null, change: "20 → vacío" });
  });
});
