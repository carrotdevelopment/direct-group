"use client";

import { memo, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, ArrowLeftRight, CheckCircle2, Download, FileSpreadsheet, Plus, X, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { BatchDownloads, type PasajeBatch } from "@/components/domain/pasaje-batches";
import { readDraft, saveDraft } from "@/lib/browser-draft";
import { REQUEST_HEADER } from "@/lib/pasaje-export";
import { defaultPasajeDay } from "@/lib/pasaje-request-day";
import {
  autofillGridRow,
  GRID_SIDES,
  gridCodeOptions,
  gridDateProblem,
  gridDestinationShippers,
  gridProductMismatch,
  gridShipperKey,
  parseSolicitudSheet,
  PRODUCT_CHANGE_MIN_REASON,
  resolveGridCode,
  type GridContext,
  type ResolvedRow,
  type ShipperCodeOption,
  type SolicitudRow,
} from "@/lib/pasaje-solicitud";

type CreateResult = {
  batchId: string;
  created: number;
  skipped: { row: number; messages: string[] }[];
};

// Columnas de la grilla, en el orden de la solicitud: FECHA · SH · SKU VIEJO · DESCRIPCION · CANT (origen) y
// SH · SKU NUEVO · DESCRIPCION · CANT (destino).
const COLUMNS = [
  { label: "Fecha", width: "w-[88px]", placeholder: "dd/mm/aaaa" },
  { label: "SH origen", width: "w-[64px]", placeholder: "1258" },
  { label: "SKU viejo", width: "w-[96px]", placeholder: "DG99-3026" },
  { label: "Descripción origen", width: "", placeholder: "" },
  { label: "Cant.", width: "w-[72px]", placeholder: "" },
  { label: "SH destino", width: "w-[64px]", placeholder: "1955" },
  { label: "SKU nuevo", width: "w-[96px]", placeholder: "" },
  { label: "Descripción destino", width: "", placeholder: "" },
  { label: "Cant.", width: "w-[56px]", placeholder: "" },
];

// Fecha propuesta como dd/mm/aaaa: hoy si es martes o jueves, si no el próximo (los pasajes se suben a Urbano
// esos días). Se sugiere en gris en la columna Fecha, que vacía toma esta.
function proposedDate() {
  return defaultPasajeDay().split("-").reverse().join("/");
}

type GridRow = string[];
type Mapping = { client: string; clientCode: string; uniqueCode: string; active: boolean };
type Shipper = { code: string; name: string; clients: string[] };
type CodeStock = { real: number; reserved: number; available: number; urbano?: { quantity: number; reportDate: string } | null };

const SIDES = GRID_SIDES;
const shipperKey = gridShipperKey;
const stockKey = (client: string, code: string) => `${client}|${code}`;
const emptyRow = (): GridRow => COLUMNS.map(() => "");
const blankGrid = (n = 8) => Array.from({ length: n }, emptyRow);
const filled = (row: GridRow) => row.some((cell, index) => index > 0 && cell.trim());

function formatDate(iso: string | null) {
  if (!iso) return "—";
  const [year, month, day] = iso.split("-");
  return `${day}/${month}/${year}`;
}

// Pega un bloque copiado de Excel desde la celda elegida. Cada celda pegada completa lo mismo que si se
// escribiera (descripción, SKU nuevo, cantidad destino): copiar una sola celda de Excel trae un salto de línea
// al final y entraba por acá, así que la descripción del origen quedaba vacía.
function pasteInto(grid: GridRow[], text: string, startRow: number, startCol: number, ctx: GridContext) {
  const next = grid.map((row) => [...row]);
  text.split(/\r?\n/).filter((line) => line.trim()).forEach((line, rowOffset) => {
    const rowIndex = startRow + rowOffset;
    while (next.length <= rowIndex) next.push(emptyRow());
    line.split("\t").forEach((value, colOffset) => {
      const col = startCol + colOffset;
      if (col >= COLUMNS.length) return;
      // Una descripción vacía en lo pegado no borra la que se completó con el código.
      if (!value.trim() && COLUMNS[col].label.startsWith("Descripción")) return;
      const before = next[rowIndex];
      next[rowIndex] = autofillGridRow(ctx, before, before.map((cell, c) => (c === col ? value.trim() : cell)), col);
    });
  });
  return next;
}

// Carga de pasajes: se completa la grilla (o se sube el Excel de la solicitud), el servidor resuelve cada fila
// (shipper + código → cliente) y, al confirmar, crea el lote: cada pasaje espera la aprobación de la encargada
// del origen, que es cuando egresa y queda el ingreso pendiente en el destino.
export function PasajeSolicitudModal({
  mappings,
  products,
  draftKey,
  onClose,
  onCreated,
}: {
  mappings: Mapping[];
  products: { code: string; name: string }[];
  // Dónde se guarda lo escrito, para seguir después si salen de la pantalla.
  draftKey: string;
  onClose: () => void;
  onCreated: () => void;
}) {
  const [saved] = useState(() => readDraft<{ grid: GridRow[]; fileName: string; fileHash: string }>(draftKey));
  const [grid, setGrid] = useState<GridRow[]>(() =>
    Array.isArray(saved?.grid) && saved.grid.every((row) => Array.isArray(row) && row.length === COLUMNS.length) ? saved.grid : blankGrid());
  const [shippers, setShippers] = useState<Shipper[]>([]);

  useEffect(() => {
    let alive = true;
    fetch("/api/pasajes/solicitud", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : { shippers: [] }))
      .then((data: { shippers?: Shipper[] }) => { if (alive) setShippers(data.shippers ?? []); })
      .catch(() => undefined);
    return () => { alive = false; };
  }, []);

  const shipperByCode = useMemo(() => new Map(shippers.map((shipper) => [shipperKey(shipper.code), shipper])), [shippers]);
  const productName = useMemo(() => {
    const names = new Map(products.map((product) => [product.code.toLowerCase(), product.name]));
    return (uniqueCode: string) => names.get(uniqueCode.toLowerCase()) ?? "";
  }, [products]);

  const ctx: GridContext = useMemo(() => ({ shippers: shipperByCode, mappings, productName }), [shipperByCode, mappings, productName]);

  // Lista de códigos que ofrece cada celda de SKU: los del shipper de esa fila; en el destino, solo los del
  // mismo producto que el SKU viejo.
  function listIdFor(row: GridRow, side: (typeof SIDES)[number]) {
    const key = shipperKey(row[side.shipper]);
    if (!key || !shipperByCode.has(key)) return null;
    const origin = side.side === "destino" ? resolveGridCode(ctx, "origen", row[SIDES[0].shipper], row[SIDES[0].code]) : null;
    return { id: `pasaje-codes-${side.side}-${key}-${origin?.uniqueCode.toLowerCase() ?? ""}`, uniqueCode: origin?.uniqueCode };
  }

  const optionsByList = useMemo(() => {
    const lists = new Map<string, ShipperCodeOption[]>();
    for (const row of grid) {
      for (const side of SIDES) {
        const list = listIdFor(row, side);
        if (!list || lists.has(list.id)) continue;
        lists.set(list.id, gridCodeOptions(ctx, side.side, row[side.shipper], list.uniqueCode));
      }
    }
    return lists;
    // listIdFor solo depende de ctx y shipperByCode.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [grid, ctx, shipperByCode]);

  // Shipper destino: solo los que tienen algún código del mismo producto que el SKU viejo de la fila.
  function destinationProduct(row: GridRow) {
    return resolveGridCode(ctx, "origen", row[SIDES[0].shipper], row[SIDES[0].code])?.uniqueCode ?? "";
  }
  const destinationShipperLists = useMemo(() => {
    const lists = new Map<string, Shipper[]>();
    for (const row of grid) {
      const uniqueCode = destinationProduct(row);
      const id = `pasaje-shippers-${uniqueCode.toLowerCase()}`;
      if (!uniqueCode || lists.has(id)) continue;
      const keys = new Set(gridDestinationShippers(ctx, uniqueCode).map((shipper) => shipperKey(shipper.code)));
      lists.set(id, shippers.filter((shipper) => keys.has(shipperKey(shipper.code))));
    }
    return lists;
    // destinationProduct solo depende de ctx.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [grid, ctx, shippers]);
  function shipperListId(row: GridRow, col: number) {
    if (col === SIDES[0].shipper) return "pasaje-shippers";
    const uniqueCode = destinationProduct(row);
    return uniqueCode ? `pasaje-shippers-${uniqueCode.toLowerCase()}` : "pasaje-shippers";
  }

  function codeListId(row: GridRow, col: number) {
    const side = SIDES.find((item) => item.code === col);
    return side ? listIdFor(row, side)?.id : undefined;
  }

  // Stock disponible de cada código origen de la grilla (stock real menos pasajes abiertos que no egresaron).
  const [stockByCode, setStockByCode] = useState<Record<string, CodeStock>>({});
  const requestedStock = useRef(new Set<string>());
  const originKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const row of grid) {
      const from = resolveGridCode(ctx, "origen", row[SIDES[0].shipper], row[SIDES[0].code]);
      if (from) keys.add(stockKey(from.client, from.clientCode));
    }
    return [...keys];
  }, [grid, ctx]);
  useEffect(() => {
    const missing = originKeys.filter((key) => !requestedStock.current.has(key));
    for (const key of missing) {
      requestedStock.current.add(key);
      const [client, code] = key.split("|");
      fetch(`/api/pasajes/stock?client=${encodeURIComponent(client)}&code=${encodeURIComponent(code)}`, { cache: "no-store" })
        .then((response) => (response.ok ? response.json() : null))
        .then((data: CodeStock | null) => { if (data) setStockByCode((current) => ({ ...current, [key]: data })); })
        .catch(() => undefined);
    }
  }, [originKeys]);

  // Cantidad pedida de cada código origen sumando todas las filas de la grilla.
  const requestedByCode = useMemo(() => {
    const totals = new Map<string, number>();
    for (const row of grid) {
      const from = resolveGridCode(ctx, "origen", row[SIDES[0].shipper], row[SIDES[0].code]);
      const quantity = Number(row[SIDES[0].quantity].replace(",", "."));
      if (!from || !Number.isFinite(quantity) || quantity <= 0) continue;
      const key = stockKey(from.client, from.clientCode);
      totals.set(key, (totals.get(key) ?? 0) + quantity);
    }
    return totals;
  }, [grid, ctx]);

  function originStock(row: GridRow) {
    const from = resolveGridCode(ctx, "origen", row[SIDES[0].shipper], row[SIDES[0].code]);
    if (!from) return null;
    const key = stockKey(from.client, from.clientCode);
    const stock = stockByCode[key];
    if (!stock) return null;
    return { stock, requested: requestedByCode.get(key) ?? 0, client: from.client, code: from.clientCode };
  }

  // Aviso en la celda: shipper que no está en la tabla, código que no es de los clientes del shipper, SKU nuevo
  // que no es el mismo producto o cantidad mayor al stock disponible del origen.
  function cellWarning(row: GridRow, col: number) {
    if (col === 0) return gridDateProblem(row[0]);
    if (col === SIDES[0].quantity) {
      const info = originStock(row);
      if (!info || info.requested <= info.stock.available) return "";
      return `Stock insuficiente: ${info.code} de ${info.client} tiene ${info.stock.available} disponibles y la grilla pide ${info.requested}.`;
    }
    const side = SIDES.find((item) => item.shipper === col || item.code === col);
    if (!side || !shippers.length) return "";
    const key = shipperKey(row[side.shipper]);
    if (col === side.shipper) {
      if (key && !shipperByCode.has(key)) return `El shipper ${row[col]} no está en la tabla de shippers.`;
      const uniqueCode = side.side === "destino" && key ? destinationProduct(row) : "";
      if (uniqueCode && gridCodeOptions(ctx, "destino", row[col], uniqueCode).length === 0) {
        return `El shipper ${row[col]} no tiene ningún código del producto del SKU viejo.`;
      }
      return "";
    }
    if (side.side === "destino") {
      const mismatch = gridProductMismatch(ctx, row);
      if (mismatch) return mismatch;
    }
    const code = row[col].trim().toLowerCase();
    if (!code || !key || !shipperByCode.has(key)) return "";
    const shipper = shipperByCode.get(key);
    return gridCodeOptions(ctx, side.side, row[side.shipper]).some((option) => option.clientCode.toLowerCase() === code)
      ? ""
      : `El código ${row[col]} no es de ${shipper?.clients.join(" / ") || "los clientes"} del shipper ${shipper?.code}.`;
  }
  const [fileName, setFileName] = useState(saved?.fileName ?? "");
  const [fileHash, setFileHash] = useState(saved?.fileHash ?? "");
  const [rows, setRows] = useState<SolicitudRow[]>([]);
  const [duplicateFile, setDuplicateFile] = useState<{ fileName: string | null; createdBy: string; createdAt: string } | null>(null);
  const [preview, setPreview] = useState<ResolvedRow[]>([]);
  // Cambios de producto confirmados en la revisión: fila → motivo (vacío = tildado pero sin motivo todavía).
  const [productChanges, setProductChanges] = useState<Record<number, string>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<CreateResult | null>(null);
  const [batch, setBatch] = useState<PasajeBatch | null>(null);
  // Ya cargado, el borrador se borra; si no, se guarda a medida que escriben.
  useEffect(() => {
    saveDraft(draftKey, !result && grid.some(filled) ? { grid, fileName, fileHash } : null);
  }, [draftKey, grid, fileName, fileHash, result]);

  function editCell(rowIndex: number, col: number, value: string) {
    setGrid((current) => current.map((row, index) => {
      if (index !== rowIndex) return row;
      // Completa descripción, SKU nuevo del mismo producto y cantidad destino.
      return autofillGridRow(ctx, row, row.map((cell, c) => (c === col ? value : cell)), col);
    }));
    // Un cambio en la grilla deja de ser el archivo subido tal cual.
    setFileHash("");
    // Las confirmaciones de cambio de producto son por fila: si se edita la grilla, se vuelven a confirmar.
    setProductChanges({});
  }

  async function onFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setError("");
    setPreview([]);
    setProductChanges({});
    try {
      const XLSX = await import("xlsx");
      const buffer = await file.arrayBuffer();
      // Huella del archivo: el mismo Excel no se puede cargar dos veces.
      const digest = await crypto.subtle.digest("SHA-256", buffer);
      const hash = Array.from(new Uint8Array(digest)).map((byte) => byte.toString(16).padStart(2, "0")).join("");
      const workbook = XLSX.read(buffer, { type: "array" });
      const sheet = workbook.Sheets[workbook.SheetNames[0]];
      const parsed = parseSolicitudSheet(XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: "", raw: true }));
      if (parsed.length === 0) throw new Error("La solicitud no tiene filas con códigos.");
      setGrid(parsed.map((row) => [
        formatDate(row.requestDate).replace("—", ""), row.fromShipper, row.fromClientCode, row.fromDescription, row.fromQuantity === null ? "" : String(row.fromQuantity),
        row.toShipper, row.toClientCode, row.toDescription, row.toQuantity === null ? "" : String(row.toQuantity),
      ]));
      setFileName(file.name);
      setFileHash(hash);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo leer el archivo.");
    }
  }

  // Filas completas de la grilla leídas igual que el Excel de la solicitud, con su fila de títulos. Sin fecha
  // se toma la de hoy.
  function gridRows() {
    const used = grid.filter(filled).map((row) => (row[0].trim() ? row : [proposedDate(), ...row.slice(1)]));
    return used.length ? parseSolicitudSheet([REQUEST_HEADER, ...used], 0) : [];
  }

  async function validate(changes = productChanges) {
    setError("");
    const parsed = gridRows().map((row) => (changes[row.row]?.trim() ? { ...row, productChangeReason: changes[row.row].trim() } : row));
    if (parsed.length === 0) return setError("Completá al menos una fila: shipper, SKU y cantidad del origen y del destino.");
    setLoading(true);
    try {
      const response = await fetch("/api/pasajes/solicitud", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rows: parsed, fileHash: fileHash || undefined, preview: true }),
      });
      const data = (await response.json()) as { rows?: ResolvedRow[]; duplicateFile?: typeof duplicateFile; message?: string };
      if (!response.ok) throw new Error(data.message || "No se pudo validar la carga.");
      setRows(parsed);
      setPreview(data.rows ?? []);
      setDuplicateFile(data.duplicateFile ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo validar la carga.");
    } finally {
      setLoading(false);
    }
  }

  async function submit() {
    setError("");
    setLoading(true);
    try {
      const response = await fetch("/api/pasajes/solicitud", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rows, fileName: fileHash ? fileName : "", fileHash: fileHash || undefined }),
      });
      const data = (await response.json()) as CreateResult & { message?: string };
      if (!response.ok) throw new Error(data.message || "No se pudieron cargar los pasajes.");
      setResult(data);
      onCreated();
      const batches = await fetch("/api/pasajes/lotes", { cache: "no-store" }).then((res) => (res.ok ? res.json() : { batches: [] }));
      setBatch((batches.batches as PasajeBatch[]).find((item) => item.id === data.batchId) ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudieron cargar los pasajes.");
    } finally {
      setLoading(false);
    }
  }

  const valid = preview.filter((row) => row.status === "ok" || row.status === "warning");
  const withErrors = preview.filter((row) => row.status === "error").length;
  const withWarnings = preview.filter((row) => row.status === "warning").length;
  const codeChanges = preview.filter((row) => row.status === "excluded").length;
  const editing = !result && preview.length === 0;

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/45 p-4">
      <button aria-label="Cerrar" className="absolute inset-0" onClick={onClose} />
      <div className="relative flex max-h-[92vh] w-full max-w-7xl flex-col rounded-3xl bg-white p-6 shadow-2xl">
        <button type="button" onClick={onClose} className="absolute right-5 top-5 rounded-lg p-2 text-[#5a6a82] hover:bg-[#f0f2f0]">
          <X size={18} />
        </button>
        <div className="eyebrow">Pasajes</div>
        <h2 className="mt-2 text-xl font-black">Cargar pasajes</h2>
        <p className="mt-2 max-w-4xl text-xs text-[#5a6a82]">
          Completá la grilla, pegá desde Excel o subí la solicitud. El cliente sale del shipper (SH) y del código. Al cargarlos,
          cada pasaje espera que lo apruebe la encargada del cliente origen: ahí egresa del origen y queda el ingreso pendiente en
          el destino. Una vez cargados vas a poder exportar la solicitud para mandarle a Urbano y la planilla para subir en Urbano.
        </p>

        {editing && (
          <>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-dashed border-[#9fb9da] bg-[#f6f9fd] px-3 py-2 text-xs font-bold text-[#16365f] hover:bg-[#edf4fc]">
                <FileSpreadsheet size={15} />
                {fileName ? `Cambiar archivo (${fileName})` : "Subir el Excel de la solicitud"}
                <input type="file" accept=".xls,.xlsx,.xlsm" className="sr-only" onChange={onFile} />
              </label>
              <span className="text-[11px] font-semibold text-[#5a6a82]">Lo que escribís queda guardado aunque cierres. Los pasajes salen martes o jueves: sin fecha se toma el próximo (hoy, si es uno de esos días). Si una cantidad queda vacía se usa la otra. Con el SH cargado, el SKU ofrece los códigos de ese shipper; el SKU nuevo, solo los del mismo producto. Se completan descripción y cantidad destino, y abajo de la cantidad se ve el stock disponible.</span>
            </div>
            <div className="mt-3 min-h-0 flex-1 overflow-auto rounded-xl border border-[#e1e8f1]">
              <table className="w-full min-w-[1080px] table-fixed text-left text-[11px]">
                <thead className="sticky top-0 z-[1]">
                  <tr className="bg-[#edf4fc] text-[11px] font-bold uppercase tracking-wide text-[#334b6b]">
                    <th colSpan={5} className="border-b border-r border-[#dbe4ef] px-2 py-1">Origen</th>
                    <th colSpan={4} className="border-b border-[#dbe4ef] px-2 py-1">Destino</th>
                  </tr>
                  <tr className="bg-[#f4f7fb] text-[11px] font-bold text-[#5a6a82]">
                    {COLUMNS.map((column, index) => (
                      <th key={index} className={`${column.width} px-2 py-1.5 ${index === 4 ? "border-r border-[#dbe4ef]" : ""}`}>{column.label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#eef2f7]">
                  {grid.map((row, rowIndex) => (
                    <tr key={rowIndex}>
                      {row.map((cell, col) => {
                        const warning = cellWarning(row, col);
                        return (
                        <td key={col} className={`p-0.5 ${col === 4 ? "border-r border-[#dbe4ef]" : ""}`}>
                          <input
                            value={cell}
                            list={col === 1 || col === 5 ? shipperListId(row, col) : codeListId(row, col)}
                            title={warning || undefined}
                            aria-invalid={warning ? true : undefined}
                            inputMode={col === 4 || col === 8 ? "numeric" : undefined}
                            placeholder={col === 0 ? proposedDate() : rowIndex === 0 ? COLUMNS[col].placeholder : ""}
                            onChange={(event) => editCell(rowIndex, col, event.target.value)}
                            onPaste={(event) => {
                              const text = event.clipboardData.getData("text");
                              if (!text.includes("\t") && !text.includes("\n")) return;
                              event.preventDefault();
                              setGrid((current) => pasteInto(current, text, rowIndex, col, ctx));
                              setFileHash("");
                            }}
                            className={`h-8 w-full rounded-md border px-1.5 text-[11px] outline-none focus:bg-white ${warning ? "border-[#e0a23a] bg-[#fff7e6] focus:border-[#c98a1e]" : "border-transparent hover:border-[#dbe4ef] focus:border-[#7da4d3]"} ${col === 4 || col === 8 ? "text-right" : ""}`}
                          />
                          {col === SIDES[0].quantity && (() => {
                            const info = originStock(row);
                            if (!info) return null;
                            return (
                              <div
                                className={`px-1.5 text-right text-[11px] font-bold ${info.requested > info.stock.available ? "text-[#b7433f]" : "text-[#5a6a82]"}`}
                                title={`Stock real ${info.stock.real} − pasajes abiertos ${info.stock.reserved}`}
                              >
                                Disp. {info.stock.available}
                                {info.stock.urbano && (
                                  <div
                                    className={info.requested > info.stock.urbano.quantity ? "text-[#b7433f]" : "text-[#5a6a82]"}
                                    title={`Stock de Urbano al ${info.stock.urbano.reportDate.split("-").reverse().join("/")}`}
                                  >
                                    Urb. {info.stock.urbano.quantity}
                                  </div>
                                )}
                              </div>
                            );
                          })()}
                        </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
              <datalist id="pasaje-shippers">
                {shippers.map((shipper) => (
                  <option key={shipper.code} value={shipper.code}>{shipper.name}</option>
                ))}
              </datalist>
              {[...destinationShipperLists].map(([id, list]) => (
                <datalist key={id} id={id}>
                  {list.map((shipper) => (
                    <option key={shipper.code} value={shipper.code}>{shipper.name}</option>
                  ))}
                </datalist>
              ))}
              {[...optionsByList].map(([id, options]) => <CodeDatalist key={id} id={id} options={options} />)}
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex gap-2">
                <Button type="button" size="sm" variant="secondary" onClick={() => setGrid((current) => [...current, ...blankGrid(5)])}>
                  <Plus size={13} /> 5 filas más
                </Button>
                <Button type="button" size="sm" variant="secondary" onClick={() => { setGrid(blankGrid()); setFileName(""); setFileHash(""); }}>
                  Limpiar
                </Button>
              </div>
              <div className="flex gap-2">
                <Button type="button" variant="secondary" onClick={onClose}>Cancelar</Button>
                <Button type="button" disabled={loading} onClick={() => void validate()}>
                  {loading ? "Revisando…" : "Revisar"}
                </Button>
              </div>
            </div>
          </>
        )}

        {error && <div className="mt-4 rounded-xl bg-[#fce9e8] px-4 py-3 text-xs font-bold text-[#a43d39]">{error}</div>}

        {result ? (
          <div className="mt-4 space-y-3 overflow-y-auto text-xs">
            <p className="rounded-xl bg-[#e7f7eb] px-4 py-3 font-bold text-[#23783a]">
              Se cargaron {result.created} pasajes. Esperan la aprobación de la encargada del cliente origen: al aprobarlos
              egresan del origen y queda el ingreso pendiente en el destino.
            </p>
            {result.created > 0 && (
              <div className="flex flex-wrap items-center gap-3 rounded-xl border border-[#cfdcec] bg-[#f6f9fd] px-4 py-3">
                <a
                  href={`/api/pasajes/lotes/${result.batchId}/excel?formato=correo`}
                  className="inline-flex h-10 items-center gap-2 rounded-xl bg-[#0b5bbb] px-4 text-xs font-black text-white hover:bg-[#094f9f]"
                >
                  <Download size={15} /> Exportar solicitud
                </a>
                <span className="text-[11px] font-semibold text-[#5a6a82]">El Excel con el formato de Urbano (logo, origen y destino) para mandar por correo.</span>
              </div>
            )}
            {batch && (
              <div className="rounded-xl border border-[#e1e8f1] px-4 py-3">
                <div className="mb-2 font-bold text-[#10233f]">Planillas para subir en Urbano</div>
                <BatchDownloads batch={batch} withRequest={false} />
              </div>
            )}
            {result.skipped.length > 0 && (
              <div className="rounded-xl bg-[#fce9e8] px-4 py-3 text-[#a43d39]">
                <div className="font-bold">No se cargaron {result.skipped.length} filas (con error o cambios de código del mismo cliente):</div>
                {result.skipped.map((item) => <div key={item.row}>Fila {item.row}: {item.messages.join(" ")}</div>)}
              </div>
            )}
            <div className="flex justify-end">
              <Button onClick={onClose}>Cerrar</Button>
            </div>
          </div>
        ) : preview.length > 0 && (
          <>
            <div className="mt-4 flex flex-wrap gap-3 text-[11px] font-bold">
              <span className="rounded-full bg-[#e7f7eb] px-3 py-1 text-[#23783a]">{valid.length - withWarnings} correctas</span>
              {withWarnings > 0 && <span className="rounded-full bg-[#fff0d9] px-3 py-1 text-[#985b00]">{withWarnings} con aviso</span>}
              {withErrors > 0 && <span className="rounded-full bg-[#fce9e8] px-3 py-1 text-[#a43d39]">{withErrors} con error (no se cargan)</span>}
              {codeChanges > 0 && <span className="rounded-full bg-[#eef1f5] px-3 py-1 text-[#52647d]">{codeChanges} cambios de código del mismo cliente (no se cargan acá)</span>}
              <span className="text-[#5a6a82]">Fecha de la solicitud: {formatDate(preview.find((row) => row.requestDate)?.requestDate ?? null)}</span>
            </div>
            {duplicateFile && (
              <div className="mt-3 rounded-xl bg-[#fce9e8] px-4 py-3 text-xs font-bold text-[#a43d39]">
                Este archivo ya se cargó{duplicateFile.fileName ? ` (${duplicateFile.fileName})` : ""}: lo cargó {duplicateFile.createdBy} el{" "}
                {new Date(duplicateFile.createdAt).toLocaleDateString("es-AR")}. Para cargar filas corregidas, subí un Excel solo con esas filas.
              </div>
            )}
            <div className="mt-3 min-h-0 flex-1 overflow-auto rounded-xl border border-[#e1e8f1]">
              <table className="w-full text-left text-[11px]">
                <thead className="sticky top-0 bg-[#edf4fc] text-[11px] font-bold uppercase tracking-wide text-[#334b6b]">
                  <tr>
                    <th className="px-3 py-2">Fila</th>
                    <th className="px-3 py-2">Origen</th>
                    <th className="px-3 py-2">Destino</th>
                    <th className="px-3 py-2">Producto</th>
                    <th className="px-3 py-2 text-right">Cant.</th>
                    <th className="px-3 py-2">Estado</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#eef2f7]">
                  {preview.map((row) => (
                    <tr key={row.row} className={row.status === "error" ? "bg-[#fff8f8]" : row.status === "warning" ? "bg-[#fffaf1]" : row.status === "excluded" ? "bg-[#f6f7f9] text-[#5a6a82]" : "bg-white"}>
                      <td className="px-3 py-2 text-[#5a6a82]">{row.row}</td>
                      <td className="px-3 py-2">
                        <div className="font-bold text-[#10233f]">{row.fromClient ?? "—"}</div>
                        <div className="text-[#5a6a82]">{row.fromClientCode} · SH {row.fromShipper || "—"}</div>
                      </td>
                      <td className="px-3 py-2">
                        <div className="font-bold text-[#10233f]">{row.toClient ?? "—"}</div>
                        <div className="text-[#5a6a82]">{row.toClientCode} · SH {row.toShipper || "—"}</div>
                      </td>
                      <td className="max-w-[260px] px-3 py-2 text-[#334b6b]">
                        <div className="truncate" title={row.fromDescription || row.toDescription}>{row.fromDescription || row.toDescription}</div>
                        <div className="text-[#5a6a82]">{row.uniqueCode ?? ""}</div>
                      </td>
                      <td className="px-3 py-2 text-right font-bold tabular-nums">{row.quantity ?? "—"}</td>
                      <td className="max-w-[340px] px-3 py-2">
                        {row.productChange && (
                          <ProductChangeConfirm row={row} reason={productChanges[row.row]} disabled={loading}
                            onChange={(reason) => setProductChanges((current) => {
                              const next = { ...current };
                              if (reason === undefined) delete next[row.row]; else next[row.row] = reason;
                              return next;
                            })}
                            onConfirm={() => void validate()}
                            onCancel={() => {
                              const next = { ...productChanges };
                              delete next[row.row];
                              setProductChanges(next);
                              void validate(next);
                            }} />
                        )}
                        <div className="flex items-start gap-1.5">
                          {row.status === "ok" && <CheckCircle2 size={14} className="mt-0.5 shrink-0 text-[#23783a]" />}
                          {row.status === "warning" && <AlertTriangle size={14} className="mt-0.5 shrink-0 text-[#985b00]" />}
                          {row.status === "error" && <XCircle size={14} className="mt-0.5 shrink-0 text-[#a43d39]" />}
                          {row.status === "excluded" && <ArrowLeftRight size={14} className="mt-0.5 shrink-0 text-[#5a6a82]" />}
                          <span className={row.status === "error" ? "text-[#a43d39]" : row.status === "warning" ? "text-[#985b00]" : row.status === "excluded" ? "text-[#52647d]" : "text-[#23783a]"}>
                            {row.messages.length ? row.messages.join(" ") : "Correcta"}
                          </span>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setPreview([])}>Volver a editar</Button>
              <Button type="button" disabled={loading || valid.length === 0 || !!duplicateFile} onClick={() => void submit()}>
                Cargar {valid.length} {valid.length === 1 ? "pasaje" : "pasajes"}
              </Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// Las listas de códigos pueden tener miles de opciones; vienen del caché de la grilla con la misma referencia
// mientras no cambien, así que no se vuelven a dibujar en cada tecla.
const CodeDatalist = memo(function CodeDatalist({ id, options }: { id: string; options: ShipperCodeOption[] }) {
  return (
    <datalist id={id}>
      {options.map((option) => (
        <option key={`${option.client}|${option.clientCode}`} value={option.clientCode}>
          {[option.product || option.uniqueCode, option.client].join(" · ")}
        </option>
      ))}
    </datalist>
  );
});

// Origen y destino con distinto código único: para cargarlo hay que tildar que es un cambio de producto
// aprobado y escribir el motivo. Queda en el aviso del pasaje, que ve quien lo aprueba.
function ProductChangeConfirm({ row, reason, disabled, onChange, onConfirm, onCancel }: {
  row: ResolvedRow; reason: string | undefined; disabled: boolean;
  onChange: (reason: string | undefined) => void; onConfirm: () => void; onCancel: () => void;
}) {
  const change = row.productChange;
  if (!change) return null;
  if (change.confirmed) {
    return (
      <div className="mb-1.5 flex items-center gap-2 text-[11px] font-bold text-[#985b00]">
        Cambio de producto confirmado
        <button type="button" disabled={disabled} onClick={onCancel} className="underline">Deshacer</button>
      </div>
    );
  }
  const checked = reason !== undefined;
  const ready = (reason ?? "").trim().length >= PRODUCT_CHANGE_MIN_REASON;
  return (
    <div className="mb-1.5 rounded-lg border border-[#f0c8c5] bg-white p-2 text-[11px]">
      <label className="flex items-center gap-1.5 font-bold text-[#10233f]">
        <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked ? "" : undefined)} />
        Es un cambio de producto aprobado ({change.from} → {change.to})
      </label>
      {checked && (
        <div className="mt-1.5 flex gap-1.5">
          <input autoFocus value={reason} onChange={(event) => onChange(event.target.value)} maxLength={300}
            placeholder="Motivo (ej.: el banco aprobó el producto como LUNA039X)"
            className="h-7 min-w-0 flex-1 rounded border border-[#cfd9e6] px-2" />
          <button type="button" disabled={disabled || !ready} onClick={onConfirm}
            className="h-7 rounded bg-[#0b5bbb] px-2 font-bold text-white disabled:opacity-40">Confirmar</button>
        </div>
      )}
    </div>
  );
}
