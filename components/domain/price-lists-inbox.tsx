"use client";

import { useMemo, useState } from "react";
import { ChevronDown, FileText, Search, Sparkles, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { ListVerdict, PreviewSummary } from "@/lib/price-list-verdict";

type Reading =
  | { status: "pendiente" }
  | { status: "error"; message: string }
  | { status: "leida"; documentSupplier: string; documentPeriod: string | null; rows: number; proposed: number };

export type ReceivedListGroup = {
  supplier: string;
  period: string;
  summary: PreviewSummary | null;
  // Alguna lista todavía no la leyó Claude (se lee en la próxima revisión del correo).
  waiting?: boolean;
  // Qué hay que hacer con estas listas (null mientras esperan la lectura).
  verdict?: ListVerdict | null;
  files: { id: string; name: string; sender: string; receivedAt: string; reading?: Reading | null }[];
};

// Lista ya cargada o descartada (a mano o por el lector), de los últimos 90 días.
export type ResolvedList = {
  id: string;
  supplier: string;
  period: string;
  fileName: string;
  sender: string;
  receivedAt: string;
  status: "cargada" | "descartada";
  // Qué documento era, solo si lo descartó el lector (Factura, Catálogo sin precios…).
  kind: string | null;
  resolvedBy: string | null;
  resolvedAt: string | null;
  loadedCount: number | null;
  hasFile: boolean;
};

type Filter = "revisar" | "sin_cambios" | "esperando" | "cargadas" | "descartadas";

const FILTERS: { key: Filter; label: string; help: string }[] = [
  { key: "revisar", label: "Para revisar", help: "Traen precios nuevos o distintos a los cargados, o algo para mirar antes de cargar. Nada se carga hasta confirmar la vista previa." },
  { key: "sin_cambios", label: "Sin cambios", help: "No hay nada para actualizar: lo que traen ya está cargado igual, no son de productos cargados o no traen precios de compra. Se pueden descartar." },
  { key: "esperando", label: "Esperando lectura", help: "Claude las lee en la próxima revisión del correo (cada hora, de 8 a 19, de lunes a viernes)." },
  { key: "cargadas", label: "Cargadas", help: "Listas de las que se cargaron precios en los últimos 90 días." },
  { key: "descartadas", label: "Descartadas", help: "Descartadas a mano o por el lector (facturas, legajos, catálogos sin precios) en los últimos 90 días. Si alguna era una lista, abrila y cargala por archivo." },
];

const VERDICT_TONE: Record<ListVerdict["kind"], "info" | "warning" | "neutral" | "danger"> = {
  actualiza: "info",
  revisar: "warning",
  sin_cambios: "neutral",
  sin_costos: "neutral",
  error: "danger",
};
const VERDICT_LABEL: Record<ListVerdict["kind"], string> = {
  actualiza: "Actualiza precios",
  revisar: "Revisar antes de cargar",
  sin_cambios: "Nada para actualizar",
  sin_costos: "No trae costos",
  error: "No se pudo leer",
};

const filterOf = (group: ReceivedListGroup): Filter => {
  if (group.waiting || !group.verdict) return "esperando";
  return group.verdict.kind === "sin_cambios" || group.verdict.kind === "sin_costos" ? "sin_cambios" : "revisar";
};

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

// Detalle contra el último precio cargado de cada producto.
function summaryText(summary: PreviewSummary) {
  const up = summary.up ?? 0;
  const down = summary.down ?? 0;
  const other = summary.changed - up - down;
  const changes = [
    up ? `${up} ${up === 1 ? "sube" : "suben"} de costo` : "",
    down ? `${down} ${down === 1 ? "baja" : "bajan"} de costo` : "",
    other ? `${other} solo de PVP o IVA` : "",
  ].filter(Boolean).join(", ");
  return [
    summary.changed ? `${summary.changed} ${summary.changed === 1 ? "cambia" : "cambian"} (${changes})` : "",
    summary.created ? `${summary.created} sin precio anterior` : "",
    summary.same ? `${summary.same} ${summary.same === 1 ? "igual" : "iguales"} al último cargado` : "",
    summary.unmatched ? `${summary.unmatched} ${summary.unmatched === 1 ? "producto que no está" : "productos que no están"} en la plataforma` : "",
  ].filter(Boolean).join(" · ");
}

// Listas cargadas o descartadas juntas (misma carga): se muestran como una sola entrada.
function groupHistory(lists: ResolvedList[]) {
  const groups = new Map<string, ResolvedList[]>();
  for (const list of lists) {
    const key = [list.supplier, list.period, list.status, list.resolvedBy, list.resolvedAt?.slice(0, 16)].join("|");
    groups.set(key, [...(groups.get(key) ?? []), list]);
  }
  return [...groups.values()];
}

function historyText(first: ResolvedList) {
  const when = first.resolvedAt ? ` el ${dateLabel(first.resolvedAt)}` : "";
  if (first.status === "cargada") {
    const count = first.loadedCount == null ? "" : ` · ${first.loadedCount} ${first.loadedCount === 1 ? "precio cargado" : "precios cargados"}`;
    return `Cargada por ${first.resolvedBy || "—"}${when}${count}`;
  }
  if (first.kind) return `Descartada por el lector${when}: no era una lista de precios (${first.kind})`;
  return `Descartada por ${first.resolvedBy || "—"}${when}`;
}

const fileUrl = (id: string) => `/api/price-requests/listas?archivo=${id}`;

// Listas que llegaron por correo: las que esperan revisión y lo que ya se cargó o descartó.
// Nada se carga hasta confirmar la vista previa.
export function PriceListsInbox({
  groups,
  history = [],
  loaded = true,
  busy,
  onReview,
  onDiscard,
}: {
  groups: ReceivedListGroup[];
  history?: ResolvedList[];
  // Mientras no llegaron las listas, la sección se muestra igual (con "Cargando…") para que la página no salte.
  loaded?: boolean;
  busy: boolean;
  onReview: (group: ReceivedListGroup) => void;
  onDiscard: (group: ReceivedListGroup) => void;
}) {
  // Plegada como "Proveedores y destinatarios": arriba queda el resumen.
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<Filter>("revisar");
  const [query, setQuery] = useState("");
  const [month, setMonth] = useState("");

  const months = useMemo(
    () => [...new Set([...groups.map((group) => group.period), ...history.map((list) => list.period)])].sort().reverse(),
    [groups, history],
  );
  const matches = (supplier: string, period: string) =>
    (!query.trim() || supplier.toLowerCase().includes(query.trim().toLowerCase())) && (!month || period === month);

  const pending = groups.filter((group) => matches(group.supplier, group.period));
  const resolved = groupHistory(history.filter((list) => matches(list.supplier, list.period)));
  const counts: Record<Filter, number> = {
    revisar: pending.filter((group) => filterOf(group) === "revisar").length,
    sin_cambios: pending.filter((group) => filterOf(group) === "sin_cambios").length,
    esperando: pending.filter((group) => filterOf(group) === "esperando").length,
    cargadas: resolved.filter((lists) => lists[0].status === "cargada").length,
    descartadas: resolved.filter((lists) => lists[0].status === "descartada").length,
  };

  const shownPending = pending.filter((group) => filterOf(group) === filter);
  const shownHistory = resolved.filter((lists) => (filter === "cargadas" ? lists[0].status === "cargada" : filter === "descartadas" && lists[0].status === "descartada"));
  const isHistory = filter === "cargadas" || filter === "descartadas";
  const empty = isHistory ? !shownHistory.length : !shownPending.length;

  return (
    <section className="card mb-5 overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        className={`flex w-full items-center gap-3 bg-[#edf4fc] px-5 py-3 text-left ${open ? "border-b border-[#dbe4ef]" : ""}`}
      >
        <ChevronDown size={18} className={`shrink-0 text-[#0b5bbb] transition ${open ? "" : "-rotate-90"}`} />
        <div className="min-w-0">
          <div className="eyebrow">Correo de proveedores</div>
          <h2 className="mt-0.5 text-sm font-black text-[#10233f]">Listas recibidas por correo</h2>
          <p className="mt-0.5 text-[11px] font-semibold text-[#5a6a82]">
            {loaded ? (
              <>
                {counts.revisar} para revisar · {counts.sin_cambios} sin cambios
                {counts.esperando > 0 && ` · ${counts.esperando} esperando lectura`}
              </>
            ) : (
              "Buscando listas…"
            )}
            {" · se revisa cada hora, de 8 a 19"}
            {!open && " · tocá para ver las listas"}
          </p>
        </div>
      </button>

      {open && (
      <>
      <div className="space-y-2 border-b border-[#e7edf4] px-5 py-3">
        <div className="flex flex-wrap gap-1.5" role="tablist">
          {FILTERS.map((item) => (
            <button
              key={item.key}
              type="button"
              role="tab"
              aria-selected={filter === item.key}
              onClick={() => setFilter(item.key)}
              className={`rounded-full border px-3 py-1 text-[11px] font-bold ${
                filter === item.key ? "border-[#0b5bbb] bg-[#0b5bbb] text-white" : "border-[#dbe4ef] bg-white text-[#425979] hover:border-[#0b5bbb]"
              }`}
            >
              {item.label} <span className={filter === item.key ? "text-[#cfe0f5]" : "text-[#8a99ad]"}>{counts[item.key]}</span>
            </button>
          ))}
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <label className="relative flex-1">
            <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[#8a99ad]" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Buscar proveedor"
              className="h-8 w-full rounded-lg border border-[#dbe4ef] pl-8 pr-2 text-[12px] outline-none focus:border-[#0b5bbb]"
            />
          </label>
          <select
            value={month}
            onChange={(event) => setMonth(event.target.value)}
            className="h-8 rounded-lg border border-[#dbe4ef] bg-white px-2 text-[12px] text-[#10233f] outline-none focus:border-[#0b5bbb]"
            aria-label="Mes"
          >
            <option value="">Todos los meses</option>
            {months.map((period) => <option key={period} value={period}>{monthLabel(period)}</option>)}
          </select>
        </div>
        <p className="text-[11px] text-[#5a6a82]">{FILTERS.find((item) => item.key === filter)?.help}</p>
      </div>

      {empty && (
        <div className="px-5 py-6 text-center text-[12px] text-[#8a99ad]">{loaded ? "No hay listas en esta vista." : "Cargando las listas recibidas…"}</div>
      )}

      {!isHistory && shownPending.length > 0 && (
        <ul className="divide-y divide-[#e7edf4]">
          {shownPending.map((group) => (
            <li key={`${group.supplier}|${group.period}`} className="flex flex-col gap-3 px-5 py-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0 text-[11px]">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-bold text-[#10233f]">{group.supplier} · {monthLabel(group.period)}</span>
                  {group.verdict ? (
                    <Badge tone={VERDICT_TONE[group.verdict.kind]}>{VERDICT_LABEL[group.verdict.kind]}</Badge>
                  ) : (
                    <Badge tone="neutral">Esperando lectura</Badge>
                  )}
                </div>
                <div className="mt-1 font-semibold text-[#10233f]">{group.verdict ? group.verdict.text : "Esperando la lectura con IA."}</div>
                {group.summary && <div className="mt-0.5 text-[#5a6a82]">{summaryText(group.summary)}</div>}
                {group.files.map((file) => (
                  <div key={file.id} className="mt-0.5 break-words text-[#5a6a82]">
                    <a href={fileUrl(file.id)} target="_blank" rel="noreferrer" className="font-semibold text-[#425979] hover:underline">{file.name}</a> — {file.sender}, {dateLabel(file.receivedAt)}
                    {file.reading && (
                      <div className={`flex items-center gap-1 ${file.reading.status === "error" ? "text-[#b42318]" : "text-[#0b5bbb]"}`}>
                        <Sparkles size={11} className="shrink-0" /> {readingText(file.reading, group.period)}
                      </div>
                    )}
                  </div>
                ))}
              </div>
              <div className="flex shrink-0 gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant={filter === "sin_cambios" ? "secondary" : "primary"}
                  onClick={() => onReview(group)}
                  disabled={busy || group.waiting || group.verdict?.kind === "sin_costos"}
                >
                  {filter === "sin_cambios" ? "Ver igual" : "Revisar precios"}
                </Button>
                <Button type="button" size="sm" variant="ghost" onClick={() => onDiscard(group)} disabled={busy}><Trash2 size={13} /> Descartar</Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {isHistory && shownHistory.length > 0 && (
        <ul className="divide-y divide-[#e7edf4]">
          {shownHistory.map((lists) => (
            <li key={lists.map((list) => list.id).join("|")} className="px-5 py-3 text-[11px]">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold text-[#10233f]">{lists[0].supplier} · {monthLabel(lists[0].period)}</span>
                <Badge tone={lists[0].status === "cargada" ? "success" : "neutral"}>{lists[0].status === "cargada" ? "Cargada" : "Descartada"}</Badge>
              </div>
              <div className="mt-1 font-semibold text-[#425979]">{historyText(lists[0])}</div>
              {lists.map((list) => (
                <div key={list.id} className="mt-0.5 flex flex-wrap items-center gap-1 break-words text-[#5a6a82]">
                  <FileText size={11} className="shrink-0" />
                  {list.hasFile ? (
                    <a href={fileUrl(list.id)} target="_blank" rel="noreferrer" className="font-semibold text-[#0b5bbb] hover:underline">{list.fileName}</a>
                  ) : (
                    <span>{list.fileName}</span>
                  )}
                  <span>— {list.sender}, {dateLabel(list.receivedAt)}</span>
                </div>
              ))}
            </li>
          ))}
        </ul>
      )}
      </>
      )}
    </section>
  );
}
