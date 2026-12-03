import { checkApiAccess, currentClientViewScope } from "@/server/lib/access";
import { inClientScope } from "@/lib/client-scope";
import { NextResponse } from "next/server";
import { readMasterChanges } from "@/lib/master-change-log";

export const runtime = "nodejs";

// Historial de quién creó, cambió o borró productos (?entidad=producto) o códigos cliente (?entidad=codigo_cliente).
export async function GET(request: Request) {
  const url = new URL(request.url);
  const entity = url.searchParams.get("entidad");
  if (entity !== "producto" && entity !== "codigo_cliente") return NextResponse.json({ message: "Entidad inválida." }, { status: 400 });
  const denied = await checkApiAccess([entity === "producto" ? "productos" : "clientes"], false);
  if (denied) return denied;
  const changes = await readMasterChanges(entity, url.searchParams.get("q") ?? "");
  if (entity === "producto") return NextResponse.json({ changes });
  // Códigos cliente: cada uno ve solo los cambios de sus clientes.
  const scope = await currentClientViewScope();
  const clientOf = (row: unknown) => String((row as { client?: unknown } | null)?.client ?? "");
  return NextResponse.json({ changes: changes.filter((change) => inClientScope(scope, clientOf(change.after ?? change.before))) });
}
