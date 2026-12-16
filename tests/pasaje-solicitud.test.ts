import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { markDuplicates, parseSolicitudSheet, resolveSolicitud, shipperCodeOptions, autofillGridRow, gridCodeOptions, gridProductMismatch, type GridContext, type ClientCodeRecord, type ShipperRecord } from "@/lib/pasaje-solicitud";

const header = ["FECHA", "SH", "SKU VIEJO", "DESCRIPCION", "CANT ", "", "SH", "SKU NUEVO", "DESCRIPCION", "CANT", "", "COSTO $"];
const sheet = [
  ["", "Solicitud de pasaje de Stock"],
  ["ORIGEN", "", "", "", "", "", "DESTINO"],
  header,
  [46296, 1315, "75-5030", "Cortador de vegetales (30433)", 30, "", 1315, "76-5030", "Cortador de vegetales (30433)", 30, "", ""],
  ["", "", "", "", "", "", "", "", "", "", "", ""],
  [46296, 1247, "imp-2026", "Set de organizadores de viaje GS146", 50, "", 1315, "76-5006", "Set de organizadores de viaje GS146", 50],
];

const shippers: ShipperRecord[] = [
  { code: "1315", name: "BCO LA PAMPA", clients: ["Pampa"], active: true },
  { code: "1247", name: "CREDICOOP", clients: ["Credicoop"], active: true },
  { code: "3102", name: "UMILES/MACRO", clients: ["Umiles", "Macro"], active: true },
  { code: "1258", name: "AMEX", clients: ["Amex"], active: true },
];
const code = (client: string, clientCode: string, uniqueCode: string, active = true, voided = false): ClientCodeRecord => ({ client, clientCode, uniqueCode, active, voided });
const codes = [
  code("Pampa", "75-5030", "30433", false),
  code("Pampa", "76-5030", "30433"),
  code("Importados", "IMP-2026", "gs146", false),
  code("Pampa", "76-5006", "gs146"),
  code("Umiles", "URB-294", "hb1002-ar"),
  code("Pampa", "76-5018", "hb1002-ar"),
  code("Pampa", "76-5017", "kymq-45a"),
  code("Amex", "DG99-3105", "hfej415", false),
  code("Pampa", "76-5060", "hfej415", false),
  code("Pampa", "76-5099", "otro-sku"),
  code("Amex", "DG99-3184", "to4500-ar", false),
  code("Pampa", "76-5026", "to4500-ar"),
];
// Pasaje entre dos clientes: Amex (código que se da de baja) → Pampa.
const row = (overrides: Partial<ReturnType<typeof parseSolicitudSheet>[number]>) => ({
  row: 10, requestDate: "2026-10-01", fromShipper: "1258", fromClientCode: "DG99-3184", fromDescription: "", fromQuantity: 5,
  toShipper: "1315", toClientCode: "76-5026", toDescription: "", toQuantity: 5, ...overrides,
});
// Las fechas de los ejemplos son de octubre de 2026: se fija "hoy" para que el control de fecha no dependa del día.
beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-10-02T12:00:00Z")); });
afterAll(() => { vi.useRealTimers(); });
const sameClientRow = { fromShipper: "1315", fromClientCode: "75-5030", toShipper: "1315", toClientCode: "76-5030" };

describe("lectura de la solicitud de pasaje a Urbano", () => {
  it("encuentra los títulos, toma cada columna por su título y numera las filas como en Excel", () => {
    const rows = parseSolicitudSheet(sheet, 3);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual({
      row: 6, requestDate: "2026-10-01", fromShipper: "1315", fromClientCode: "75-5030", fromDescription: "Cortador de vegetales (30433)",
      fromQuantity: 30, toShipper: "1315", toClientCode: "76-5030", toDescription: "Cortador de vegetales (30433)", toQuantity: 30,
    });
    expect(rows[1]).toMatchObject({ row: 8, fromShipper: "1247", fromClientCode: "imp-2026", toClientCode: "76-5006", fromQuantity: 50 });
  });

  it("sin la fila de títulos avisa en vez de leer cualquier cosa", () => {
    expect(() => parseSolicitudSheet([["a", "b"], [1, 2]])).toThrow("SKU VIEJO");
  });
});

describe("resolución de cada pasaje", () => {
  it("el shipper da el cliente y el origen puede ser un código que se da de baja", () => {
    const [result] = resolveSolicitud([row({})], codes, shippers);
    expect(result).toMatchObject({ status: "ok", fromClient: "Amex", toClient: "Pampa", uniqueCode: "to4500-ar", quantity: 5, messages: [] });
  });

  it("si el código es de otro cliente que el del shipper, usa el dueño del código y deja aviso", () => {
    const [result] = resolveSolicitud([row({ fromShipper: "1247", fromClientCode: "imp-2026", toClientCode: "76-5006" })], codes, shippers);
    expect(result.status).toBe("warning");
    expect(result.fromClient).toBe("Importados");
    expect(result.messages.join(" ")).toContain("CREDICOOP");
  });

  it("un shipper con dos clientes elige por el código", () => {
    const [result] = resolveSolicitud([row({ fromShipper: "3102", fromClientCode: "URB-294", toClientCode: "76-5018" })], codes, shippers);
    expect(result).toMatchObject({ status: "ok", fromClient: "Umiles", toClient: "Pampa" });
  });

  it("marca como error un código inexistente, un destino no vigente y productos distintos", () => {
    const [missing, inactive, different] = resolveSolicitud([
      row({ fromShipper: "1258", fromClientCode: "OFED-6247", toClientCode: "76-5030" }),
      row({ fromShipper: "1258", fromClientCode: "DG99-3105", toClientCode: "76-5060" }),
      row({ toClientCode: "76-5099" }),
    ], codes, shippers);
    expect(missing).toMatchObject({ status: "error", fromClient: null });
    expect(missing.messages[0]).toContain("OFED-6247");
    expect(inactive.messages.join(" ")).toContain("no está vigente");
    expect(different.messages.join(" ")).toContain("no son el mismo producto");
  });

  it("marca como error una fecha de solicitud mal tipeada (otro año) o muy en el futuro", () => {
    const [typo, future, ok] = resolveSolicitud([row({ requestDate: "2001-12-01" }), row({ requestDate: "2026-12-15" }), row({})], codes, shippers);
    expect(typo.status).toBe("error");
    expect(typo.messages.join(" ")).toContain("01/12/2001");
    expect(future.status).toBe("error");
    expect(ok.status).not.toBe("error");
  });

  it("productos distintos se cargan solo confirmando el cambio de producto con motivo", () => {
    const [unconfirmed, shortReason, confirmed] = resolveSolicitud([
      row({ toClientCode: "76-5099" }),
      row({ toClientCode: "76-5099", productChangeReason: "ok" }),
      row({ toClientCode: "76-5099", productChangeReason: "Aprobado por el banco con otro código" }),
    ], codes, shippers);
    expect(unconfirmed.status).toBe("error");
    expect(unconfirmed.productChange).toMatchObject({ confirmed: false });
    expect(shortReason.status).toBe("error");
    expect(confirmed.status).toBe("warning");
    expect(confirmed.productChange).toMatchObject({ confirmed: true });
    expect(confirmed.messages.join(" ")).toContain("Cambio de producto confirmado");
    expect(confirmed.messages.join(" ")).toContain("Aprobado por el banco con otro código");
    // El pasaje queda con el código único del origen: es lo que egresa.
    expect(confirmed.uniqueCode).toBe(unconfirmed.uniqueCode);
  });

  it("avisa si la cantidad del origen y la del destino no coinciden, y exige cantidad positiva", () => {
    const [mismatch, zero] = resolveSolicitud([row({ toQuantity: 4 }), row({ fromQuantity: 0, toQuantity: 0 })], codes, shippers);
    expect(mismatch).toMatchObject({ status: "warning", quantity: 5 });
    expect(zero.status).toBe("error");
  });

  it("un shipper que no está en la tabla no bloquea: se usa el código y queda aviso", () => {
    const [result] = resolveSolicitud([row({ fromShipper: "9999" })], codes, shippers);
    expect(result).toMatchObject({ status: "warning", fromClient: "Amex" });
  });
});

describe("cambios de código del mismo cliente y duplicados", () => {
  // Credicoop no hace pasajes a sí mismo: con dos códigos del mismo producto es un cambio de código.
  const credicoopCodes = [...codes, code("Credicoop", "CRE-1", "cre-sku", false), code("Credicoop", "CRE-2", "cre-sku")];
  const credicoopRow = { fromShipper: "1247", fromClientCode: "CRE-1", toShipper: "1247", toClientCode: "CRE-2" };

  it("un pasaje dentro del mismo cliente es un cambio de código y no se carga acá", () => {
    const [result] = resolveSolicitud([row(credicoopRow)], credicoopCodes, shippers);
    expect(result.status).toBe("excluded");
    expect(result.messages[0]).toContain("Cambio de código del mismo cliente (Credicoop)");
  });

  it("Pampa puede hacer un pasaje hacia el mismo cliente, con otro código cliente", () => {
    const [result] = resolveSolicitud([row(sameClientRow)], codes, shippers);
    expect(result.status).not.toBe("excluded");
    expect(result.status).not.toBe("error");
    expect(result.fromClient).toBe("Pampa");
    expect(result.toClient).toBe("Pampa");
  });

  it("Amex puede hacer un pasaje hacia el mismo cliente, con otro código cliente", () => {
    const amexCodes = [...codes, code("Amex", "DG99-1", "amex-sku", false), code("Amex", "OFED-1", "amex-sku")];
    const [result] = resolveSolicitud([row({ fromShipper: "1258", fromClientCode: "DG99-1", toShipper: "1258", toClientCode: "OFED-1" })], amexCodes, shippers);
    expect(result.status).not.toBe("excluded");
    expect(result.status).not.toBe("error");
    expect(result.toClient).toBe("Amex");
  });

  it("aun en Pampa y Amex, el mismo código cliente de origen y destino es un error", () => {
    const [result] = resolveSolicitud([row({ ...sameClientRow, fromClientCode: "76-5030", toClientCode: "76-5030" })], codes, shippers);
    expect(result.status).toBe("error");
    expect(result.messages.join(" ")).toContain("mismo código cliente");
  });

  it("un pasaje del mismo cliente con cantidad inválida sigue siendo un error", () => {
    const [result] = resolveSolicitud([row({ ...sameClientRow, fromQuantity: 0, toQuantity: 0 })], codes, shippers);
    expect(result.status).toBe("error");
  });

  it("marca como cargada una fila igual a un pasaje existente no rechazado, y avisa repetidas en el archivo", () => {
    const resolved = resolveSolicitud([
      row({ row: 10, fromShipper: "3102", fromClientCode: "URB-294", toClientCode: "76-5018" }),
      row({ row: 11, fromShipper: "3102", fromClientCode: "urb-294", toClientCode: "76-5018" }),
      row({ row: 12, fromShipper: "1247", fromClientCode: "imp-2026", toClientCode: "76-5006" }),
    ], codes, shippers);
    const existing = [
      { fromClientCode: "IMP-2026", toClientCode: "76-5006", quantity: 5, requestDate: "2026-10-01", status: "approved", createdBy: "Liz", createdAt: "2026-10-02T12:00:00.000Z" },
      { fromClientCode: "URB-294", toClientCode: "76-5018", quantity: 5, requestDate: "2026-10-01", status: "rejected", createdBy: "Liz", createdAt: "2026-10-02T12:00:00.000Z" },
    ];
    const [first, repeated, loaded] = markDuplicates(resolved, existing);
    expect(first.status).toBe("ok");
    expect(repeated.status).toBe("warning");
    expect(repeated.messages.join(" ")).toContain("igual a la fila 10");
    expect(loaded.status).toBe("error");
    expect(loaded.messages[0]).toContain("Ya está cargado: hay un pasaje igual (aprobado)");
  });
});

describe("stock del código origen", () => {
  it("avisa cuando las filas del mismo código piden más de lo disponible, sumando en orden", async () => {
    const { markStockShortages } = await import("@/lib/pasaje-solicitud");
    const resolved = resolveSolicitud([row({ row: 10 }), row({ row: 11 }), row({ row: 12, fromShipper: "3102", fromClientCode: "URB-294", toClientCode: "76-5018" })], codes, shippers);
    const [first, second, other] = markStockShortages(resolved, new Map([["amex|dg99-3184", 8], ["umiles|urb-294", 10]]));
    expect(first.status).toBe("ok");
    expect(second.status).toBe("warning");
    expect(second.messages.join(" ")).toContain("tiene 8 disponibles y el archivo ya pide 10");
    expect(other.status).toBe("ok");
  });
});

describe("shipper de Importados", () => {
  it("con el shipper de Credicoop (1247) un código de Importados sale de Importados sin aviso", () => {
    const withImportados = shippers.map((s) => (s.code === "1247" ? { ...s, clients: ["Credicoop", "Importados"] } : s));
    const [result] = resolveSolicitud([row({ fromShipper: "1247", fromClientCode: "imp-2026", toClientCode: "76-5006" })], codes, withImportados);
    expect(result).toMatchObject({ status: "ok", fromClient: "Importados", messages: [] });
  });

  it("un código en dos clientes del shipper usa el que lo tiene vigente; si los dos están igual, es error", () => {
    const withImportados = shippers.map((s) => (s.code === "1247" ? { ...s, clients: ["Credicoop", "Importados"] } : s));
    const shared = [...codes, code("Importados", "IMP-3012", "gs146"), code("Credicoop", "IMP-3012", "gs146", false)];
    const [result] = resolveSolicitud([row({ fromShipper: "1247", fromClientCode: "IMP-3012", toClientCode: "76-5006" })], shared, withImportados);
    expect(result).toMatchObject({ status: "ok", fromClient: "Importados", messages: [] });
    const bothInactive = [...codes, code("Importados", "IMP-3012", "gs146", false), code("Credicoop", "IMP-3012", "gs146", false)];
    const [ambiguous] = resolveSolicitud([row({ fromShipper: "1247", fromClientCode: "IMP-3012", toClientCode: "76-5006" })], bothInactive, withImportados);
    expect(ambiguous.status).toBe("error");
  });
});


describe("shipperCodeOptions", () => {
  const mappings = [
    { client: "Amex", clientCode: "76-5030", uniqueCode: "U1", active: true },
    { client: "Amex", clientCode: "75-5030", uniqueCode: "U1", active: false },
    { client: "Macro", clientCode: "M-1", uniqueCode: "U2", active: true },
  ];
  const name = (code: string) => (code === "U1" ? "Cortador" : "");

  it("ofrece solo los códigos de los clientes del shipper", () => {
    const options = shipperCodeOptions({ clients: ["AMEX"] }, mappings, "origen", name);
    expect(options.map((o) => o.clientCode)).toEqual(["75-5030", "76-5030"]);
    expect(options[0].product).toBe("Cortador");
  });

  it("en el destino deja afuera los códigos no vigentes", () => {
    expect(shipperCodeOptions({ clients: ["Amex"] }, mappings, "destino", name).map((o) => o.clientCode)).toEqual(["76-5030"]);
  });

  it("sin shipper no ofrece nada", () => {
    expect(shipperCodeOptions(undefined, mappings, "origen", name)).toEqual([]);
  });
});

describe("ayudas de la grilla de carga", () => {
  const ctx: GridContext = {
    shippers: new Map([
      ["1315", { code: "1315", clients: ["Amex"] }],
      ["1955", { code: "1955", clients: ["Macro"] }],
    ]),
    mappings: [
      { client: "Amex", clientCode: "75-5030", uniqueCode: "U1", active: false },
      { client: "Macro", clientCode: "M-5030", uniqueCode: "U1", active: true },
      { client: "Macro", clientCode: "M-9999", uniqueCode: "U2", active: true },
      { client: "Amex", clientCode: "75-9999", uniqueCode: "U2", active: true },
    ],
    productName: (code) => ({ U1: "Cortador", U2: "Licuadora" })[code] ?? "",
  };
  const empty = () => ["", "", "", "", "", "", "", "", ""];

  it("al elegir el SKU viejo completa descripción y el único SKU nuevo del mismo producto", () => {
    const before = ["", "1315", "", "", "", "1955", "", "", ""];
    const after = autofillGridRow(ctx, before, ["", "1315", "75-5030", "", "", "1955", "", "", ""], 2);
    expect(after[3]).toBe("Cortador");
    expect(after[6]).toBe("M-5030");
    expect(after[7]).toBe("Cortador");
  });

  it("al cambiar el SKU viejo cambian la descripción y el SKU nuevo, salvo lo escrito a mano", () => {
    const first = autofillGridRow(ctx, ["", "1315", "", "", "", "1955", "", "", ""], ["", "1315", "75-5030", "", "", "1955", "", "", ""], 2);
    const changed = autofillGridRow(ctx, first, [...first.slice(0, 2), "75-9999", ...first.slice(3)], 2);
    expect(changed[3]).toBe("Licuadora");
    expect(changed[6]).toBe("M-9999");
    expect(changed[7]).toBe("Licuadora");
    const manual = [...first.slice(0, 3), "Cortador rojo", ...first.slice(4)];
    const kept = autofillGridRow(ctx, manual, [...manual.slice(0, 2), "75-9999", ...manual.slice(3)], 2);
    expect(kept[3]).toBe("Cortador rojo");
    const unknown = autofillGridRow(ctx, first, [...first.slice(0, 2), "NO-EXISTE", ...first.slice(3)], 2);
    expect(unknown[3]).toBe("");
  });

  it("al cambiar el SKU nuevo a mano no se toca el SKU viejo y cambia su descripción", () => {
    const first = autofillGridRow(ctx, ["", "1315", "", "", "", "1955", "", "", ""], ["", "1315", "75-5030", "", "", "1955", "", "", ""], 2);
    const changed = autofillGridRow(ctx, first, [...first.slice(0, 6), "M-9999", ...first.slice(7)], 6);
    expect(changed[2]).toBe("75-5030");
    expect(changed[3]).toBe("Cortador");
    expect(changed[7]).toBe("Licuadora");
  });

  it("filtra el SKU nuevo por el producto del origen", () => {
    expect(gridCodeOptions(ctx, "destino", "1955", "U1").map((o) => o.clientCode)).toEqual(["M-5030"]);
    expect(gridCodeOptions(ctx, "destino", "1955").map((o) => o.clientCode)).toEqual(["M-5030", "M-9999"]);
  });

  it("la cantidad destino sigue a la del origen mientras no se cambie a mano", () => {
    const first = autofillGridRow(ctx, empty(), ["", "", "", "", "30", "", "", "", ""], 4);
    expect(first[8]).toBe("30");
    const second = autofillGridRow(ctx, first, [...first.slice(0, 4), "40", ...first.slice(5)], 4);
    expect(second[8]).toBe("40");
    const manual = [...second.slice(0, 8), "35"];
    const third = autofillGridRow(ctx, manual, [...manual.slice(0, 4), "50", ...manual.slice(5)], 4);
    expect(third[8]).toBe("35");
  });

  it("avisa si el SKU nuevo no es el mismo producto", () => {
    expect(gridProductMismatch(ctx, ["", "1315", "75-5030", "", "", "1955", "M-9999", "", ""])).toContain("No es el mismo producto");
    expect(gridProductMismatch(ctx, ["", "1315", "75-5030", "", "", "1955", "M-5030", "", ""])).toBe("");
  });
});
