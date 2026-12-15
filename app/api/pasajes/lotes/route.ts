import { checkApiAccess, currentPasajeActor } from "@/server/lib/access";
import { NextResponse } from "next/server";
import { listPasajeBatches, pasajeDaySummaries } from "@/lib/pasaje-batch-export-db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Lotes de pasajes recientes, para descargar los Excel que se mandan y se suben en Urbano.
// ?por=dia → una fila por fecha de solicitud, juntando todas las cargas de ese día.
export async function GET(request: Request) {
  const denied = await checkApiAccess(["pasajes"], false);
  if (denied) return denied;
  if (new URL(request.url).searchParams.get("por") === "dia") {
    return NextResponse.json({ days: await pasajeDaySummaries(await currentPasajeActor()) });
  }
  return NextResponse.json({ batches: await listPasajeBatches(await currentPasajeActor()) });
}
