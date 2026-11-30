// Armado del Excel del historial de egresos: las columnas visibles, en el mismo orden de la pantalla.

// Tope por exportación, medido en producción (2 GB de memoria): 20.000 filas suman unos 320 MB al
// proceso y 50.000 unos 750 MB; un rango completo de Santander (270.000) tiraría la app para todos.
export const EGRESS_EXPORT_MAX_ROWS = 20000;

export function egressExportTooLargeMessage(rows: number) {
  return `El rango elegido tiene ${rows.toLocaleString("es-AR")} egresos y se pueden exportar hasta ${EGRESS_EXPORT_MAX_ROWS.toLocaleString("es-AR")} por vez. Acotá las fechas.`;
}

export type EgressExportRow = {
  cliente: string;
  tipoLabel: string;
  codigo: string;
  desc: string;
  cant: string;
  raw: Record<string, string>;
};

export function egressExportCell(row: EgressExportRow, column: string): string | number {
  if (column === "cliente") return row.cliente;
  if (column === "tipo") return row.tipoLabel;
  if (column === "codigo") return row.codigo;
  if (column === "desc") return row.desc;
  if (column === "cant") {
    const quantity = Number(row.cant);
    return row.cant.trim() !== "" && Number.isFinite(quantity) ? quantity : row.cant;
  }
  return decimalNumber(row.raw[column] ?? "");
}

// Importes guardados con punto decimal ("64590.889", como vienen de los archivos que se suben): van como número.
// Como texto, Excel en español toma el punto como separador de miles (64.590.889) o los deja como texto.
// Los enteros quedan como texto para no perder ceros a la izquierda (códigos, CP, teléfonos).
function decimalNumber(value: string): string | number {
  const trimmed = value.trim();
  return /^-?\d+\.\d+$/.test(trimmed) ? Number(trimmed) : value;
}

// En pantalla, los mismos importes con punto decimal se muestran como en Argentina: 64590.889 → 64.590,889.
export function displayDecimal(value: string) {
  const number = decimalNumber(value);
  return typeof number === "number"
    ? new Intl.NumberFormat("es-AR", { maximumFractionDigits: 4 }).format(number)
    : value;
}

const PLANILLA = " (planilla)";

// Lo migrado de las planillas guardó algunos datos como "IdCliente (planilla)", "Provincia (planilla)", etc.; lo
// cargado desde la plataforma, como "IdCliente". En el Excel van juntos en la columna sin "(planilla)" cuando
// esa está vacía, y la de "(planilla)" sale solo si le queda algún dato distinto.
function mergePlanillaColumns(rows: EgressExportRow[], columns: { key: string; label: string }[]) {
  const keys = new Set(columns.map((column) => column.key));
  const pairs = columns
    .filter((column) => column.key.endsWith(PLANILLA) && keys.has(column.key.slice(0, -PLANILLA.length)))
    .map((column) => [column.key, column.key.slice(0, -PLANILLA.length)] as const);
  if (pairs.length === 0) return { rows, columns };
  const merged = rows.map((row) => {
    const raw = { ...row.raw };
    for (const [planilla, base] of pairs) {
      const value = (raw[planilla] ?? "").trim();
      if (!value) continue;
      if (!(raw[base] ?? "").trim()) raw[base] = raw[planilla];
      if ((raw[base] ?? "").trim() === value) delete raw[planilla];
    }
    return { ...row, raw };
  });
  const kept = columns.filter((column) => !pairs.some(([planilla]) => planilla === column.key) || merged.some((row) => (row.raw[column.key] ?? "").trim()));
  return { rows: merged, columns: kept };
}

export function egressExportSheet(sourceRows: EgressExportRow[], sourceColumns: { key: string; label: string }[]) {
  const { rows, columns } = mergePlanillaColumns(sourceRows, sourceColumns);
  return [
    columns.map((column) => column.label),
    ...rows.map((row) => columns.map((column) => egressExportCell(row, column.key))),
  ];
}

export function egressExportFileName(client: string, from: string, to: string) {
  const safeClient = client.trim().replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "") || "cliente";
  return `egresos-${safeClient}-${from}-a-${to}.xlsx`;
}
