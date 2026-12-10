import { describe, expect, it } from "vitest";
import { argentinaToday, defaultPasajeDay, isPasajeDay, nextPasajeDay, pasajeDayLabel, pasajeDayProblem } from "@/lib/pasaje-request-day";
import { gridDateProblem, requestDateProblem } from "@/lib/pasaje-solicitud";

// Semana del 7 al 13 de diciembre de 2026: lunes 7 … domingo 13.
const week = ["2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13"];

describe("días de carga de pasajes (martes y jueves)", () => {
  it("solo martes y jueves son días de pasaje", () => {
    expect(week.map(isPasajeDay)).toEqual([false, true, false, true, false, false, false]);
    expect(isPasajeDay("10/12/2026")).toBe(false);
  });

  it("propone el mismo día si es martes o jueves, si no el próximo", () => {
    expect(week.map(nextPasajeDay)).toEqual(["2026-12-08", "2026-12-08", "2026-12-10", "2026-12-10", "2026-12-15", "2026-12-15", "2026-12-15"]);
    // Jueves 31/12 queda; el sábado 2/1 pasa al martes 5/1.
    expect(nextPasajeDay("2026-12-31")).toBe("2026-12-31");
    expect(nextPasajeDay("2027-01-02")).toBe("2027-01-05");
  });

  it("la propuesta usa el día de Argentina, no el de UTC", () => {
    // Miércoles 9 a las 23:30 en Argentina = jueves 10 02:30 UTC: todavía es miércoles, propone el jueves 10.
    expect(argentinaToday(new Date("2026-12-10T02:30:00Z"))).toBe("2026-12-09");
    expect(defaultPasajeDay(new Date("2026-12-10T02:30:00Z"))).toBe("2026-12-10");
    // Jueves 10 a las 22 en Argentina = viernes 11 01:00 UTC: sigue siendo jueves.
    expect(defaultPasajeDay(new Date("2026-12-11T01:00:00Z"))).toBe("2026-12-10");
    // Viernes 11 a la mañana: el próximo martes.
    expect(defaultPasajeDay(new Date("2026-12-11T13:00:00Z"))).toBe("2026-12-15");
  });

  it("explica qué día es y cuál es el próximo válido", () => {
    expect(pasajeDayProblem("2026-12-10")).toBeNull();
    expect(pasajeDayProblem("2026-12-09")).toBe("La fecha de solicitud 09/12/2026 es miércoles: los pasajes salen martes o jueves (el próximo es 10/12/2026).");
    expect(pasajeDayLabel("2026-12-15")).toBe("martes 15/12/2026");
  });
});

describe("control de la fecha de solicitud", () => {
  const today = new Date("2026-12-10T15:00:00Z");

  it("rechaza fechas que no son martes ni jueves, inválidas o faltantes", () => {
    expect(requestDateProblem("2026-12-10", today)).toBeNull();
    expect(requestDateProblem("2026-12-08", today)).toBeNull();
    expect(requestDateProblem("2026-12-11", today)).toContain("viernes");
    expect(requestDateProblem("2026-02-30", today)).toContain("no es una fecha válida");
    expect(requestDateProblem(null, today)).toContain("Falta la fecha de solicitud");
  });

  it("sigue controlando antes los errores de tipeo de año", () => {
    expect(requestDateProblem("2001-12-11", today)).toContain("hace más de 90 días");
  });

  it("la celda Fecha de la grilla avisa con lo que se escribió, y vacía no avisa", () => {
    expect(gridDateProblem("", today)).toBe("");
    expect(gridDateProblem("10/12/2026", today)).toBe("");
    expect(gridDateProblem("9/12/26", today)).toContain("miércoles");
    expect(gridDateProblem("hoy", today)).toContain("no se entiende");
  });
});
