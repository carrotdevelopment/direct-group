// Antes de desactivar códigos cliente: los que tienen stock (o unidades comprometidas en pasajes abiertos) no se
// desactivan, para que el stock no quede en un código que ya no se usa. Primero hay que pasarlo o ajustarlo.
export type CodeStockInfo = { real: number; reserved: number; available: number };

export function splitByStock<T extends { clientCode: string }>(codes: T[], stocks: Record<string, CodeStockInfo | undefined>) {
  const allowed: T[] = [];
  const blocked: { code: T; real: number; reserved: number }[] = [];
  for (const code of codes) {
    const stock = stocks[code.clientCode.trim().toLowerCase()];
    const real = stock?.real ?? 0;
    const reserved = stock?.reserved ?? 0;
    if (real !== 0 || reserved !== 0) blocked.push({ code, real, reserved });
    else allowed.push(code);
  }
  return { allowed, blocked };
}

export function blockedMessage(blocked: { code: { clientCode: string }; real: number; reserved: number }[]) {
  if (blocked.length === 0) return "";
  const list = blocked
    .slice(0, 15)
    .map(({ code, real, reserved }) => `${code.clientCode} (stock ${real}${reserved ? `, ${reserved} en pasajes abiertos` : ""})`)
    .join(", ");
  const more = blocked.length > 15 ? ` y ${blocked.length - 15} más` : "";
  return `No se ${blocked.length === 1 ? "desactiva" : "desactivan"} ${blocked.length === 1 ? "el código" : `${blocked.length} códigos`} con stock: ${list}${more}. Pasá o ajustá ese stock primero.`;
}
