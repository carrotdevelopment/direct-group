import { describe, expect, it } from "vitest";
import { foreignCodeChanges } from "@/lib/client-code-scope";

const row = (client: string, clientCode: string, extra: Record<string, unknown> = {}) =>
  ({ client, clientCode, uniqueCode: "u" + clientCode, assignedMonth: 12, assignedYear: 2026, active: true, ...extra });

describe("foreignCodeChanges", () => {
  const stored = [row("Credicoop", "4928"), row("Pampa", "76-1"), row("Pampa", "76-1")];
  const scope = ["Credicoop", "Amex"];

  it("los códigos ajenos sin cambios no molestan, y los propios nuevos tampoco", () => {
    expect(foreignCodeChanges([...stored, row("credicoop", "4949")], stored, scope)).toEqual([]);
  });

  it("devuelve los ajenos nuevos o cambiados", () => {
    const result = foreignCodeChanges(
      [row("Credicoop", "4928"), row("Pampa", "76-1"), row("Pampa", "76-1", { active: false }), row("Santander", "DIR1"), row("", "4950")],
      stored,
      scope,
    );
    expect(result.map((item) => `${item.client}·${item.clientCode}`)).toEqual(["Pampa·76-1", "Santander·DIR1", "·4950"]);
  });

  it("el administrador no tiene límite", () => {
    expect(foreignCodeChanges([row("Santander", "DIR1")], [], null)).toEqual([]);
  });
});
