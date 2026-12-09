vi.mock("server-only", () => ({}));
import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { claveAgenteValida } from "@/lib/agente-api";

const clave = "clave-de-prueba-del-agente-0123456789abcdef";
const hash = createHash("sha256").update(clave).digest("hex");

describe("API del agente: clave", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("acepta solo la clave cuyo SHA-256 está configurado", () => {
    vi.stubEnv("AGENTE_API_TOKEN_SHA256", hash);
    expect(claveAgenteValida(`Bearer ${clave}`)).toBe(true);
    expect(claveAgenteValida(`Bearer ${clave}x`)).toBe(false);
    expect(claveAgenteValida(clave)).toBe(false);
    expect(claveAgenteValida(null)).toBe(false);
  });
  it("sin configurar, o con una clave corta, rechaza todo", () => {
    vi.stubEnv("AGENTE_API_TOKEN_SHA256", "");
    expect(claveAgenteValida(`Bearer ${clave}`)).toBe(false);
    const corta = "abc";
    vi.stubEnv("AGENTE_API_TOKEN_SHA256", createHash("sha256").update(corta).digest("hex"));
    expect(claveAgenteValida(`Bearer ${corta}`)).toBe(false);
  });
});
