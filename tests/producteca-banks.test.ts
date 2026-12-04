import { describe, expect, it } from "vitest";
import { canjesByBank, productecaBank } from "@/lib/producteca-banks";
import { defaultStockColumns, stockExportSheet, withBankColumns } from "@/lib/stock-table";

describe("canjes de Producteca por banco", () => {
  it("reconoce el banco por el canal del archivo", () => {
    expect(productecaBank("Tienda BNA 1 - Cuenta 1")).toBe("canjesBna");
    expect(productecaBank("Tienda BNA 3 - Cuenta 3")).toBe("canjesBna");
    expect(productecaBank("Provincia compras")).toBe("canjesProvincia");
    expect(productecaBank("ICBC Store")).toBe("canjesIcbc");
    expect(productecaBank("Credicoop")).toBe("canjesCredicoop");
    expect(productecaBank("Banco Macro 1 - Cuenta 1")).toBeNull();
    expect(productecaBank(null)).toBeNull();
  });
  it("suma por código y banco, sin contar lo que no es de ninguno", () => {
    const result = canjesByBank([
      { code: "PROD-113", channel: "Tienda BNA 1 - Cuenta 1", quantity: 3 },
      { code: "prod-113", channel: "Tienda BNA 2 - Cuenta 2", quantity: 2 },
      { code: "PROD-113", channel: "ICBC Store", quantity: 1 },
      { code: "PROD-113", channel: "Banco Macro", quantity: 9 },
      { code: "PROD-1", channel: null, quantity: 4 },
    ]);
    expect(result.get("prod-113")).toEqual({ canjesBna: 5, canjesProvincia: 0, canjesIcbc: 1, canjesCredicoop: 0 });
    expect(result.has("prod-1")).toBe(false);
  });
  it("las columnas por banco van antes de la transacción total y solo en Producteca", () => {
    const producteca = defaultStockColumns("Producteca", false);
    const at = producteca.indexOf("totalTransactions");
    expect(producteca.slice(at - 4, at)).toEqual(["canjesBna", "canjesProvincia", "canjesIcbc", "canjesCredicoop"]);
    expect(defaultStockColumns("Pampa", false)).not.toContain("canjesBna");
    expect(withBankColumns(["egress", "totalTransactions"], "Producteca")).toEqual(["egress", "canjesBna", "canjesProvincia", "canjesIcbc", "canjesCredicoop", "totalTransactions"]);
    expect(withBankColumns(["egress", "canjesIcbc", "totalTransactions"], "Producteca")).toEqual(["egress", "canjesIcbc", "totalTransactions"]);
    expect(withBankColumns(["egress", "totalTransactions"], "Pampa")).toEqual(["egress", "totalTransactions"]);
    expect(stockExportSheet([], false, "Producteca")[0]).toContain("T. Credicoop");
    expect(stockExportSheet([], false, "Pampa")[0]).not.toContain("BNA");
  });
});
