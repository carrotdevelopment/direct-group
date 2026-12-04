import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { checkApiAccess } from "@/server/lib/access";
import { deleteQuote, listQuotes, quoteClients, saveQuote } from "@/lib/quote-db";
import { cleanQuoteItems } from "@/lib/quote";

export const runtime = "nodejs";

const text = (value: unknown, max = 300) => String(value ?? "").trim().slice(0, max);

// Cotizaciones guardadas y los clientes cuyas tasas se pueden usar.
export async function GET() {
  const denied = await checkApiAccess(["precios"], false);
  if (denied) return denied;
  const [quotes, clients] = await Promise.all([listQuotes(), quoteClients()]);
  return NextResponse.json({ quotes, clients });
}

// Guarda una cotización nueva (sin id) o los cambios de una existente.
export async function POST(request: Request) {
  const denied = await checkApiAccess(["precios"], true);
  if (denied) return denied;
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return NextResponse.json({ message: "Pedido inválido." }, { status: 400 });
  const items = cleanQuoteItems(body.items);
  if (items.length === 0) return NextResponse.json({ message: "Agregá al menos un producto." }, { status: 400 });
  const id = /^\d+$/.test(String(body.id ?? "")) ? String(body.id) : null;
  const margin = Number(body.targetMargin);
  const user = (await auth())?.user;
  const saved = await saveQuote(id, {
    title: text(body.title),
    recipient: text(body.recipient),
    rateClient: text(body.rateClient, 255),
    channel: text(body.channel, 100),
    validity: text(body.validity),
    targetMargin: Number.isFinite(margin) ? margin : null,
    items,
  }, user?.email || user?.name || "desconocido");
  if (!saved) return NextResponse.json({ message: "No se encontró la cotización." }, { status: 404 });
  return NextResponse.json({ quote: saved });
}

export async function DELETE(request: Request) {
  const denied = await checkApiAccess(["precios"], true);
  if (denied) return denied;
  const id = new URL(request.url).searchParams.get("id") ?? "";
  if (!/^\d+$/.test(id)) return NextResponse.json({ message: "Falta la cotización." }, { status: 400 });
  await deleteQuote(id);
  return NextResponse.json({ ok: true });
}
