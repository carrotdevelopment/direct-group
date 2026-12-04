// Cambios fila por fila entre dos versiones de una tabla maestra (productos, códigos cliente). Las pantallas
// mandan la tabla entera al guardar; esto deduce qué se dio de alta, qué cambió y qué se borró.

export type MasterChangeAction = "alta" | "cambio" | "baja";
export type MasterRowChange<T> = { key: string; action: MasterChangeAction; fields: string[]; before?: T; after?: T };

const same = (a: unknown, b: unknown) => String(a ?? "").trim() === String(b ?? "").trim();

// Una misma clave puede repetirse (el mismo código cliente en distintos meses): las filas de cada clave se
// comparan como grupo. Primero se descartan las que quedaron idénticas; las que sobran se emparejan con la más
// parecida (cambio) y lo que no tiene pareja es alta o baja.
export function diffMasterRows<T extends object>(before: T[], after: T[], keyOf: (row: T) => string, fields: readonly string[]) {
  const key = (row: T) => keyOf(row).trim().toLowerCase();
  const differing = (a: T, b: T) =>
    fields.filter((field) => !same((a as Record<string, unknown>)[field], (b as Record<string, unknown>)[field]));
  const group = (rows: T[]) => {
    const groups = new Map<string, T[]>();
    for (const row of rows) {
      const k = key(row);
      if (!k) continue;
      groups.set(k, [...(groups.get(k) ?? []), row]);
    }
    return groups;
  };
  const previous = group(before);
  const next = group(after);
  const changes: MasterRowChange<T>[] = [];

  for (const [k, rows] of next) {
    const olds = [...(previous.get(k) ?? [])];
    const pending: T[] = [];
    for (const row of rows) {
      const twin = olds.findIndex((old) => differing(old, row).length === 0);
      if (twin >= 0) olds.splice(twin, 1);
      else pending.push(row);
    }
    for (const row of pending) {
      if (!olds.length) {
        changes.push({ key: keyOf(row), action: "alta", fields: [], after: row });
        continue;
      }
      let best = 0;
      for (let i = 1; i < olds.length; i++) {
        if (differing(olds[i], row).length < differing(olds[best], row).length) best = i;
      }
      const [old] = olds.splice(best, 1);
      changes.push({ key: keyOf(row), action: "cambio", fields: differing(old, row), before: old, after: row });
    }
    for (const old of olds) changes.push({ key: keyOf(old), action: "baja", fields: [], before: old });
  }
  for (const [k, rows] of previous) {
    if (next.has(k)) continue;
    for (const row of rows) changes.push({ key: keyOf(row), action: "baja", fields: [], before: row });
  }
  return changes;
}

export const PRODUCT_LOG_FIELDS = ["code", "name", "active", "brand", "supplier", "supplierCode", "category", "unitsPerPackage", "imageUrl", "description"] as const;
export const CLIENT_CODE_LOG_FIELDS = ["uniqueCode", "assignedMonth", "assignedYear", "active", "correctionReason", "voidedAt", "voidReason"] as const;
export const clientCodeLogKey = (row: { client: string; clientCode: string }) => `${row.client} · ${row.clientCode}`;
