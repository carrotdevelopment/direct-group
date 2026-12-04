// Producteca vende con un solo stock en varios bancos. Cada canje trae en la columna "Canal" del archivo de
// Producteca la tienda por la que salió ("Tienda BNA 1 - Cuenta 1", "Provincia compras", "ICBC Store",
// "Credicoop"). En Stock, los canjes se abren por banco antes de la transacción total. Lo que no es de ninguno
// de los cuatro (por ejemplo Banco Macro, hasta 2025, o un canje cargado a mano) cuenta solo en el total.

export const PRODUCTECA_BANKS = [
  { key: "canjesBna", label: "BNA", name: "Banco Nación", pattern: /\bbna\b|naci[oó]n/i },
  { key: "canjesProvincia", label: "Provincia", name: "Banco Provincia", pattern: /provincia/i },
  { key: "canjesIcbc", label: "ICBC", name: "ICBC", pattern: /icbc/i },
  { key: "canjesCredicoop", label: "T. Credicoop", name: "Tienda Credicoop", pattern: /credicoop/i },
] as const;

export type ProductecaBankKey = (typeof PRODUCTECA_BANKS)[number]["key"];
export const PRODUCTECA_BANK_KEYS = PRODUCTECA_BANKS.map((bank) => bank.key) as ProductecaBankKey[];

export function usesBankColumns(client: string) {
  return client.trim().toLowerCase() === "producteca";
}

// Banco de un canje según su canal; null si no es de ninguno de los cuatro.
export function productecaBank(channel: string | null | undefined): ProductecaBankKey | null {
  const value = (channel ?? "").trim();
  if (!value) return null;
  return PRODUCTECA_BANKS.find((bank) => bank.pattern.test(value))?.key ?? null;
}

export type BankCanjes = Record<ProductecaBankKey, number>;

// Suma las cantidades por código (en minúsculas) y banco. Todos los códigos con algún canje de un banco
// quedan con los cuatro valores (0 si no tuvo).
export function canjesByBank(groups: { code: string; channel: string | null; quantity: number }[]) {
  const result = new Map<string, BankCanjes>();
  for (const group of groups) {
    const bank = productecaBank(group.channel);
    if (!bank) continue;
    const code = group.code.trim().toLowerCase();
    const current = result.get(code) ?? { canjesBna: 0, canjesProvincia: 0, canjesIcbc: 0, canjesCredicoop: 0 };
    current[bank] += Number(group.quantity) || 0;
    result.set(code, current);
  }
  return result;
}
