// Cotizar (Estructura de costos): una cotización armada desde cero con productos de cualquier cliente, sin código
// cliente. El costo sale de Precios (el último costo DG informado de cada producto) y las tasas, del cliente y canal
// que se elija. El PVC de cada renglón sale del margen objetivo de la cotización y se mueve con un incremento
// (positivo) o un descuento (negativo) en %; el margen que queda se muestra, no se edita. Se pueden sumar
// productos que no están en la base (custom), escribiendo a mano el nombre y el costo.
// Banco de la Pampa se cotiza como su planilla: el precio sale del Precio Público, no del margen
// (PVB = PP s/IVA + incremento, menos el descuento, más el flete) y la ganancia es lo que queda.
import { calculate, proposedPvcNoVat, round2, rowPriceRates, type CostRate } from "@/lib/cost-structure-calculation";

// Clientes con formato propio de propuesta (lib/product-proposal-excel.ts). Cotizar deja elegir uno para el
// Excel con fotos; sin elegir sale el formato general.
// Pampa usa el formato general (es el de la propuesta que se le manda), con su código cliente.
export const PROPOSAL_FORMATS = ["Amex", "Credicoop", "Massalin", "Pampa", "Santander", "Umiles"];

export function proposalFormatFor(client: string) {
  const wanted = client.trim().toLowerCase();
  return PROPOSAL_FORMATS.find((name) => name.toLowerCase() === wanted) ?? "";
}

// Incremento con el que arranca cada renglón según el cliente: a Banco de la Pampa siempre se le cotiza +10%.
export function isPampaQuote(...clients: string[]) {
  return clients.some((client) => /pampa/i.test(client));
}

export function defaultAdjustmentPct(...clients: string[]) {
  return isPampaQuote(...clients) ? 10 : 0;
}

// Descuento de la planilla de Pampa sobre el PP s/IVA con el incremento (columna "Descuento", 0,1).
export const PAMPA_DISCOUNT_PCT = 10;

export type QuoteCatalogProduct = {
  code: string;
  name: string;
  brand: string;
  supplier: string;
  category: string;
  imageUrl: string;
  costDg: number;
  costDgDate: string | null;
  vatRate: number;
  publicPrice: number;
  freightNoVat: number;
};

export type QuoteItem = {
  uniqueCode: string;
  product: string;
  brand: string;
  supplier: string;
  category: string;
  quantity: number;
  costDg: number;
  freightNoVat: number;
  vatRate: number;
  // Precio público con IVA (de Precios o de la planilla importada). Es la base del precio de Pampa.
  publicPrice: number;
  // Margen objetivo con el que se calcula el PVC base (el de la cotización).
  marginPct: number;
  // Incremento (+) o descuento (−) sobre el PVC base, en %. En Pampa, sobre el Precio Público.
  adjustmentPct: number;
  // Producto que no está en la base: nombre, marca y costo se escriben a mano.
  custom: boolean;
};

export type QuoteLine = QuoteItem & {
  basePvcNoVat: number;
  // Columnas de la planilla de Pampa (en los demás clientes quedan en 0, salvo el markup).
  publicPricePlus: number;
  publicPriceNoVat: number;
  publicPriceNoVatPlus: number;
  // Precio público s/IVA sobre el costo DG (Mark Up de la planilla).
  markUp: number;
  pvcNoVat: number;
  pvcWithVatResult: number;
  totalCost: number;
  profit: number;
  profitPct: number;
  totalWithVat: number;
  // Margen imposible con estas tasas (el PVC no se puede calcular).
  invalid: boolean;
};

export function newQuoteItem(product: QuoteCatalogProduct, marginPct: number, adjustmentPct = 0): QuoteItem {
  return {
    uniqueCode: product.code,
    product: product.name,
    brand: product.brand,
    supplier: product.supplier,
    category: product.category,
    quantity: 1,
    costDg: product.costDg,
    freightNoVat: product.freightNoVat,
    vatRate: product.vatRate,
    publicPrice: product.publicPrice,
    marginPct,
    adjustmentPct,
    custom: false,
  };
}

export function newCustomQuoteItem(marginPct: number, adjustmentPct = 0): QuoteItem {
  return {
    uniqueCode: "", product: "", brand: "", supplier: "", category: "",
    quantity: 1, costDg: 0, freightNoVat: 0, vatRate: 21, publicPrice: 0, marginPct, adjustmentPct, custom: true,
  };
}

const finite = (value: number, fallback = 0) => (Number.isFinite(value) ? value : fallback);

export function quoteLine(item: QuoteItem, rates: CostRate[], options: { pampa?: boolean } = {}): QuoteLine {
  const costoItems = rates.filter((rate) => rate.appliesTo === "COSTO");
  const precioItems = rates.filter((rate) => rate.appliesTo !== "COSTO");
  const vatRate = finite(item.vatRate, 21);
  const costDg = finite(item.costDg);
  const freight = finite(item.freightNoVat);
  const adjustment = 1 + finite(item.adjustmentPct) / 100;
  const publicPrice = Math.max(0, finite(item.publicPrice));
  const publicPriceNoVat = round2(publicPrice / (1 + vatRate / 100));
  const publicPricePlus = round2(publicPrice * adjustment);
  const publicPriceNoVatPlus = round2(publicPriceNoVat * adjustment);
  let basePvcNoVat: number;
  let pvcNoVat: number;
  let invalid = false;
  if (options.pampa) {
    basePvcNoVat = publicPriceNoVatPlus;
    pvcNoVat = round2(publicPriceNoVatPlus * (1 - PAMPA_DISCOUNT_PCT / 100) + freight);
  } else {
    const proposed = proposedPvcNoVat(costDg, freight, finite(item.marginPct), costoItems, rowPriceRates({ vatRate }, precioItems));
    invalid = proposed === null;
    basePvcNoVat = proposed ?? 0;
    pvcNoVat = Math.max(0, round2(basePvcNoVat * adjustment));
  }
  const calc = calculate({ publicPrice: 0, vatRate, costDgNoVat: costDg, freightNoVat: freight, pvcNoVat }, costoItems, precioItems);
  const pvcWithVatResult = round2(pvcNoVat * (1 + vatRate / 100));
  const quantity = Math.max(0, finite(item.quantity, 1));
  return {
    ...item,
    basePvcNoVat,
    publicPricePlus,
    publicPriceNoVat,
    publicPriceNoVatPlus,
    markUp: costDg > 0 ? Math.round((publicPriceNoVat / costDg) * 100) / 100 : 0,
    pvcNoVat,
    pvcWithVatResult,
    totalCost: calc.totalCost,
    profit: calc.profit,
    profitPct: pvcNoVat > 0 ? calc.profitPct : 0,
    totalWithVat: round2(pvcWithVatResult * quantity),
    invalid,
  };
}

export function quoteTotals(lines: QuoteLine[]) {
  const quantity = (line: QuoteLine) => Math.max(0, finite(line.quantity, 1));
  const totalNoVat = round2(lines.reduce((sum, line) => sum + line.pvcNoVat * quantity(line), 0));
  const totalWithVat = round2(lines.reduce((sum, line) => sum + line.totalWithVat, 0));
  const profit = round2(lines.reduce((sum, line) => sum + line.profit * quantity(line), 0));
  return { totalNoVat, totalWithVat, profit, profitPct: totalNoVat > 0 ? round2((profit / totalNoVat) * 100) : 0 };
}

// Renglones guardados o recibidos: se limpian y se descartan los que no tienen producto.
export function cleanQuoteItems(value: unknown): QuoteItem[] {
  if (!Array.isArray(value)) return [];
  const text = (input: unknown, max = 300) => String(input ?? "").trim().slice(0, max);
  const num = (input: unknown, fallback = 0) => {
    const parsed = Number(input);
    return Number.isFinite(parsed) ? parsed : fallback;
  };
  return value
    .filter((raw): raw is Record<string, unknown> => !!raw && typeof raw === "object")
    .map((raw) => ({
      uniqueCode: text(raw.uniqueCode, 255),
      product: text(raw.product),
      brand: text(raw.brand),
      supplier: text(raw.supplier),
      category: text(raw.category),
      quantity: Math.max(0, num(raw.quantity, 1)),
      costDg: num(raw.costDg),
      freightNoVat: num(raw.freightNoVat),
      vatRate: num(raw.vatRate, 21),
      publicPrice: Math.max(0, num(raw.publicPrice)),
      marginPct: num(raw.marginPct),
      adjustmentPct: Math.max(-99, num(raw.adjustmentPct)),
      custom: raw.custom === true,
    }))
    .filter((item) => item.uniqueCode || item.product)
    .slice(0, 300);
}
