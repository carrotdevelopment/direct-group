import { NextResponse } from "next/server";
import { cuerpo, rechazoAgente, USUARIO_AGENTE } from "@/lib/agente-api";
import { claveAgente, esTipo, NOMBRE_DESCONOCIDO } from "@/lib/reclamos";
import { ReclamoError, registrarReclamo } from "@/lib/reclamos-db";

export const runtime = "nodejs";

// El agente registra un reclamo durante la llamada. Si el socio ya tiene abierto el mismo, se suma una
// reiteración. Idempotente por llamada: repetirlo con la misma llamada, tipo y canje corrige lo registrado.
export async function POST(request: Request) {
  const rechazo = rechazoAgente(request);
  if (rechazo) return rechazo;
  const datos = await cuerpo(request);
  if (!datos) return NextResponse.json({ codigo: "DATO_INVALIDO", message: "El pedido no llegó con JSON válido." }, { status: 400 });
  const callId = String(datos.callId ?? "").trim().slice(0, 100);
  if (!callId) return NextResponse.json({ codigo: "DATO_FALTANTE", message: "Falta callId." }, { status: 400 });
  const idRedencion = String(datos.idRedencion ?? "").trim() || null;
  const canje = datos.canje && typeof datos.canje === "object" ? (datos.canje as Record<string, unknown>) : null;
  const texto = (valor: unknown) => (typeof valor === "string" ? valor.slice(0, 300) : undefined);
  try {
    const apellidoNombre = typeof datos.apellidoNombre === "string" && datos.apellidoNombre.trim() ? datos.apellidoNombre : NOMBRE_DESCONOCIDO;
    const resultado = await registrarReclamo({ ...datos, apellidoNombre }, {
      usuario: USUARIO_AGENTE,
      origen: "AGENTE",
      callId,
      clave: esTipo(datos.tipo) ? claveAgente(callId, datos.tipo, idRedencion) : null,
      canjeRespaldo: canje ? { producto: texto(canje.producto), fecha: texto(canje.fecha) ?? null, domicilio: texto(canje.domicilio) } : null,
    });
    return NextResponse.json({ resultado });
  } catch (error) {
    if (error instanceof ReclamoError) return NextResponse.json({ codigo: "DATO_INVALIDO", message: error.message }, { status: error.status });
    throw error;
  }
}
