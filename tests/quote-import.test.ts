import { describe, expect, it } from "vitest";
import { parseQuoteSheet, quoteItemsFromImport } from "@/lib/quote-import";
import type { QuoteCatalogProduct } from "@/lib/quote";

// Como la planilla de Banco de la Pampa: título arriba, una fila suelta y los títulos en la fila 3.
const sheet = [
  ["", "", "", "", "", "ENERO FEBRERO MARZO"],
  ["", "", "", "", "", "", "OK PROV"],
  ["", "Codigo Unico", "CÓDIGO", "stock", "canjes", "PRODUCTO", "PROVEEDOR", "CATEGORÍA", "Precio Público", "Precio Público +10%", "IVA", "PP s/IVA", "PP s/IVA +10%", "PVB", "Mark Up", "Costo DG sin iva", "FLETE DG"],
  ["", "gs146", "76-5006", 4, 1, "Set de organizadores de viaje GS146", "ARGENPROM", "VIAJE", "", 0, "", "", "", "", "", "", 9000],
  ["", 600101, "NUEVO", "", "", "Silla Playa 2 plazas Spinit (600101) Azul", "BARALDO", "AIRE LIBRE", "", 0, 1.21, 0, 0, 23000, 0, 38207, 23000],
  ["", "SM-R391", "NUEVO", "", "", "Galaxy Fit4", "CCAGRO", "TECNO", 74999, 82498.9, "", "", "", "", "", "", 23000],
  ["", "", "", "", "", "Set de 4 tablas multiuso", "", "BAZAR", "", 0, "", "", "", "", "", "", 23000],
  ["", "zz-999", "76-9999", "", "", "Producto que no está", "", "", "", 0, "", "", "", "", "", "", ""],
  ["", "GS146", "76-5006", "", "", "Repetido", "", "", "", 0],
  ["", "", "", "", "", "", ""],
];

const product = (code: string, name: string, costDg: number): QuoteCatalogProduct => ({
  code, name, brand: "", supplier: "", category: "", imageUrl: "", costDg, costDgDate: null, vatRate: 21, publicPrice: 0, freightNoVat: 5000,
});
const catalog = [product("gs146", "Organizadores", 7000), product("sm-r391", "Galaxy Fit4 Samsung", 50000)];

describe("importar planilla de cotización", () => {
  it("encuentra los títulos y lee las columnas por nombre", () => {
    const rows = parseQuoteSheet(sheet)!;
    expect(rows).toHaveLength(6);
    expect(rows[1]).toMatchObject({ row: 5, uniqueCode: "600101", clientCode: "NUEVO", publicPrice: null, costDg: 38207, freightNoVat: 23000, vatRate: 21, supplier: "BARALDO" });
    expect(parseQuoteSheet([["nada"], ["que ver"]])).toBeNull();
  });

  it("los de la base salen de Productos; NUEVO y los que no están entran fuera de la base", () => {
    const result = quoteItemsFromImport(parseQuoteSheet(sheet)!, catalog, 25);
    expect(result).toMatchObject({ fromCatalog: 2, newProducts: 3, notFound: ["zz-999"], skipped: 1 });
    const [gs146, silla, fit, tablas, missing] = result.items;
    // El flete de la planilla manda; sin costo en la planilla, el de Precios.
    expect(gs146).toMatchObject({ custom: false, uniqueCode: "gs146", costDg: 7000, freightNoVat: 9000, marginPct: 25 });
    expect(silla).toMatchObject({ custom: true, uniqueCode: "600101", product: "Silla Playa 2 plazas Spinit (600101) Azul", costDg: 38207, freightNoVat: 23000, category: "AIRE LIBRE" });
    // NUEVO para el cliente, pero el producto existe en la plataforma: se toma de Productos.
    expect(fit).toMatchObject({ custom: false, uniqueCode: "sm-r391", costDg: 50000, publicPrice: 74999 });
    expect(tablas).toMatchObject({ custom: true, uniqueCode: "", product: "Set de 4 tablas multiuso" });
    expect(missing).toMatchObject({ custom: true, uniqueCode: "zz-999" });
  });

  it("no repite productos que ya están en la cotización", () => {
    const result = quoteItemsFromImport(parseQuoteSheet(sheet)!, catalog, 25, new Set(["GS146"]));
    expect(result.items.some((item) => item.uniqueCode.toLowerCase() === "gs146")).toBe(false);
    expect(result.skipped).toBe(2);
  });
});
