"use client";

import { Inbox, Sparkles, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";

type Reading =
  | { status: "pendiente" }
  | { status: "error"; message: string }
  | { status: "leida"; documentSupplier: string; documentPeriod: string | null; rows: number; proposed: number };

export type ReceivedListGroup = {
  supplier: string;
  period: string;
  summary: { created: number; changed: number; same: number; unmatched: number } | null;
  // Alguna lista todavía no la leyó Claude (se lee en la próxima revisión del correo).
  waiting?: boolean;
  files: { id: string; name: string; sender: string; receivedAt: string; reading?: Reading | null }[];
};

export type AutoDiscardedList = { id: string; supplier: string; fileName: string; sender: string; receivedAt: string; kind: string };

function readingText(reading: Reading, period: string) {
  if (reading.status === "pendiente") return "Se lee con IA en la próxima revisión del correo.";
  if (reading.status === "error") return `No se pudo leer con IA: ${reading.message}`;
  const parts = [reading.rows ? `Leída con IA: ${reading.rows} ${reading.rows === 1 ? "producto" : "productos"} con costo` : "Leída con IA: sin precios de compra"];
  if (reading.proposed) parts.push(`${reading.proposed} cruzados por descripción (para confirmar)`);
  if (reading.documentPeriod && reading.documentPeriod !== period) parts.push(`el documento dice ${monthLabel(reading.documentPeriod)}`);
  return parts.join(" · ");
}

const monthLabel = (period: string) =>
  new Intl.DateTimeFormat("es-AR", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${period}-01T00:00:00Z`));
const dateLabel = (value: string) =>
  new Intl.DateTimeFormat("es-AR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "America/Argentina/Buenos_Aires" }).format(new Date(value));

function summaryText({ summary, files }: ReceivedListGroup) {
  if (!summary) return "No pude leer el archivo.";
  if (summary.created + summary.changed + summary.same + summary.unmatched === 0) {
    return files.some((file) => file.reading?.status === "leida")
      ? "La lista no trae precios de compra para cargar (por ejemplo, solo precios de venta al público)."
      : "El archivo no tiene el formato de lista de este proveedor.";
  }
  return [
    `${summary.created} ${summary.created === 1 ? "precio nuevo" : "precios nuevos"}`,
    `${summary.changed} ${summary.changed === 1 ? "cambia" : "cambian"} lo cargado`,
    `${summary.same} ya ${summary.same === 1 ? "cargado igual" : "cargados iguales"}`,
    `${summary.unmatched} sin producto`,
  ].join(" · ");
}

// Listas que llegaron por correo y esperan revisión. Nada se carga hasta confirmar la vista previa.
export function PriceListsInbox({
  groups,
  discarded = [],
  busy,
  onReview,
  onDiscard,
}: {
  groups: ReceivedListGroup[];
  discarded?: AutoDiscardedList[];
  busy: boolean;
  onReview: (group: ReceivedListGroup) => void;
  onDiscard: (group: ReceivedListGroup) => void;
}) {
  if (!groups.length && !discarded.length) return null;
  return (
    <section className="card mb-5 overflow-hidden">
      <div className="flex items-center gap-2 border-b border-[#dbe4ef] bg-[#edf4fc] px-5 py-3">
        <Inbox size={16} className="text-[#0b5bbb]" />
        <h2 className="text-sm font-black text-[#10233f]">Listas recibidas por correo para revisar</h2>
      </div>
      <ul className="divide-y divide-[#e7edf4]">
        {groups.map((group) => (
          <li key={`${group.supplier}|${group.period}`} className="flex flex-col gap-3 px-5 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 text-[11px]">
              <div className="text-xs font-bold text-[#10233f]">{group.supplier} · {monthLabel(group.period)}</div>
              <div className="mt-0.5 font-semibold text-[#425979]">{group.waiting ? "Esperando la lectura con IA." : summaryText(group)}</div>
              {group.files.map((file) => (
                <div key={file.id} className="mt-0.5 break-words text-[#5a6a82]">
                  {file.name} — {file.sender}, {dateLabel(file.receivedAt)}
                  {file.reading && (
                    <div className={`flex items-center gap-1 ${file.reading.status === "error" ? "text-[#b42318]" : "text-[#0b5bbb]"}`}>
                      <Sparkles size={11} className="shrink-0" /> {readingText(file.reading, group.period)}
                    </div>
                  )}
                </div>
              ))}
            </div>
            <div className="flex shrink-0 gap-2">
              <Button type="button" size="sm" onClick={() => onReview(group)} disabled={busy || group.waiting}>Revisar precios</Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => onDiscard(group)} disabled={busy}><Trash2 size={13} /> Descartar</Button>
            </div>
          </li>
        ))}
      </ul>
      {discarded.length > 0 && (
        <details className="border-t border-[#dbe4ef] px-5 py-3 text-[11px] text-[#5a6a82]">
          <summary className="cursor-pointer font-semibold text-[#425979]">
            {discarded.length} {discarded.length === 1 ? "adjunto descartado" : "adjuntos descartados"} por el lector en los últimos 30 días (no eran listas de precios)
          </summary>
          <ul className="mt-2 space-y-0.5">
            {discarded.map((item) => (
              <li key={item.id} className="break-words">
                <span className="font-semibold text-[#425979]">{item.kind}</span> · {item.supplier} · {item.fileName} — {item.sender}, {dateLabel(item.receivedAt)}
              </li>
            ))}
          </ul>
          <p className="mt-2">Si alguno era una lista, pedile al proveedor que la reenvíe o cargala por archivo.</p>
        </details>
      )}
    </section>
  );
}
