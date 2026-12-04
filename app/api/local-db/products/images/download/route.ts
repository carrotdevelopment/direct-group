import { NextResponse } from "next/server";
import { checkApiAccess } from "@/server/lib/access";
import { readProductsFromPostgres, readClientCodesFromPostgres } from "@/lib/postgres-replica-db";
import { clientImageSize, fitImage, imageExtension, readImageSource } from "@/lib/product-image-files";
import { downloadFileName } from "@/lib/product-images";

export const runtime = "nodejs";

const CONTENT_TYPES: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif" };

// Descarga la imagen de un producto. Con cliente, sale con el nombre de su código cliente y ajustada a la medida
// que pide ese cliente (si tiene una cargada); sin cliente, el archivo original con el código único.
export async function GET(request: Request) {
  const denied = await checkApiAccess(["productos"], false);
  if (denied) return denied;
  const url = new URL(request.url);
  const code = (url.searchParams.get("code") ?? "").trim().toLowerCase();
  const client = (url.searchParams.get("client") ?? "").trim();
  const product = (await readProductsFromPostgres()).find((item) => item.code.trim().toLowerCase() === code);
  if (!product?.imageUrl) return NextResponse.json({ message: "El producto no tiene imagen." }, { status: 404 });
  const source = await readImageSource(product.imageUrl);
  if (!source) return NextResponse.json({ message: "No se encontró el archivo de la imagen." }, { status: 404 });

  let name = product.code;
  let body: Buffer = source;
  let extension = imageExtension(product.imageUrl);
  if (client) {
    const mapping = (await readClientCodesFromPostgres(client)).find(
      (item) => item.active && !item.voidedAt && item.uniqueCode.trim().toLowerCase() === code,
    );
    if (mapping?.clientCode) name = mapping.clientCode;
    const size = await clientImageSize(client);
    if (size) {
      body = await fitImage(source, size);
      extension = "jpg";
    }
  }
  const fileName = downloadFileName(name, extension);
  return new NextResponse(new Uint8Array(body), {
    headers: {
      "Content-Type": CONTENT_TYPES[extension] ?? "application/octet-stream",
      "Content-Disposition": `attachment; filename="imagen.${extension}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
      "Cache-Control": "no-store",
    },
  });
}
