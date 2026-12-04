// Imágenes y descripciones de productos: lo que no depende del servidor (lo usan la pantalla y las rutas).

export type ImageSize = { width: number; height: number };

const MAX_SIDE = 5000;

// Medida válida en píxeles (de 50 a 5000 por lado); null si no se entiende.
export function cleanImageSize(value: { width?: unknown; height?: unknown } | null | undefined): ImageSize | null {
  const width = Math.round(Number(value?.width));
  const height = Math.round(Number(value?.height));
  if (!Number.isFinite(width) || !Number.isFinite(height)) return null;
  if (width < 50 || height < 50 || width > MAX_SIDE || height > MAX_SIDE) return null;
  return { width, height };
}

// "800x800", "800 x 600", "800×600" o "800" (cuadrada).
export function parseImageSize(text: string): ImageSize | null {
  const match = text.trim().toLowerCase().match(/^(\d{2,4})\s*(?:[x×*]\s*(\d{2,4}))?$/);
  if (!match) return null;
  return cleanImageSize({ width: match[1], height: match[2] ?? match[1] });
}

const plain = (value: string) => value.normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();

// Nombre de archivo sin extensión ni sufijos de copia ("ABC123 (1).jpg", "abc123_2.png" → "abc123").
export function fileBaseName(fileName: string) {
  const base = fileName.replace(/^.*[\\/]/, "").replace(/\.[a-z0-9]+$/i, "");
  return plain(base.replace(/\s*\(\d+\)$/, ""));
}

export type ImageMatch = { fileName: string; code: string | null; via: "code" | "supplierCode" | null; hasImage: boolean };

// Une cada archivo con su producto por el nombre: el código único o, si no, el código del proveedor. Si no
// coincide exacto, prueba sin el sufijo "_1", "-2" de las fotos numeradas.
export function matchImageFiles(
  fileNames: string[],
  products: { code: string; supplierCode?: string; imageUrl?: string }[],
): ImageMatch[] {
  const byCode = new Map(products.map((product) => [plain(product.code), product]));
  const bySupplier = new Map(products.filter((product) => product.supplierCode?.trim()).map((product) => [plain(product.supplierCode!), product]));
  return fileNames.map((fileName) => {
    const base = fileBaseName(fileName);
    const candidates = [base, base.replace(/[_-]\d{1,2}$/, "")];
    for (const candidate of candidates) {
      const own = byCode.get(candidate);
      if (own) return { fileName, code: own.code, via: "code" as const, hasImage: !!own.imageUrl };
      const supplier = bySupplier.get(candidate);
      if (supplier) return { fileName, code: supplier.code, via: "supplierCode" as const, hasImage: !!supplier.imageUrl };
    }
    return { fileName, code: null, via: null, hasImage: false };
  });
}

// Nombre del archivo que se descarga: el código (cliente o único) sin caracteres que rompan el nombre.
export function downloadFileName(code: string, extension: string) {
  const safe = code.trim().replace(/[\\/:*?"<>|]+/g, "-") || "imagen";
  return `${safe}.${extension}`;
}

export type DescriptionRow = { code: string; description: string };

// Filas pegadas de Excel o leídas de un archivo: código único y descripción. Se saltea el encabezado si lo hay.
export function descriptionRowsFromSheet(rows: unknown[][]): DescriptionRow[] {
  const cells = rows.map((row) => row.map((cell) => String(cell ?? "").trim()));
  const header = cells[0] ?? [];
  const headerKey = header.map(plain);
  const codeAt = headerKey.findIndex((cell) => ["codigo unico", "cod unico", "codigo", "sku", "código único"].includes(cell));
  const descriptionAt = headerKey.findIndex((cell) => cell.startsWith("descripcion"));
  const hasHeader = codeAt >= 0 && descriptionAt >= 0;
  const code = hasHeader ? codeAt : 0;
  const description = hasHeader ? descriptionAt : 1;
  return (hasHeader ? cells.slice(1) : cells)
    .map((row) => ({ code: row[code] ?? "", description: (row[description] ?? "").slice(0, 5000) }))
    .filter((row) => row.code);
}

export type DescriptionPreview = {
  code: string;
  product: string;
  before: string;
  after: string;
  status: "new" | "change" | "same" | "missing";
};

export function previewDescriptions(rows: DescriptionRow[], products: { code: string; name: string; description?: string }[]): DescriptionPreview[] {
  const byCode = new Map(products.map((product) => [plain(product.code), product]));
  const seen = new Map<string, DescriptionPreview>();
  for (const row of rows) {
    const product = byCode.get(plain(row.code));
    const key = plain(row.code);
    if (!product) {
      seen.set(key, { code: row.code, product: "", before: "", after: row.description, status: "missing" });
      continue;
    }
    const before = (product.description ?? "").trim();
    const after = row.description.trim();
    seen.set(key, {
      code: product.code,
      product: product.name,
      before,
      after,
      status: before === after ? "same" : before ? "change" : "new",
    });
  }
  return [...seen.values()];
}
