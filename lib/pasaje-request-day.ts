// Días de carga de pasajes: Liz los sube a Urbano los martes y los jueves, y cada pasaje tiene que salir con
// esa fecha de solicitud. Fechas como AAAA-MM-DD (día calendario, sin hora). Sirve en la pantalla y en el
// servidor.

const PASAJE_WEEKDAYS = new Set([2, 4]); // martes, jueves
const WEEKDAY_NAMES = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];

const weekday = (iso: string) => new Date(`${iso}T12:00:00Z`).getUTCDay();

export function isPasajeDay(iso: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) && PASAJE_WEEKDAYS.has(weekday(iso));
}

// El mismo día si es martes o jueves; si no, el próximo martes o jueves.
export function nextPasajeDay(iso: string) {
  let day = Date.parse(`${iso}T12:00:00Z`);
  if (Number.isNaN(day)) throw new Error(`Fecha inválida: ${iso}`);
  while (!PASAJE_WEEKDAYS.has(new Date(day).getUTCDay())) day += 86_400_000;
  return new Date(day).toISOString().slice(0, 10);
}

// Día de hoy en Argentina (UTC-3, sin horario de verano) como AAAA-MM-DD.
export function argentinaToday(now = new Date()) {
  return new Date(now.getTime() - 3 * 3_600_000).toISOString().slice(0, 10);
}

// Fecha de solicitud que se propone por defecto: hoy si es martes o jueves, si no el próximo.
export function defaultPasajeDay(now = new Date()) {
  return nextPasajeDay(argentinaToday(now));
}

export function pasajeDayProblem(iso: string) {
  if (isPasajeDay(iso)) return null;
  const [year, month, date] = iso.split("-");
  const next = nextPasajeDay(iso).split("-").reverse().join("/");
  return `La fecha de solicitud ${date}/${month}/${year} es ${WEEKDAY_NAMES[weekday(iso)]}: los pasajes salen martes o jueves (el próximo es ${next}).`;
}

// "jueves 10/12/2026"
export function pasajeDayLabel(iso: string) {
  return `${WEEKDAY_NAMES[weekday(iso)]} ${iso.split("-").reverse().join("/")}`;
}
