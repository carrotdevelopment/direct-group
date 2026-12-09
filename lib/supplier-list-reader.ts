import Anthropic from "@anthropic-ai/sdk";
import { excelPostgres } from "@/lib/excel-postgres-client-core";
import {
  DOCUMENT_KIND_LABEL,
  extractPriceList,
  isPdf,
  isSpreadsheet,
  proposeDescriptionMatches,
  toSupplierList,
  type DocumentKind,
  type MatchableProduct,
} from "@/lib/price-list-ai";
import { supplierPriceFormat, type SupplierList } from "@/lib/supplier-price-list";

// Lectura con Claude de las listas que llegan por correo de proveedores sin formato fijo. Se hace una sola vez por
// adjunto (la guarda la tarea programada) y la vista previa usa lo guardado. Sin "server-only": lo usa la tarea.

export type ListReading = {
  // Lista para el importador, con los cruces por descripción ya propuestos.
  list?: SupplierList;
  // Proveedor y período que dice el documento (pueden no coincidir con el contacto o el pedido).
  documentSupplier?: string;
  documentPeriod?: { month: number; year: number } | null;
  usage?: { inputTokens: number; outputTokens: number };
  error?: string;
};

export const acceptsAttachment = (name: string) => isPdf(name) || isSpreadsheet(name);

// Rayovac y los que tengan formato fijo siguen con su lector si mandan Excel; todo lo demás lo lee Claude.
export const needsAiReading = (supplier: string, fileName: string) => !(supplierPriceFormat(supplier) && isSpreadsheet(fileName));

export const kindLabel = (kind: string | null) => (kind && kind in DOCUMENT_KIND_LABEL ? DOCUMENT_KIND_LABEL[kind as DocumentKind] : "Documento");

const text = (value: unknown) => String(value ?? "").trim();

async function supplierProducts(supplier: string): Promise<MatchableProduct[]> {
  const rows = await excelPostgres.excelProduct.findMany({ where: { active: true }, include: { supplier: true, brand: true } });
  const wanted = supplier.trim().toLowerCase();
  return rows
    .filter((row) => text(row.supplier?.supplier ?? row.supplierOriginal).toLowerCase() === wanted)
    .map((row) => ({
      code: text(row.uniqueCode),
      supplierCode: text(row.supplierUniqueCode),
      name: text(row.product),
      brand: text(row.brand?.name ?? row.brandOriginal),
      description: text(row.description),
    }))
    .filter((product) => product.code);
}

export async function readReceivedList(supplier: string, fileName: string, bytes: Uint8Array, client = new Anthropic()): Promise<{ kind: DocumentKind; reading: ListReading }> {
  const extraction = await extractPriceList(fileName, bytes, client);
  const reading: ListReading = { documentSupplier: extraction.supplier, documentPeriod: extraction.period, usage: { ...extraction.usage } };
  if (extraction.kind !== "lista_precios") return { kind: extraction.kind, reading };
  const list = toSupplierList(extraction);
  const products = await supplierProducts(supplier);
  if (products.length) {
    const { usage } = await proposeDescriptionMatches(list, products, client);
    reading.usage!.inputTokens += usage.inputTokens;
    reading.usage!.outputTokens += usage.outputTokens;
  }
  return { kind: extraction.kind, reading: { ...reading, list } };
}
