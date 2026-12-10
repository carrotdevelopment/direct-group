import { describe, expect, it } from "vitest";
import { listVerdict } from "@/lib/price-list-verdict";

const summary = (created: number, changed: number, same: number, unmatched: number) => ({ created, changed, same, unmatched });

describe("qué hacer con una lista recibida", () => {
  it("actualiza cuando hay precios nuevos o distintos", () => {
    expect(listVerdict(summary(3, 12, 40, 10), { period: "2026-12" })).toEqual({ kind: "actualiza", text: "12 precios cambian contra el último cargado y 3 productos no tienen precio cargado." });
  });

  it("nada para actualizar si todo está cargado igual o no es de productos cargados", () => {
    expect(listVerdict(summary(0, 0, 40, 10), { period: "2026-12" }).kind).toBe("sin_cambios");
    expect(listVerdict(summary(0, 0, 0, 300), { period: "2026-12" }).text).toContain("ningún producto de la lista está cargado");
  });

  it("sin costos si Claude la leyó y no trae precios de compra; error si el formato fijo no cuadra", () => {
    expect(listVerdict(summary(0, 0, 0, 0), { period: "2026-12", readWithAi: true }).kind).toBe("sin_costos");
    expect(listVerdict(summary(0, 0, 0, 0), { period: "2026-12" }).kind).toBe("error");
    expect(listVerdict(null, { period: "2026-12" }).kind).toBe("error");
  });

  it("revisar si la lista es de un mes anterior o si los costos dan muy distinto en general", () => {
    const old = listVerdict(summary(0, 5, 0, 0), { period: "2026-12", documentPeriods: ["2026-10"] });
    expect(old.kind).toBe("revisar");
    expect(old.text).toBe("5 precios cambian contra el último cargado, pero el documento es de octubre de 2026: revisá si sigue vigente.");
    expect(listVerdict(summary(0, 5, 0, 0), { period: "2026-12", documentPeriods: ["2026-12"] }).kind).toBe("actualiza");
    // La del 30/11 que llega el 1/12 es la vigente.
    expect(listVerdict(summary(0, 5, 0, 0), { period: "2026-12", documentPeriods: ["2026-11"] }).kind).toBe("actualiza");
    expect(listVerdict(summary(0, 5, 0, 0), { period: "2027-01", documentPeriods: ["2026-11"] }).kind).toBe("revisar");
    expect(listVerdict(summary(1, 5, 0, 0), { period: "2026-12", wideChange: 122 }).text).toContain("+122%");
  });
});
