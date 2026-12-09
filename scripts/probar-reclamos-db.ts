// Prueba de punta a punta del acceso a la base de Reclamos contra una base descartable (nunca producción).
// Uso: EXCEL_DATABASE_URL=postgresql://...@127.0.0.1:5544/... npx tsx --conditions=react-server scripts/probar-reclamos-db.ts
import { readFileSync } from "node:fs";
import { excelPostgres } from "@/lib/excel-postgres-client";
import { actualizarReclamo, buscarCanje, historialSocio, leerReclamo, listarReclamos, registrarReclamo } from "@/lib/reclamos-db";

const url = process.env.EXCEL_DATABASE_URL ?? "";
if (!/@(127\.0\.0\.1|localhost):/.test(url)) throw new Error("Solo contra una base local.");

const ok = (condicion: unknown, texto: string) => {
  if (!condicion) throw new Error(`Falló: ${texto}`);
  console.log(`ok  ${texto}`);
};

async function main() {
  const sql = readFileSync("prisma/excel-migrations/20261209100000_reclamos/migration.sql", "utf8");
  for (const sentencia of sql.split(/;\s*\n/).map((s) => s.replace(/^\s*--.*$/gm, "").trim()).filter(Boolean)) {
    await excelPostgres.$executeRawUnsafe(sentencia);
  }
  ok(true, "migración aplicada");

  const canje = await buscarCanje("900100");
  ok(canje?.producto === "Freidora de aire" && canje.localidad === "Rosario", "encuentra el canje por IdRedencion");
  ok((await buscarCanje("999")) === null, "canje inexistente da null");

  const base = { tipo: "NO_RECIBIO", dni: "30.111.222", apellidoNombre: "Prueba Socia", descripcion: "No llegó", idRedencion: "900100", puntos: "12000" };
  const primero = await registrarReclamo(base, { usuario: "operador1", origen: "OPERADOR" });
  ok(!primero.reiteracion && primero.veces === 1 && primero.numero === "R-00001", "primer reclamo nuevo");

  const segundo = await registrarReclamo({ ...base, tipo: "REENVIO", telefono: "3415550102" }, { usuario: "agente", origen: "AGENTE", callId: "c1", clave: "c1:reclamo:900100" });
  ok(segundo.reiteracion && segundo.id === primero.id && segundo.veces === 2, "reenvío del mismo canje suma reiteración");
  const repetido = await registrarReclamo({ ...base, tipo: "REENVIO" }, { usuario: "agente", origen: "AGENTE", callId: "c1", clave: "c1:reclamo:900100" });
  ok(repetido.veces === 2 && repetido.reiteracion, "la misma clave no suma otra vez");

  const tercero = await registrarReclamo(base, { usuario: "operador2", origen: "OPERADOR" });
  ok(tercero.veces === 3 && tercero.escalar, "a la tercera se marca para supervisión");

  const garantia = await registrarReclamo({ ...base, tipo: "GARANTIA" }, { usuario: "operador1", origen: "OPERADOR" });
  ok(!garantia.reiteracion && garantia.id !== primero.id, "otro tipo abre otro reclamo");

  const bandeja = await listarReclamos({ destino: "LOGISTICA" });
  ok(bandeja.length === 2 && bandeja[0].dni === "•••••222" && bandeja[0].veces === 3 && bandeja[0].producto === "Freidora de aire", "bandeja con DNI enmascarado y veces");

  let rechazado = false;
  try { await actualizarReclamo(primero.id, { estado: "RESPONDIDO" }, "ale"); } catch { rechazado = true; }
  ok(rechazado, "no pasa a Respondido sin respuesta");
  await actualizarReclamo(primero.id, { estado: "EN_GESTION", tomadoPor: "Alejandra" }, "ale");
  const respondido = await actualizarReclamo(primero.id, { estado: "RESPONDIDO", respuestaParaSocio: "Sale el lunes." }, "ale");
  ok(respondido?.respondidoAt && respondido.estado === "RESPONDIDO", "respondido con fecha");
  ok(respondido?.telefono === "3415550102", "queda el teléfono más reciente");
  await actualizarReclamo(primero.id, { estado: "CERRADO" }, "ale");

  const cuarto = await registrarReclamo(base, { usuario: "operador1", origen: "OPERADOR" });
  ok(!cuarto.reiteracion && cuarto.reclamoAnterior === "R-00001", "con el anterior cerrado abre uno nuevo que apunta a él");

  const ficha = await leerReclamo(primero.id, "vero");
  ok(ficha?.reiteraciones.length === 2 && ficha.eventos.some((e) => e.accion === "CAMBIO") && !ficha.eventos.some((e) => e.accion === "VISTA"), "ficha con reiteraciones e historial");
  const [{ vistas }] = await excelPostgres.$queryRaw<{ vistas: number }[]>`select count(*)::int as vistas from reclamos_eventos where accion = 'VISTA'`;
  ok(vistas === 1, "la apertura queda registrada");

  const historial = await historialSocio("30111222");
  const delPrimero = historial.find((r) => r.id === primero.id);
  ok(historial.length === 3 && delPrimero?.veces === 3 && delPrimero.pasadoAGestion && delPrimero.respondido, "historial del socio con fechas");

  const reintegro = await registrarReclamo({ ...base, tipo: "REINTEGRO_PUNTOS", idRedencion: "" }, { usuario: "operador1", origen: "OPERADOR" });
  ok((await listarReclamos({ destino: "REINTEGRO" })).some((r) => r.id === reintegro.id), "reintegro va a su bandeja");

  const simultaneos = await Promise.all([1, 2, 3].map((n) => registrarReclamo({ ...base, dni: "28999111", tipo: "PRODUCTO_DANADO", descripcion: `vez ${n}` }, { usuario: "x", origen: "OPERADOR" })));
  ok(new Set(simultaneos.map((r) => r.id)).size === 1, "tres altas simultáneas del mismo reclamo quedan en uno");
}

main().then(() => excelPostgres.$disconnect()).catch(async (error) => {
  console.error(error);
  await excelPostgres.$disconnect();
  process.exit(1);
});
