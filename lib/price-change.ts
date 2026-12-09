// Un costo que pasa a menos de la mitad o a más del doble del último cargado casi siempre es un error de lectura
// (por ejemplo, precio por unidad en vez de por set) y hay que revisarlo antes de confirmarlo.
export function isBigCostChange(cost: number, previousCost: number | null | undefined) {
  if (!previousCost || previousCost <= 0 || !(cost > 0)) return false;
  const ratio = cost / previousCost;
  return ratio < 0.5 || ratio > 2;
}
