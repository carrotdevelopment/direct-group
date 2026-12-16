// Solicitud de pasaje de stock a Urbano (Excel): lectura de la planilla y resolución de cada fila.
// Sin dependencias de servidor: lo usa la pantalla para leer el archivo y el servidor para validarlo.
//
// La planilla trae, por fila: FECHA · SH · SKU VIEJO · DESCRIPCION · CANT (origen) y
// SH · SKU NUEVO · DESCRIPCION · CANT (destino). El cliente sale del shipper de Urbano (SH), y el
// código cliente decide cuando el shipper corresponde a más de un cliente. Si el código es de otro
// cliente que el del shipper, se usa el dueño del código y la fila queda con aviso. Las filas donde
// origen y destino son del mismo cliente son cambios de código del mismo producto: no se cargan como
// pasajes (status "excluded"), se hacen desde otra sección. Pampa y Amex son la excepción: ahí un pasaje al
// mismo cliente (con otro código cliente) es un pasaje común.

import { allowsSameClientPasaje } from "@/lib/pasaje-same-client";
import { pasajeDayProblem } from "@/lib/pasaje-request-day";

export type SolicitudRow = {
  row: number;
  requestDate: string | null;
  fromShipper: string;
  fromClientCode: string;
  fromDescription: string;
  fromQuantity: number | null;
  toShipper: string;
  toClientCode: string;
  toDescription: string;
  toQuantity: number | null;
  // Origen y destino con distinto código único: solo se carga si quien lo pide confirma que es un cambio de
  // producto aprobado (por ejemplo, el banco aprobó el producto con otro código) y escribe el motivo.
  productChangeReason?: string;
};

// Motivo mínimo para confirmar un cambio de producto (que no alcance con un espacio o una letra).
export const PRODUCT_CHANGE_MIN_REASON = 5;

export type ClientCodeRecord = { client: string; clientCode: string; uniqueCode: string; active: boolean; voided: boolean };
export type ShipperRecord = { code: string; name: string; clients: string[]; active: boolean };

export type ResolvedRow = SolicitudRow & {
  status: "ok" | "warning" | "error" | "excluded";
  messages: string[];
  fromClient: string | null;
  toClient: string | null;
  uniqueCode: string | null;
  quantity: number | null;
  // Origen y destino son productos distintos: confirmado (con motivo) o esperando la confirmación.
  productChange?: { from: string; to: string; confirmed: boolean } | null;
};

const normalize = (value: unknown) =>
  String(value ?? "").normalize("NFD").replace(/\p{Diacritic}/gu, "").replace(/\s+/g, " ").trim().toLowerCase();
const text = (value: unknown) => String(value ?? "").trim();

function number(value: unknown) {
  const raw = text(value).replace(",", ".");
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

function isoDate(value: unknown) {
  const raw = text(value);
  if (/^\d{5}(\.\d+)?$/.test(raw)) {
    const serial = Math.floor(Number(raw));
    if (serial > 30000 && serial < 80000) return new Date(Date.UTC(1899, 11, 30) + serial * 86_400_000).toISOString().slice(0, 10);
  }
  const local = raw.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})/);
  if (local) return `${local[3].length === 2 ? "20" + local[3] : local[3]}-${local[2].padStart(2, "0")}-${local[1].padStart(2, "0")}`;
  const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return iso ? `${iso[1]}-${iso[2]}-${iso[3]}` : null;
}

// Lee la hoja de la solicitud: busca la fila de títulos (la que tiene "SKU VIEJO" y "SKU NUEVO") y
// toma cada columna por su título. firstRow es la fila de Excel (desde 1) donde empieza la matriz,
// para informar los números de fila como los ve el usuario.
export function parseSolicitudSheet(matrix: unknown[][], firstRow = 1): SolicitudRow[] {
  const headerIndex = matrix.findIndex((row) => {
    const cells = row.map(normalize);
    return cells.includes("sku viejo") && cells.includes("sku nuevo");
  });
  if (headerIndex < 0) throw new Error('No encontré la fila de títulos de la solicitud (con "SKU VIEJO" y "SKU NUEVO").');
  const header = matrix[headerIndex].map(normalize);
  const oldSku = header.indexOf("sku viejo");
  const newSku = header.indexOf("sku nuevo");
  const last = (name: string, before: number) => header.slice(0, before).lastIndexOf(name);
  const next = (name: string, after: number, until = header.length) => {
    const found = header.slice(after + 1, until).findIndex((cell) => cell === name);
    return found < 0 ? -1 : after + 1 + found;
  };
  const columns = {
    date: header.indexOf("fecha"),
    fromShipper: last("sh", oldSku),
    fromDescription: next("descripcion", oldSku, newSku),
    fromQuantity: next("cant", oldSku, newSku),
    toShipper: last("sh", newSku),
    toDescription: next("descripcion", newSku),
    toQuantity: next("cant", newSku),
  };
  const cell = (row: unknown[], index: number) => (index >= 0 ? row[index] : "");
  return matrix
    .slice(headerIndex + 1)
    .map((row, offset) => ({ row, number: firstRow + headerIndex + offset + 1 }))
    .filter(({ row }) => text(row[oldSku]) || text(row[newSku]))
    .map(({ row, number: excelRow }) => ({
      row: excelRow,
      requestDate: isoDate(cell(row, columns.date)),
      fromShipper: text(cell(row, columns.fromShipper)),
      fromClientCode: text(row[oldSku]),
      fromDescription: text(cell(row, columns.fromDescription)),
      fromQuantity: number(cell(row, columns.fromQuantity)),
      toShipper: text(cell(row, columns.toShipper)),
      toClientCode: text(row[newSku]),
      toDescription: text(cell(row, columns.toDescription)),
      toQuantity: number(cell(row, columns.toQuantity)),
    }));
}

type Side = { client: string; uniqueCode: string } | { error: string };

function resolveSide(
  label: "origen" | "destino",
  clientCode: string,
  shipperCode: string,
  codes: Map<string, ClientCodeRecord[]>,
  shippers: Map<string, ShipperRecord>,
  warnings: string[],
): Side {
  if (!clientCode) return { error: `Falta el código del ${label}.` };
  const shipper = shippers.get(normalize(shipperCode));
  const shipperClients = new Set((shipper?.clients ?? []).map(normalize));
  // El origen puede ser un código que se da de baja (SKU viejo); el destino tiene que estar vigente.
  const candidates = (codes.get(normalize(clientCode)) ?? []).filter((code) => !code.voided && (label === "origen" || code.active));
  if (candidates.length === 0) {
    const inactive = label === "destino" && (codes.get(normalize(clientCode)) ?? []).some((code) => !code.voided);
    return { error: inactive ? `El código ${clientCode} (destino) no está vigente.` : `El código ${clientCode} (${label}) no está en Códigos cliente.` };
  }
  const byShipper = candidates.filter((code) => shipperClients.has(normalize(code.client)));
  let pool = byShipper.length ? byShipper : candidates;
  // Si el código está en varios clientes y solo uno lo tiene vigente, se usa ese (el resto son asignaciones viejas).
  if (new Set(pool.map((code) => code.client)).size > 1) {
    const activePool = pool.filter((code) => code.active);
    if (new Set(activePool.map((code) => code.client)).size === 1) pool = activePool;
  }
  const clients = [...new Set(pool.map((code) => code.client))];
  if (clients.length > 1) return { error: `El código ${clientCode} (${label}) está asignado a varios clientes: ${clients.join(", ")}.` };
  // Del mismo cliente puede haber varias asignaciones: se prefiere la vigente.
  const chosen = pool.find((code) => code.active) ?? pool[0];
  if (!shipper) {
    warnings.push(`El shipper ${shipperCode || "(vacío)"} del ${label} no está en la tabla de shippers: se usa el cliente del código, ${chosen.client}.`);
  } else if (!byShipper.length) {
    warnings.push(`El shipper ${shipper.code} (${shipper.name}) del ${label} no corresponde al código ${clientCode}, que es de ${chosen.client}: se usa ${chosen.client}.`);
  }
  return { client: chosen.client, uniqueCode: chosen.uniqueCode };
}

// Fecha de solicitud razonable y de martes o jueves: un error de tipeo ("01-12-200126") la mandaba al 2001 y el pasaje no salía en
// la exportación por fechas para Urbano.
export const REQUEST_DATE_MAX_DAYS_BACK = 90;
export const REQUEST_DATE_MAX_DAYS_AHEAD = 30;
export function requestDateProblem(requestDate: string | null, today = new Date()) {
  // La pantalla completa la fecha vacía con el próximo martes o jueves: si llega sin fecha es que no se entendió.
  if (!requestDate) return "Falta la fecha de solicitud o no se entiende: escribila como dd/mm/aaaa.";
  const day = Date.parse(`${requestDate}T12:00:00Z`);
  const now = Date.parse(`${today.toISOString().slice(0, 10)}T12:00:00Z`);
  const [year, month, date] = requestDate.split("-");
  const shown = `${date}/${month}/${year}`;
  if (Number.isNaN(day) || new Date(day).toISOString().slice(0, 10) !== requestDate) return `La fecha de solicitud ${shown} no es una fecha válida.`;
  const days = Math.round((day - now) / 86_400_000);
  if (days < -REQUEST_DATE_MAX_DAYS_BACK) return `La fecha de solicitud ${shown} es de hace más de ${REQUEST_DATE_MAX_DAYS_BACK} días: revisala.`;
  if (days > REQUEST_DATE_MAX_DAYS_AHEAD) return `La fecha de solicitud ${shown} es de más de ${REQUEST_DATE_MAX_DAYS_AHEAD} días en el futuro: revisala.`;
  // Los pasajes salen los martes y los jueves, que es cuando se suben a Urbano.
  return pasajeDayProblem(requestDate);
}

// Aviso de la celda Fecha de la grilla, con lo que escribió la persona (vacía no avisa: toma la propuesta).
export function gridDateProblem(value: string, today = new Date()) {
  if (!value.trim()) return "";
  return requestDateProblem(isoDate(value), today) ?? "";
}

export function resolveSolicitud(rows: SolicitudRow[], codeList: ClientCodeRecord[], shipperList: ShipperRecord[], today = new Date()): ResolvedRow[] {
  const codes = new Map<string, ClientCodeRecord[]>();
  for (const code of codeList) {
    const key = normalize(code.clientCode);
    codes.set(key, [...(codes.get(key) ?? []), code]);
  }
  const shippers = new Map(shipperList.map((shipper) => [normalize(shipper.code), shipper]));

  return rows.map((row) => {
    const errors: string[] = [];
    const warnings: string[] = [];
    const from = resolveSide("origen", row.fromClientCode, row.fromShipper, codes, shippers, warnings);
    const to = resolveSide("destino", row.toClientCode, row.toShipper, codes, shippers, warnings);
    if ("error" in from) errors.push(from.error);
    if ("error" in to) errors.push(to.error);
    let productChange: ResolvedRow["productChange"] = null;
    if ("uniqueCode" in from && "uniqueCode" in to) {
      if (normalize(from.uniqueCode) !== normalize(to.uniqueCode)) {
        const reason = (row.productChangeReason ?? "").trim();
        const confirmed = reason.length >= PRODUCT_CHANGE_MIN_REASON;
        productChange = { from: from.uniqueCode, to: to.uniqueCode, confirmed };
        if (confirmed) warnings.push(`Cambio de producto confirmado: ${row.fromClientCode} (${from.uniqueCode}) pasa a ${row.toClientCode} (${to.uniqueCode}). Motivo: ${reason}.`);
        else errors.push(`El origen (${row.fromClientCode} = ${from.uniqueCode}) y el destino (${row.toClientCode} = ${to.uniqueCode}) no son el mismo producto. Si es un cambio de producto aprobado, confirmalo con el motivo.`);
      } else if (normalize(from.client) === normalize(to.client) && normalize(row.fromClientCode) === normalize(row.toClientCode)) {
        errors.push("El origen y el destino son el mismo código cliente.");
      }
    }
    const dateProblem = requestDateProblem(row.requestDate, today);
    if (dateProblem) errors.push(dateProblem);
    const quantity = row.fromQuantity ?? row.toQuantity;
    if (!quantity || quantity <= 0) errors.push("La cantidad tiene que ser mayor a cero.");
    else if (row.toQuantity !== null && row.fromQuantity !== null && row.toQuantity !== row.fromQuantity) {
      warnings.push(`La cantidad del origen (${row.fromQuantity}) y la del destino (${row.toQuantity}) no coinciden: se solicita ${row.fromQuantity}.`);
    }
    const sameClient =
      !errors.length && "client" in from && "client" in to && normalize(from.client) === normalize(to.client) && !allowsSameClientPasaje(from.client);
    return {
      ...row,
      status: errors.length ? "error" : sameClient ? "excluded" : warnings.length ? "warning" : "ok",
      messages: sameClient
        ? [`Cambio de código del mismo cliente (${"client" in from ? from.client : ""}): no se carga como pasaje: se hace en Códigos cliente, cargando el código nuevo como «Reemplaza a…» (el stock pasa solo).`]
        : [...errors, ...warnings],
      fromClient: "client" in from ? from.client : null,
      toClient: "client" in to ? to.client : null,
      uniqueCode: "uniqueCode" in from ? from.uniqueCode : "uniqueCode" in to ? to.uniqueCode : null,
      quantity: quantity && quantity > 0 ? quantity : null,
      productChange,
    };
  });
}

export type ExistingPasaje = {
  fromClientCode: string;
  toClientCode: string;
  quantity: number;
  requestDate: string | null;
  status: string;
  createdBy: string;
  createdAt: string;
};

const statusText: Record<string, string> = { pending: "pendiente", approved: "aprobado", confirmed: "confirmado", accepted: "aceptado" };

function displayDate(iso: string | null) {
  if (!iso) return "";
  const [year, month, day] = iso.slice(0, 10).split("-");
  return `${day}/${month}/${year}`;
}

// Marca como error las filas que ya están cargadas como pasaje (mismo origen, destino, cantidad y
// fecha de solicitud; los rechazados no cuentan) y avisa las filas repetidas dentro del archivo.
// Evita duplicar pasajes si vuelven a subir la solicitud para cargar una fila corregida.
export function markDuplicates(rows: ResolvedRow[], existing: ExistingPasaje[]): ResolvedRow[] {
  const key = (from: string, to: string, quantity: number | null, date: string | null) =>
    [normalize(from), normalize(to), Number(quantity), (date ?? "").slice(0, 10)].join("|");
  const loaded = new Map<string, ExistingPasaje>();
  for (const pasaje of existing) {
    if (pasaje.status === "rejected") continue;
    loaded.set(key(pasaje.fromClientCode, pasaje.toClientCode, pasaje.quantity, pasaje.requestDate), pasaje);
  }
  const seen = new Map<string, number>();
  return rows.map((row) => {
    if (row.status === "error" || row.status === "excluded") return row;
    const rowKey = key(row.fromClientCode, row.toClientCode, row.quantity, row.requestDate);
    const previous = loaded.get(rowKey);
    if (previous) {
      return {
        ...row,
        status: "error",
        messages: [`Ya está cargado: hay un pasaje igual (${statusText[previous.status] ?? previous.status}) de la solicitud del ${displayDate(previous.requestDate)}, cargado por ${previous.createdBy} el ${displayDate(previous.createdAt)}.`],
      };
    }
    const repeatedRow = seen.get(rowKey);
    seen.set(rowKey, row.row);
    if (repeatedRow) {
      return { ...row, status: "warning", messages: [...row.messages, `Es igual a la fila ${repeatedRow} del archivo.`] };
    }
    return row;
  });
}

// Avisa las filas que piden más de lo que tiene el código origen. available es el stock disponible por
// "cliente|código" (en minúsculas); varias filas del mismo código se van sumando en el orden del archivo.
export function markStockShortages(rows: ResolvedRow[], available: Map<string, number>): ResolvedRow[] {
  const used = new Map<string, number>();
  return rows.map((row) => {
    if ((row.status !== "ok" && row.status !== "warning") || !row.fromClient || !row.quantity) return row;
    const key = `${normalize(row.fromClient)}|${normalize(row.fromClientCode)}`;
    const stock = available.get(key);
    if (stock === undefined) return row;
    const total = (used.get(key) ?? 0) + row.quantity;
    used.set(key, total);
    if (total <= stock) return row;
    const message = total === row.quantity
      ? `Stock insuficiente: ${row.fromClientCode} de ${row.fromClient} tiene ${stock} disponibles y se piden ${row.quantity}.`
      : `Stock insuficiente: ${row.fromClientCode} de ${row.fromClient} tiene ${stock} disponibles y el archivo ya pide ${total} sumando esta fila.`;
    return { ...row, status: "warning", messages: [...row.messages, message] };
  });
}

export type ShipperCodeOption = { client: string; clientCode: string; uniqueCode: string; product: string };

// Códigos que se ofrecen en la grilla para el shipper elegido: los de sus clientes. En el origen entran también
// los no vigentes (el SKU viejo puede estar dado de baja); en el destino, solo los vigentes.
export function shipperCodeOptions(
  shipper: Pick<ShipperRecord, "clients"> | undefined,
  mappings: { client: string; clientCode: string; uniqueCode: string; active: boolean }[],
  side: "origen" | "destino",
  productName: (uniqueCode: string) => string,
): ShipperCodeOption[] {
  if (!shipper) return [];
  const clients = new Set(shipper.clients.map(normalize));
  return mappings
    .filter((m) => m.clientCode && clients.has(normalize(m.client)) && (side === "origen" || m.active))
    .map((m) => ({ client: m.client, clientCode: m.clientCode, uniqueCode: m.uniqueCode, product: productName(m.uniqueCode) }))
    .sort((a, b) => a.clientCode.localeCompare(b.clientCode, "es", { numeric: true }));
}

// ── Ayudas de la grilla de carga ────────────────────────────────────────────────────────────────────────
// Columnas: 0 fecha · 1 SH · 2 SKU viejo · 3 descripción · 4 cantidad (origen) · 5 SH · 6 SKU nuevo ·
// 7 descripción · 8 cantidad (destino).
export const GRID_SIDES = [
  { side: "origen" as const, shipper: 1, code: 2, description: 3, quantity: 4 },
  { side: "destino" as const, shipper: 5, code: 6, description: 7, quantity: 8 },
];
type GridMapping = { client: string; clientCode: string; uniqueCode: string; active: boolean };
export type GridContext = {
  shippers: Map<string, Pick<ShipperRecord, "code" | "clients">>;
  mappings: GridMapping[];
  productName: (uniqueCode: string) => string;
};
export const gridShipperKey = (value: string) => value.trim().toLowerCase();

// Códigos que se ofrecen para un lado según su shipper. En el destino, si ya se sabe el producto del origen,
// solo los del mismo código único.
// La grilla vuelve a pedir estas listas en cada tecla y por cada fila; con más de 11.000 códigos, filtrar y
// ordenar todo cada vez la volvía lenta. Se calculan una vez por contexto (el componente lo memoiza mientras no
// cambien los códigos ni los shippers).
type GridCache = {
  options: Map<string, ShipperCodeOption[]>;
  byProduct: Map<string, ShipperCodeOption[]>;
  byCode: Map<string, GridMapping[]> | null;
  destinationShippers: Map<string, Pick<ShipperRecord, "code" | "clients">[]>;
};
const gridCaches = new WeakMap<GridContext, GridCache>();
function gridCache(ctx: GridContext) {
  let cache = gridCaches.get(ctx);
  if (!cache) {
    cache = { options: new Map(), byProduct: new Map(), byCode: null, destinationShippers: new Map() };
    gridCaches.set(ctx, cache);
  }
  return cache;
}

export function gridCodeOptions(ctx: GridContext, side: "origen" | "destino", shipperCode: string, uniqueCode?: string) {
  const cache = gridCache(ctx);
  const key = `${side}|${gridShipperKey(shipperCode)}`;
  let options = cache.options.get(key);
  if (!options) {
    options = shipperCodeOptions(ctx.shippers.get(gridShipperKey(shipperCode)), ctx.mappings, side, ctx.productName);
    cache.options.set(key, options);
  }
  if (!uniqueCode) return options;
  const productKey = `${key}|${normalize(uniqueCode)}`;
  let filtered = cache.byProduct.get(productKey);
  if (!filtered) {
    filtered = options.filter((option) => normalize(option.uniqueCode) === normalize(uniqueCode));
    cache.byProduct.set(productKey, filtered);
  }
  return filtered;
}

// Shippers que pueden recibir un producto: los que tienen algún código activo de ese código único.
export function gridDestinationShippers(ctx: GridContext, uniqueCode: string) {
  const cache = gridCache(ctx);
  const key = normalize(uniqueCode);
  let list = cache.destinationShippers.get(key);
  if (!list) {
    list = [...ctx.shippers.values()].filter((shipper) => gridCodeOptions(ctx, "destino", shipper.code, uniqueCode).length > 0);
    cache.destinationShippers.set(key, list);
  }
  return list;
}

function mappingsForCode(ctx: GridContext, code: string) {
  const cache = gridCache(ctx);
  if (!cache.byCode) {
    cache.byCode = new Map();
    for (const mapping of ctx.mappings) {
      const key = normalize(mapping.clientCode);
      const list = cache.byCode.get(key);
      if (list) list.push(mapping); else cache.byCode.set(key, [mapping]);
    }
  }
  return cache.byCode.get(code) ?? [];
}

// Cliente y producto de un código de la grilla: primero entre los clientes del shipper; si no, el código
// en Códigos cliente cuando es de un solo producto.
export function resolveGridCode(ctx: GridContext, side: "origen" | "destino", shipperCode: string, clientCode: string) {
  const code = normalize(clientCode);
  if (!code) return null;
  const fromShipper = gridCodeOptions(ctx, side, shipperCode).find((option) => normalize(option.clientCode) === code);
  if (fromShipper) return fromShipper;
  const any = mappingsForCode(ctx, code).filter((m) => side === "origen" || m.active);
  if (!any.length || new Set(any.map((m) => normalize(m.uniqueCode))).size > 1) return null;
  return { client: any[0].client, clientCode: any[0].clientCode, uniqueCode: any[0].uniqueCode, product: ctx.productName(any[0].uniqueCode) };
}

// Completa lo que se deduce después de editar la columna col: descripción del código elegido, SKU nuevo
// cuando el shipper destino tiene un solo código del mismo producto y cantidad destino igual a la del origen.
export function autofillGridRow(ctx: GridContext, before: string[], after: string[], col: number): string[] {
  const next = [...after];
  const [origin, destination] = GRID_SIDES;
  if (col === origin.quantity && (!before[destination.quantity].trim() || before[destination.quantity] === before[origin.quantity])) {
    next[destination.quantity] = next[origin.quantity];
  }
  const from = resolveGridCode(ctx, "origen", next[origin.shipper], next[origin.code]);
  // El SKU nuevo se completa si está vacío o si era el del producto anterior (se cambió el SKU viejo).
  const previousFrom = resolveGridCode(ctx, "origen", before[origin.shipper], before[origin.code]);
  const previousTo = resolveGridCode(ctx, "destino", before[destination.shipper], before[destination.code]);
  const destinationFollowed = !next[destination.code].trim()
    || (col !== destination.code && !!previousFrom && !!previousTo && normalize(previousFrom.uniqueCode) === normalize(previousTo.uniqueCode));
  if ([origin.shipper, origin.code, destination.shipper].includes(col) && from && destinationFollowed) {
    const same = gridCodeOptions(ctx, "destino", next[destination.shipper]).filter(
      (option) => normalize(option.uniqueCode) === normalize(from.uniqueCode),
    );
    if (same.length === 1) next[destination.code] = same[0].clientCode;
  }
  // La descripción sigue al SKU: si se cambia el código, se pone la del nuevo. Solo se respeta una descripción
  // escrita a mano (distinta de la que se había completado sola).
  for (const side of GRID_SIDES) {
    if (!next[side.code].trim()) continue;
    if (next[side.code] === before[side.code] && next[side.shipper] === before[side.shipper]) continue;
    const previous = resolveGridCode(ctx, side.side, before[side.shipper], before[side.code]);
    const description = next[side.description].trim();
    if (description && description !== (previous?.product ?? "").trim()) continue;
    const resolved = resolveGridCode(ctx, side.side, next[side.shipper], next[side.code]);
    next[side.description] = resolved?.product ?? "";
  }
  return next;
}

// Aviso si el SKU nuevo no es el mismo producto que el SKU viejo.
export function gridProductMismatch(ctx: GridContext, row: string[]) {
  const [origin, destination] = GRID_SIDES;
  const from = resolveGridCode(ctx, "origen", row[origin.shipper], row[origin.code]);
  const to = resolveGridCode(ctx, "destino", row[destination.shipper], row[destination.code]);
  if (!from || !to || normalize(from.uniqueCode) === normalize(to.uniqueCode)) return "";
  return `No es el mismo producto: ${from.clientCode} = ${from.uniqueCode}${from.product ? ` (${from.product})` : ""} y ${to.clientCode} = ${to.uniqueCode}${to.product ? ` (${to.product})` : ""}.`;
}
