import { describe, expect, it } from "vitest";
import { blockedMessage, splitByStock } from "@/lib/client-code-deactivation";

describe("desactivar códigos cliente según el stock", () => {
  it("no deja desactivar los que tienen stock ni los que están en pasajes abiertos", () => {
    const codes = [{ clientCode: "A1" }, { clientCode: "B2" }, { clientCode: "C3" }, { clientCode: "D4" }];
    const { allowed, blocked } = splitByStock(codes, {
      a1: { real: 0, reserved: 0, available: 0 },
      b2: { real: 5, reserved: 0, available: 5 },
      c3: { real: 0, reserved: 2, available: -2 },
    });
    expect(allowed.map((c) => c.clientCode)).toEqual(["A1", "D4"]);
    expect(blocked.map((b) => b.code.clientCode)).toEqual(["B2", "C3"]);
  });

  it("el stock negativo también frena", () => {
    expect(splitByStock([{ clientCode: "X" }], { x: { real: -3, reserved: 0, available: -3 } }).blocked).toHaveLength(1);
  });

  it("arma el aviso con cada código y su stock", () => {
    expect(blockedMessage([])).toBe("");
    expect(blockedMessage([{ code: { clientCode: "B2" }, real: 5, reserved: 1 }])).toBe(
      "No se desactiva el código con stock: B2 (stock 5, 1 en pasajes abiertos). Pasá o ajustá ese stock primero.",
    );
  });
});
