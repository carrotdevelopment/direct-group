import { NextResponse } from "next/server";
import { checkApiAccess, currentUserName } from "@/server/lib/access";
import { actualizarReclamo, leerReclamo, ReclamoError } from "@/lib/reclamos-db";
import { ACCESO_RECLAMOS } from "@/lib/reclamos";

export const runtime = "nodejs";

const idDe = (texto: string) => {
  const id = Number(texto.replace(/^R-/i, ""));
  return Number.isSafeInteger(id) && id > 0 ? id : null;
};

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await checkApiAccess([ACCESO_RECLAMOS], false);
  if (denied) return denied;
  const id = idDe((await params).id);
  const reclamo = id ? await leerReclamo(id, await currentUserName()) : null;
  if (!reclamo) return NextResponse.json({ message: "El reclamo no existe." }, { status: 404 });
  return NextResponse.json({ reclamo });
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await checkApiAccess([ACCESO_RECLAMOS], true);
  if (denied) return denied;
  const id = idDe((await params).id);
  if (!id) return NextResponse.json({ message: "El reclamo no existe." }, { status: 404 });
  try {
    return NextResponse.json({ reclamo: await actualizarReclamo(id, await request.json(), await currentUserName()) });
  } catch (error) {
    if (error instanceof ReclamoError) return NextResponse.json({ message: error.message }, { status: error.status });
    throw error;
  }
}
