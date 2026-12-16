import { checkApiAccess, clientForbidden, currentClientScope } from "@/server/lib/access";
import { inClientScope } from "@/lib/client-scope";
import { NextResponse } from "next/server";
import sharp from "sharp";
import { readClientCodesFromPostgres, readProductsFromPostgres } from "@/lib/postgres-replica-db";
import { proposalFormatFor } from "@/lib/quote";
import { readImageSource } from "@/lib/product-image-files";
import {
  buildProductProposalWorkbook,
  proposalFileName,
  sortProposalRows,
  type ProposalImage,
  type ProposalRow,
} from "@/lib/product-proposal-excel";

export const runtime = "nodejs";

type ProposalItem = {
  uniqueCode?: string; clientCode?: string; product?: string; category?: string; brand?: string; price?: number;
  // Para los formatos propios de cada cliente (Amex, Credicoop).
  publicPrice?: number; vatRate?: number; freightNoVat?: number; pvcNoVat?: number; stock?: number;
};

const optionalNumber = (value: unknown) => (value === undefined || value === null || !Number.isFinite(Number(value)) ? undefined : Number(value));

const MAX_ITEMS = 300;
const IMAGE_MAX_PX = 600;

function normalizeCode(value: string) {
  return value.trim().toLowerCase();
}

// Excel solo acepta PNG/JPEG: se reduce y convierte para que el archivo no pese de más.
async function loadImage(url: string | undefined): Promise<ProposalImage | null> {
  if (!url?.trim()) return null;
  const source = await readImageSource(url.trim());
  if (!source) return null;
  try {
    const { data, info } = await sharp(source)
      .rotate()
      .resize(IMAGE_MAX_PX, IMAGE_MAX_PX, { fit: "inside", withoutEnlargement: true })
      .flatten({ background: "#ffffff" })
      .jpeg({ quality: 85 })
      .toBuffer({ resolveWithObject: true });
    return { buffer: data, extension: "jpeg", width: info.width, height: info.height };
  } catch {
    return null;
  }
}

export async function POST(request: Request) {
  const denied = await checkApiAccess(["precios"], false);
  if (denied) return denied;

  const body = (await request.json().catch(() => null)) as {
    client?: string;
    title?: string;
    validity?: string;
    items?: ProposalItem[];
    // Cotizar: el destinatario puede ser cualquiera (no un cliente de la lista) y los productos, de cualquier cliente.
    quote?: boolean;
    // Cotizar: cliente cuyo formato de propuesta se usa (Amex, Credicoop...). Vacío: el formato general.
    format?: string;
    amexPct?: number;
  } | null;
  const client = body?.client?.trim() ?? "";
  const items = Array.isArray(body?.items) ? body.items : [];
  if (!client) {
    return NextResponse.json({ ok: false, message: "Falta el cliente." }, { status: 400 });
  }
  if (!body?.quote && !inClientScope(await currentClientScope(), client)) return clientForbidden();
  if (items.length === 0) {
    return NextResponse.json({ ok: false, message: "Seleccioná al menos un producto." }, { status: 400 });
  }
  if (items.length > MAX_ITEMS) {
    return NextResponse.json(
      { ok: false, message: `La propuesta admite hasta ${MAX_ITEMS} productos.` },
      { status: 400 },
    );
  }

  const format = body?.quote ? proposalFormatFor(body?.format ?? "") : "";
  const products = await readProductsFromPostgres();
  // Cotizar no tiene código cliente: con un formato elegido, sale el código activo de ese cliente (o NUEVO).
  const formatCodes = format
    ? new Map((await readClientCodesFromPostgres(format)).filter((code) => code.active && !code.voidedAt).map((code) => [normalizeCode(code.uniqueCode), code.clientCode]))
    : null;
  const byCode = new Map(products.map((product) => [normalizeCode(product.code), product]));

  const rows: ProposalRow[] = await Promise.all(
    items.map(async (item) => {
      const product = byCode.get(normalizeCode(item.uniqueCode ?? ""));
      return {
        clientCode: formatCodes ? formatCodes.get(normalizeCode(item.uniqueCode ?? "")) ?? "" : item.clientCode?.trim() ?? "",
        category: product?.category || item.category?.trim() || "",
        product: item.product?.trim() || product?.name || "",
        model: product?.supplierCode || "",
        brand: product?.brand || item.brand?.trim() || "",
        price: Number.isFinite(Number(item.price)) ? Number(item.price) : 0,
        description: product?.description?.trim() || "",
        image: await loadImage(product?.imageUrl),
        publicPrice: optionalNumber(item.publicPrice),
        vatRate: optionalNumber(item.vatRate),
        freightNoVat: optionalNumber(item.freightNoVat),
        pvcNoVat: optionalNumber(item.pvcNoVat),
        stock: optionalNumber(item.stock),
      };
    }),
  );

  const title = body?.title?.trim() ?? "";
  const buffer = await buildProductProposalWorkbook({
    client,
    title,
    validity: body?.validity?.trim() ?? "",
    rows: sortProposalRows(rows),
    amexPct: optionalNumber(body?.amexPct),
    clientFormat: !body?.quote || !!format,
    layoutClient: format || undefined,
  });
  const fileName = proposalFileName(client, title);
  const missingImages = rows.filter((row) => !row.image).length;

  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="propuesta.xlsx"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
      "X-Missing-Images": String(missingImages),
      "Cache-Control": "no-store",
    },
  });
}
