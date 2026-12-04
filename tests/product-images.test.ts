import { describe, expect, it } from "vitest";
import { descriptionRowsFromSheet, downloadFileName, matchImageFiles, parseImageSize, previewDescriptions } from "@/lib/product-images";

const products = [
  { code: "421000005", name: "Freidora", supplierCode: "AF2050", imageUrl: "/api/uploads/products/a.jpg", description: "Vieja" },
  { code: "PE-AF605N", name: "Freidora Peabody", supplierCode: "", description: "" },
];

describe("parseImageSize", () => {
  it("entiende ancho x alto o un solo lado", () => {
    expect(parseImageSize("800x600")).toEqual({ width: 800, height: 600 });
    expect(parseImageSize("1000 × 1000")).toEqual({ width: 1000, height: 1000 });
    expect(parseImageSize("500")).toEqual({ width: 500, height: 500 });
    expect(parseImageSize("10x10")).toBeNull();
    expect(parseImageSize("abc")).toBeNull();
  });
});

describe("matchImageFiles", () => {
  it("une por código único, código proveedor y sufijos de copia", () => {
    const result = matchImageFiles(["421000005.jpg", "af2050_2.PNG", "pe-af605n (1).jpg", "otro.jpg"], products);
    expect(result.map((item) => [item.code, item.via, item.hasImage])).toEqual([
      ["421000005", "code", true],
      ["421000005", "supplierCode", true],
      ["PE-AF605N", "code", false],
      [null, null, false],
    ]);
  });
});

describe("descripciones", () => {
  it("lee con encabezado o sin él", () => {
    expect(descriptionRowsFromSheet([["Código único", "Producto", "Descripción"], ["A", "x", "desc"]])).toEqual([{ code: "A", description: "desc" }]);
    expect(descriptionRowsFromSheet([["A", "desc"], ["", "sin código"]])).toEqual([{ code: "A", description: "desc" }]);
  });

  it("marca nuevas, cambios, iguales y faltantes", () => {
    const preview = previewDescriptions(
      [{ code: "421000005", description: "Nueva" }, { code: "pe-af605n", description: "Primera" }, { code: "zzz", description: "x" }],
      products,
    );
    expect(preview.map((row) => row.status)).toEqual(["change", "new", "missing"]);
    expect(preview[1].code).toBe("PE-AF605N");
  });
});

it("downloadFileName limpia caracteres que rompen el nombre", () => {
  expect(downloadFileName("76/5205", "jpg")).toBe("76-5205.jpg");
});
