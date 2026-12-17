"use client";

import Link from "next/link";
import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  Download,
  LoaderCircle,
  Mail,
  Paperclip,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  Save,
  Search,
  Send,
  Upload,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/domain/page-header";
import { initialSelection, PriceImportPreviewTable } from "@/components/domain/price-import-preview";
import { PriceListsInbox, type ReceivedListGroup, type ResolvedList } from "@/components/domain/price-lists-inbox";
import { PriceManualWorkspace } from "@/components/domain/price-manual-workspace";
import { parseEmailList } from "@/lib/email-list";
import type { PricePreviewRow } from "@/lib/price-importer";
import type { SupplierListRow } from "@/lib/supplier-price-list";

type SupplierMailConfig = {
  id: string;
  supplier: string;
  contactName: string;
  email: string;
  active: boolean;
  lastSent: string | null;
  repliedAt: string | null;
  replyHasAttachment: boolean;
  repliesCheckedAt: string | null;
  lastFollowUpAt: string | null;
};

type ContactApi = {
  id: string;
  supplier: string;
  contactName: string;
  email: string;
  active: boolean;
  lastSentAt: string | null;
  repliedAt: string | null;
  replyHasAttachment: boolean;
  repliesCheckedAt: string | null;
  lastFollowUpAt: string | null;
};

function fromApi(contact: ContactApi): SupplierMailConfig {
  return {
    id: contact.id, supplier: contact.supplier, contactName: contact.contactName, email: contact.email, active: contact.active,
    lastSent: contact.lastSentAt, repliedAt: contact.repliedAt, replyHasAttachment: contact.replyHasAttachment,
    repliesCheckedAt: contact.repliesCheckedAt, lastFollowUpAt: contact.lastFollowUpAt,
  };
}

type PriceRecord = {
  id: string;
  supplier: string;
  uniqueCode: string;
  informedAt: string;
  costDg: number;
  vatRate: number;
  publicPrice: number;
  markup: number;
};

type SendMailResponse = {
  ok: boolean;
  from?: string | null;
  message: string;
};

type PriceOptions = {
  suppliers: string[];
  months: string[];
  years: string[];
};

type ProductRecord = {
  supplier: string;
};

// Adjuntos que pueden ser una lista de precios (los correos también traen logos y firmas).
const isPriceFile = (name: string) => /\.(xlsx|xls|xlsm|csv|pdf)$/i.test(name);

const emptySupplierForm = { supplier: "", contactName: "", email: "" };
function formatDate(value: string | null) {
  if (!value) return "Nunca";
  return new Intl.DateTimeFormat("es-AR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: "America/Argentina/Buenos_Aires",
  }).format(new Date(value));
}

function formatNumber(value: number) {
  return new Intl.NumberFormat("es-AR", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(value);
}

function calculateMarkup(costDg: number, vatRate: number, publicPrice: number) {
  if (!costDg || !publicPrice) return 0;
  const netPublicPrice = publicPrice / (1 + vatRate / 100);
  return (
    Math.round(
      (((netPublicPrice - costDg) / costDg) * 100 + Number.EPSILON) * 100,
    ) / 100
  );
}

function withCalculatedMarkup(record: PriceRecord): PriceRecord {
  return {
    ...record,
    markup: calculateMarkup(record.costDg, record.vatRate, record.publicPrice),
  };
}

export function PriceRequestWorkspace() {
  const [suppliers, setSuppliers] = useState<SupplierMailConfig[]>([]);
  // La lista de proveedores del envío mensual arranca cerrada para no ocupar la página.
  const [suppliersOpen, setSuppliersOpen] = useState(false);
  const [supplierQuery, setSupplierQuery] = useState("");
  const [onlyNoReply, setOnlyNoReply] = useState(false);
  // Adjuntos de la respuesta de cada proveedor, cuando trae más de uno.
  const [replyAttachments, setReplyAttachments] = useState<Record<string, { name: string; url: string }[]>>({});
  const [openingAttachmentId, setOpeningAttachmentId] = useState<string | null>(null);
  const [prices, setPrices] = useState<PriceRecord[]>([]);
  const [pricesLoading, setPricesLoading] = useState(true);
  const [pricesFetching, setPricesFetching] = useState(false);
  const [priceOptions, setPriceOptions] = useState<PriceOptions>({
    suppliers: [],
    months: [],
    years: [],
  });
  const [productSuppliers, setProductSuppliers] = useState<string[]>([]);
  const [priceResultTotal, setPriceResultTotal] = useState(0);
  const [supplierModalOpen, setSupplierModalOpen] = useState(false);
  const [editingSupplierId, setEditingSupplierId] = useState<string | null>(
    null,
  );
  const [supplierForm, setSupplierForm] = useState(emptySupplierForm);
  const [supplierError, setSupplierError] = useState("");
  const [editingPriceId, setEditingPriceId] = useState<string | null>(null);
  const [priceDraft, setPriceDraft] = useState<PriceRecord | null>(null);
  const [query, setQuery] = useState("");
  const [supplierSearch, setSupplierSearch] = useState("");
  const [uniqueCodeSearch, setUniqueCodeSearch] = useState("");
  const [selectedSupplier, setSelectedSupplier] = useState("all");
  const [selectedMonth, setSelectedMonth] = useState("all");
  const [selectedYear, setSelectedYear] = useState("all");
  const [pricesLoaded, setPricesLoaded] = useState(false);
  const [savedId, setSavedId] = useState<string | null>(null);
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [followUpId, setFollowUpId] = useState<string | null>(null);
  const [checkingReplies, setCheckingReplies] = useState(false);
  const [mailStatus, setMailStatus] = useState<{
    tone: "success" | "error";
    text: string;
  } | null>(null);
  const [importSupplier, setImportSupplier] = useState("SILVESTRIN");
  const [importMonth, setImportMonth] = useState(
    String(new Date().getMonth() + 1).padStart(2, "0"),
  );
  const [importYear, setImportYear] = useState(
    String(new Date().getFullYear()),
  );
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importPreview, setImportPreview] = useState<PricePreviewRow[]>([]);
  const [importUnmatched, setImportUnmatched] = useState<SupplierListRow[]>([]);
  const [importSelected, setImportSelected] = useState<Set<string>>(new Set());
  // Listas recibidas por correo: las pendientes y las que se están revisando.
  const [receivedLists, setReceivedLists] = useState<ReceivedListGroup[]>([]);
  const [listHistory, setListHistory] = useState<ResolvedList[]>([]);
  const [receivedLoaded, setReceivedLoaded] = useState(false);
  const [reviewing, setReviewing] = useState<ReceivedListGroup | null>(null);
  const importSection = useRef<HTMLElement>(null);
  const [importWarnings, setImportWarnings] = useState<string[]>([]);
  const [importNotes, setImportNotes] = useState<string[]>([]);
  const [importStatus, setImportStatus] = useState("");
  const [importProcessing, setImportProcessing] = useState(false);
  const [importSaving, setImportSaving] = useState(false);
  const [supplierPickerOpen, setSupplierPickerOpen] = useState(false);

  useEffect(() => {
    let active = true;
    void loadContacts();
    void loadReceivedLists();
    fetch("/api/local-db/prices?meta=1")
      .then((response) => response.json())
      .then((data: { options?: PriceOptions }) => {
        if (active) {
          setPriceOptions(
            data.options ?? { suppliers: [], months: [], years: [] },
          );
        }
      })
      .catch(() => {
        if (active) setPriceOptions({ suppliers: [], months: [], years: [] });
      })
      .finally(() => {
        if (active) setPricesLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    fetch("/api/lookups?kind=products")
      .then((response) => response.json())
      .then((data: { products?: ProductRecord[] }) => {
        if (!active) return;
        setProductSuppliers(
          Array.from(
            new Set(
              (data.products ?? [])
                .map((product) => product.supplier?.trim())
                .filter(Boolean),
            ),
          ).sort((left, right) => left.localeCompare(right, "es")),
        );
      })
      .catch(() => {
        if (active) setProductSuppliers([]);
      });

    return () => {
      active = false;
    };
  }, []);

  const allSupplierOptions = useMemo(
    () =>
      Array.from(
        new Set([
          "SILVESTRIN",
          ...productSuppliers,
          ...priceOptions.suppliers,
          ...suppliers.map((supplier) => supplier.supplier),
        ]),
      )
        .filter(Boolean)
        .sort((left, right) => left.localeCompare(right, "es")),
    [priceOptions.suppliers, productSuppliers, suppliers],
  );

  const importSupplierOptions = useMemo(() => {
    const search = importSupplier.trim().toLowerCase();
    if (!search) return allSupplierOptions;
    return allSupplierOptions.filter((supplier) =>
      supplier.toLowerCase().includes(search),
    );
  }, [allSupplierOptions, importSupplier]);

  const filteredPrices = useMemo(() => {
    if (!pricesLoaded) return [];

    return prices
      .filter((record) =>
        record.supplier.toLowerCase().includes(supplierSearch.toLowerCase()),
      )
      .filter((record) =>
        record.uniqueCode
          .toLowerCase()
          .includes(uniqueCodeSearch.toLowerCase()),
      )
      .filter((record) =>
        `${record.supplier} ${record.uniqueCode} ${record.informedAt}`
          .toLowerCase()
          .includes(query.toLowerCase()),
      )
      .sort((left, right) => right.informedAt.localeCompare(left.informedAt));
  }, [prices, pricesLoaded, query, supplierSearch, uniqueCodeSearch]);

  const visiblePrices = filteredPrices.slice(0, 1000);

  const canLoadPrices = !pricesLoading && !pricesFetching;

  async function loadContacts() {
    try {
      const response = await fetch("/api/price-requests/contacts");
      const data = (await response.json()) as { contacts?: ContactApi[] };
      setSuppliers((data.contacts ?? []).map(fromApi));
    } catch {
      setMailStatus({ tone: "error", text: "No pude cargar los proveedores del envío mensual." });
    }
  }

  async function loadReceivedLists() {
    try {
      const response = await fetch("/api/price-requests/listas", { cache: "no-store" });
      if (!response.ok) return;
      const data = (await response.json()) as { groups?: ReceivedListGroup[]; history?: ResolvedList[] };
      setReceivedLists(data.groups ?? []);
      setListHistory(data.history ?? []);
    } catch {
      // Sin la bandeja se puede seguir cargando por archivo.
    } finally {
      setReceivedLoaded(true);
    }
  }

  async function reviewReceivedLists(group: ReceivedListGroup) {
    const [year, month] = group.period.split("-");
    setImportSupplier(group.supplier);
    setImportMonth(month);
    setImportYear(year);
    setImportFile(null);
    setReviewing(group);
    importSection.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    await runImportPreview(`Procesando ${group.files.length === 1 ? group.files[0].name : `${group.files.length} listas`}...`, () =>
      fetchListsPreview(group, month, year),
    );
  }

  async function discardReceivedLists(group: ReceivedListGroup) {
    if (!window.confirm(`¿Descartar ${group.files.length === 1 ? "la lista" : `las ${group.files.length} listas`} de ${group.supplier}? No se carga ningún precio.`)) return;
    const response = await fetch("/api/price-requests/listas", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids: group.files.map((file) => file.id) }),
    });
    if (!response.ok) {
      const data = (await response.json().catch(() => ({}))) as { message?: string };
      setMailStatus({ tone: "error", text: data.message || "No se pudo descartar la lista." });
    }
    if (reviewing?.supplier === group.supplier && reviewing.period === group.period) {
      setReviewing(null);
      clearImportPreview();
    }
    await loadReceivedLists();
  }

  function fetchListsPreview(group: ReceivedListGroup, month: string, year: string) {
    return fetch("/api/price-requests/listas", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids: group.files.map((file) => file.id), month: Number(month), year: Number(year) }),
    });
  }

  async function persistPrices(next: PriceRecord[]) {
    setPrices(next);
    await fetch("/api/local-db/prices", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prices: next }),
    });
  }

  async function loadPrices() {
    setPricesFetching(true);
    setPricesLoaded(false);
    try {
      const params = new URLSearchParams({
        supplier: selectedSupplier,
        month: selectedMonth,
        year: selectedYear,
      });
      const response = await fetch(`/api/local-db/prices?${params}`);
      const data = (await response.json()) as {
        prices?: PriceRecord[];
        total?: number;
      };
      setPrices(data.prices ?? []);
      setPriceResultTotal(data.total ?? data.prices?.length ?? 0);
      setPricesLoaded(true);
    } finally {
      setPricesFetching(false);
    }
  }

  function clearImportPreview() {
    setImportPreview([]);
    setImportUnmatched([]);
    setImportSelected(new Set());
    setImportWarnings([]);
    setImportNotes([]);
    setImportStatus("");
  }

  async function processImportFile(supplier = importSupplier.trim(), file = importFile) {
    if (reviewing && !file) {
      await runImportPreview("Procesando las listas recibidas...", () => fetchListsPreview(reviewing, importMonth, importYear));
      return;
    }
    clearImportPreview();
    if (!supplier || !importMonth || !importYear || !file) {
      setImportStatus("Elegí proveedor, mes, año y archivo.");
      return;
    }

    const formData = new FormData();
    formData.append("supplier", supplier);
    formData.append("month", importMonth);
    formData.append("year", importYear);
    formData.append("file", file);
    await runImportPreview(`Procesando ${file.name}...`, () =>
      fetch("/api/local-db/prices/preview", { method: "POST", body: formData }),
    );
  }

  async function runImportPreview(status: string, request: () => Promise<Response>) {
    clearImportPreview();
    setImportProcessing(true);
    setImportStatus(status);
    try {
      const response = await request();
      const data = (await response.json()) as {
        prices?: PricePreviewRow[];
        unmatched?: SupplierListRow[];
        message?: string;
        warnings?: string[];
        notes?: string[];
      };
      if (!response.ok) {
        throw new Error(data.message || "No pude procesar el archivo.");
      }
      const previewRows = data.prices ?? [];
      setImportPreview(previewRows);
      setImportUnmatched(data.unmatched ?? []);
      setImportSelected(initialSelection(previewRows));
      setImportWarnings(data.warnings ?? []);
      setImportNotes(data.notes ?? []);
      setImportStatus(
        previewRows.length
          ? data.message || "Preview listo."
          : data.message ||
              "No pude armar una tabla para cargar: el formato no está preparado para este proveedor o ningún código existe en Productos DG.",
      );
    } catch (error) {
      setImportStatus(
        error instanceof Error ? error.message : "No pude procesar el archivo.",
      );
    } finally {
      setImportProcessing(false);
    }
  }

  // Lleva el adjunto que mandó el proveedor directo a la carga, sin descargarlo.
  async function importReplyAttachment(config: SupplierMailConfig, attachment: { name: string; url: string }) {
    setOpeningAttachmentId(config.id);
    try {
      const response = await fetch(attachment.url, { cache: "no-store" });
      if (!response.ok) {
        const data = (await response.json().catch(() => ({}))) as { message?: string };
        throw new Error(data.message || "No pude leer el adjunto.");
      }
      const file = new File([await response.blob()], attachment.name);
      setImportSupplier(config.supplier);
      setReviewing(null);
      setImportFile(file);
      importSection.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      await processImportFile(config.supplier, file);
    } catch (error) {
      setMailStatus({ tone: "error", text: error instanceof Error ? error.message : "No pude leer el adjunto." });
    } finally {
      setOpeningAttachmentId(null);
    }
  }

  async function importFromReply(config: SupplierMailConfig) {
    const attachments = await fetchReplyAttachments(config);
    if (!attachments) return;
    const lists = attachments.filter((attachment) => isPriceFile(attachment.name));
    if (lists.length === 1) await importReplyAttachment(config, lists[0]);
    else if (lists.length > 1) setReplyAttachments((current) => ({ ...current, [config.id]: attachments }));
    else setMailStatus({ tone: "error", text: `La respuesta de ${config.supplier} no trae un Excel ni un PDF.` });
  }

  function updateImportPreview(
    id: string,
    field: "costDg" | "vatRate" | "publicPrice",
    value: number,
  ) {
    setImportPreview((current) =>
      current.map((record) => {
        if (record.id !== id) return record;
        const next = { ...record, [field]: value };
        return { ...next, markup: next.fixedMarkup ?? calculateMarkup(next.costDg, next.vatRate, next.publicPrice) };
      }),
    );
  }

  async function confirmImportPreview() {
    const rows = importPreview.filter((record) => importSelected.has(record.id));
    if (!rows.length) {
      setImportStatus("No hay filas marcadas para cargar.");
      return;
    }
    const incomplete = rows.find((row) => [row.costDg, row.vatRate, row.publicPrice].some((value) => !Number.isFinite(value) || value < 0));
    if (incomplete) {
      setImportStatus(`Revisá los valores de ${incomplete.uniqueCode}: no son válidos.`);
      return;
    }

    setImportSaving(true);
    setImportStatus("Guardando precios...");
    try {
      const response = await fetch("/api/local-db/prices/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prices: rows.map(({ uniqueCode, informedAt, costDg, vatRate, publicPrice }) => ({ uniqueCode, informedAt, costDg, vatRate, publicPrice })),
          listIds: reviewing ? reviewing.files.map((item) => item.id) : [],
        }),
      });
      const data = (await response.json()) as { message?: string };
      if (!response.ok) throw new Error(data.message || "No se pudieron cargar los precios.");
      setPriceOptions((current) => ({
        suppliers: Array.from(
          new Set(
            [...current.suppliers, importSupplier.trim()].filter(Boolean),
          ),
        ).sort((left, right) => left.localeCompare(right, "es")),
        months: Array.from(new Set([...current.months, importMonth])).sort(
          (left, right) => Number(left) - Number(right),
        ),
        years: Array.from(new Set([...current.years, importYear])).sort(
          (left, right) => Number(right) - Number(left),
        ),
      }));
      clearImportPreview();
      setImportStatus(data.message || `${rows.length} precios cargados.`);
      setImportFile(null);
      if (reviewing) {
        setReviewing(null);
        void loadReceivedLists();
      }
      if (pricesLoaded) void loadPrices();
    } catch (error) {
      setImportStatus(error instanceof Error ? error.message : "No se pudieron cargar los precios.");
    } finally {
      setImportSaving(false);
    }
  }

  function openNewSupplier() {
    setEditingSupplierId(null);
    setSupplierForm(emptySupplierForm);
    setSupplierError("");
    setSupplierModalOpen(true);
  }

  function openSupplierEdit(config: SupplierMailConfig) {
    setEditingSupplierId(config.id);
    setSupplierForm({
      supplier: config.supplier,
      contactName: config.contactName,
      email: config.email,
    });
    setSupplierError("");
    setSupplierModalOpen(true);
  }

  async function saveSupplier(event: FormEvent) {
    event.preventDefault();
    if (
      !supplierForm.supplier.trim() ||
      !supplierForm.contactName.trim() ||
      !parseEmailList(supplierForm.email)
    ) {
      setSupplierError(
        "Completá proveedor, persona de contacto y un correo válido.",
      );
      return;
    }
    try {
      const response = await fetch(
        editingSupplierId ? `/api/price-requests/contacts/${editingSupplierId}` : "/api/price-requests/contacts",
        {
          method: editingSupplierId ? "PUT" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            supplier: supplierForm.supplier.trim(),
            contactName: supplierForm.contactName.trim(),
            email: supplierForm.email.trim(),
          }),
        },
      );
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || "No se pudo guardar.");
      await loadContacts();
      setSupplierModalOpen(false);
    } catch (error) {
      setSupplierError(error instanceof Error ? error.message : "No se pudo guardar.");
    }
  }

  async function toggleSupplier(id: string) {
    const config = suppliers.find((item) => item.id === id);
    if (!config) return;
    setSuppliers((current) => current.map((item) => (item.id === id ? { ...item, active: !item.active } : item)));
    const response = await fetch(`/api/price-requests/contacts/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ active: !config.active }),
    });
    if (!response.ok) await loadContacts();
  }

  async function deleteSupplier(config: SupplierMailConfig) {
    if (!window.confirm(`¿Quitar a ${config.supplier} del envío mensual?`)) return;
    const response = await fetch(`/api/price-requests/contacts/${config.id}`, { method: "DELETE" });
    if (!response.ok) setMailStatus({ tone: "error", text: "No se pudo quitar el proveedor." });
    await loadContacts();
  }

  async function sendTestRequest(config: SupplierMailConfig) {
    setSendingId(config.id);
    setMailStatus(null);

    try {
      const response = await fetch(`/api/price-requests/contacts/${config.id}`, {
        method: "POST",
      });
      const data = (await response.json()) as SendMailResponse;
      if (!response.ok || !data.ok) {
        setMailStatus({
          tone: "error",
          text: data.message,
        });
        return;
      }

      await loadContacts();
      setMailStatus({
        tone: "success",
        text: `${data.message} Salió desde ${data.from || "la casilla SMTP configurada"}.`,
      });
    } catch (error) {
      setMailStatus({
        tone: "error",
        text:
          error instanceof Error
            ? error.message
            : "No se pudo enviar el mail de prueba.",
      });
    } finally {
      setSendingId(null);
    }
  }

  async function checkReplies() {
    setCheckingReplies(true);
    setMailStatus(null);
    try {
      const response = await fetch("/api/price-requests/replies", { method: "POST" });
      const data = (await response.json()) as { checked?: number; replied?: number; newLists?: number; errors?: string[]; message?: string };
      if (!response.ok) throw new Error(data.message || "No se pudieron revisar las respuestas.");
      await Promise.all([loadContacts(), loadReceivedLists()]);
      setMailStatus({
        tone: data.errors?.length ? "error" : "success",
        text: `Se revisaron ${data.checked} proveedores: ${data.replied} contestaron.${data.newLists ? ` Listas nuevas para revisar: ${data.newLists}.` : ""}${data.errors?.length ? ` No se pudo revisar: ${data.errors.join("; ")}.` : ""}`,
      });
    } catch (error) {
      setMailStatus({ tone: "error", text: error instanceof Error ? error.message : "No se pudieron revisar las respuestas." });
    } finally {
      setCheckingReplies(false);
    }
  }

  async function sendFollowUp(config: SupplierMailConfig) {
    if (!window.confirm(`¿Mandar la reconsulta a ${config.supplier} (${config.email})?`)) return;
    setFollowUpId(config.id);
    setMailStatus(null);
    try {
      const response = await fetch(`/api/price-requests/contacts/${config.id}/reconsulta`, { method: "POST" });
      const data = (await response.json()) as { ok?: boolean; message?: string };
      setMailStatus({ tone: response.ok && data.ok ? "success" : "error", text: data.message || "No se pudo enviar la reconsulta." });
      if (response.ok) await loadContacts();
    } catch (error) {
      setMailStatus({ tone: "error", text: error instanceof Error ? error.message : "No se pudo enviar la reconsulta." });
    } finally {
      setFollowUpId(null);
    }
  }

  function startPriceEdit(record: PriceRecord) {
    setEditingPriceId(record.id);
    setPriceDraft({ ...record });
    setSavedId(null);
  }

  function updatePriceDraft(field: keyof PriceRecord, value: string) {
    if (!priceDraft) return;
    const numericFields: Array<keyof PriceRecord> = [
      "costDg",
      "vatRate",
      "publicPrice",
    ];
    setPriceDraft(
      withCalculatedMarkup({
        ...priceDraft,
        [field]: numericFields.includes(field) ? Number(value) : value,
      }),
    );
  }

  function updatePriceDatePart(part: "day" | "month" | "year", value: string) {
    if (!priceDraft) return;
    const [currentYear, currentMonth, currentDay] =
      priceDraft.informedAt.split("-");
    const nextYear = part === "year" ? value.padStart(4, "0") : currentYear;
    const nextMonth = part === "month" ? value.padStart(2, "0") : currentMonth;
    const nextDay = part === "day" ? value.padStart(2, "0") : currentDay;
    setPriceDraft({
      ...priceDraft,
      informedAt: `${nextYear}-${nextMonth}-${nextDay}`,
    });
  }

  function savePriceEdit() {
    if (!priceDraft) return;
    const nextDraft = withCalculatedMarkup(priceDraft);
    persistPrices(
      prices.map((record) => (record.id === nextDraft.id ? nextDraft : record)),
    );
    setEditingPriceId(null);
    setSavedId(nextDraft.id);
    setPriceDraft(null);
  }

  async function fetchReplyAttachments(config: SupplierMailConfig) {
    setOpeningAttachmentId(config.id);
    try {
      const response = await fetch(`/api/price-requests/contacts/${config.id}/adjuntos`, { cache: "no-store" });
      const data = (await response.json()) as { attachments?: { name: string; url: string }[]; message?: string };
      if (!response.ok) throw new Error(data.message || "No pude abrir la respuesta del proveedor.");
      const attachments = data.attachments ?? [];
      if (attachments.length) return attachments;
      setMailStatus({ tone: "error", text: `Todavía no está ubicado el adjunto de ${config.supplier}: tocá "Revisar respuestas" y probá de nuevo.` });
    } catch (error) {
      setMailStatus({ tone: "error", text: error instanceof Error ? error.message : "No pude abrir la respuesta del proveedor." });
    } finally {
      setOpeningAttachmentId(null);
    }
    return null;
  }

  // Abre el adjunto de la respuesta en la misma pestaña; si trae varios, los lista debajo.
  async function openReplyAttachment(config: SupplierMailConfig) {
    const attachments = await fetchReplyAttachments(config);
    if (attachments?.length === 1) window.location.assign(attachments[0].url);
    else if (attachments) setReplyAttachments((current) => ({ ...current, [config.id]: attachments }));
  }

  const activeSupplierCount = suppliers.filter((config) => config.active).length;
  const repliedSupplierCount = suppliers.filter((config) => config.repliedAt).length;
  const supplierNeedle = supplierQuery.trim().toLowerCase();
  // Sin respuesta: activos que no contestaron el último pedido.
  const noReply = (config: SupplierMailConfig) => config.active && !config.repliedAt;
  const noReplyCount = suppliers.filter(noReply).length;
  const visibleSuppliers = suppliers.filter((config) =>
    (!onlyNoReply || noReply(config)) &&
    (!supplierNeedle || [config.supplier, config.contactName, config.email].some((value) => value.toLowerCase().includes(supplierNeedle))),
  );

  async function downloadNoReply() {
    const XLSX = await import("xlsx");
    const rows = suppliers.filter(noReply).sort((a, b) => a.supplier.localeCompare(b.supplier, "es")).map((config) => ({
      Proveedor: config.supplier,
      Contacto: config.contactName,
      Correo: config.email,
      "Último envío": formatDate(config.lastSent),
      Reconsulta: formatDate(config.lastFollowUpAt),
    }));
    const sheet = XLSX.utils.json_to_sheet(rows);
    sheet["!cols"] = [{ wch: 32 }, { wch: 24 }, { wch: 34 }, { wch: 13 }, { wch: 13 }];
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, "Sin respuesta");
    XLSX.writeFile(book, `Proveedores sin respuesta ${new Date().toLocaleDateString("es-AR").replaceAll("/", "-")}.xlsx`);
  }

  return (
    <>
      <PageHeader title="Solicitudes y base de precios" />

      <PriceListsInbox
        groups={receivedLists}
        history={listHistory}
        loaded={receivedLoaded}
        busy={importProcessing || importSaving}
        onReview={(group) => void reviewReceivedLists(group)}
        onDiscard={(group) => void discardReceivedLists(group)}
      />

      <section className="card mb-5 overflow-hidden">
        <div className="flex flex-col gap-3 bg-[#edf4fc] px-5 py-3 sm:flex-row sm:items-center sm:justify-between">
          <button
            type="button"
            onClick={() => setSuppliersOpen((open) => !open)}
            aria-expanded={suppliersOpen}
            className="flex min-w-0 items-center gap-3 text-left"
          >
            <ChevronDown size={18} className={`shrink-0 text-[#0b5bbb] transition ${suppliersOpen ? "" : "-rotate-90"}`} />
            <div className="min-w-0">
              <div className="eyebrow">Envío mensual</div>
              <h2 className="mt-0.5 text-sm font-black text-[#10233f]">
                Proveedores y destinatarios
              </h2>
              <p
                className="mt-0.5 text-[11px] font-semibold text-[#5a6a82]"
                title={'Los proveedores activos reciben solos el pedido de catálogo el primer día hábil de cada mes. El botón de prueba envía ahora mismo a la casilla cargada. Las respuestas se revisan todos los días a las 14:00 o con "Revisar respuestas".'}
              >
                {activeSupplierCount} activos · {repliedSupplierCount} contestaron · pedido el 1.er día hábil del mes
                {!suppliersOpen && suppliers.length > 0 && " · tocá para ver la lista"}
              </p>
            </div>
          </button>
          <div className="flex flex-wrap gap-2">
            <Link
              href="/configuracion?seccion=correos"
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#dbe4ef] bg-white px-3 text-xs font-bold text-[#334b6b] hover:bg-[#f2f6fb]"
            >
              <Pencil size={14} /> Textos de los correos
            </Link>
            <Button size="sm" variant="secondary" onClick={() => void checkReplies()} disabled={checkingReplies}>
              {checkingReplies ? <LoaderCircle size={15} className="animate-spin" /> : <RefreshCw size={15} />} Revisar respuestas
            </Button>
            <Button size="sm" onClick={openNewSupplier}>
              <Plus size={15} /> Nuevo proveedor
            </Button>
          </div>
        </div>

        {mailStatus && (
          <div
            className={`mx-5 my-3 rounded-xl px-3 py-2 text-xs font-bold ${
              mailStatus.tone === "success"
                ? "bg-[#e7f6ec] text-[#297a45]"
                : "bg-[#fce9e8] text-[#a43d39]"
            }`}
          >
            {mailStatus.text}
          </div>
        )}

        {suppliersOpen && (
        <>
        <div className="flex flex-wrap items-center justify-between gap-2 border-y border-[#dbe4ef] bg-white px-4 py-2">
          <div className="relative w-full max-w-[280px]">
            <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#5a6a82]" />
            <input
              value={supplierQuery}
              onChange={(event) => setSupplierQuery(event.target.value)}
              aria-label="Buscar proveedor, contacto o correo"
              placeholder="Buscar proveedor, contacto o correo"
              className="h-8 w-full rounded-lg border border-[#dbe4ef] bg-[#f8fafd] pl-8 pr-3 text-[11px] outline-none focus:border-[#7da4d3]"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1.5 text-[11px] font-bold text-[#334b6b]">
              <input type="checkbox" checked={onlyNoReply} onChange={(event) => setOnlyNoReply(event.target.checked)} />
              Solo sin respuesta ({noReplyCount})
            </label>
            <Button size="sm" variant="secondary" onClick={() => void downloadNoReply()} disabled={noReplyCount === 0}>
              <Download size={13} /> Excel sin respuesta
            </Button>
          </div>
          <span className="text-[11px] font-semibold text-[#5a6a82]">
            Casilla de salida: <span className="font-mono">SMTP_FROM</span> del servidor (o <span className="font-mono">SMTP_USER</span>).
          </span>
        </div>
        <div className="max-h-[340px] overflow-auto">
          <table className="w-full min-w-[980px] text-left text-[11px]">
            <thead className="sticky top-0 z-[1]">
              <tr className="border-b border-[#dbe4ef] bg-[#f8fafd] font-bold text-[#334b6b]">
                <th className="px-3 py-2">Proveedor</th>
                <th className="px-2 py-2">Contacto</th>
                <th className="px-2 py-2 text-center">Último envío</th>
                <th className="px-2 py-2 text-center">Respuesta</th>
                <th className="px-2 py-2 text-center">Reconsulta</th>
                <th className="px-2 py-2 text-center">Estado</th>
                <th className="px-2 py-2 text-center">Prueba</th>
                <th className="px-2 py-2 text-center">Acción</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#e7edf4]">
              {visibleSuppliers.map((config) => (
                <tr key={config.id} className="hover:bg-[#f8fafd]">
                  <td className="px-3 py-1.5 font-bold text-[#10233f]">
                    {config.supplier}
                  </td>
                  <td className="px-2 py-1.5 text-[#425979]">
                    <div className="font-semibold">{config.contactName}</div>
                    <span className="inline-flex items-center gap-1 text-[11px] text-[#5a6a82]">
                      <Mail size={11} className="text-[#0b5bbb]" />
                      {config.email}
                    </span>
                  </td>
                  <td className="px-2 py-1.5 text-center text-[#425979]">
                    {formatDate(config.lastSent)}
                  </td>
                  <td className="px-2 py-1.5 text-center">
                    {config.repliedAt ? (
                      <>
                      <span title={`Contestó el ${formatDate(config.repliedAt)}${config.replyHasAttachment ? " con adjunto" : " sin adjunto"}`}>
                        <Badge tone="success">
                          Sí {config.replyHasAttachment && <Paperclip size={11} aria-label="con adjunto" />}
                        </Badge>
                      </span>
                      {config.replyHasAttachment && (
                        <div className="mt-0.5">
                          {replyAttachments[config.id] ? (
                            replyAttachments[config.id].map((attachment) => (
                              <div key={attachment.url} className="flex items-center justify-center gap-2 text-[11px] font-bold text-[#0b5bbb]">
                                <a href={attachment.url} className="block max-w-[160px] truncate hover:underline" title={attachment.name}>
                                  {attachment.name}
                                </a>
                                {isPriceFile(attachment.name) && (
                                  <button type="button" onClick={() => void importReplyAttachment(config, attachment)} disabled={openingAttachmentId === config.id || importProcessing} className="inline-flex shrink-0 items-center gap-1 hover:underline disabled:text-[#8a99ad]">
                                    <Upload size={11} /> Cargar
                                  </button>
                                )}
                              </div>
                            ))
                          ) : (
                            <div className="flex flex-col items-center gap-0.5">
                            <button
                              type="button"
                              onClick={() => void openReplyAttachment(config)}
                              disabled={openingAttachmentId === config.id}
                              className="inline-flex items-center gap-1 text-[11px] font-bold text-[#0b5bbb] hover:underline disabled:text-[#8a99ad]"
                            >
                              {openingAttachmentId === config.id ? <LoaderCircle size={11} className="animate-spin" /> : <Paperclip size={11} />}
                              Ver adjunto
                            </button>
                            <button
                              type="button"
                              onClick={() => void importFromReply(config)}
                              disabled={openingAttachmentId === config.id || importProcessing}
                              className="inline-flex items-center gap-1 text-[11px] font-bold text-[#0b5bbb] hover:underline disabled:text-[#8a99ad]"
                            >
                              <Upload size={11} /> Cargar precios
                            </button>
                            </div>
                          )}
                        </div>
                      )}
                      </>
                    ) : (
                      <span title={config.repliesCheckedAt ? `Revisado el ${formatDate(config.repliesCheckedAt)}` : "Todavía no se revisó"}>
                        <Badge tone="neutral">No</Badge>
                      </span>
                    )}
                  </td>
                  <td className="px-2 py-1.5 text-center">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => void sendFollowUp(config)}
                      disabled={!config.lastSent || followUpId === config.id}
                      title={!config.lastSent ? "Todavía no se mandó el pedido del mes" : config.lastFollowUpAt ? `Última reconsulta: ${formatDate(config.lastFollowUpAt)}` : undefined}
                      className="h-7 px-2.5 text-[11px]"
                    >
                      {followUpId === config.id ? <LoaderCircle size={13} className="animate-spin" /> : <Send size={13} />}
                      Reconsulta
                    </Button>
                    {config.lastFollowUpAt && <div className="mt-0.5 text-[11px] text-[#5a6a82]">{formatDate(config.lastFollowUpAt)}</div>}
                  </td>
                  <td className="px-2 py-1.5 text-center">
                    <button
                      type="button"
                      onClick={() => toggleSupplier(config.id)}
                    >
                      <Badge tone={config.active ? "success" : "neutral"} dot>
                        {config.active ? "Activo" : "Inactivo"}
                      </Badge>
                    </button>
                  </td>
                  <td className="px-2 py-1.5 text-center">
                    <Button
                      size="sm"
                      onClick={() => sendTestRequest(config)}
                      disabled={sendingId === config.id}
                      className="h-7 px-2.5 text-[11px]"
                    >
                      {sendingId === config.id ? (
                        <LoaderCircle size={13} className="animate-spin" />
                      ) : (
                        <Send size={13} />
                      )}
                      Enviar prueba
                    </Button>
                  </td>
                  <td className="px-2 py-1.5 text-center">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => openSupplierEdit(config)}
                      className="h-7 px-2.5 text-[11px]"
                    >
                      <Pencil size={13} /> Editar
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => deleteSupplier(config)}
                      className="ml-1 h-7 px-2 text-[11px]"
                      aria-label={`Quitar ${config.supplier}`}
                    >
                      <Trash2 size={13} />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {suppliers.length > 0 && visibleSuppliers.length === 0 && (
            <div className="px-5 py-6 text-center text-xs text-[#5a6a82]">Ningún proveedor coincide con la búsqueda.</div>
          )}
        </div>
        {suppliers.length === 0 && (
          <div className="px-5 py-6 text-center text-xs text-[#5a6a82]">
            Todavía no hay proveedores configurados.
          </div>
        )}
        </>
        )}
      </section>

      <section ref={importSection} className="card relative z-10 mb-5 overflow-visible">
        <div className="flex flex-col gap-3 border-b border-[#dbe4ef] bg-[#f8fafd] px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="eyebrow">Importación asistida</div>
            <h2 className="mt-1 text-base font-black text-[#10233f]">
              Cargar lista de precios por archivo
            </h2>
            <p className="mt-1 text-[11px] text-[#5a6a82]">
              Procesá PDF o Excel, revisá la tabla resultante y confirmá recién
              cuando esté todo correcto.
            </p>
          </div>
          <Badge tone={importPreview.length ? "success" : "neutral"} dot>
            {importPreview.length
              ? `${importPreview.length} filas`
              : "Sin preview"}
          </Badge>
        </div>

        <div className="grid gap-3 border-b border-[#e7edf4] p-4 lg:grid-cols-[1fr_120px_120px_minmax(240px,1fr)_auto]">
          <label className="text-[11px] font-extrabold uppercase tracking-wide text-[#5a6a82]">
            Proveedor
            <div
              className="relative mt-2"
              onBlur={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget)) {
                  setSupplierPickerOpen(false);
                }
              }}
            >
              <input
                value={importSupplier}
                onChange={(event) => { setImportSupplier(event.target.value); setReviewing(null); clearImportPreview(); }}
                placeholder="Buscar proveedor"
                className="h-10 w-full rounded-xl border border-[#dbe4ef] bg-white py-0 pl-3 pr-10 text-xs font-semibold normal-case tracking-normal text-[#10233f] outline-none focus:border-[#7da4d3]"
              />
              <button
                type="button"
                onClick={() => setSupplierPickerOpen((open) => !open)}
                className="absolute right-1.5 top-1/2 grid h-7 w-7 -translate-y-1/2 place-items-center rounded-lg text-[#5a6a82] hover:bg-[#edf4fc] hover:text-[#0b5bbb]"
                aria-label="Abrir proveedores"
              >
                <ChevronDown
                  size={16}
                  className={supplierPickerOpen ? "rotate-180" : ""}
                />
              </button>
              {supplierPickerOpen && (
                <div className="absolute left-0 right-0 top-11 z-50 max-h-52 overflow-auto rounded-xl border border-[#dbe4ef] bg-white p-1 shadow-xl">
                  {importSupplierOptions.length > 0 ? (
                    importSupplierOptions.map((supplier) => (
                      <button
                        key={supplier}
                        type="button"
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => {
                          setImportSupplier(supplier);
                          setReviewing(null);
                          clearImportPreview();
                          setSupplierPickerOpen(false);
                        }}
                        className="block h-8 w-full rounded-lg px-3 text-left text-xs font-bold normal-case tracking-normal text-[#10233f] hover:bg-[#edf4fc]"
                      >
                        {supplier}
                      </button>
                    ))
                  ) : (
                    <div className="px-3 py-2 text-[11px] font-semibold normal-case tracking-normal text-[#5a6a82]">
                      Sin coincidencias. Podés escribirlo igual.
                    </div>
                  )}
                </div>
              )}
            </div>
          </label>
          <label className="text-[11px] font-extrabold uppercase tracking-wide text-[#5a6a82]">
            Mes
            <select
              value={importMonth}
              onChange={(event) => { setImportMonth(event.target.value); clearImportPreview(); }}
              className="mt-2 h-10 w-full rounded-xl border border-[#dbe4ef] bg-white px-3 text-xs font-semibold normal-case tracking-normal text-[#10233f] outline-none focus:border-[#7da4d3]"
            >
              {Array.from({ length: 12 }, (_, index) => {
                const value = String(index + 1).padStart(2, "0");
                return (
                  <option key={value} value={value}>
                    {index + 1}
                  </option>
                );
              })}
            </select>
          </label>
          <label className="text-[11px] font-extrabold uppercase tracking-wide text-[#5a6a82]">
            Año
            <input
              type="number"
              value={importYear}
              onChange={(event) => { setImportYear(event.target.value); clearImportPreview(); }}
              className="mt-2 h-10 w-full rounded-xl border border-[#dbe4ef] bg-white px-3 text-xs font-semibold normal-case tracking-normal text-[#10233f] outline-none focus:border-[#7da4d3]"
            />
          </label>
          <label className="text-[11px] font-extrabold uppercase tracking-wide text-[#5a6a82]">
            Archivo
            <input
              type="file"
              accept=".pdf,.xlsx,.xls,.xlsm,.csv"
              onChange={(event) => {
                setImportFile(event.target.files?.[0] ?? null);
                setReviewing(null);
                clearImportPreview();
              }}
              className="mt-2 block h-10 w-full rounded-xl border border-[#dbe4ef] bg-white px-3 py-2 text-xs file:mr-3 file:rounded-lg file:border-0 file:bg-[#e9f1fb] file:px-3 file:py-1 file:text-[11px] file:font-black file:text-[#0b5bbb]"
            />
          </label>
          <div className="flex items-end">
            <Button
              type="button"
              onClick={() => void processImportFile()}
              disabled={importProcessing}
              className="h-10 w-full"
            >
              {importProcessing ? (
                <LoaderCircle size={15} className="animate-spin" />
              ) : (
                <Upload size={15} />
              )}
              Procesar
            </Button>
          </div>
        </div>

        {reviewing && (
          <div className="border-b border-[#e7edf4] bg-[#edf4fc] px-5 py-2 text-[11px] font-semibold text-[#334b6b]">
            Revisando por correo: {reviewing.files.map((item) => item.name).join(", ")}. Si el mes no corresponde, cambialo y tocá Procesar.
          </div>
        )}

        {(importStatus || importWarnings.length > 0 || importNotes.length > 0) && (
          <div className="space-y-2 border-b border-[#e7edf4] px-5 py-3 text-[11px] font-semibold text-[#5a6a82]">
            {importStatus && <div>{importStatus}</div>}
            {importWarnings.map((warning) => (
              <div
                key={warning}
                className="rounded-xl bg-[#fff7e2] px-3 py-2 text-[#8a6417]"
              >
                {warning}
              </div>
            ))}
            {importNotes.length > 0 && (
              <details className="rounded-xl border border-[#e7edf4] px-3 py-2">
                <summary className="cursor-pointer text-[#425979]">Cómo se leyó la lista ({importNotes.length} {importNotes.length === 1 ? "nota" : "notas"})</summary>
                <ul className="mt-2 list-disc space-y-1 pl-4 font-medium">
                  {importNotes.map((note) => <li key={note}>{note}</li>)}
                </ul>
              </details>
            )}
          </div>
        )}

        {(importPreview.length > 0 || importUnmatched.length > 0) && (
          <PriceImportPreviewTable
            rows={importPreview}
            unmatched={importUnmatched}
            selected={importSelected}
            saving={importSaving}
            onSelect={setImportSelected}
            onEdit={updateImportPreview}
            onConfirm={() => void confirmImportPreview()}
          />
        )}
      </section>

      <PriceManualWorkspace
        onPricesChanged={() => {
          if (pricesLoaded) void loadPrices();
        }}
      />

      <section className="card overflow-hidden">
        <div className="flex flex-col gap-3 border-b border-[#dbe4ef] px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="eyebrow">Modo consulta</div>
            <h2 className="mt-1 text-base font-black text-[#10233f]">
              Base histórica de precios
            </h2>
            <p className="mt-1 text-[11px] text-[#5a6a82]">
              Información recibida, estructurada y editable.
            </p>
          </div>
        </div>

        <div className="border-b border-[#e7edf4] p-4">
          <div className="grid gap-3 md:grid-cols-[1.2fr_0.8fr_0.8fr_auto]">
            <label className="text-[11px] font-extrabold uppercase tracking-wide text-[#5a6a82]">
              Proveedor
              <select
                value={selectedSupplier}
                onChange={(event) => {
                  setSelectedSupplier(event.target.value);
                  setPricesLoaded(false);
                }}
                className="mt-2 h-10 w-full rounded-xl border border-[#dbe4ef] bg-[#f8fafd] px-3 text-xs font-semibold normal-case tracking-normal text-[#10233f] outline-none focus:border-[#7da4d3]"
              >
                <option value="all">Todos</option>
                {priceOptions.suppliers.map((supplier) => (
                  <option key={supplier} value={supplier}>
                    {supplier}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-[11px] font-extrabold uppercase tracking-wide text-[#5a6a82]">
              Mes
              <select
                value={selectedMonth}
                onChange={(event) => {
                  setSelectedMonth(event.target.value);
                  setPricesLoaded(false);
                }}
                className="mt-2 h-10 w-full rounded-xl border border-[#dbe4ef] bg-[#f8fafd] px-3 text-xs font-semibold normal-case tracking-normal text-[#10233f] outline-none focus:border-[#7da4d3]"
              >
                <option value="all">Todos</option>
                {priceOptions.months.map((month) => (
                  <option key={month} value={month}>
                    {Number(month)}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-[11px] font-extrabold uppercase tracking-wide text-[#5a6a82]">
              Año
              <select
                value={selectedYear}
                onChange={(event) => {
                  setSelectedYear(event.target.value);
                  setPricesLoaded(false);
                }}
                className="mt-2 h-10 w-full rounded-xl border border-[#dbe4ef] bg-[#f8fafd] px-3 text-xs font-semibold normal-case tracking-normal text-[#10233f] outline-none focus:border-[#7da4d3]"
              >
                <option value="all">Todos</option>
                {priceOptions.years.map((year) => (
                  <option key={year} value={year}>
                    {year}
                  </option>
                ))}
              </select>
            </label>
            <Button
              type="button"
              onClick={loadPrices}
              disabled={!canLoadPrices}
              className="mt-5 h-10"
            >
              {pricesFetching ? "Cargando..." : "Cargar precios"}
            </Button>
          </div>
          <div className="relative mt-3 max-w-sm">
            <Search
              size={14}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-[#5a6a82]"
            />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              aria-label="Buscar proveedor o código único"
              placeholder="Buscar proveedor o código único..."
              className="h-10 w-full rounded-xl border border-[#dbe4ef] bg-[#f8fafd] pl-9 pr-3 text-xs outline-none focus:border-[#7da4d3]"
            />
          </div>
        </div>

        <div className="max-h-[65vh] overflow-auto">
          <table className="w-full min-w-[860px] text-left text-[11px]">
            <thead className="sticky top-0 z-10">
              <tr className="border-b border-[#dbe4ef] bg-[#edf4fc] font-bold text-[#334b6b]">
                <th className="px-3 py-2">
                  <div>Proveedor</div>
                  <div className="relative mt-1">
                    <Search
                      size={10}
                      className="absolute left-1.5 top-1/2 -translate-y-1/2 text-[#5a6a82]"
                    />
                    <input
                      value={supplierSearch}
                      onChange={(event) =>
                        setSupplierSearch(event.target.value)
                      }
                      aria-label="Buscar proveedor"
                      className="h-5 w-full rounded border border-[#b8c8d8] bg-white py-0 pl-5 pr-1 text-[11px] font-semibold text-[#10233f] outline-none focus:border-[#0b5bbb]"
                    />
                  </div>
                </th>
                <th className="px-3 py-2">
                  <div>Código único</div>
                  <div className="relative mt-1">
                    <Search
                      size={10}
                      className="absolute left-1.5 top-1/2 -translate-y-1/2 text-[#5a6a82]"
                    />
                    <input
                      value={uniqueCodeSearch}
                      onChange={(event) =>
                        setUniqueCodeSearch(event.target.value)
                      }
                      aria-label="Buscar código único"
                      className="h-5 w-full rounded border border-[#b8c8d8] bg-white py-0 pl-5 pr-1 text-[11px] font-semibold text-[#10233f] outline-none focus:border-[#0b5bbb]"
                    />
                  </div>
                </th>
                <th className="px-2 py-2 text-center">Día</th>
                <th className="px-2 py-2 text-center">Mes</th>
                <th className="px-2 py-2 text-center">Año</th>
                <th className="px-2 py-2 text-right">Costo DG</th>
                <th className="px-2 py-2 text-right">IVA %</th>
                <th className="px-2 py-2 text-right">Precio público</th>
                <th className="px-2 py-2 text-right">Markup %</th>
                <th className="px-2 py-2 text-center">Acción</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#e7edf4]">
              {visiblePrices.map((record, index) => {
                const editing = editingPriceId === record.id && priceDraft;
                const date = (
                  editing ? priceDraft.informedAt : record.informedAt
                ).split("-");
                const inputClass =
                  "h-6 w-full min-w-16 rounded-md border border-[#b9cce3] bg-white px-1.5 text-right text-[11px] outline-none focus:border-[#0b5bbb]";
                const dateInputClass =
                  "h-6 w-11 rounded-md border border-[#b9cce3] bg-white px-1 text-center text-[11px] outline-none focus:border-[#0b5bbb]";

                return (
                  <tr
                    key={`${record.id}-${index}`}
                    className={editing ? "bg-[#edf4fc]" : "hover:bg-[#f8fafd]"}
                  >
                    <td className="px-3 py-2">
                      {editing ? (
                        <input
                          value={priceDraft.supplier}
                          onChange={(event) =>
                            updatePriceDraft("supplier", event.target.value)
                          }
                          className={`${inputClass} text-left`}
                        />
                      ) : (
                        <span className="font-bold text-[#10233f]">
                          {record.supplier}
                        </span>
                      )}
                    </td>
                    <td className="px-2 py-2">
                      {editing ? (
                        <input
                          value={priceDraft.uniqueCode}
                          onChange={(event) =>
                            updatePriceDraft("uniqueCode", event.target.value)
                          }
                          className={`${inputClass} text-left font-mono`}
                        />
                      ) : (
                        <span className="font-mono text-[#425979]">
                          {record.uniqueCode}
                        </span>
                      )}
                    </td>
                    <td className="px-2 py-2 text-center">
                      {editing ? (
                        <input
                          type="number"
                          min="1"
                          max="31"
                          value={Number(date[2])}
                          onChange={(event) =>
                            updatePriceDatePart("day", event.target.value)
                          }
                          className={dateInputClass}
                        />
                      ) : (
                        date[2]
                      )}
                    </td>
                    <td className="px-2 py-2 text-center">
                      {editing ? (
                        <input
                          type="number"
                          min="1"
                          max="12"
                          value={Number(date[1])}
                          onChange={(event) =>
                            updatePriceDatePart("month", event.target.value)
                          }
                          className={dateInputClass}
                        />
                      ) : (
                        date[1]
                      )}
                    </td>
                    <td className="px-2 py-2 text-center">
                      {editing ? (
                        <input
                          type="number"
                          min="2000"
                          value={Number(date[0])}
                          onChange={(event) =>
                            updatePriceDatePart("year", event.target.value)
                          }
                          className="h-6 w-14 rounded-md border border-[#b9cce3] bg-white px-1 text-center text-[11px] outline-none focus:border-[#0b5bbb]"
                        />
                      ) : (
                        date[0]
                      )}
                    </td>
                    <td className="px-2 py-2 text-right">
                      {editing ? (
                        <input
                          type="number"
                          value={priceDraft.costDg}
                          onChange={(event) =>
                            updatePriceDraft("costDg", event.target.value)
                          }
                          className={inputClass}
                        />
                      ) : (
                        formatNumber(record.costDg)
                      )}
                    </td>
                    <td className="px-2 py-2 text-right">
                      {editing ? (
                        <input
                          type="number"
                          step="0.01"
                          value={priceDraft.vatRate}
                          onChange={(event) =>
                            updatePriceDraft("vatRate", event.target.value)
                          }
                          className={inputClass}
                        />
                      ) : (
                        formatNumber(record.vatRate)
                      )}
                    </td>
                    <td className="px-2 py-2 text-right">
                      {editing ? (
                        <input
                          type="number"
                          value={priceDraft.publicPrice}
                          onChange={(event) =>
                            updatePriceDraft("publicPrice", event.target.value)
                          }
                          className={inputClass}
                        />
                      ) : (
                        formatNumber(record.publicPrice)
                      )}
                    </td>
                    <td className="px-2 py-2 text-right">
                      {editing ? (
                        <div className="h-6 rounded-md border border-[#dbe4ef] bg-[#f8fafd] px-1.5 py-1 text-right text-[11px] font-bold text-[#425979]">
                          {formatNumber(priceDraft.markup)}
                        </div>
                      ) : (
                        formatNumber(record.markup)
                      )}
                    </td>
                    <td className="px-2 py-2 text-center">
                      {editing ? (
                        <div className="flex justify-center gap-1">
                          <Button size="sm" onClick={savePriceEdit}>
                            <Save size={13} /> Guardar
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                              setEditingPriceId(null);
                              setPriceDraft(null);
                            }}
                          >
                            Cancelar
                          </Button>
                        </div>
                      ) : (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => startPriceEdit(record)}
                        >
                          {savedId === record.id ? (
                            <Check size={13} />
                          ) : (
                            <Pencil size={13} />
                          )}
                          {savedId === record.id ? "Guardado" : "Editar"}
                        </Button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {filteredPrices.length === 0 && (
          <div className="px-5 py-12 text-center text-xs text-[#5a6a82]">
            {pricesLoading
              ? "Cargando base de precios..."
              : !pricesLoaded
                ? "Tocá Cargar precios para consultar la base."
                : "No hay precios para mostrar."}
          </div>
        )}
        <div className="border-t border-[#e7edf4] bg-[#f8fafd] px-3 py-2 text-[11px] font-semibold text-[#5a6a82]">
          {priceResultTotal > visiblePrices.length
            ? `${visiblePrices.length} de ${priceResultTotal} registros de precio`
            : `${visiblePrices.length} registros de precio`}
        </div>
      </section>

      {supplierModalOpen && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/45 p-4">
          <button
            className="absolute inset-0"
            aria-label="Cerrar"
            onClick={() => setSupplierModalOpen(false)}
          />
          <form
            onSubmit={saveSupplier}
            className="relative w-full max-w-lg rounded-3xl bg-white p-6 shadow-2xl"
          >
            <button
              type="button"
              onClick={() => setSupplierModalOpen(false)}
              className="absolute right-5 top-5 rounded-lg p-2 text-[#5a6a82] hover:bg-[#edf4fc]"
            >
              <X size={18} />
            </button>
            <div className="eyebrow">Envío mensual</div>
            <h2 className="mt-2 text-xl font-black text-[#10233f]">
              {editingSupplierId ? "Editar proveedor" : "Configurar proveedor"}
            </h2>
            <div className="mt-6 grid gap-4">
              <label className="text-[11px] font-extrabold text-[#334b6b]">
                Proveedor *
                <datalist id="mail-supplier-options">
                  {allSupplierOptions.map((supplier) => (
                    <option key={supplier} value={supplier} />
                  ))}
                </datalist>
                <input
                  value={supplierForm.supplier}
                  list="mail-supplier-options"
                  onChange={(event) =>
                    setSupplierForm({
                      ...supplierForm,
                      supplier: event.target.value,
                    })
                  }
                  className="mt-2 h-11 w-full rounded-xl border border-[#dbe4ef] px-3 text-xs outline-none focus:border-[#7da4d3]"
                />
              </label>
              <label className="text-[11px] font-extrabold text-[#334b6b]">
                Persona que recibe el correo *
                <input
                  value={supplierForm.contactName}
                  onChange={(event) =>
                    setSupplierForm({
                      ...supplierForm,
                      contactName: event.target.value,
                    })
                  }
                  placeholder="Nombre y apellido"
                  className="mt-2 h-11 w-full rounded-xl border border-[#dbe4ef] px-3 text-xs outline-none focus:border-[#7da4d3]"
                />
              </label>
              <label className="text-[11px] font-extrabold text-[#334b6b]">
                Correo electrónico *
                <input
                  type="text"
                  inputMode="email"
                  autoComplete="off"
                  value={supplierForm.email}
                  onChange={(event) =>
                    setSupplierForm({
                      ...supplierForm,
                      email: event.target.value,
                    })
                  }
                  placeholder="persona@proveedor.com"
                  className="mt-2 h-11 w-full rounded-xl border border-[#dbe4ef] px-3 text-xs outline-none focus:border-[#7da4d3]"
                />
                <span className="mt-1 block text-[11px] font-semibold text-[#5a6a82]">Si son varios, separalos con coma: el pedido les llega a todos.</span>
              </label>
              <div className="rounded-xl bg-[#edf4fc] px-2 py-2 text-[11px] text-[#425979]">
                Programación fija: primer día hábil de cada mes, solo si el proveedor está activo. Para probar ahora, usá
                &quot;Enviar prueba&quot; en la tabla.
              </div>
            </div>
            {supplierError && (
              <div className="mt-4 rounded-xl bg-[#fce9e8] px-2 py-2 text-xs font-bold text-[#a43d39]">
                {supplierError}
              </div>
            )}
            <div className="mt-6 flex justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setSupplierModalOpen(false)}
              >
                Cancelar
              </Button>
              <Button type="submit">Guardar proveedor</Button>
            </div>
          </form>
        </div>
      )}

    </>
  );
}
