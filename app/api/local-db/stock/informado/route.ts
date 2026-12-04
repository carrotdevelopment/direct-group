import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { inClientScope } from "@/lib/client-scope";
import { usesPostgres } from "@/lib/data-source";
import { parseInformado } from "@/lib/stock-informado";
import { saveInformado, type InformadoChange } from "@/lib/stock-informado-db";
import { checkApiAccess, clientForbidden, currentClientScope } from "@/server/lib/access";

export const runtime = "nodejs";

// Guarda el stock informado de uno o varios códigos, para todos. Cantidad vacía = sin informar.
export async function POST(request: Request) {
  const denied = await checkApiAccess(["stock"], true);
  if (denied) return denied;
  const body = (await request.json().catch(() => null)) as { client?: unknown; values?: unknown } | null;
  const client = String(body?.client ?? "").trim();
  if (!client) return NextResponse.json({ message: "Falta el cliente." }, { status: 400 });
  if (!inClientScope(await currentClientScope(), client)) return clientForbidden();
  if (!usesPostgres()) return NextResponse.json({ message: "Solo se puede con la base de datos." }, { status: 400 });
  const input = body?.values;
  if (!Array.isArray(input) || !input.length || input.length > 5000) {
    return NextResponse.json({ message: "Faltan los códigos." }, { status: 400 });
  }
  const values: InformadoChange[] = [];
  for (const raw of input as ({ code?: unknown; quantity?: unknown; previous?: unknown; detail?: unknown } | null)[]) {
    const code = String(raw?.code ?? "").trim();
    const quantity = parseInformado(raw?.quantity);
    if (!code || quantity === undefined) {
      return NextResponse.json({ message: `El stock informado de ${code || "una fila"} no es un número entero.` }, { status: 400 });
    }
    // Lo que había en pantalla y cómo se escribió: solo para el historial.
    const previous = raw?.previous === undefined ? undefined : typeof raw.previous === "number" && Number.isFinite(raw.previous) ? raw.previous : null;
    const detail = typeof raw?.detail === "string" ? raw.detail : undefined;
    values.push({ code, quantity, previous, detail });
  }
  const user = (await auth())?.user;
  const saved = await saveInformado(client, values, user?.email || user?.name || "desconocido");
  if (!saved.size) return NextResponse.json({ message: `No se encontró el código en ${client}.` }, { status: 404 });
  return NextResponse.json({ saved: Object.fromEntries(saved) });
}
