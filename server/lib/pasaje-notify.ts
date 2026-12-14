import "server-only";
import { excelPostgres } from "@/lib/excel-postgres-client";
import { sendSmtpMail } from "@/lib/smtp-mailer";
import { pasajeMailRecipients, pasajeMailText, type PasajeMailKind } from "@/lib/pasaje-notify-text";
import { prisma } from "@/server/lib/prisma";

// Correos de pasajes a las encargadas de cada cliente (las personas con ese cliente asignado en Permisos):
//  - "aprobar": al cargarse un pasaje, a la encargada del cliente origen, para que lo apruebe.
//  - "recibir": al aprobarlo el origen, a la encargada del cliente destino, para que confirme lo que llega.
// Cada persona recibe un solo correo con todos sus pasajes de esa carga (los sueltos se juntan, ver abajo). Quien hizo la acción no se avisa a sí
// misma. Un correo que falla no frena el pasaje: queda en el log.
// Fuera de producción no se manda nada (la copia local tiene los correos reales de las chicas): solo se
// muestra en la consola.
export async function notifyPasajes(kind: PasajeMailKind, ids: string[], actorName: string) {
  try {
    if (ids.length === 0) return;
    const [pasajes, users] = await Promise.all([
      // Solo los que siguen en el estado del aviso: si en la espera se rechazó o ya se confirmó, no se avisa.
      excelPostgres.pasajeRequest.findMany({
        where: { id: { in: ids }, status: kind === "aprobar" ? "pending" : "approved" },
        orderBy: [{ sourceRow: "asc" }, { createdAt: "asc" }],
      }),
      prisma.user.findMany({ where: { active: true }, select: { name: true, email: true, role: true, moduleAccess: true, pasajeClients: true } }),
    ]);
    const link = `${(process.env.AUTH_URL || process.env.NEXTAUTH_URL || "").replace(/\/+$/, "")}/pasajes`;
    for (const { user, pasajes: own } of pasajeMailRecipients(kind, pasajes, users, actorName)) {
      const mail = { to: user.email, ...pasajeMailText(kind, own, user.name, actorName, link) };
      if (process.env.NODE_ENV !== "production") {
        console.log(`[pasajes] (no se envía fuera de producción) Para ${mail.to}: ${mail.subject}\n${mail.text}`);
        continue;
      }
      await sendSmtpMail(mail).catch((error) =>
        console.error(`[pasajes] No se pudo mandar el aviso a ${mail.to}:`, error instanceof Error ? error.message : error));
    }
  } catch (error) {
    console.error("[pasajes] No se pudieron armar los avisos:", error instanceof Error ? error.message : error);
  }
}

// Avisos agrupados: cada aprobación (o carga) de un pasaje queda en pasaje_avisos_pendientes y no sale enseguida.
// Cuando quien los hizo pasa QUIET_MINUTES sin aprobar ni cargar otro, sale un solo correo con todos. Como están
// en la base, un reinicio de la plataforma no los pierde: salen en la próxima revisión.
const QUIET_MINUTES = 5;
let flushTimer: ReturnType<typeof setInterval> | null = null;

export async function queuePasajeNotice(kind: PasajeMailKind, ids: string[], actorName: string) {
  try {
    if (ids.length) {
      await excelPostgres.$executeRaw`
        INSERT INTO pasaje_avisos_pendientes (tipo, pasaje_id, actor)
        SELECT ${kind}, unnest(${ids}::uuid[]), ${actorName}`;
    }
  } catch (error) {
    console.error("[pasajes] No se pudo guardar el aviso pendiente:", error instanceof Error ? error.message : error);
  }
  ensurePasajeNoticeTimer();
}

// Revisa una vez por minuto si hay avisos para mandar. Se arranca al guardar un aviso y al abrir Pasajes, así
// después de un reinicio vuelve a andar con el primer uso.
export function ensurePasajeNoticeTimer() {
  if (flushTimer) return;
  flushTimer = setInterval(() => void flushPasajeNotices(), 60_000);
  void flushPasajeNotices();
}

export async function flushPasajeNotices() {
  let rows: { tipo: string; pasaje_id: string; actor: string }[] = [];
  try {
    // Se toman y se borran en un solo paso, así dos revisiones a la vez no mandan el mismo correo.
    rows = await excelPostgres.$queryRaw<{ tipo: string; pasaje_id: string; actor: string }[]>`
      DELETE FROM pasaje_avisos_pendientes a
      USING (
        SELECT tipo, actor FROM pasaje_avisos_pendientes
        GROUP BY tipo, actor HAVING max(created_at) < now() - make_interval(mins => ${QUIET_MINUTES}::int)
      ) listos
      WHERE a.tipo = listos.tipo AND a.actor = listos.actor
      RETURNING a.tipo, a.pasaje_id::text AS pasaje_id, a.actor`;
  } catch (error) {
    console.error("[pasajes] No se pudieron leer los avisos pendientes:", error instanceof Error ? error.message : error);
    return;
  }
  const groups = new Map<string, { kind: PasajeMailKind; actor: string; ids: Set<string> }>();
  for (const row of rows) {
    const key = `${row.tipo}|${row.actor}`;
    const group = groups.get(key) ?? { kind: row.tipo as PasajeMailKind, actor: row.actor, ids: new Set<string>() };
    group.ids.add(row.pasaje_id);
    groups.set(key, group);
  }
  for (const group of groups.values()) await notifyPasajes(group.kind, [...group.ids], group.actor);
}
