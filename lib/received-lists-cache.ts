// Lo que muestra la bandeja de listas recibidas tarda en calcularse (cruza cada lista con los precios cargados): se
// guarda unos minutos. Se recalcula si cambian las listas pendientes (llegó o se leyó una, se cargó o se descartó) o si
// se cargaron precios desde esta plataforma; los precios cambiados por otro lado se ven a los 5 minutos.
const TTL = 5 * 60_000;

let cached: { key: string; at: number; value: unknown } | null = null;

export function cachedInbox<T>(key: string, now = Date.now()): T | null {
  return cached && cached.key === key && now - cached.at < TTL ? (cached.value as T) : null;
}

export function storeInbox(key: string, value: unknown, now = Date.now()) {
  cached = { key, at: now, value };
}

export function invalidateInbox() {
  cached = null;
}
