import { describe, expect, it } from "vitest";
import { acceptsAttachment, kindLabel, needsAiReading } from "@/lib/supplier-list-reader";

describe("lector de listas recibidas", () => {
  it("acepta PDF y Excel, no imágenes ni Word", () => {
    expect(["Lista.PDF", "lista.xlsx", "lista.xls", "lista.xlsm"].every(acceptsAttachment)).toBe(true);
    expect(["foto.jpg", "carta.docx", "lista.csv"].some(acceptsAttachment)).toBe(false);
  });

  it("Rayovac en Excel sigue con su formato fijo; su PDF y los demás proveedores los lee Claude", () => {
    expect(needsAiReading("RAYOVAC", "Lista octubre.xlsx")).toBe(false);
    expect(needsAiReading("RAYOVAC", "Lista octubre.pdf")).toBe(true);
    expect(needsAiReading("VOLF", "Actualizado.xlsx")).toBe(true);
  });

  it("nombra el tipo de documento", () => {
    expect(kindLabel("factura")).toBe("Factura o comprobante");
    expect(kindLabel(null)).toBe("Documento");
  });
});
