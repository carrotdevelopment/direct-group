import { createHash, randomUUID } from "node:crypto";
import * as XLSX from "xlsx";
import { excelPostgres } from "@/lib/excel-postgres-client-core";
import { periodOf } from "@/lib/supplier-mail";

// Proveedores que no mandan la lista por correo sino que mantienen una planilla de Google actualizada. En cada
// revisión del correo se baja la planilla; si cambió desde la última vez, entra en "Listas recibidas por correo" como
// una lista más (se revisa y se confirma igual que las demás). La planilla tiene que estar compartida con
// "cualquier persona con el enlace". Para sumar un proveedor, agregar su entrada (y su formato en supplier-price-list).
export const SUPPLIER_SHEETS: { supplier: string; sheetId: string; fileName: string }[] = [
  { supplier: "BIDCOM", sheetId: "1N6NlgrDm26eIpWg0LuGY_QJXqdoOhGdRAoLOqLL_YtY", fileName: "Lista BIDCOM (planilla de Google).xlsx" },
];

export const SHEET_SENDER = "Planilla de Google del proveedor";
const SUPERSEDED = "Reemplazada por una versión más nueva de la planilla";

export const sheetExportUrl = (sheetId: string) => `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=xlsx`;

// Google arma un archivo distinto en cada descarga aunque la planilla no cambie: se compara por los datos de las celdas.
export function sheetContentHash(bytes: Uint8Array) {
  const workbook = XLSX.read(bytes, { type: "array", cellDates: false });
  const hash = createHash("sha256");
  for (const name of workbook.SheetNames) hash.update(`\u0000${name}\u0000${XLSX.utils.sheet_to_csv(workbook.Sheets[name])}`);
  return hash.digest("hex");
}

type Fetcher = (url: string) => Promise<Uint8Array<ArrayBuffer>>;

async function download(url: string): Promise<Uint8Array<ArrayBuffer>> {
  const response = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(60_000) });
  const type = response.headers.get("content-type") ?? "";
  // Si la planilla deja de estar compartida, Google devuelve la página de inicio de sesión (HTML).
  if (!response.ok || !type.includes("spreadsheetml")) throw new Error(`no se pudo bajar la planilla (HTTP ${response.status}, ${type || "sin tipo"}); revisá que siga compartida con cualquiera que tenga el enlace`);
  return new Uint8Array(await response.arrayBuffer());
}

// Baja las planillas y deja pendiente la versión nueva; la pendiente anterior del mismo proveedor se descarta sola.
export async function checkSupplierSheets(now = new Date(), fetcher: Fetcher = download) {
  let created = 0;
  const errors: string[] = [];
  for (const sheet of SUPPLIER_SHEETS) {
    try {
      const bytes = await fetcher(sheetExportUrl(sheet.sheetId));
      const sha256 = sheetContentHash(bytes);
      // Ya está esta misma versión (pendiente, cargada o descartada): no hay nada nuevo.
      if (await excelPostgres.receivedPriceList.findFirst({ where: { supplier: sheet.supplier, sha256 }, select: { id: true } })) continue;
      const older = await excelPostgres.receivedPriceList.findMany({
        where: { supplier: sheet.supplier, sender: SHEET_SENDER, status: "pendiente" },
        select: { id: true },
      });
      await excelPostgres.receivedPriceList.create({
        data: {
          id: randomUUID(),
          supplier: sheet.supplier,
          period: periodOf(now),
          fileName: sheet.fileName,
          sender: SHEET_SENDER,
          receivedAt: now,
          messageId: `planilla-${sha256.slice(0, 40)}`,
          attachmentIndex: 0,
          sha256,
          content: new Uint8Array(bytes),
          status: "pendiente",
        },
      });
      if (older.length) {
        await excelPostgres.receivedPriceList.updateMany({
          where: { id: { in: older.map((list) => list.id) }, status: "pendiente" },
          data: { status: "descartada", resolvedBy: SUPERSEDED, resolvedAt: now },
        });
      }
      created += 1;
    } catch (error) {
      errors.push(`${sheet.supplier} (planilla): ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return { created, errors };
}
