import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { checkApiAccess } from "@/server/lib/access";
import { readClientImageSizes, saveClientImageSize } from "@/lib/product-image-files";
import { cleanImageSize } from "@/lib/product-images";
import { readClientsFromPostgres } from "@/lib/postgres-replica-db";

export const runtime = "nodejs";

// Medida en que cada cliente pide las imágenes, y los clientes activos para elegir.
export async function GET() {
  const denied = await checkApiAccess(["productos"], false);
  if (denied) return denied;
  const [sizes, clients] = await Promise.all([readClientImageSizes(), readClientsFromPostgres()]);
  return NextResponse.json({
    sizes,
    clients: clients.filter((client) => client.active !== false).map((client) => client.name).sort((a, b) => a.localeCompare(b, "es")),
  });
}

// Guarda (o borra, sin medida) la medida de un cliente.
export async function PUT(request: Request) {
  const denied = await checkApiAccess(["productos"], true);
  if (denied) return denied;
  const body = (await request.json().catch(() => null)) as { client?: unknown; width?: unknown; height?: unknown; remove?: unknown } | null;
  const client = String(body?.client ?? "").trim().slice(0, 255);
  if (!client) return NextResponse.json({ message: "Falta el cliente." }, { status: 400 });
  const size = body?.remove ? null : cleanImageSize({ width: body?.width, height: body?.height });
  if (!body?.remove && !size) return NextResponse.json({ message: "La medida va de 50 a 5000 píxeles por lado." }, { status: 400 });
  const user = (await auth())?.user;
  await saveClientImageSize(client, size, user?.email || user?.name || "desconocido");
  return NextResponse.json({ sizes: await readClientImageSizes() });
}
