import { NextResponse } from "next/server";
import { cuerpo, rechazoAgente } from "@/lib/agente-api";
import { ReclamoError, reclamosParaAgente } from "@/lib/reclamos-db";

export const runtime = "nodejs";

// Reclamos del socio para consultar_reclamos. Por POST, para que el DNI no quede en la URL ni en los registros.
export async function POST(request: Request) {
  const rechazo = rechazoAgente(request);
  if (rechazo) return rechazo;
  const datos = await cuerpo(request);
  if (!datos) return NextResponse.json({ codigo: "DATO_INVALIDO", message: "El pedido no llegó con JSON válido." }, { status: 400 });
  try {
    return NextResponse.json({ reclamos: await reclamosParaAgente(datos.dni, datos.soloAbiertos !== false) });
  } catch (error) {
    if (error instanceof ReclamoError) return NextResponse.json({ codigo: "DATO_INVALIDO", message: error.message }, { status: error.status });
    throw error;
  }
}
