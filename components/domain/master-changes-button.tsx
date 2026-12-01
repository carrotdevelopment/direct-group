"use client";

import { useEffect, useState } from "react";
import { History, X } from "lucide-react";
import { Button } from "@/components/ui/button";

type Change = { id: string; key: string; action: "alta" | "cambio" | "baja"; fields: string[]; before: Record<string, unknown> | null; after: Record<string, unknown> | null; user: string; createdAt: string };

const FIELD_LABEL: Record<string, string> = {
  code: "Código único", name: "Producto", active: "Activo", brand: "Marca", supplier: "Proveedor", supplierCode: "Código proveedor",
  category: "Categoría", unitsPerPackage: "Bulto", imageUrl: "Imagen", description: "Descripción", uniqueCode: "Código único",
  assignedMonth: "Mes", assignedYear: "Año", correctionReason: "Motivo de corrección", voidedAt: "Anulado", voidReason: "Motivo de anulación",
};
const ACTION_LABEL = { alta: "Alta", cambio: "Cambio", baja: "Baja" } as const;
const ACTION_STYLE = { alta: "bg-[#e7f6ec] text-[#1d7a3e]", cambio: "bg-[#edf4fc] text-[#0b5bbb]", baja: "bg-[#fdecec] text-[#b42318]" } as const;

const show = (value: unknown) => (value === true ? "Sí" : value === false ? "No" : value === null || value === undefined || value === "" ? "—" : String(value));

function detail(change: Change) {
  if (change.action === "cambio") {
    return change.fields.map((field) => `${FIELD_LABEL[field] ?? field}: ${show(change.before?.[field])} → ${show(change.after?.[field])}`).join(" · ");
  }
  const row = change.after ?? change.before ?? {};
  return [row.name, row.uniqueCode && `Código único ${row.uniqueCode}`, row.active === false && "inactivo"].filter(Boolean).join(" · ");
}

// Botón y ventana con el historial de quién creó, cambió o borró productos o códigos cliente.
export function MasterChangesButton({ entity }: { entity: "producto" | "codigo_cliente" }) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [changes, setChanges] = useState<Change[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setError("");
      fetch(`/api/local-db/cambios?entidad=${entity}&q=${encodeURIComponent(search)}`, { cache: "no-store", signal: controller.signal })
        .then(async (response) => {
          const data = await response.json().catch(() => ({}));
          if (!response.ok) throw new Error(data.message || "No se pudo leer el historial.");
          setChanges(data.changes ?? []);
        })
        .catch((reason: Error) => { if (reason.name !== "AbortError") setError(reason.message); });
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [open, search, entity]);

  return (
    <>
      <Button type="button" size="sm" variant="secondary" onClick={() => setOpen(true)}>
        <History size={14} /> Historial de cambios
      </Button>
      {open && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/45 p-4" onClick={() => setOpen(false)}>
          <div className="flex max-h-[85vh] w-full max-w-5xl flex-col rounded-2xl bg-white p-5 shadow-xl" onClick={(event) => event.stopPropagation()}>
            <div className="mb-3 flex items-start justify-between gap-3">
              <div>
                <div className="eyebrow">{entity === "producto" ? "Productos" : "Códigos cliente"}</div>
                <h2 className="text-lg font-black text-[#10233f]">Historial de cambios</h2>
                <p className="text-xs text-[#5a6a82]">Quién dio de alta, cambió o borró cada {entity === "producto" ? "producto" : "código"}. Se registra desde el 01/12/2026.</p>
              </div>
              <button type="button" onClick={() => setOpen(false)} aria-label="Cerrar" className="grid h-8 w-8 place-items-center rounded-lg hover:bg-[#f1f5fa]"><X size={16} /></button>
            </div>
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={entity === "producto" ? "Buscar código único" : "Buscar cliente o código"}
              className="mb-3 h-9 w-72 rounded-lg border border-[#cfd9e6] px-3 text-sm" />
            <div className="min-h-0 flex-1 overflow-auto rounded-lg border border-[#dbe4ef]">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-[#f6f9fc] text-left text-xs font-bold text-[#5a6a82]">
                  <tr><th className="px-3 py-2">Fecha</th><th className="px-3 py-2">Usuario</th><th className="px-3 py-2">Acción</th><th className="px-3 py-2">{entity === "producto" ? "Código único" : "Cliente · Código"}</th><th className="px-3 py-2">Detalle</th></tr>
                </thead>
                <tbody>
                  {(changes ?? []).map((change) => (
                    <tr key={change.id} className="border-t border-[#eef2f7] align-top">
                      <td className="whitespace-nowrap px-3 py-2">{new Date(change.createdAt).toLocaleString("es-AR")}</td>
                      <td className="px-3 py-2 font-semibold">{change.user}</td>
                      <td className="px-3 py-2"><span className={`rounded px-1.5 py-0.5 text-xs font-bold ${ACTION_STYLE[change.action]}`}>{ACTION_LABEL[change.action]}</span></td>
                      <td className="px-3 py-2 font-mono text-xs">{change.key}</td>
                      <td className="px-3 py-2 text-xs text-[#33445c]">{detail(change)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {error && <p className="p-4 text-sm text-[#b42318]">{error}</p>}
              {!error && changes === null && <p className="p-4 text-sm text-[#5a6a82]">Cargando…</p>}
              {!error && changes?.length === 0 && <p className="p-4 text-sm text-[#5a6a82]">Sin cambios registrados.</p>}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
