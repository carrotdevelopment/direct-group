import "server-only";
import { auth } from "@/auth";
import { excelPostgres } from "@/lib/excel-postgres-client";
import type { MasterRowChange } from "@/lib/master-change-diff";

export type MasterEntity = "producto" | "codigo_cliente";

// Guarda en cambios_maestros quién hizo cada alta, cambio o baja. Si falla no frena el guardado: se avisa en el log.
export async function recordMasterChanges<T extends object>(entity: MasterEntity, changes: MasterRowChange<T>[]) {
  if (changes.length === 0) return;
  try {
    const user = (await auth())?.user;
    const name = user?.name || user?.email || "desconocido";
    const json = (row?: T) => (row ? JSON.parse(JSON.stringify(row)) : undefined);
    await excelPostgres.masterChange.createMany({
      data: changes.map((change) => ({
        entity, key: change.key.slice(0, 255), action: change.action, fields: change.fields,
        before: json(change.before), after: json(change.after), userId: user?.id ?? null, user: name.slice(0, 255),
      })),
    });
  } catch (error) {
    console.error(`[cambios_maestros] no se pudo registrar ${changes.length} cambios de ${entity}`, error);
  }
}

export async function readMasterChanges(entity: MasterEntity, search: string, limit = 300) {
  const q = search.trim();
  const rows = await excelPostgres.masterChange.findMany({
    where: { entity, ...(q ? { key: { contains: q, mode: "insensitive" as const } } : {}) },
    orderBy: { createdAt: "desc" },
    take: limit,
  });
  return rows.map((row) => ({
    id: String(row.id), key: row.key, action: row.action, fields: row.fields,
    before: row.before, after: row.after, user: row.user, createdAt: row.createdAt.toISOString(),
  }));
}
