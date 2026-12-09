import { NextResponse } from "next/server";
import { checkApiAccess } from "@/server/lib/access";
import { ACCESO_RECLAMOS } from "@/lib/reclamos";
import { listarPedidos } from "@/lib/reclamos-db";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const denied = await checkApiAccess([ACCESO_RECLAMOS], false);
  if (denied) return denied;
  const todos = new URL(request.url).searchParams.get("todos") === "1";
  return NextResponse.json({ pedidos: await listarPedidos(!todos) });
}
