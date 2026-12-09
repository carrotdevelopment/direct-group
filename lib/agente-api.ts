import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";

// La API del agente telefónico no usa sesión de usuario: el agente manda una clave propia como Bearer. En el
// servidor se guarda solo su SHA-256 (AGENTE_API_TOKEN_SHA256), así el .env no tiene la clave en claro. La clave
// sirve solo para las rutas /api/agente y se rota sin tocar a los usuarios.
export const USUARIO_AGENTE = "agente";

const sha256 = (texto: string) => createHash("sha256").update(texto, "utf8").digest();

export function claveAgenteValida(header: string | null) {
  const esperado = (process.env.AGENTE_API_TOKEN_SHA256 ?? "").trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(esperado) || !header?.startsWith("Bearer ")) return false;
  const recibido = header.slice(7).trim();
  if (recibido.length < 32) return false;
  return timingSafeEqual(sha256(recibido), Buffer.from(esperado, "hex"));
}

export function rechazoAgente(request: Request) {
  if (claveAgenteValida(request.headers.get("authorization"))) return null;
  return NextResponse.json({ codigo: "NO_AUTORIZADO", message: "Clave del agente inválida." }, { status: 401 });
}

export async function cuerpo(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const data = (await request.json()) as unknown;
    return data && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
