import { NextResponse } from "next/server";
import { checkApiAccess, currentUserName } from "@/server/lib/access";
import { listarReclamos, ReclamoError, registrarReclamo } from "@/lib/reclamos-db";
import { ACCESO_RECLAMOS, esDestino, esEstado, esTipo } from "@/lib/reclamos";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const denied = await checkApiAccess([ACCESO_RECLAMOS], false);
  if (denied) return denied;
  const params = new URL(request.url).searchParams;
  const destino = params.get("destino");
  const estado = params.get("estado");
  const tipo = params.get("tipo");
  const reclamos = await listarReclamos({
    destino: esDestino(destino) ? destino : undefined,
    estado: esEstado(estado) || estado === "TODOS" ? estado : "ABIERTOS",
    tipo: esTipo(tipo) ? tipo : undefined,
  });
  return NextResponse.json({ reclamos });
}

// Alta manual de un operador. Si el socio ya tiene abierto el mismo reclamo, se suma como reiteración.
export async function POST(request: Request) {
  const denied = await checkApiAccess([ACCESO_RECLAMOS], true);
  if (denied) return denied;
  try {
    const resultado = await registrarReclamo(await request.json(), { usuario: await currentUserName(), origen: "OPERADOR" });
    return NextResponse.json({ resultado });
  } catch (error) {
    if (error instanceof ReclamoError) return NextResponse.json({ message: error.message }, { status: error.status });
    throw error;
  }
}
