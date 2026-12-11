import { describe, expect, it } from "vitest";
import { billingExportFileName, billingExportSheet, hasBillingExport } from "@/lib/egress-billing-export";

const base = { cliente: "", tipoLabel: "Canje", codigo: "", desc: "", cant: "1", fecha: "2026-11-20" };

describe("Excel de egresos con el formato de facturación", () => {
  it("solo Credicoop, Amex y Massalin tienen formato", () => {
    expect(hasBillingExport("Credicoop")).toBe(true);
    expect(hasBillingExport(" AMEX ")).toBe(true);
    expect(hasBillingExport("Massalin")).toBe(true);
    expect(hasBillingExport("Pampa")).toBe(false);
    expect(billingExportSheet("Pampa", [])).toBeNull();
  });

  it("Credicoop: títulos y orden de la planilla, con el teléfono 2 si falta el 1", () => {
    const sheet = billingExportSheet("Credicoop", [{
      ...base, codigo: "1234", desc: "Licuadora", cant: "2",
      raw: { IdRedencion: "998", Apellido_nombre: "Pérez Ana", Domicilio: "Calle 1", Codigo_postal: "0123",
        Localidad: "Rosario", Provincia: "Santa Fe", Telefono1: "", Telefono2: "341555" },
    }])!;
    expect(sheet[0]).toEqual(["ID", "NOMBRE Y APELLIDO", "DIRECCION", "CP", "CIUDAD", "PCIA", "SKU", "CANT", "FECHA", "DESC PRODUCTO", "CEL"]);
    expect(sheet[1]).toEqual(["998", "Pérez Ana", "Calle 1", "0123", "Rosario", "Santa Fe", "1234", 2, { t: "n", v: 46346, z: "dd/mm/yyyy" }, "Licuadora", "341555"]);
  });

  it("Amex: el teléfono queda vacío, los datos migrados salen de la columna (planilla) y el importe es el Amount", () => {
    const sheet = billingExportSheet("Amex", [{
      ...base, codigo: "OFED-1", desc: "Valija",
      raw: { "N° MR": "55", "N° Certificado": "C1", "Nombre y Apellido": "Ana", Direccion: "Calle 2", Email: "a@b.c",
        "Observaciones (planilla)": "timbre", Localidad: "CABA", CP: "1000", Amount: "733633.97575" },
    }])!;
    expect(sheet[0]).toEqual(["Fecha", "Descripcion", "Codigo", "N° cta MR", "N° Certificado", "Nombre y Apellido", "Domicilo", "Telefono", "mail", "Observaciones", "Localidad", "Cod Postal", "Importe"]);
    expect(sheet[1]).toEqual([{ t: "n", v: 46346, z: "dd/mm/yyyy" }, "Valija", "OFED-1", "55", "C1", "Ana", "Calle 2", "", "a@b.c", "timbre", "CABA", "1000", 733633.97575]);
  });

  it("Massalin: toma el seguimiento con el título mal codificado y el importe como número", () => {
    const sheet = billingExportSheet("Massalin", [{
      ...base, codigo: "REC-1", desc: "Mochila", cant: "1",
      raw: { "NÂº Seguimiento": "TRK9", "Tipo de operacion (planilla)": "Canje", Importe: "64590.889", DNI: "01234567" },
    }])!;
    expect(sheet[0]).toHaveLength(21);
    const cell = (label: string) => sheet[1][sheet[0].indexOf(label)];
    expect(cell("Nº Seguimiento")).toBe("TRK9");
    expect(cell("Tipo de operacion")).toBe("Canje");
    expect(cell("Importe")).toBe(64590.889);
    expect(cell("DNI")).toBe("01234567");
    expect(cell("Cantidad")).toBe(1);
    expect(cell("Ceco")).toBe("");
  });

  it("nombre del archivo", () => {
    expect(billingExportFileName("Massalin", "2026-11-01", "2026-11-30")).toBe("facturacion-Massalin-2026-11-01-a-2026-11-30.xlsx");
  });
});
