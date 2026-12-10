// Sin dependencias del servidor: lo usa también la pantalla.
// Contra el último precio cargado de cada producto: created = sin precio cargado nunca, changed = distinto (up/down:
// cuántos suben o bajan de costo), same = igual. unmatched = filas de productos que no están en la plataforma.
export type PreviewSummary = { created: number; changed: number; same: number; unmatched: number; up?: number; down?: number };

export type ListVerdict = {
  // actualiza: hay precios nuevos o distintos · revisar: hay algo raro antes de cargar · sin_cambios: lo que trae ya está
  // cargado igual o no es de productos nuestros · sin_costos: no trae precios de compra · error: no se pudo leer.
  kind: "actualiza" | "revisar" | "sin_cambios" | "sin_costos" | "error";
  text: string;
};

const monthsBefore = (earlier: string, later: string) => {
  const [y1, m1] = earlier.split("-").map(Number);
  const [y2, m2] = later.split("-").map(Number);
  return (y2 - y1) * 12 + (m2 - m1);
};

const monthName = (period: string) =>
  new Intl.DateTimeFormat("es-AR", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${period}-01T00:00:00Z`));

// Qué hay que hacer con las listas de un proveedor y mes, en una frase.
export function listVerdict(
  summary: PreviewSummary | null,
  { period, documentPeriods = [], wideChange = null, readWithAi = false }: { period: string; documentPeriods?: string[]; wideChange?: number | null; readWithAi?: boolean },
): ListVerdict {
  if (!summary) return { kind: "error", text: "No se pudo leer el archivo." };
  const { created, changed, same, unmatched } = summary;
  if (created + changed + same + unmatched === 0) {
    return readWithAi
      ? { kind: "sin_costos", text: "No trae precios de compra (por ejemplo, solo precios de venta al público)." }
      : { kind: "error", text: "El archivo no tiene el formato de lista de este proveedor." };
  }
  if (created + changed === 0) {
    return same
      ? { kind: "sin_cambios", text: "Nada para actualizar: los precios son iguales a los últimos cargados." }
      : { kind: "sin_cambios", text: "Nada para actualizar: ningún producto de la lista está cargado en la plataforma." };
  }
  const updates = [
    changed ? `${changed} ${changed === 1 ? "precio cambia" : "precios cambian"} contra el último cargado` : "",
    created ? `${created} ${created === 1 ? "producto no tiene" : "productos no tienen"} precio cargado` : "",
  ].filter(Boolean).join(" y ");
  // Una lista fechada el mes anterior suele ser la vigente (llega a principio de mes); de dos meses o más, ya no.
  const older = documentPeriods.filter((item) => monthsBefore(item, period) >= 2).sort()[0];
  const checks = [
    older ? `el documento es de ${monthName(older)}: revisá si sigue vigente` : "",
    wideChange != null ? `los costos dan en general ${wideChange > 0 ? "+" : ""}${wideChange}% contra lo cargado: revisá descuentos o unidades` : "",
  ].filter(Boolean);
  if (checks.length) return { kind: "revisar", text: `${updates[0].toUpperCase()}${updates.slice(1)}, pero ${checks.join(", y ")}.` };
  return { kind: "actualiza", text: `${updates[0].toUpperCase()}${updates.slice(1)}.` };
}
