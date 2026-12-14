import { checkApiAccess, currentPasajeActor } from "@/server/lib/access";
import { after, NextResponse } from "next/server";
import { queuePasajeNotice } from "@/server/lib/pasaje-notify";
import { approvePasaje, cancelPasaje, confirmPasaje, editConfirmedPasaje, PasajeAjusteError, setPasajeDestination } from "@/lib/pasajes-ajustes-db";

export const runtime = "nodejs";

type Body = { action?: "approve" | "cancel" | "confirm" | "edit" | "destination"; comment?: string; quantity?: number; toClient?: string; toClientCode?: string };

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await checkApiAccess(["pasajes"], true);
  if (denied) return denied;
  const { id } = await params;
  const body = (await request.json()) as Body;
  try {
    const actor = await currentPasajeActor();
    if (body.action === "approve") {
      const pasaje = await approvePasaje(id, actor);
      // Aviso a la encargada del destino; sale junto con los que apruebe en los próximos minutos.
      after(() => queuePasajeNotice("recibir", [id], actor.name));
      return NextResponse.json({ pasaje });
    }
    if (body.action === "confirm") {
      return NextResponse.json({ pasaje: await confirmPasaje(id, Number(body.quantity), actor) });
    }
    if (body.action === "edit") {
      return NextResponse.json({ pasaje: await editConfirmedPasaje(id, body.quantity === undefined ? NaN : Number(body.quantity), actor) });
    }
    if (body.action === "cancel") {
      return NextResponse.json({ pasaje: await cancelPasaje(id, actor, body.comment) });
    }
    if (body.action === "destination") {
      return NextResponse.json({ pasaje: await setPasajeDestination(id, String(body.toClient ?? ""), String(body.toClientCode ?? ""), actor) });
    }
    return NextResponse.json({ message: "Acción inválida." }, { status: 400 });
  } catch (error) {
    if (error instanceof PasajeAjusteError) {
      return NextResponse.json({ message: error.message }, { status: error.status });
    }
    throw error;
  }
}
