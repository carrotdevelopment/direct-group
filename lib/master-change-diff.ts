// Cambios fila por fila entre dos versiones de una tabla maestra (productos, códigos cliente). Las pantallas
// mandan la tabla entera al guardar; esto deduce qué se dio de alta, qué cambió y qué se borró.

export type MasterChangeAction = "alta" | "cambio" | "baja";
export type MasterRowChange<T> = { key: string; action: MasterChangeAction; fields: string[]; before?: T; after?: T };

const same = (a: unknown, b: unknown) => String(a ?? "").trim() === String(b ?? "").trim();

export function diffMasterRows<T extends object>(before: T[], after: T[], keyOf: (row: T) => string, fields: readonly string[]) {
  const key = (row: T) => keyOf(row).trim().toLowerCase();
  const previous = new Map(before.map((row) => [key(row), row]));
  const changes: MasterRowChange<T>[] = [];
  const seen = new Set<string>();
  for (const row of after) {
    const k = key(row);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    const old = previous.get(k);
    if (!old) {
      changes.push({ key: keyOf(row), action: "alta", fields: [], after: row });
      continue;
    }
    const changed = fields.filter((field) => !same((old as Record<string, unknown>)[field], (row as Record<string, unknown>)[field]));
    if (changed.length) changes.push({ key: keyOf(row), action: "cambio", fields: changed, before: old, after: row });
  }
  for (const [k, row] of previous) {
    if (!seen.has(k)) changes.push({ key: keyOf(row), action: "baja", fields: [], before: row });
  }
  return changes;
}

export const PRODUCT_LOG_FIELDS = ["code", "name", "active", "brand", "supplier", "supplierCode", "category", "unitsPerPackage", "imageUrl", "description"] as const;
export const CLIENT_CODE_LOG_FIELDS = ["uniqueCode", "assignedMonth", "assignedYear", "active", "correctionReason", "voidedAt", "voidReason"] as const;
export const clientCodeLogKey = (row: { client: string; clientCode: string }) => `${row.client} · ${row.clientCode}`;
