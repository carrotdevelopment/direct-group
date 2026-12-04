import "server-only";
import { excelPostgres } from "@/lib/excel-postgres-client";
import { canjesByBank } from "@/lib/producteca-banks";

// Canjes de Producteca por código y banco. El canal sale de la fila original del archivo importado.
export async function readProductecaCanjesByBank() {
  const groups = await excelPostgres.$queryRaw<{ code: string; channel: string | null; quantity: number }[]>`
    select e.codigo_cliente as code, r.datos_originales->>'Canal' as channel, sum(e.cantidad)::float8 as quantity
    from egresos e
    left join egresos_raw_backup r on r.id = e.raw_row_id
    where lower(trim(e.cliente)) = 'producteca' and e.deleted_at is null and upper(trim(e.operacion)) = 'CANJE'
      and e.codigo_cliente is not null
    group by 1, 2`;
  return canjesByBank(groups);
}
