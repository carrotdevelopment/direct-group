import { inClientScope, type ClientScope } from "@/lib/client-scope";

// Códigos cliente: la pantalla manda la tabla entera al guardar, también los códigos de clientes que el usuario
// no tiene asignados. Esos se conservan como están guardados, pero si alguno viene nuevo o cambiado no se
// puede ignorar en silencio (el usuario creería que quedó cargado): se devuelve para rechazar el guardado.

type CodeRow = {
  client: string;
  clientCode: string;
  uniqueCode: string;
  assignedMonth?: number;
  assignedYear?: number;
  active?: boolean;
  voidedAt?: string;
};

const rowKey = (row: CodeRow) =>
  [
    String(row.client ?? "").trim().toLowerCase(),
    String(row.clientCode ?? "").trim().toLowerCase(),
    String(row.uniqueCode ?? "").trim().toLowerCase(),
    Number(row.assignedMonth ?? 0),
    Number(row.assignedYear ?? 0),
    !!row.active,
    !!row.voidedAt,
  ].join("|");

export function foreignCodeChanges<T extends CodeRow>(incoming: T[], stored: CodeRow[], scope: ClientScope): T[] {
  if (scope === null) return [];
  const available = new Map<string, number>();
  for (const row of stored) {
    if (inClientScope(scope, row.client)) continue;
    const key = rowKey(row);
    available.set(key, (available.get(key) ?? 0) + 1);
  }
  return incoming.filter((row) => {
    if (inClientScope(scope, row.client)) return false;
    const key = rowKey(row);
    const left = available.get(key) ?? 0;
    if (left > 0) {
      available.set(key, left - 1);
      return false;
    }
    return true;
  });
}
