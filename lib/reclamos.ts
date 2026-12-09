// Reclamos de socios de Credicoop: reglas que no dependen de la base. Las mismas que usa el agente telefónico
// (tipos, familias para reiterar, escalar a la tercera vez), para que un reclamo cargado por un operador y uno
// registrado por el agente se traten igual.

// Por ahora la sección es solo para administradores: no aparece en Permisos y el menú la muestra solo a ellos.
// Para abrirla a otros usuarios, sumar "reclamos" a accessModules y a pageModule, y cambiar este valor.
export const ACCESO_RECLAMOS = "admin";

export const tiposReclamo = {
  NO_RECIBIO: "No recibió el producto",
  REENVIO: "Reenvío",
  ENTREGA_URGENTE: "Entrega urgente",
  CAMBIO_DIRECCION: "Cambio de dirección",
  PRODUCTO_ERRONEO: "Producto erróneo",
  PRODUCTO_DANADO: "Producto dañado",
  GARANTIA: "Garantía",
  FACTURA: "Factura",
  REINTEGRO_PUNTOS: "Reintegro de puntos",
  ANULACION: "Anulación de canje",
  OTRO: "Otro",
} as const;
export type TipoReclamo = keyof typeof tiposReclamo;

export const estadosReclamo = {
  NUEVO: "Nuevo",
  EN_GESTION: "En gestión",
  RESPONDIDO: "Respondido",
  A_CONTACTAR: "A contactar",
  SIN_CONTACTO: "Sin contacto",
  CERRADO: "Cerrado",
  DESCARTADO: "Descartado",
} as const;
export type EstadoReclamo = keyof typeof estadosReclamo;

// Logística y Urbano los resuelve Direct Group; los reintegros de puntos van al banco.
export const destinosReclamo = {
  LOGISTICA: "Logística y Urbano",
  REINTEGRO: "Reintegros de puntos",
} as const;
export type DestinoReclamo = keyof typeof destinosReclamo;

export const estadosPedido = { ABIERTO: "Abierto", CONTACTADO: "Contactado", SIN_CONTACTO: "Sin contacto", CERRADO: "Cerrado" } as const;
export type EstadoPedido = keyof typeof estadosPedido;

export const origenesReclamo = { AGENTE: "Agente telefónico", OPERADOR: "Operador" } as const;
export type OrigenReclamo = keyof typeof origenesReclamo;

// A partir de cuántas veces que el socio reclamó lo mismo se marca para la supervisión de Direct Group.
export const VECES_PARA_ESCALAR = 3;
// Días corridos para marcar vencido un reclamo abierto; en reintegros, días hábiles (el plazo es de 10 a 15).
export const DIAS_VENCIDO = 14;
export const DIAS_HABILES_REINTEGRO = 15;

const ESTADOS_CERRADOS: readonly EstadoReclamo[] = ["CERRADO", "DESCARTADO"];
// Estados en los que el agente le lee la respuesta al socio: no pueden quedar sin ella.
export const ESTADOS_CON_RESPUESTA: readonly EstadoReclamo[] = ["RESPONDIDO", "A_CONTACTAR", "SIN_CONTACTO"];

// Tipos que, sobre el mismo canje, son el mismo reclamo.
const FAMILIA: Partial<Record<TipoReclamo, string>> = { NO_RECIBIO: "ENVIO", REENVIO: "ENVIO", ENTREGA_URGENTE: "ENVIO" };

export const esTipo = (value: unknown): value is TipoReclamo => typeof value === "string" && value in tiposReclamo;
export const esEstado = (value: unknown): value is EstadoReclamo => typeof value === "string" && value in estadosReclamo;
export const esDestino = (value: unknown): value is DestinoReclamo => typeof value === "string" && value in destinosReclamo;
export const estaCerrado = (estado: EstadoReclamo) => ESTADOS_CERRADOS.includes(estado);
export const familiaDe = (tipo: TipoReclamo) => FAMILIA[tipo] ?? tipo;
export const destinoPorTipo = (tipo: TipoReclamo): DestinoReclamo => (tipo === "REINTEGRO_PUNTOS" ? "REINTEGRO" : "LOGISTICA");
export const debeEscalar = (veces: number, estado: EstadoReclamo) => veces >= VECES_PARA_ESCALAR && !estaCerrado(estado);

// El banco todavía no da el nombre del socio: si el agente no lo tiene, se toma del canje o queda esto.
export const NOMBRE_DESCONOCIDO = "Sin nombre";

export const numeroReclamo = (id: number | bigint | string) => `R-${String(id).padStart(5, "0")}`;

const soloDigitos = (value: unknown) => String(value ?? "").replace(/\D/g, "");

// DNI de 7 u 8 cifras, con o sin puntos. null si no es un DNI.
export function normalizarDni(value: unknown): string | null {
  const digits = soloDigitos(value);
  return /^\d{7,8}$/.test(digits) ? digits : null;
}

// En listas se muestran solo las últimas tres cifras.
export function enmascararDni(dni: string) {
  return dni.length <= 3 ? dni : `${"•".repeat(dni.length - 3)}${dni.slice(-3)}`;
}

export function enmascararTelefono(telefono: string | null) {
  if (!telefono) return "";
  return telefono.length <= 4 ? telefono : `${"•".repeat(telefono.length - 4)}${telefono.slice(-4)}`;
}

type ReclamoComparable = { dni: string; idRedencion: string | null; tipo: TipoReclamo };
type ReclamoExistente = ReclamoComparable & { id: number; estado: EstadoReclamo; createdAt: Date };

export type Decision =
  | { tipo: "REITERACION"; reclamoId: number }
  | { tipo: "NUEVO"; anteriorId: number | null };

// Si el socio ya tiene abierto el mismo reclamo (mismo canje y misma familia de tipo), se suma una reiteración;
// si el último igual está cerrado, se abre uno nuevo que apunta a él. Es la misma regla que tenía el agente.
export function decidirRegistro(nuevo: ReclamoComparable, existentes: ReclamoExistente[]): Decision {
  // "Otro" junta cosas distintas (por ejemplo, pedir hablar con una persona): nunca se suma como reiteración.
  if (nuevo.tipo === "OTRO") return { tipo: "NUEVO", anteriorId: null };
  const iguales = existentes
    .filter((r) => r.dni === nuevo.dni && (r.idRedencion ?? "") === (nuevo.idRedencion ?? "") && familiaDe(r.tipo) === familiaDe(nuevo.tipo))
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id - a.id);
  const abierto = iguales.find((r) => !estaCerrado(r.estado));
  if (abierto) return { tipo: "REITERACION", reclamoId: abierto.id };
  return { tipo: "NUEVO", anteriorId: iguales[0]?.id ?? null };
}

// Días hábiles (lunes a viernes) entre dos fechas, sin contar el día de inicio. No descuenta feriados.
export function diasHabilesEntre(desde: Date, hasta: Date) {
  const dia = new Date(Date.UTC(desde.getUTCFullYear(), desde.getUTCMonth(), desde.getUTCDate()));
  const fin = Date.UTC(hasta.getUTCFullYear(), hasta.getUTCMonth(), hasta.getUTCDate());
  let dias = 0;
  while (dia.getTime() < fin) {
    dia.setUTCDate(dia.getUTCDate() + 1);
    const semana = dia.getUTCDay();
    if (semana !== 0 && semana !== 6) dias += 1;
  }
  return dias;
}

export function estaVencido(reclamo: { estado: EstadoReclamo; destino: DestinoReclamo; createdAt: Date }, hoy = new Date()) {
  if (estaCerrado(reclamo.estado) || reclamo.estado === "RESPONDIDO") return false;
  if (reclamo.destino === "REINTEGRO") return diasHabilesEntre(reclamo.createdAt, hoy) > DIAS_HABILES_REINTEGRO;
  return (hoy.getTime() - reclamo.createdAt.getTime()) / 86_400_000 > DIAS_VENCIDO;
}

export type AltaReclamo = {
  tipo: TipoReclamo;
  dni: string;
  apellidoNombre: string;
  idRedencion: string | null;
  descripcion: string;
  telefono: string | null;
  mail: string | null;
  direccionNueva: string | null;
  puntos: number | null;
};

const texto = (value: unknown, max: number) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const opcional = (value: unknown, max: number) => texto(value, max) || null;

// Valida y limpia lo que llega del formulario o de la API del agente. Devuelve el reclamo o el primer error.
export function validarAlta(input: unknown): { ok: true; alta: AltaReclamo } | { ok: false; error: string } {
  const row = (input ?? {}) as Record<string, unknown>;
  if (!esTipo(row.tipo)) return { ok: false, error: "Elegí el tipo de reclamo." };
  const dni = normalizarDni(row.dni);
  if (!dni) return { ok: false, error: "El DNI tiene que tener 7 u 8 cifras." };
  const apellidoNombre = texto(row.apellidoNombre, 200);
  if (!apellidoNombre) return { ok: false, error: "Falta el apellido y nombre del socio." };
  const descripcion = String(row.descripcion ?? "").trim().slice(0, 2000);
  if (!descripcion) return { ok: false, error: "Contá qué reclama el socio." };
  const idRedencion = opcional(row.idRedencion, 40);
  if (idRedencion && !/^[A-Za-z0-9-]+$/.test(idRedencion)) return { ok: false, error: "El número de canje solo lleva letras y números." };
  const telefono = soloDigitos(row.telefono) || null;
  if (telefono && !/^\d{8,13}$/.test(telefono)) return { ok: false, error: "El teléfono tiene que tener entre 8 y 13 cifras, con código de área." };
  const mail = opcional(row.mail, 200);
  if (mail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) return { ok: false, error: "El mail no es válido." };
  const puntosTexto = soloDigitos(row.puntos);
  const puntos = puntosTexto ? Number(puntosTexto) : null;
  if (puntos !== null && !Number.isSafeInteger(puntos)) return { ok: false, error: "Los puntos no son válidos." };
  return {
    ok: true,
    alta: { tipo: row.tipo, dni, apellidoNombre, idRedencion, descripcion, telefono, mail, direccionNueva: opcional(row.direccionNueva, 300), puntos },
  };
}

export type CambioReclamo = Partial<{
  estado: EstadoReclamo;
  destino: DestinoReclamo;
  respuestaParaSocio: string;
  notaInterna: string;
  tomadoPor: string;
  rellama: string;
}>;

// Valida un cambio de la ficha contra el reclamo como está. La respuesta para el socio la lee el agente en voz
// alta: no puede faltar en los estados que la comunican.
export function validarCambio(input: unknown, actual: { estado: EstadoReclamo; respuestaParaSocio: string | null }):
  { ok: true; cambio: CambioReclamo } | { ok: false; error: string } {
  const row = (input ?? {}) as Record<string, unknown>;
  const cambio: CambioReclamo = {};
  if (row.estado !== undefined) {
    if (!esEstado(row.estado)) return { ok: false, error: "Estado desconocido." };
    cambio.estado = row.estado;
  }
  if (row.destino !== undefined) {
    if (!esDestino(row.destino)) return { ok: false, error: "Destino desconocido." };
    cambio.destino = row.destino;
  }
  if (row.respuestaParaSocio !== undefined) cambio.respuestaParaSocio = String(row.respuestaParaSocio ?? "").trim().slice(0, 1000);
  if (row.notaInterna !== undefined) cambio.notaInterna = String(row.notaInterna ?? "").trim().slice(0, 2000);
  if (row.tomadoPor !== undefined) cambio.tomadoPor = texto(row.tomadoPor, 120);
  if (row.rellama !== undefined) cambio.rellama = texto(row.rellama, 120);
  const estado = cambio.estado ?? actual.estado;
  const respuesta = cambio.respuestaParaSocio ?? actual.respuestaParaSocio ?? "";
  if (ESTADOS_CON_RESPUESTA.includes(estado) && !respuesta.trim()) {
    return { ok: false, error: `Para pasarlo a ${estadosReclamo[estado]} cargá la respuesta para el socio.` };
  }
  return { ok: true, cambio };
}

// Clave de idempotencia de lo que registra el agente: en una llamada, el mismo reclamo (familia y canje) es uno
// solo; si se repite, el socio corrigió un dato (por ejemplo, el teléfono).
export function claveAgente(callId: string, tipo: TipoReclamo, idRedencion: string | null) {
  return `agente:${callId}:${familiaDe(tipo)}:${idRedencion ?? ""}`;
}
