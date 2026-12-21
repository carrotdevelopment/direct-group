import { checkApiAccess, currentClientViewScope } from "@/server/lib/access";
import { inClientScope } from "@/lib/client-scope";
﻿import { NextResponse } from "next/server";
import {
  readClientCodesFromExcel,
  readProductsFromExcel,
  readSantanderCostRowsFromExcel,
  readSantanderStockRowsFromExcel,
} from "@/lib/local-excel-db";
import { readEgressRows, readIncomeRows } from "@/lib/operation-excel-db";
import { usesPostgres } from "@/lib/data-source";
import {
  readClientCodesFromPostgres,
  readClientNamesWithActiveCodes,
  readClientsFromPostgres,
  readProductsFromPostgres,
  readSantanderCostsFromPostgres,
  readSantanderStockFromPostgres,
} from "@/lib/postgres-replica-db";
import {
  readPendingPurchaseOrdersFromPostgres,
  readStockOperationRowsFromPostgres,
} from "@/lib/postgres-operation-db";
import { stockEgressOperations, stockIncomeOperations, stockOperation } from "@/lib/stock-operations";
import { usesCodeType } from "@/lib/code-type";
import { readCodeTypes } from "@/lib/code-type-db";
import { latestUrbanoStockByCode } from "@/lib/urbano-stock-db";
import { resolveInformado } from "@/lib/stock-informado";
import { readInformado } from "@/lib/stock-informado-db";
import { hasLeftoverStock } from "@/lib/stock-table";
import { usesBankColumns } from "@/lib/producteca-banks";
import { readProductecaCanjesByBank } from "@/lib/producteca-banks-db";

export const runtime = "nodejs";

function canonicalClient(value: string) {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

function normalizeCode(value: string) {
  return value.trim().toLowerCase();
}

function text(value: unknown) {
  return String(value ?? "").trim();
}

function pick(row: Record<string, unknown>, aliases: string[]) {
  for (const alias of aliases) {
    if (Object.prototype.hasOwnProperty.call(row, alias)) return row[alias];
  }
  const normalizedAliases = new Set(
    aliases.map((alias) =>
      alias
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]/g, ""),
    ),
  );
  const entry = Object.entries(row).find(([key]) =>
    normalizedAliases.has(
      key
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]/g, ""),
    ),
  );
  return entry?.[1] ?? "";
}

function number(value: unknown) {
  const parsed = Number(text(value).replace(",", "."));
  return Number.isFinite(parsed) ? parsed : 0;
}

const operation = stockOperation;

function dateFromParts(day: unknown, month: unknown, year: unknown) {
  const d = number(day);
  const m = number(month);
  const y = number(year);
  if (!d || !m || !y) return null;
  const date = new Date(y, m - 1, d);
  return Number.isNaN(date.getTime()) ? null : date;
}

function displayDate(date: Date | null) {
  if (!date) return "";
  return `${String(date.getDate()).padStart(2, "0")}/${String(
    date.getMonth() + 1,
  ).padStart(2, "0")}/${date.getFullYear()}`;
}

function daysBetween(from: Date | null, to: Date) {
  if (!from) return 0;
  return Math.max(0, Math.floor((to.getTime() - from.getTime()) / 86_400_000));
}

function periodIndex(year: number, month: number) {
  return year * 12 + month;
}

function latestCostByCode(
  targetPeriod: number,
  costRows: ReturnType<typeof readSantanderCostRowsFromExcel>,
) {
  const map = new Map<
    string,
    ReturnType<typeof readSantanderCostRowsFromExcel>[number]
  >();
  for (const row of costRows) {
    const rowPeriod = periodIndex(row.year, row.month);
    if (rowPeriod > targetPeriod) continue;
    const keys = [row.clientCode, row.uniqueCode]
      .map(normalizeCode)
      .filter(Boolean);
    for (const key of keys) {
      const current = map.get(key);
      if (!current || rowPeriod > periodIndex(current.year, current.month)) {
        map.set(key, row);
      }
    }
  }
  return map;
}

export async function GET(request: Request) {
  const denied = await checkApiAccess(["stock"], false);
  if (denied) return denied;
  const scope = await currentClientViewScope();
  const url = new URL(request.url);
  const client = url.searchParams.get("client") || "";
  const today = new Date();
  const month = today.getMonth() + 1;
  const year = today.getFullYear();
  const targetPeriod = periodIndex(year, month);

  const postgres = usesPostgres();

  // Clientes con productos asignados, para el selector de la pantalla.
  if (url.searchParams.get("clients") && postgres) {
    const [clients, withActiveCodes] = await Promise.all([readClientsFromPostgres(), readClientNamesWithActiveCodes()]);
    const withCodes = new Set(withActiveCodes.map(canonicalClient));
    const names = clients
      .filter((c) => c.active !== false && withCodes.has(canonicalClient(c.name)) && inClientScope(scope, c.name))
      .map((c) => c.name)
      .sort((a, b) => (canonicalClient(a) === "santander" ? -1 : canonicalClient(b) === "santander" ? 1 : a.localeCompare(b, "es")));
    return NextResponse.json({ clients: names.length || scope ? names : ["Santander"] });
  }

  let clientName = "Santander";
  if (postgres) {
    const clients = await readClientsFromPostgres();
    const found = clients.find((c) => c.active !== false && canonicalClient(c.name) === canonicalClient(client));
    if (!found) return NextResponse.json({ rows: [], message: "Elegí un cliente de la lista." });
    clientName = found.name;
  } else if (canonicalClient(client) !== "santander") {
    return NextResponse.json({
      rows: [],
      message: "Por ahora solo está cargada la vista de stock Santander.",
    });
  }
  if (!inClientScope(scope, clientName)) {
    return NextResponse.json({ rows: [], message: "No tenés acceso a los datos de ese cliente." }, { status: 403 });
  }
  const sameClient = (name: string) => canonicalClient(name) === canonicalClient(clientName);

  // En PostgreSQL todo se lee filtrado por cliente y en paralelo.
  const [mappingRows, productRows, allStockRows, allCostRows, postgresOperations, postgresUrbano, pendingOrders, informado] = postgres
    ? await Promise.all([
        readClientCodesFromPostgres(clientName),
        readProductsFromPostgres(),
        readSantanderStockFromPostgres(clientName),
        readSantanderCostsFromPostgres(clientName),
        readStockOperationRowsFromPostgres(clientName),
        latestUrbanoStockByCode(),
        readPendingPurchaseOrdersFromPostgres(clientName),
        readInformado(clientName),
      ])
    : [
        readClientCodesFromExcel(),
        readProductsFromExcel(),
        readSantanderStockRowsFromExcel(),
        readSantanderCostRowsFromExcel(),
        null,
        null,
        [],
        null,
      ];
  const persistedStockRows = allStockRows.filter((row) => sameClient(row.client));
  const costRows = allCostRows.filter((row) => sameClient(row.client));
  const operationRows = postgresOperations ?? {
        incomes: readIncomeRows({ client: "santander", limit: Number.MAX_SAFE_INTEGER }),
        egresses: readEgressRows({ client: "Santander", limit: Number.MAX_SAFE_INTEGER }),
      };
  // Stock Urbano: Cant. Física (todos los estados) de la última carga del reporte de Urbano que trae cada código.
  const urbanoStock = postgresUrbano ?? new Map<string, { quantity: number; reportDate: string }>();
  // OC de Tango pendientes de recibir: suman a lo pedido (stock teórico y pendientes de entrega), no a lo entregado.
  const incomeRows = [
    ...operationRows.incomes,
    ...pendingOrders.map((order) => ({ "Código Cliente": order.clientCode, Operación: "COMPRA", Cantidad: order.quantity, Entregado: 0 })),
  ];
  const egressRows = operationRows.egresses;

  // All non-voided Santander assignments up to today
  const allMappings = mappingRows.filter(
    (m) =>
      sameClient(m.client) &&
      !m.voidedAt &&
      periodIndex(m.assignedYear, m.assignedMonth) <= targetPeriod,
  );

  // Active: most recent active assignment per clientCode (a product can have several codes,
  // each with its own incomes and egresses)
  type Mapping = (typeof allMappings)[number];
  const activeByCode = new Map<string, Mapping>();
  for (const m of allMappings) {
    if (!m.active) continue;
    const key = normalizeCode(m.clientCode) || normalizeCode(m.uniqueCode);
    const current = activeByCode.get(key);
    const mPeriod = periodIndex(m.assignedYear, m.assignedMonth);
    if (!current || mPeriod > periodIndex(current.assignedYear, current.assignedMonth)) {
      activeByCode.set(key, m);
    }
  }

  // No vigentes: cada código cliente desactivado (su asignación más nueva), aunque el producto tenga otro
  // código vigente u otro no vigente: cada código conserva su propio stock y no tiene que desaparecer de la vista.
  const inactiveByCode = new Map<string, Mapping>();
  for (const m of allMappings) {
    if (m.active) continue;
    const key = normalizeCode(m.clientCode) || normalizeCode(m.uniqueCode);
    if (activeByCode.has(key)) continue;
    const current = inactiveByCode.get(key);
    const mPeriod = periodIndex(m.assignedYear, m.assignedMonth);
    if (!current || mPeriod > periodIndex(current.assignedYear, current.assignedMonth)) {
      inactiveByCode.set(key, m);
    }
  }
  // Los datos guardados por producto (planilla de stock, costos) se usan solo en el vigente o, si el producto no
  // tiene vigente, en su no vigente más nuevo: así no se repiten en cada código viejo del mismo producto.
  const activeProducts = new Set([...activeByCode.values()].map((m) => normalizeCode(m.uniqueCode)));
  const productInactive = new Map<string, Mapping>();
  for (const m of inactiveByCode.values()) {
    const key = normalizeCode(m.uniqueCode);
    if (activeProducts.has(key)) continue;
    const current = productInactive.get(key);
    if (!current || periodIndex(m.assignedYear, m.assignedMonth) > periodIndex(current.assignedYear, current.assignedMonth)) {
      productInactive.set(key, m);
    }
  }
  const usesProductData = new Set(productInactive.values());

  const assignments = [
    ...[...activeByCode.values()].map((m) => ({ ...m, vigente: true, productData: true })),
    ...[...inactiveByCode.values()].map((m) => ({ ...m, vigente: false, productData: usesProductData.has(m) })),
  ].sort((a, b) => a.clientCode.localeCompare(b.clientCode, "es", { numeric: true }));
  const products = new Map(
    productRows.filter((product) => product.active).map((product) => [
      normalizeCode(product.code),
      product,
    ]),
  );
  const stockRows = persistedStockRows;
  const stockByClientCode = new Map(
    stockRows.map((row) => [normalizeCode(row.clientCode), row]),
  );
  const stockByUniqueCode = new Map(
    stockRows.map((row) => [normalizeCode(row.uniqueCode), row]),
  );
  const incomes = incomeRows;
  const egresses = egressRows as Array<Record<string, unknown>>;
  const costs = latestCostByCode(targetPeriod, costRows);
  const incomeOps = stockIncomeOperations(clientName);
  const incomeDateOps = new Set(["COMPRA", "PASAJE"]);
  const egressOps = stockEgressOperations(clientName);
  const incomesByClientCode = new Map<string, Array<Record<string, unknown>>>();
  for (const row of incomes) {
    const key = normalizeCode(
      text(pick(row, ["Código Cliente", "CÃ³digo Cliente", "Codigo Cliente"])),
    );
    if (!key) continue;
    const grouped = incomesByClientCode.get(key) ?? [];
    grouped.push(row);
    incomesByClientCode.set(key, grouped);
  }
  const egressesByClientCode = new Map<string, Array<Record<string, unknown>>>();
  for (const row of egresses) {
    const key = normalizeCode(text(pick(row, ["SKU"])));
    if (!key) continue;
    const grouped = egressesByClientCode.get(key) ?? [];
    grouped.push(row);
    egressesByClientCode.set(key, grouped);
  }

  // El respaldo por producto no toma datos de otro código vigente del mismo producto.
  const activeClientCodes = new Set([...activeByCode.values()].map((m) => normalizeCode(m.clientCode)));
  const fromOtherActiveCode = (row: { clientCode: string } | undefined, clientCode: string) =>
    row && normalizeCode(row.clientCode) !== clientCode && activeClientCodes.has(normalizeCode(row.clientCode));
  const byProduct = <T extends { clientCode: string }>(row: T | undefined, clientCode: string, productData = true) =>
    !productData || fromOtherActiveCode(row, clientCode) ? undefined : row;

  const latestUrbanoDate = assignments
    .map((assignment) => urbanoStock.get(normalizeCode(assignment.clientCode))?.reportDate)
    .filter((date): date is string => !!date)
    .sort()
    .at(-1);

  const allRows = assignments.map((assignment) => {
    const stock =
      stockByClientCode.get(normalizeCode(assignment.clientCode)) ||
      byProduct(stockByUniqueCode.get(normalizeCode(assignment.uniqueCode)), normalizeCode(assignment.clientCode), assignment.productData);
    const product = products.get(normalizeCode(assignment.uniqueCode));
    const clientCode = normalizeCode(assignment.clientCode);
    const matchingIncomes = incomesByClientCode.get(clientCode) ?? [];
    const matchingEgresses = egressesByClientCode.get(clientCode) ?? [];
    const totalOrder = matchingIncomes
      .filter((row) =>
        incomeOps.has(operation(pick(row, ["Operación", "OperaciÃ³n"]))),
      )
      .reduce((sum, row) => sum + number(pick(row, ["Cantidad"])), 0);
    const physicalIncome = matchingIncomes
      .filter((row) =>
        incomeOps.has(operation(pick(row, ["Operación", "OperaciÃ³n"]))),
      )
      .reduce((sum, row) => sum + number(pick(row, ["Entregado"])), 0);
    const egress = matchingEgresses
      .filter((row) =>
        egressOps.has(operation(pick(row, ["Operación", "OperaciÃ³n"]))),
      )
      .reduce((sum, row) => sum + number(pick(row, ["Cantidad"])), 0);
    const totalTransactions = matchingEgresses
      .filter(
        (row) => operation(pick(row, ["Operación", "OperaciÃ³n"])) === "CANJE",
      )
      .reduce((sum, row) => sum + number(pick(row, ["Cantidad"])), 0);
    const firstIncome =
      matchingIncomes
        .filter(
          (row) =>
            incomeDateOps.has(
              operation(pick(row, ["Operación", "OperaciÃ³n"])),
            ) &&
            text(pick(row, ["Día entrega", "DÃ­a entrega", "Dia entrega"])),
        )
        .map((row) =>
          dateFromParts(
            pick(row, ["Día entrega", "DÃ­a entrega", "Dia entrega"]),
            pick(row, ["Mes entrega"]),
            pick(row, ["Año entrega", "AÃ±o entrega", "Anio entrega"]),
          ),
        )
        .filter((date): date is Date => Boolean(date))
        .sort((left, right) => left.getTime() - right.getTime())[0] ?? null;
    const theoreticalStock = totalOrder - egress;
    const realStock = physicalIncome - egress;
    const pendingDeliveries = theoreticalStock - realStock;
    // La vigencia arranca en la primera entrega, o en el primer canje si fue antes: un pasaje se confirma
    // cuando llega, pero el cliente puede canjear desde antes, y contar esos canjes en pocos días inflaba
    // los canjes por día (y la compra necesaria).
    const firstCanje = matchingEgresses
      .filter((row) => operation(pick(row, ["Operación", "OperaciÃ³n"])) === "CANJE")
      .map((row) => /^(\d{4})-(\d{2})-(\d{2})$/.exec(text(pick(row, ["Primera fecha"]))))
      .filter((match): match is RegExpExecArray => Boolean(match))
      .map((match) => new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])))
      .sort((left, right) => left.getTime() - right.getTime())[0] ?? null;
    // Sin ninguna entrega la vigencia sigue en 0, como antes.
    const validityStart = firstIncome && firstCanje && firstCanje < firstIncome ? firstCanje : firstIncome;
    const validity = daysBetween(validityStart, today);
    const transactionsPerDay =
      validity === 0 ? 0 : totalTransactions / validity;
    const stockDays =
      transactionsPerDay === 0 ? 0 : theoreticalStock / transactionsPerDay;
    const cost =
      costs.get(normalizeCode(assignment.clientCode)) ||
      byProduct(costs.get(normalizeCode(assignment.uniqueCode)), clientCode, assignment.productData);
    const packageSize = stock?.packageSize || cost?.unitsPerPackage || 1;
    const savedInformado = informado?.get(clientCode);
    const reportedStock = informado ? resolveInformado(clientName, savedInformado, physicalIncome) : (stock?.reportedStock ?? null);
    // Si Urbano informa stock de este cliente, un código que no figura en su reporte no tiene stock allá.
    const urbano = urbanoStock.get(clientCode) ?? (latestUrbanoDate ? { quantity: 0, reportDate: latestUrbanoDate } : undefined);
    const webAvailable = reportedStock === null ? null : reportedStock - totalTransactions;
    const adjustment = webAvailable === null ? null : realStock - webAvailable;
    return {
      id: `${assignment.clientCode}-${assignment.uniqueCode}`,
      vigente: assignment.vigente,
      clientCode: assignment.clientCode,
      uniqueCode: assignment.uniqueCode,
      product: stock?.product || product?.name || "",
      supplier: stock?.supplier || product?.supplier || "",
      category: stock?.category || product?.category || "",
      group: stock?.group || "",
      comments: stock?.comments || "",
      totalOrder,
      physicalIncome,
      egress,
      theoreticalStock,
      realStock,
      pendingDeliveries,
      totalTransactions,
      firstIncomeDate: displayDate(firstIncome),
      reportedStock,
      reportedBy: savedInformado
        ? { fixed: savedInformado.quantity !== null && !savedInformado.overIncome, user: savedInformado.updatedBy, at: savedInformado.updatedAt }
        : null,
      reportedHistory: savedInformado?.history ?? [],
      urbanoStock: urbano ? urbano.quantity : null,
      urbanoDifference: urbano ? urbano.quantity - realStock : null,
      webAvailable,
      adjustment,
      validity,
      transactionsPerDay,
      stockDays,
      requiredStock: null,
      surplusShortage: null,
      surplusShortageByPackage: null,
      finalPurchase: null,
      packageSize,
      costDgNoVat: cost?.costDgNoVat || stock?.costDgNoVat || 0,
      totalCost: cost?.totalCost || 0,
      stockValue: realStock * (cost?.costDgNoVat || stock?.costDgNoVat || 0),
      unitProfit: cost?.profit || stock?.unitProfit || 0,
      salePrice: cost?.pvcNoVat || stock?.salePrice || 0,
      hasStockData: Boolean(stock),
    };
  });

  // De los no vigentes solo interesan los que todavía tienen stock. El no vigente "del producto" (sin código
  // vigente, el más nuevo) se muestra con stock en la plataforma o en Urbano, como siempre. Los demás códigos
  // viejos del producto, solo si Urbano les reporta stock (por ejemplo, un código migrado que Urbano sigue
  // usando) o, en clientes sin Urbano, si tienen stock en la plataforma: en los clientes con Urbano, el stock que
  // la plataforma arrastra del historial en códigos viejos casi nunca es mercadería real.
  const rows = allRows.filter((row, index) => {
    if (row.vigente) return true;
    if (assignments[index].productData) return hasLeftoverStock(row);
    return row.urbanoStock === null ? hasLeftoverStock(row) : row.urbanoStock > 0;
  });

  const types = usesPostgres() && usesCodeType(clientName) ? await readCodeTypes("Credicoop") : null;
  // Producteca: los canjes abiertos por banco, antes de la transacción total.
  const banks = usesPostgres() && usesBankColumns(clientName) ? await readProductecaCanjesByBank() : null;
  const noBank = { canjesBna: 0, canjesProvincia: 0, canjesIcbc: 0, canjesCredicoop: 0 };
  const vigentes = rows.filter((r) => r.vigente).length;
  return NextResponse.json({
    rows: rows.map((row) => ({
      ...row,
      ...(types ? { type: types.get(normalizeCode(row.clientCode)) ?? null } : {}),
      ...(banks ? (banks.get(normalizeCode(row.clientCode)) ?? noBank) : {}),
    })),
    message: `${vigentes} productos vigentes ${clientName}${
      latestUrbanoDate ? ` · stock Urbano al ${latestUrbanoDate.split("-").reverse().join("/")}` : ""
    }.`,
    source: usesPostgres() ? "postgresql" : "excel",
  });
}
