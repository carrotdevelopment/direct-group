"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Download, FilePlus2, FileSpreadsheet, FileUp, PackagePlus, Plus, Save, Search, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/domain/page-header";
import { useOutsideClick } from "@/lib/use-outside-click";
import { parseQuoteSheet, quoteItemsFromImport } from "@/lib/quote-import";
import type { CostRate } from "@/lib/cost-structure-calculation";
import { defaultAdjustmentPct, isPampaQuote, newCustomQuoteItem, PAMPA_DISCOUNT_PCT, newQuoteItem, PROPOSAL_FORMATS, proposalFormatFor, quoteLine, quoteTotals, type QuoteCatalogProduct, type QuoteItem, type QuoteLine } from "@/lib/quote";

// Cotizar: una cotización desde cero, con productos de cualquier cliente (no hace falta que tengan código
// cliente). El costo sale de Precios; las tasas, del cliente y canal que se elija. El precio de cada renglón sale del
// margen objetivo y se mueve con un incremento o descuento en %; el margen resultante solo se muestra.

type QuoteClient = { name: string; channels: string[] };
type SavedQuote = {
  id: string;
  title: string;
  recipient: string;
  rateClient: string;
  channel: string;
  validity: string;
  targetMargin: number | null;
  items: QuoteItem[];
  updatedBy: string;
  updatedAt: string;
};

const DEFAULT_MARGIN = 30;
const MONTHS = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];

function money(value: number) {
  return new Intl.NumberFormat("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number.isFinite(value) ? value : 0);
}

function parseNumber(raw: string) {
  const clean = raw.trim().replace(/\$/g, "").replace(/\s/g, "");
  // "1.234,56" (es-AR) o "1234.56".
  const normalized = clean.includes(",") ? clean.replace(/\./g, "").replace(",", ".") : clean;
  const value = Number(normalized);
  return Number.isFinite(value) ? value : 0;
}

const plain = (value: string) => value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

const pctLabel = (value: number) => String(value).replace(".", ",");

// Menos de 15% de margen (utilidad sobre el precio s/IVA) se marca en rojo.
const LOW_MARGIN_PCT = 15;

function profitColor(pct: number) {
  return pct < LOW_MARGIN_PCT ? "text-[#b7433f]" : "text-[#1f7a4d]";
}

// Celda numérica que se edita como texto y se aplica al salir (o con Enter).
function NumberCell({ value, onChange, className = "", suffix, disabled, integer }: {
  value: number; onChange: (value: number) => void; className?: string; suffix?: string; disabled?: boolean; integer?: boolean;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <span className="inline-flex items-center gap-0.5">
      <input
        value={draft ?? (value ? (integer ? String(value) : money(value)) : "")}
        disabled={disabled}
        onFocus={(event) => { setDraft(value ? String(value).replace(".", ",") : ""); event.target.select(); }}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => { if (draft !== null) onChange(parseNumber(draft)); setDraft(null); }}
        onKeyDown={(event) => { if (event.key === "Enter") (event.target as HTMLInputElement).blur(); }}
        className={`h-7 rounded border border-[#dbe4ef] bg-white px-1.5 text-right tabular-nums disabled:border-transparent disabled:bg-transparent ${className}`}
      />
      {suffix && <span className="text-[10px] text-[#5a6a82]">{suffix}</span>}
    </span>
  );
}

export function QuoteWorkspace() {
  const [clients, setClients] = useState<QuoteClient[]>([]);
  const [quotes, setQuotes] = useState<SavedQuote[]>([]);
  const [catalog, setCatalog] = useState<QuoteCatalogProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  const [quoteId, setQuoteId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [recipient, setRecipient] = useState("");
  const [rateClient, setRateClient] = useState("");
  const [channel, setChannel] = useState("");
  const [validity, setValidity] = useState(MONTHS[new Date().getMonth()]);
  const [targetMargin, setTargetMargin] = useState(DEFAULT_MARGIN);
  const [items, setItems] = useState<QuoteItem[]>([]);
  const [dirty, setDirty] = useState(false);
  // Tasas del último cliente/canal pedido; mientras no llegan las del elegido, se calcula sin tasas.
  const [loadedRates, setLoadedRates] = useState<{ key: string; rates: CostRate[] }>({ key: "", rates: [] });
  const [saving, setSaving] = useState(false);
  const [downloading, setDownloading] = useState(false);
  // Formato del Excel con fotos: el de un cliente (Amex, Credicoop...) o el general. No se guarda con la
  // cotización: se propone el del cliente de las tasas.
  const [exportFormat, setExportFormat] = useState("");
  const [amexPct, setAmexPct] = useState(0);

  const importInput = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState(false);
  const [search, setSearch] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const closeSearch = useCallback(() => setSearchOpen(false), []);
  const searchRef = useOutsideClick<HTMLDivElement>(closeSearch, searchOpen);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [listRes, catalogRes] = await Promise.all([fetch("/api/local-db/cotizaciones"), fetch("/api/local-db/cotizaciones/catalogo")]);
        if (!listRes.ok || !catalogRes.ok) throw new Error("No pude cargar los datos para cotizar.");
        const list = (await listRes.json()) as { quotes: SavedQuote[]; clients: QuoteClient[] };
        const products = (await catalogRes.json()) as { products: QuoteCatalogProduct[] };
        if (cancelled) return;
        setQuotes(list.quotes);
        setClients(list.clients);
        setCatalog(products.products);
      } catch (error) {
        if (!cancelled) setMessage({ kind: "error", text: error instanceof Error ? error.message : "No pude cargar los datos." });
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const channels = useMemo(() => clients.find((client) => client.name === rateClient)?.channels ?? [], [clients, rateClient]);

  const ratesKey = rateClient ? `${rateClient}|${channel}` : "";
  const rates = useMemo(() => (ratesKey && loadedRates.key === ratesKey ? loadedRates.rates : []), [loadedRates, ratesKey]);
  const ratesLoading = !!ratesKey && loadedRates.key !== ratesKey;

  useEffect(() => {
    if (!ratesKey) return;
    let cancelled = false;
    const [client, clientChannel] = ratesKey.split("|");
    const params = new URLSearchParams({ client, channel: clientChannel });
    fetch(`/api/local-db/cotizaciones/tasas?${params}`)
      .then((res) => (res.ok ? res.json() : { rates: [] }))
      .then((data: { rates: CostRate[] }) => { if (!cancelled) setLoadedRates({ key: ratesKey, rates: data.rates ?? [] }); })
      .catch(() => { if (!cancelled) setLoadedRates({ key: ratesKey, rates: [] }); });
    return () => { cancelled = true; };
  }, [ratesKey]);

  const pampa = isPampaQuote(recipient, rateClient);
  const lines = useMemo(() => items.map((item) => quoteLine(item, rates, { pampa })), [items, rates, pampa]);
  const totals = useMemo(() => quoteTotals(lines), [lines]);
  const publicPriceOf = useMemo(() => new Map(catalog.map((product) => [product.code.toLowerCase(), product.publicPrice])), [catalog]);
  const inQuote = useMemo(() => new Set(items.map((item) => item.uniqueCode.toLowerCase())), [items]);

  const matches = useMemo(() => {
    const words = plain(search).split(/\s+/).filter(Boolean);
    if (words.length === 0) return [];
    return catalog
      .filter((product) => {
        const haystack = plain(`${product.code} ${product.name} ${product.brand} ${product.supplier} ${product.category}`);
        return words.every((word) => haystack.includes(word));
      })
      .slice(0, 40);
  }, [catalog, search]);

  // Incremento con el que arrancan los renglones (Pampa: +10%). Al pasar a Pampa, los renglones sin incremento lo toman.
  const defaultAdjustment = defaultAdjustmentPct(recipient, rateClient);
  function applyClientAdjustment(nextRecipient: string, nextRateClient: string) {
    const next = defaultAdjustmentPct(nextRecipient, nextRateClient);
    if (next === defaultAdjustment || !next) return;
    setItems((current) => current.map((item) => (item.adjustmentPct ? item : { ...item, adjustmentPct: next })));
  }

  const touch = useCallback(() => { setDirty(true); setMessage(null); }, []);

  function updateItem(index: number, patch: Partial<QuoteItem>) {
    setItems((current) => current.map((item, i) => (i === index ? { ...item, ...patch } : item)));
    touch();
  }

  function addProduct(product: QuoteCatalogProduct) {
    if (inQuote.has(product.code.toLowerCase())) return;
    setItems((current) => [...current, newQuoteItem(product, targetMargin, defaultAdjustment)]);
    touch();
  }

  function addCustomProduct() {
    setItems((current) => [...current, newCustomQuoteItem(targetMargin, defaultAdjustment)]);
    touch();
  }

  // Planilla de cotización en Excel (formato de la de Banco de la Pampa): suma sus productos a la cotización.
  async function importExcel(file: File) {
    setImporting(true);
    setMessage(null);
    try {
      const XLSX = await import("xlsx");
      const workbook = XLSX.read(await file.arrayBuffer(), { type: "array" });
      let rows: ReturnType<typeof parseQuoteSheet> = null;
      for (const name of workbook.SheetNames) {
        rows = parseQuoteSheet(XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[name], { header: 1, defval: "", raw: true }));
        if (rows) break;
      }
      if (!rows) throw new Error("No encontré la fila de títulos (Codigo Unico, CÓDIGO, PRODUCTO...) en ninguna hoja del Excel.");
      if (rows.length === 0) throw new Error("La planilla no tiene productos.");
      const result = quoteItemsFromImport(rows, catalog, targetMargin, new Set(items.filter((item) => item.uniqueCode).map((item) => item.uniqueCode)), defaultAdjustment);
      if (result.items.length === 0) {
        setMessage({ kind: "ok", text: "Todos los productos de la planilla ya estaban en la cotización." });
        return;
      }
      setItems((current) => [...current, ...result.items]);
      if (!title.trim()) setTitle(file.name.replace(/\.xlsx?$/i, "").slice(0, 80));
      touch();
      setMessage({
        kind: "ok",
        text: [
          `Se importaron ${result.items.length} producto${result.items.length > 1 ? "s" : ""}: ${result.fromCatalog} de la base y ${result.newProducts} fuera de la base.`,
          result.notFound.length ? `No están en Productos y entraron como fuera de la base: ${result.notFound.join(", ")}.` : "",
          result.skipped ? `${result.skipped} ya estaba${result.skipped > 1 ? "n" : ""} en la cotización o repetido${result.skipped > 1 ? "s" : ""}.` : "",
        ].filter(Boolean).join(" "),
      });
    } catch (error) {
      setMessage({ kind: "error", text: error instanceof Error ? error.message : "No pude leer el Excel." });
    } finally {
      setImporting(false);
    }
  }

  // El margen objetivo es la base de todos los renglones; el incremento o descuento de cada uno se mantiene.
  function changeTargetMargin(value: number) {
    setTargetMargin(value);
    setItems((current) => current.map((item) => ({ ...item, marginPct: value })));
    if (items.length) touch();
  }

  function startNew() {
    if (dirty && !window.confirm("Hay cambios sin guardar. ¿Empezar una cotización nueva y descartarlos?")) return;
    setQuoteId(null);
    setTitle("");
    setRecipient("");
    setExportFormat("");
    setValidity(MONTHS[new Date().getMonth()]);
    setTargetMargin(DEFAULT_MARGIN);
    setItems([]);
    setDirty(false);
    setMessage(null);
  }

  function openQuote(id: string) {
    const quote = quotes.find((item) => item.id === id);
    if (!quote) return;
    if (dirty && !window.confirm("Hay cambios sin guardar. ¿Abrir otra cotización y descartarlos?")) return;
    setQuoteId(quote.id);
    setTitle(quote.title);
    setRecipient(quote.recipient);
    setRateClient(quote.rateClient);
    setExportFormat(proposalFormatFor(quote.recipient) || proposalFormatFor(quote.rateClient));
    setChannel(quote.channel);
    setValidity(quote.validity);
    const margin = quote.targetMargin ?? DEFAULT_MARGIN;
    setTargetMargin(margin);
    setItems(quote.items.map((item) => ({ ...item, marginPct: margin })));
    setDirty(false);
    setMessage(null);
  }

  // Trae el último costo DG y flete de Precios para los renglones de la cotización.
  function refreshCosts() {
    const byCode = new Map(catalog.map((product) => [product.code.toLowerCase(), product]));
    let changed = 0;
    setItems((current) => current.map((item) => {
      const product = item.custom ? undefined : byCode.get(item.uniqueCode.toLowerCase());
      if (!product || (product.costDg === item.costDg && product.freightNoVat === item.freightNoVat && product.vatRate === item.vatRate && (!product.publicPrice || product.publicPrice === item.publicPrice))) return item;
      changed += 1;
      return { ...item, costDg: product.costDg, freightNoVat: product.freightNoVat, vatRate: product.vatRate, publicPrice: product.publicPrice || item.publicPrice };
    }));
    touch();
    setMessage({ kind: "ok", text: changed ? `Se actualizaron ${changed} costo${changed > 1 ? "s" : ""} con lo último de Precios.` : "Los costos ya estaban al día." });
  }

  async function save() {
    if (items.length === 0 || saving) return;
    setSaving(true);
    setMessage(null);
    try {
      const res = await fetch("/api/local-db/cotizaciones", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: quoteId, title, recipient, rateClient, channel, validity, targetMargin, items }),
      });
      const data = (await res.json().catch(() => null)) as { quote?: SavedQuote; message?: string } | null;
      if (!res.ok || !data?.quote) throw new Error(data?.message || "No pude guardar la cotización.");
      const saved = data.quote;
      setQuoteId(saved.id);
      setQuotes((current) => [saved, ...current.filter((quote) => quote.id !== saved.id)]);
      setDirty(false);
      setMessage({ kind: "ok", text: "Cotización guardada." });
    } catch (error) {
      setMessage({ kind: "error", text: error instanceof Error ? error.message : "No pude guardar la cotización." });
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!quoteId) return;
    if (!window.confirm(`¿Eliminar la cotización "${title || "sin nombre"}"? No se puede deshacer.`)) return;
    const res = await fetch(`/api/local-db/cotizaciones?id=${quoteId}`, { method: "DELETE" });
    if (!res.ok) {
      setMessage({ kind: "error", text: "No pude eliminar la cotización." });
      return;
    }
    setQuotes((current) => current.filter((quote) => quote.id !== quoteId));
    setDirty(false);
    startNew();
    setMessage({ kind: "ok", text: "Cotización eliminada." });
  }

  // Excel de trabajo: las mismas columnas de la tabla (las de la planilla en Pampa), con números, sin formato de propuesta.
  async function downloadTable() {
    if (lines.length === 0) return;
    const XLSX = await import("xlsx");
    const r2 = (value: number) => Math.round(value * 100) / 100;
    const plus = pctLabel(defaultAdjustment);
    const base = (line: QuoteLine) => ({
      "Código único": line.uniqueCode,
      Producto: line.product,
      Marca: line.brand,
      Proveedor: line.supplier,
      Categoría: line.category,
      "Fuera de la base": line.custom ? "Sí" : "",
      Cantidad: line.quantity,
    });
    const rows = lines.map((line) => pampa
      ? {
          ...base(line),
          "Precio Público": r2(line.publicPrice),
          "Incr. %": line.adjustmentPct,
          [`Precio Público +${plus}%`]: line.publicPricePlus,
          "IVA %": line.vatRate,
          "PP s/IVA": line.publicPriceNoVat,
          [`PP s/IVA +${plus}%`]: line.publicPriceNoVatPlus,
          PVB: line.pvcNoVat,
          "Mark Up": line.markUp || "",
          "Costo DG sin IVA": r2(line.costDg),
          "Flete DG": r2(line.freightNoVat),
          Utilidad: line.profit,
          "%": line.profitPct / 100,
          "PVB c/IVA": line.pvcWithVatResult,
          "Total c/IVA": line.totalWithVat,
        }
      : {
          ...base(line),
          "Costo DG s/IVA": r2(line.costDg),
          "Flete s/IVA": r2(line.freightNoVat),
          "IVA %": line.vatRate,
          "PVC base s/IVA": line.invalid ? "" : line.basePvcNoVat,
          "Incr. / desc. %": line.adjustmentPct,
          "PVC s/IVA": line.invalid ? "" : line.pvcNoVat,
          "PVC c/IVA": line.invalid ? "" : line.pvcWithVatResult,
          Margen: line.invalid ? "" : line.profitPct / 100,
          Ganancia: line.invalid ? "" : line.profit,
          "Total c/IVA": line.invalid ? "" : line.totalWithVat,
        });
    const sheet = XLSX.utils.json_to_sheet(rows);
    const headers = Object.keys(rows[0]);
    sheet["!cols"] = headers.map((header) => ({ wch: header === "Producto" ? 50 : Math.max(10, header.length + 2) }));
    // Formato de número: porcentajes y montos.
    const range = XLSX.utils.decode_range(sheet["!ref"]!);
    headers.forEach((header, col) => {
      const format = header === "%" || header === "Margen" ? "0.00%" : header === "Mark Up" ? "0.00" : /precio|pp |pvb|pvc|costo|flete|utilidad|ganancia|total/i.test(header) ? "#,##0.00" : null;
      if (!format) return;
      for (let row = 1; row <= range.e.r; row += 1) {
        const cell = sheet[XLSX.utils.encode_cell({ r: row, c: col })];
        if (cell && typeof cell.v === "number") cell.z = format;
      }
    });
    if (sheet["!ref"]) sheet["!autofilter"] = { ref: sheet["!ref"] };
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, "Cotización");
    const name = (title.trim() || "Cotización").replace(/[\\/:*?"<>|]/g, " ").slice(0, 80);
    XLSX.writeFile(book, `${name}.xlsx`);
  }

  // La misma propuesta en Excel con fotos de Estructura de costos, con el precio con IVA de cada renglón.
  async function downloadProposal() {
    if (lines.length === 0 || downloading) return;
    setDownloading(true);
    setMessage(null);
    try {
      const res = await fetch("/api/local-db/cost-structures/proposal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          quote: true,
          format: exportFormat,
          ...(exportFormat === "Amex" ? { amexPct } : {}),
          client: recipient.trim() || exportFormat || rateClient || "Cotización",
          title,
          validity,
          items: lines.map((line) => ({
            uniqueCode: line.uniqueCode,
            brand: line.brand,
            clientCode: line.uniqueCode,
            product: line.product,
            category: line.category,
            price: line.pvcWithVatResult,
            pvcNoVat: line.pvcNoVat,
            vatRate: line.vatRate,
            freightNoVat: line.freightNoVat,
            publicPrice: line.publicPrice || (publicPriceOf.get(line.uniqueCode.toLowerCase()) ?? 0),
          })),
        }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { message?: string } | null;
        throw new Error(data?.message || "No pude armar el Excel.");
      }
      const disposition = res.headers.get("Content-Disposition") ?? "";
      const encoded = disposition.match(/filename\*=UTF-8''([^;]+)/)?.[1];
      const url = URL.createObjectURL(await res.blob());
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = encoded ? decodeURIComponent(encoded) : "cotizacion.xlsx";
      anchor.click();
      URL.revokeObjectURL(url);
      const missing = Number(res.headers.get("X-Missing-Images") ?? "0");
      setMessage({ kind: "ok", text: missing > 0 ? `Descargada. ${missing} producto${missing > 1 ? "s" : ""} sin foto: se cargan en Productos.` : "Descargada." });
    } catch (error) {
      setMessage({ kind: "error", text: error instanceof Error ? error.message : "No pude armar el Excel." });
    } finally {
      setDownloading(false);
    }
  }

  const noCost = lines.filter((line) => !(line.costDg > 0)).length;
  const invalid = lines.filter((line) => line.invalid).length;
  const unnamed = lines.filter((line) => line.custom && !line.product.trim()).length;
  const noPublicPrice = pampa ? lines.filter((line) => !(line.publicPrice > 0)).length : 0;
  const costCell = (line: QuoteLine, index: number) => (
    <NumberCell value={line.costDg} onChange={(value) => updateItem(index, { costDg: value })} className={`w-24 ${line.costDg > 0 ? "" : "border-[#e8b4b1] bg-[#fdf1f0]"}`} />
  );
  const freightCell = (line: QuoteLine, index: number) => (
    <NumberCell value={line.freightNoVat} onChange={(value) => updateItem(index, { freightNoVat: value })} className="w-20" />
  );
  const vatCell = (line: QuoteLine, index: number) => (
    <select value={String(line.vatRate)} onChange={(e) => updateItem(index, { vatRate: Number(e.target.value) })}
      className="h-7 rounded border border-[#dbe4ef] bg-white px-1 text-[11px]">
      {[...new Set([21, 10.5, 27, 0, line.vatRate])].map((rate) => <option key={rate} value={rate}>{String(rate).replace(".", ",")}%</option>)}
    </select>
  );
  const adjustCell = (line: QuoteLine, index: number) => (
    <NumberCell value={line.adjustmentPct} onChange={(value) => updateItem(index, { adjustmentPct: Math.max(-99, value) })}
      className={`w-16 ${line.adjustmentPct > 0 ? "text-[#1f7a4d]" : line.adjustmentPct < 0 ? "text-[#b7433f]" : ""}`} suffix="%" />
  );
  const textCell = "h-7 w-full rounded border border-[#dbe4ef] bg-white px-1.5 text-[11px]";
  const field = "mt-1 h-8 w-full rounded-lg border border-[#dbe4ef] bg-white px-2 text-[12px] font-normal";

  return (
    <>
      <PageHeader title="Cotizar" />

      <section className="card mb-3 p-4">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <div className="text-sm font-extrabold text-[#10233f]">Cotizar</div>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <select
              value={quoteId ?? ""}
              onChange={(event) => (event.target.value ? openQuote(event.target.value) : startNew())}
              disabled={loading}
              className="h-8 max-w-[320px] rounded-lg border border-[#dbe4ef] bg-white px-2 text-[11px]"
              title="Abrir una cotización guardada"
            >
              <option value="">{quotes.length ? `Cotizaciones guardadas (${quotes.length})` : "Sin cotizaciones guardadas"}</option>
              {quotes.map((quote) => (
                <option key={quote.id} value={quote.id}>
                  {(quote.title || "Sin nombre") + (quote.recipient ? ` — ${quote.recipient}` : "")} · {new Date(quote.updatedAt).toLocaleDateString("es-AR")}
                </option>
              ))}
            </select>
            <Button type="button" variant="secondary" size="sm" onClick={startNew} className="h-8 text-[11px]">
              <FilePlus2 size={13} /> Nueva
            </Button>
          </div>
        </div>

        <div className="grid gap-3 text-[11px] font-extrabold text-[#334b6b] md:grid-cols-3 xl:grid-cols-6">
          <label className="xl:col-span-2">
            Nombre de la cotización
            <input value={title} onChange={(e) => { setTitle(e.target.value); touch(); }} maxLength={80} placeholder="Ej.: Día del Padre" className={field} />
          </label>
          <label>
            Para (cliente)
            <input
              value={recipient}
              onChange={(e) => {
                setRecipient(e.target.value);
                applyClientAdjustment(e.target.value, rateClient);
                const format = proposalFormatFor(e.target.value);
                if (format) setExportFormat(format);
                touch();
              }}
              maxLength={120}
              placeholder="A quién se le cotiza"
              className={field}
            />
          </label>
          <label title="El Excel con fotos sale con las columnas y el estilo de la propuesta de ese cliente, con su código cliente (o NUEVO).">
            Formato del Excel
            <select value={exportFormat} onChange={(e) => setExportFormat(e.target.value)} className={field}>
              <option value="">General</option>
              {PROPOSAL_FORMATS.map((name) => <option key={name}>{name}</option>)}
            </select>
          </label>
          {exportFormat === "Amex" && (
            <label title="Porcentaje que se suma al PPS y al PVC s/IVA en la propuesta de Amex">
              % Amex
              <span className="mt-1 flex items-center gap-1">
                <NumberCell value={amexPct} onChange={(value) => setAmexPct(value)} className="w-20" suffix="%" />
              </span>
            </label>
          )}
          <label>
            Vigencia
            <input value={validity} onChange={(e) => { setValidity(e.target.value); touch(); }} maxLength={60} className={field} />
          </label>
          <label title="Las tasas de este cliente (comisiones, impuestos, financiación) se usan para calcular el precio y la ganancia.">
            Tasas de
            <select
              value={rateClient}
              onChange={(e) => {
                const next = e.target.value;
                setRateClient(next);
                applyClientAdjustment(recipient, next);
                if (proposalFormatFor(next) && !proposalFormatFor(recipient)) setExportFormat(proposalFormatFor(next));
                setChannel(clients.find((client) => client.name === next)?.channels[0] ?? "");
                touch();
              }}
              disabled={loading}
              className={field}
            >
              <option value="">Sin tasas</option>
              {clients.map((client) => <option key={client.name}>{client.name}</option>)}
            </select>
          </label>
          {channels.length > 0 ? (
            <label>
              Canal
              <select value={channel} onChange={(e) => { setChannel(e.target.value); touch(); }} className={field}>
                {channels.map((name) => <option key={name}>{name}</option>)}
              </select>
            </label>
          ) : pampa ? (
            <div className="text-[11px] font-normal text-[#5a6a82]">
              <span className="font-extrabold text-[#334b6b]">Precio Pampa</span>
              <div className="mt-1">Precio Público +{pctLabel(defaultAdjustment)}%, −{PAMPA_DISCOUNT_PCT}% de descuento, + flete (sin margen objetivo)</div>
            </div>
          ) : (
            <label>
              Margen objetivo
              <span className="mt-1 flex items-center gap-1">
                <NumberCell value={targetMargin} onChange={changeTargetMargin} className="w-20" suffix="%" />
              </span>
            </label>
          )}
          {channels.length > 0 && !pampa && (
            <label>
              Margen objetivo
              <span className="mt-1 flex items-center gap-1">
                <NumberCell value={targetMargin} onChange={changeTargetMargin} className="w-20" suffix="%" />
              </span>
            </label>
          )}
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-[#dbe4ef] bg-[#f8fafd] px-3 py-1.5 text-[11px] text-[#5a6a82]">
          {loading ? "Cargando productos..." : rateClient
            ? ratesLoading
              ? "Cargando tasas..."
              : rates.length
                ? `Tasas de ${rateClient}${channel ? ` (${channel})` : ""}: ${rates.map((rate) => `${rate.rateName} ${money(rate.valuePct)}%`).join(" · ")}`
                : `${rateClient} no tiene tasas cargadas para este mes: se calcula sin tasas.`
            : "Sin tasas: el precio sale solo del costo, el flete y el margen. Elegí un cliente en \"Tasas de\" para sumar sus comisiones e impuestos."}
        </div>
      </section>

      <section className="card p-4">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <div ref={searchRef} className="relative min-w-[280px] flex-1">
            <Search size={14} className="pointer-events-none absolute left-2.5 top-2.5 text-[#8a9ab0]" />
            <input
              value={search}
              onChange={(e) => { setSearch(e.target.value); setSearchOpen(true); }}
              onFocus={() => setSearchOpen(true)}
              onKeyDown={(e) => { if (e.key === "Escape") setSearchOpen(false); }}
              placeholder="Buscar producto para agregar: código, nombre, marca o proveedor"
              disabled={loading}
              className="h-9 w-full rounded-xl border border-[#dbe4ef] bg-white pl-8 pr-3 text-xs"
            />
            {searchOpen && search.trim() && (
              <div className="absolute left-0 top-10 z-30 max-h-[360px] w-[min(760px,92vw)] overflow-auto rounded-xl border border-[#dbe4ef] bg-white shadow-xl">
                {matches.length === 0 && <div className="px-3 py-2 text-[11px] text-[#5a6a82]">No hay productos activos que coincidan.</div>}
                {matches.map((product) => {
                  const added = inQuote.has(product.code.toLowerCase());
                  return (
                    <button
                      key={product.code}
                      type="button"
                      disabled={added}
                      onClick={() => addProduct(product)}
                      className="flex w-full items-center gap-3 border-b border-[#eef2f7] px-3 py-1.5 text-left text-[11px] hover:bg-[#edf4fc] disabled:cursor-default disabled:opacity-50"
                    >
                      <span className="w-28 shrink-0 font-bold text-[#10233f]">{product.code}</span>
                      <span className="min-w-0 flex-1 truncate">{product.name}<span className="text-[#8a9ab0]"> · {[product.brand, product.supplier].filter(Boolean).join(" · ")}</span></span>
                      <span className={`shrink-0 tabular-nums ${product.costDg > 0 ? "text-[#334b6b]" : "text-[#b7433f]"}`}>
                        {product.costDg > 0 ? `Costo $ ${money(product.costDg)}` : "Sin costo"}
                      </span>
                      <span className="w-16 shrink-0 text-right font-bold text-[#1d5fa8]">{added ? "Agregado" : <><Plus size={11} className="inline" /> Agregar</>}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          <input ref={importInput} type="file" accept=".xlsx,.xls" className="hidden"
            onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void importExcel(file); }} />
          <Button type="button" variant="secondary" size="sm" onClick={() => importInput.current?.click()} disabled={loading || importing} className="h-8 text-[11px]"
            title="Suma los productos de una planilla de cotización (formato Banco de la Pampa). Los de código NUEVO que no están en la base entran como fuera de la base.">
            <FileUp size={13} /> {importing ? "Importando..." : "Importar Excel"}
          </Button>
          <Button type="button" variant="secondary" size="sm" onClick={addCustomProduct} disabled={loading} className="h-8 text-[11px]"
            title="Agrega un renglón para un producto que no está en la base: se escriben a mano el nombre y el costo">
            <PackagePlus size={13} /> Producto fuera de la base
          </Button>
          <Button type="button" variant="secondary" size="sm" onClick={refreshCosts} disabled={items.length === 0} className="h-8 text-[11px]"
            title="Trae el último costo DG, flete e IVA de Precios">
            Actualizar costos
          </Button>
          <Button type="button" variant="secondary" size="sm" onClick={() => void downloadTable()} disabled={items.length === 0} className="h-8 text-[11px]"
            title="La tabla de la cotización en Excel, con todas sus columnas (sin fotos ni formato de propuesta)">
            <FileSpreadsheet size={13} /> Excel
          </Button>
          <Button type="button" variant="secondary" size="sm" onClick={() => void downloadProposal()} disabled={items.length === 0 || downloading} className="h-8 text-[11px]"
            title={exportFormat ? `Propuesta en Excel con el formato de ${exportFormat}` : "Propuesta en Excel con fotos y el precio con IVA de cada producto"}>
            <Download size={13} /> {downloading ? "Armando..." : "Excel con fotos"}
          </Button>
          {quoteId && (
            <Button type="button" variant="secondary" size="sm" onClick={() => void remove()} className="h-8 text-[11px] text-[#b7433f]">
              <Trash2 size={13} /> Eliminar
            </Button>
          )}
          <Button type="button" size="sm" onClick={() => void save()} disabled={items.length === 0 || saving || (!dirty && !!quoteId)} className="h-8 text-[11px]">
            <Save size={13} /> {saving ? "Guardando..." : quoteId && !dirty ? "Guardada ✓" : "Guardar"}
          </Button>
        </div>

        {message && (
          <div className={`mb-3 rounded-lg border px-3 py-2 text-[11px] ${message.kind === "error" ? "border-[#f0c4c2] bg-[#fce9e8] text-[#b7433f]" : "border-[#cfe8d8] bg-[#eef8f1] text-[#1f7a4d]"}`}>
            {message.text}
          </div>
        )}
        {(noCost > 0 || invalid > 0 || unnamed > 0 || noPublicPrice > 0) && (
          <div className="mb-3 flex items-center gap-2 rounded-lg border border-[#f0d9a8] bg-[#fff8e8] px-3 py-2 text-[11px] text-[#7a5300]">
            <AlertTriangle size={13} />
            {[
              noCost > 0 ? `${noCost} producto${noCost > 1 ? "s" : ""} sin costo DG en Precios: escribilo en la tabla` : "",
              invalid > 0 ? `${invalid} con un margen que no se puede alcanzar con estas tasas` : "",
              noPublicPrice > 0 ? `${noPublicPrice} sin precio público: el PVB queda solo con el flete` : "",
              unnamed > 0 ? `${unnamed} producto${unnamed > 1 ? "s" : ""} fuera de la base sin nombre (no se guarda${unnamed > 1 ? "n" : ""})` : "",
            ].filter(Boolean).join(" · ")}
          </div>
        )}

        {items.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#dbe4ef] px-4 py-10 text-center text-[12px] text-[#5a6a82]">
            Buscá productos arriba para armar la cotización. Pueden ser de cualquier cliente y no hace falta que tengan código cliente. Si no está en la base, usá "Producto fuera de la base".
          </div>
        ) : (
          <div className="overflow-auto rounded-xl border border-[#dbe4ef]">
            <table className="w-full min-w-[1350px] border-collapse text-[11px]">
              <thead className="bg-[#f3f7fc] text-[10px] uppercase tracking-wide text-[#5a6a82]">
                <tr>
                  <th className="px-2 py-2 text-left">Código único</th>
                  <th className="px-2 py-2 text-left">Producto</th>
                  <th className="px-2 py-2 text-left">Marca / proveedor</th>
                  <th className="px-2 py-2 text-right">Cant.</th>
                  {pampa ? (
                    <>
                      <th className="px-2 py-2 text-right" title="Con IVA, de Precios o de la planilla importada">Precio Público</th>
                      <th className="px-2 py-2 text-right" title="Incremento sobre el Precio Público (Pampa: 10%)">Incr.</th>
                      <th className="px-2 py-2 text-right">Precio Público +{pctLabel(defaultAdjustment)}%</th>
                      <th className="px-2 py-2 text-right">IVA</th>
                      <th className="px-2 py-2 text-right">PP s/IVA</th>
                      <th className="px-2 py-2 text-right">PP s/IVA +{pctLabel(defaultAdjustment)}%</th>
                      <th className="px-2 py-2 text-right" title={`PP s/IVA +${pctLabel(defaultAdjustment)}%, menos ${PAMPA_DISCOUNT_PCT}% de descuento, más el flete. Es el precio s/IVA de la propuesta.`}>PVB</th>
                      <th className="px-2 py-2 text-right" title="PP s/IVA sobre el costo DG">Mark Up</th>
                      <th className="px-2 py-2 text-right">Costo DG sin IVA</th>
                      <th className="px-2 py-2 text-right">Flete DG</th>
                    </>
                  ) : (
                    <>
                      <th className="px-2 py-2 text-right">Costo DG s/IVA</th>
                      <th className="px-2 py-2 text-right">Flete s/IVA</th>
                      <th className="px-2 py-2 text-right">IVA</th>
                      <th className="px-2 py-2 text-right" title="PVC s/IVA que deja el margen objetivo de la cotización">PVC base s/IVA</th>
                      <th className="px-2 py-2 text-right" title="Positivo sube el precio, negativo es descuento (ej.: -10)">Incr. / desc.</th>
                      <th className="px-2 py-2 text-right">PVC s/IVA</th>
                      <th className="px-2 py-2 text-right">PVC c/IVA</th>
                    </>
                  )}
                  {pampa ? (
                    <>
                      <th className="px-2 py-2 text-right" title="PVB menos costo DG, flete, seguro e impuestos (las tasas de Pampa)">Utilidad</th>
                      <th className="px-2 py-2 text-right" title={`Utilidad sobre el PVB. Menos de ${LOW_MARGIN_PCT}% en rojo`}>%</th>
                    </>
                  ) : (
                    <>
                      <th className="px-2 py-2 text-right" title={`Margen que queda con el incremento o descuento. Menos de ${LOW_MARGIN_PCT}% en rojo`}>Margen</th>
                      <th className="px-2 py-2 text-right">Ganancia</th>
                    </>
                  )}
                  <th className="px-2 py-2 text-right">Total c/IVA</th>
                  <th className="px-2 py-2" />
                </tr>
              </thead>
              <tbody>
                {lines.map((line, index) => (
                  <tr key={line.custom ? `custom-${index}` : line.uniqueCode || index} className={`border-t border-[#eef2f7] ${line.custom ? "bg-[#fffbf0]" : "hover:bg-[#fafcff]"}`}>
                    {line.custom ? (
                      <>
                        <td className="px-2 py-1">
                          <input value={line.uniqueCode} onChange={(e) => updateItem(index, { uniqueCode: e.target.value })} maxLength={60}
                            placeholder="Código (opcional)" className={`${textCell} w-28`} />
                          <div className="mt-0.5 text-[9px] font-bold uppercase tracking-wide text-[#a66a00]">Fuera de la base</div>
                        </td>
                        <td className="min-w-[200px] px-2 py-1">
                          <input value={line.product} onChange={(e) => updateItem(index, { product: e.target.value })} maxLength={300}
                            placeholder="Nombre del producto" className={`${textCell} ${line.product.trim() ? "" : "border-[#e8b4b1] bg-[#fdf1f0]"}`} />
                          <input value={line.category} onChange={(e) => updateItem(index, { category: e.target.value })} maxLength={120}
                            placeholder="Categoría" className={`${textCell} mt-0.5 h-6 text-[10px]`} />
                        </td>
                        <td className="min-w-[140px] px-2 py-1">
                          <input value={line.brand} onChange={(e) => updateItem(index, { brand: e.target.value })} maxLength={120}
                            placeholder="Marca" className={textCell} />
                          <input value={line.supplier} onChange={(e) => updateItem(index, { supplier: e.target.value })} maxLength={120}
                            placeholder="Proveedor" className={`${textCell} mt-0.5 h-6 text-[10px]`} />
                        </td>
                      </>
                    ) : (
                      <>
                        <td className="px-2 py-1 font-bold text-[#10233f]">{line.uniqueCode}</td>
                        <td className="max-w-[280px] px-2 py-1">
                          <div className="truncate" title={line.product}>{line.product}</div>
                          {line.category && <div className="truncate text-[10px] text-[#8a9ab0]">{line.category}</div>}
                        </td>
                        <td className="max-w-[180px] px-2 py-1 text-[#5a6a82]">
                          <div className="truncate">{line.brand || "—"}</div>
                          <div className="truncate text-[10px] text-[#8a9ab0]">{line.supplier}</div>
                        </td>
                      </>
                    )}
                    <td className="px-2 py-1 text-right">
                      <NumberCell value={line.quantity} onChange={(value) => updateItem(index, { quantity: Math.max(0, Math.round(value)) })} className="w-14" integer />
                    </td>
                    {pampa ? (
                      <>
                        <td className="px-2 py-1 text-right">
                          <NumberCell value={line.publicPrice} onChange={(value) => updateItem(index, { publicPrice: Math.max(0, value) })} className={`w-24 ${line.publicPrice > 0 ? "" : "border-[#e8b4b1] bg-[#fdf1f0]"}`} />
                        </td>
                        <td className="px-2 py-1 text-right">{adjustCell(line, index)}</td>
                        <td className="px-2 py-1 text-right tabular-nums">{money(line.publicPricePlus)}</td>
                        <td className="px-2 py-1 text-right">{vatCell(line, index)}</td>
                        <td className="px-2 py-1 text-right tabular-nums text-[#5a6a82]">{money(line.publicPriceNoVat)}</td>
                        <td className="px-2 py-1 text-right tabular-nums">{money(line.publicPriceNoVatPlus)}</td>
                        <td className="px-2 py-1 text-right font-bold tabular-nums text-[#10233f]">{money(line.pvcNoVat)}</td>
                        <td className="px-2 py-1 text-right tabular-nums text-[#5a6a82]">{line.markUp ? money(line.markUp) : "—"}</td>
                        <td className="px-2 py-1 text-right">{costCell(line, index)}</td>
                        <td className="px-2 py-1 text-right">{freightCell(line, index)}</td>
                      </>
                    ) : (
                      <>
                        <td className="px-2 py-1 text-right">{costCell(line, index)}</td>
                        <td className="px-2 py-1 text-right">{freightCell(line, index)}</td>
                        <td className="px-2 py-1 text-right">{vatCell(line, index)}</td>
                        <td className="px-2 py-1 text-right tabular-nums text-[#5a6a82]">{line.invalid ? "—" : money(line.basePvcNoVat)}</td>
                        <td className="px-2 py-1 text-right">{adjustCell(line, index)}</td>
                        <td className="px-2 py-1 text-right tabular-nums">{line.invalid ? "—" : money(line.pvcNoVat)}</td>
                        <td className="px-2 py-1 text-right font-bold tabular-nums text-[#10233f]">
                          {line.invalid ? <span className="text-[#b7433f]">No alcanza</span> : money(line.pvcWithVatResult)}
                        </td>
                      </>
                    )}
                    {pampa ? (
                      <>
                        <td className={`px-2 py-1 text-right tabular-nums ${profitColor(line.profitPct)}`}>{money(line.profit)}</td>
                        <td className={`px-2 py-1 text-right font-bold tabular-nums ${profitColor(line.profitPct)}`}>{`${money(line.profitPct)}%`}</td>
                      </>
                    ) : (
                      <>
                        <td className={`px-2 py-1 text-right font-bold tabular-nums ${profitColor(line.profitPct)}`}>{line.invalid ? "—" : `${money(line.profitPct)}%`}</td>
                        <td className={`px-2 py-1 text-right tabular-nums ${profitColor(line.profitPct)}`}>{line.invalid ? "—" : money(line.profit)}</td>
                      </>
                    )}
                    <td className="px-2 py-1 text-right font-bold tabular-nums">{line.invalid ? "—" : money(line.totalWithVat)}</td>
                    <td className="px-2 py-1 text-right">
                      <button type="button" onClick={() => { setItems((current) => current.filter((_, i) => i !== index)); touch(); }}
                        className="rounded p-1 text-[#8a9ab0] hover:bg-[#fce9e8] hover:text-[#b7433f]" title="Quitar de la cotización">
                        <X size={13} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="border-t-2 border-[#dbe4ef] bg-[#f8fafd] font-extrabold text-[#10233f]">
                <tr>
                  <td colSpan={3} className="px-2 py-2">{lines.length} producto{lines.length > 1 ? "s" : ""}</td>
                  <td className="px-2 py-2 text-right tabular-nums">{lines.reduce((sum, line) => sum + line.quantity, 0)}</td>
                  {pampa ? (
                    <>
                      <td colSpan={6} />
                      <td className="px-2 py-2 text-right tabular-nums">{money(totals.totalNoVat)}</td>
                      <td colSpan={3} />
                    </>
                  ) : (
                    <>
                      <td colSpan={5} />
                      <td className="px-2 py-2 text-right tabular-nums">{money(totals.totalNoVat)}</td>
                      <td />
                    </>
                  )}
                  {pampa ? (
                    <>
                      <td className={`px-2 py-2 text-right tabular-nums ${profitColor(totals.profitPct)}`}>{money(totals.profit)}</td>
                      <td className={`px-2 py-2 text-right ${profitColor(totals.profitPct)}`}>{money(totals.profitPct)}%</td>
                    </>
                  ) : (
                    <>
                      <td className={`px-2 py-2 text-right ${profitColor(totals.profitPct)}`}>{money(totals.profitPct)}%</td>
                      <td className={`px-2 py-2 text-right tabular-nums ${profitColor(totals.profitPct)}`}>{money(totals.profit)}</td>
                    </>
                  )}
                  <td className="px-2 py-2 text-right tabular-nums">{money(totals.totalWithVat)}</td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
        <p className="mt-2 text-[10px] text-[#8a9ab0]">
          {pampa
            ? `Pampa: el PVB sale del Precio Público s/IVA +${pctLabel(defaultAdjustment)}%, menos ${PAMPA_DISCOUNT_PCT}% de descuento, más el flete; la ganancia es lo que queda después del costo y las tasas. `
            : "El PVC base sale del margen objetivo; el incremento o descuento lo mueve y el margen que queda se muestra. "}
          Ganancia por unidad; los totales de abajo, por la cantidad. El costo DG es el último informado en Precios; el flete, el criterio vigente del producto. Los dos se pueden cambiar solo para esta cotización.
        </p>
      </section>
    </>
  );
}
