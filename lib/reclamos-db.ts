import "server-only";
import { Prisma } from "../node_modules/.prisma/excel-client";
import { excelPostgres } from "@/lib/excel-postgres-client";
import {
  debeEscalar, decidirRegistro, estadosPedido, NOMBRE_DESCONOCIDO, destinoPorTipo, enmascararDni, estaCerrado, estaVencido, numeroReclamo, validarAlta, validarCambio,
  type AltaReclamo, type DestinoReclamo, type EstadoPedido, type EstadoReclamo, type OrigenReclamo, type TipoReclamo,
} from "@/lib/reclamos";

export class ReclamoError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

type Tx = Prisma.TransactionClient | typeof excelPostgres;

// Datos del canje de Credicoop tal como llegaron en el archivo SOLIC_ del banco.
export type CanjeCredicoop = {
  idRedencion: string;
  apellidoNombre: string;
  producto: string;
  fecha: string | null;
  domicilio: string;
  codigoPostal: string;
  localidad: string;
  provincia: string;
  telefonos: string[];
  puntos: string;
  estado: string;
};

type CanjeRow = { fecha: Date | null; producto: string | null; datos: Record<string, unknown> };

const campo = (datos: Record<string, unknown>, key: string) => String(datos[key] ?? "").trim();

export async function buscarCanje(idRedencion: string, tx: Tx = excelPostgres): Promise<CanjeCredicoop | null> {
  const id = idRedencion.trim();
  if (!id) return null;
  const rows = await tx.$queryRaw<CanjeRow[]>`
    select e.fecha, e.producto, r.datos_originales as datos
    from egresos_raw_backup r
    join egresos e on e.raw_row_id = r.id
    where r.cliente = 'Credicoop' and r.datos_originales->>'IdRedencion' = ${id} and e.deleted_at is null
    order by e.fecha desc nulls last
    limit 1`;
  const row = rows[0];
  if (!row) return null;
  const datos = row.datos;
  return {
    idRedencion: id,
    apellidoNombre: campo(datos, "Apellido_nombre"),
    producto: campo(datos, "Descripcion") || row.producto || "",
    fecha: row.fecha ? row.fecha.toISOString().slice(0, 10) : null,
    domicilio: campo(datos, "Domicilio"),
    codigoPostal: campo(datos, "Codigo_postal"),
    localidad: campo(datos, "Localidad"),
    provincia: campo(datos, "Provincia"),
    telefonos: [campo(datos, "Telefono1"), campo(datos, "Telefono2")].filter(Boolean),
    puntos: campo(datos, "Puntos"),
    estado: campo(datos, "Estado"),
  };
}

export type QuienRegistra = {
  usuario: string;
  origen: OrigenReclamo;
  callId?: string | null;
  clave?: string | null;
  // Lo que sabe del canje quien registra, por si no está en los egresos de Credicoop (por ejemplo, un canje
  // que todavía no llegó en un archivo SOLIC_).
  canjeRespaldo?: Partial<CanjeCredicoop> | null;
};

export type ResultadoRegistro = {
  id: number;
  numero: string;
  reiteracion: boolean;
  veces: number;
  escalar: boolean;
  estado: EstadoReclamo;
  respuestaParaSocio: string | null;
  reclamoAnterior: string | null;
  fecha: string;
};

type Base = { id: number; estado: EstadoReclamo; respuesta: string | null; anterior: number | null; veces: number; fecha: Date };

async function resultado(tx: Tx, id: number, reiteracion: boolean): Promise<ResultadoRegistro> {
  const [row] = await tx.$queryRaw<Base[]>`
    select r.id::int as id, r.estado, r.respuesta_para_socio as respuesta, r.reclamo_anterior_id::int as anterior,
      1 + (select count(*) from reclamos_reiteraciones x where x.reclamo_id = r.id)::int as veces, r.created_at as fecha
    from reclamos r where r.id = ${id}`;
  if (!row) throw new ReclamoError("El reclamo no existe.", 404);
  return {
    id: row.id, numero: numeroReclamo(row.id), reiteracion, veces: row.veces, escalar: debeEscalar(row.veces, row.estado),
    estado: row.estado, respuestaParaSocio: row.respuesta, reclamoAnterior: row.anterior ? numeroReclamo(row.anterior) : null,
    fecha: row.fecha.toISOString(),
  };
}

async function evento(tx: Tx, reclamoId: number, accion: string, detalle: Record<string, unknown>, usuario: string) {
  await tx.$executeRaw`
    insert into reclamos_eventos (reclamo_id, accion, detalle, usuario)
    values (${reclamoId}, ${accion}, ${JSON.stringify(detalle)}::jsonb, ${usuario})`;
}

// Registra un reclamo o, si el socio ya tiene abierto el mismo, le suma una reiteración. Con clave, es
// idempotente: repetir el pedido devuelve lo que se registró la primera vez.
export async function registrarReclamo(input: unknown, quien: QuienRegistra): Promise<ResultadoRegistro> {
  const validado = validarAlta(input);
  if (!validado.ok) throw new ReclamoError(validado.error);
  const alta: AltaReclamo = validado.alta;
  const clave = quien.clave?.trim().slice(0, 200) || null;

  return excelPostgres.$transaction(async (tx) => {
    if (clave) {
      const [previo] = await tx.$queryRaw<{ id: number; reiteracion: boolean }[]>`
        select id::int as id, false as reiteracion from reclamos where clave = ${clave}
        union all
        select reclamo_id::int, true from reclamos_reiteraciones where clave = ${clave}
        limit 1`;
      if (previo) {
        // El mismo pedido otra vez: el socio corrigió un dato en la misma llamada. Se actualiza lo que registró.
        if (previo.reiteracion) {
          await tx.$executeRaw`
            update reclamos_reiteraciones set descripcion = ${alta.descripcion}, telefono = coalesce(${alta.telefono}, telefono)
            where clave = ${clave}`;
        } else {
          await tx.$executeRaw`
            update reclamos set descripcion = ${alta.descripcion}, telefono = coalesce(${alta.telefono}, telefono),
              mail = coalesce(${alta.mail}, mail), direccion_nueva = coalesce(${alta.direccionNueva}, direccion_nueva), updated_at = now()
            where clave = ${clave}`;
        }
        await evento(tx, previo.id, "CORRECCION", { origen: quien.origen, callId: quien.callId ?? null }, quien.usuario);
        return resultado(tx, previo.id, previo.reiteracion);
      }
    }
    // Un socio a la vez: dos registros simultáneos del mismo DNI no abren dos reclamos iguales.
    await tx.$executeRaw`select pg_advisory_xact_lock(hashtext(${`reclamos:${alta.dni}`}))`;
    const existentes = await tx.$queryRaw<{ id: number; tipo: TipoReclamo; estado: EstadoReclamo; idRedencion: string | null; dni: string; createdAt: Date }[]>`
      select id::int as id, tipo, estado, id_redencion as "idRedencion", dni, created_at as "createdAt"
      from reclamos where dni = ${alta.dni}`;
    const decision = decidirRegistro(alta, existentes);

    if (decision.tipo === "REITERACION") {
      await tx.$executeRaw`
        insert into reclamos_reiteraciones (reclamo_id, origen, descripcion, telefono, puntos, call_id, clave, created_by)
        values (${decision.reclamoId}, ${quien.origen}, ${alta.descripcion}, ${alta.telefono}, ${alta.puntos}, ${quien.callId ?? null},
          ${clave}, ${quien.usuario})`;
      // El teléfono más reciente es el que sirve para llamarlo.
      await tx.$executeRaw`
        update reclamos set updated_at = now(), telefono = coalesce(${alta.telefono}, telefono) where id = ${decision.reclamoId}`;
      await evento(tx, decision.reclamoId, "REITERACION", { origen: quien.origen, callId: quien.callId ?? null }, quien.usuario);
      return resultado(tx, decision.reclamoId, true);
    }

    const encontrado = alta.idRedencion ? await buscarCanje(alta.idRedencion, tx) : null;
    const respaldo = quien.canjeRespaldo && alta.idRedencion ? { ...quien.canjeRespaldo, idRedencion: alta.idRedencion } : null;
    const canje = encontrado ?? respaldo;
    const apellidoNombre = alta.apellidoNombre === NOMBRE_DESCONOCIDO && encontrado?.apellidoNombre ? encontrado.apellidoNombre : alta.apellidoNombre;
    const [nuevo] = await tx.$queryRaw<{ id: number }[]>`
      insert into reclamos (tipo, destino, origen, dni, apellido_nombre, id_redencion, canje, descripcion, telefono, mail,
        direccion_nueva, puntos_al_reclamar, reclamo_anterior_id, call_id, clave, created_by)
      values (${alta.tipo}, ${destinoPorTipo(alta.tipo)}, ${quien.origen}, ${alta.dni}, ${apellidoNombre}, ${alta.idRedencion},
        ${canje ? JSON.stringify(canje) : null}::jsonb, ${alta.descripcion}, ${alta.telefono}, ${alta.mail}, ${alta.direccionNueva},
        ${alta.puntos}, ${decision.anteriorId}, ${quien.callId ?? null}, ${clave}, ${quien.usuario})
      returning id::int as id`;
    await evento(tx, nuevo.id, "ALTA", { origen: quien.origen, callId: quien.callId ?? null, canjeEncontrado: !!encontrado }, quien.usuario);
    return resultado(tx, nuevo.id, false);
  });
}

export type FiltroBandeja = { destino?: DestinoReclamo; estado?: EstadoReclamo | "ABIERTOS" | "TODOS"; tipo?: TipoReclamo };

export type FilaBandeja = {
  id: number; numero: string; tipo: TipoReclamo; destino: DestinoReclamo; estado: EstadoReclamo; origen: OrigenReclamo;
  dni: string; apellidoNombre: string; producto: string; idRedencion: string | null; veces: number; escalar: boolean;
  vencido: boolean; tomadoPor: string | null; createdAt: string; updatedAt: string;
};

type FilaRow = Omit<FilaBandeja, "numero" | "escalar" | "vencido" | "createdAt" | "updatedAt"> & { createdAt: Date; updatedAt: Date };

// Bandeja: lo abierto primero, los más viejos arriba. DNI enmascarado.
export async function listarReclamos(filtro: FiltroBandeja = {}): Promise<FilaBandeja[]> {
  const condiciones: Prisma.Sql[] = [];
  if (filtro.destino) condiciones.push(Prisma.sql`r.destino = ${filtro.destino}`);
  if (filtro.tipo) condiciones.push(Prisma.sql`r.tipo = ${filtro.tipo}`);
  if (!filtro.estado || filtro.estado === "ABIERTOS") condiciones.push(Prisma.sql`r.estado not in ('CERRADO', 'DESCARTADO')`);
  else if (filtro.estado !== "TODOS") condiciones.push(Prisma.sql`r.estado = ${filtro.estado}`);
  const where = condiciones.length ? Prisma.sql`where ${Prisma.join(condiciones, " and ")}` : Prisma.empty;
  const rows = await excelPostgres.$queryRaw<FilaRow[]>(Prisma.sql`
    select r.id::int as id, r.tipo, r.destino, r.estado, r.origen, r.dni, r.apellido_nombre as "apellidoNombre",
      coalesce(r.canje->>'producto', '') as producto, r.id_redencion as "idRedencion", r.tomado_por as "tomadoPor",
      1 + (select count(*) from reclamos_reiteraciones x where x.reclamo_id = r.id)::int as veces,
      r.created_at as "createdAt", r.updated_at as "updatedAt"
    from reclamos r ${where}
    order by r.created_at asc
    limit 1000`);
  const hoy = new Date();
  return rows.map((row) => ({
    ...row,
    numero: numeroReclamo(row.id),
    dni: enmascararDni(row.dni),
    escalar: debeEscalar(row.veces, row.estado),
    vencido: estaVencido(row, hoy),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }));
}

export type Reiteracion = { id: number; origen: OrigenReclamo; descripcion: string; telefono: string | null; puntos: number | null; callId: string | null; usuario: string; fecha: string };
export type EventoReclamo = { id: number; accion: string; detalle: Record<string, unknown>; usuario: string; fecha: string };

export type FichaReclamo = {
  id: number; numero: string; tipo: TipoReclamo; destino: DestinoReclamo; estado: EstadoReclamo; origen: OrigenReclamo;
  dni: string; apellidoNombre: string; idRedencion: string | null; canje: CanjeCredicoop | null; descripcion: string;
  telefono: string | null; mail: string | null; direccionNueva: string | null; puntosAlReclamar: number | null;
  respuestaParaSocio: string | null; notaInterna: string | null; tomadoPor: string | null; rellama: string | null;
  reclamoAnterior: string | null; callId: string | null; creadoPor: string; createdAt: string; updatedAt: string;
  respondidoAt: string | null; cerradoAt: string | null; veces: number; escalar: boolean; vencido: boolean;
  reiteraciones: Reiteracion[]; eventos: EventoReclamo[];
};

type FichaRow = Omit<FichaReclamo, "numero" | "reclamoAnterior" | "createdAt" | "updatedAt" | "respondidoAt" | "cerradoAt" | "veces" | "escalar" | "vencido" | "reiteraciones" | "eventos"> & {
  anterior: number | null; createdAt: Date; updatedAt: Date; respondidoAt: Date | null; cerradoAt: Date | null;
};

const iso = (fecha: Date | null) => (fecha ? fecha.toISOString() : null);

async function ficha(tx: Tx, id: number): Promise<FichaReclamo | null> {
  const [row] = await tx.$queryRaw<FichaRow[]>`
    select r.id::int as id, r.tipo, r.destino, r.estado, r.origen, r.dni, r.apellido_nombre as "apellidoNombre",
      r.id_redencion as "idRedencion", r.canje, r.descripcion, r.telefono, r.mail, r.direccion_nueva as "direccionNueva",
      r.puntos_al_reclamar::float8 as "puntosAlReclamar", r.respuesta_para_socio as "respuestaParaSocio",
      r.nota_interna as "notaInterna", r.tomado_por as "tomadoPor", r.rellama, r.reclamo_anterior_id::int as anterior,
      r.call_id as "callId", r.created_by as "creadoPor", r.created_at as "createdAt", r.updated_at as "updatedAt",
      r.respondido_at as "respondidoAt", r.cerrado_at as "cerradoAt"
    from reclamos r where r.id = ${id}`;
  if (!row) return null;
  const [reiteraciones, eventos] = await Promise.all([
    tx.$queryRaw<(Omit<Reiteracion, "fecha"> & { fecha: Date })[]>`
      select id::int as id, origen, descripcion, telefono, puntos::float8 as puntos, call_id as "callId", created_by as usuario,
        created_at as fecha
      from reclamos_reiteraciones where reclamo_id = ${id} order by created_at, id`,
    tx.$queryRaw<(Omit<EventoReclamo, "fecha"> & { fecha: Date })[]>`
      select id::int as id, accion, detalle, usuario, created_at as fecha
      from reclamos_eventos where reclamo_id = ${id} and accion <> 'VISTA' order by created_at, id`,
  ]);
  const { anterior, ...resto } = row;
  const veces = 1 + reiteraciones.length;
  return {
    ...resto,
    numero: numeroReclamo(row.id),
    reclamoAnterior: anterior ? numeroReclamo(anterior) : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    respondidoAt: iso(row.respondidoAt),
    cerradoAt: iso(row.cerradoAt),
    veces,
    escalar: debeEscalar(veces, row.estado),
    vencido: estaVencido(row),
    reiteraciones: reiteraciones.map((r) => ({ ...r, fecha: r.fecha.toISOString() })),
    eventos: eventos.map((e) => ({ ...e, fecha: e.fecha.toISOString() })),
  };
}

// La ficha muestra el DNI y el teléfono completos: cada apertura queda registrada.
export async function leerReclamo(id: number, usuario: string) {
  const reclamo = await ficha(excelPostgres, id);
  if (reclamo) await evento(excelPostgres, id, "VISTA", {}, usuario);
  return reclamo;
}

const CAMPOS = {
  estado: "estado",
  destino: "destino",
  respuestaParaSocio: "respuesta_para_socio",
  notaInterna: "nota_interna",
  tomadoPor: "tomado_por",
  rellama: "rellama",
} as const;

// Cambia la ficha y deja en el historial cada campo que cambió, con el valor anterior.
export async function actualizarReclamo(id: number, input: unknown, usuario: string) {
  return excelPostgres.$transaction(async (tx) => {
    const [actual] = await tx.$queryRaw<{ estado: EstadoReclamo; destino: DestinoReclamo; respuestaParaSocio: string | null; notaInterna: string | null; tomadoPor: string | null; rellama: string | null }[]>`
      select estado, destino, respuesta_para_socio as "respuestaParaSocio", nota_interna as "notaInterna",
        tomado_por as "tomadoPor", rellama
      from reclamos where id = ${id} for update`;
    if (!actual) throw new ReclamoError("El reclamo no existe.", 404);
    const validado = validarCambio(input, actual);
    if (!validado.ok) throw new ReclamoError(validado.error);
    const cambios = Object.entries(validado.cambio).filter(
      ([campo, valor]) => (actual[campo as keyof typeof actual] ?? "") !== (valor ?? ""),
    ) as [keyof typeof CAMPOS, string][];
    if (!cambios.length) return ficha(tx, id);

    const sets = cambios.map(([campo, valor]) => Prisma.sql`${Prisma.raw(CAMPOS[campo])} = ${valor || null}`);
    const estado = validado.cambio.estado;
    if (estado && ["RESPONDIDO", "A_CONTACTAR"].includes(estado)) sets.push(Prisma.sql`respondido_at = coalesce(respondido_at, now())`);
    if (estado) sets.push(estaCerrado(estado) ? Prisma.sql`cerrado_at = now()` : Prisma.sql`cerrado_at = null`);
    await tx.$executeRaw(Prisma.sql`update reclamos set ${Prisma.join(sets, ", ")}, updated_at = now() where id = ${id}`);
    for (const [campo, valor] of cambios) {
      await evento(tx, id, "CAMBIO", { campo, antes: actual[campo] ?? null, despues: valor || null }, usuario);
    }
    return ficha(tx, id);
  });
}

export type ReclamoDelSocio = {
  id: number; numero: string; tipo: TipoReclamo; estado: EstadoReclamo; producto: string; idRedencion: string | null;
  fecha: string; veces: number; fechas: string[]; pasadoAGestion: string | null; respondido: string | null; cerrado: string | null;
  respuestaParaSocio: string | null;
};

// Todo lo que reclamó un socio, con cada vez que volvió a reclamar y cuándo se pasó y se respondió.
export async function historialSocio(dniTexto: unknown): Promise<ReclamoDelSocio[]> {
  const dni = String(dniTexto ?? "").replace(/\D/g, "");
  if (!/^\d{7,8}$/.test(dni)) throw new ReclamoError("El DNI tiene que tener 7 u 8 cifras.");
  const rows = await excelPostgres.$queryRaw<{
    id: number; tipo: TipoReclamo; estado: EstadoReclamo; producto: string; idRedencion: string | null; fecha: Date;
    fechas: Date[] | null; gestion: Date | null; respondido: Date | null; cerrado: Date | null; respuesta: string | null;
  }[]>`
    select r.id::int as id, r.tipo, r.estado, coalesce(r.canje->>'producto', '') as producto, r.id_redencion as "idRedencion",
      r.created_at as fecha,
      (select array_agg(x.created_at order by x.created_at) from reclamos_reiteraciones x where x.reclamo_id = r.id) as fechas,
      (select min(e.created_at) from reclamos_eventos e
        where e.reclamo_id = r.id and e.accion = 'CAMBIO' and e.detalle->>'campo' = 'estado' and e.detalle->>'despues' = 'EN_GESTION') as gestion,
      r.respondido_at as respondido, r.cerrado_at as cerrado, r.respuesta_para_socio as respuesta
    from reclamos r where r.dni = ${dni}
    order by r.created_at desc`;
  return rows.map((row) => ({
    id: row.id, numero: numeroReclamo(row.id), tipo: row.tipo, estado: row.estado, producto: row.producto, idRedencion: row.idRedencion,
    fecha: row.fecha.toISOString(), veces: 1 + (row.fechas?.length ?? 0), fechas: (row.fechas ?? []).map((f) => f.toISOString()),
    pasadoAGestion: iso(row.gestion), respondido: iso(row.respondido), cerrado: iso(row.cerrado), respuestaParaSocio: row.respuesta,
  }));
}

export type ReclamoParaAgente = {
  idReclamo: string; tipo: TipoReclamo; idCanje: string | null; fecha: string; estado: EstadoReclamo;
  respuestaParaSocio: string | null; descripcion: string; veces: number; reclamoAnterior: string | null;
};

// Lo que el agente puede saber de los reclamos del socio: sin nota interna ni datos de gestión.
export async function reclamosParaAgente(dniTexto: unknown, soloAbiertos: boolean): Promise<ReclamoParaAgente[]> {
  const dni = String(dniTexto ?? "").replace(/\D/g, "");
  if (!/^\d{7,8}$/.test(dni)) throw new ReclamoError("El DNI tiene que tener 7 u 8 cifras.");
  const abiertos = soloAbiertos ? Prisma.sql`and r.estado not in ('CERRADO', 'DESCARTADO')` : Prisma.empty;
  const rows = await excelPostgres.$queryRaw<{
    id: number; tipo: TipoReclamo; idCanje: string | null; fecha: Date; estado: EstadoReclamo; respuesta: string | null;
    descripcion: string; veces: number; anterior: number | null;
  }[]>(Prisma.sql`
    select r.id::int as id, r.tipo, r.id_redencion as "idCanje", r.created_at as fecha, r.estado,
      r.respuesta_para_socio as respuesta, r.descripcion, r.reclamo_anterior_id::int as anterior,
      1 + (select count(*) from reclamos_reiteraciones x where x.reclamo_id = r.id)::int as veces
    from reclamos r where r.dni = ${dni} ${abiertos}
    order by r.created_at desc
    limit 50`);
  return rows.map((row) => ({
    idReclamo: numeroReclamo(row.id), tipo: row.tipo, idCanje: row.idCanje, fecha: row.fecha.toISOString(), estado: row.estado,
    respuestaParaSocio: row.respuesta, descripcion: row.descripcion, veces: row.veces,
    reclamoAnterior: row.anterior ? numeroReclamo(row.anterior) : null,
  }));
}

export type PedidoLlamado = {
  id: number; numero: string; callId: string; nombre: string; telefono: string; descripcion: string; estado: EstadoPedido;
  nota: string | null; actualizadoPor: string | null; createdAt: string; updatedAt: string;
};

const numeroPedido = (id: number) => `L-${String(id).padStart(5, "0")}`;
type PedidoRow = Omit<PedidoLlamado, "numero" | "createdAt" | "updatedAt"> & { createdAt: Date; updatedAt: Date };
const pedido = (row: PedidoRow): PedidoLlamado => ({
  ...row, numero: numeroPedido(row.id), createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(),
});
const columnasPedido = Prisma.sql`id::int as id, call_id as "callId", nombre, telefono, descripcion, estado, nota,
  updated_by as "actualizadoPor", created_at as "createdAt", updated_at as "updatedAt"`;

// Uno por llamada: si quien llama corrige el nombre o el teléfono, se actualiza el mismo pedido.
export async function registrarPedidoLlamado(input: unknown): Promise<PedidoLlamado> {
  const row = (input ?? {}) as Record<string, unknown>;
  const callId = String(row.callId ?? "").trim().slice(0, 100);
  const nombre = String(row.nombre ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
  const telefono = String(row.telefono ?? "").replace(/\D/g, "");
  const descripcion = String(row.descripcion ?? "").trim().slice(0, 2000);
  if (!callId) throw new ReclamoError("Falta el identificador de la llamada.");
  if (!nombre) throw new ReclamoError("Falta el nombre de quien llama.");
  if (!/^\d{8,13}$/.test(telefono)) throw new ReclamoError("El teléfono tiene que tener entre 8 y 13 cifras, con código de área.");
  if (!descripcion) throw new ReclamoError("Falta el motivo del pedido.");
  const [guardado] = await excelPostgres.$queryRaw<PedidoRow[]>(Prisma.sql`
    insert into pedidos_llamado (call_id, nombre, telefono, descripcion)
    values (${callId}, ${nombre}, ${telefono}, ${descripcion})
    on conflict (call_id) do update
      set nombre = excluded.nombre, telefono = excluded.telefono, descripcion = excluded.descripcion, updated_at = now()
    returning ${columnasPedido}`);
  return pedido(guardado);
}

export async function listarPedidos(soloAbiertos: boolean): Promise<PedidoLlamado[]> {
  const filtro = soloAbiertos ? Prisma.sql`where estado in ('ABIERTO', 'SIN_CONTACTO')` : Prisma.empty;
  const rows = await excelPostgres.$queryRaw<PedidoRow[]>(Prisma.sql`
    select ${columnasPedido} from pedidos_llamado ${filtro} order by created_at asc limit 500`);
  return rows.map(pedido);
}

export async function actualizarPedido(id: number, input: unknown, usuario: string): Promise<PedidoLlamado> {
  const row = (input ?? {}) as Record<string, unknown>;
  const estado = row.estado;
  if (typeof estado !== "string" || !(estado in estadosPedido)) throw new ReclamoError("Estado desconocido.");
  const nota = row.nota === undefined ? null : String(row.nota ?? "").trim().slice(0, 2000);
  const [guardado] = await excelPostgres.$queryRaw<PedidoRow[]>(Prisma.sql`
    update pedidos_llamado set estado = ${estado}, nota = coalesce(${nota}, nota), updated_by = ${usuario}, updated_at = now()
    where id = ${id}
    returning ${columnasPedido}`);
  if (!guardado) throw new ReclamoError("El pedido no existe.", 404);
  return pedido(guardado);
}
