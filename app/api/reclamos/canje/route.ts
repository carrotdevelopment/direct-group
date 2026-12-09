import { NextResponse } from "next/server";
import { checkApiAccess } from "@/server/lib/access";
import { buscarCanje } from "@/lib/reclamos-db";
import { ACCESO_RECLAMOS } from "@/lib/reclamos";

export const runtime = "nodejs";

// Datos del canje de Credicoop por IdRedencion, para completar el alta.
export async function GET(request: Request) {
  const denied = await checkApiAccess([ACCESO_RECLAMOS], false);
  if (denied) return denied;
  const id = (new URL(request.url).searchParams.get("id") ?? "").trim();
  if (!/^[A-Za-z0-9-]{1,40}$/.test(id)) return NextResponse.json({ message: "El número de canje no es válido." }, { status: 400 });
  const canje = await buscarCanje(id);
  if (!canje) return NextResponse.json({ message: "No hay un canje de Credicoop con ese número." }, { status: 404 });
  return NextResponse.json({ canje });
}
