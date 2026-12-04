import { checkApiAccess, clientForbidden, currentClientViewScope } from "@/server/lib/access";
import { inClientScope } from "@/lib/client-scope";
import { NextResponse } from "next/server";
import { availableStockForCodes } from "@/lib/pasaje-stock-db";

export const runtime = "nodejs";

// Stock real de varios códigos de un cliente y lo comprometido en pasajes abiertos: antes de desactivar códigos,
// para no dejar stock en un código que ya no se usa.
export async function POST(request: Request) {
  const denied = await checkApiAccess(["clientes"], false);
  if (denied) return denied;
  let body: { client?: unknown; codes?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ message: "El pedido no llegó con JSON válido." }, { status: 400 });
  }
  const client = typeof body.client === "string" ? body.client.trim() : "";
  const codes = Array.isArray(body.codes) ? body.codes.filter((code): code is string => typeof code === "string" && !!code.trim()) : [];
  if (!client || codes.length === 0) return NextResponse.json({ message: "Falta el cliente o los códigos." }, { status: 400 });
  if (codes.length > 2000) return NextResponse.json({ message: "Se pueden revisar hasta 2.000 códigos por vez." }, { status: 400 });
  if (!inClientScope(await currentClientViewScope(), client)) return clientForbidden();
  const stocks = await availableStockForCodes(client, codes);
  return NextResponse.json({ stocks: Object.fromEntries(stocks) });
}
