import { NextResponse } from "next/server";
import { checkApiAccess, currentPasajeActor } from "@/server/lib/access";
import {
  pendingPriceListsByIds,
  pendingPriceListsWithoutFiles,
  receivedListContents,
  receivedListFile,
  resolvedPriceLists,
  resolvePriceLists,
} from "@/lib/supplier-lists";
import { previewPriceLists, summarizePreview, type PriceListFile } from "@/lib/price-list-preview";
import { activeProducts } from "@/lib/price-importer";
import { cachedInbox, invalidateInbox, storeInbox } from "@/lib/received-lists-cache";
import { listVerdict } from "@/lib/price-list-verdict";
import { kindLabel, needsAiReading, type ListReading } from "@/lib/supplier-list-reader";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Received = Awaited<ReturnType<typeof pendingPriceListsWithoutFiles>>[number] & { content?: Uint8Array | null };

const readingOf = (list: Received) => (list.reading ?? null) as ListReading | null;

// Estado de la lectura con Claude de cada archivo, para la pantalla.
function readingState(list: Received) {
  if (!needsAiReading(list.supplier, list.fileName)) return null;
  const reading = readingOf(list);
  if (reading?.error) return { status: "error" as const, message: reading.error };
  if (!list.kind) return { status: "pendiente" as const };
  const period = reading?.documentPeriod;
  return {
    status: "leida" as const,
    documentSupplier: reading?.documentSupplier ?? "",
    documentPeriod: period ? `${period.year}-${String(period.month).padStart(2, "0")}` : null,
    rows: reading?.list?.rows.length ?? 0,
    proposed: reading?.list?.rows.filter((row) => row.proposedCode).length ?? 0,
  };
}

// Como Promise.all pero con a lo sumo `limit` tareas a la vez, para no ocupar todas las conexiones a la base.
async function mapLimit<T, R>(items: T[], limit: number, task: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await task(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

function fileFor(list: Received): PriceListFile {
  const reading = readingOf(list);
  return {
    supplier: list.supplier,
    fileName: list.fileName,
    content: list.content,
    list: reading?.list,
    warning: reading?.error ? `${list.fileName}: no se pudo leer con IA (${reading.error}).` : undefined,
  };
}

// Abre el archivo de una lista recibida (se guarda hasta 90 días después de cargarla o descartarla).
async function fileResponse(id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ message: "Lista inválida." }, { status: 400 });
  const list = await receivedListFile(id);
  if (!list?.content) return NextResponse.json({ message: "El archivo ya no está guardado." }, { status: 404 });
  const type = list.fileName.toLowerCase().endsWith(".pdf") ? "application/pdf" : "application/octet-stream";
  return new NextResponse(Buffer.from(list.content), {
    headers: { "Content-Type": type, "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(list.fileName)}` },
  });
}

// Listas recibidas por correo: las pendientes, agrupadas por proveedor y mes con qué hay que hacer con cada grupo,
// y el historial de los últimos 90 días (cargadas y descartadas, a mano o por el lector).
export async function GET(request: Request) {
  const denied = await checkApiAccess(["precios"], false);
  if (denied) return denied;
  const fileId = new URL(request.url).searchParams.get("archivo");
  if (fileId) return fileResponse(fileId);
  const pending = await pendingPriceListsWithoutFiles();
  const history = (await resolvedPriceLists()).map((list) => ({
    ...list,
    kind: list.resolvedBy === "Lector automático" ? kindLabel(list.kind) : null,
  }));
  const key = pending.map((list) => `${list.id}:${list.kind}:${JSON.stringify(list.reading ?? null).length}`).join("|");
  const cached = cachedInbox<unknown[]>(key);
  if (cached) return NextResponse.json({ groups: cached, history });

  // El archivo solo hace falta si no está lo que leyó Claude (proveedores con formato fijo, o si la lectura falló).
  const contents = await receivedListContents(pending.filter((list) => !readingOf(list)?.list).map((list) => list.id));
  const groups = new Map<string, Received[]>();
  for (const list of pending) {
    const key = `${list.supplier}|${list.period}`;
    groups.set(key, [...(groups.get(key) ?? []), { ...list, content: contents.get(list.id) ?? null }]);
  }
  const products = await activeProducts();
  // Los grupos se calculan de a varios a la vez (de a uno tardaba unos 3 segundos con 17 grupos).
  const result = await mapLimit([...groups.values()], 4, async (lists) => {
    const { supplier, period } = lists[0];
    const [year, month] = period.split("-").map(Number);
    // Un archivo dañado no tapa a los demás: se muestra sin resumen y se puede descartar.
    // Mientras Claude no la leyó, la lista espera: leerla con el lector genérico daría un resumen engañoso.
    const waiting = lists.some((list) => readingState(list)?.status === "pendiente");
    const usable = lists.filter((list) => list.content || readingOf(list)?.list);
    const preview = waiting ? null : await previewPriceLists(usable.map(fileFor), month, year, products).catch(() => null);
    const summary = preview ? summarizePreview(preview) : null;
    const verdict = waiting
      ? null
      : listVerdict(summary, {
          period,
          documentPeriods: preview?.periods,
          wideChange: preview?.wideChange,
          readWithAi: lists.some((list) => readingState(list)?.status === "leida"),
        });
    return {
      supplier, period, summary, waiting, verdict,
      files: lists.map((list) => ({ id: list.id, name: list.fileName, sender: list.sender, receivedAt: list.receivedAt, reading: readingState(list) })),
    };
  });
  storeInbox(key, result);
  return NextResponse.json({ groups: result, history });
}

// Vista previa de las listas elegidas para el mes indicado.
export async function POST(request: Request) {
  const denied = await checkApiAccess(["precios"], false);
  if (denied) return denied;
  const body = (await request.json().catch(() => null)) as { ids?: unknown; month?: unknown; year?: unknown } | null;
  const ids = new Set(Array.isArray(body?.ids) ? body.ids.map(String).filter((id) => /^[0-9a-f-]{36}$/i.test(id)) : []);
  const month = Number(body?.month);
  const year = Number(body?.year);
  if (!Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(year) || year < 2000 || year > 2100) {
    return NextResponse.json({ message: "Elegí mes y año." }, { status: 400 });
  }
  const lists = (await pendingPriceListsByIds([...ids])).filter((list) => list.content);
  if (!lists.length || lists.length !== ids.size) {
    return NextResponse.json({ message: "Esas listas ya se cargaron o se descartaron." }, { status: 409 });
  }
  try {
    return NextResponse.json(await previewPriceLists(lists.map(fileFor), month, year, await activeProducts()));
  } catch {
    return NextResponse.json({ message: "No pude leer alguno de los archivos recibidos." }, { status: 422 });
  }
}

export async function DELETE(request: Request) {
  const denied = await checkApiAccess(["precios"], true);
  if (denied) return denied;
  const body = (await request.json().catch(() => null)) as { ids?: unknown } | null;
  const ids = Array.isArray(body?.ids) ? body.ids.map(String).filter((id) => /^[0-9a-f-]{36}$/i.test(id)) : [];
  if (!ids.length) return NextResponse.json({ message: "No se indicaron listas." }, { status: 400 });
  const count = await resolvePriceLists(ids, "descartada", (await currentPasajeActor()).name);
  invalidateInbox();
  return NextResponse.json({ message: count === 1 ? "Lista descartada." : `${count} listas descartadas.` });
}
