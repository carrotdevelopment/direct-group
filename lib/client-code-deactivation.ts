// Antes de desactivar códigos cliente se revisa el stock: los que tienen (o tienen unidades comprometidas en
// pasajes abiertos) se pueden desactivar igual, pero se avisa en la confirmación porque ese stock queda en un
// código que ya no se usa.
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

export function stockWarning(blocked: { code: { clientCode: string }; real: number; reserved: number }[]) {
  if (blocked.length === 0) return "";
  const list = blocked
    .slice(0, 15)
    .map(({ code, real, reserved }) => `${code.clientCode} (stock ${real}${reserved ? `, ${reserved} en pasajes abiertos` : ""})`)
    .join(", ");
  const more = blocked.length > 15 ? ` y ${blocked.length - 15} más` : "";
  const one = blocked.length === 1;
  return `${one ? "Este código tiene" : `${blocked.length} códigos tienen`} stock: ${list}${more}. Si ${one ? "lo desactivás" : "los desactivás"}, ese stock queda en ${one ? "un código inactivo" : "códigos inactivos"}: conviene pasarlo o ajustarlo.`;
}
