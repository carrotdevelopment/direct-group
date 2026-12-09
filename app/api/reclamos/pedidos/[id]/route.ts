import { NextResponse } from "next/server";
import { checkApiAccess, currentUserName } from "@/server/lib/access";
import { ACCESO_RECLAMOS } from "@/lib/reclamos";
import { actualizarPedido, ReclamoError } from "@/lib/reclamos-db";

export const runtime = "nodejs";

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await checkApiAccess([ACCESO_RECLAMOS], true);
  if (denied) return denied;
  const id = Number((await params).id.replace(/^L-/i, ""));
  if (!Number.isSafeInteger(id) || id <= 0) return NextResponse.json({ message: "El pedido no existe." }, { status: 404 });
  try {
    return NextResponse.json({ pedido: await actualizarPedido(id, await request.json(), await currentUserName()) });
  } catch (error) {
    if (error instanceof ReclamoError) return NextResponse.json({ message: error.message }, { status: error.status });
    throw error;
  }
}
