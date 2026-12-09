// Un costo que pasa a menos de la mitad o a más del doble del último cargado casi siempre es un error de lectura
// (por ejemplo, precio por unidad en vez de por set) y hay que revisarlo antes de confirmarlo.
export function isBigCostChange(cost: number, previousCost: number | null | undefined) {
  if (!previousCost || previousCost <= 0 || !(cost > 0)) return false;
  const ratio = cost / previousCost;
  return ratio < 0.5 || ratio > 2;
}

const monthsBetween = (from: string, to: string) => {
  const [fy, fm] = from.split("-").map(Number);
  const [ty, tm] = to.split("-").map(Number);
  return (ty - fy) * 12 + (tm - fm);
};

// Si toda la lista da muy distinto a lo cargado hace poco (no un producto suelto), casi siempre falta un descuento
// general de la lista o el costo está en otra unidad. Devuelve la variación típica en % o null si no hay qué avisar.
export function listWideCostChange(rows: { costDg: number; informedAt: string; base: { costDg: number; informedAt: string } | null }[]) {
  const ratios = rows
    .filter((row) => row.base && row.base.costDg > 0 && row.costDg > 0 && row.base.informedAt && monthsBetween(row.base.informedAt, row.informedAt) <= 6)
    .map((row) => row.costDg / row.base!.costDg)
    .sort((a, b) => a - b);
  if (ratios.length < 4) return null;
  const median = ratios[Math.floor(ratios.length / 2)];
  if (median > 0.8 && median < 1.25) return null;
  return { change: Math.round((median - 1) * 100), count: ratios.length };
}
