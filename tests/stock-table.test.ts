import { describe, expect, it } from "vitest";
import { groupBySupplier, matchesFilters, nextSort, sortLines, stockCalc, stockExportFileName, stockExportSheet, sumColumn, type BalanceFilter, type StockRow, type TypeFilter } from "@/lib/stock-table";
import { mergeByProduct } from "@/lib/stock-table";

const base: StockRow = {
  id: "", vigente: true, clientCode: "", uniqueCode: "", product: "", supplier: "", category: "", totalOrder: 0, physicalIncome: 0,
  egress: 0, theoreticalStock: 0, realStock: 0, pendingDeliveries: 0, urbanoStock: null, urbanoDifference: null, totalTransactions: 0,
  firstIncomeDate: "", reportedStock: 0, validity: 0, transactionsPerDay: 0, stockDays: 0, packageSize: 1, costDgNoVat: 0, totalCost: 0,
  stockValue: 0, unitProfit: 0, salePrice: 0, hasStockData: true,
};
const line = (over: Partial<StockRow>) => {
  const row = { ...base, ...over };
  return { ...row, ...stockCalc(row, 2) };
};
const codes = (lines: { clientCode: string }[]) => lines.map((item) => item.clientCode).join(",");

const lines = [
  line({ clientCode: "10", supplier: "Zeta", theoreticalStock: 5, transactionsPerDay: 1, firstIncomeDate: "02/01/2026", type: "ESPECIAL" }),
  line({ clientCode: "9", supplier: "", theoreticalStock: 100, urbanoStock: 3, firstIncomeDate: "15/12/2025", type: "REGULAR" }),
  line({ clientCode: "A1", supplier: "alfa ", theoreticalStock: 20, transactionsPerDay: 0.5, urbanoStock: 8, vigente: false }),
  line({ clientCode: "11", supplier: "Alfa", theoreticalStock: 0 }),
];

describe("tabla de Stock", () => {
  it("ordena de mayor a menor, al revés y vuelve al orden original", () => {
    const desc = nextSort(null, "surplusShortage");
    expect(codes(sortLines(lines, desc))).toBe("9,11,A1,10");
    const asc = nextSort(desc, "surplusShortage");
    expect(codes(sortLines(lines, asc))).toBe("10,A1,11,9");
    expect(nextSort(asc, "surplusShortage")).toBeNull();
    expect(codes(sortLines(lines, null))).toBe("10,9,A1,11");
    expect(codes(sortLines(lines, nextSort(null, "clientCode")))).toBe("9,10,11,A1");
  });

  it("deja sin dato al final y ordena la fecha por fecha", () => {
    expect(codes(sortLines(lines, { key: "urbanoStock", direction: "asc" }))).toBe("9,A1,10,11");
    expect(codes(sortLines(lines, { key: "urbanoStock", direction: "desc" }))).toBe("A1,9,10,11");
    expect(codes(sortLines(lines, { key: "firstIncomeDate", direction: "asc" }))).toBe("9,10,A1,11");
  });

  it("agrupa por proveedor sin distinguir mayúsculas y sin proveedor al final", () => {
    expect(groupBySupplier(lines).map((group) => [group.supplier, codes(group.lines)])).toEqual([["alfa", "A1,11"], ["Zeta", "10"], ["", "9"]]);
  });

  it("filtra sobra/falta y regular/especial", () => {
    const only = (balance: BalanceFilter, type: TypeFilter) => codes(lines.filter((item) => matchesFilters(item, balance, type)));
    expect([only("falta", ""), only("sobra", ""), only("", "ESPECIAL"), only("", "REGULAR"), only("", "SIN")]).toEqual(["10,A1", "9", "10", "9", "A1,11"]);
  });

  it("arma el Excel con lo que se ve", () => {
    const sheet = stockExportSheet(lines, true);
    const at = (row: number, label: string) => sheet[row][sheet[0].indexOf(label)];
    expect([at(1, "Sobra/Falta"), at(1, "Stk. Urbano"), at(1, "Tipo"), at(3, "Tipo"), at(3, "Vigente")]).toEqual([-55, "", "Especial", "Sin clasificar", "No"]);
    expect(stockExportSheet(lines, false)[0]).not.toContain("Tipo");
    expect(stockExportFileName("Credicoop", new Date(2026, 10, 4))).toBe("stock-Credicoop-2026-11-04.xlsx");
  });
});

describe("sumColumn", () => {
  it("suma solo las filas con dato", () => {
    const some = [line({ reportedStock: 5 }), line({ reportedStock: null }), line({ reportedStock: -2 })];
    expect(sumColumn(some, "reportedStock")).toBe(3);
    expect(sumColumn(some, "urbanoStock")).toBeNull();
  });
});

describe("hasLeftoverStock", () => {
  it("un no vigente se muestra si tiene stock en la plataforma o en Urbano", async () => {
    const { hasLeftoverStock } = await import("@/lib/stock-table");
    expect(hasLeftoverStock({ theoreticalStock: 0, realStock: 0, urbanoStock: 0 })).toBe(false);
    expect(hasLeftoverStock({ theoreticalStock: 0, realStock: 0, urbanoStock: null })).toBe(false);
    expect(hasLeftoverStock({ theoreticalStock: 3, realStock: 0, urbanoStock: 0 })).toBe(true);
    expect(hasLeftoverStock({ theoreticalStock: 0, realStock: 0, urbanoStock: 12 })).toBe(true);
  });
});

describe("agrupar por producto", () => {
  const base = {
    type: null, product: "Lámpara", supplier: "Gadnic", category: "Hogar", totalOrder: 0, physicalIncome: 0, egress: 0,
    theoreticalStock: 0, realStock: 0, pendingDeliveries: 0, urbanoStock: null, urbanoDifference: null, totalTransactions: 0,
    firstIncomeDate: "", reportedStock: null, validity: 0, transactionsPerDay: 0, stockDays: 0, packageSize: 1, costDgNoVat: 0,
    totalCost: 0, stockValue: 0, unitProfit: 0, salePrice: 0, hasStockData: true,
  };
  it("junta los códigos del mismo código único y suma sus cantidades", () => {
    const rows = [
      { ...base, id: "a", vigente: false, clientCode: "4700", uniqueCode: "LUNA039V", physicalIncome: 10, egress: 8, realStock: 2, theoreticalStock: 2, urbanoStock: 0, urbanoDifference: -2, firstIncomeDate: "15/10/2026", costDgNoVat: 90 },
      { ...base, id: "b", vigente: true, clientCode: "4871", uniqueCode: "luna039v", physicalIncome: 10, egress: 10, urbanoStock: 16, urbanoDifference: 16, reportedStock: 5, firstIncomeDate: "01/11/2026", costDgNoVat: 100, transactionsPerDay: 0.5 },
      { ...base, id: "c", vigente: true, clientCode: "5000", uniqueCode: "OTRO", realStock: 3 },
    ];
    const merged = mergeByProduct(rows);
    expect(merged).toHaveLength(2);
    expect(merged[0]).toMatchObject({
      id: "producto:luna039v", vigente: true, clientCode: "4871 · 4700", mergedCodes: ["4871", "4700"],
      physicalIncome: 20, egress: 18, realStock: 2, urbanoStock: 16, urbanoDifference: 14, reportedStock: 5,
      firstIncomeDate: "15/10/2026", costDgNoVat: 100, stockDays: 4,
    });
    expect(merged[1]).toBe(rows[2]);
  });
});
