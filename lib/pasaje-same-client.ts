// Clientes que pueden hacer pasajes hacia sí mismos: el origen y el destino son el mismo cliente con
// códigos cliente distintos del mismo producto (por ejemplo Amex, con DG99 y OFED). Con el resto de los
// clientes, un pasaje dentro del mismo cliente es un cambio de código y se hace en Códigos cliente.
export const SAME_CLIENT_PASAJE_CLIENTS = ["Pampa", "Amex"] as const;

const canonical = (value: unknown) =>
  String(value ?? "").normalize("NFD").replace(/\p{Diacritic}/gu, "").replace(/\s+/g, " ").trim().toLowerCase();

export function allowsSameClientPasaje(client: unknown) {
  const wanted = canonical(client);
  return !!wanted && SAME_CLIENT_PASAJE_CLIENTS.some((allowed) => canonical(allowed) === wanted);
}
