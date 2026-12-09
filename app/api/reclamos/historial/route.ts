import { NextResponse } from "next/server";
import { checkApiAccess } from "@/server/lib/access";
import { historialSocio, ReclamoError } from "@/lib/reclamos-db";
import { ACCESO_RECLAMOS } from "@/lib/reclamos";

export const runtime = "nodejs";

// Por POST, para que el DNI no quede en la URL ni en los registros del servidor.
export async function POST(request: Request) {
  const denied = await checkApiAccess([ACCESO_RECLAMOS], false);
  if (denied) return denied;
  try {
    const { dni } = (await request.json()) as { dni?: unknown };
    return NextResponse.json({ reclamos: await historialSocio(dni) });
  } catch (error) {
    if (error instanceof ReclamoError) return NextResponse.json({ message: error.message }, { status: error.status });
    throw error;
  }
}
