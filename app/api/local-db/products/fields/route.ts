import { NextResponse } from "next/server";
import { checkApiAccess } from "@/server/lib/access";
import { updateProductFields } from "@/lib/product-image-files";

export const runtime = "nodejs";

const MAX_ITEMS = 5000;

// Cambia la imagen o la descripción de muchos productos de una vez (módulo de imágenes y descripciones masivas).
export async function PATCH(request: Request) {
  const denied = await checkApiAccess(["productos"], true);
  if (denied) return denied;
  const body = (await request.json().catch(() => null)) as { field?: unknown; items?: unknown } | null;
  const field = body?.field === "imageUrl" || body?.field === "description" ? body.field : null;
  if (!field) return NextResponse.json({ message: "Campo inválido." }, { status: 400 });
  const items = (Array.isArray(body?.items) ? body.items : [])
    .map((raw) => ({ code: String((raw as { code?: unknown })?.code ?? "").trim(), value: String((raw as { value?: unknown })?.value ?? "") }))
    .filter((item) => item.code);
  if (items.length === 0) return NextResponse.json({ message: "No hay productos para actualizar." }, { status: 400 });
  if (items.length > MAX_ITEMS) return NextResponse.json({ message: `Hasta ${MAX_ITEMS} productos por vez.` }, { status: 400 });
  if (field === "imageUrl" && items.some((item) => item.value && !/^\/api\/uploads\/products\/[a-f0-9-]+\.[a-z0-9]+$/i.test(item.value) && !/^https?:\/\//i.test(item.value))) {
    return NextResponse.json({ message: "Imagen inválida." }, { status: 400 });
  }
  return NextResponse.json(await updateProductFields(field, items.map((item) => ({ ...item, value: item.value.slice(0, field === "imageUrl" ? 500 : 5000) }))));
}
