import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { buildProductProposalWorkbook, type ProposalRow } from "@/lib/product-proposal-excel";

const row: ProposalRow = {
  clientCode: "4418", category: "Hogar", product: "Escalera", model: "WV-02", brand: "Marca", price: 0, description: "Desc",
  publicPrice: 76369.15, vatRate: 21, freightNoVat: 13500, pvcNoVat: 62050, stock: 20,
};

async function read(buffer: Buffer) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as unknown as ExcelJS.Buffer);
  return workbook.worksheets[0];
}

describe("propuesta con el formato de cada cliente", () => {
  it("Credicoop: costo sin flete, costo con IVA, flete + IVA y costo total", async () => {
    const sheet = await read(await buildProductProposalWorkbook({ client: "Credicoop", title: "Especial Verano", validity: "", rows: [row] }));
    expect(sheet.getRow(5).values).toEqual([, , , "Categoría", "Código", "Producto", "Descripcion", "Precio Público", "Costo", "IVA", "Costo con IVA", "Flete", "Flete + IVA", "Costo total", "Foto"]);
    expect(sheet.getRow(6).values).toEqual([, , , "Hogar", 4418, "Escalera", "Desc", 76369.15, 48550, 1.21, 58745.5, 13500, 16335, 62050]);
    expect(sheet.getCell("C1").value).toBe("Especial Verano");
  });

  it("Amex: PPS y PVC s/IVA con el porcentaje del período; lo que completa Amex queda vacío", async () => {
    const sheet = await read(await buildProductProposalWorkbook({ client: "Amex", title: "Dic-Ene-Feb", validity: "", rows: [{ ...row, clientCode: "" }], amexPct: 4 }));
    expect(sheet.getCell("C5").value).toBe(" American Express - Propuesta Dic-Ene-Feb");
    expect(sheet.getRow(6).values).toEqual([, , "Código", "Nombre", "Marca", "PPS", "PPS +4%", "IVA", "PPS s/IVA +4", "Delivery", "PVA", "PUNTOS", "CPP", "Dto", "Descripción", "Foto", "Stock", "Código unico"]);
    const values = sheet.getRow(7).values as unknown[];
    expect(values.slice(2, 10)).toEqual(["NUEVOS", "Escalera", "Marca", 76369.15, 79423.92, 0.21, 64532, 13500]);
    expect(values[16]).toBe(20);
    expect(values[17]).toBe("WV-02");
  });

  it("Massalin: las columnas de Credicoop sin el flete, con el PVC sin IVA como costo", async () => {
    const sheet = await read(await buildProductProposalWorkbook({ client: "Massalin", title: "", validity: "", rows: [{ ...row, clientCode: "REC-1" }] }));
    expect(sheet.getRow(5).values).toEqual([, , , "Categoría", "Código", "Producto", "Descripcion", "Precio Público", "Costo", "IVA", "Costo con IVA", "Foto"]);
    expect(sheet.getRow(6).values).toEqual([, , , "Hogar", "REC-1", "Escalera", "Desc", 76369.15, 62050, 1.21, 75080.5]);
  });

  it("los demás clientes y Cotizar siguen con el formato general", async () => {
    const pampa = await read(await buildProductProposalWorkbook({ client: "Pampa", title: "", validity: "Dic", rows: [row] }));
    expect(pampa.getCell("A5").value).toBe("CÓDIGO");
    const quote = await read(await buildProductProposalWorkbook({ client: "Amex", title: "", validity: "", rows: [row], clientFormat: false }));
    expect(quote.getCell("A5").value).toBe("CÓDIGO");
  });
});
