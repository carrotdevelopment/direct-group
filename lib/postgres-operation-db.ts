import "server-only";

import * as XLSX from "xlsx";
import { Prisma } from "../node_modules/.prisma/excel-client";
import { excelPostgres } from "@/lib/excel-postgres-client";
import {
  egressSchemas,
  incomeSchema,
  type EgressClient,
  type EgressRow,
  type TangoIncomeFilters,
  type TangoIncomeRow,
  type TangoIncomeSummary,
  type TangoIncomeViewSummary,
} from "@/lib/operation-excel-db";
import { TANGO_ONLY_PURCHASES_FROM } from "@/lib/stock-operations";
import { filterByClientScope, type ClientScope } from "@/lib/client-scope";

function text(value: unknown) {
  return String(value ?? "").trim();
}

function number(value: { toString(): string } | number | null | undefined) {
  if (value == null) return 0;
  const parsed = Number(value.toString());
  return Number.isFinite(parsed) ? parsed : 0;
}

function normalizeSearch(value: unknown) {
  return text(value)
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}

function displayDate(value: Date | null) {
  if (!value) return "";
  return `${String(value.getUTCDate()).padStart(2, "0")}/${String(
    value.getUTCMonth() + 1,
  ).padStart(2, "0")}/${value.getUTCFullYear()}`;
}

function isoDateFromParts(day: number | null, month: number | null, year: number | null) {
  if (!day || !month || !year) return "";
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export const UNASSIGNED_CLIENT = "Sin asignar";

// El "Cliente" de Tango (STA22.NOMBRE_SUC) es en realidad el depósito/campaña,
// no el cliente real de DG (un mismo depósito como "Urbano Express" mezcla
// códigos de decenas de clientes distintos), así que nunca se usa. El cliente
// sale del código cliente: 1) Códigos Cliente activos, 2) referencia histórica
// (2012-2026, tango_client_code_map). Sin match queda "Sin asignar" para corregirlo
// en Códigos cliente.

const ACCENTS_FROM = "áàäâéèëêíìïîóòöôúùüûñç";
const ACCENTS_TO = "aaaaeeeeiiiioooouuuunc";

// Equivalente en SQL de normalizeSearch(): minúsculas, sin acentos, sin espacios al borde.
function norm(expression: string) {
  return `translate(lower(btrim(coalesce(${expression}, ''))), '${ACCENTS_FROM}', '${ACCENTS_TO}')`;
}

// Tango codifica los productos de Credicoop como "CREDI4797"; en la plataforma y en las planillas el
// código es "4797". Se unifica al leer para que las compras de Tango sumen al mismo código.
const CREDI_CODE = "'^credi([0-9]+)$'";
function platformCode(expression: string) {
  return `regexp_replace(btrim(coalesce(${expression}, '')), ${CREDI_CODE}, '\\1', 'i')`;
}

// Resuelve el cliente real de cada ingreso en la base con esa prioridad: Códigos
// Cliente activos, referencia histórica, Códigos Cliente desactivados, "Sin asignar". Sin los desactivados, al
// desactivar un código sus ingresos cargados a mano o de Tango dejaban de ser del cliente y el código perdía
// ese stock (y desaparecía de "No vigentes con stock").
const CLIENT_RESOLUTION_CTE = `
  act AS (
    SELECT DISTINCT ON (${norm("codigo_cliente")})
      ${norm("codigo_cliente")} AS k, btrim(coalesce(cliente, '')) AS cliente, btrim(coalesce(codigo_unico, '')) AS codigo_unico
    FROM base_codigo_cliente
    WHERE activo = true
    ORDER BY ${norm("codigo_cliente")}, anio_asignacion DESC, mes_asignacion DESC, id DESC
  ),
  inact AS (
    SELECT DISTINCT ON (${norm("codigo_cliente")})
      ${norm("codigo_cliente")} AS k, btrim(coalesce(cliente, '')) AS cliente
    FROM base_codigo_cliente
    WHERE activo IS NOT TRUE AND anulado IS NULL
    ORDER BY ${norm("codigo_cliente")}, anio_asignacion DESC, mes_asignacion DESC, id DESC
  ),
  hist AS (
    SELECT DISTINCT ON (${norm("client_code")})
      ${norm("client_code")} AS k, btrim(coalesce(client, '')) AS client
    FROM tango_client_code_map
    ORDER BY ${norm("client_code")}, id DESC
  ),
  canon AS (
    SELECT DISTINCT ON (lower(btrim(nombre))) lower(btrim(nombre)) AS k, btrim(nombre) AS nombre
    FROM base_clientes
    ORDER BY lower(btrim(nombre)), id
  )`;
const RESOLVED_CLIENT = `coalesce(canon.nombre, nullif(act.cliente, ''), nullif(hist.client, ''), nullif(inact.cliente, ''), 'Sin asignar')`;
const CLIENT_JOINS = `
    LEFT JOIN hist ON hist.k = t.k
    LEFT JOIN act ON act.k = t.k
    LEFT JOIN inact ON inact.k = t.k
    LEFT JOIN canon ON canon.k = lower(btrim(coalesce(nullif(act.cliente, ''), nullif(hist.client, ''), nullif(inact.cliente, ''), 'Sin asignar')))`;
// En un ingreso, el cliente de la fila manda solo si vino de las planillas (traen el cliente en cada fila y
// Importados y Producteca comparten códigos); los códigos CREDI#### son siempre de Credicoop.
const RESOLVED_INCOME_CLIENT = `coalesce(own.nombre, ${RESOLVED_CLIENT})`;
const INCOME_CLIENT_JOINS = `${CLIENT_JOINS}
    LEFT JOIN canon own ON own.k = CASE
      WHEN t.external_key IS NULL AND t.created_by LIKE 'migracion-excel-%' THEN lower(btrim(coalesce(t.cliente, '')))
      WHEN btrim(coalesce(t.codigo_cliente, '')) ~* ${CREDI_CODE} THEN 'credicoop' END`;
const RESOLVED_INCOME_CTE = Prisma.raw(`${CLIENT_RESOLUTION_CTE},
  r AS (
    SELECT t.id, btrim(coalesce(t.operacion, '')) AS operacion, t.fecha_pedido, btrim(coalesce(t.orden_de_compra, '')) AS orden_de_compra,
      ${platformCode("t.codigo_cliente")} AS codigo_cliente, coalesce(t.cantidad, 0) AS cantidad,
      btrim(coalesce(t.origen_del_pasaje, '')) AS origen, t.fecha_entrega, coalesce(t.entregado, 0) AS entregado,
      btrim(coalesce(t.comentarios, '')) AS comentarios, t.pending_tango_entry, t.created_by, t.updated_at,
      ${RESOLVED_INCOME_CLIENT} AS cliente_res,
      coalesce(act.codigo_unico, '') AS codigo_unico,
      greatest(0, coalesce(t.cantidad, 0) - coalesce(t.entregado, 0)) AS pendiente,
      (t.external_key IS NOT NULL AND t.pasaje_id IS NULL) AS desde_tango
    FROM (SELECT *, ${norm(platformCode("codigo_cliente"))} AS k FROM tango_ingresos) t${INCOME_CLIENT_JOINS}
  )
`);

// Número de una OC sin el punto de venta ni los ceros: "0000100026781", "100026781" y "26781" -> "26781"
// (en Tango va completo; en las planillas, de cualquiera de las formas).
function ocNumber(expression: string) {
  return `ltrim(right(regexp_replace(coalesce(${expression}, ''), '[^0-9]', '', 'g'), 8), '0')`;
}

// OC de Tango con cantidad pendiente de recibir, sumadas por código cliente. El cliente se resuelve
// igual que en los ingresos (por código cliente), no por el depósito de la OC. Por cada OC y código:
// - si ya está cargada en Ingresos a mano o desde las planillas, no se suma (esa compra ya cuenta ahí);
// - a lo pedido se le resta lo que ya entró desde Tango, por si la recepción no quedó vinculada a la OC y
//   Tango la sigue mostrando pendiente.
const PENDING_OC_CTES = `
    oc_ing AS (
      SELECT ${norm(platformCode("codigo_cliente"))} AS k, ${ocNumber("orden_de_compra")} AS n,
        bool_or(external_key IS NULL) AS cargada,
        coalesce(sum(cantidad) FILTER (WHERE external_key IS NOT NULL), 0) AS recibido_tango
      FROM tango_ingresos
      WHERE orden_de_compra ~ '[0-9]'
      GROUP BY 1, 2
    ),
    p AS (
      SELECT t.*, greatest(0, least(t.cantidad_pendiente, t.cantidad_pedida - coalesce(oc_ing.recibido_tango, 0))) AS pendiente
      FROM (SELECT *, ${norm(platformCode("codigo_cliente"))} AS k, ${ocNumber("orden_de_compra")} AS n
        FROM tango_oc_pendientes) t
      LEFT JOIN oc_ing ON oc_ing.k = t.k AND oc_ing.n = t.n AND t.n <> ''
      WHERE oc_ing.cargada IS NOT TRUE
    )`;

export async function readPendingPurchaseOrdersFromPostgres(client: string) {
  const rows = await excelPostgres.$queryRaw<{ codigo_cliente: string; pendiente: number }[]>`
    WITH ${Prisma.raw(CLIENT_RESOLUTION_CTE)},${Prisma.raw(PENDING_OC_CTES)}
    SELECT min(${Prisma.raw(platformCode("t.codigo_cliente"))}) AS codigo_cliente, sum(t.pendiente)::float8 AS pendiente
    FROM p t${Prisma.raw(CLIENT_JOINS)}
    WHERE ${Prisma.raw(norm(RESOLVED_CLIENT))} = ${normalizeSearch(client)}
    GROUP BY t.k
    HAVING sum(t.pendiente) > 0`;
  return rows.map((row) => ({ clientCode: text(row.codigo_cliente), quantity: number(row.pendiente) }));
}

// Cliente al que pertenece un ingreso (resuelto por su código cliente, igual que en la pantalla de Ingresos).
export async function incomeRowClient(id: string) {
  if (!/^\d{1,18}$/.test(id)) return null;
  const rows = await excelPostgres.$queryRaw<{ cliente_res: string }[]>(Prisma.sql`
    WITH ${RESOLVED_INCOME_CTE}
    SELECT cliente_res FROM r WHERE id = ${BigInt(id)}`);
  return rows[0]?.cliente_res ?? null;
}

type IncomeDbRow = {
  id: bigint;
  cliente_res: string;
  operacion: string;
  fecha_display: string | null;
  anio: number | null;
  mes: number | null;
  orden_de_compra: string;
  codigo_cliente: string;
  codigo_unico: string;
  descripcion: string | null;
  cantidad: number;
  origen: string;
  entrega_display: string | null;
  entregado: number;
  pendiente: number;
  comentarios: string;
  pending_tango_entry: boolean;
  created_by: string | null;
  oc_pendiente: boolean;
};

type IncomeAggregate = {
  total: number;
  cantidad: number | null;
  entregado: number | null;
  pendiente: number | null;
  filas_pendientes: number;
  sin_unico: number;
};

function aggregateToSummary(row: IncomeAggregate | undefined): TangoIncomeViewSummary {
  return {
    totalRows: Number(row?.total ?? 0),
    totalQuantity: Number(row?.cantidad ?? 0),
    totalDelivered: Number(row?.entregado ?? 0),
    pendingQuantity: Number(row?.pendiente ?? 0),
    pendingRows: Number(row?.filas_pendientes ?? 0),
    unmatchedRows: Number(row?.sin_unico ?? 0),
  };
}

// Para la pantalla de Ingresos: los ingresos más las OC de Tango que todavía no se recibieron (lo pendiente de
// cada renglón, con la misma cuenta que suma Stock). No tienen fecha de entrega: se filtran por la de pedido.
const INCOME_VIEW_CTE = Prisma.raw(`${CLIENT_RESOLUTION_CTE},
  r0 AS (
    SELECT t.id, btrim(coalesce(t.operacion, '')) AS operacion, t.fecha_pedido, btrim(coalesce(t.orden_de_compra, '')) AS orden_de_compra,
      ${platformCode("t.codigo_cliente")} AS codigo_cliente, coalesce(t.cantidad, 0) AS cantidad,
      btrim(coalesce(t.origen_del_pasaje, '')) AS origen, t.fecha_entrega, coalesce(t.entregado, 0) AS entregado,
      btrim(coalesce(t.comentarios, '')) AS comentarios, t.pending_tango_entry, t.created_by, t.updated_at,
      ${RESOLVED_INCOME_CLIENT} AS cliente_res,
      coalesce(act.codigo_unico, '') AS codigo_unico,
      greatest(0, coalesce(t.cantidad, 0) - coalesce(t.entregado, 0)) AS pendiente,
      false AS oc_pendiente
    FROM (SELECT *, ${norm(platformCode("codigo_cliente"))} AS k FROM tango_ingresos) t${INCOME_CLIENT_JOINS}
  ),${PENDING_OC_CTES},
  r AS (
    SELECT * FROM r0
    UNION ALL
    SELECT -coalesce(nullif(regexp_replace(t.source_id::text, '[^0-9]', '', 'g'), '')::bigint, 0) AS id, 'COMPRA', t.fecha_pedido,
      btrim(coalesce(t.orden_de_compra, '')), ${platformCode("t.codigo_cliente")}, t.pendiente, '', NULL::date, 0,
      'OC de Tango sin recibir', false, NULL, t.updated_at, ${RESOLVED_CLIENT}, coalesce(act.codigo_unico, ''), t.pendiente, true
    FROM p t${CLIENT_JOINS}
    WHERE t.pendiente > 0
  )
`);

function incomeConditions(options: TangoIncomeFilters) {
  const conditions: Prisma.Sql[] = [];
  const clients = (options.clients ?? []).map(normalizeSearch);
  if (clients.length) conditions.push(Prisma.sql`${Prisma.raw(norm("cliente_res"))} = ANY(${clients}::text[])`);
  if (options.operation) conditions.push(Prisma.sql`operacion = ${options.operation}`);
  if (options.years?.length) conditions.push(Prisma.sql`extract(year FROM coalesce(fecha_entrega, CASE WHEN oc_pendiente THEN fecha_pedido END))::int = ANY(${options.years}::int[])`);
  if (options.months?.length) conditions.push(Prisma.sql`extract(month FROM coalesce(fecha_entrega, CASE WHEN oc_pendiente THEN fecha_pedido END))::int = ANY(${options.months}::int[])`);
  if (options.status === "pending") conditions.push(Prisma.sql`pendiente > 0`);
  if (options.status === "complete") conditions.push(Prisma.sql`pendiente <= 0`);
  if (options.status === "without-order-date") conditions.push(Prisma.sql`(pendiente <= 0 AND fecha_pedido IS NULL)`);
  const query = normalizeSearch(options.search);
  if (query) {
    const haystack = norm(
      "concat_ws(E'\\x01', cliente_res, operacion, orden_de_compra, codigo_cliente, codigo_unico, origen, comentarios)",
    );
    conditions.push(Prisma.sql`strpos(${Prisma.raw(haystack)}, ${query}) > 0`);
  }
  return conditions.length ? Prisma.sql`WHERE ${Prisma.join(conditions, " AND ")}` : Prisma.empty;
}

type IncomeWindowTotals = {
  t_total: number;
  t_cantidad: number | null;
  t_entregado: number | null;
  t_pendiente: number | null;
  t_filas_pendientes: number;
  t_sin_unico: number;
};

type IncomeGroup = IncomeAggregate & {
  cliente_res: string;
  operacion: string;
  anio: number | null;
  origen: string;
  ultima: Date | null;
};

// Totales globales y opciones de filtros: no dependen de los filtros elegidos y
// recorrer toda la tabla es lo más caro, así que se reutilizan unos segundos.
const GROUPS_TTL_MS = 30_000;
let groupsCache: { at: number; data: Promise<IncomeGroup[]> } | null = null;

export function invalidateIncomeGroups() {
  groupsCache = null;
}

function readIncomeGroups() {
  if (groupsCache && Date.now() - groupsCache.at < GROUPS_TTL_MS) return groupsCache.data;
  const data = excelPostgres.$queryRaw<IncomeGroup[]>(Prisma.sql`
    WITH ${RESOLVED_INCOME_CTE}
    SELECT cliente_res, operacion, extract(year FROM fecha_entrega)::int AS anio, origen,
      max(updated_at) AS ultima, count(*)::int AS total, sum(cantidad)::float8 AS cantidad,
      sum(entregado)::float8 AS entregado, sum(pendiente)::float8 AS pendiente,
      (count(*) FILTER (WHERE pendiente > 0))::int AS filas_pendientes,
      (count(*) FILTER (WHERE codigo_unico = ''))::int AS sin_unico
    FROM r GROUP BY 1, 2, 3, 4`);
  groupsCache = { at: Date.now(), data };
  data.catch(() => {
    if (groupsCache?.data === data) groupsCache = null;
  });
  return data;
}

// Todo el filtrado, orden y totales se resuelven en PostgreSQL: antes se traían
// las ~128 mil filas a memoria en cada consulta (cada filtro, cada carga de página).
// scope limita los totales y las opciones de los filtros a los clientes que puede ver el usuario; las filas
// ya vienen limitadas por options.clients.
export async function readTangoIncomeViewFromPostgres(options: TangoIncomeFilters = {}, scope: ClientScope = null) {
  const where = incomeConditions(options);
  const limit = Math.max(1, Math.min(Number(options.limit ?? 750), 5000));

  // Los totales del filtro salen de funciones de ventana sobre el mismo recorrido
  // que trae las filas: se calculan antes del LIMIT. El filtro va en un CTE materializado:
  // con el LIMIT a la vista, PostgreSQL elegía cruzar cada ingreso contra todos los
  // códigos cliente uno por uno (pensando que leería pocas filas) y la carga tardaba
  // 15-60 s; filtrando aparte usa hash joins y tarda decenas de milisegundos.
  const [rows, groups] = await Promise.all([
    excelPostgres.$queryRaw<(IncomeDbRow & IncomeWindowTotals)[]>(Prisma.sql`
      WITH ${INCOME_VIEW_CTE},
      f AS MATERIALIZED (SELECT * FROM r ${where}),
      -- Descripción de cada código único (un producto por código: el activo primero). Se cruza con un hash
      -- join: buscarla fila por fila tardaba segundos porque no hay índice por lower(codigo_unico).
      prod AS (
        SELECT DISTINCT ON (lower(codigo_unico)) lower(codigo_unico) AS k, producto
        FROM base_productos WHERE coalesce(codigo_unico, '') <> ''
        ORDER BY lower(codigo_unico), activo DESC, id
      )
      SELECT id, cliente_res, operacion, to_char(fecha_pedido, 'DD/MM/YYYY') AS fecha_display,
        extract(year FROM fecha_pedido)::int AS anio, extract(month FROM fecha_pedido)::int AS mes,
        orden_de_compra, codigo_cliente, codigo_unico, prod.producto AS descripcion,
        cantidad::float8 AS cantidad, origen,
        to_char(fecha_entrega, 'DD/MM/YYYY') AS entrega_display, entregado::float8 AS entregado,
        pendiente::float8 AS pendiente, comentarios, pending_tango_entry, created_by, oc_pendiente,
        (count(*) OVER ())::int AS t_total, (sum(cantidad) OVER ())::float8 AS t_cantidad,
        (sum(entregado) OVER ())::float8 AS t_entregado, (sum(pendiente) OVER ())::float8 AS t_pendiente,
        (count(*) FILTER (WHERE pendiente > 0) OVER ())::int AS t_filas_pendientes,
        (count(*) FILTER (WHERE codigo_unico = '') OVER ())::int AS t_sin_unico
      FROM f LEFT JOIN prod ON prod.k = lower(f.codigo_unico)
      ORDER BY oc_pendiente DESC, fecha_entrega DESC NULLS LAST, fecha_pedido DESC NULLS LAST, f.id DESC
      LIMIT ${limit}`),
    readIncomeGroups(),
  ]).then(([incomeRows, allGroups]) => [incomeRows, filterByClientScope(scope, allGroups, (group) => group.cliente_res)] as const);

  const filteredAggregate: IncomeAggregate[] = rows.length
    ? [{
        total: rows[0].t_total,
        cantidad: rows[0].t_cantidad,
        entregado: rows[0].t_entregado,
        pendiente: rows[0].t_pendiente,
        filas_pendientes: rows[0].t_filas_pendientes,
        sin_unico: rows[0].t_sin_unico,
      }]
    : [];

  const totals = aggregateToSummary({
    total: groups.reduce((sum, g) => sum + Number(g.total), 0),
    cantidad: groups.reduce((sum, g) => sum + Number(g.cantidad ?? 0), 0),
    entregado: groups.reduce((sum, g) => sum + Number(g.entregado ?? 0), 0),
    pendiente: groups.reduce((sum, g) => sum + Number(g.pendiente ?? 0), 0),
    filas_pendientes: groups.reduce((sum, g) => sum + Number(g.filas_pendientes), 0),
    sin_unico: groups.reduce((sum, g) => sum + Number(g.sin_unico), 0),
  });
  const lastUpdated = groups.reduce<Date | null>(
    (latest, g) => (g.ultima && (!latest || g.ultima > latest) ? g.ultima : latest),
    null,
  );

  const summary: TangoIncomeSummary = {
    exists: true,
    filePath: "PostgreSQL / tango_ingresos",
    lastUpdated: lastUpdated?.toISOString() ?? null,
    totalRows: totals.totalRows,
    clients: new Set(groups.map((g) => normalizeSearch(g.cliente_res))).size,
    operations: new Set(groups.map((g) => normalizeSearch(g.operacion))).size,
    totalQuantity: totals.totalQuantity,
    totalDelivered: totals.totalDelivered,
    pendingQuantity: totals.pendingQuantity,
    pendingRows: totals.pendingRows,
  };

  const mappedRows: TangoIncomeRow[] = rows.map((row) => {
    const status = row.pendiente > 0 ? "pending" : !row.fecha_display ? "without-order-date" : "complete";
    return {
      id: row.id.toString(),
      rowIndex: Number(row.id),
      client: row.cliente_res,
      operation: row.operacion,
      orderDate: row.fecha_display ?? "",
      orderYear: row.anio,
      orderMonth: row.mes,
      orderNumber: row.orden_de_compra,
      clientCode: row.codigo_cliente,
      uniqueCode: row.codigo_unico,
      description: row.descripcion ?? "",
      quantity: row.cantidad,
      source: row.origen,
      deliveryDate: row.entrega_display ?? "",
      delivered: row.entregado,
      pending: row.pendiente,
      comments: row.comentarios,
      status,
      pendingTangoEntry: row.pending_tango_entry,
      // Lo migrado de las planillas no se cargó a mano en la web: no lleva el cartel "Falta cargar en Tango".
      manualEntry: Boolean(row.created_by) && !row.created_by?.startsWith("migracion-excel-"),
      tangoPendingOrder: row.oc_pendiente,
    };
  });

  return {
    rows: mappedRows,
    totalFiltered: Number(filteredAggregate[0]?.total ?? 0),
    viewSummary: aggregateToSummary(filteredAggregate[0]),
    summary,
    options: {
      clients: Array.from(new Set(groups.map((g) => g.cliente_res))).sort((a, b) => a.localeCompare(b)),
      operations: Array.from(new Set(groups.map((g) => g.operacion))).sort((a, b) => a.localeCompare(b)),
      years: Array.from(new Set(groups.map((g) => g.anio).filter((year): year is number => year !== null))).sort(
        (a, b) => b - a,
      ),
      origins: Array.from(new Set(groups.map((g) => g.origen).filter(Boolean))).sort((a, b) => a.localeCompare(b, "es")),
    },
  };
}

export async function readIncomeRowsFromPostgres(options: {
  client?: string;
  month?: number;
  year?: number;
  limit?: number;
} = {}) {
  const rows = await excelPostgres.excelIncome.findMany({
    where: {
      client: options.client ? { equals: options.client, mode: "insensitive" } : undefined,
      orderMonth: options.month,
      orderYear: options.year,
    },
    orderBy: { id: "desc" },
    take: options.limit && Number.isSafeInteger(options.limit) ? options.limit : undefined,
  });
  return rows.map((row) => ({
    Cliente: text(row.client),
    Operación: text(row.operation),
    "Día pedido": row.orderDay ?? "",
    "Mes pedido": row.orderMonth ?? "",
    "Año pedido": row.orderYear ?? "",
    "Orden de compra": text(row.purchaseOrder),
    "Código Cliente": text(row.clientCode),
    Cantidad: number(row.quantity),
    "Origen del pasaje": text(row.transferOrigin),
    "Día entrega": row.deliveryDay ?? "",
    "Mes entrega": row.deliveryMonth ?? "",
    "Año entrega": row.deliveryYear ?? "",
    Entregado: number(row.deliveredQuantity),
    Comentarios: text(row.comments),
    __rowIndex: Number(row.id),
  }));
}

type StockIncomeGroup = { codigo_cliente: string; operacion: string; cantidad: number | null; entregado: number | null; primera_entrega: Date | null };

// Ingresos y egresos de un cliente, ya sumados por código y operación en la base. El cliente de cada
// ingreso se resuelve con la misma prioridad que la página de Ingresos (RESOLVED_INCOME_CTE).
export async function readStockOperationRowsFromPostgres(client = "Santander") {
  const wantedClient = normalizeSearch(client);
  const operationKey = Prisma.raw(`upper(${norm("operacion")})`);
  const [incomeGroups, egressGroups] = await Promise.all([
    excelPostgres.$queryRaw<StockIncomeGroup[]>`
      WITH ${RESOLVED_INCOME_CTE}
      SELECT min(codigo_cliente) AS codigo_cliente, min(operacion) AS operacion,
        sum(cantidad)::float8 AS cantidad, sum(entregado)::float8 AS entregado,
        min(fecha_entrega) FILTER (WHERE ${operationKey} IN ('COMPRA', 'PASAJE')) AS primera_entrega
      FROM r
      WHERE ${Prisma.raw(norm("cliente_res"))} = ${wantedClient}
        AND NOT (r.desde_tango AND r.fecha_entrega >= ${TANGO_ONLY_PURCHASES_FROM}::date AND ${operationKey} <> 'COMPRA')
      GROUP BY ${Prisma.raw(norm("codigo_cliente"))}, ${operationKey}`,
    excelPostgres.egress.groupBy({
      by: ["clientCode", "operation"],
      where: {
        client: { equals: client.trim(), mode: "insensitive" },
        deletedAt: null,
      },
      _sum: { quantity: true },
      _min: { date: true },
    }),
  ]);

  const incomes: Array<Record<string, unknown>> = incomeGroups.map((group) => ({
    "Código Cliente": text(group.codigo_cliente),
    Operación: text(group.operacion),
    Cantidad: number(group.cantidad),
    Entregado: number(group.entregado),
  }));

  // Primera entrega (compra o pasaje) de cada código, para la vigencia y las transacciones por día.
  const earliestByCode = new Map<string, { clientCode: string; deliveryDate: Date }>();
  for (const group of incomeGroups) {
    if (!group.primera_entrega) continue;
    const key = normalizeSearch(group.codigo_cliente);
    const current = earliestByCode.get(key);
    if (!current || group.primera_entrega < current.deliveryDate) {
      earliestByCode.set(key, { clientCode: text(group.codigo_cliente), deliveryDate: group.primera_entrega });
    }
  }
  for (const entry of earliestByCode.values()) {
    incomes.push({
      "Código Cliente": entry.clientCode,
      Operación: "COMPRA",
      Cantidad: 0,
      Entregado: 0,
      "Día entrega": entry.deliveryDate.getUTCDate(),
      "Mes entrega": entry.deliveryDate.getUTCMonth() + 1,
      "Año entrega": entry.deliveryDate.getUTCFullYear(),
    });
  }

  const egresses: Array<Record<string, unknown>> = egressGroups.map((row) => ({
    SKU: text(row.clientCode),
    Operación: text(row.operation),
    Cantidad: number(row._sum.quantity),
    // Primer movimiento de esa operación (para la vigencia: un canje puede ser anterior a la entrega).
    "Primera fecha": row._min.date ? row._min.date.toISOString().slice(0, 10) : "",
  }));
  return { incomes, egresses };
}

export async function readEgressRowsFromPostgres(options: {
  client?: EgressClient;
  from?: string;
  to?: string;
  limit?: number;
} = {}): Promise<EgressRow[]> {
  if (options.client && options.client !== "Santander") return [];
  const rows = await excelPostgres.excelSantanderEgress.findMany({
    where: {
      date: {
        gte: options.from ? new Date(`${options.from}T00:00:00.000Z`) : undefined,
        lte: options.to ? new Date(`${options.to}T23:59:59.999Z`) : undefined,
      },
    },
    orderBy: { id: "desc" },
    take:
      options.limit && Number.isSafeInteger(options.limit) && options.limit < 1_000_000
        ? options.limit
        : undefined,
  });
  return rows.map((row) => ({
    Dia: row.day ?? "", Mes: row.month ?? "", Año: row.year ?? "",
    "Nro guia": text(row.guideNumber), Fecha: row.date ? displayDate(row.date) : "",
    ID: text(row.legacyId), SKU: text(row.sku), Localidad: text(row.locality),
    Provincia: text(row.province), CP: text(row.postalCode),
    Cantidad: row.quantity == null ? text(row.quantityOriginal) : number(row.quantity),
    Operación: text(row.operation), Destino: text(row.destination), Comentario: text(row.comment),
    __rowIndex: Number(row.id), __client: "Santander", __date: row.date
      ? row.date.toISOString().slice(0, 10)
      : isoDateFromParts(row.day, row.month, row.year),
  }));
}

function getValue(row: Record<string, unknown>, aliases: string[]) {
  for (const alias of aliases) {
    if (Object.hasOwn(row, alias)) return row[alias];
  }
  const targets = new Set(aliases.map(normalizeSearch));
  return Object.entries(row).find(([key]) => targets.has(normalizeSearch(key)))?.[1];
}

function parsedNumber(value: unknown) {
  const parsed = Number(text(value).replace(",", "."));
  return Number.isFinite(parsed) ? parsed : null;
}

function parsedDate(value: unknown) {
  const raw = text(value);
  if (!raw) return null;
  const [first, second, yearText] = raw.split(/[\/-]/).map(Number);
  if (first && second && yearText) {
    const year = yearText < 100 ? 2000 + yearText : yearText;
    const month = first <= 12 ? first : second;
    const day = first <= 12 ? second : first;
    return new Date(Date.UTC(year, month - 1, day));
  }
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? null : date;
}

export async function appendSantanderEgressRecords(records: Record<string, unknown>[]) {
  const data = records.map((row) => ({
    day: parsedNumber(getValue(row, ["Dia", "Día"])),
    month: parsedNumber(getValue(row, ["Mes"])),
    year: parsedNumber(getValue(row, ["Año", "Anio"])),
    guideNumber: text(getValue(row, ["Nro guia"])),
    date: parsedDate(getValue(row, ["Fecha"])),
    legacyId: text(getValue(row, ["ID"])),
    sku: text(getValue(row, ["SKU"])),
    locality: text(getValue(row, ["Localidad"])),
    province: text(getValue(row, ["Provincia"])),
    postalCode: text(getValue(row, ["CP"])),
    quantity: parsedNumber(getValue(row, ["Cantidad"])),
    operation: text(getValue(row, ["Operación", "Operacion"])),
    destination: text(getValue(row, ["Destino"])),
    comment: text(getValue(row, ["Comentario", "Comentarios"])),
  })).filter((row) => Object.values(row).some((value) => value !== "" && value !== null));
  if (data.length) await excelPostgres.excelSantanderEgress.createMany({ data });
  return { insertedRows: data.length, totalRows: await excelPostgres.excelSantanderEgress.count() };
}

export function parseSantanderEgressWorkbook(buffer: Buffer) {
  const workbook = XLSX.read(buffer, { type: "buffer", cellDates: false });
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: "", raw: false });
  const expected = egressSchemas.Santander.map(normalizeSearch);
  const received = Object.keys(rows[0] ?? {}).map(normalizeSearch);
  const missing = expected.filter((header) => !received.includes(header));
  if (missing.length) {
    return { ok: false as const, message: "La estructura del archivo no coincide con Santander.", receivedHeaders: Object.keys(rows[0] ?? {}) };
  }
  return { ok: true as const, rows };
}

export async function updateSantanderEgress(id: number, values: Record<string, unknown>) {
  const existing = await excelPostgres.excelSantanderEgress.findUnique({ where: { id: BigInt(id) } });
  if (!existing) return false;
  const row = (await appendData(values));
  await excelPostgres.excelSantanderEgress.update({ where: { id: BigInt(id) }, data: row });
  return true;
}

async function appendData(row: Record<string, unknown>) {
  return {
    day: parsedNumber(getValue(row, ["Dia", "Día"])), month: parsedNumber(getValue(row, ["Mes"])),
    year: parsedNumber(getValue(row, ["Año", "Anio"])), guideNumber: text(getValue(row, ["Nro guia"])),
    date: parsedDate(getValue(row, ["Fecha"])), legacyId: text(getValue(row, ["ID"])),
    sku: text(getValue(row, ["SKU"])), locality: text(getValue(row, ["Localidad"])),
    province: text(getValue(row, ["Provincia"])), postalCode: text(getValue(row, ["CP"])),
    quantity: parsedNumber(getValue(row, ["Cantidad"])), operation: text(getValue(row, ["Operación", "Operacion"])),
    destination: text(getValue(row, ["Destino"])), comment: text(getValue(row, ["Comentario", "Comentarios"])),
  };
}

export async function deleteSantanderEgresses(ids: number[]) {
  const valid = ids.filter((id) => Number.isSafeInteger(id) && id > 0).map(BigInt);
  if (!valid.length) return 0;
  const result = await excelPostgres.excelSantanderEgress.deleteMany({ where: { id: { in: valid } } });
  return result.count;
}

export async function getEgressSummaryFromPostgres() {
  const santander = await excelPostgres.excelSantanderEgress.count();
  return (Object.keys(egressSchemas) as EgressClient[]).map((client) => ({
    client,
    columns: egressSchemas[client].length,
    rows: client === "Santander" ? santander : 0,
    exists: client === "Santander",
  }));
}

export { incomeSchema };
