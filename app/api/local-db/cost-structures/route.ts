import { checkApiAccess, currentClientScope, currentClientViewScope } from "@/server/lib/access";
import { inClientScope } from "@/lib/client-scope";
﻿import { NextResponse } from "next/server";
import {
  type ExcelPrice,
  type ExcelSantanderCostRow,
  getActiveCriterion,
  type FreightCriterionEntry,
} from "@/lib/local-excel-db";
import { calculate, channelRates, costChannels, isAmexClient, selectRateConfig, type CostRate } from "@/lib/cost-structure-calculation";
import {
  readClientCodesFromPostgres,
  readClientsFromPostgres,
  readClientRatesFromPostgres,
  readFreightCriteriaFromPostgres,
  readPricesFromPostgres,
  readProductsFromPostgres,
  readSantanderCostsFromPostgres,
  deleteSantanderCostFromPostgres,
  upsertSantanderCostsInPostgres,
  upsertFreightCriterionInPostgres,
  setCostPeriodAmexPctInPostgres,
} from "@/lib/postgres-replica-db";


export const runtime = "nodejs";

type CostStructureRow = {
  id: string;
  active: boolean;
  stock: number;
  date: string;
  clientCode: string;
  uniqueCode: string;
  costDgUpdatedAt: string | null;
  pvcUpdatedAt: string | null;
  previousAdjustment?: { period: string; freightNoVat: number; pvcNoVat: number; pvcWithVat: number } | null;
  product: string;
  supplier: string;
  category: string;
  publicPrice: number;
  vatRate: number;
  markup: number;
  costDgNoVat: number;
  freightNoVat: number;
  pvcNoVat: number;
  pvcWithVat: number;
  channelFeePct?: number | null;
  latestSupplierCostDg: number;
  supplierCostDgDate: string | null;
  hasPriceAlert: boolean;
  segment: "active" | "inactive_with_stock" | "inactive";
  pvcHistory: Array<{ period: string; pvcWithVat: number }>;
  freightCriterion: FreightCriterionEntry | null;
  // Transient — only present in PUT body, not returned by GET:
  freightMode?: "pct" | "fixed";
  freightValue?: number;
};

function canonicalClient(value: string) {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

function periodIndex(year: number, month: number) {
  return year * 12 + month;
}

function periodLabel(year: number, month: number) {
  return `${year}-${String(month).padStart(2, "0")}`;
}

// La estructura de costos se guarda por cliente: se acepta cualquier cliente activo de Clientes.
// Consultarla es para todos; cargarla, cambiarla o borrarla, solo con los clientes asignados.
async function costClientName(client: string, write = false) {
  const wanted = canonicalClient(client);
  if (!wanted) return null;
  if (!inClientScope(write ? await currentClientScope() : await currentClientViewScope(), client)) return null;
  const clients = await readClientsFromPostgres();
  return clients.find((item) => item.active !== false && canonicalClient(item.name) === wanted)?.name ?? null;
}

// Canal de la estructura (Producteca): "" en los clientes sin canales, null si el pedido no es válido.
function requestedChannel(client: string, value: string | null | undefined) {
  const channels = costChannels(client);
  if (channels.length === 0) return "";
  return channels.includes(value ?? "") ? value! : null;
}

function normalizeCode(value: string) {
  return (value ?? "").trim().toLowerCase();
}

// Una fila guardada se identifica por código cliente; sin código cliente, por producto.
function sameCostRow(row: { clientCode: string; uniqueCode: string }, code: { clientCode?: string; uniqueCode?: string }) {
  return code.clientCode
    ? normalizeCode(row.clientCode) === normalizeCode(code.clientCode)
    : row.uniqueCode === code.uniqueCode;
}

function valueFromPrice(value: number | undefined, fallback: number) {
  return typeof value === "number" && value > 0 ? value : fallback;
}

function pricePeriod(price: ExcelPrice) {
  const [year, month] = price.informedAt.split("-");
  return periodIndex(Number(year), Number(month));
}

function latestPriceValue(
  prices: ExcelPrice[],
  targetPeriod: number,
  field: "costDg" | "publicPrice" | "vatRate" | "markup",
) {
  return prices
    .filter((price) => pricePeriod(price) <= targetPeriod && Number.isFinite(price[field]) &&
      ((field === "vatRate" || field === "markup") ? price[field] >= 0 && !price.missingFields?.includes(field) : price[field] > 0))
    .sort((left, right) => {
      const periodDiff = pricePeriod(right) - pricePeriod(left);
      return periodDiff || right.informedAt.localeCompare(left.informedAt);
    })[0];
}

function sourceDateOrNull(price: ExcelPrice | undefined) {
  return price?.informedAt || null;
}

function roundMoney(value: number) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

async function ratesForPeriod(client: string, period: string, channel: string): Promise<CostRate[]> {
  const ownRates = channelRates(client, channel);
  if (ownRates) return ownRates;
  const [clients, rates] = await Promise.all([readClientsFromPostgres(), readClientRatesFromPostgres()]);
  const owner = clients.find(c => canonicalClient(c.name) === canonicalClient(client));
  const items = rates.filter(r => r.clientId === owner?.id);
  const config = selectRateConfig(items, period);
  return config ? items.filter(r => r.effectiveFrom === config.effectiveFrom && r.applies) : [];
}

function calculateSantanderCost(row: CostStructureRow, rates: CostRate[]) {
  const calc = calculate(row, rates.filter(r => r.appliesTo === "COSTO"), rates.filter(r => r.appliesTo !== "COSTO"));
  const charges = [...calc.costoBreakdown, ...calc.precioBreakdown];
  const amount = (key: string) => roundMoney(charges.filter(r => r.rateKey === key).reduce((sum,r) => sum + r.amount, 0));
  return { ...calc, profitPercentage: calc.profitPct,
    insurance: amount("seguro"), grossIncome: amount("ingresos_brutos"),
    debitTax: amount("impuesto_debito"), creditTax: amount("impuesto_credito"), missionsTax: amount("impuesto_misiones") };
}

function groupBy<T>(rows: T[], key: (row: T) => string) {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const k = key(row);
    if (!k) continue;
    map.set(k, [...(map.get(k) ?? []), row]);
  }
  return map;
}

function latestOf<T>(rows: T[], getPeriod: (row: T) => number, targetPeriod: number) {
  let latest: T | undefined;
  for (const row of rows) {
    if (getPeriod(row) > targetPeriod) continue;
    if (!latest || getPeriod(row) > getPeriod(latest)) latest = row;
  }
  return latest;
}

// Una fila por código cliente vigente (un producto puede tener varios, cada uno con su PVC).
// De los no vigentes se muestra el último código de cada producto que ya no tenga uno vigente.
function assignmentsToShow<T extends { clientCode: string; uniqueCode: string; active: boolean; assignedYear: number; assignedMonth: number }>(
  assignments: T[],
) {
  const assignedAt = (row: T) => periodIndex(row.assignedYear, row.assignedMonth);
  const latestByClientCode = new Map<string, T>();
  for (const row of assignments) {
    const key = normalizeCode(row.clientCode) || `sku:${normalizeCode(row.uniqueCode)}`;
    const current = latestByClientCode.get(key);
    if (!current || assignedAt(row) >= assignedAt(current)) latestByClientCode.set(key, row);
  }
  const active = [...latestByClientCode.values()].filter((row) => row.active);
  const activeProducts = new Set(active.map((row) => normalizeCode(row.uniqueCode)));
  const inactiveByProduct = new Map<string, T>();
  for (const row of latestByClientCode.values()) {
    const product = normalizeCode(row.uniqueCode);
    if (row.active || activeProducts.has(product)) continue;
    const current = inactiveByProduct.get(product);
    if (!current || assignedAt(row) > assignedAt(current)) inactiveByProduct.set(product, row);
  }
  return [...active, ...inactiveByProduct.values()];
}

export async function GET(request: Request) {
  const denied = await checkApiAccess(["precios"], false);
  if (denied) return denied;
  const url = new URL(request.url);
  const client = url.searchParams.get("client") || "";
  const historyFor = url.searchParams.get("historyFor") || "";
  const today = new Date();

  const clientName = await costClientName(client);
  if (!clientName) {
    return NextResponse.json({ rows: [], message: "Elegí un cliente de la lista." });
  }
  const sameClient = (name: string) => canonicalClient(name) === canonicalClient(clientName);

  // Solo los códigos y costos guardados del cliente: traer los de todos los clientes hacía lenta la carga.
  const [assignmentSource, storedCostRows] = await Promise.all([
    readClientCodesFromPostgres(clientName),
    readSantanderCostsFromPostgres(clientName),
  ]);
  const channel = requestedChannel(clientName, url.searchParams.get("channel")) ?? costChannels(clientName)[0];
  const allCostRows = storedCostRows.filter((row) => sameClient(row.client) && (row.channel ?? "") === channel);

  // Period filter — default to current month/year
  const reqMonth = url.searchParams.get("month");
  const reqYear = url.searchParams.get("year");
  const targetMonth = reqMonth ? Number(reqMonth) : today.getMonth() + 1;
  const targetYear = reqYear ? Number(reqYear) : today.getFullYear();
  const targetPeriod = periodIndex(targetYear, targetMonth);
  const targetPeriodKey = periodLabel(targetYear, targetMonth);

  // Historial: registros guardados de todos los períodos (también de códigos que hoy están inactivos),
  // filtrados por código cliente y/o por rango de períodos (desde/hasta en formato AAAA-MM).
  const historyFrom = /^\d{4}-\d{2}$/.test(url.searchParams.get("from") ?? "") ? String(url.searchParams.get("from")) : "";
  const historyTo = /^\d{4}-\d{2}$/.test(url.searchParams.get("to") ?? "") ? String(url.searchParams.get("to")) : "";
  if (historyFor || historyFrom || historyTo) {
    const needle = historyFor.trim().toLowerCase();
    const activeCodes = new Set(
      assignmentSource.filter((mapping) => mapping.active && sameClient(mapping.client)).map((mapping) => mapping.clientCode.trim().toLowerCase()),
    );
    const matched = allCostRows
      .filter((row) => !needle || row.clientCode.toLowerCase().includes(needle))
      .filter((row) => (!historyFrom || row.period.slice(0, 7) >= historyFrom) && (!historyTo || row.period.slice(0, 7) <= historyTo))
      .sort(
        (a, b) =>
          b.period.localeCompare(a.period) ||
          a.clientCode.localeCompare(b.clientCode, "es", { numeric: true }),
      );
    return NextResponse.json({
      rows: matched.map((row) => ({
        period: row.period,
        clientCode: row.clientCode,
        uniqueCode: row.uniqueCode,
        product: row.product,
        supplier: row.supplier,
        vatRate: row.vatRate,
        freightNoVat: row.freightNoVat,
        pvcNoVat: row.pvcNoVat,
        pvcWithVat: row.pvcWithVat,
        profitPercentage: row.profitPercentage,
        active: activeCodes.has(row.clientCode.trim().toLowerCase()),
      })),
      message: `${matched.length} registro${matched.length !== 1 ? "s" : ""} encontrado${matched.length !== 1 ? "s" : ""}.`,
    });
  }

  // Precios solo de los productos del cliente.
  const clientUniqueCodes = [...new Set([
    ...assignmentSource.map((mapping) => mapping.uniqueCode),
    ...allCostRows.map((row) => row.uniqueCode),
  ].filter(Boolean))];
  const [productSource, priceSource, freightCriteriaStore] = await Promise.all([
    readProductsFromPostgres(),
    readPricesFromPostgres(clientUniqueCodes),
    readFreightCriteriaFromPostgres(),
  ]);

  const allAssignments = assignmentSource.filter(
    (mapping) => sameClient(mapping.client) &&
      !mapping.voidedAt && periodIndex(mapping.assignedYear, mapping.assignedMonth) <= targetPeriod,
  );
  const shownAssignments = assignmentsToShow(allAssignments);

  const products = new Map(
    productSource
      .filter((product) => product.active)
      .map((product) => [product.code, product]),
  );
  const pricesByUniqueCode = new Map<string, ExcelPrice[]>();
  for (const price of priceSource) {
    const code = normalizeCode(price.uniqueCode);
    const current = pricesByUniqueCode.get(code) ?? [];
    current.push(price);
    pricesByUniqueCode.set(code, current);
  }

  // Costos guardados de cada código cliente, más los del mismo producto con códigos que ya no se
  // muestran (un producto que pasó a un código nuevo conserva su historia). Los de otro código
  // que también se muestra quedan afuera: dos códigos vigentes del mismo producto no comparten PVC.
  const costsByClientCode = groupBy(allCostRows, (row) => normalizeCode(row.clientCode));
  const costsByProduct = groupBy(allCostRows, (row) => normalizeCode(row.uniqueCode));
  const shownClientCodes = new Set(shownAssignments.map((assignment) => normalizeCode(assignment.clientCode)));
  const costRowsFor = (assignment: (typeof shownAssignments)[number]) => {
    const clientCode = normalizeCode(assignment.clientCode);
    const own = clientCode ? costsByClientCode.get(clientCode) ?? [] : [];
    const inherited = (costsByProduct.get(normalizeCode(assignment.uniqueCode)) ?? [])
      .filter((row) => !shownClientCodes.has(normalizeCode(row.clientCode)));
    // Primero los propios: ante dos filas del mismo período, gana la del código.
    return [...own, ...inherited];
  };
  const costPeriod = (row: ExcelSantanderCostRow) => periodIndex(row.year, row.month);

  const rows: CostStructureRow[] = shownAssignments
    .map((assignment) => {
      const costRows = costRowsFor(assignment);
      // Último costo guardado hasta el período consultado.
      const cost = latestOf(costRows, costPeriod, targetPeriod);
      // Las columnas de referencia muestran el último ajuste guardado, no el del período elegido.
      const previous = latestOf(costRows, costPeriod, Number.POSITIVE_INFINITY);
      // Historial: últimos 3 períodos hasta el consultado.
      const pvcHistory = costRows
        .filter((row) => costPeriod(row) <= targetPeriod)
        .map((row) => ({ period: row.period, pvcWithVat: row.pvcWithVat }))
        .sort((a, b) => b.period.localeCompare(a.period))
        .slice(0, 3);
      const prices = pricesByUniqueCode.get(normalizeCode(assignment.uniqueCode)) ?? [];
      const costDgPrice = latestPriceValue(prices, targetPeriod, "costDg");
      const publicPricePrice = latestPriceValue(prices, targetPeriod, "publicPrice");
      const vatPrice = latestPriceValue(prices, targetPeriod, "vatRate");
      const markupPrice = latestPriceValue(prices, targetPeriod, "markup");
      const product = products.get(assignment.uniqueCode);

      const costDgDate = sourceDateOrNull(costDgPrice);

      const savedCostDg = cost?.costDgNoVat ?? 0;
      const liveCostDg = costDgPrice?.costDg ?? 0;
      const stock = 0; // will be populated from stock module when available
      const active = assignment.active;
      const segment: CostStructureRow["segment"] = active
        ? "active"
        : stock > 0
          ? "inactive_with_stock"
          : "inactive";

      return {
        id: assignment.clientCode || assignment.uniqueCode,
        active,
        stock,
        date: cost ? `${cost.period}-01` : "",
        clientCode: assignment.clientCode,
        uniqueCode: assignment.uniqueCode,
        costDgUpdatedAt: costDgDate,
        pvcUpdatedAt: cost?.period ?? null,
        previousAdjustment: previous ? {
          period: previous.period, freightNoVat: previous.freightNoVat,
          pvcNoVat: previous.pvcNoVat, pvcWithVat: previous.pvcWithVat,
        } : null,
        product: cost?.product || product?.name || "",
        supplier: cost?.supplier || product?.supplier || "",
        category: cost?.category || product?.category || "",
        publicPrice: valueFromPrice(publicPricePrice?.publicPrice, cost?.publicPrice ?? 0),
        vatRate: vatPrice?.vatRate ?? cost?.vatRate ?? 21,
        markup: markupPrice?.markup ?? cost?.markup ?? 0,
        costDgNoVat: savedCostDg > 0 ? savedCostDg : liveCostDg,
        freightNoVat: (() => {
          const costDg = savedCostDg > 0 ? savedCostDg : liveCostDg;
          const criterion = getActiveCriterion(
            freightCriteriaStore[assignment.uniqueCode] ?? [],
            targetPeriodKey,
          );
          if (criterion) {
            return criterion.mode === "pct"
              ? roundMoney((costDg * criterion.value) / 100)
              : roundMoney(criterion.value);
          }
          return cost?.freightNoVat ?? 0;
        })(),
        pvcNoVat: cost?.pvcNoVat || 0,
        pvcWithVat: cost?.pvcWithVat || 0,
        channelFeePct: cost?.channelFeePct ?? null,
        latestSupplierCostDg: liveCostDg,
        supplierCostDgDate: sourceDateOrNull(costDgPrice),
        hasPriceAlert:
          segment === "active" && savedCostDg > 0 && liveCostDg > 0 && Math.abs(savedCostDg - liveCostDg) > 0.01,
        segment,
        pvcHistory,
        freightCriterion: getActiveCriterion(
          freightCriteriaStore[assignment.uniqueCode] ?? [],
          targetPeriodKey,
        ),
      };
    })
    .sort((a, b) => a.clientCode.localeCompare(b.clientCode, "es", { numeric: true }));

  if (rows.length === 0) {
    return NextResponse.json({
      rows,
      message: `${clientName} todavía no tiene códigos cliente cargados: cargalos en Códigos cliente para ver su estructura.`,
      source: "postgresql",
    });
  }

  // Amex: porcentaje del período elegido (0 si todavía no se guardó). Null para los demás clientes.
  const amexPct = isAmexClient(clientName)
    ? allCostRows.find((row) => row.period === targetPeriodKey && row.amexPct != null)?.amexPct ?? 0
    : null;

  const activeCount = rows.filter((r) => r.segment === "active").length;
  const inactiveStockCount = rows.filter((r) => r.segment === "inactive_with_stock").length;
  const inactiveCount = rows.filter((r) => r.segment === "inactive").length;

  return NextResponse.json({
    rows,
    amexPct,
    message: `${activeCount} activos · ${inactiveStockCount} inactivos con stock · ${inactiveCount} inactivos — ${rows.length} códigos en total.`,
    source: "postgresql",
  });
}

export async function PUT(request: Request) {
  const denied = await checkApiAccess(["precios"], true);
  if (denied) return denied;
  const body = (await request.json()) as {
    client?: string;
    month?: number;
    year?: number;
    rows?: CostStructureRow[];
    amexPct?: number;
    channel?: string;
  };
  const client = body.client || "";
  const now = new Date();
  const month = Number(body.month || now.getMonth() + 1);
  const year = Number(body.year || now.getFullYear());
  const rows = body.rows || [];

  const clientName = await costClientName(client, true);
  if (!clientName) {
    return NextResponse.json(
      { ok: false, message: "Cliente inválido." },
      { status: 400 },
    );
  }

  const channel = requestedChannel(clientName, body.channel);
  if (channel === null) {
    return NextResponse.json({ ok: false, message: "Elegí un canal." }, { status: 400 });
  }
  const period = periodLabel(year, month);
  const amexPct = isAmexClient(clientName) && typeof body.amexPct === "number" && Number.isFinite(body.amexPct)
    ? body.amexPct
    : null;
  const rates = await ratesForPeriod(clientName, period, channel);
  const nextRows: ExcelSantanderCostRow[] = rows.map((row) => {
    // La comisión del canal solo existe en los clientes con canales.
    const channelFeePct = channel && Number.isFinite(row.channelFeePct) ? row.channelFeePct : null;
    const calc = calculateSantanderCost({ ...row, channelFeePct }, rates);
    return {
      client: clientName,
      period,
      month,
      year,
      date: `${period}-01`,
      clientCode: row.clientCode,
      uniqueCode: row.uniqueCode,
      costUpdated:
        row.costDgUpdatedAt?.startsWith(period) &&
        row.pvcUpdatedAt?.startsWith(period)
          ? "OK"
          : "",
      product: row.product,
      supplier: row.supplier,
      category: row.category,
      publicPrice: row.publicPrice,
      vatRate: row.vatRate,
      markup: row.markup,
      ppNoVat: calc.ppNoVat,
      costDgNoVat: row.costDgNoVat,
      insurance: calc.insurance,
      grossIncome: calc.grossIncome,
      debitTax: calc.debitTax,
      creditTax: calc.creditTax,
      freightNoVat: row.freightNoVat,
      totalCost: calc.totalCost,
      pvcNoVat: row.pvcNoVat,
      pvcWithVat: row.pvcWithVat,
      profit: calc.profit,
      profitPercentage: calc.profitPercentage,
      missionsTax: calc.missionsTax,
      volumetricWeight: 0,
      unitsPerPackage: 0,
      source: "WEB",
      amexPct,
      channel: channel || null,
      channelFeePct,
    };
  });

  await upsertSantanderCostsInPostgres(nextRows);

  // El porcentaje de Amex es uno por período: se actualiza también en las filas ya guardadas.
  if (amexPct !== null) {
    const updated = await setCostPeriodAmexPctInPostgres(clientName, period, amexPct);
    if (updated === 0) {
      return NextResponse.json({
        ok: false,
        message: `El porcentaje de Amex se guarda junto con la estructura del período ${period}, y ese período todavía no tiene precios guardados. Guardá al menos un PVC del período y el porcentaje se guarda con él.`,
      }, { status: 400 });
    }
  }

  // Persist freight criteria for rows where one was applied this session
  for (const row of rows) {
    if (row.freightMode && row.freightValue != null) {
      const entry = {
        mode: row.freightMode,
        value: row.freightValue,
        effectiveFrom: period,
      } as const;
      await upsertFreightCriterionInPostgres(row.uniqueCode, entry);
    }
  }

  return NextResponse.json({
    ok: true,
    rows,
    message: rows.length === 0 && amexPct !== null
      ? `Porcentaje de ${clientName} ${period} guardado: ${amexPct}%.`
      : `${rows.length} fila${rows.length === 1 ? "" : "s"} de ${clientName} ${period} guardada${rows.length === 1 ? "" : "s"}.`,
    source: "postgresql",
  });
}

export async function PATCH(request: Request) {
  const denied = await checkApiAccess(["precios"], true);
  if (denied) return denied;
  const body = (await request.json()) as {
    client?: string;
    clientCode?: string;
    uniqueCode?: string;
    channel?: string;
    period?: string;
    freightNoVat?: number;
    pvcNoVat?: number;
    pvcWithVat?: number;
  };

  const patchClientName = await costClientName(body.client || "", true);
  if (!patchClientName) {
    return NextResponse.json({ ok: false, message: "Cliente inválido." }, { status: 400 });
  }

  const clientCode = body.clientCode || "";
  const uniqueCode = body.uniqueCode || "";
  const period = body.period || "";
  if ((!clientCode && !uniqueCode) || !period) {
    return NextResponse.json({ ok: false, message: "Parámetros incompletos." }, { status: 400 });
  }

  const channel = requestedChannel(patchClientName, body.channel);
  if (channel === null) {
    return NextResponse.json({ ok: false, message: "Elegí un canal." }, { status: 400 });
  }
  const allRows = await readSantanderCostsFromPostgres(patchClientName);
  const idx = allRows.findIndex(
    (r) => sameCostRow(r, { clientCode, uniqueCode }) && r.period === period && (r.channel ?? "") === channel &&
      canonicalClient(r.client) === canonicalClient(patchClientName),
  );
  if (idx === -1) {
    return NextResponse.json({ ok: false, message: "Fila no encontrada." }, { status: 404 });
  }

  const existing = allRows[idx];
  const freightNoVat = typeof body.freightNoVat === "number" ? body.freightNoVat : existing.freightNoVat;
  const pvcNoVat = typeof body.pvcNoVat === "number" ? body.pvcNoVat : existing.pvcNoVat;
  const pvcWithVat = typeof body.pvcWithVat === "number" ? body.pvcWithVat : existing.pvcWithVat;

  const tempRow: CostStructureRow = {
    id: existing.uniqueCode,
    active: true,
    stock: 0,
    date: existing.date,
    clientCode: existing.clientCode,
    uniqueCode: existing.uniqueCode,
    costDgUpdatedAt: null,
    pvcUpdatedAt: null,
    product: existing.product,
    supplier: existing.supplier,
    category: existing.category,
    publicPrice: existing.publicPrice,
    vatRate: existing.vatRate,
    markup: existing.markup,
    costDgNoVat: existing.costDgNoVat,
    freightNoVat,
    pvcNoVat,
    pvcWithVat,
    channelFeePct: existing.channelFeePct,
    latestSupplierCostDg: 0,
    supplierCostDgDate: null,
    hasPriceAlert: false,
    segment: "active",
    pvcHistory: [],
    freightCriterion: null,
  };

  const calc = calculateSantanderCost(tempRow, await ratesForPeriod(patchClientName, period, channel));
  allRows[idx] = {
    ...existing,
    freightNoVat,
    pvcNoVat,
    pvcWithVat,
    ppNoVat: calc.ppNoVat,
    insurance: calc.insurance,
    grossIncome: calc.grossIncome,
    debitTax: calc.debitTax,
    creditTax: calc.creditTax,
    missionsTax: calc.missionsTax,
    totalCost: calc.totalCost,
    profit: calc.profit,
    profitPercentage: calc.profitPercentage,
  };
  await upsertSantanderCostsInPostgres([allRows[idx]]);

  return NextResponse.json({ ok: true, profitPercentage: calc.profitPercentage, message: "Registro actualizado." });
}

export async function DELETE(request: Request) {
  const denied = await checkApiAccess(["precios"], true);
  if (denied) return denied;
  const url = new URL(request.url);
  const client = url.searchParams.get("client") || "";
  const clientCode = url.searchParams.get("clientCode") || "";
  const uniqueCode = url.searchParams.get("uniqueCode") || "";
  const period = url.searchParams.get("period") || "";

  const deleteClientName = await costClientName(client, true);
  if (!deleteClientName) {
    return NextResponse.json({ ok: false, message: "Cliente inválido." }, { status: 400 });
  }
  if ((!clientCode && !uniqueCode) || !period) {
    return NextResponse.json({ ok: false, message: "Parámetros incompletos." }, { status: 400 });
  }

  const channel = requestedChannel(deleteClientName, url.searchParams.get("channel"));
  if (channel === null) {
    return NextResponse.json({ ok: false, message: "Elegí un canal." }, { status: 400 });
  }
  const removed = await deleteSantanderCostFromPostgres(deleteClientName, { clientCode, uniqueCode }, period, channel);
  if (removed === 0) {
    return NextResponse.json({ ok: false, message: "Fila no encontrada." }, { status: 404 });
  }
  return NextResponse.json({ ok: true, message: "Registro eliminado." });
}
