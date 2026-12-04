import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { excelPostgres } from "@/lib/excel-postgres-client";
import { cleanImageSize, type ImageSize } from "@/lib/product-images";
import { readProductsFromPostgres } from "@/lib/postgres-replica-db";
import { diffMasterRows, PRODUCT_LOG_FIELDS } from "@/lib/master-change-diff";
import { recordMasterChanges } from "@/lib/master-change-log";

// Lee la imagen de un producto: las subidas a la plataforma (/api/uploads/products/…) o una dirección http.
export async function readImageSource(url: string): Promise<Buffer | null> {
  const local = url.match(/^\/api\/uploads\/products\/([a-f0-9-]+\.[a-z0-9]+)$/i);
  if (local) {
    const filePath = path.join(/* turbopackIgnore: true */ process.cwd(), "storage", "uploads", "products", local[1]);
    return readFile(filePath).catch(() => null);
  }
  if (/^https?:\/\//i.test(url)) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
      if (!response.ok) return null;
      return Buffer.from(await response.arrayBuffer());
    } catch {
      return null;
    }
  }
  return null;
}

export function imageExtension(url: string) {
  const extension = url.toLowerCase().match(/\.([a-z0-9]+)(?:\?|$)/)?.[1] ?? "jpg";
  return ["jpg", "jpeg", "png", "webp", "gif"].includes(extension) ? extension : "jpg";
}

// Ajusta la imagen a la medida del cliente: entra entera (sin recortar), centrada sobre fondo blanco, en JPG.
export async function fitImage(source: Buffer, size: ImageSize) {
  return sharp(source)
    .rotate()
    .resize(size.width, size.height, { fit: "contain", background: "#ffffff" })
    .flatten({ background: "#ffffff" })
    .jpeg({ quality: 90 })
    .toBuffer();
}

// Medida de imagen de cada cliente, por nombre en minúsculas.
export async function readClientImageSizes() {
  const rows = await excelPostgres.$queryRaw<{ cliente: string; ancho: number; alto: number; updated_by: string | null; updated_at: Date }[]>`
    select cliente, ancho, alto, updated_by, updated_at from tamanos_imagen_cliente order by cliente`;
  return rows.map((row) => ({
    client: row.cliente,
    width: row.ancho,
    height: row.alto,
    updatedBy: row.updated_by ?? "",
    updatedAt: row.updated_at.toISOString(),
  }));
}

export async function clientImageSize(client: string): Promise<ImageSize | null> {
  const sizes = await readClientImageSizes();
  const found = sizes.find((size) => size.client.trim().toLowerCase() === client.trim().toLowerCase());
  return found ? cleanImageSize(found) : null;
}

export async function saveClientImageSize(client: string, size: ImageSize | null, user: string) {
  if (!size) {
    await excelPostgres.$executeRaw`delete from tamanos_imagen_cliente where lower(cliente) = lower(${client})`;
    return;
  }
  await excelPostgres.$executeRaw`
    delete from tamanos_imagen_cliente where lower(cliente) = lower(${client}) and cliente <> ${client}`;
  await excelPostgres.$executeRaw`
    insert into tamanos_imagen_cliente (cliente, ancho, alto, updated_by, updated_at)
    values (${client}, ${size.width}, ${size.height}, ${user}, now())
    on conflict (cliente) do update set ancho = excluded.ancho, alto = excluded.alto, updated_by = excluded.updated_by, updated_at = now()`;
}

// Cambia solo la imagen o la descripción de los productos indicados (por código único), sin reescribir el
// catálogo, y deja cada cambio en el historial de Productos.
export async function updateProductFields(
  field: "imageUrl" | "description",
  updates: { code: string; value: string }[],
) {
  const before = await readProductsFromPostgres();
  const byCode = new Map(before.map((product) => [product.code.trim().toLowerCase(), product]));
  const wanted = new Map<string, { code: string; value: string }>();
  for (const update of updates) {
    const product = byCode.get(update.code.trim().toLowerCase());
    if (product) wanted.set(product.code, { code: product.code, value: update.value.trim() });
  }
  const changed = [...wanted.values()].filter((update) => (byCode.get(update.code.toLowerCase())?.[field] ?? "") !== update.value);
  await excelPostgres.$transaction(
    changed.map((update) =>
      excelPostgres.excelProduct.updateMany({
        where: { uniqueCode: update.code },
        data: { [field]: update.value || null, sourceUpdatedAt: new Date() },
      }),
    ),
  );
  const after = before.map((product) => {
    const update = wanted.get(product.code);
    return update ? { ...product, [field]: update.value || undefined } : product;
  });
  await recordMasterChanges("producto", diffMasterRows(before, after, (product) => product.code, PRODUCT_LOG_FIELDS));
  return { updated: changed.length, unchanged: wanted.size - changed.length, missing: updates.length - wanted.size };
}
