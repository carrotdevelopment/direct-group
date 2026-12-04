import { checkApiAccess, currentClientScope, currentClientViewScope } from "@/server/lib/access";
import { filterByClientScope, inClientScope } from "@/lib/client-scope";
import { NextResponse } from "next/server";
import {
  readClientCodesFromExcel,
  writeClientCodesToExcel,
  type ExcelClientCodeMapping,
} from "@/lib/local-excel-db";
import { usesPostgres } from "@/lib/data-source";
import { auth } from "@/auth";
import { clientCodeLogKey, CLIENT_CODE_LOG_FIELDS, diffMasterRows } from "@/lib/master-change-diff";
import { recordMasterChanges } from "@/lib/master-change-log";
import { foreignCodeChanges } from "@/lib/client-code-scope";
import { isCodeType, usesCodeType, type CodeType } from "@/lib/code-type";
import { saveCodeTypes } from "@/lib/code-type-db";
import {
  readClientCodesFromPostgres,
  writeClientCodesToPostgres,
} from "@/lib/postgres-replica-db";

export const runtime = "nodejs";

export async function GET() {
  const denied = await checkApiAccess(["clientes"], false);
  if (denied) return denied;
  const scope = await currentClientViewScope();
  const mappings = usesPostgres()
    ? await readClientCodesFromPostgres()
    : readClientCodesFromExcel();
  return NextResponse.json({ mappings: filterByClientScope(scope, mappings, (mapping) => mapping.client), source: usesPostgres() ? "postgresql" : "excel" });
}

export async function PUT(request: Request) {
  const denied = await checkApiAccess(["clientes"], true);
  if (denied) return denied;
  const body = (await request.json()) as {
    mappings?: ExcelClientCodeMapping[];
    // Credicoop: regular o especial de los códigos recién asignados.
    codeTypes?: { client?: string; codes?: unknown; type?: CodeType };
  };
  const scope = await currentClientScope();
  // Guardar reemplaza toda la tabla. Todos ven los códigos de todos los clientes, así que la pantalla manda
  // la tabla entera: de los clientes que el usuario no tiene asignados se conserva lo guardado. Si de esos
  // viene algo nuevo o cambiado, se rechaza diciendo qué (no se ignora en silencio).
  if (scope !== null) {
    const stored = usesPostgres() ? await readClientCodesFromPostgres() : readClientCodesFromExcel();
    const foreign = foreignCodeChanges(body.mappings ?? [], stored, scope);
    if (foreign.length) {
      const list = foreign.slice(0, 5).map((row) => `${row.client || "(sin cliente)"} · ${row.clientCode || "(sin código)"}`).join(", ");
      return NextResponse.json({
        ok: false,
        message: `No tenés asignado el cliente de ${foreign.length === 1 ? "este código" : `estos ${foreign.length} códigos`}: ${list}${foreign.length > 5 ? "…" : ""}. Revisá el cliente elegido o pedile a un administrador que lo cargue.`,
      }, { status: 403 });
    }
  }
  const incoming = (body.mappings ?? []).filter((mapping) => inClientScope(scope, mapping.client));
  const keepOthers = async (read: () => ExcelClientCodeMapping[] | Promise<ExcelClientCodeMapping[]>) =>
    scope === null ? incoming : [...(await read()).filter((mapping) => !inClientScope(scope, mapping.client)), ...incoming];
  if (usesPostgres()) {
    const before = await readClientCodesFromPostgres();
    const saved = await writeClientCodesToPostgres(await keepOthers(() => before));
    await recordMasterChanges("codigo_cliente", diffMasterRows(before, saved, clientCodeLogKey, CLIENT_CODE_LOG_FIELDS));
    const typed = body.codeTypes;
    const typedClient = String(typed?.client ?? "").trim();
    if (typed && usesCodeType(typedClient) && inClientScope(scope, typedClient) && isCodeType(typed.type)
      && Array.isArray(typed.codes) && typed.codes.every((code) => typeof code === "string")) {
      const user = (await auth())?.user;
      await saveCodeTypes("Credicoop", typed.codes as string[], typed.type, user?.email || user?.name || "");
    }
    return NextResponse.json({ mappings: filterByClientScope(scope, saved, (mapping) => mapping.client), source: "postgresql" });
  }
  const all = await keepOthers(() => readClientCodesFromExcel());
  writeClientCodesToExcel(all);
  return NextResponse.json({ mappings: filterByClientScope(scope, all, (mapping) => mapping.client), source: "excel" });
}
