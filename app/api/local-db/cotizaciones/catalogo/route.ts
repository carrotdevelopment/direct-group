import { NextResponse } from "next/server";
import { checkApiAccess } from "@/server/lib/access";
import { quoteCatalog } from "@/lib/quote-db";

export const runtime = "nodejs";

// Todos los productos activos, de cualquier cliente, con su costo DG, IVA y flete para cotizar.
export async function GET() {
  const denied = await checkApiAccess(["precios"], false);
  if (denied) return denied;
  return NextResponse.json({ products: await quoteCatalog() });
}
