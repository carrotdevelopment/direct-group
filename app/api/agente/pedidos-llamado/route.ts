import { NextResponse } from "next/server";
import { cuerpo, rechazoAgente } from "@/lib/agente-api";
import { ReclamoError, registrarPedidoLlamado } from "@/lib/reclamos-db";

export const runtime = "nodejs";

// Quien pidió hablar con una persona sin identificarse como socio. Uno por llamada.
export async function POST(request: Request) {
  const rechazo = rechazoAgente(request);
  if (rechazo) return rechazo;
  const datos = await cuerpo(request);
  if (!datos) return NextResponse.json({ codigo: "DATO_INVALIDO", message: "El pedido no llegó con JSON válido." }, { status: 400 });
  try {
    return NextResponse.json({ pedido: await registrarPedidoLlamado(datos) });
  } catch (error) {
    if (error instanceof ReclamoError) return NextResponse.json({ codigo: "DATO_INVALIDO", message: error.message }, { status: error.status });
    throw error;
  }
}
