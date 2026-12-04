import "server-only";
import { excelPostgres } from "@/lib/excel-postgres-client";
import type { InformadoMove, SavedInformado } from "@/lib/stock-informado";

type Row = { code: string; quantity: number | null; overIncome: boolean; updatedBy: string; updatedAt: Date };

const toMap = (rows: Row[]) =>
  new Map<string, SavedInformado>(rows.map(({ code, updatedAt, ...row }) => [code, { ...row, updatedAt: updatedAt.toISOString() }]));

type MoveRow = { code: string; before: number | null; after: number | null; detail: string | null; user: string; at: Date };

// Informado por código de cliente, en minúsculas, con sus últimos cambios (el más nuevo primero).
export async function readInformado(client: string) {
  const name = client.trim().toLowerCase();
  const [rows, moves] = await Promise.all([
    excelPostgres.$queryRaw<Row[]>`
      select codigo_cliente as code, cantidad::float8 as quantity, sobre_ingreso as "overIncome", updated_by as "updatedBy", updated_at as "updatedAt"
      from stock_informado where cliente = ${name}`,
    excelPostgres.$queryRaw<MoveRow[]>`
      select code, before, after, detail, "user", at from (
        select codigo_cliente as code, anterior::float8 as before, nuevo::float8 as after, detalle as detail, usuario as "user",
          created_at as at, row_number() over (partition by codigo_cliente order by created_at desc, id desc) as n
        from stock_informado_movimientos where cliente = ${name}
      ) m where n <= 30 order by at desc`.catch(() => [] as MoveRow[]),
  ]);
  const map = toMap(rows);
  const history = new Map<string, InformadoMove[]>();
  for (const move of moves) {
    const list = history.get(move.code) ?? [];
    list.push({ before: move.before, after: move.after, detail: move.detail ?? "", user: move.user, at: move.at.toISOString() });
    history.set(move.code, list);
  }
  for (const [code, saved] of map) saved.history = history.get(code) ?? [];
  return map;
}

export type InformadoChange = { code: string; quantity: number | null; previous?: number | null; detail?: string };

// Guarda los códigos que existen en el cliente, como número fijo, deja el cambio en el historial y devuelve cómo
// quedaron.
export async function saveInformado(client: string, values: InformadoChange[], user: string) {
  const name = client.trim().toLowerCase();
  const byCode = new Map(values.map((item) => [item.code.trim().toLowerCase(), item]));
  const wanted = JSON.stringify([...byCode].map(([code, item]) => ({ code, quantity: item.quantity })));
  const moves = JSON.stringify(
    [...byCode]
      .filter(([, item]) => item.previous === undefined || item.previous !== item.quantity)
      .map(([code, item]) => ({ code, before: item.previous ?? null, after: item.quantity, detail: (item.detail ?? "").slice(0, 100) })),
  );
  const saved = toMap(await excelPostgres.$queryRaw<Row[]>`
    insert into stock_informado (cliente, codigo_cliente, cantidad, sobre_ingreso, updated_by, updated_at)
    select ${name}::text, v.code, v.quantity, false, ${user}::text, now()
    from jsonb_to_recordset(${wanted}::jsonb) as v(code text, quantity numeric)
    where exists (select 1 from base_codigo_cliente b where lower(trim(b.cliente)) = ${name} and lower(trim(b.codigo_cliente)) = v.code)
    on conflict (cliente, codigo_cliente) do update
      set cantidad = excluded.cantidad, sobre_ingreso = false, updated_by = excluded.updated_by, updated_at = now()
    returning codigo_cliente as code, cantidad::float8 as quantity, sobre_ingreso as "overIncome", updated_by as "updatedBy", updated_at as "updatedAt"`);
  // El historial es registro: si falla, el informado ya quedó guardado.
  await excelPostgres.$executeRaw`
    insert into stock_informado_movimientos (cliente, codigo_cliente, anterior, nuevo, detalle, usuario)
    select ${name}::text, v.code, v.before, v.after, nullif(v.detail, ''), ${user}::text
    from jsonb_to_recordset(${moves}::jsonb) as v(code text, before numeric, after numeric, detail text)
    where v.code in (select jsonb_array_elements_text(${JSON.stringify([...saved.keys()])}::jsonb))`.catch((error) => {
    console.error("No se pudo guardar el historial del stock informado", error);
  });
  return saved;
}
