import { NextResponse } from "next/server";
import { checkApiAccess } from "@/server/lib/access";
import { quoteRates } from "@/lib/quote-db";

export const runtime = "nodejs";

// Tasas vigentes del cliente (y canal) con las que se calcula la cotización.
export async function GET(request: Request) {
  const denied = await checkApiAccess(["precios"], false);
  if (denied) return denied;
  const url = new URL(request.url);
  const client = (url.searchParams.get("client") ?? "").trim();
  if (!client) return NextResponse.json({ rates: [] });
  return NextResponse.json({ rates: await quoteRates(client, (url.searchParams.get("channel") ?? "").trim()) });
}
