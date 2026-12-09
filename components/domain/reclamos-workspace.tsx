"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, History, PhoneCall, Plus, RefreshCw, Search } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  destinosReclamo, ESTADOS_CON_RESPUESTA, estadosPedido, estadosReclamo, origenesReclamo, tiposReclamo,
  type DestinoReclamo, type EstadoPedido, type EstadoReclamo, type TipoReclamo,
} from "@/lib/reclamos";
import type { CanjeCredicoop, FichaReclamo, FilaBandeja, PedidoLlamado, ReclamoDelSocio, ResultadoRegistro } from "@/lib/reclamos-db";

type Panel = { tipo: "ficha"; id: number } | { tipo: "alta" } | { tipo: "historial" } | { tipo: "pedidos" } | null;

const input = "h-9 w-full rounded-xl border border-[#dbe4ef] bg-white px-3 text-xs outline-none focus:border-[#7da4d3]";
const area = "w-full rounded-xl border border-[#dbe4ef] bg-white px-3 py-2 text-xs outline-none focus:border-[#7da4d3]";
const etiqueta = "grid gap-1 text-[11px] font-bold text-[#334b6b]";

function fecha(iso: string | null, conHora = false) {
  if (!iso) return "";
  return new Date(iso).toLocaleString("es-AR", {
    day: "2-digit", month: "2-digit", year: "numeric",
    ...(conHora ? { hour: "2-digit", minute: "2-digit" } : {}),
    timeZone: "America/Argentina/Buenos_Aires",
  });
}

const tonoEstado = (estado: EstadoReclamo) =>
  estado === "NUEVO" ? "danger" : estado === "CERRADO" || estado === "DESCARTADO" ? "neutral" : estado === "EN_GESTION" ? "info" : "success";

async function pedir<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: "no-store", ...init, headers: { "Content-Type": "application/json", ...init?.headers } });
  const data = (await response.json().catch(() => ({}))) as T & { message?: string };
  if (!response.ok) throw new Error(data.message || "No se pudo completar la operación.");
  return data;
}

function MensajeError({ texto }: { texto: string }) {
  return texto ? <p className="rounded-xl bg-[#fdeeee] px-3 py-2 text-xs font-bold text-[#a43d39]">{texto}</p> : null;
}

export function ReclamosWorkspace({ puedeEditar, usuario }: { puedeEditar: boolean; usuario: string }) {
  const [destino, setDestino] = useState<DestinoReclamo>("LOGISTICA");
  const [estado, setEstado] = useState<string>("ABIERTOS");
  const [tipo, setTipo] = useState<string>("");
  const [filas, setFilas] = useState<FilaBandeja[]>([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState("");
  const [panel, setPanel] = useState<Panel>(null);

  const cargar = useCallback(async () => {
    setCargando(true);
    setError("");
    try {
      const params = new URLSearchParams({ destino, estado, ...(tipo ? { tipo } : {}) });
      setFilas((await pedir<{ reclamos: FilaBandeja[] }>(`/api/reclamos?${params}`)).reclamos);
    } catch (err) {
      setFilas([]);
      setError(err instanceof Error ? err.message : "No se pudieron cargar los reclamos.");
    } finally {
      setCargando(false);
    }
  }, [destino, estado, tipo]);

  useEffect(() => {
    // Sincroniza la bandeja con los filtros elegidos.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void cargar();
  }, [cargar]);

  return (
    // En escritorio, bandeja y ficha ocupan todo el alto de la ventana y cada una tiene su propio scroll.
    <div className="grid gap-4 xl:h-[calc(100vh-2.5rem)] xl:grid-cols-[minmax(420px,560px)_1fr] xl:grid-rows-[minmax(0,1fr)]">
      <section className="card animate-enter flex min-h-[600px] flex-col overflow-hidden xl:min-h-0">
        <div className="flex flex-wrap items-center gap-2 border-b border-[#e1e8f1] bg-white p-3">
          <div className="flex rounded-xl bg-[#edf1f6] p-1" role="tablist" aria-label="Destino">
            {(Object.keys(destinosReclamo) as DestinoReclamo[]).map((clave) => (
              <button key={clave} role="tab" aria-selected={destino === clave} type="button" onClick={() => setDestino(clave)}
                className={`rounded-lg px-3 py-1.5 text-xs font-bold ${destino === clave ? "bg-white text-[#062b5b] shadow-sm" : "text-[#5a6a82]"}`}>
                {destinosReclamo[clave]}
              </button>
            ))}
          </div>
          <select aria-label="Estado" value={estado} onChange={(e) => setEstado(e.target.value)} className={`${input} w-auto`}>
            <option value="ABIERTOS">Abiertos</option>
            {Object.entries(estadosReclamo).map(([clave, nombre]) => <option key={clave} value={clave}>{nombre}</option>)}
            <option value="TODOS">Todos</option>
          </select>
          <select aria-label="Tipo" value={tipo} onChange={(e) => setTipo(e.target.value)} className={`${input} w-auto`}>
            <option value="">Todos los tipos</option>
            {Object.entries(tiposReclamo).map(([clave, nombre]) => <option key={clave} value={clave}>{nombre}</option>)}
          </select>
          <Button size="sm" variant="ghost" onClick={() => void cargar()} aria-label="Actualizar" title="Actualizar">
            <RefreshCw size={14} className={cargando ? "animate-spin" : ""} />
          </Button>
        </div>
        <div className="flex gap-2 border-b border-[#e1e8f1] bg-white px-3 py-2">
          {puedeEditar && <Button size="sm" onClick={() => setPanel({ tipo: "alta" })}><Plus size={14} /> Nuevo reclamo</Button>}
          <Button size="sm" variant="secondary" onClick={() => setPanel({ tipo: "historial" })}><History size={14} /> Historial de un socio</Button>
          <Button size="sm" variant="secondary" onClick={() => setPanel({ tipo: "pedidos" })}><PhoneCall size={14} /> Pedidos de llamado</Button>
        </div>

        <div className="flex-1 divide-y divide-[#e7edf4] overflow-y-auto">
          {error && <div className="m-3"><MensajeError texto={error} /></div>}
          {!error && cargando && filas.length === 0 && <p className="p-4 text-xs font-semibold text-[#5a6a82]">Cargando reclamos…</p>}
          {!error && !cargando && filas.length === 0 && <p className="p-4 text-xs font-semibold text-[#5a6a82]">No hay reclamos con estos filtros.</p>}
          {filas.map((fila) => (
            <button key={fila.id} type="button" onClick={() => setPanel({ tipo: "ficha", id: fila.id })}
              className={`block w-full px-4 py-3 text-left transition ${panel?.tipo === "ficha" && panel.id === fila.id ? "bg-[#edf4fc]" : "bg-white hover:bg-[#f6f9fd]"}`}>
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-black text-[#5a6a82]">{fila.numero}</span>
                <span className="min-w-0 flex-1 truncate text-xs font-bold text-[#10233f]">{fila.apellidoNombre}</span>
                <span className="text-[11px] font-semibold text-[#5a6a82]">DNI {fila.dni}</span>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                <Badge tone={tonoEstado(fila.estado)}>{estadosReclamo[fila.estado]}</Badge>
                <span className="text-[11px] font-semibold text-[#334b6b]">{tiposReclamo[fila.tipo]}</span>
                {fila.veces > 1 && <Badge tone={fila.escalar ? "danger" : "warning"}>×{fila.veces}</Badge>}
                {fila.escalar && <Badge tone="danger">Supervisión</Badge>}
                {fila.vencido && <Badge tone="warning" dot>Vencido</Badge>}
                {fila.origen === "AGENTE" && <Badge tone="info">Agente</Badge>}
              </div>
              <div className="mt-1 flex gap-2 text-[11px] text-[#5a6a82]">
                <span className="min-w-0 flex-1 truncate">{fila.producto || "Sin canje vinculado"}</span>
                <span>{fecha(fila.createdAt)}</span>
              </div>
            </button>
          ))}
        </div>
      </section>

      <section className="card animate-enter @container min-h-[600px] overflow-y-auto p-5 xl:min-h-0">
        {panel === null && <p className="text-xs font-semibold text-[#5a6a82]">Elegí un reclamo de la bandeja, cargá uno nuevo o buscá el historial de un socio.</p>}
        {panel?.tipo === "ficha" && <Ficha key={panel.id} id={panel.id} puedeEditar={puedeEditar} usuario={usuario} alGuardar={() => void cargar()} />}
        {panel?.tipo === "alta" && (
          <Alta alRegistrar={(resultado) => { void cargar(); setPanel({ tipo: "ficha", id: resultado.id }); }} />
        )}
        {panel?.tipo === "historial" && <HistorialSocio abrir={(id) => setPanel({ tipo: "ficha", id })} />}
        {panel?.tipo === "pedidos" && <Pedidos puedeEditar={puedeEditar} />}
      </section>
    </div>
  );
}

function Dato({ titulo, valor }: { titulo: string; valor: React.ReactNode }) {
  return (
    <div>
      <dt className="text-[11px] font-bold text-[#5a6a82]">{titulo}</dt>
      <dd className="text-xs text-[#10233f]">{valor || "—"}</dd>
    </div>
  );
}

const describirEvento = (accion: string, detalle: Record<string, unknown>) => {
  if (accion === "ALTA") return `Alta (${origenesReclamo[detalle.origen as keyof typeof origenesReclamo] ?? detalle.origen})`;
  if (accion === "REITERACION") return "Volvió a reclamar";
  if (accion === "CORRECCION") return "Corrigió un dato en la misma llamada";
  if (accion === "CAMBIO") {
    const campo = String(detalle.campo);
    const valor = (v: unknown) =>
      campo === "estado" ? estadosReclamo[v as EstadoReclamo] ?? "—" : campo === "destino" ? destinosReclamo[v as DestinoReclamo] ?? "—" : String(v ?? "—");
    const nombres: Record<string, string> = {
      estado: "Estado", destino: "Destino", respuestaParaSocio: "Respuesta para el socio", notaInterna: "Nota interna",
      tomadoPor: "Tomado por", rellama: "Rellama",
    };
    return campo === "estado" || campo === "destino" ? `${nombres[campo]}: ${valor(detalle.antes)} → ${valor(detalle.despues)}` : `${nombres[campo] ?? campo} cambiado`;
  }
  return accion;
};

function Ficha({ id, puedeEditar, usuario, alGuardar }: { id: number; puedeEditar: boolean; usuario: string; alGuardar: () => void }) {
  const [reclamo, setReclamo] = useState<FichaReclamo | null>(null);
  const [form, setForm] = useState({ estado: "", destino: "", respuestaParaSocio: "", notaInterna: "", tomadoPor: "", rellama: "" });
  const [error, setError] = useState("");
  const [aviso, setAviso] = useState("");
  const [guardando, setGuardando] = useState(false);

  const mostrar = (r: FichaReclamo) => {
    setReclamo(r);
    setForm({ estado: r.estado, destino: r.destino, respuestaParaSocio: r.respuestaParaSocio ?? "", notaInterna: r.notaInterna ?? "", tomadoPor: r.tomadoPor ?? "", rellama: r.rellama ?? "" });
  };

  useEffect(() => {
    pedir<{ reclamo: FichaReclamo }>(`/api/reclamos/${id}`).then((data) => mostrar(data.reclamo)).catch((err: Error) => setError(err.message));
  }, [id]);

  async function guardar(event: React.FormEvent) {
    event.preventDefault();
    setGuardando(true);
    setError("");
    setAviso("");
    try {
      mostrar((await pedir<{ reclamo: FichaReclamo }>(`/api/reclamos/${id}`, { method: "PATCH", body: JSON.stringify(form) })).reclamo);
      setAviso("Guardado.");
      alGuardar();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo guardar.");
    } finally {
      setGuardando(false);
    }
  }

  if (!reclamo) return error ? <MensajeError texto={error} /> : <p className="text-xs font-semibold text-[#5a6a82]">Abriendo el reclamo…</p>;
  const canje = reclamo.canje;
  const pideRespuesta = ESTADOS_CON_RESPUESTA.includes(form.estado as EstadoReclamo);

  return (
    <div className="grid gap-5">
      <header className="flex flex-wrap items-center gap-2 border-b border-[#e1e8f1] pb-4">
        <h2 className="text-lg font-black text-[#062b5b]">{reclamo.numero} · {reclamo.apellidoNombre}</h2>
        <Badge tone={tonoEstado(reclamo.estado)}>{estadosReclamo[reclamo.estado]}</Badge>
        {reclamo.veces > 1 && <Badge tone={reclamo.escalar ? "danger" : "warning"}>Reclamó {reclamo.veces} veces</Badge>}
        {reclamo.vencido && <Badge tone="warning" dot>Vencido</Badge>}
      </header>
      {reclamo.escalar && (
        <p className="flex items-center gap-2 rounded-xl bg-[#fce9e8] px-3 py-2 text-xs font-bold text-[#ad3f3b]">
          <AlertTriangle size={14} /> Reclamó {reclamo.veces} veces: pasarlo a la supervisión de Direct Group.
        </p>
      )}

      {/* Si el panel es ancho, dos columnas: el caso a la izquierda y la gestión con el historial a la derecha. */}
      <div className="grid gap-5 @4xl:grid-cols-[minmax(0,1fr)_340px] @4xl:items-start">
        <div className="grid gap-5">
          <dl className="grid gap-3 rounded-xl bg-[#f6f9fd] p-3 sm:grid-cols-3">
            <Dato titulo="Tipo" valor={tiposReclamo[reclamo.tipo]} />
            <Dato titulo="DNI" valor={reclamo.dni} />
            <Dato titulo="Teléfono" valor={reclamo.telefono} />
            <Dato titulo="Mail" valor={reclamo.mail} />
            <Dato titulo="Puntos al reclamar" valor={reclamo.puntosAlReclamar?.toLocaleString("es-AR")} />
            <Dato titulo="Origen" valor={`${origenesReclamo[reclamo.origen]} · ${reclamo.creadoPor} · ${fecha(reclamo.createdAt, true)}`} />
            {reclamo.reclamoAnterior && <Dato titulo="Reclamo anterior" valor={reclamo.reclamoAnterior} />}
          </dl>
          <div>
            <h3 className="mb-1 text-[11px] font-bold text-[#5a6a82]">Qué reclama</h3>
            <p className="whitespace-pre-wrap text-xs text-[#10233f]">{reclamo.descripcion}</p>
            {reclamo.direccionNueva && <p className="mt-2 text-xs text-[#10233f]"><strong>Dirección nueva:</strong> {reclamo.direccionNueva}</p>}
          </div>

          <div className="rounded-xl border border-[#e1e8f1] p-3">
            <h3 className="mb-2 text-xs font-black text-[#062b5b]">Canje {reclamo.idRedencion ?? ""}</h3>
            {canje ? (
              <dl className="grid gap-3 sm:grid-cols-3">
                <Dato titulo="Producto" valor={canje.producto} />
                <Dato titulo="Fecha del canje" valor={canje.fecha ? fecha(`${canje.fecha}T12:00:00Z`) : ""} />
                <Dato titulo="Estado en el banco" valor={canje.estado} />
                <Dato titulo="Dirección original" valor={`${canje.domicilio}, ${canje.localidad} (${canje.codigoPostal}), ${canje.provincia}`} />
                <Dato titulo="Teléfonos del canje" valor={canje.telefonos.join(" · ")} />
              </dl>
            ) : (
              <p className="text-xs text-[#5a6a82]">{reclamo.idRedencion ? "No se encontró ese canje en los egresos de Credicoop." : "Sin canje vinculado."}</p>
            )}
          </div>

          {reclamo.reiteraciones.length > 0 && (
            <div>
              <h3 className="mb-2 text-xs font-black text-[#062b5b]">Volvió a reclamar</h3>
              <ol className="grid gap-2">
                {reclamo.reiteraciones.map((r) => (
                  <li key={r.id} className="rounded-xl bg-[#f6f9fd] px-3 py-2 text-xs">
                    <span className="font-bold">{fecha(r.fecha, true)}</span> · {origenesReclamo[r.origen]} · {r.usuario}
                    {r.puntos !== null && <> · {r.puntos.toLocaleString("es-AR")} puntos</>}
                    <p className="mt-1 text-[#334b6b]">{r.descripcion}</p>
                  </li>
                ))}
              </ol>
            </div>
          )}
        </div>

        <div className="grid gap-5 @4xl:sticky @4xl:top-0">
          <form onSubmit={guardar} className="grid gap-3 rounded-xl border border-[#e1e8f1] p-3">
            <h3 className="text-xs font-black text-[#062b5b]">Gestión</h3>
            <div className="grid gap-3 @lg:grid-cols-2 @4xl:grid-cols-1">
              <label className={etiqueta}>Estado
                <select disabled={!puedeEditar} value={form.estado} onChange={(e) => setForm({ ...form, estado: e.target.value })} className={input}>
                  {Object.entries(estadosReclamo).map(([clave, nombre]) => <option key={clave} value={clave}>{nombre}</option>)}
                </select>
              </label>
              <label className={etiqueta}>Destino
                <select disabled={!puedeEditar} value={form.destino} onChange={(e) => setForm({ ...form, destino: e.target.value })} className={input}>
                  {Object.entries(destinosReclamo).map(([clave, nombre]) => <option key={clave} value={clave}>{nombre}</option>)}
                </select>
              </label>
              <label className={etiqueta}>Tomado por
                <span className="flex gap-2">
                  <input disabled={!puedeEditar} value={form.tomadoPor} onChange={(e) => setForm({ ...form, tomadoPor: e.target.value })} className={input} />
                  {puedeEditar && !form.tomadoPor && <Button size="sm" type="button" variant="secondary" onClick={() => setForm({ ...form, tomadoPor: usuario })}>Yo</Button>}
                </span>
              </label>
              <label className={etiqueta}>Rellama
                <input disabled={!puedeEditar} value={form.rellama} onChange={(e) => setForm({ ...form, rellama: e.target.value })} className={input} />
              </label>
            </div>
            <label className={etiqueta}>Respuesta para el socio {pideRespuesta && <span className="text-[#ad3f3b]">(obligatoria)</span>}
              <textarea disabled={!puedeEditar} rows={3} value={form.respuestaParaSocio} onChange={(e) => setForm({ ...form, respuestaParaSocio: e.target.value })} className={area}
                placeholder="Frases simples, sin datos internos: el agente se la lee al socio si vuelve a llamar." />
            </label>
            <label className={etiqueta}>Nota interna
              <textarea disabled={!puedeEditar} rows={2} value={form.notaInterna} onChange={(e) => setForm({ ...form, notaInterna: e.target.value })} className={area}
                placeholder="Solo para Direct Group y el call center. No le llega al agente." />
            </label>
            <MensajeError texto={error} />
            {aviso && <p className="text-xs font-bold text-[#0b5bbb]">{aviso}</p>}
            {puedeEditar && <div><Button size="sm" type="submit" disabled={guardando}>{guardando ? "Guardando…" : "Guardar cambios"}</Button></div>}
          </form>

          <div>
            <h3 className="mb-2 text-xs font-black text-[#062b5b]">Historial</h3>
            <ol className="grid gap-1">
              {reclamo.eventos.map((e) => (
                <li key={e.id} className="text-[11px] text-[#334b6b]">
                  <span className="font-bold">{fecha(e.fecha, true)}</span> · {e.usuario} · {describirEvento(e.accion, e.detalle)}
                </li>
              ))}
            </ol>
          </div>
        </div>
      </div>
    </div>
  );
}

const altaVacia = { idRedencion: "", tipo: "", dni: "", apellidoNombre: "", descripcion: "", telefono: "", mail: "", puntos: "", direccionNueva: "" };

function Alta({ alRegistrar }: { alRegistrar: (resultado: ResultadoRegistro) => void }) {
  const [form, setForm] = useState(altaVacia);
  const [canje, setCanje] = useState<CanjeCredicoop | null>(null);
  const [buscando, setBuscando] = useState(false);
  const [error, setError] = useState("");
  const [enviando, setEnviando] = useState(false);
  const cambiar = (campo: keyof typeof altaVacia) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
    setForm({ ...form, [campo]: e.target.value });

  async function buscarCanje() {
    if (!form.idRedencion.trim()) return;
    setBuscando(true);
    setError("");
    try {
      const { canje: encontrado } = await pedir<{ canje: CanjeCredicoop }>(`/api/reclamos/canje?id=${encodeURIComponent(form.idRedencion.trim())}`);
      setCanje(encontrado);
      setForm((actual) => ({
        ...actual,
        apellidoNombre: actual.apellidoNombre || encontrado.apellidoNombre,
        telefono: actual.telefono || encontrado.telefonos[0] || "",
      }));
    } catch (err) {
      setCanje(null);
      setError(err instanceof Error ? err.message : "No se encontró el canje.");
    } finally {
      setBuscando(false);
    }
  }

  async function registrar(event: React.FormEvent) {
    event.preventDefault();
    setEnviando(true);
    setError("");
    try {
      const { resultado } = await pedir<{ resultado: ResultadoRegistro }>("/api/reclamos", { method: "POST", body: JSON.stringify(form) });
      if (resultado.reiteracion) window.alert(`El socio ya tenía abierto este reclamo (${resultado.numero}): se sumó como una vez más. Reclamó ${resultado.veces} veces.`);
      alRegistrar(resultado);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo registrar el reclamo.");
    } finally {
      setEnviando(false);
    }
  }

  return (
    <form onSubmit={registrar} className="grid gap-4">
      <h2 className="text-lg font-black text-[#062b5b]">Nuevo reclamo</h2>
      <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
        <label className={etiqueta}>Número de canje (IdRedencion)
          <input value={form.idRedencion} onChange={cambiar("idRedencion")} onBlur={() => void buscarCanje()} className={input} />
        </label>
        <Button size="sm" type="button" variant="secondary" disabled={buscando} onClick={() => void buscarCanje()}><Search size={14} /> Buscar canje</Button>
      </div>
      {canje && (
        <p className="rounded-xl bg-[#e9f1fb] px-3 py-2 text-xs text-[#174d8f]">
          <strong>{canje.producto}</strong> · canjeado el {canje.fecha ? fecha(`${canje.fecha}T12:00:00Z`) : "—"} · {canje.domicilio}, {canje.localidad}
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={etiqueta}>Tipo de reclamo
          <select required value={form.tipo} onChange={cambiar("tipo")} className={input}>
            <option value="">Elegí…</option>
            {(Object.keys(tiposReclamo) as TipoReclamo[]).map((clave) => <option key={clave} value={clave}>{tiposReclamo[clave]}</option>)}
          </select>
        </label>
        <label className={etiqueta}>DNI
          <input required inputMode="numeric" value={form.dni} onChange={cambiar("dni")} className={input} />
        </label>
        <label className={etiqueta}>Apellido y nombre
          <input required value={form.apellidoNombre} onChange={cambiar("apellidoNombre")} className={input} />
        </label>
        <label className={etiqueta}>Teléfono de contacto (con código de área)
          <input inputMode="tel" value={form.telefono} onChange={cambiar("telefono")} className={input} />
        </label>
        <label className={etiqueta}>Puntos del socio hoy
          <input inputMode="numeric" value={form.puntos} onChange={cambiar("puntos")} className={input} />
        </label>
        <label className={etiqueta}>Mail (para factura)
          <input type="email" value={form.mail} onChange={cambiar("mail")} className={input} />
        </label>
      </div>
      <label className={etiqueta}>Qué reclama
        <textarea required rows={3} value={form.descripcion} onChange={cambiar("descripcion")} className={area} />
      </label>
      <label className={etiqueta}>Dirección nueva (si cambia)
        <input value={form.direccionNueva} onChange={cambiar("direccionNueva")} className={input} placeholder="Calle, altura, piso, depto, CP, localidad, provincia" />
      </label>
      <MensajeError texto={error} />
      <div><Button type="submit" disabled={enviando}>{enviando ? "Registrando…" : "Registrar reclamo"}</Button></div>
    </form>
  );
}

function HistorialSocio({ abrir }: { abrir: (id: number) => void }) {
  const [dni, setDni] = useState("");
  const [reclamos, setReclamos] = useState<ReclamoDelSocio[] | null>(null);
  const [error, setError] = useState("");

  async function buscar(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    try {
      setReclamos((await pedir<{ reclamos: ReclamoDelSocio[] }>("/api/reclamos/historial", { method: "POST", body: JSON.stringify({ dni }) })).reclamos);
    } catch (err) {
      setReclamos(null);
      setError(err instanceof Error ? err.message : "No se pudo buscar.");
    }
  }

  const veces = reclamos?.reduce((total, r) => total + r.veces, 0) ?? 0;
  return (
    <div className="grid gap-4">
      <h2 className="text-lg font-black text-[#062b5b]">Historial de un socio</h2>
      <form onSubmit={buscar} className="flex gap-2">
        <input aria-label="DNI" placeholder="DNI" inputMode="numeric" value={dni} onChange={(e) => setDni(e.target.value)} className={`${input} max-w-[220px]`} />
        <Button size="sm" type="submit" variant="secondary"><Search size={14} /> Buscar</Button>
      </form>
      <MensajeError texto={error} />
      {reclamos && reclamos.length === 0 && <p className="text-xs font-semibold text-[#5a6a82]">Ese socio no tiene reclamos registrados.</p>}
      {reclamos && reclamos.length > 0 && (
        <>
          <p className="text-xs font-bold text-[#334b6b]">{reclamos.length} reclamos, {veces} contactos en total.</p>
          <div className="overflow-x-auto rounded-xl border border-[#e1e8f1]">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#f6f9fd] text-[11px] text-[#5a6a82]">
                <tr>{["Reclamo", "Tipo", "Producto", "Reclamó", "Pasado a gestión", "Respondido", "Estado"].map((t) => <th key={t} className="p-2">{t}</th>)}</tr>
              </thead>
              <tbody>
                {reclamos.map((r) => (
                  <tr key={r.id} className="border-t border-[#e7edf4] align-top">
                    <td className="p-2"><button type="button" className="font-bold text-[#0b5bbb] underline" onClick={() => abrir(r.id)}>{r.numero}</button></td>
                    <td className="p-2">{tiposReclamo[r.tipo]}</td>
                    <td className="p-2">{r.producto || "—"}</td>
                    <td className="p-2">{[r.fecha, ...r.fechas].map((f) => fecha(f)).join(", ")}</td>
                    <td className="p-2">{fecha(r.pasadoAGestion) || "—"}</td>
                    <td className="p-2">{fecha(r.respondido) || "—"}</td>
                    <td className="p-2"><Badge tone={tonoEstado(r.estado)}>{estadosReclamo[r.estado]}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

function Pedidos({ puedeEditar }: { puedeEditar: boolean }) {
  const [todos, setTodos] = useState(false);
  const [pedidos, setPedidos] = useState<PedidoLlamado[] | null>(null);
  const [error, setError] = useState("");

  const cargar = useCallback(async () => {
    setError("");
    try {
      setPedidos((await pedir<{ pedidos: PedidoLlamado[] }>(`/api/reclamos/pedidos${todos ? "?todos=1" : ""}`)).pedidos);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudieron cargar los pedidos.");
    }
  }, [todos]);

  useEffect(() => {
    // Sincroniza la lista con el filtro elegido.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void cargar();
  }, [cargar]);

  async function cambiar(id: number, estado: EstadoPedido) {
    setError("");
    try {
      await pedir(`/api/reclamos/pedidos/${id}`, { method: "PATCH", body: JSON.stringify({ estado }) });
      await cargar();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo guardar.");
    }
  }

  return (
    <div className="grid gap-4">
      <div className="flex items-center gap-3">
        <h2 className="text-lg font-black text-[#062b5b]">Pedidos de llamado</h2>
        <label className="flex items-center gap-2 text-xs font-semibold text-[#334b6b]">
          <input type="checkbox" checked={todos} onChange={(e) => setTodos(e.target.checked)} /> Ver también los cerrados
        </label>
      </div>
      <p className="text-xs text-[#5a6a82]">Quien llamó al agente y pidió hablar con una persona sin identificarse como socio.</p>
      <MensajeError texto={error} />
      {pedidos && pedidos.length === 0 && <p className="text-xs font-semibold text-[#5a6a82]">No hay pedidos pendientes.</p>}
      {pedidos && pedidos.length > 0 && (
        <div className="overflow-x-auto rounded-xl border border-[#e1e8f1]">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#f6f9fd] text-[11px] text-[#5a6a82]">
              <tr>{["Pedido", "Fecha", "Nombre", "Teléfono", "Motivo", "Estado"].map((t) => <th key={t} className="p-2">{t}</th>)}</tr>
            </thead>
            <tbody>
              {pedidos.map((p) => (
                <tr key={p.id} className="border-t border-[#e7edf4] align-top">
                  <td className="p-2 font-bold">{p.numero}</td>
                  <td className="p-2">{fecha(p.createdAt, true)}</td>
                  <td className="p-2">{p.nombre}</td>
                  <td className="p-2">{p.telefono}</td>
                  <td className="p-2">{p.descripcion}</td>
                  <td className="p-2">
                    <select aria-label={`Estado de ${p.numero}`} disabled={!puedeEditar} value={p.estado}
                      onChange={(e) => void cambiar(p.id, e.target.value as EstadoPedido)} className={`${input} w-auto`}>
                      {Object.entries(estadosPedido).map(([clave, nombre]) => <option key={clave} value={clave}>{nombre}</option>)}
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
