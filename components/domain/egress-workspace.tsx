"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowRightLeft, Check, ChevronDown, ChevronLeft, ChevronRight, Columns3, Download, Layers, Pencil, Plus, Search, Settings, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/domain/page-header";
import { EgressBulkDeactivate, batchOptionLabel, type EgressBatchOption } from "@/components/domain/egress-bulk-deactivate";
import { EGRESS_EXPORT_MAX_ROWS, displayDecimal, egressExportFileName, egressExportSheet } from "@/lib/egress-history-export";
import { billingExportFileName, billingExportSheet, hasBillingExport } from "@/lib/egress-billing-export";
import { excelSerialIsoSwapped, isPampaClient, locateEgressData, repairMojibake, slashDate } from "@/lib/egress-file-layout";
import { CredicoopTxtError, credicoopTxtRows, decodeTxt, isTxtFile } from "@/lib/credicoop-txt";
import { egressSheetIndex, readEgressWorkbook } from "@/lib/egress-workbook";
import { relativeDates, type RelativeDateRange } from "@/lib/relative-dates";
import { useOutsideClick } from "@/lib/use-outside-click";
import { ColPicker } from "@/components/domain/column-picker";
import { inClientScope, useClientScope } from "@/lib/use-client-scope";
import { AjusteMasivoButton } from "@/components/domain/ajuste-masivo-modal";
import { EgressProductChangeModal } from "@/components/domain/egress-product-change-modal";

// ── Types ────────────────────────────────────────────────────────────────────

type TipoEgreso = "PASAJE" | "ROBO_AJUSTE" | "CAMBIO" | "REENVIO" | "CANJE";
type Fila = Record<string, string>;
type Lote = {
  id: string;
  tipo: TipoEgreso;
  cliente: string;
  fecha: string;
  filas: Fila[];
  excelRowIndex?: number;
  source?: {
    type: "FILE" | "PASTE" | "MANUAL";
    fileName?: string;
    fileHash?: string;
    sheetName?: string;
    headers?: string[];
    values?: unknown[][];
  };
};
type SortDir = "asc" | "desc";
type ColDef = { key: string; label: string; required?: boolean; type?: "date" | "number" };
// fecha: columna única con la fecha completa; si está vacía se usan día, mes y año por separado.
// cant vacía: cada fila cuenta como una unidad.
type FieldMapping = { fecha: string; fechaDia: string; fechaMes: string; fechaAno: string; codigo: string; desc: string; cant: string };
type ColConfig = { columnas: string[]; filaInicio: number; mapping: FieldMapping };
type ClienteConfig = { nombre: string; configurado: boolean; canje: ColConfig };
type GridRow = { _id: string } & Record<string, string>;

// ── Standard op columns ───────────────────────────────────────────────────────

const BASE_COLS: ColDef[] = [
  { key: "fecha",          label: "Fecha",          required: true, type: "date"   },
  { key: "codigo_cliente", label: "Código Cliente",  required: true                },
  { key: "producto",       label: "Producto",        required: true                },
  { key: "cantidad",       label: "Cantidad",        required: true, type: "number" },
  { key: "comentarios",    label: "Comentarios",     required: true                },
];
const PASAJE_COLS: ColDef[] = [
  { key: "fecha",          label: "Fecha",          required: true, type: "date"   },
  { key: "codigo_cliente", label: "Código Cliente",  required: true                },
  { key: "producto",       label: "Producto",        required: true                },
  { key: "cantidad",       label: "Cantidad",        required: true, type: "number" },
  { key: "destino",        label: "Destino",         required: true                },
  { key: "comentarios",    label: "Comentarios",     required: true                },
];
const STD_COLS: Record<Exclude<TipoEgreso, "CANJE">, ColDef[]> = {
  PASAJE: PASAJE_COLS, ROBO_AJUSTE: BASE_COLS, CAMBIO: BASE_COLS, REENVIO: BASE_COLS,
};

// ── Configs ───────────────────────────────────────────────────────────────────

const DEFAULT_MAPPING: FieldMapping = { fecha: "", fechaDia: "", fechaMes: "", fechaAno: "", codigo: "", desc: "", cant: "" };

const INITIAL_CONFIGS: ClienteConfig[] = [
  { nombre: "Santander", configurado: true, canje: {
      filaInicio: 2,
      columnas: ["Dia","Mes","Año","Nro guia","Fecha","ID","SKU","Localidad","Provincia","CP","Cantidad","Destino","Comentario"],
      mapping: { fecha: "", fechaDia: "Dia", fechaMes: "Mes", fechaAno: "Año", codigo: "SKU", desc: "ID", cant: "Cantidad" },
  }},
  { nombre: "Credicoop", configurado: true, canje: {
      filaInicio: 2,
      columnas: ["Día","Mes","Año","IdRedencion","Apellido_nombre","Domicilio","Codigo_postal","Localidad","Provincia","IdRecompensa","Estado","Puntos","Fecha","Descripcion","Telefono1","Telefono2","Cantidad"],
      mapping: { fecha: "", fechaDia: "Día", fechaMes: "Mes", fechaAno: "Año", codigo: "IdRecompensa", desc: "Descripcion", cant: "Cantidad" },
  }},
  { nombre: "Producteca", configurado: true, canje: {
      filaInicio: 2,
      columnas: ["Dia","Mes","Año","Nro Pedido","Id Venta del Canal","Cliente","Estado del Pedido","Estado de Pago","Estado de Entrega","Nro de Guía","Notas Pedido","Artículo","Código","SKU","Marca","Color","Talle","Cantidad","Moneda","Precio","Monto","Costo de Envío Discriminado","Canal","Depósito","Medio de Pago","Metodo de Pago","Id Pago MercadoPago","Persona de Contacto","Email","Teléfono","CUIT/DNI","Lista de Precios","Dirección","Provincia","Localidad","Código Postal","Barrio","Notas Contacto","Tipo de documento","Nº de documento","Dirección de facturación","Comentarios","Código Postal","Localidad","Provincia","Razón social","Registro estatal","Condición ante el IVA","Nombre del comprador","Apellido del comprador","Tags","Id factura","Recibe","Medio de envío","Nro de Envío","Id alternativo","Nº de carrito","Notas de envío","Modalidad de envío"],
      mapping: { fecha: "", fechaDia: "Dia", fechaMes: "Mes", fechaAno: "Año", codigo: "SKU", desc: "Artículo", cant: "Cantidad" },
  }},
  ...["Umiles","Syngenta","Pampa","Massalin","HSBC","Amex","Importados"].map((n): ClienteConfig => ({
    nombre: n, configurado: false, canje: { columnas: [], filaInicio: 2, mapping: { ...DEFAULT_MAPPING } },
  })),
];

const TIPO_LABELS: Record<TipoEgreso, string> = {
  PASAJE: "Pasaje", ROBO_AJUSTE: "Robo / Ajuste", CAMBIO: "Cambio", REENVIO: "Reenvío", CANJE: "Canje",
};
const EGRESS_PAGE = 200;
const TIPO_COLORS: Record<TipoEgreso, string> = {
  PASAJE:      "bg-[#e8f0fd] text-[#2557d4]",
  ROBO_AJUSTE: "bg-[#fdf0e8] text-[#a2440a]",
  CAMBIO:      "bg-[#f0e8fd] text-[#7c2dd4]",
  REENVIO:     "bg-[#e8fdf0] text-[#15703c]",
  CANJE:       "bg-[#fde8f0] text-[#a8195c]",
};
const ALL_TIPOS = ["CANJE","PASAJE","ROBO_AJUSTE","CAMBIO","REENVIO"] as TipoEgreso[];
const TIPOS_STD  = ["PASAJE","ROBO_AJUSTE","CAMBIO","REENVIO"] as const;
const TODAY      = new Date().toISOString().slice(0, 10);
// Egresos suele traer cargas históricas (migraciones), no solo operación del
// mes en curso: arrancar en "este mes" dejaba la grilla vacía por defecto.
const HISTORY_DEFAULT_START = "2000-01-01";

// ── Real Santander data ───────────────────────────────────────────────────────

const EXCEL_OPERATION: Record<TipoEgreso, string> = {
  PASAJE: "PASAJE",
  ROBO_AJUSTE: "ROBO/AJUSTE",
  CAMBIO: "CAMBIO",
  REENVIO: "REENVIO",
  CANJE: "CANJE",
};

function normalizeOperation(value: unknown): TipoEgreso {
  const operation = String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "_");
  if (operation.includes("PASAJE")) return "PASAJE";
  if (operation.includes("ROBO") || operation.includes("AJUSTE")) return "ROBO_AJUSTE";
  if (operation.includes("CAMBIO")) return "CAMBIO";
  if (operation.includes("REENVIO")) return "REENVIO";
  return "CANJE";
}

function excelRowsToLotes(rows: Record<string, unknown>[], client: string): Lote[] {
  return rows.map((row, index) => {
    const excelRowIndex = Number(row.__rowIndex);
    const fila = Object.fromEntries(
      Object.entries(row)
        .filter(([key]) => !key.startsWith("__"))
        .map(([key, value]) => [key, String(value ?? "")]),
    );
    return {
      id: `excel-${Number.isInteger(excelRowIndex) ? excelRowIndex : index}`,
      tipo: normalizeOperation(row["Operación"] ?? row["Operacion"]),
      cliente: client,
      fecha: String(row.__date ?? ""),
      filas: [fila],
      excelRowIndex: Number.isInteger(excelRowIndex) ? excelRowIndex : undefined,
    };
  });
}

// ── Utils ─────────────────────────────────────────────────────────────────────

function parseTSV(text: string, cols: string[]): Fila[] {
  return text.trim().split("\n").filter((l) => l.trim()).map((line) => {
    const row: Fila = {};
    line.split("\t").forEach((cell, i) => { if (cols[i]) row[cols[i]] = cell.trim(); });
    return row;
  });
}

// Con sheetIdx en null se elige sola la pestaña que tiene los datos.
async function readExcel(file: File, sheetIdx: number | null, startRow: number, cols: string[]) {
  let sheets: string[] = [];
  let sheetIndex = sheetIdx ?? 0;
  let source: unknown[][];
  if (isTxtFile(file.name)) {
    source = credicoopTxtRows(decodeTxt(await file.arrayBuffer()));
  } else {
    const XLSX = await import("xlsx");
    const wb   = readEgressWorkbook(XLSX, await file.arrayBuffer());
    sheets = wb.SheetNames;
    const rowsOf = (name: string) => XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[name], { header: 1, defval: "" }) as unknown[][];
    if (sheetIdx === null && sheets.length > 1) sheetIndex = egressSheetIndex(sheets.map(rowsOf), cols);
    source = rowsOf(sheets[sheetIndex] ?? sheets[0]);
  }
  // Los acentos rotos del sistema del cliente ("SÃBANAS") se arreglan al leer.
  const all  = source
    .map((row) => row.map((cell) => (typeof cell === "string" ? repairMojibake(cell) : cell))) as string[][];
  const layout = locateEgressData(all, cols, startRow);
  const headers = (all[layout.headerIndex] ?? cols).map((cell) => String(cell ?? "").trim());
  const values = all.slice(layout.dataStart).filter((r) => r.some((c) => String(c).trim()));
  const filas = values.map((cells) => {
    const row: Fila = {};
    cols.forEach((c, i) => { row[c] = String(cells[layout.positions[i]] ?? "").trim(); });
    return row;
  });
  return { filas, values, headers, sheets, sheetIndex, headerFound: layout.headerFound, dataStart: layout.dataStart, all };
}

// Fecha de una celda en formato AAAA-MM-DD: número de serie de Excel, AAAA-MM-DD o DD/MM/AAAA.
// Valor de una columna del archivo original. Las columnas Día/Mes/Año vienen de las planillas migradas; los
// egresos cargados con una sola columna de fecha (o a mano) no las tienen, así que se completan con la
// fecha guardada del egreso.
const DATE_PART_KEYS: Record<string, [number, number]> = { Dia: [8, 10], "Día": [8, 10], Mes: [5, 7], "Año": [0, 4], Anio: [0, 4] };
export function rawCellValue(raw: Record<string, string | undefined>, key: string) {
  const value = raw[key];
  if (value) return displayDecimal(value);
  if (!DATE_PART_KEYS[key]) return value ?? "";
  const iso = /^\d{4}-\d{2}-\d{2}/.test(raw.fecha ?? "") ? String(raw.fecha) : "";
  if (!iso) return "";
  const [start, end] = DATE_PART_KEYS[key];
  return String(Number(iso.slice(start, end)));
}

export function isoDateFromCell(value: string | undefined) {
  const raw = String(value ?? "").trim();
  if (/^\d{5}(\.\d+)?$/.test(raw)) {
    const serial = Math.floor(Number(raw));
    if (serial > 30000 && serial < 80000) return new Date(Date.UTC(1899, 11, 30) + serial * 86_400_000).toISOString().slice(0, 10);
  }
  const iso = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (iso) return `${iso[1]}-${iso[2].padStart(2, "0")}-${iso[3].padStart(2, "0")}`;
  return slashDate(raw)?.iso ?? "";
}

// Mapeo guardado en la base → mapeo de la pantalla. Si día, mes y año apuntan a la misma columna,
// es una fecha completa; una columna mapeada que no está en la lista se toma como sin mapear.
function profileMapping(columns: string[], mapping: Record<string, string[]>): FieldMapping {
  const known = (value: string | undefined) => (value && columns.includes(value) ? value : "");
  const [day, month, year] = [mapping.dateDay?.[0], mapping.dateMonth?.[0], mapping.dateYear?.[0]];
  const sameColumn = !!day && day === month && day === year;
  const fecha = sameColumn ? known(day) : !day && !month && !year ? known(mapping.date?.[0]) : "";
  return {
    fecha,
    fechaDia: fecha ? "" : day ?? "",
    fechaMes: fecha ? "" : month ?? "",
    fechaAno: fecha ? "" : year ?? "",
    codigo: mapping.clientCode?.[0] ?? "",
    desc: mapping.product?.[0] ?? "",
    cant: known(mapping.quantity?.[0]),
  };
}

function deriveDisplay(fila: Fila, cfg: ClienteConfig) {
  const m = cfg.canje.mapping;

  // Date from mapped day/month/year columns, then fallback to generic keys
  const dia = (m.fechaDia ? fila[m.fechaDia] : null) ?? fila["Día"] ?? fila["Dia"] ?? "";
  const mes = (m.fechaMes ? fila[m.fechaMes] : null) ?? fila["Mes"] ?? "";
  const ano = (m.fechaAno ? fila[m.fechaAno] : null) ?? fila["Año"] ?? "";
  const fechaFromParts = (dia && mes && ano)
    ? `${ano.length === 2 ? "20" + ano : ano}-${mes.padStart(2, "0")}-${dia.padStart(2, "0")}`
    : "";
  const fechaCell = m.fecha ? fila[m.fecha] : undefined;
  const fecha = (isPampaClient(cfg.nombre) && fechaCell ? excelSerialIsoSwapped(fechaCell) : null)
    || (m.fecha ? isoDateFromCell(fechaCell) : "") || fechaFromParts || fila["Fecha"] || fila.fecha || "";

  // Fallbacks handle both mapped imports and manually-entered "otras operaciones" rows
  // El archivo de Banco de la Pampa trae los códigos con barra ("76|5202 "): en la plataforma son "76-5202".
  const codigo = ((m.codigo ? fila[m.codigo] : null) ?? fila.codigo_cliente ?? fila["SKU"] ?? "").trim().replace(/\s*\|\s*/g, "-");
  const desc   = (m.desc   ? fila[m.desc]   : null) ?? fila.producto ?? fila["Artículo"] ?? fila["Descripcion"] ?? fila["Apellido_nombre"] ?? "";
  const cant   = (m.cant   ? fila[m.cant]   : null) ?? fila.cantidad ?? fila["Cantidad"] ?? (m.cant ? "" : "1");

  return { fecha, codigo, desc, cant };
}

// Converts a generic GridRow (from CargaOtrasOp) to the client's native field names
function toFila(row: GridRow, mapping: FieldMapping): Fila {
  const fila: Fila = {};
  const { fecha, codigo_cliente, producto, cantidad, destino, comentarios } = row;

  // Date: split into day/month/year using mapped column names
  if (fecha && mapping.fecha) {
    fila[mapping.fecha] = fecha;
  } else if (fecha) {
    const [ano, mes, dia] = fecha.split("-");
    fila[mapping.fechaDia || "Dia"] = String(parseInt(dia, 10));
    fila[mapping.fechaMes || "Mes"] = String(parseInt(mes, 10));
    fila[mapping.fechaAno || "Año"] = ano;
  }

  if (codigo_cliente) fila[mapping.codigo || "codigo_cliente"] = codigo_cliente;
  if (producto)       fila[mapping.desc   || "producto"]       = producto;
  if (cantidad)       fila[mapping.cant   || "cantidad"]       = cantidad;
  if (destino)        fila.destino                             = destino;
  if (comentarios)    fila.comentarios                         = comentarios;

  return fila;
}

function toExcelRecord(fila: Fila, tipo: TipoEgreso, config: ClienteConfig) {
  const record: Fila = { ...fila };
  const derived = deriveDisplay(fila, config);
  const display = {
    fecha: fila.fecha || derived.fecha,
    codigo: fila.codigo_cliente || derived.codigo,
    desc: fila.producto || derived.desc,
    cant: fila.cantidad || derived.cant,
  };
  const [year = "", month = "", day = ""] = display.fecha.split("-");
  const mapping = config.canje.mapping;

  if (mapping.fecha) {
    if (display.fecha) record[mapping.fecha] = display.fecha;
  } else {
    if (day) record[mapping.fechaDia || "Dia"] = String(Number(day));
    if (month) record[mapping.fechaMes || "Mes"] = String(Number(month));
    if (year) record[mapping.fechaAno || "Año"] = year;
  }
  if (display.codigo) record[mapping.codigo || "SKU"] = display.codigo;
  if (display.desc) record[mapping.desc || "ID"] = display.desc;
  if (display.cant) record[mapping.cant || "Cantidad"] = display.cant;

  record["Operación"] = EXCEL_OPERATION[tipo];
  record.Destino = fila.Destino ?? fila.destino ?? "";
  record.Comentario = fila.Comentario ?? fila.comentarios ?? "";
  delete record.destino;
  delete record.comentarios;
  delete record.fecha;
  delete record.codigo_cliente;
  delete record.producto;
  delete record.cantidad;
  return record;
}

function emptyGridRow(cols: ColDef[], id: string, fillFecha = false): GridRow {
  return { _id: id, ...Object.fromEntries(cols.map((c) => [c.key, c.key === "fecha" && fillFecha ? TODAY : ""])) };
}

function validateRow(row: GridRow, cols: ColDef[], validCodes: Set<string>): { missing: boolean; invalidCode: boolean } {
  const missing     = cols.filter((c) => c.required && c.key !== "fecha").some((c) => !row[c.key]?.trim() || (c.type === "number" && !(Number(row[c.key].replace(",", ".")) > 0)));
  const code        = row.codigo_cliente?.trim().toLowerCase();
  const invalidCode = !!code && validCodes.size > 0 && !validCodes.has(code);
  return { missing, invalidCode };
}

// ── Other client mock lotes ───────────────────────────────────────────────────

// ── Styles ────────────────────────────────────────────────────────────────────

const L = "text-[11px] font-black uppercase tracking-wide text-[#5a6a82]";
const I = "h-8 w-full rounded-md border border-[#dbe4ef] bg-white px-2 text-xs outline-none focus:border-[#0b5bbb] focus:ring-1 focus:ring-[#e5eef9]";
const STORAGE_KEY = (c: string) => `egress-col-config-v4-${c}`;

// ── Modal ─────────────────────────────────────────────────────────────────────

function Modal({ title, children, onClose, maxW = "max-w-lg" }: {
  title: string; children: React.ReactNode; onClose: () => void; maxW?: string;
}) {
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4">
      <button aria-label="Cerrar" className="absolute inset-0" onClick={onClose} />
      <div className={`card relative w-full ${maxW} animate-enter p-6`}>
        <div className="mb-4 flex items-center justify-between">
          <div className="text-sm font-black text-[#10233f]">{title}</div>
          <button onClick={onClose} className="grid h-7 w-7 place-items-center rounded-lg border border-[#dbe4ef] text-[#5a6a82] hover:bg-[#f4f7fb]"><X size={14} /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

// Excel guarda las fechas como un número (46346): en la vista previa se muestran como 20/11/2026. Es solo para
// mostrarlas; lo que se guarda no cambia.
export function previewCell(column: string, value: string | undefined) {
  if (!/fecha/i.test(column) || !/^\d{5}(\.\d+)?$/.test(value ?? "")) return value ?? "";
  return isoDateFromCell(value).split("-").reverse().join("/") || (value ?? "");
}

// ── PreviewTable ──────────────────────────────────────────────────────────────

function PreviewTable({ cols, rows }: { cols: string[]; rows: Fila[] }) {
  const maxCols = cols.slice(0, 8);
  if (!rows.length) return null;
  return (
    <div className="mt-4">
      <div className="mb-2 flex items-center gap-3">
        <span className={L}>Preview</span>
        <span className="rounded-full bg-[#0b5bbb] px-2 py-0.5 text-[11px] font-black text-white">{rows.length} filas</span>
        {cols.length > 8 && <span className="text-[11px] text-[#5a6a82]">{maxCols.length} de {cols.length} cols</span>}
      </div>
      <div className="overflow-auto rounded-xl border border-[#dbe4ef]">
        <table className="w-full text-left text-[11px]" style={{ borderSpacing: 0 }}>
          <thead><tr className="bg-[#edf4fc]">{maxCols.map((c) => <th key={c} className="whitespace-nowrap border-b border-[#dbe4ef] px-3 py-2 text-[11px] font-bold uppercase text-[#334b6b]">{c}</th>)}</tr></thead>
          <tbody>
            {rows.slice(0, 5).map((row, i) => (
              <tr key={i} className={i % 2 ? "bg-[#f8fafd]" : "bg-white"}>
                {maxCols.map((c) => <td key={c} className="max-w-[140px] truncate border-b border-[#e1e8f1] px-3 py-1.5" title={previewCell(c, row[c])}>{previewCell(c, row[c]) || "—"}</td>)}
              </tr>
            ))}
            {rows.length > 5 && <tr><td colSpan={maxCols.length} className="px-3 py-2 text-[11px] italic text-[#5a6a82]">…y {rows.length - 5} filas más</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ── ConfigPanel ───────────────────────────────────────────────────────────────

function ConfigPanel({ config, onChange, onClose }: {
  config: ClienteConfig; onChange: (c: ClienteConfig) => void; onClose: () => void;
}) {
  const [colsText,   setColsText]   = useState(config.canje.columnas.join("\n"));
  const [filaInicio, setFilaInicio] = useState(String(config.canje.filaInicio));
  const [mapping, setMapping] = useState<FieldMapping>(config.canje.mapping ?? { ...DEFAULT_MAPPING });

  // Separa por línea y por tabulador: un encabezado pegado de Excel puede traer celdas en la misma línea.
  const parsedCols = colsText.split(/[\n\t]/).map((l) => l.trim()).filter(Boolean);

  function handlePaste(e: React.ClipboardEvent<HTMLTextAreaElement>) {
    const text = e.clipboardData.getData("text");
    if (text.includes("\t") && !text.includes("\n")) {
      e.preventDefault();
      setColsText(text.split("\t").map((c) => c.trim()).filter(Boolean).join("\n"));
    }
  }

  const dateSingle = !!mapping.fecha || (!mapping.fechaDia && !mapping.fechaMes && !mapping.fechaAno);

  function setMap(key: keyof FieldMapping, val: string) {
    setMapping((m) => ({ ...m, [key]: val }));
  }

  function save() {
    onChange({ ...config, configurado: true, canje: {
      columnas: parsedCols,
      filaInicio: Number(filaInicio) || 7,
      mapping,
    }});
    onClose();
  }

  const selCls = "mt-1 h-9 w-full appearance-none rounded-lg border border-[#dbe4ef] bg-white pl-3 pr-8 text-xs normal-case font-medium text-[#10233f] outline-none focus:border-[#7c2dd4]";

  return (
    <div className="card mb-5 animate-enter border-[#d8c4f8] bg-[#faf6ff] p-5">
      <div className="mb-4 flex items-center justify-between">
        <div>
          <div className="text-xs font-black text-[#10233f]">Configurar importación CANJE — {config.nombre}</div>
          <div className="mt-0.5 text-[11px] text-[#5a6a82]">Definí las columnas del archivo y cuál corresponde a cada campo canónico.</div>
        </div>
        <button type="button" onClick={onClose} className="grid h-7 w-7 place-items-center rounded-lg border border-[#dbe4ef] text-[#5a6a82] hover:bg-[#f4f7fb]"><X size={14} /></button>
      </div>

      {/* Part 1: columns */}
      <div className="grid gap-5 lg:grid-cols-[1fr_200px]">
        <div>
          <div className={`${L} mb-2`}>Columnas del archivo (una por línea, o pegá el encabezado del Excel)</div>
          <textarea value={colsText} onChange={(e) => setColsText(e.target.value)} onPaste={handlePaste} rows={8}
            className="w-full resize-none rounded-lg border border-[#dbe4ef] bg-white px-3 py-2 font-mono text-[11px] outline-none focus:border-[#7c2dd4] focus:ring-2 focus:ring-[#e5d8fd]" />
          <div className="mt-1 text-[11px] text-[#5a6a82]">{parsedCols.length} columnas</div>
        </div>
        <div>
          <label className={L}>Fila de inicio (si no se encuentran los títulos)
            <input type="number" value={filaInicio} onChange={(e) => setFilaInicio(e.target.value)}
              className="mt-1 h-9 w-full rounded-lg border border-[#dbe4ef] bg-white px-3 text-center text-xs normal-case outline-none" />
          </label>
          <p className="mt-2 text-[11px] text-[#5a6a82]">La plataforma busca sola la fila con los títulos de estas columnas y lee los datos desde la fila siguiente. Este número se usa solo si no la encuentra: cuenta desde 0, así que si los títulos están en la fila 1 de Excel, los datos empiezan en 1.</p>
        </div>
      </div>

      {/* Part 2: field mapping */}
      <div className="mt-5 rounded-xl border border-[#d8c4f8] bg-white p-4">
        <div className={`${L} mb-3`}>Mapeo de columnas canónicas</div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {/* Fecha — una columna con la fecha completa, o día, mes y año por separado */}
          <div className="sm:col-span-2 lg:col-span-1">
            <div className={`${L} mb-2 flex items-center gap-2`}>Fecha
              {([["single", "Una columna"], ["parts", "Día, Mes y Año"]] as const).map(([mode, label]) => (
                <button key={mode} type="button"
                  onClick={() => setMapping((m) => mode === "single"
                    ? { ...m, fechaDia: "", fechaMes: "", fechaAno: "", fecha: m.fecha || m.fechaDia }
                    : { ...m, fecha: "", fechaDia: m.fechaDia || m.fecha })}
                  className={`rounded-md px-2 py-0.5 text-[11px] normal-case ${(mode === "single") === dateSingle ? "bg-[#7c2dd4] text-white" : "border border-[#dbe4ef] text-[#5a6a82]"}`}>
                  {label}
                </button>
              ))}
            </div>
            {dateSingle ? (
              <label className={L}>Columna con la fecha
                <div className="relative">
                  <select value={mapping.fecha} onChange={(e) => setMap("fecha", e.target.value)} className={selCls}>
                    <option value="">—</option>
                    {parsedCols.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                  <ChevronDown size={11} className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[#5a6a82]" />
                </div>
              </label>
            ) : (
            <div className="grid grid-cols-3 gap-2">
              {([ ["Día", "fechaDia"], ["Mes", "fechaMes"], ["Año", "fechaAno"] ] as [string, keyof FieldMapping][]).map(([label, key]) => (
                <label key={key} className={L}>{label}
                  <div className="relative">
                    <select value={mapping[key]} onChange={(e) => setMap(key, e.target.value)} className={selCls}>
                      <option value="">—</option>
                      {parsedCols.map((c) => <option key={c} value={c}>{c}</option>)}
                    </select>
                    <ChevronDown size={11} className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[#5a6a82]" />
                  </div>
                </label>
              ))}
            </div>
            )}
          </div>
          {/* Código */}
          <div>
            <label className={L}>Código cliente / SKU
              <div className="relative">
                <select value={mapping.codigo} onChange={(e) => setMap("codigo", e.target.value)} className={selCls}>
                  <option value="">— sin mapear —</option>
                  {parsedCols.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
                <ChevronDown size={11} className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[#5a6a82]" />
              </div>
            </label>
          </div>
          {/* Descripción */}
          <div>
            <label className={L}>Descripción
              <div className="relative">
                <select value={mapping.desc} onChange={(e) => setMap("desc", e.target.value)} className={selCls}>
                  <option value="">— sin mapear —</option>
                  {parsedCols.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
                <ChevronDown size={11} className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[#5a6a82]" />
              </div>
            </label>
          </div>
          {/* Cantidad */}
          <div>
            <label className={L}>Cantidad
              <div className="relative">
                <select value={mapping.cant} onChange={(e) => setMap("cant", e.target.value)} className={selCls}>
                  <option value="">— sin columna: 1 por fila —</option>
                  {parsedCols.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
                <ChevronDown size={11} className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[#5a6a82]" />
              </div>
            </label>
          </div>
        </div>
        {/* Preview of current mapping */}
        {parsedCols.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-3 text-[11px] text-[#5a6a82]">
            <span className="rounded bg-[#f0e8fd] px-2 py-0.5 text-[#7c2dd4]">{dateSingle ? `Fecha → ${mapping.fecha || "—"}` : `Día → ${mapping.fechaDia || "—"} · Mes → ${mapping.fechaMes || "—"} · Año → ${mapping.fechaAno || "—"}`}</span>
            <span className="rounded bg-[#f0e8fd] px-2 py-0.5 text-[#7c2dd4]">Código → {mapping.codigo || "—"}</span>
            <span className="rounded bg-[#f0e8fd] px-2 py-0.5 text-[#7c2dd4]">Desc → {mapping.desc || "—"}</span>
            <span className="rounded bg-[#f0e8fd] px-2 py-0.5 text-[#7c2dd4]">Cant → {mapping.cant || "1 por fila"}</span>
          </div>
        )}
      </div>

      <div className="mt-5 flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>Cancelar</Button>
        <Button onClick={save}><Check size={15} /> Guardar</Button>
      </div>
    </div>
  );
}

// ── CargaOtrasOp ─────────────────────────────────────────────────────────────

const INITIAL_ROWS = 5;

function CargaOtrasOp({ cliente, cfg, validCodes: activeCodes, inactiveCodes, productByCode, onSave, onCancel }: {
  cliente: string; cfg: ClienteConfig; validCodes: Set<string>; inactiveCodes: Set<string>; productByCode: Record<string, string>; onSave: (l: Omit<Lote, "id">) => void; onCancel: () => void;
}) {
  const [tipo,       setTipo]       = useState<Exclude<TipoEgreso, "CANJE"> | null>(null);
  const [rows,       setRows]       = useState<GridRow[]>([]);
  const [selected,   setSelected]   = useState<Set<string>>(new Set());
  const [showErrors, setShowErrors] = useState(false);

  const cols = tipo ? STD_COLS[tipo] : [];

  function initRows(t: Exclude<TipoEgreso, "CANJE">) {
    setRows(Array.from({ length: INITIAL_ROWS }, (_, i) => emptyGridRow(STD_COLS[t], String(i + 1), i === 0)));
    setSelected(new Set());
    setShowErrors(false);
  }

  function handleTipo(t: Exclude<TipoEgreso, "CANJE">) { setTipo(t); initRows(t); }

  function updCell(id: string, key: string, val: string) {
    setRows((prev) => {
      const isFirstRow = prev[0]?._id === id;

      // Step 1: apply the direct edit
      const next = prev.map((r, i) => {
        if (r._id !== id) return r;
        const updated = { ...r, [key]: val };
        // Al cargar el código cliente se completa el producto, salvo que lo hayan escrito a mano.
        if (key === "codigo_cliente") withProduct(updated, r.codigo_cliente);
        // Auto-fill fecha for non-first rows that get their first content
        if (key !== "fecha" && i > 0 && !updated.fecha && val.trim()) {
          updated.fecha = prev[0]?.fecha ?? TODAY;
        }
        return updated;
      });

      // Step 2: if first row's fecha changed, propagate to all rows that have data
      if (key === "fecha" && isFirstRow) {
        return next.map((r, i) => {
          if (i === 0) return r;
          const hasData = cols.some((c) => c.key !== "fecha" && r[c.key]?.trim());
          return hasData ? { ...r, fecha: val } : r;
        });
      }

      return next;
    });
  }

  function handleCellPaste(e: React.ClipboardEvent<HTMLInputElement>, rowId: string, colIdx: number) {
    const text = e.clipboardData.getData("text");
    if (!text.includes("\t") && !text.includes("\n")) return;
    e.preventDefault();
    const grid = text.trim().split("\n").map((l) => l.split("\t").map((c) => c.trim()));
    setRows((prev) => {
      const firstFecha = prev[0]?.fecha ?? TODAY;
      const updated    = [...prev.map((r) => ({ ...r }))];
      const startIdx   = updated.findIndex((r) => r._id === rowId);
      if (startIdx === -1) return prev;
      grid.forEach((pastedRow, ri) => {
        const ti = startIdx + ri;
        if (ti >= updated.length) updated.push(emptyGridRow(cols, `paste-${Date.now()}-${ri}`));
        const previousCode = updated[ti].codigo_cliente;
        pastedRow.forEach((cell, ci) => {
          if (colIdx + ci < cols.length) updated[ti][cols[colIdx + ci].key] = cell;
        });
        const pastedProduct = pastedRow.some((_, ci) => cols[colIdx + ci]?.key === "producto");
        if (!pastedProduct) withProduct(updated[ti], previousCode);
        if (ti > 0 && !updated[ti].fecha && pastedRow.some((c) => c.trim())) {
          updated[ti].fecha = firstFecha;
        }
      });
      return updated;
    });
  }

  function productFor(code: string | undefined) {
    return productByCode[code?.trim().toLowerCase() ?? ""] ?? "";
  }

  function withProduct(row: GridRow, previousCode: string | undefined) {
    const current = row.producto?.trim() ?? "";
    if (current && current !== productFor(previousCode)) return;
    row.producto = productFor(row.codigo_cliente);
  }

  function addRow()   { setRows((p) => [...p, emptyGridRow(cols, String(Date.now()))]); }
  function toggleRow(id: string) { setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; }); }
  function toggleAll() { setSelected(selected.size === rows.length ? new Set() : new Set(rows.map((r) => r._id))); }
  function delSelected() { setRows((p) => p.filter((r) => !selected.has(r._id))); setSelected(new Set()); }

  // En Robo/Ajuste también valen los códigos inactivos, para restarles el stock que les quedó.
  const validCodes = useMemo(
    () => (tipo === "ROBO_AJUSTE" ? new Set([...activeCodes, ...inactiveCodes]) : activeCodes),
    [tipo, activeCodes, inactiveCodes],
  );
  const validations = rows.map((r) => validateRow(r, cols, validCodes));
  const hasErrors   = validations.some((v) => v.missing || v.invalidCode);
  const filledRows  = rows.filter((r) => cols.some((c) => c.key !== "fecha" && r[c.key]?.trim()));

  function confirm() {
    setShowErrors(true);
    if (hasErrors) return;
    const filas = filledRows.map((row) => toFila(row, cfg.canje.mapping));
    if (!tipo || !filas.length) return;
    onSave({ tipo, cliente, fecha: TODAY, filas });
  }

  const thCls = "border-b border-[#dbe4ef] bg-[#f8fafd] px-2 py-2 text-[11px] font-black uppercase whitespace-nowrap text-[#5a6a82]";

  return (
    <div className="card mb-5 animate-enter p-5">
      <div className="mb-4 flex items-center justify-between">
        <div>
          <div className="text-xs font-black text-[#10233f]">Cargar otras operaciones — {cliente}</div>
          <div className="mt-0.5 text-[11px] text-[#5a6a82]">Podés escribir o pegar celdas del Excel. La fecha de filas vacías se copia de la primera fila, y si cambiás la fecha en la primera fila se actualiza en todas.</div>
        </div>
        <button type="button" onClick={onCancel} className="grid h-7 w-7 place-items-center rounded-lg border border-[#dbe4ef] text-[#5a6a82] hover:bg-[#f4f7fb]"><X size={14} /></button>
      </div>

      <div className="mb-5">
        <label className={`${L} flex items-center gap-3`}>
          Tipo de operación
          <div className="relative">
            <select value={tipo ?? ""} onChange={(e) => e.target.value && handleTipo(e.target.value as Exclude<TipoEgreso, "CANJE">)}
              className="h-9 appearance-none rounded-lg border border-[#dbe4ef] bg-white pl-3 pr-9 text-xs normal-case font-semibold text-[#10233f] outline-none focus:border-[#0b5bbb]">
              <option value="">— Seleccioná un tipo —</option>
              {TIPOS_STD.map((t) => <option key={t} value={t}>{TIPO_LABELS[t]}</option>)}
            </select>
            <ChevronDown size={13} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[#5a6a82]" />
          </div>
        </label>
      </div>

      {tipo && (
        <>
          {selected.size > 0 && (
            <div className="mb-2">
              <button type="button" onClick={delSelected}
                className="flex items-center gap-1.5 rounded-md border border-[#f0cfcc] bg-white px-2.5 py-1 text-[11px] font-black text-[#b7433f] hover:bg-[#fff0ef]">
                <Trash2 size={11} /> Eliminar {selected.size} {selected.size === 1 ? "fila" : "filas"}
              </button>
            </div>
          )}
          <div className="overflow-auto rounded-xl border border-[#dbe4ef]">
            <table className="text-left text-[11px]" style={{ borderSpacing: 0 }}>
              <thead>
                <tr>
                  <th className={`${thCls} w-8`}>
                    <input type="checkbox" checked={selected.size === rows.length && rows.length > 0} onChange={toggleAll} className="accent-[#0b5bbb]" />
                  </th>
                  <th className={`${thCls} w-7 text-center`}>#</th>
                  {cols.map((c) => (
                    <th key={c.key} className={thCls}>{c.label}{c.required && c.key !== "fecha" && <span className="ml-0.5 text-[#b7433f]">*</span>}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row, ri) => {
                  const { missing, invalidCode } = showErrors ? validations[ri] : { missing: false, invalidCode: false };
                  const rowBg = selected.has(row._id) ? "bg-[#edf4fc]" : missing ? "bg-[#fff8f5]" : invalidCode ? "bg-[#fffbf0]" : ri % 2 ? "bg-[#f8fafd]" : "bg-white";
                  return (
                    <tr key={row._id} className={rowBg}>
                      <td className="border-b border-[#e1e8f1] px-2 py-1">
                        <input type="checkbox" checked={selected.has(row._id)} onChange={() => toggleRow(row._id)} className="accent-[#0b5bbb]" />
                      </td>
                      <td className="border-b border-[#e1e8f1] px-2 py-1 text-center text-[11px] text-[#5a6a82]">{ri + 1}</td>
                      {cols.map((col, ci) => {
                        const isInvalidCode = showErrors && col.key === "codigo_cliente" && invalidCode;
                        const isMissing     = showErrors && missing && col.required && col.key !== "fecha" && (!row[col.key]?.trim() || (col.type === "number" && !(Number(row[col.key].replace(",", ".")) > 0)));
                        return (
                          <td key={col.key} className="border-b border-[#e1e8f1] px-1 py-1">
                            <input
                              type={col.type === "date" ? "date" : col.type === "number" ? "number" : "text"}
                              value={row[col.key] ?? ""}
                              onChange={(e) => updCell(row._id, col.key, e.target.value)}
                              onPaste={(e) => handleCellPaste(e, row._id, ci)}
                              min={col.type === "number" ? "1" : undefined}
                              title={isInvalidCode ? "Código no encontrado" : isMissing ? "Campo requerido" : undefined}
                              className={[
                                I,
                                col.type === "number" ? "w-20 text-right" : col.type === "date" ? "w-34" : col.key === "producto" || col.key === "comentarios" ? "min-w-[160px]" : "w-28",
                                isMissing ? "border-[#f5b4b4] bg-[#fff5f5]" : isInvalidCode ? "border-[#f5dfa4] bg-[#fffbe8]" : "",
                              ].join(" ")}
                            />
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <button type="button" onClick={addRow}
            className="mt-3 flex items-center gap-1.5 rounded-lg border border-dashed border-[#b8ceea] px-3 py-2 text-[11px] font-bold text-[#0b5bbb] hover:border-[#0b5bbb] hover:bg-[#edf4fc]">
            <Plus size={13} /> Agregar fila
          </button>
          {showErrors && hasErrors && (
            <div className="mt-3 space-y-1 rounded-xl border border-[#f5d4d4] bg-[#fff5f5] px-4 py-3 text-[11px] text-[#b7433f]">
              {validations.some((v) => v.missing)     && <div>• Hay celdas requeridas vacías o cantidades que no son mayores a cero (rojo). Acá la cantidad va sin signo: siempre resta.</div>}
              {validations.some((v) => v.invalidCode) && <div>• Algunos códigos cliente no existen en la base (amarillo).</div>}
            </div>
          )}
        </>
      )}
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="secondary" onClick={onCancel}>Cancelar</Button>
        <Button onClick={confirm} disabled={!tipo || filledRows.length === 0}>
          <Check size={15} /> {filledRows.length > 0 ? `Confirmar ${filledRows.length} filas` : "Confirmar"}
        </Button>
      </div>
    </div>
  );
}

// Cliente dueño de los códigos de un Excel: el que tiene en Códigos cliente la mayoría de los códigos que
// aparecen (en cualquier columna). Vacío si no hay un dueño claro.
function codesOwner(rows: unknown[][], codesByClient: Record<string, string[]>) {
  const owners = new Map<string, Set<string>>();
  for (const [client, codes] of Object.entries(codesByClient)) {
    for (const code of codes) {
      const key = code.trim().toLowerCase();
      if (!key) continue;
      if (!owners.has(key)) owners.set(key, new Set());
      owners.get(key)!.add(client);
    }
  }
  const hits = new Map<string, number>();
  for (const row of rows) {
    const found = new Set<string>();
    for (const cell of row) for (const client of owners.get(String(cell ?? "").trim().toLowerCase()) ?? []) found.add(client);
    for (const client of found) hits.set(client, (hits.get(client) ?? 0) + 1);
  }
  const [best] = [...hits.entries()].sort((a, b) => b[1] - a[1]);
  return best && best[1] >= Math.max(1, Math.ceil(rows.length / 2)) ? best[0] : "";
}

// ── CargaCanjeForm ────────────────────────────────────────────────────────────

function CargaCanjeForm({ config, codesByClient, onSave, onCancel }: {
  config: ClienteConfig; codesByClient: Record<string, string[]>; onSave: (l: Omit<Lote, "id">) => void; onCancel: () => void;
}) {
  const [fecha,      setFecha]      = useState(TODAY);
  const [mode,       setMode]       = useState<"paste" | "excel">("paste");
  const [raw,        setRaw]        = useState("");
  const [xlFile,     setXlFile]     = useState<File | null>(null);
  const [xlSheets,   setXlSheets]   = useState<string[]>([]);
  const [xlSheetIdx, setXlSheetIdx] = useState(0);
  const [xlFilas,    setXlFilas]    = useState<Fila[]>([]);
  const [xlValues,   setXlValues]   = useState<unknown[][]>([]);
  const [xlHeaders,  setXlHeaders]  = useState<string[]>([]);
  const [xlHash,     setXlHash]     = useState("");
  const [xlLoading,  setXlLoading]  = useState(false);
  // Se avisa antes de cargar si los códigos del Excel son de otro cliente (se eligió mal el cliente) o si
  // el Excel no tiene los títulos configurados para este cliente (las columnas se leen por posición y
  // pueden quedar corridas).
  const [xlMismatch, setXlMismatch] = useState<{ owner: string; headerFound: boolean } | null>(null);
  const [xlError,    setXlError]    = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const cols    = config.canje.columnas;
  // Credicoop además manda los canjes en un TXT separado por punto y coma.
  const allowsTxt = config.nombre === "Credicoop";

  const pastedFilas = useMemo(() => (raw.trim() && cols.length ? parseTSV(raw, cols) : []), [raw, cols]);
  const active      = mode === "paste" ? pastedFilas : xlFilas;

  async function onFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]; if (!file) return;
    setXlFile(file); setXlLoading(true); setXlError("");
    try   {
      if (isTxtFile(file.name) && !allowsTxt) throw new CredicoopTxtError("El TXT se puede subir solo para Credicoop.");
      const r = await readExcel(file, null, config.canje.filaInicio, cols);
      const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
      setXlHash(Array.from(new Uint8Array(digest)).map((byte) => byte.toString(16).padStart(2, "0")).join(""));
      setXlSheets(r.sheets); setXlSheetIdx(r.sheetIndex); setXlFilas(r.filas); setXlValues(r.values); setXlHeaders(r.headers); checkLayout(r);
    }
    catch (error) {
      setXlFilas([]); setXlMismatch(null);
      setXlError(error instanceof CredicoopTxtError ? error.message : "No se pudo leer el archivo.");
    }
    // Permite volver a elegir el mismo archivo después de corregirlo.
    finally { setXlLoading(false); if (fileRef.current) fileRef.current.value = ""; }
  }
  function checkLayout(r: { headerFound: boolean; all: unknown[][]; values: unknown[][]; filas: Fila[] }) {
    // Con la columna de código configurada se mira solo esa: en las demás hay números (código postal, teléfono,
    // cantidad) que pueden coincidir con códigos de otro cliente, como los de 4 cifras de Credicoop.
    const codeColumn = config.canje.mapping.codigo;
    const owner = codesOwner(codeColumn ? r.filas.map((fila) => [fila[codeColumn]]) : r.values, codesByClient);
    const wrongClient = !!owner && owner.toLowerCase() !== config.nombre.toLowerCase();
    setXlMismatch(wrongClient || !r.headerFound ? { owner: wrongClient ? owner : "", headerFound: r.headerFound } : null);
  }
  async function onSheetChange(idx: number) {
    setXlSheetIdx(idx); if (!xlFile || !cols.length) return;
    setXlLoading(true);
    try   { const r = await readExcel(xlFile, idx, config.canje.filaInicio, cols); setXlFilas(r.filas); setXlValues(r.values); setXlHeaders(r.headers); checkLayout(r); }
    catch { setXlFilas([]); setXlMismatch(null); }
    finally { setXlLoading(false); }
  }

  return (
    <div className="card mb-5 animate-enter p-5">
      <div className="mb-4 flex items-center justify-between">
        <div>
          <div className="text-xs font-black text-[#10233f]">Cargar CANJE — {config.nombre}</div>
          <div className="mt-0.5 text-[11px] text-[#5a6a82]">Pegá las filas del Excel o subí el archivo directamente{allowsTxt ? " (Excel o TXT de Credicoop)" : ""}.</div>
        </div>
        <button type="button" onClick={onCancel} className="grid h-7 w-7 place-items-center rounded-lg border border-[#dbe4ef] text-[#5a6a82] hover:bg-[#f4f7fb]"><X size={14} /></button>
      </div>
      {!cols.length ? (
        <div className="rounded-xl border border-[#f5d4d4] bg-[#fff5f5] px-4 py-4 text-[11px] text-[#b7433f]">
          Este cliente no tiene columnas configuradas. Usá &quot;Configurar columnas CANJE&quot; primero.
        </div>
      ) : (
        <>
          <div className="mb-4 grid gap-4 sm:grid-cols-[180px_1fr]">
            <label className={L}>Fecha <input type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} className={`mt-1 ${I}`} /></label>
            <div className={L}>Columnas ({cols.length})
              <div className="mt-1 overflow-hidden rounded-lg border border-[#dbe4ef] bg-[#f8fafd] px-3 py-2 text-[11px] font-normal normal-case leading-5 text-[#425979]">
                {cols.slice(0, 14).join(" · ")}{cols.length > 14 ? ` · +${cols.length - 14} más` : ""}
              </div>
            </div>
          </div>
          <div className="mb-3 flex w-fit gap-1 rounded-xl border border-[#dbe4ef] bg-[#f8fafd] p-1">
            {(["paste","excel"] as const).map((m) => (
              <button key={m} type="button" onClick={() => setMode(m)}
                className={`rounded-lg px-4 py-1.5 text-xs font-black transition ${mode === m ? "border border-[#dbe4ef] bg-white text-[#0b5bbb] shadow-sm" : "text-[#5a6a82] hover:text-[#10233f]"}`}>
                {m === "paste" ? "Pegar texto" : allowsTxt ? "Subir Excel o TXT" : "Subir Excel"}
              </button>
            ))}
          </div>
          {mode === "paste" ? (
            <label className={L}>Filas (Ctrl+V)
              <textarea value={raw} onChange={(e) => setRaw(e.target.value)} rows={5} placeholder="Copiá las filas de datos (sin encabezado)…"
                className="mt-1 w-full resize-none rounded-lg border border-[#dbe4ef] bg-white px-3 py-2 font-mono text-xs outline-none focus:border-[#0b5bbb] focus:ring-2 focus:ring-[#e5eef9]" />
            </label>
          ) : (
            <div className="flex flex-wrap items-end gap-4">
              <label className={L}>{allowsTxt ? "Archivo Excel o TXT" : "Archivo Excel"}
                <button type="button" onClick={() => fileRef.current?.click()}
                  className="mt-1 flex h-9 items-center gap-2 rounded-lg border border-[#dbe4ef] bg-white px-3 text-xs font-bold text-[#425979] hover:border-[#0b5bbb] hover:text-[#0b5bbb]">
                  <Plus size={13} /> {xlFile ? xlFile.name : "Elegir archivo…"}
                </button>
                <input ref={fileRef} type="file" accept={allowsTxt ? ".xlsx,.xls,.xlsm,.txt" : ".xlsx,.xls,.xlsm"} className="hidden" onChange={(e) => void onFileChange(e)} />
              </label>
              {xlSheets.length > 1 && (
                <label className={L}>Pestaña
                  <select value={xlSheetIdx} onChange={(e) => void onSheetChange(Number(e.target.value))}
                    className="mt-1 h-9 rounded-lg border border-[#dbe4ef] bg-white px-3 text-xs outline-none">
                    {xlSheets.map((s, i) => <option key={i} value={i}>{s}</option>)}
                  </select>
                </label>
              )}
              {xlLoading && <span className="text-[11px] text-[#5a6a82]">Leyendo…</span>}
            </div>
          )}
          {mode === "excel" && xlError && (
            <div role="alert" className="mt-3 rounded-xl border border-[#f5d4d4] bg-[#fff5f5] px-4 py-3 text-[11px] font-semibold text-[#b7433f]">{xlError}</div>
          )}
          {mode === "excel" && xlMismatch && (
            <div role="alert" className="mt-3 rounded-xl border border-[#f4c16d] bg-[#fff6e5] px-4 py-3 text-[11px] font-semibold text-[#7a4a00]">
              {xlMismatch.owner && <><strong>Los códigos del Excel son de {xlMismatch.owner}, no de {config.nombre}:</strong> ¿elegiste el cliente correcto?{" "}</>}
              {!xlMismatch.headerFound && <><strong>{xlMismatch.owner ? "Además, las" : "Las"} columnas del Excel no coinciden con las configuradas para {config.nombre}:</strong> se leen por posición y pueden quedar corridas (mirá la vista previa). Si el cliente cambió el formato del archivo, actualizá las columnas en «Configurar columnas CANJE».</>}
            </div>
          )}
          <PreviewTable cols={cols} rows={active} />
        </>
      )}
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="secondary" onClick={onCancel}>Cancelar</Button>
        <Button onClick={() => active.length
          && (mode !== "excel" || !xlMismatch || window.confirm(xlMismatch.owner
            ? `Los códigos del Excel son de ${xlMismatch.owner}, no de ${config.nombre}. ¿Cargar igual como ${config.nombre}?`
            : `Las columnas del Excel no coinciden con las configuradas para ${config.nombre}: los datos pueden quedar corridos. ¿Cargar igual?`))
          && onSave({
          tipo: "CANJE",
          cliente: config.nombre,
          fecha,
          filas: active,
          source: mode === "excel"
            ? {
                type: "FILE",
                fileName: xlFile?.name,
                fileHash: xlHash,
                sheetName: xlSheets[xlSheetIdx] ?? "",
                headers: xlHeaders.length ? xlHeaders : cols,
                values: xlValues,
              }
            : {
                type: "PASTE",
                headers: cols,
                values: raw.trim().split("\n").filter((line) => line.trim()).map((line) => line.split("\t")),
              },
        })} disabled={!active.length}>
          <Check size={15} /> {active.length > 0 ? `Confirmar ${active.length} filas` : "Confirmar"}
        </Button>
      </div>
    </div>
  );
}

// ── TipoFilterDropdown ────────────────────────────────────────────────────────

function TipoFilterDropdown({ selected, onChange }: {
  selected: Set<TipoEgreso>; onChange: (s: Set<TipoEgreso>) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handle(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", handle);
    return () => document.removeEventListener("mousedown", handle);
  }, []);

  function toggle(t: TipoEgreso) {
    const n = new Set(selected);
    if (n.has(t)) n.delete(t);
    else n.add(t);
    onChange(n);
  }

  const label =
    selected.size === 0       ? "Tipo de operación" :
    selected.size === ALL_TIPOS.length ? "Todos los tipos" :
    selected.size === 1       ? TIPO_LABELS[[...selected][0]] :
    `${selected.size} tipos`;

  return (
    <div ref={ref} className="relative">
      <button type="button" onClick={() => setOpen((o) => !o)}
        className={`flex h-9 w-full min-w-[170px] items-center justify-between gap-2 rounded-lg border bg-white px-3 text-xs outline-none transition
          ${selected.size > 0 ? "border-[#0b5bbb] text-[#0b5bbb] font-medium" : "border-[#dbe4ef] text-[#5a6a82]"}`}>
        <span className="truncate">{label}</span>
        <ChevronDown size={13} className="shrink-0" />
      </button>
      {open && (
        <div className="absolute top-10 z-30 w-52 rounded-xl border border-[#dbe4ef] bg-white p-2 shadow-lg">
          {ALL_TIPOS.map((t) => (
            <label key={t} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 hover:bg-[#f4f7fb]">
              <input type="checkbox" checked={selected.has(t)} onChange={() => toggle(t)} className="accent-[#0b5bbb]" />
              <span className={`rounded-md px-2 py-0.5 text-[11px] font-black ${TIPO_COLORS[t]}`}>{TIPO_LABELS[t]}</span>
            </label>
          ))}
          {selected.size > 0 && (
            <button type="button" onClick={() => onChange(new Set())}
              className="mt-1 w-full rounded px-2 py-1 text-center text-[11px] text-[#5a6a82] hover:bg-[#f4f7fb]">
              Mostrar todos
            </button>
          )}
        </div>
      )}
    </div>
  );
}

// ── Column definitions ────────────────────────────────────────────────────────

const CANONICAL_COLS = [
  { key: "cliente", label: "Cliente"              },
  { key: "tipo",   label: "Tipo"                 },
  { key: "codigo", label: "Código cliente / SKU" },
  { key: "desc",   label: "Descripción"          },
  { key: "cant",   label: "Cant."                },
] as const;

function colLabel(k: string): string {
  return CANONICAL_COLS.find((c) => c.key === k)?.label ?? k;
}

// ── FlatHistoryTable ──────────────────────────────────────────────────────────

type FlatRow = {
  key: string; loteId: string; rowIdx: number; cliente: string; tipo: TipoEgreso;
  fecha: string; codigo: string; desc: string; cant: string; raw: Fila;
};

function FlatHistoryTable({ lotes, configs, cliente, batch, batchLabel, onClearBatch, onDeleteRows, onUpdateRow, onRangeChange, onSearchChange, onProductChanged }: {
  lotes: Lote[]; configs: ClienteConfig[]; cliente: string;
  // Subida elegida arriba (en Inactivar): el historial muestra solo sus egresos.
  batch: string; batchLabel: string; onClearBatch: () => void;
  onDeleteRows: (targets: { loteId: string; rowIdx: number }[]) => void;
  onUpdateRow: (loteId: string, rowIdx: number, fila: Fila) => void;
  onRangeChange: (from: string, to: string, by: "operacion" | "carga") => void;
  onSearchChange: (search: string) => void;
  onProductChanged: (message: string) => void;
}) {
  const [desde,        setDesde]        = useState(HISTORY_DEFAULT_START);
  const [hasta,        setHasta]        = useState(TODAY);
  // Fechas del egreso, o de cuándo se cargó en la plataforma (para ver lo que se subió un día).
  // Un día de carga en la plataforma: con él se ve todo lo que se subió ese día, sea cual sea la fecha del egreso,
  // y el rango Desde/Hasta no se usa.
  const [cargadoEl,    setCargadoEl]    = useState("");
  const dateBy = cargadoEl ? "carga" : "operacion";
  const rangeFrom = cargadoEl || desde;
  const rangeTo = cargadoEl || hasta;
  useEffect(() => { onRangeChange(rangeFrom, rangeTo, dateBy); }, [rangeFrom, rangeTo, dateBy, onRangeChange]);
  const [tipoFilter,   setTipoFilter]   = useState<Set<TipoEgreso>>(new Set());
  const [search,       setSearch]       = useState("");
  // Se espera a que dejen de escribir: la búsqueda revisa todo el historial en el servidor.
  useEffect(() => {
    const timer = setTimeout(() => onSearchChange(search.trim().length >= 3 ? search.trim() : ""), 500);
    return () => clearTimeout(timer);
  }, [search, onSearchChange]);
  const [sortCol,      setSortCol]      = useState<string>("fecha");
  const [sortDir,      setSortDir]      = useState<SortDir>("desc");
  // Filas tildadas, guardadas enteras: la selección se mantiene al buscar, filtrar o cambiar de página, y se
  // va sumando. Se vacía al cambiar de cliente.
  const [selected,     setSelected]     = useState<Map<string, FlatRow>>(new Map());
  const [selectedOf,   setSelectedOf]   = useState(cliente);
  if (selectedOf !== cliente) { setSelectedOf(cliente); setSelected(new Map()); }
  const [visibleCols,  setVisibleCols]  = useState<string[]>([]);
  const [colPickerOpen, setColPickerOpen] = useState(false);
  const [colSaveState, setColSaveState] = useState<"" | "saving" | "saved" | "error">("");
  const draggedCol = useRef<string | null>(null);
  const colsDirty = useRef(false);
  const closeColPicker = useCallback(() => setColPickerOpen(false), []);
  const colPickerRef = useOutsideClick<HTMLDivElement>(closeColPicker, colPickerOpen);
  const [deleteTarget,  setDeleteTarget]  = useState<FlatRow[] | null>(null);
  const [editTarget,    setEditTarget]    = useState<FlatRow | null>(null);
  const [changeTarget,  setChangeTarget]  = useState<FlatRow | null>(null);
  const [exporting,     setExporting]     = useState(false);
  const [exportError,   setExportError]   = useState("");
  const egressIdOf = (row: FlatRow) => lotes.find((lote) => lote.id === row.loteId)?.excelRowIndex;

  // Flatten lotes
  const flatten = useCallback((source: Lote[]): FlatRow[] => {
    return source.flatMap((lote) => {
      const cfg = configs.find((c) => c.nombre === lote.cliente) ?? configs[0];
      return lote.filas.map((fila, ri) => {
        const d = deriveDisplay(fila, cfg);
        return { key: `${lote.id}-${ri}`, loteId: lote.id, rowIdx: ri, cliente: lote.cliente, tipo: lote.tipo, ...d, raw: fila };
      });
    });
  }, [configs]);
  const allFlat = useMemo(() => flatten(lotes), [flatten, lotes]);

  // Keys already shown in canonical columns — exclude to avoid duplicate raw columns.
  // Date parts (Dia/Mes/Año/Fecha) are intentionally NOT excluded: users want them visible.
  const canonicalKeys = useMemo(() => {
    const cfg = configs.find((c) => c.nombre === cliente);
    const m   = cfg?.canje.mapping ?? DEFAULT_MAPPING;
    // Internal std-op field names never appear in raw data (they're CargaOtrasOp keys)
    const keys = new Set<string>(["Cliente", "cliente", "fecha", "codigo_cliente", "codigo_unico", "producto", "cantidad", "destino", "comentarios"]);
    if (m.codigo) keys.add(m.codigo);
    if (m.desc)   keys.add(m.desc);
    if (m.cant)   keys.add(m.cant);
    return keys;
  }, [configs, cliente]);

  // Extra raw keys (non-canonical), ordered by the client's configured columnas
  const allRawKeys = useMemo(() => {
    const keys = new Set<string>();
    allFlat.forEach((r) => Object.keys(r.raw).forEach((k) => keys.add(k)));
    const filtered = [...keys].filter((k) => !canonicalKeys.has(k));
    const cfg      = configs.find((c) => c.nombre === cliente);
    const colOrder = new Map((cfg?.canje.columnas ?? []).map((c, i) => [c, i]));
    return filtered.sort((a, b) => (colOrder.get(a) ?? Infinity) - (colOrder.get(b) ?? Infinity));
  }, [allFlat, canonicalKeys, configs, cliente]);

  // Date-part column keys for this client (clicking any of them sorts by full ISO date)
  const dateParts = useMemo(() => {
    const cfg = configs.find((c) => c.nombre === cliente);
    const m   = cfg?.canje.mapping ?? DEFAULT_MAPPING;
    return new Set([m.fecha, m.fechaDia, m.fechaMes, m.fechaAno].filter(Boolean));
  }, [configs, cliente]);

  // Full ordered list: tipo → date parts → rest of canonical → remaining raw
  const allDisplayKeys = useMemo(() => {
    const cfg          = configs.find((c) => c.nombre === cliente);
    const m            = cfg?.canje.mapping ?? DEFAULT_MAPPING;
    const datePartKeys = [m.fecha, m.fechaDia, m.fechaMes, m.fechaAno].filter(Boolean);
    const datePartSet  = new Set(datePartKeys);
    const otherRaw     = allRawKeys.filter((k) => !datePartSet.has(k));
    // El código único va al lado del código cliente.
    const unique       = otherRaw.includes("Código único") ? ["Código único"] : [];
    return ["ID egreso", "cliente", "tipo", ...datePartKeys, "codigo", ...unique, "desc", "cant", ...otherRaw.filter(k => k !== "ID egreso" && k !== "Código único")];
  }, [allRawKeys, configs, cliente]);

  // Per-client persistence — reconcile saved list against current available keys
  const colsInitRef = useRef<string | null>(null);
  const clienteRef  = useRef(cliente);
  useEffect(() => { clienteRef.current = cliente; });

  useEffect(() => {
    if (allDisplayKeys.length === 0) return;
    if (colsInitRef.current === cliente) return;
    colsInitRef.current = cliente;
    const available = new Set(allDisplayKeys);
    // Columnas guardadas: las que ya no existen se descartan y las nuevas se suman al final.
    const reconcile = (savedList: string[]) => [
      ...savedList.filter((k) => available.has(k)),
      ...allDisplayKeys.filter((k) => !savedList.includes(k)),
    ];
    try {
      const saved = localStorage.getItem(STORAGE_KEY(cliente));
      // Restore the user's persisted column layout for the selected client.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setVisibleCols(saved ? reconcile(JSON.parse(saved) as string[]) : [...allDisplayKeys]);
    } catch {
      setVisibleCols([...allDisplayKeys]);
    }
    setColSaveState("");
    // Lo guardado para el usuario (con "Guardar") manda sobre lo del navegador.
    const requested = cliente;
    fetch(`/api/columnas?view=${encodeURIComponent(`egresos:${cliente}`)}`)
      .then((response) => (response.ok ? response.json() : null))
      .then((data: { columns?: string[] | null } | null) => {
        if (data?.columns?.length && clienteRef.current === requested) setVisibleCols(reconcile(data.columns));
      })
      .catch(() => undefined);
  }, [cliente, allDisplayKeys]);

  useEffect(() => {
    if (visibleCols.length === 0) return;
    try { localStorage.setItem(STORAGE_KEY(clienteRef.current), JSON.stringify(visibleCols)); } catch { /* Storage is optional. */ }
    // Un cambio hecho por el usuario también se guarda para su usuario, un segundo después.
    if (!colsDirty.current) return;
    colsDirty.current = false;
    const timer = setTimeout(() => void saveCols(visibleCols, clienteRef.current), 1000);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- saveCols recibe todo por parámetro.
  }, [visibleCols]);

  const hasFilter = !!(desde || hasta || tipoFilter.size > 0 || search.trim());

  const applyFilters = useCallback((source: FlatRow[]) => {
    const q = search.trim().toLowerCase();
    return source
      .filter((r) => {
        if (tipoFilter.size > 0 && !tipoFilter.has(r.tipo)) return false;
        // Por fecha de carga ya filtra el servidor; con una búsqueda se busca en todas las fechas.
        const byDate = dateBy === "operacion" && !batch && q.length < 3;
        if (byDate && desde && r.fecha && r.fecha < desde) return false;
        if (byDate && hasta && r.fecha && r.fecha > hasta) return false;
        if (q && ![r.fecha, r.codigo, r.desc, r.cant, ...Object.values(r.raw)].some((v) => v.toLowerCase().includes(q))) return false;
        return true;
      })
      .sort((a, b) => {
        let cmp = 0;
        if      (sortCol === "fecha" || dateParts.has(sortCol)) cmp = a.fecha.localeCompare(b.fecha);
        else if (sortCol === "cliente") cmp = a.cliente.localeCompare(b.cliente);
        else if (sortCol === "tipo")   cmp = a.tipo.localeCompare(b.tipo);
        else if (sortCol === "codigo") cmp = a.codigo.localeCompare(b.codigo);
        else if (sortCol === "desc")   cmp = a.desc.localeCompare(b.desc);
        else if (sortCol === "cant")   cmp = (Number(a.cant) || 0) - (Number(b.cant) || 0);
        else {
          const av = a.raw[sortCol] ?? "";
          const bv = b.raw[sortCol] ?? "";
          const an = Number(av); const bn = Number(bv);
          cmp = (!isNaN(an) && !isNaN(bn)) ? an - bn : av.localeCompare(bv);
        }
        return sortDir === "asc" ? cmp : -cmp;
      });
  }, [tipoFilter, desde, hasta, dateBy, batch, search, sortCol, sortDir, dateParts]);

  const filtered = useMemo(() => (hasFilter ? applyFilters(allFlat) : []), [hasFilter, applyFilters, allFlat]);
  // Se dibujan de a EGRESS_PAGE filas: con miles de filas juntas la página se ponía lenta.
  const [page, setPage] = useState(0);
  const [pageOf, setPageOf] = useState(filtered);
  if (pageOf !== filtered) { setPageOf(filtered); setPage(0); } // filtros nuevos: vuelve a la primera página
  const pageCount = Math.max(1, Math.ceil(filtered.length / EGRESS_PAGE));
  const pageRows = filtered.slice(page * EGRESS_PAGE, (page + 1) * EGRESS_PAGE);

  // "billing": el formato de la planilla de facturación del cliente, solo con los canjes.
  async function exportHistory(format: "full" | "billing" = "full") {
    setExporting(true);
    setExportError("");
    try {
      // Con filas tildadas se exportan solo esas; si no, todo el rango (se vuelve a pedir al servidor porque la
      // grilla carga como máximo 5.000 filas).
      let filteredRows: FlatRow[] = selectedRows;
      if (selectedRows.length === 0) {
        const query = new URLSearchParams({ client: cliente, from: rangeFrom, to: rangeTo, by: dateBy, limit: String(EGRESS_EXPORT_MAX_ROWS), export: "1" });
        if (batch) query.set("batch", batch);
        if (search.trim().length >= 3) query.set("q", search.trim());
        const response = await fetch(`/api/local-db/egresos?${query}`);
        const data = (await response.json()) as { rows?: Record<string, unknown>[]; message?: string };
        if (!response.ok) throw new Error(data.message || "No se pudo leer el historial de egresos.");
        filteredRows = applyFilters(flatten(excelRowsToLotes(data.rows ?? [], cliente)));
      }
      const rows = format === "billing" ? filteredRows.filter((row) => row.tipo === "CANJE") : filteredRows;
      if (rows.length === 0) throw new Error(format === "billing" ? "No hay canjes para exportar con estos filtros." : "No hay filas para exportar con estos filtros.");
      const exportRows = rows.map((row) => ({ ...row, tipoLabel: TIPO_LABELS[row.tipo] }));
      const sheetData = format === "billing"
        ? billingExportSheet(cliente, exportRows) ?? []
        : egressExportSheet(
            exportRows,
            // Todas las columnas del archivo: primero las visibles en su orden, después las ocultas.
            [...visibleCols, ...allDisplayKeys.filter((key) => !visibleCols.includes(key))].map((key) => ({ key, label: colLabel(key) })),
          );
      const XLSX = await import("xlsx");
      const workbook = XLSX.utils.book_new();
      const sheet = XLSX.utils.aoa_to_sheet(sheetData);
      // Importes con decimales (Amount de Amex, por ejemplo): con separador de miles y hasta 4 decimales, como en
      // la pantalla. Excel en español los muestra 64.590,889.
      for (const [address, cell] of Object.entries(sheet)) {
        if (!address.startsWith("!") && cell.t === "n" && !Number.isInteger(cell.v)) cell.z = "#,##0.####";
      }
      XLSX.utils.book_append_sheet(workbook, sheet, "Egresos");
      const buffer = XLSX.write(workbook, { bookType: "xlsx", type: "array" }) as ArrayBuffer;
      const url = URL.createObjectURL(new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = format === "billing" ? billingExportFileName(cliente, rangeFrom, rangeTo) : egressExportFileName(cliente, rangeFrom, rangeTo);
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      setExportError(error instanceof Error ? error.message : "No se pudo exportar el historial.");
    } finally {
      setExporting(false);
    }
  }

  const allSelected = filtered.length > 0 && filtered.every((r) => selected.has(r.key));
  function toggleAll() {
    if (allSelected) setSelected((s) => { const n = new Map(s); filtered.forEach((r) => n.delete(r.key)); return n; });
    else             setSelected((s) => { const n = new Map(s); filtered.forEach((r) => n.set(r.key, r)); return n; });
  }
  function toggleRow(row: FlatRow) { setSelected((s) => { const n = new Map(s); if (n.has(row.key)) n.delete(row.key); else n.set(row.key, row); return n; }); }
  function toggleSort(col: string) {
    if (sortCol === col) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else { setSortCol(col); setSortDir("desc"); }
  }

  function addCol(k: string)    { colsDirty.current = true; setVisibleCols((p) => [...p, k]); }
  function removeCol(k: string) {
    if (k === "cliente") return;
    colsDirty.current = true;
    setVisibleCols((p) => p.filter((c) => c !== k));
  }
  // Mueve la columna arrastrada al lugar de otra (desde el encabezado de la tabla o la lista de columnas).
  function moveColTo(k: string, target: string) {
    if (k === target) return;
    colsDirty.current = true;
    setVisibleCols((p) => {
      const from = p.indexOf(k);
      const to = p.indexOf(target);
      if (from < 0 || to < 0) return p;
      const n = [...p];
      n.splice(from, 1);
      n.splice(to, 0, k);
      return n;
    });
  }

  async function saveCols(columns = visibleCols, client = cliente) {
    setColSaveState("saving");
    try {
      const response = await fetch("/api/columnas", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ view: `egresos:${client}`, columns }),
      });
      setColSaveState(response.ok ? "saved" : "error");
    } catch {
      setColSaveState("error");
    }
  }

  function moveCol(k: string, dir: -1 | 1) {
    colsDirty.current = true;
    setVisibleCols((p) => {
      const i = p.indexOf(k);
      if (i < 0) return p;
      const n = [...p];
      n.splice(i, 1);
      n.splice(Math.max(0, Math.min(p.length - 1, i + dir)), 0, k);
      return n;
    });
  }

  // Las tildadas, con sus datos al día si la fila sigue cargada (por si se editó después de tildarla).
  const currentByKey = useMemo(() => new Map(allFlat.map((r) => [r.key, r])), [allFlat]);
  const selectedRows = useMemo(() => [...selected.values()].map((r) => currentByKey.get(r.key) ?? r), [selected, currentByKey]);
  const visibleKeys = useMemo(() => new Set(filtered.map((r) => r.key)), [filtered]);
  const hiddenSelected = selectedRows.filter((r) => !visibleKeys.has(r.key)).length;

  const thS = "border-b border-[#dbe4ef] px-3 py-3 text-[11px] font-bold uppercase tracking-wide text-[#334b6b] whitespace-nowrap";
  function SortTh({ col, label }: { col: string; label: string }) {
    const a = sortCol === col;
    return (
      <th onClick={() => toggleSort(col)}
        draggable
        onDragStart={() => { draggedCol.current = col; }}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => { e.preventDefault(); if (draggedCol.current) moveColTo(draggedCol.current, col); draggedCol.current = null; }}
        title="Clic para ordenar · arrastrá para mover la columna"
        className={`${thS} cursor-pointer select-none hover:text-[#0b5bbb]`}>
        {label} {a ? (sortDir === "asc" ? "↑" : "↓") : <span className="opacity-30">↕</span>}
      </th>
    );
  }

  return (
    <section className="card overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-[#dbe4ef] bg-white px-5 py-4">
        <div>
          <div className="text-sm font-black text-[#10233f]">Historial de egresos</div>
          <div className="mt-0.5 text-[11px] text-[#5a6a82]">{cliente} · {allFlat.length.toLocaleString()} filas totales</div>
        </div>
      </div>

      {/* Filters: fechas → tipo → búsqueda */}
      <div className="flex flex-wrap items-end gap-3 border-b border-[#dbe4ef] bg-[#f8fafd] px-5 py-4">
        <label className="text-xs">Fechas rápidas
          <select aria-label="Fechas relativas" defaultValue="" className="ml-2 h-9 rounded-lg border border-[#dbe4ef] bg-white px-2" onChange={e => {
            if (!e.target.value) return;
            const range = relativeDates(e.target.value as RelativeDateRange); setDesde(range.from); setHasta(range.to);
            e.target.value = "";
          }}>
            <option value="">Personalizado</option><option value="today">Hoy</option><option value="yesterday">Ayer</option>
            <option value="7days">Últimos 7 días</option><option value="30days">Últimos 30 días</option>
            <option value="month">Este mes</option><option value="lastMonth">Mes anterior</option>
          </select>
        </label>
        {batch && (
          <div className="flex h-9 items-center gap-1.5 rounded-lg border border-[#0b5bbb] bg-[#edf4fc] px-2 text-xs font-bold text-[#0b5bbb]" title="Elegida arriba, en Inactivar archivo o rango de fechas">
            Subida: {batchLabel}
            <button type="button" onClick={onClearBatch} aria-label="Quitar filtro de subida" title="Quitar"
              className="grid h-5 w-5 place-items-center rounded hover:bg-white"><X size={12} /></button>
          </div>
        )}
        {/* Date range */}
        <div className={`flex items-center gap-2 ${cargadoEl || batch ? "opacity-40" : ""}`} title={cargadoEl || batch ? "Con una subida o un día de carga elegido no se usan estas fechas" : undefined}>
          <label className={`${L} flex items-center gap-1.5`}>
            Desde
            <input type="date" value={desde} onChange={(e) => setDesde(e.target.value)}
              className="h-9 rounded-lg border border-[#dbe4ef] bg-white px-2 text-xs normal-case outline-none focus:border-[#0b5bbb]" />
          </label>
          <span className="text-[11px] text-[#5a6a82]">—</span>
          <label className={`${L} flex items-center gap-1.5`}>
            Hasta
            <input type="date" value={hasta} onChange={(e) => setHasta(e.target.value)}
              className="h-9 rounded-lg border border-[#dbe4ef] bg-white px-2 text-xs normal-case outline-none focus:border-[#0b5bbb]" />
          </label>
        </div>

        {/* Día de carga en la plataforma */}
        <label className={`${L} flex items-center gap-1.5`} title="Todo lo que se cargó en la plataforma ese día, sea cual sea la fecha del egreso">
          Cargado el
          <input type="date" value={cargadoEl} max={TODAY} onChange={(e) => setCargadoEl(e.target.value)} aria-label="Cargado el"
            className={`h-9 rounded-lg border bg-white px-2 text-xs normal-case outline-none focus:border-[#0b5bbb] ${cargadoEl ? "border-[#0b5bbb]" : "border-[#dbe4ef]"}`} />
          {cargadoEl && (
            <button type="button" onClick={() => setCargadoEl("")} aria-label="Quitar día de carga" title="Quitar"
              className="grid h-6 w-6 place-items-center rounded text-[#5a6a82] hover:bg-[#edf4fc] hover:text-[#10233f]"><X size={12} /></button>
          )}
        </label>

        {/* Tipo multi-select */}
        <TipoFilterDropdown selected={tipoFilter} onChange={setTipoFilter} />

        {/* Free-text search */}
        <input value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Buscar egresos"
          placeholder="Buscar en todo el historial y todas las fechas: código, certificado, pedido, nombre…"
          className="h-9 min-w-[220px] flex-1 rounded-lg border border-[#dbe4ef] bg-white px-3 text-xs outline-none focus:border-[#0b5bbb]" />

        <div className="ml-auto text-[11px] text-[#5a6a82]">
          {hasFilter ? <>{filtered.length.toLocaleString()} filas</> : <span className="italic opacity-60">sin filtros</span>}
        </div>
      </div>

      {/* Action bar */}
      <div className="flex items-center gap-2 border-b border-[#dbe4ef] bg-white px-5 py-2">
        {selectedRows.length > 0 && (
          <button type="button" onClick={() => setDeleteTarget(selectedRows)}
            className="flex items-center gap-1.5 rounded-md border border-[#f0cfcc] bg-white px-2.5 py-1.5 text-[11px] font-black text-[#b7433f] hover:bg-[#fff0ef]">
            <Trash2 size={11} /> Inactivar {selectedRows.length} {selectedRows.length === 1 ? "fila" : "filas"}
          </button>
        )}
        {selectedRows.length > 0 && (
          <span className="flex items-center gap-1.5 text-[11px] text-[#334b6b]">
            <strong>{selectedRows.length.toLocaleString("es-AR")} {selectedRows.length === 1 ? "tildada" : "tildadas"}</strong>
            {hiddenSelected > 0 && <span className="text-[#5a6a82]">({hiddenSelected.toLocaleString("es-AR")} fuera de esta búsqueda)</span>}
            <button type="button" onClick={() => setSelected(new Map())} className="font-bold text-[#0b5bbb] hover:underline">Destildar todo</button>
          </span>
        )}
        {exportError && <span role="alert" className="ml-auto text-[11px] font-bold text-[#b7433f]">{exportError}</span>}
        <button type="button" disabled={exporting || (selectedRows.length === 0 && (!desde || !hasta))} onClick={() => void exportHistory()}
          title={selectedRows.length > 0 ? "Descarga en Excel solo las filas tildadas, con todas las columnas del archivo" : "Descarga en Excel las filas de las fechas y filtros elegidos, con todas las columnas del archivo"}
          className={`${exportError ? "" : "ml-auto "}flex items-center gap-1.5 rounded-md border border-[#dbe4ef] bg-white px-2.5 py-1.5 text-[11px] font-bold text-[#5a6a82] hover:border-[#0b5bbb] hover:text-[#0b5bbb] disabled:cursor-not-allowed disabled:opacity-50`}>
          <Download size={12} />
          {exporting ? "Exportando…" : selectedRows.length > 0 ? "Exportar tildadas" : "Exportar Excel"}
        </button>
        {hasBillingExport(cliente) && (
          <button type="button" disabled={exporting || (selectedRows.length === 0 && (!desde || !hasta))} onClick={() => void exportHistory("billing")}
            title={selectedRows.length > 0 ? "Descarga los canjes tildados con las columnas, los títulos y el orden de la planilla de facturación" : "Descarga los canjes de las fechas y filtros elegidos con las columnas, los títulos y el orden de la planilla de facturación"}
            className="flex items-center gap-1.5 rounded-md border border-[#dbe4ef] bg-white px-2.5 py-1.5 text-[11px] font-bold text-[#5a6a82] hover:border-[#0b5bbb] hover:text-[#0b5bbb] disabled:cursor-not-allowed disabled:opacity-50">
            <Download size={12} />
            {selectedRows.length > 0 ? "Facturar tildadas" : "Exportar para facturar"}
          </button>
        )}
        <div className="relative" ref={colPickerRef}>
          <button type="button" onClick={() => setColPickerOpen((o) => !o)}
            className="flex items-center gap-1.5 rounded-md border border-[#dbe4ef] bg-white px-2.5 py-1.5 text-[11px] font-bold text-[#5a6a82] hover:border-[#0b5bbb] hover:text-[#0b5bbb]">
            <Columns3 size={12} />
            Columnas
            <span className={`rounded-full px-1.5 text-white text-[11px] font-black ${visibleCols.length > 0 ? "bg-[#0b5bbb]" : "bg-[#b0bec9]"}`}>{visibleCols.length}</span>
          </button>
          {colPickerOpen && (
            <ColPicker visibleCols={visibleCols} allKeys={allDisplayKeys}
              onAdd={addCol} onRemove={removeCol} onMove={moveCol} onMoveTo={moveColTo}
              onSave={() => void saveCols()} saveState={colSaveState}
              onClose={() => setColPickerOpen(false)} />
          )}
        </div>
      </div>

      {/* Table or empty state */}
      {!hasFilter ? (
        <div className="flex flex-col items-center justify-center gap-3 py-16 text-center">
          <Search size={36} className="text-[#c5d2e2]" aria-hidden />
          <div className="text-sm font-bold text-[#5a6a82]">Definí un filtro para ver los egresos</div>
          <div className="text-[11px] text-[#5a6a82]">Usá las fechas, el tipo de operación o la búsqueda libre.</div>
          {allFlat.length > 0 && <div className="text-[11px] text-[#5a6a82]">{allFlat.length.toLocaleString()} filas disponibles</div>}
        </div>
      ) : (
        <div className="max-h-[calc(100vh-400px)] min-h-[240px] overflow-auto overscroll-contain bg-white">
          <table className="w-full border-separate text-left text-[11px]" style={{ borderSpacing: 0 }}>
            <thead>
              <tr className="sticky top-0 z-10 bg-[#edf4fc]">
                <th className={`${thS} sticky left-0 z-20 w-8 bg-[#edf4fc]`}>
                  <input type="checkbox" checked={allSelected} onChange={toggleAll} aria-label="Seleccionar todas las filas filtradas" className="accent-[#0b5bbb]" />
                </th>
                <th className={`${thS} sticky left-8 z-20 w-16 bg-[#f8fafd]`}>Acciones</th>
                {visibleCols.map((k) => <SortTh key={k} col={k} label={colLabel(k)} />)}
              </tr>
            </thead>
            <tbody>
              {pageRows.map((row) => (
                <tr key={row.key} className={selected.has(row.key) ? "bg-[#edf4fc]" : "hover:bg-[#f8fafd]"}>
                  <td className="sticky left-0 z-10 border-b border-[#e1e8f1] bg-inherit px-3 py-2">
                    <input type="checkbox" checked={selected.has(row.key)} onChange={() => toggleRow(row)} aria-label="Seleccionar fila" className="accent-[#0b5bbb]" />
                  </td>
                  <td className="sticky left-8 z-10 border-b border-[#e1e8f1] bg-inherit px-2 py-2">
                    <div className="flex items-center gap-1">
                      <button type="button" onClick={() => setEditTarget(row)}
                        className="grid h-6 w-6 place-items-center rounded border border-[#dbe4ef] text-[#0b5bbb] hover:bg-[#edf4fc]" title="Editar">
                        <Pencil size={11} />
                      </button>
                      {row.tipo === "CANJE" && egressIdOf(row) && (
                        <button type="button" onClick={() => setChangeTarget(row)}
                          className="grid h-6 w-6 place-items-center rounded border border-[#dbe4ef] text-[#0b5bbb] hover:bg-[#edf4fc]" title="Cambiar producto">
                          <ArrowRightLeft size={11} />
                        </button>
                      )}
                      <button type="button" onClick={() => setDeleteTarget([row])}
                        className="grid h-6 w-6 place-items-center rounded border border-[#f0cfcc] text-[#b7433f] hover:bg-[#fff0ef]" title="Inactivar">
                        <Trash2 size={11} />
                      </button>
                    </div>
                  </td>
                  {visibleCols.map((k) => {
                    const td = "border-b border-[#e1e8f1] px-3 py-2";
                    if (k === "tipo") return (
                      <td key={k} className={td}>
                        <span className={`rounded-md px-2 py-0.5 text-[11px] font-black ${TIPO_COLORS[row.tipo]}`}>{TIPO_LABELS[row.tipo]}</span>
                      </td>
                    );
                    if (k === "cliente") return <td key={k} className={`${td} font-bold text-[#10233f]`}>{row.cliente}</td>;
                    if (k === "codigo") return <td key={k} className={`${td} font-mono text-xs`}>{row.codigo || "—"}</td>;
                    if (k === "desc")   return <td key={k} className={`${td} max-w-[200px] truncate text-[#425979]`} title={row.desc}>{row.desc || "—"}</td>;
                    if (k === "cant")   return <td key={k} className={`${td} text-right tabular-nums font-semibold`}>{row.cant || "—"}</td>;
                    const value = rawCellValue(row.raw, k);
                    return <td key={k} className={`${td} max-w-[140px] truncate text-[#425979]`} title={value}>{value || "—"}</td>;
                  })}
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={2 + visibleCols.length} className="px-4 py-12 text-center text-[11px] text-[#5a6a82]">
                    Sin filas para los filtros seleccionados.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3 border-t border-[#dbe4ef] bg-[#f8fafd] px-5 py-3 text-[11px] text-[#5a6a82]">
        <span>
          {!hasFilter
            ? `${allFlat.length.toLocaleString()} filas disponibles. Aplicá un filtro para verlas.`
            : pageCount > 1
              ? `Filas ${(page * EGRESS_PAGE + 1).toLocaleString()}–${Math.min(filtered.length, (page + 1) * EGRESS_PAGE).toLocaleString()} de ${filtered.length.toLocaleString()} (${allFlat.length.toLocaleString()} en total).`
              : `Mostrando ${filtered.length.toLocaleString()} de ${allFlat.length.toLocaleString()} filas.`}
        </span>
        {hasFilter && pageCount > 1 && (
          <div className="ml-auto flex items-center gap-1.5">
            <button type="button" disabled={page === 0} onClick={() => setPage((p) => p - 1)}
              className="flex h-8 items-center gap-1 rounded-md border border-[#dbe4ef] bg-white px-2.5 font-bold text-[#334b6b] hover:border-[#0b5bbb] hover:text-[#0b5bbb] disabled:cursor-not-allowed disabled:opacity-40">
              <ChevronLeft size={13} /> Anterior
            </button>
            <span className="px-1 font-bold text-[#334b6b]">Página {page + 1} de {pageCount}</span>
            <button type="button" disabled={page >= pageCount - 1} onClick={() => setPage((p) => p + 1)}
              className="flex h-8 items-center gap-1 rounded-md border border-[#dbe4ef] bg-white px-2.5 font-bold text-[#334b6b] hover:border-[#0b5bbb] hover:text-[#0b5bbb] disabled:cursor-not-allowed disabled:opacity-40">
              Siguiente <ChevronRight size={13} />
            </button>
          </div>
        )}
      </div>

      {/* Delete confirm */}
      {deleteTarget !== null && (
        <Modal title={`Inactivar ${deleteTarget.length} ${deleteTarget.length === 1 ? "fila" : "filas"}`} onClose={() => setDeleteTarget(null)}>
          <p className="text-[12px] text-[#5a6a82]">Los egresos dejarán de estar activos y de contar en Stock. Se conserva el respaldo original.</p>
          <div className="mt-3 max-h-48 overflow-auto rounded-xl border border-[#dbe4ef] bg-[#f8fafd] p-3 text-[11px]">
            {deleteTarget.map((r) => (
              <div key={r.key} className="py-0.5">
                <span className={`mr-2 rounded px-1.5 py-0.5 text-[11px] font-black ${TIPO_COLORS[r.tipo]}`}>{TIPO_LABELS[r.tipo]}</span>
                {(() => { const [a,m,d] = r.fecha.split("-"); return `${d}/${m}/${a.slice(2)}`; })()} · <span className="font-mono">{r.codigo}</span> · {r.desc}
              </div>
            ))}
          </div>
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setDeleteTarget(null)}>Cancelar</Button>
            <Button onClick={() => {
              onDeleteRows(deleteTarget.map((r) => ({ loteId: r.loteId, rowIdx: r.rowIdx })));
              setSelected((s) => { const n = new Map(s); deleteTarget.forEach((r) => n.delete(r.key)); return n; });
              setDeleteTarget(null);
            }} className="bg-[#b7433f] hover:bg-[#922e2b] focus:ring-[#f5d4d4]">
              <Trash2 size={15} /> Inactivar
            </Button>
          </div>
        </Modal>
      )}

      {/* Cambio de producto de un canje */}
      {changeTarget !== null && egressIdOf(changeTarget) && (
        <EgressProductChangeModal
          egressId={egressIdOf(changeTarget)!}
          client={changeTarget.cliente}
          clientCode={changeTarget.codigo}
          product={changeTarget.desc}
          quantity={Number(changeTarget.cant) || 0}
          onClose={() => setChangeTarget(null)}
          onChanged={(message) => { setChangeTarget(null); onProductChanged(message); }}
        />
      )}

      {/* Edit modal */}
      {editTarget !== null && (
        <Modal title="Editar registro" onClose={() => setEditTarget(null)} maxW="max-w-2xl">
          <EditForm
            fila={editTarget.raw} tipo={editTarget.tipo}
            configs={configs}
            cliente={lotes.find((l) => l.id === editTarget.loteId)?.cliente ?? ""}
            onSave={(f) => { onUpdateRow(editTarget.loteId, editTarget.rowIdx, f); setEditTarget(null); }}
            onCancel={() => setEditTarget(null)}
          />
        </Modal>
      )}
    </section>
  );
}

function EditForm({ fila, tipo, configs, cliente, onSave, onCancel }: {
  fila: Fila; tipo: TipoEgreso; configs: ClienteConfig[]; cliente: string;
  onSave: (f: Fila) => void; onCancel: () => void;
}) {
  const cfg     = configs.find((c) => c.nombre === cliente) ?? configs[0];
  const display = deriveDisplay(fila, cfg);
  const [data, setData] = useState<Fila>({
    ...fila,
    ...(tipo === "CANJE" ? {} : {
      fecha: display.fecha,
      codigo_cliente: display.codigo,
      producto: display.desc,
      cantidad: display.cant,
      destino: fila.Destino ?? fila.destino ?? "",
      comentarios: fila.Comentario ?? fila.comentarios ?? "",
    }),
  });
  const colDefs = tipo === "CANJE"
    ? cfg.canje.columnas.map((c) => ({ key: c, label: c }))
    : (STD_COLS[tipo as Exclude<TipoEgreso, "CANJE">] ?? []);
  return (
    <>
      <div className="grid max-h-[60vh] gap-3 overflow-auto sm:grid-cols-2">
        {colDefs.map((c) => (
          <label key={c.key} className={L}>
            {c.label}
            <input
              type={"type" in c && (c as ColDef).type === "date" ? "date" : "type" in c && (c as ColDef).type === "number" ? "number" : "text"}
              value={data[c.key] ?? ""}
              onChange={(e) => setData((d) => ({ ...d, [c.key]: e.target.value }))}
              className={`mt-1 ${I}`}
            />
          </label>
        ))}
      </div>
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="secondary" onClick={onCancel}>Cancelar</Button>
        <Button onClick={() => onSave(data)}><Check size={15} /> Guardar cambios</Button>
      </div>
    </>
  );
}

// ── EgressWorkspace ───────────────────────────────────────────────────────────

export function EgressWorkspace() {
  const latestLoad = useRef(0);
  const [batches, setBatches] = useState<EgressBatchOption[]>([]);
  const [historyRange, setHistoryRange] = useState<{ from: string; to: string; by: "operacion" | "carga" }>({ from: HISTORY_DEFAULT_START, to: TODAY, by: "operacion" });
  const onRangeChange = useCallback((from: string, to: string, by: "operacion" | "carga") => {
    setHistoryRange(current => current.from === from && current.to === to && current.by === by ? current : { from, to, by });
  }, []);
  const [historySearch, setHistorySearch] = useState("");
  // Subida elegida en Inactivar: filtra el historial (vale solo para el cliente en que se eligió).
  const [historyBatch, setHistoryBatch] = useState({ client: "", id: "" });
  const [configs, setConfigs] = useState<ClienteConfig[]>(INITIAL_CONFIGS);
  const [lotes,   setLotes]   = useState<Lote[]>([]);
  const [cliente, setCliente] = useState(INITIAL_CONFIGS[0].nombre);
  const [view,    setView]    = useState<"list" | "ops" | "canje" | "config">("list");
  const [status,  setStatus]  = useState("Leyendo egresos desde PostgreSQL...");
  const [saving,  setSaving]  = useState(false);
  const [validCodesByClient, setValidCodesByClient] = useState<Record<string, string[]>>({});
  const [inactiveCodesByClient, setInactiveCodesByClient] = useState<Record<string, string[]>>({});
  const [productByCodeByClient, setProductByCodeByClient] = useState<Record<string, Record<string, string>>>({});
  const onSearchChange = useCallback((search: string) => {
    setHistorySearch(search);
    if (search) setStatus(`Buscando "${search}" en todo el historial...`);
  }, []);
  const clientScope = useClientScope();

  // Quien ve solo algunos clientes elige entre los suyos; los datos no se piden hasta saber cuáles son.
  useEffect(() => {
    if (!clientScope.loaded || clientScope.scope === null) return;
    const allowed = INITIAL_CONFIGS.filter((c) => inClientScope(clientScope.scope, c.nombre));
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setConfigs((current) => current.filter((c) => allowed.some((a) => a.nombre === c.nombre)));
    setCliente((current) => (allowed.some((a) => a.nombre === current) ? current : allowed[0]?.nombre ?? ""));
    if (allowed.length === 0) setStatus("No tenés clientes asignados. Pedile a un administrador que te los asigne en Permisos.");
  }, [clientScope.loaded, clientScope.scope]);

  const cfg          = configs.find((c) => c.nombre === cliente) ?? configs[0];
  const clienteLotes = lotes.filter((l) => l.cliente === cliente);
  const activeBatch = historyBatch.client === cliente ? historyBatch.id : "";

  const loadEgresses = useCallback(async (selectedClient: string) => {
    const loadId = ++latestLoad.current;
    const query = new URLSearchParams({ client: selectedClient, limit: "5000", ...historyRange });
    if (historyBatch.client === selectedClient && historyBatch.id) query.set("batch", historyBatch.id);
    if (historySearch) query.set("q", historySearch);
    const response = await fetch(`/api/local-db/egresos?${query}`);
    const data = (await response.json()) as {
      rows?: Record<string, unknown>[];
      batches?: EgressBatchOption[];
      summary?: Array<{ client: string; rows: number }>;
      searchFull?: boolean;
      message?: string;
    };
    if (!response.ok) throw new Error(data.message || "No se pudo leer la base de egresos.");
    if (loadId !== latestLoad.current) return;
    setBatches(data.batches ?? []);
    const excelLotes = excelRowsToLotes(data.rows ?? [], selectedClient);
    const totalRows = data.summary?.find((item) => item.client === selectedClient)?.rows;
    setLotes((current) => [
      ...excelLotes,
      ...current.filter((lote) => lote.cliente !== selectedClient),
    ]);
    setStatus(
      historySearch
        ? `${excelLotes.length.toLocaleString()} egresos de ${selectedClient} con "${historySearch}"${data.searchFull ? " (los más nuevos; hay más, acotá la búsqueda)" : ""}.`
        : totalRows && totalRows > excelLotes.length
        ? `${excelLotes.length.toLocaleString()} egresos recientes cargados de ${totalRows.toLocaleString()} filas en PostgreSQL.`
        : `${excelLotes.length.toLocaleString()} egresos de ${selectedClient} cargados.`,
    );
  }, [historyRange, historySearch, historyBatch]);

  useEffect(() => {
    if (!clientScope.loaded || !cliente) return;
    // The async loader synchronizes the UI with the canonical egress table.
    void loadEgresses(cliente).catch((error: unknown) => {
      setStatus(error instanceof Error ? error.message : "No se pudo leer la base de egresos.");
    });
  }, [cliente, loadEgresses, clientScope.loaded]);

  useEffect(() => {
    fetch("/api/local-db/egress-profiles")
      .then(async (response) => {
        const data = await response.json() as {
          profiles?: Array<{
            client: string;
            headerRow: number;
            columns: string[];
            mapping: Record<string, string[]>;
          }>;
          message?: string;
        };
        if (!response.ok) throw new Error(data.message || "No se pudieron cargar los perfiles de egresos.");
        const next = (data.profiles ?? []).map((profile): ClienteConfig => ({
          nombre: profile.client,
          configurado: true,
          canje: {
            columnas: profile.columns,
            filaInicio: profile.headerRow,
            mapping: profileMapping(profile.columns, profile.mapping),
          },
        }));
        if (next.length) setConfigs(next);
      })
      .catch((error: unknown) => setStatus(error instanceof Error ? error.message : "No se pudieron cargar los perfiles."));
  }, []);

  useEffect(() => {
    Promise.all([
      fetch("/api/lookups?kind=client-codes").then((response) => response.json()),
      fetch("/api/lookups?kind=products&includeInactive=true").then((response) => response.json()).catch(() => ({})),
    ])
      .then(([data, productData]: [
        { mappings?: Array<{ client: string; clientCode: string; uniqueCode: string; active: boolean }> },
        { products?: Array<{ code: string; name: string }> },
      ]) => {
        const names = new Map((productData.products ?? []).map((product) => [product.code.trim().toLowerCase(), product.name]));
        const grouped: Record<string, string[]> = {};
        const inactive: Record<string, string[]> = {};
        const products: Record<string, Record<string, string>> = {};
        for (const mapping of data.mappings ?? []) {
          if (!mapping.clientCode) continue;
          const code = mapping.clientCode.toLowerCase();
          if (!mapping.active) {
            inactive[mapping.client] = [...(inactive[mapping.client] ?? []), code];
            continue;
          }
          grouped[mapping.client] = [...(grouped[mapping.client] ?? []), code];
          const name = names.get(mapping.uniqueCode?.trim().toLowerCase() ?? "");
          if (name) (products[mapping.client] ??= {})[code] = name;
        }
        setValidCodesByClient(grouped);
        setInactiveCodesByClient(inactive);
        setProductByCodeByClient(products);
      })
      .catch(() => undefined);
  }, []);

  const activeCodeSet = useMemo(() => new Set(validCodesByClient[cliente] ?? []), [validCodesByClient, cliente]);
  // Para reconocer de qué cliente es un Excel cuentan también los códigos no vigentes.
  const knownCodesByClient = useMemo(() => {
    const merged: Record<string, string[]> = {};
    for (const source of [validCodesByClient, inactiveCodesByClient])
      for (const [client, codes] of Object.entries(source)) merged[client] = [...(merged[client] ?? []), ...codes];
    return merged;
  }, [validCodesByClient, inactiveCodesByClient]);
  const inactiveCodeSet = useMemo(() => new Set(inactiveCodesByClient[cliente] ?? []), [inactiveCodesByClient, cliente]);

  async function addLote(data: Omit<Lote, "id">) {
    setSaving(true);
    setStatus(`Guardando egresos de ${data.cliente}...`);
    try {
      const response = await fetch("/api/local-db/egresos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client: data.cliente,
          records: data.filas.map((fila) => toExcelRecord(fila, data.tipo, cfg)),
          source: data.source ?? { type: "MANUAL" },
        }),
      });
      const result = (await response.json()) as { message?: string };
      if (!response.ok) throw new Error(result.message || "No se pudo guardar en PostgreSQL.");
      await loadEgresses(data.cliente);
      setStatus(result.message || "Egresos guardados.");
      setView("list");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "No se pudieron guardar los egresos.");
    } finally {
      setSaving(false);
    }
  }

  async function deleteRows(targets: { loteId: string; rowIdx: number }[]) {
    const excelRowIndexes = targets
      .map((target) => lotes.find((lote) => lote.id === target.loteId)?.excelRowIndex)
      .filter((rowIndex): rowIndex is number => rowIndex !== undefined);
    if (excelRowIndexes.length > 0) {
      const targetClient = lotes.find((lote) => lote.id === targets[0]?.loteId)?.cliente ?? cliente;
      setSaving(true);
      setStatus("Inactivando egresos de PostgreSQL...");
      try {
        const response = await fetch("/api/local-db/egresos", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ client: targetClient, rowIndexes: excelRowIndexes }),
        });
        const result = (await response.json()) as { message?: string };
        if (!response.ok) throw new Error(result.message || "No se pudo inactivar egresos.");
        await loadEgresses(targetClient);
        setStatus(result.message || "Egresos inactivados.");
      } catch (error) {
        setStatus(error instanceof Error ? error.message : "No se pudo inactivar egresos.");
      } finally {
        setSaving(false);
      }
      return;
    }

    const byLote = new Map<string, Set<number>>();
    targets.forEach(({ loteId, rowIdx }) => {
      if (!byLote.has(loteId)) byLote.set(loteId, new Set());
      byLote.get(loteId)!.add(rowIdx);
    });
    setLotes((prev) =>
      prev
        .map((l) => {
          const idx = byLote.get(l.id);
          if (!idx) return l;
          return { ...l, filas: l.filas.filter((_, i) => !idx.has(i)) };
        })
        .filter((l) => l.filas.length > 0)
    );
  }

  async function updateRow(loteId: string, rowIdx: number, fila: Fila) {
    const lote = lotes.find((item) => item.id === loteId);
    if (lote?.excelRowIndex !== undefined) {
      setSaving(true);
      setStatus("Actualizando egreso en PostgreSQL...");
      try {
        const response = await fetch("/api/local-db/egresos", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            client: lote.cliente,
            rowIndex: lote.excelRowIndex,
            values: toExcelRecord(fila, lote.tipo, cfg),
          }),
        });
        const result = (await response.json()) as { message?: string };
        if (!response.ok) throw new Error(result.message || "No se pudo actualizar el Excel.");
        await loadEgresses(lote.cliente);
        setStatus(result.message || "Egreso actualizado en PostgreSQL.");
      } catch (error) {
        setStatus(error instanceof Error ? error.message : "No se pudo actualizar el Excel.");
      } finally {
        setSaving(false);
      }
      return;
    }
    setLotes((prev) => prev.map((l) =>
      l.id !== loteId ? l : { ...l, filas: l.filas.map((f, i) => (i === rowIdx ? fila : f)) }
    ));
  }

  function changeCliente(c: string) { setCliente(c); setView("list"); }

  async function saveConfig(config: ClienteConfig) {
    setConfigs((current) => current.map((item) => item.nombre === config.nombre ? config : item));
    setStatus(`Guardando configuración de ${config.nombre}...`);
    const mapping = config.canje.mapping;
    try {
      const response = await fetch("/api/local-db/egress-profiles", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client: config.nombre,
          columns: config.canje.columnas,
          headerRow: config.canje.filaInicio,
          mapping: {
            dateDay: mapping.fechaDia ? [mapping.fechaDia] : [],
            dateMonth: mapping.fechaMes ? [mapping.fechaMes] : [],
            dateYear: mapping.fechaAno ? [mapping.fechaAno] : [],
            date: [...(mapping.fecha ? [mapping.fecha] : []), "Fecha", "Fecha Canje", "Fecha pedido", "Fecha canje"],
            clientCode: mapping.codigo ? [mapping.codigo] : [],
            product: mapping.desc ? [mapping.desc] : [],
            quantity: mapping.cant ? [mapping.cant] : [],
            destination: ["Destino", "Provincia"],
            comments: ["Comentario", "Comentarios", "Observaciones"],
            operation: ["Operación", "Operacion", "Tipo de operacion"],
          },
        }),
      });
      const result = await response.json() as { message?: string };
      if (!response.ok) throw new Error(result.message || "No se pudo guardar la configuración.");
      setStatus(result.message || "Configuración guardada.");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "No se pudo guardar la configuración.");
    }
  }

  return (
    <>
      <PageHeader title="Egresos" />

      {/* Client bar */}
      <div className="card mb-5 flex flex-wrap items-center gap-3 p-4">
        <span className="text-[11px] font-black uppercase tracking-wide text-[#5a6a82]">Cliente</span>
        <div className="relative">
          <select value={cliente} onChange={(e) => changeCliente(e.target.value)} aria-label="Cliente"
            className="h-10 appearance-none rounded-xl border border-[#dbe4ef] bg-white pl-4 pr-9 text-sm font-black text-[#10233f] outline-none focus:border-[#0b5bbb] focus:ring-2 focus:ring-[#e5eef9]">
            {configs.map((c) => <option key={c.nombre}>{c.nombre}</option>)}
          </select>
          <ChevronDown size={14} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[#5a6a82]" />
        </div>

        <button type="button" onClick={() => setView(view === "config" ? "list" : "config")}
          className={`flex h-10 items-center gap-2 rounded-xl border px-3 text-xs font-bold transition ${
            view === "config"
              ? "border-[#7c2dd4] bg-[#f0e8fd] text-[#7c2dd4]"
              : "border-[#dbe4ef] bg-[#f8fafd] text-[#5a6a82] hover:border-[#7c2dd4] hover:text-[#7c2dd4]"
          }`}>
          <Settings size={14} /> Configurar importación CANJE
        </button>

        {cfg.configurado
          ? <span className="rounded-full bg-[#e8fdf0] px-2 py-0.5 text-[11px] font-black text-[#15703c]">configurado</span>
          : <span className="rounded-full bg-[#fdf0e8] px-2 py-0.5 text-[11px] font-black text-[#c0520e]">sin configurar</span>}

        <span className="text-[11px] font-semibold text-[#5a6a82]">
          {saving ? "Procesando egresos..." : status}
        </span>

        {cfg.configurado && (
          <div className="ml-auto flex flex-wrap gap-2">
            <AjusteMasivoButton mode="resta" onCreated={() => void loadEgresses(cliente).catch(() => undefined)} />
            <Button variant="secondary" onClick={() => setView(view === "ops" ? "list" : "ops")}
              className="bg-[#f4f7fb] font-black">
              <Pencil size={15} /> Cargar otras operaciones
            </Button>
            <Button onClick={() => setView(view === "canje" ? "list" : "canje")}>
              <Layers size={15} /> Cargar CANJE
            </Button>
          </div>
        )}
      </div>

      {!cfg.configurado && view !== "config" && (
        <div className="mb-5 rounded-2xl border border-[#f5d4c4] bg-[#fff8f4] px-5 py-4">
          <div className="text-sm font-black text-[#7c3a1a]">Cliente sin configurar</div>
          <p className="mt-1 text-[12px] text-[#a05030]">
            Usá &quot;Configurar columnas CANJE&quot; para definir las columnas del Excel de <strong>{cliente}</strong>.
          </p>
        </div>
      )}

      {view === "config" && (
        <ConfigPanel config={cfg}
          onChange={(c) => void saveConfig(c)}
          onClose={() => setView("list")} />
      )}
      {view === "ops"   && <CargaOtrasOp cliente={cliente} cfg={cfg} validCodes={activeCodeSet} inactiveCodes={inactiveCodeSet} productByCode={productByCodeByClient[cliente] ?? {}} onSave={addLote} onCancel={() => setView("list")} />}
      {view === "canje" && <CargaCanjeForm config={cfg} codesByClient={knownCodesByClient} onSave={addLote} onCancel={() => setView("list")} />}

      <EgressBulkDeactivate key={cliente} client={cliente} batches={batches} onComplete={() => loadEgresses(cliente)}
        onBatchSelect={(id) => setHistoryBatch({ client: cliente, id })} />
      <FlatHistoryTable
        lotes={clienteLotes} configs={configs} cliente={cliente}
        batch={activeBatch} batchLabel={batchOptionLabel(batches.find((b) => b.id === activeBatch))}
        onClearBatch={() => setHistoryBatch({ client: "", id: "" })}
        onDeleteRows={deleteRows} onUpdateRow={updateRow}
        onRangeChange={onRangeChange}
        onSearchChange={onSearchChange}
        onProductChanged={(message) => { void loadEgresses(cliente).then(() => setStatus(message)); }}
      />
    </>
  );
}
