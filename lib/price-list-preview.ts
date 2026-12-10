import { activeProducts, previewPriceImport, type PriceImportPreview, type PricePreviewRow } from "@/lib/price-importer";
import type { SupplierList } from "@/lib/supplier-price-list";
import type { PreviewSummary } from "@/lib/price-list-verdict";

// list: lo que leyó Claude (si no está, se lee el archivo). warning: aviso del archivo (por ejemplo, si no se pudo leer).
// content: hace falta solo si no hay list (formato fijo del proveedor).
export type PriceListFile = { supplier: string; fileName: string; content?: Uint8Array | null; list?: SupplierList; warning?: string };

export const samePriceValues = (row: PricePreviewRow, other: { costDg: number; vatRate: number; publicPrice: number }) =>
  Math.abs(row.costDg - other.costDg) < 0.011 && Math.abs(row.publicPrice - other.publicPrice) < 0.011 && Math.abs(row.vatRate - other.vatRate) < 0.0011;

// Vista previa de varias listas juntas. Si un producto está en más de una, vale la última que llegó.
export async function previewPriceLists(
  lists: PriceListFile[],
  month: number,
  year: number,
  products?: Awaited<ReturnType<typeof activeProducts>>,
): Promise<PriceImportPreview> {
  const catalog = products ?? (await activeProducts());
  const prices = new Map<string, PricePreviewRow>();
  const repeated = new Set<string>();
  const result: PriceImportPreview = { prices: [], message: "", warnings: [], notes: [], unmatched: [], periods: [], wideChange: null };
  const messages: string[] = [];
  for (const list of lists) {
    const buffer = list.content ? Buffer.from(list.content) : Buffer.alloc(0);
    const preview = await previewPriceImport({ supplier: list.supplier, month, year, fileName: list.fileName, buffer, list: list.list }, catalog);
    messages.push(preview.message);
    if (list.warning) result.warnings.push(list.warning);
    result.warnings.push(...preview.warnings.filter((warning) => !result.warnings.includes(warning)));
    result.notes.push(...preview.notes.map((note) => (lists.length > 1 ? `${list.fileName}: ${note}` : note)));
    result.unmatched.push(...preview.unmatched);
    for (const period of preview.periods ?? []) if (!result.periods!.includes(period)) result.periods!.push(period);
    if (preview.wideChange != null && Math.abs(preview.wideChange) > Math.abs(result.wideChange ?? 0)) result.wideChange = preview.wideChange;
    for (const row of preview.prices) {
      const key = row.uniqueCode.toLowerCase();
      const earlier = prices.get(key);
      if (earlier && !samePriceValues(row, earlier)) repeated.add(row.uniqueCode);
      prices.set(key, row);
    }
  }
  if (repeated.size) result.warnings.push(`En más de una lista con distinto precio (queda el de la última que llegó): ${[...repeated].join(", ")}.`);
  return { ...result, prices: [...prices.values()], message: messages.join(" ") };
}

// Compara cada precio de la lista con el último cargado de ese producto (del mismo mes o anterior): si es igual,
// no hay nada que actualizar aunque todavía no esté cargado para este mes.
export function summarizePreview({ prices, unmatched }: PriceImportPreview): PreviewSummary {
  const summary: PreviewSummary = { created: 0, changed: 0, same: 0, unmatched: unmatched.length, up: 0, down: 0 };
  for (const row of prices) {
    const last = row.existing ?? row.previous;
    if (!last) summary.created += 1;
    else if (samePriceValues(row, last)) summary.same += 1;
    else {
      summary.changed += 1;
      if (row.costDg > last.costDg + 0.01) summary.up = (summary.up ?? 0) + 1;
      else if (row.costDg < last.costDg - 0.01) summary.down = (summary.down ?? 0) + 1;
    }
  }
  return summary;
}
