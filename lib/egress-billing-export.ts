// Excel de egresos con el formato de las planillas de facturación: las columnas que pidió el equipo de cada
// cliente, con sus títulos y en su orden, para pegarlo directo. Sin nada de más: si falta un dato, va vacío.
import type { EgressExportRow } from "@/lib/egress-history-export";

// De dónde sale cada columna: "codigo", "desc", "cant" y "fecha" son los datos de la fila ya resueltos; el resto,
// columnas del archivo original, probadas en orden (la primera con dato gana). La versión "(planilla)" de cada
// una, la de lo migrado de las planillas, se prueba sola después de la columna.
type BillingColumn = { label: string; from: readonly string[] };

const col = (label: string, ...from: string[]): BillingColumn => ({ label, from: from.length ? from : [label] });

const LAYOUTS: Record<string, readonly BillingColumn[]> = {
  credicoop: [
    col("ID", "IdRedencion"),
    col("NOMBRE Y APELLIDO", "Apellido_nombre"),
    col("DIRECCION", "Domicilio"),
    col("CP", "Codigo_postal"),
    col("CIUDAD", "Localidad"),
    col("PCIA", "Provincia"),
    col("SKU", "codigo"),
    col("CANT", "cant"),
    col("FECHA", "fecha"),
    col("DESC PRODUCTO", "desc"),
    col("CEL", "Telefono1", "Telefono2"),
  ],
  amex: [
    // Primero la fecha, como en la hoja CANJES de la planilla de facturación de Amex (dd/mm/aaaa).
    col("Fecha", "fecha"),
    col("Descripcion", "desc"),
    col("Codigo", "codigo"),
    col("N° cta MR", "N° MR"),
    col("N° Certificado"),
    col("Nombre y Apellido"),
    col("Domicilo", "Direccion"),
    // Los archivos de Amex no traen teléfono: queda la columna para que no se corra el resto.
    col("Telefono", "Telefono"),
    col("mail", "Email", "Mail"),
    col("Observaciones"),
    col("Localidad"),
    col("Cod Postal", "CP"),
    // El importe del canje como lo manda Amex ("Amount"), al final para no correr las columnas de la planilla.
    col("Importe", "Amount"),
  ],
  massalin: [
    col("Descripcion", "desc"),
    col("Codigo", "codigo"),
    // El título quedó guardado con los acentos rotos ("NÂº Seguimiento") en los archivos de Massalin.
    col("Nº Seguimiento", "Nº Seguimiento", "N° Seguimiento", "NÂº Seguimiento"),
    col("Nombre y apellido RRHH"),
    col("Nombre y apellido"),
    col("Direccion"),
    col("Observaciones"),
    col("Localidad"),
    col("CP"),
    col("PVA"),
    col("Tipo de operacion"),
    col("Cantidad", "cant"),
    col("Company Code"),
    col("Ceco Facturacion"),
    col("Ceco"),
    col("Legajo"),
    col("Fecha", "fecha"),
    col("Procedencia"),
    col("DNI"),
    col("Puntos Canjeados"),
    col("Importe"),
  ],
};

export type BillingExportRow = EgressExportRow & { fecha: string };

export const hasBillingExport = (client: string) => client.trim().toLowerCase() in LAYOUTS;

function rawValue(raw: Record<string, string>, key: string) {
  const value = (raw[key] ?? "").trim();
  return value || (raw[`${key} (planilla)`] ?? "").trim();
}

// Celda de fecha de Excel: el número de serie del día con formato dd/mm/aaaa. Se arma a mano porque, desde un Date,
// la librería corre el día según la zona horaria (el 20/11 salía 19/11).
export type ExcelDateCell = { t: "n"; v: number; z: string };

// AAAA-MM-DD → fecha de Excel; si no tiene esa forma, el texto tal cual.
function dateCell(value: string): string | ExcelDateCell {
  const match = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return value;
  const serial = (Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) - Date.UTC(1899, 11, 30)) / 86400000;
  return { t: "n", v: serial, z: "dd/mm/yyyy" };
}

// Importes con decimales ("64590.889") y cantidades: como número. Los enteros del archivo (DNI, CP, teléfonos,
// legajos) quedan como texto para no perder ceros a la izquierda.
function billingCell(row: BillingExportRow, source: string): string | number | ExcelDateCell {
  if (source === "codigo") return row.codigo;
  if (source === "desc") return row.desc;
  if (source === "fecha") return dateCell(row.fecha);
  if (source === "cant") {
    const quantity = Number(row.cant);
    return row.cant.trim() !== "" && Number.isFinite(quantity) ? quantity : row.cant;
  }
  const value = rawValue(row.raw, source);
  return /^-?\d+\.\d+$/.test(value) ? Number(value) : value;
}

export function billingExportSheet(client: string, rows: BillingExportRow[]) {
  const layout = LAYOUTS[client.trim().toLowerCase()];
  if (!layout) return null;
  return [
    layout.map((column) => column.label),
    ...rows.map((row) =>
      layout.map((column) => {
        for (const source of column.from) {
          const value = billingCell(row, source);
          if (value !== "") return value;
        }
        return "";
      }),
    ),
  ];
}

export function billingExportFileName(client: string, from: string, to: string) {
  const safeClient = client.trim().replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "") || "cliente";
  return `facturacion-${safeClient}-${from}-a-${to}.xlsx`;
}
