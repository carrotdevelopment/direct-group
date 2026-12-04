// Stock informado: cuántas unidades en total se le declararon a la web del cliente. Disponible = informado − canjes.

// En estos clientes el informado es el ingreso físico y sube solo con cada entrega, salvo que se escriba otro.
const BY_INCOME = new Set(["santander", "umiles"]);

export const informadoByIncome = (client: string) => BY_INCOME.has(client.trim().toLowerCase());

// Un cambio del informado: cuánto había y cuánto quedó (como se veía en pantalla), cómo se escribió y quién.
export type InformadoMove = { before: number | null; after: number | null; detail: string; user: string; at: string };

// Cómo se muestra un cambio del informado: la marca corta de la celda ("-15", "+6", "borrado") y el cambio
// completo ("73 → 58"). La primera carga se marca con lo cargado ("+100"): "nuevo" se confundía con código nuevo.
export function informadoMoveText(move: Pick<InformadoMove, "before" | "after">) {
  const show = (value: number | null) => (value === null ? "vacío" : String(value));
  const change = `${show(move.before)} → ${show(move.after)}`;
  if (move.after === null) return { short: "borrado", diff: null, change };
  if (move.before === null) return { short: `+${move.after}`, diff: move.after, change: `primera carga: ${move.after}` };
  const diff = move.after - move.before;
  return { short: diff > 0 ? `+${diff}` : String(diff), diff, change };
}

export type SavedInformado = { quantity: number | null; overIncome: boolean; updatedBy: string; updatedAt: string; history?: InformadoMove[] };

// null = nadie lo informó: se muestra vacío.
export function resolveInformado(client: string, saved: Pick<SavedInformado, "quantity" | "overIncome"> | undefined, physicalIncome: number) {
  if (saved && saved.quantity !== null) return saved.overIncome ? physicalIncome + saved.quantity : saved.quantity;
  return informadoByIncome(client) ? physicalIncome : null;
}

// Lo que se escribe en la celda, como en el Excel: un número ("58"), una cuenta ("73-15", "10+63") o un
// movimiento sobre lo que ya hay ("+6", "-15"). Devuelve el número que queda y cómo se escribió, para el
// historial. Vacío = sin informar.
export type InformadoInput = { value: number | null; detail: string } | { error: string };

export function parseInformadoInput(text: string, current: number | null): InformadoInput {
  const clean = text.replace(/[−–]/g, "-").replace(/\s+/g, "");
  if (!clean) return { value: null, detail: "Borrado" };
  if (!/^[+-]?\d{1,9}([+-]\d{1,9})*$/.test(clean)) {
    return { error: `"${text.trim()}" no se entiende: escribí un número (58), una cuenta (73-15) o un movimiento (+6, -15).` };
  }
  const relative = /^[+-]/.test(clean);
  const terms = clean.match(/[+-]?\d+/g) ?? [];
  const sum = terms.reduce((total, term) => total + Number(term), 0);
  const value = relative ? (current ?? 0) + sum : sum;
  if (value < 0) return { error: `Queda en ${value}: el stock informado no puede ser negativo.` };
  const pretty = (expression: string) => expression.replace(/([+-])/g, " $1 ").trim();
  const detail = relative ? `${current ?? 0} ${pretty(clean)}` : terms.length > 1 ? pretty(clean) : String(value);
  return { value, detail };
}

// undefined = no se entiende; null = vacío.
export function parseInformado(value: unknown): number | null | undefined {
  if (value === null) return null;
  const clean = typeof value === "number" ? String(value) : typeof value === "string" ? value.trim() : undefined;
  if (clean === undefined) return undefined;
  if (!clean) return null;
  return /^-?\d{1,9}$/.test(clean) ? Number(clean) : undefined;
}
