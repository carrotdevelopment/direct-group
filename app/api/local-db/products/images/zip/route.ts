import { NextResponse } from "next/server";
import JSZip from "jszip";
import { checkApiAccess } from "@/server/lib/access";
import { readProductsFromPostgres, readClientCodesFromPostgres } from "@/lib/postgres-replica-db";
import { clientImageSize, fitImage, imageExtension, readImageSource } from "@/lib/product-image-files";
import { downloadFileName } from "@/lib/product-images";

export const runtime = "nodejs";

const MAX_IMAGES = 2000;

// ZIP con las imágenes de los productos vigentes de un cliente, cada una con el nombre de su código cliente y
// ajustada a la medida del cliente (si tiene una cargada). Con "codes", solo esos códigos únicos.
export async function POST(request: Request) {
  const denied = await checkApiAccess(["productos"], false);
  if (denied) return denied;
  const body = (await request.json().catch(() => null)) as { client?: unknown; codes?: unknown } | null;
  const client = String(body?.client ?? "").trim();
  const onlyCodes = Array.isArray(body?.codes) ? new Set(body.codes.map((code) => String(code).trim().toLowerCase())) : null;
  const [products, mappings, size] = await Promise.all([
    readProductsFromPostgres(),
    client ? readClientCodesFromPostgres(client) : Promise.resolve([]),
    client ? clientImageSize(client) : Promise.resolve(null),
  ]);
  const byCode = new Map(products.map((product) => [product.code.trim().toLowerCase(), product]));
  // Con cliente: sus códigos vigentes. Sin cliente: los productos pedidos, con el código único.
  const wanted = client
    ? mappings
        .filter((mapping) => mapping.active && !mapping.voidedAt && mapping.clientCode)
        .map((mapping) => ({ name: mapping.clientCode, product: byCode.get(mapping.uniqueCode.trim().toLowerCase()) }))
    : [...(onlyCodes ?? [])].map((code) => ({ name: byCode.get(code)?.code ?? code, product: byCode.get(code) }));
  const withImage = wanted
    .filter((item) => item.product?.imageUrl && (!onlyCodes || onlyCodes.has(item.product.code.trim().toLowerCase())))
    .slice(0, MAX_IMAGES);
  if (withImage.length === 0) return NextResponse.json({ message: "No hay imágenes para descargar." }, { status: 404 });

  const zip = new JSZip();
  const used = new Set<string>();
  let missing = 0;
  // De a 8 por vez, para no cargar todas las imágenes en memoria juntas.
  for (let start = 0; start < withImage.length; start += 8) {
    await Promise.all(withImage.slice(start, start + 8).map(async (item) => {
      const url = item.product!.imageUrl!;
      const source = await readImageSource(url);
      if (!source) { missing += 1; return; }
      const output = size ? await fitImage(source, size).catch(() => null) : source;
      if (!output) { missing += 1; return; }
      let fileName = downloadFileName(item.name, size ? "jpg" : imageExtension(url));
      for (let n = 2; used.has(fileName.toLowerCase()); n += 1) fileName = fileName.replace(/(\.[a-z]+)$/i, `_${n}$1`);
      used.add(fileName.toLowerCase());
      zip.file(fileName, output);
    }));
  }
  const buffer = await zip.generateAsync({ type: "nodebuffer", compression: "STORE" });
  const zipName = `imagenes-${(client || "productos").replace(/[^a-z0-9]+/gi, "-").toLowerCase()}${size ? `-${size.width}x${size.height}` : ""}.zip`;
  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${zipName}"`,
      "X-Images": String(withImage.length - missing),
      "X-Missing-Images": String(missing),
      "Cache-Control": "no-store",
    },
  });
}
