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

  it("Santander: precio propuesto contra el de la tienda oficial, con la dispersión", async () => {
    const sheet = await read(await buildProductProposalWorkbook({ client: "Santander", title: "", validity: "DIC26", rows: [{ ...row, clientCode: "", price: 75080.5 }] }));
    expect(sheet.name).toBe("Anexo I - Reemplazos y Nuevos");
    expect((sheet.getRow(2).values as unknown[]).slice(2, 10)).toEqual(["CODIGO PROVEEDOR", "PRODUCTO", "MARCA", "SKU", "ORIGEN", "PRECIO DIC26 SIN IVA", "PRECIO DIC26 CON IVA", "PRECIO CON IVA TIENDA OFICIAL (NO PROMOCIONAL)"]);
    const values = sheet.getRow(3).values as unknown[];
    expect(values.slice(2, 5)).toEqual(["NUEVO", "Escalera", "Marca"]);
    expect(values.slice(7, 11)).toEqual([62050, 75080.5, 76369.15, 63115]);
    expect(values[13]).toBeCloseTo((62050 - 63115) / 63115, 6);
  });

  it("Umiles: SKU, producto, modelo, marca, categoría, precio sin IVA, descripción y stock inicial", async () => {
    const sheet = await read(await buildProductProposalWorkbook({ client: "Umiles", title: "", validity: "", rows: [{ ...row, clientCode: "URB-401" }] }));
    expect(sheet.getRow(1).values).toEqual([, "SKU", "PRODUCTO", "MODELO", "MARCA", "CATEGORIA", "Precio de Venta ", "DESCRIPCIÓN", "Stock Incial"]);
    expect(sheet.getRow(2).values).toEqual([, "URB-401", "Escalera", "WV-02", "Marca", "Hogar", 62050, "Desc", 20]);
  });

  it("los demás clientes y Cotizar siguen con el formato general", async () => {
    const pampa = await read(await buildProductProposalWorkbook({ client: "Pampa", title: "", validity: "Dic", rows: [row] }));
    expect(pampa.getCell("A5").value).toBe("CÓDIGO");
    const quote = await read(await buildProductProposalWorkbook({ client: "Amex", title: "", validity: "", rows: [row], clientFormat: false }));
    expect(quote.getCell("A5").value).toBe("CÓDIGO");
  });
  it("Cotizar: con un formato elegido sale el de ese cliente aunque el destinatario tenga otro nombre", async () => {
    const { stock: _stock, ...noStock } = row;
    const sheet = await read(await buildProductProposalWorkbook({
      client: "Superclub Santander", layoutClient: "Umiles", title: "", validity: "", rows: [{ ...noStock, clientCode: "" }], clientFormat: true,
    }));
    expect(sheet.getRow(1).values).toEqual([, "SKU", "PRODUCTO", "MODELO", "MARCA", "CATEGORIA", "Precio de Venta ", "DESCRIPCIÓN", "Stock Incial"]);
    const values = sheet.getRow(2).values as unknown[];
    expect(values[1]).toBe("NUEVO");
    expect(values[8] ?? "").toBe("");
  });

  it("Cotizar sin formato: el general aunque el destinatario sea un cliente con formato propio", async () => {
    const sheet = await read(await buildProductProposalWorkbook({ client: "Amex", title: "", validity: "", rows: [row], clientFormat: false }));
    expect(sheet.getRow(5).values).toEqual([, "CÓDIGO", "Categoría", "Producto", "Modelo", "Marca", "PVB", "Descripción", "Imagen"]);
  });
});
