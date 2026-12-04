import { checkApiAccess, clientForbidden, currentClientScope, currentClientViewScope } from "@/server/lib/access";
import { filterByClientScope, inClientScope } from "@/lib/client-scope";
import { NextResponse } from "next/server";
import {
  readClientsFromExcel,
  readClientRatesFromExcel,
  writeClientsToExcel,
  writeClientRatesToExcel,
  type ExcelClient,
  type ExcelClientRateItem,
} from "@/lib/local-excel-db";
import { normalizeForDuplicateCheck } from "@/lib/normalize";
import { usesPostgres } from "@/lib/data-source";
import {
  readClientsFromPostgres,
  readClientRatesFromPostgres,
  writeClientsToPostgres,
  writeClientRatesToPostgres,
} from "@/lib/postgres-replica-db";

export const runtime = "nodejs";

export async function GET() {
  const denied = await checkApiAccess(["clientes"], false);
  if (denied) return denied;
  const [clients, rates] = usesPostgres()
    ? await Promise.all([
        readClientsFromPostgres(),
        readClientRatesFromPostgres(),
      ])
    : [readClientsFromExcel(), readClientRatesFromExcel()];

  // Group rates by clientId + effectiveFrom, sorted newest first
  const ratesByClient: Record<string, ExcelClientRateItem[]> = {};
  for (const item of rates) {
    const key = item.clientId;
    ratesByClient[key] = ratesByClient[key] ?? [];
    ratesByClient[key].push(item);
  }

  const scope = await currentClientViewScope();
  const result = filterByClientScope(scope, clients, (client) => client.name).map((client) => {
    const allItems = (ratesByClient[client.id] ?? []).sort((a, b) =>
      b.effectiveFrom.localeCompare(a.effectiveFrom),
    );
    // Unique periods for this client, newest first
    const periods = Array.from(new Set(allItems.map((r) => r.effectiveFrom)));
    const configs = periods.map((period) => ({
      effectiveFrom: period,
      items: allItems
        .filter((r) => r.effectiveFrom === period)
        .sort((a, b) => a.sortOrder - b.sortOrder),
    }));
    return { ...client, configs };
  });

  return NextResponse.json({
    clients: result,
    source: usesPostgres() ? "postgresql" : "excel",
  });
}

export async function PUT(request: Request) {
  const denied = await checkApiAccess(["clientes"], true);
  if (denied) return denied;
  const body = (await request.json()) as {
    clients?: ExcelClient[];
    rates?: ExcelClientRateItem[];
  };

  // Cada usuario edita solo sus clientes asignados; dar de alta o tocar otros es del administrador. Como
  // todos ven todos los clientes, la pantalla manda la lista entera: de los clientes ajenos se conserva lo
  // que está guardado (lo que venga de ellos se ignora). Dar de alta un cliente ajeno sigue prohibido.
  const scope = await currentClientScope();
  if (scope !== null && body.clients) {
    const stored = usesPostgres() ? await readClientsFromPostgres() : readClientsFromExcel();
    const storedKeys = new Set(stored.map((client) => normalizeForDuplicateCheck(client.name)));
    if (body.clients.some((client) => !inClientScope(scope, client.name) && !storedKeys.has(normalizeForDuplicateCheck(client.name)))) {
      return clientForbidden();
    }
    body.clients = [
      ...stored.filter((client) => !inClientScope(scope, client.name)),
      ...body.clients.filter((client) => inClientScope(scope, client.name)),
    ];
  }
  if (scope !== null && body.rates) body.rates = body.rates.filter((rate) => inClientScope(scope, rate.clientName));

  if (body.clients) {
    const seen = new Map<string, string>();
    for (const client of body.clients) {
      const key = normalizeForDuplicateCheck(client.name);
      if (!key) continue;
      if (seen.has(key)) {
        return NextResponse.json(
          { ok: false, message: `Ya existe un cliente con el nombre "${seen.get(key)}".` },
          { status: 409 },
        );
      }
      seen.set(key, client.name.trim());
    }
    if (usesPostgres()) await writeClientsToPostgres(body.clients);
    else writeClientsToExcel(body.clients);
  }

  if (body.rates) {
    // Las tasas se reemplazan enteras: se conservan las de los clientes que el usuario no ve.
    const kept = scope === null
      ? []
      : (usesPostgres() ? await readClientRatesFromPostgres() : readClientRatesFromExcel()).filter((rate) => !inClientScope(scope, rate.clientName));
    const rates = [...kept, ...body.rates];
    if (usesPostgres()) await writeClientRatesToPostgres(rates);
    else writeClientRatesToExcel(rates);
  }

  return NextResponse.json({
    ok: true,
    source: usesPostgres() ? "postgresql" : "excel",
  });
}
