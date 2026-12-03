import { auth } from "@/auth";
import { checkApiAccess, currentClientViewScope } from "@/server/lib/access";
import { filterByClientScope } from "@/lib/client-scope";
import { NextResponse } from "next/server";
import {
  UrbanoStockError,
  deleteUrbanoStockLoad,
  listUrbanoStockLoads,
  previewUrbanoStock,
  saveUrbanoStock,
  syncUrbanoStock,
  urbanoStockItems,
} from "@/lib/urbano-stock-db";
import { UrbanoApiError, urbanoApiConfig } from "@/lib/urbano-api";
import { UrbanoPortalError, urbanoPortalConfig } from "@/lib/urbano-portal";

export const runtime = "nodejs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function failure(error: unknown) {
  if (error instanceof UrbanoStockError) return NextResponse.json({ message: error.message }, { status: error.status });
  if (error instanceof UrbanoPortalError || error instanceof UrbanoApiError) return NextResponse.json({ message: error.message }, { status: 502 });
  throw error;
}

// Cargas del reporte de stock de Urbano; con ?load=<id> devuelve los renglones de esa carga.
export async function GET(request: Request) {
  const denied = await checkApiAccess(["stock"], false);
  if (denied) return denied;
  const params = new URL(request.url).searchParams;
  const loadId = params.get("load");
  if (loadId && !UUID.test(loadId)) return NextResponse.json({ message: "La carga no existe." }, { status: 404 });
  if (loadId) {
    const scope = await currentClientViewScope();
    return NextResponse.json({ items: filterByClientScope(scope, await urbanoStockItems(loadId), (item) => item.client) });
  }
  return NextResponse.json({ loads: await listUrbanoStockLoads(), portalConfigured: !!(urbanoApiConfig() || urbanoPortalConfig()) });
}

// Con preview=true solo cruza las filas con Códigos cliente; con portal=true trae el stock de Urbano
// (por la API o, si no está configurada, del portal); si no, guarda la carga del Excel.
export async function POST(request: Request) {
  const denied = await checkApiAccess(["stock"], true);
  if (denied) return denied;
  let body: { rows?: unknown; fileName?: unknown; fileHash?: unknown; reportDate?: unknown; preview?: boolean; portal?: boolean };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ message: "El pedido no llegó con JSON válido." }, { status: 400 });
  }
  try {
    if (body.preview) return NextResponse.json(await previewUrbanoStock(body.rows, body.fileHash, body.reportDate));
    const user = (await auth())?.user;
    const actor = user?.name || user?.email || "desconocido";
    if (body.portal) return NextResponse.json(await syncUrbanoStock(actor));
    return NextResponse.json(await saveUrbanoStock(body.rows, body.fileName, body.fileHash, body.reportDate, actor));
  } catch (error) {
    return failure(error);
  }
}

export async function DELETE(request: Request) {
  const denied = await checkApiAccess(["stock"], true);
  if (denied) return denied;
  const id = new URL(request.url).searchParams.get("load") ?? "";
  if (!UUID.test(id)) return NextResponse.json({ message: "La carga no existe." }, { status: 404 });
  try {
    await deleteUrbanoStockLoad(id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return failure(error);
  }
}
