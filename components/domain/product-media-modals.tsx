"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Download, FileText, Image as ImageIcon, Trash2, Upload, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  descriptionRowsFromSheet,
  matchImageFiles,
  parseImageSize,
  previewDescriptions,
  type DescriptionPreview,
} from "@/lib/product-images";

// Módulos de Productos: imágenes (subida en masa, medida por cliente y descarga) y descripciones en masa.

type MediaProduct = { code: string; name: string; supplierCode?: string; imageUrl?: string; description?: string; active: boolean };
type FieldUpdate = { code: string; value: string };
type ClientSize = { client: string; width: number; height: number; updatedBy: string; updatedAt: string };

const LIMIT_UPLOAD = 500;

function Modal({ title, subtitle, onClose, children, footer }: {
  title: string; subtitle?: string; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col rounded-2xl bg-white shadow-2xl">
        <div className="flex items-start justify-between border-b border-[#dbe4ef] px-6 py-4">
          <div>
            <div className="text-sm font-extrabold text-[#10233f]">{title}</div>
            {subtitle && <div className="mt-0.5 text-[11px] text-[#5a6a82]">{subtitle}</div>}
          </div>
          <button type="button" onClick={onClose} className="rounded p-1 text-[#5a6a82] hover:bg-[#edf4fc]" aria-label="Cerrar">
            <X size={16} />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-auto px-6 py-4 text-[11px] text-[#10233f]">{children}</div>
        {footer && <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[#dbe4ef] px-6 py-3">{footer}</div>}
      </div>
    </div>
  );
}

async function patchFields(field: "imageUrl" | "description", items: FieldUpdate[]) {
  const res = await fetch("/api/local-db/products/fields", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ field, items }),
  });
  const data = (await res.json().catch(() => null)) as { updated?: number; unchanged?: number; missing?: number; message?: string } | null;
  if (!res.ok) throw new Error(data?.message || "No pude guardar los cambios.");
  return data ?? {};
}

async function saveBlob(res: Response, fallback: string) {
  const disposition = res.headers.get("Content-Disposition") ?? "";
  const encoded = disposition.match(/filename\*=UTF-8''([^;]+)/)?.[1];
  const plainName = disposition.match(/filename="([^"]+)"/)?.[1];
  const url = URL.createObjectURL(await res.blob());
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = encoded ? decodeURIComponent(encoded) : plainName || fallback;
  anchor.click();
  URL.revokeObjectURL(url);
}

// ── Imágenes ─────────────────────────────────────────────────────────────────

type PendingFile = { file: File; code: string | null; via: "code" | "supplierCode" | null; hasImage: boolean; replace: boolean };

export function ProductImagesModal({ products, selectedCodes, onClose, onUpdated }: {
  products: MediaProduct[];
  selectedCodes: string[];
  onClose: () => void;
  onUpdated: (field: "imageUrl", updates: FieldUpdate[]) => void;
}) {
  const [tab, setTab] = useState<"upload" | "download" | "sizes">("upload");
  const [pending, setPending] = useState<PendingFile[]>([]);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState("");
  const [notice, setNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const [sizes, setSizes] = useState<ClientSize[]>([]);
  const [clients, setClients] = useState<string[]>([]);
  const [sizeClient, setSizeClient] = useState("");
  const [sizeText, setSizeText] = useState("");
  const [downloadClient, setDownloadClient] = useState("");
  const [onlySelected, setOnlySelected] = useState(selectedCodes.length > 0);
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    fetch("/api/local-db/products/image-sizes")
      .then((res) => (res.ok ? res.json() : { sizes: [], clients: [] }))
      .then((data: { sizes: ClientSize[]; clients: string[] }) => { setSizes(data.sizes ?? []); setClients(data.clients ?? []); })
      .catch(() => undefined);
  }, []);

  const withImage = products.filter((product) => product.active && product.imageUrl).length;
  const activeCount = products.filter((product) => product.active).length;
  const sizeOf = (client: string) => sizes.find((size) => size.client.toLowerCase() === client.toLowerCase());

  function pickFiles(files: FileList | null) {
    if (!files?.length) return;
    const list = [...files].filter((file) => /\.(jpe?g|png|webp|gif)$/i.test(file.name)).slice(0, LIMIT_UPLOAD);
    const matches = matchImageFiles(list.map((file) => file.name), products);
    setPending(list.map((file, index) => ({ file, ...matches[index], replace: !matches[index].hasImage })));
    setNotice(files.length > list.length ? { kind: "error", text: `Se tomaron ${list.length} imágenes (JPG, PNG, WEBP o GIF, hasta ${LIMIT_UPLOAD} por vez).` } : null);
  }

  // Una imagen por producto: si dos archivos son del mismo código, se usa el primero.
  const toUpload = useMemo(() => {
    const seen = new Set<string>();
    return pending.filter((item) => {
      if (!item.code || !item.replace || seen.has(item.code)) return false;
      seen.add(item.code);
      return true;
    });
  }, [pending]);

  async function upload() {
    if (toUpload.length === 0 || uploading) return;
    setUploading(true);
    setNotice(null);
    const updates: FieldUpdate[] = [];
    let failed = 0;
    try {
      for (let index = 0; index < toUpload.length; index += 1) {
        const item = toUpload[index];
        setProgress(`Subiendo ${index + 1} de ${toUpload.length}...`);
        const body = new FormData();
        body.append("file", item.file);
        const res = await fetch("/api/local-db/products/image", { method: "POST", body });
        const data = (await res.json().catch(() => null)) as { ok?: boolean; url?: string } | null;
        if (res.ok && data?.ok && data.url) updates.push({ code: item.code!, value: data.url });
        else failed += 1;
      }
      setProgress("Guardando en los productos...");
      if (updates.length) await patchFields("imageUrl", updates);
      onUpdated("imageUrl", updates);
      setPending([]);
      setNotice({ kind: failed ? "error" : "ok", text: `Se cargaron ${updates.length} imagen${updates.length === 1 ? "" : "es"}.${failed ? ` ${failed} no se pudieron subir.` : ""}` });
    } catch (error) {
      setNotice({ kind: "error", text: error instanceof Error ? error.message : "No pude cargar las imágenes." });
    } finally {
      setUploading(false);
      setProgress("");
    }
  }

  async function saveSize(client: string, remove = false) {
    const size = remove ? null : parseImageSize(sizeText);
    if (!client || (!remove && !size)) {
      setNotice({ kind: "error", text: "Escribí la medida en píxeles, por ejemplo 800x800 (de 50 a 5000 por lado)." });
      return;
    }
    const res = await fetch("/api/local-db/products/image-sizes", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(remove ? { client, remove: true } : { client, ...size }),
    });
    const data = (await res.json().catch(() => null)) as { sizes?: ClientSize[]; message?: string } | null;
    if (!res.ok) {
      setNotice({ kind: "error", text: data?.message || "No pude guardar la medida." });
      return;
    }
    setSizes(data?.sizes ?? []);
    setSizeText("");
    setSizeClient("");
    setNotice({ kind: "ok", text: remove ? `Se quitó la medida de ${client}.` : `Medida de ${client} guardada.` });
  }

  async function downloadZip() {
    if (downloading) return;
    if (!downloadClient && !onlySelected) {
      setNotice({ kind: "error", text: "Elegí un cliente o tildá productos en la tabla." });
      return;
    }
    setDownloading(true);
    setNotice(null);
    try {
      const res = await fetch("/api/local-db/products/images/zip", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ client: downloadClient, codes: onlySelected ? selectedCodes : undefined }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { message?: string } | null;
        throw new Error(data?.message || "No pude armar el ZIP.");
      }
      const count = Number(res.headers.get("X-Images") ?? "0");
      const missing = Number(res.headers.get("X-Missing-Images") ?? "0");
      await saveBlob(res, "imagenes.zip");
      setNotice({ kind: "ok", text: `Descargadas ${count} imagen${count === 1 ? "" : "es"}.${missing ? ` ${missing} archivo${missing === 1 ? "" : "s"} no se encontraron.` : ""}` });
    } catch (error) {
      setNotice({ kind: "error", text: error instanceof Error ? error.message : "No pude armar el ZIP." });
    } finally {
      setDownloading(false);
    }
  }

  const tabButton = (key: typeof tab, label: string) => (
    <button
      type="button"
      onClick={() => { setTab(key); setNotice(null); }}
      className={`rounded-lg px-3 py-1.5 text-[11px] font-bold ${tab === key ? "bg-[#1d5fa8] text-white" : "bg-[#edf4fc] text-[#334b6b] hover:bg-[#dfeafb]"}`}
    >
      {label}
    </button>
  );
  const downloadSize = downloadClient ? sizeOf(downloadClient) : undefined;

  return (
    <Modal
      title="Imágenes de productos"
      subtitle={`${withImage} de ${activeCount} productos activos tienen imagen`}
      onClose={onClose}
      footer={tab === "upload" ? (
        <>
          {progress && <span className="mr-auto text-[11px] font-bold text-[#5a6a82]">{progress}</span>}
          <Button type="button" variant="secondary" size="sm" onClick={onClose} className="h-8 text-[11px]">Cerrar</Button>
          <Button type="button" size="sm" onClick={() => void upload()} disabled={uploading || toUpload.length === 0} className="h-8 text-[11px]">
            <Upload size={13} /> {uploading ? "Cargando..." : `Cargar ${toUpload.length} imagen${toUpload.length === 1 ? "" : "es"}`}
          </Button>
        </>
      ) : (
        <Button type="button" variant="secondary" size="sm" onClick={onClose} className="h-8 text-[11px]">Cerrar</Button>
      )}
    >
      <div className="mb-3 flex flex-wrap gap-2">
        {tabButton("upload", "Cargar en masa")}
        {tabButton("download", "Descargar")}
        {tabButton("sizes", "Medida por cliente")}
      </div>
      {notice && (
        <div className={`mb-3 rounded-lg border px-3 py-2 ${notice.kind === "error" ? "border-[#f0c4c2] bg-[#fce9e8] text-[#b7433f]" : "border-[#cfe8d8] bg-[#eef8f1] text-[#1f7a4d]"}`}>
          {notice.text}
        </div>
      )}

      {tab === "upload" && (
        <div>
          <p className="mb-2 text-[#5a6a82]">
            Elegí las fotos (pueden ser muchas juntas). Cada archivo se une con su producto por el nombre: el código único
            (<b>421000005.jpg</b>) o el código del proveedor (<b>AF2050.png</b>). Las que tengan &quot;_1&quot;, &quot;-2&quot; o &quot;(1)&quot; al final también se reconocen.
          </p>
          <input ref={fileRef} type="file" multiple accept="image/png,image/jpeg,image/webp,image/gif" className="hidden"
            onChange={(event) => { pickFiles(event.target.files); event.target.value = ""; }} />
          <Button type="button" variant="secondary" size="sm" onClick={() => fileRef.current?.click()} disabled={uploading} className="h-8 text-[11px]">
            <ImageIcon size={13} /> Elegir imágenes
          </Button>
          {pending.length > 0 && (
            <>
              <div className="mt-3 flex flex-wrap gap-3 text-[11px] font-bold">
                <span className="text-[#1f7a4d]">{pending.filter((item) => item.code).length} reconocidas</span>
                <span className="text-[#b7433f]">{pending.filter((item) => !item.code).length} sin producto</span>
                <span className="text-[#a66a00]">{pending.filter((item) => item.code && item.hasImage).length} de productos que ya tienen imagen (tildá para reemplazarla)</span>
              </div>
              <div className="mt-2 max-h-[46vh] overflow-auto rounded-xl border border-[#dbe4ef]">
                <table className="w-full border-collapse">
                  <thead className="sticky top-0 bg-[#f3f7fc] text-[10px] uppercase text-[#5a6a82]">
                    <tr>
                      <th className="px-2 py-1.5 text-left">Archivo</th>
                      <th className="px-2 py-1.5 text-left">Producto</th>
                      <th className="px-2 py-1.5 text-center">Cargar</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pending.map((item, index) => {
                      const product = item.code ? products.find((p) => p.code === item.code) : undefined;
                      return (
                        <tr key={`${item.file.name}-${index}`} className="border-t border-[#eef2f7]">
                          <td className="px-2 py-1 font-semibold">{item.file.name}</td>
                          <td className="px-2 py-1">
                            {product ? (
                              <span>
                                <b>{product.code}</b> · {product.name}
                                {item.via === "supplierCode" && <span className="text-[#8a9ab0]"> (por código proveedor)</span>}
                                {item.hasImage && <span className="ml-1 rounded bg-[#fff3d6] px-1 text-[10px] font-bold text-[#a66a00]">ya tiene imagen</span>}
                              </span>
                            ) : (
                              <span className="text-[#b7433f]">No hay un producto con ese código</span>
                            )}
                          </td>
                          <td className="px-2 py-1 text-center">
                            <input type="checkbox" disabled={!item.code || uploading} checked={item.replace && !!item.code}
                              onChange={(event) => setPending((current) => current.map((other, i) => (i === index ? { ...other, replace: event.target.checked } : other)))} />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {tab === "download" && (
        <div className="space-y-3">
          <p className="text-[#5a6a82]">
            Con un cliente, sale un ZIP con las imágenes de sus productos vigentes, cada una con el nombre de su <b>código cliente</b> y
            ajustada a la medida que pide ese cliente (si tiene una cargada). Sin cliente, con el código único y la imagen original.
          </p>
          <div className="grid gap-3 md:grid-cols-2">
            <label className="font-extrabold text-[#334b6b]">
              Cliente
              <select value={downloadClient} onChange={(e) => setDownloadClient(e.target.value)}
                className="mt-1 h-8 w-full rounded-lg border border-[#dbe4ef] bg-white px-2 text-[12px] font-normal">
                <option value="">Sin cliente (código único)</option>
                {clients.map((client) => <option key={client}>{client}</option>)}
              </select>
              <span className="mt-1 block font-normal text-[#5a6a82]">
                {downloadClient ? (downloadSize ? `Medida: ${downloadSize.width} × ${downloadSize.height} px` : "Sin medida cargada: van en su tamaño original.") : ""}
              </span>
            </label>
            <label className="mt-5 flex items-center gap-2 font-semibold text-[#334b6b]">
              <input type="checkbox" checked={onlySelected} disabled={selectedCodes.length === 0} onChange={(e) => setOnlySelected(e.target.checked)} />
              Solo los {selectedCodes.length} producto{selectedCodes.length === 1 ? "" : "s"} tildado{selectedCodes.length === 1 ? "" : "s"} en la tabla
            </label>
          </div>
          <Button type="button" size="sm" onClick={() => void downloadZip()} disabled={downloading} className="h-8 text-[11px]">
            <Download size={13} /> {downloading ? "Armando el ZIP..." : "Descargar ZIP"}
          </Button>
          <p className="text-[#8a9ab0]">Para bajar la imagen de un solo producto, abrilo con &quot;Editar&quot; y tocá &quot;Descargar imagen&quot;.</p>
        </div>
      )}

      {tab === "sizes" && (
        <div className="space-y-3">
          <p className="text-[#5a6a82]">
            La medida en píxeles en que cada cliente pide las imágenes. Al descargarlas para ese cliente, la plataforma las ajusta:
            la foto entra entera, centrada sobre fondo blanco, en JPG.
          </p>
          <div className="flex flex-wrap items-end gap-2">
            <label className="font-extrabold text-[#334b6b]">
              Cliente
              <select value={sizeClient} onChange={(e) => { setSizeClient(e.target.value); const s = sizeOf(e.target.value); setSizeText(s ? `${s.width}x${s.height}` : ""); }}
                className="mt-1 block h-8 w-64 rounded-lg border border-[#dbe4ef] bg-white px-2 text-[12px] font-normal">
                <option value="">Elegí un cliente</option>
                {clients.map((client) => <option key={client}>{client}</option>)}
              </select>
            </label>
            <label className="font-extrabold text-[#334b6b]">
              Medida (ancho x alto)
              <input value={sizeText} onChange={(e) => setSizeText(e.target.value)} placeholder="800x800"
                onKeyDown={(e) => { if (e.key === "Enter") void saveSize(sizeClient); }}
                className="mt-1 block h-8 w-32 rounded-lg border border-[#dbe4ef] px-2 text-[12px] font-normal" />
            </label>
            <Button type="button" size="sm" onClick={() => void saveSize(sizeClient)} disabled={!sizeClient} className="h-8 text-[11px]">Guardar medida</Button>
          </div>
          {sizes.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#dbe4ef] px-3 py-4 text-center text-[#5a6a82]">Todavía no hay medidas cargadas.</div>
          ) : (
            <table className="w-full border-collapse overflow-hidden rounded-xl border border-[#dbe4ef]">
              <thead className="bg-[#f3f7fc] text-[10px] uppercase text-[#5a6a82]">
                <tr><th className="px-2 py-1.5 text-left">Cliente</th><th className="px-2 py-1.5 text-left">Medida</th><th className="px-2 py-1.5 text-left">Cargada por</th><th /></tr>
              </thead>
              <tbody>
                {sizes.map((size) => (
                  <tr key={size.client} className="border-t border-[#eef2f7]">
                    <td className="px-2 py-1 font-bold">{size.client}</td>
                    <td className="px-2 py-1">{size.width} × {size.height} px</td>
                    <td className="px-2 py-1 text-[#5a6a82]">{size.updatedBy} · {new Date(size.updatedAt).toLocaleDateString("es-AR")}</td>
                    <td className="px-2 py-1 text-right">
                      <button type="button" onClick={() => { setSizeClient(size.client); setSizeText(`${size.width}x${size.height}`); }}
                        className="mr-1 rounded border border-[#dbe4ef] px-2 py-0.5 font-semibold text-[#334b6b] hover:bg-[#edf4fc]">Cambiar</button>
                      <button type="button" onClick={() => { if (window.confirm(`¿Quitar la medida de ${size.client}?`)) void saveSize(size.client, true); }}
                        className="rounded border border-[#f0c4c2] px-1.5 py-0.5 text-[#b7433f] hover:bg-[#fce9e8]" title="Quitar"><Trash2 size={11} /></button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </Modal>
  );
}

// ── Descripciones ────────────────────────────────────────────────────────────

export function ProductDescriptionsModal({ products, onClose, onUpdated }: {
  products: MediaProduct[];
  onClose: () => void;
  onUpdated: (field: "description", updates: FieldUpdate[]) => void;
}) {
  const [text, setText] = useState("");
  const [preview, setPreview] = useState<DescriptionPreview[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const withDescription = products.filter((product) => product.active && product.description?.trim()).length;
  const activeCount = products.filter((product) => product.active).length;

  function review(rows: unknown[][]) {
    const parsed = descriptionRowsFromSheet(rows);
    if (parsed.length === 0) {
      setNotice({ kind: "error", text: "No encontré filas con código y descripción." });
      setPreview(null);
      return;
    }
    setNotice(null);
    setPreview(previewDescriptions(parsed, products));
  }

  // Lo pegado de Excel llega separado por tabulaciones; una descripción con varias líneas viene entre comillas.
  async function reviewPasted() {
    const XLSX = await import("xlsx");
    const workbook = XLSX.read(text, { type: "string", FS: "\t" });
    const sheet = workbook.Sheets[workbook.SheetNames[0]];
    review(sheet ? XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: false, defval: "" }) : []);
  }

  async function reviewFile(file: File) {
    try {
      const XLSX = await import("xlsx");
      const workbook = XLSX.read(await file.arrayBuffer(), { type: "array" });
      const sheet = workbook.Sheets[workbook.SheetNames[0]];
      review(sheet ? XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: false, defval: "" }) : []);
    } catch {
      setNotice({ kind: "error", text: `No pude leer ${file.name}. Subí un Excel (.xlsx o .xls) o un CSV.` });
    }
  }

  async function downloadTemplate() {
    const XLSX = await import("xlsx");
    const rows = [["Código único", "Producto", "Descripción"], ...products.filter((p) => p.active).map((p) => [p.code, p.name, p.description ?? ""])];
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(rows), "Descripciones");
    XLSX.writeFile(workbook, "descripciones-productos.xlsx");
  }

  const changes = (preview ?? []).filter((row) => row.status === "new" || row.status === "change");

  async function apply() {
    if (changes.length === 0 || saving) return;
    if (changes.some((row) => row.status === "change") &&
      !window.confirm(`Se van a reemplazar ${changes.filter((row) => row.status === "change").length} descripciones que ya estaban cargadas. ¿Seguir?`)) return;
    setSaving(true);
    try {
      const updates = changes.map((row) => ({ code: row.code, value: row.after }));
      const result = await patchFields("description", updates);
      onUpdated("description", updates);
      setPreview(null);
      setText("");
      setNotice({ kind: "ok", text: `Se guardaron ${result.updated ?? updates.length} descripciones.` });
    } catch (error) {
      setNotice({ kind: "error", text: error instanceof Error ? error.message : "No pude guardar las descripciones." });
    } finally {
      setSaving(false);
    }
  }

  const statusLabel: Record<DescriptionPreview["status"], [string, string]> = {
    new: ["Nueva", "bg-[#e8f6ed] text-[#277345]"],
    change: ["Reemplaza", "bg-[#fff3d6] text-[#a66a00]"],
    same: ["Sin cambios", "bg-[#eceff3] text-[#5a6a82]"],
    missing: ["No existe", "bg-[#fce9e8] text-[#b7433f]"],
  };

  return (
    <Modal
      title="Descripciones en masa"
      subtitle={`${withDescription} de ${activeCount} productos activos tienen descripción`}
      onClose={onClose}
      footer={
        <>
          <Button type="button" variant="secondary" size="sm" onClick={onClose} className="h-8 text-[11px]">Cerrar</Button>
          {preview && (
            <Button type="button" size="sm" onClick={() => void apply()} disabled={saving || changes.length === 0} className="h-8 text-[11px]">
              {saving ? "Guardando..." : `Guardar ${changes.length} descripcion${changes.length === 1 ? "" : "es"}`}
            </Button>
          )}
        </>
      }
    >
      {notice && (
        <div className={`mb-3 rounded-lg border px-3 py-2 ${notice.kind === "error" ? "border-[#f0c4c2] bg-[#fce9e8] text-[#b7433f]" : "border-[#cfe8d8] bg-[#eef8f1] text-[#1f7a4d]"}`}>
          {notice.text}
        </div>
      )}
      {!preview ? (
        <div className="space-y-3">
          <p className="text-[#5a6a82]">
            Pegá dos columnas de Excel (<b>código único</b> y <b>descripción</b>) o subí un archivo con esas columnas. Podés bajar la
            planilla con todos los productos activos, completar la columna Descripción y volver a subirla.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="secondary" size="sm" onClick={() => void downloadTemplate()} className="h-8 text-[11px]">
              <Download size={13} /> Bajar planilla
            </Button>
            <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" className="hidden"
              onChange={(event) => { const file = event.target.files?.[0]; if (file) void reviewFile(file); event.target.value = ""; }} />
            <Button type="button" variant="secondary" size="sm" onClick={() => fileRef.current?.click()} className="h-8 text-[11px]">
              <FileText size={13} /> Subir Excel
            </Button>
          </div>
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={10}
            placeholder={"421000005\tFreidora de aire de 5 litros, 1500 W, con 8 programas...\n421000003\tFreidora de aire de 6 litros..."}
            className="w-full rounded-xl border border-[#dbe4ef] p-3 font-mono text-[11px]" />
          <Button type="button" size="sm" onClick={() => void reviewPasted()} disabled={!text.trim()} className="h-8 text-[11px]">Revisar lo pegado</Button>
        </div>
      ) : (
        <div>
          <div className="mb-2 flex flex-wrap items-center gap-3 font-bold">
            {(["new", "change", "same", "missing"] as const).map((status) => {
              const count = preview.filter((row) => row.status === status).length;
              return count ? <span key={status} className={`rounded px-2 py-0.5 ${statusLabel[status][1]}`}>{statusLabel[status][0]}: {count}</span> : null;
            })}
            <button type="button" onClick={() => setPreview(null)} className="ml-auto font-bold text-[#1d5fa8] hover:underline">Volver</button>
          </div>
          <div className="max-h-[52vh] overflow-auto rounded-xl border border-[#dbe4ef]">
            <table className="w-full border-collapse">
              <thead className="sticky top-0 bg-[#f3f7fc] text-[10px] uppercase text-[#5a6a82]">
                <tr><th className="px-2 py-1.5 text-left">Código</th><th className="px-2 py-1.5 text-left">Producto</th><th className="px-2 py-1.5 text-left">Descripción nueva</th><th className="px-2 py-1.5" /></tr>
              </thead>
              <tbody>
                {preview.map((row) => (
                  <tr key={row.code} className="border-t border-[#eef2f7] align-top">
                    <td className="px-2 py-1 font-bold">{row.code}</td>
                    <td className="max-w-[200px] px-2 py-1">{row.product || "—"}</td>
                    <td className="px-2 py-1">
                      <div className="line-clamp-3 whitespace-pre-line">{row.after || <i className="text-[#8a9ab0]">(vacía: borra la actual)</i>}</div>
                      {row.status === "change" && <div className="mt-0.5 line-clamp-2 text-[10px] text-[#8a9ab0] line-through">{row.before}</div>}
                    </td>
                    <td className="px-2 py-1 text-right">
                      <span className={`whitespace-nowrap rounded px-1.5 py-0.5 text-[10px] font-bold ${statusLabel[row.status][1]}`}>{statusLabel[row.status][0]}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </Modal>
  );
}
