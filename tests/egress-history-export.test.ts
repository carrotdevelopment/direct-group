import { describe, expect, it } from "vitest";
import { displayDecimal, egressExportFileName, egressExportSheet } from "@/lib/egress-history-export";

const row = {
  cliente: "Pampa",
  tipoLabel: "Pasaje",
  codigo: "76-5030",
  desc: "Mochila",
  cant: "5",
  raw: { "ID egreso": "12", Destino: "Umiles" },
};

describe("exportación del historial de egresos", () => {
  it("respeta las columnas visibles, su orden y sus títulos", () => {
    const sheet = egressExportSheet([row], [
      { key: "tipo", label: "Tipo" },
      { key: "cant", label: "Cantidad" },
      { key: "ID egreso", label: "ID egreso" },
      { key: "Destino", label: "Destino" },
      { key: "No existe", label: "No existe" },
    ]);
    expect(sheet).toEqual([
      ["Tipo", "Cantidad", "ID egreso", "Destino", "No existe"],
      ["Pasaje", 5, "12", "Umiles", ""],
    ]);
  });

  it("la cantidad sale como número, y como texto si no lo es", () => {
    const columns = [{ key: "cant", label: "Cantidad" }];
    expect(egressExportSheet([{ ...row, cant: "abc" }], columns)[1]).toEqual(["abc"]);
    expect(egressExportSheet([{ ...row, cant: "" }], columns)[1]).toEqual([""]);
  });

  it("los importes con punto decimal salen como número; los enteros quedan como texto", () => {
    const columns = [{ key: "Amount", label: "Amount" }, { key: "CP", label: "CP" }];
    const amex = { ...row, raw: { ...row.raw, Amount: "64590.889", CP: "01702" } };
    expect(egressExportSheet([amex], columns)[1]).toEqual([64590.889, "01702"]);
    expect(egressExportSheet([{ ...row, raw: { ...row.raw, Amount: "921594.08" } }], columns)[1]).toEqual([921594.08, ""]);
  });

  it("junta las columnas (planilla) de lo migrado con las de lo cargado en la plataforma", () => {
    const columns = [{ key: "IdCliente", label: "IdCliente" }, { key: "Fecha pedido", label: "Fecha pedido" },
      { key: "IdCliente (planilla)", label: "IdCliente (planilla)" }, { key: "Fecha pedido (planilla)", label: "Fecha pedido (planilla)" }];
    const nuevo = { ...row, raw: { IdCliente: "C1", "Fecha pedido": "2026-11-17" } };
    const migrado = { ...row, raw: { "IdCliente (planilla)": "C2", "Fecha pedido": "2026-11-20", "Fecha pedido (planilla)": "2026-11-13" } };
    expect(egressExportSheet([nuevo, migrado], columns)).toEqual([
      ["IdCliente", "Fecha pedido", "Fecha pedido (planilla)"],
      ["C1", "2026-11-17", ""],
      ["C2", "2026-11-20", "2026-11-13"],
    ]);
  });

  it("en pantalla los importes con punto decimal se ven con coma", () => {
    expect(displayDecimal("64590.889")).toBe("64.590,889");
    expect(displayDecimal("921594.08")).toBe("921.594,08");
    expect(displayDecimal("01702")).toBe("01702");
    expect(displayDecimal("SYN158")).toBe("SYN158");
  });

  it("arma el nombre del archivo con el cliente y las fechas", () => {
    expect(egressExportFileName("Banco Macro / DG", "2026-10-01", "2026-10-31")).toBe("egresos-Banco-Macro-DG-2026-10-01-a-2026-10-31.xlsx");
  });
});
