import Decimal from 'decimal.js';
import {
  AgedStockRow,
  CompanyDataset,
  CostingMethod,
  ExpenseDetailRow,
  ExpensePartnerSummaryRow,
  GrossMarginRow,
  IncomeStatementMonthlyRow,
  IncomeStatementResult,
  Invoice,
  InvoiceLine,
  InvoiceType,
  LedgerCalculationResult,
  NegativeStockAlert,
  NxtReportRow,
  PartnerSummaryRow,
  PeriodProductSnapshot,
  PnlDataSource,
  ReferenceHistoryGroup,
  StockCardEntry,
  VatFilingCycle,
  VatPeriodRow,
  VatRateBreakdownRow,
} from '../types/inventory';
import { add, cmp, D, div, isNeg, isPos, isZero, mul, roundVND, sub, toStr } from '../utils/decimal';
import {
  daysBetween,
  getMonthDateRange,
  getPeriodKey,
  getQuarterDateRange,
  normalizeMatchKey,
} from '../utils/normalize';
import { classifyTaxInvoiceSummary } from './taxInvoiceEngine';

interface RawMovementEvent {
  id: string;
  productId: string;
  date: string;
  periodKey: string;
  kind: 'OPENING' | 'IN' | 'OUT' | 'ADJUST_IN' | 'ADJUST_OUT';
  priority: number; // 0: OPENING, 1: IN, 2: ADJUST_IN, 3: OUT, 4: ADJUST_OUT
  voucherLabel: string;
  invoiceId?: string;
  invoiceLineId?: string;
  invoiceNo?: string;
  serialNo?: string;
  lineIndex: number;
  partnerName?: string;
  partnerMst?: string;
  referenceTag?: string;
  rawUnit?: string;
  rawQty?: string;
  conversionFactor?: string;
  qty: Decimal; // Always positive magnitude
  inValue: Decimal; // Value for OPENING / IN / ADJUST_IN (0 for OUT)
  unitCostOverride?: Decimal;
  isPromo?: boolean;
  allocatedDiscount?: Decimal;
  note?: string;
}

interface FifoLot {
  qty: Decimal;
  unitCost: Decimal;
  value: Decimal;
}

/**
 * Compute per-line effective purchase inventory cost (after VAT method & commercial discount allocation).
 * Returns Map<invoiceLineId, { inventoryValue: Decimal; allocatedDiscount: Decimal }>
 */
function computePurchaseLineValues(
  invoices: Invoice[],
  linesByInvoice: Map<string, InvoiceLine[]>,
  vatMethod: 'DEDUCTION' | 'DIRECT'
): Map<string, { value: Decimal; allocatedDiscount: Decimal }> {
  const result = new Map<string, { value: Decimal; allocatedDiscount: Decimal }>();

  for (const inv of invoices) {
    if (inv.type !== 'PURCHASE') continue;
    const invLines = linesByInvoice.get(inv.id) ?? [];

    // Sum total commercial discounts on this purchase invoice
    let totalDiscount = D(0);
    for (const l of invLines) {
      if (l.natureEffect === 'DISCOUNT') {
        const lineAmt = vatMethod === 'DIRECT' ? add(l.amount, l.taxAmount) : D(l.amount);
        totalDiscount = add(totalDiscount, lineAmt.abs());
      }
    }

    // Normal inventory lines eligible for discount allocation
    const normalInvLines: { line: InvoiceLine; baseVal: Decimal }[] = [];
    let totalBaseVal = D(0);

    for (const l of invLines) {
      if (l.lineType !== 'INVENTORY') continue;
      if (l.natureEffect === 'PROMO') {
        result.set(l.id, { value: D(0), allocatedDiscount: D(0) });
        continue;
      }
      if (l.natureEffect === 'DISCOUNT') continue;

      const baseVal = vatMethod === 'DIRECT' ? add(l.amount, l.taxAmount) : D(l.amount);
      normalInvLines.push({ line: l, baseVal });
      if (baseVal.isPositive()) {
        totalBaseVal = add(totalBaseVal, baseVal);
      }
    }

    if (totalDiscount.isZero() || normalInvLines.length === 0 || totalBaseVal.isZero()) {
      for (const item of normalInvLines) {
        result.set(item.line.id, { value: roundVND(item.baseVal), allocatedDiscount: D(0) });
      }
      continue;
    }

    // Allocate commercial discount proportionally using exact Decimal, absorbing rounding remainder on largest line
    let allocatedSum = D(0);
    let largestIdx = 0;
    let largestBase = D(-1);
    const allocs: Decimal[] = [];

    normalInvLines.forEach((item, idx) => {
      if (item.baseVal.gt(largestBase)) {
        largestBase = item.baseVal;
        largestIdx = idx;
      }
      const share = roundVND(div(mul(totalDiscount, item.baseVal), totalBaseVal));
      allocs.push(share);
      allocatedSum = add(allocatedSum, share);
    });

    const remainder = sub(roundVND(totalDiscount), allocatedSum);
    if (!remainder.isZero()) {
      allocs[largestIdx] = add(allocs[largestIdx], remainder);
    }

    normalInvLines.forEach((item, idx) => {
      const disc = allocs[idx];
      const netVal = Decimal.max(D(0), sub(roundVND(item.baseVal), disc));
      result.set(item.line.id, { value: netVal, allocatedDiscount: disc });
    });
  }

  return result;
}

/**
 * Full deterministic Decimal Inventory & Costing Calculation Engine.
 */
export function calculateLedger(
  dataset: CompanyDataset,
  costingOverride?: CostingMethod
): LedgerCalculationResult {
  const costingMethod = costingOverride ?? dataset.company.costingMethod;
  const productsById = new Map(dataset.products.map((p) => [p.id, p]));
  const invoicesById = new Map(dataset.invoices.map((i) => [i.id, i]));
  const closedPeriodMap = new Map(dataset.closedPeriods.map((cp) => [cp.periodKey, cp]));

  // Conversion map: `${productId}|${normUnit}` -> factor Decimal
  const conversionMap = new Map<string, Decimal>();
  for (const c of dataset.uomConversions) {
    const factor = D(c.toBaseFactor);
    if (factor.isPositive()) {
      conversionMap.set(`${c.productId}|${normalizeMatchKey(c.fromUnit)}`, factor);
    }
  }

  const linesByInvoice = new Map<string, InvoiceLine[]>();
  for (const l of dataset.invoiceLines) {
    const arr = linesByInvoice.get(l.invoiceId) ?? [];
    arr.push(l);
    linesByInvoice.set(l.invoiceId, arr);
  }

  const purchaseValues = computePurchaseLineValues(
    dataset.invoices,
    linesByInvoice,
    dataset.company.vatMethod
  );

  // Collect all raw inventory movement events grouped by productId
  const eventsByProduct = new Map<string, RawMovementEvent[]>();
  const periodSet = new Set<string>();

  const pushEvent = (ev: RawMovementEvent) => {
    const arr = eventsByProduct.get(ev.productId) ?? [];
    arr.push(ev);
    eventsByProduct.set(ev.productId, arr);
    if (ev.periodKey) periodSet.add(ev.periodKey);
  };

  // 1. Opening Balances
  for (const ob of dataset.openingBalances) {
    if (!productsById.has(ob.productId)) continue;
    const qty = D(ob.quantity);
    const val = D(ob.totalValue);
    if (qty.isZero() && val.isZero()) continue;
    pushEvent({
      id: `ob_${ob.id}`,
      productId: ob.productId,
      date: ob.effectiveDate,
      periodKey: getPeriodKey(ob.effectiveDate),
      kind: 'OPENING',
      priority: 0,
      voucherLabel: 'Tồn đầu kỳ',
      lineIndex: 0,
      qty: qty.abs(),
      inValue: roundVND(val),
      note: ob.note || 'Số dư tồn đầu kỳ',
    });
  }

  // 2. Invoice Lines (INVENTORY only, excluding DISCOUNT lines)
  for (const line of dataset.invoiceLines) {
    if (line.lineType !== 'INVENTORY' || !line.productId || line.natureEffect === 'DISCOUNT') {
      continue;
    }
    const inv = invoicesById.get(line.invoiceId);
    const prod = productsById.get(line.productId);
    if (!inv || !prod) continue;

    const rawQty = D(line.quantity);
    if (rawQty.isZero()) continue;

    // Resolve UoM conversion factor
    let factor = D(1);
    const lineUnitKey = normalizeMatchKey(line.normalizedUnit || line.rawUnit);
    const baseUnitKey = normalizeMatchKey(prod.baseUnit);
    if (lineUnitKey && baseUnitKey && lineUnitKey !== baseUnitKey) {
      const found = conversionMap.get(`${prod.id}|${lineUnitKey}`);
      if (found) factor = found;
    }

    const baseQty = mul(rawQty, factor);
    const isPurchase = inv.type === 'PURCHASE';
    // Handle negative return quantities cleanly: negative purchase -> OUT, negative sale -> IN
    let effectiveKind: 'IN' | 'OUT' = isPurchase ? 'IN' : 'OUT';
    if (baseQty.isNegative()) {
      effectiveKind = isPurchase ? 'OUT' : 'IN';
    }

    const absQty = baseQty.abs();
    const pValInfo = purchaseValues.get(line.id);
    const inVal =
      effectiveKind === 'IN'
        ? isPurchase
          ? pValInfo?.value ?? roundVND(D(line.amount))
          : line.natureEffect === 'PROMO'
          ? D(0)
          : roundVND(D(line.amount).abs()) // Sale return enters at absolute line value unless costed
        : D(0);

    const voucherPrefix = isPurchase ? 'PN' : 'PX';
    const voucherLabel = `${voucherPrefix} ${inv.serialNo ? `${inv.serialNo}-` : ''}${inv.invoiceNo}`;

    pushEvent({
      id: `line_${line.id}`,
      productId: prod.id,
      date: inv.invoiceDate,
      periodKey: getPeriodKey(inv.invoiceDate),
      kind: effectiveKind,
      priority: effectiveKind === 'IN' ? 1 : 3,
      voucherLabel,
      invoiceId: inv.id,
      invoiceLineId: line.id,
      invoiceNo: inv.invoiceNo,
      serialNo: inv.serialNo,
      lineIndex: line.lineIndex,
      partnerName: inv.partnerName,
      partnerMst: inv.partnerMst,
      referenceTag: line.referenceTag || undefined,
      rawUnit: line.normalizedUnit || line.rawUnit,
      rawQty: toStr(rawQty),
      conversionFactor: toStr(factor),
      qty: absQty,
      inValue: inVal,
      isPromo: line.natureEffect === 'PROMO',
      allocatedDiscount: pValInfo?.allocatedDiscount,
      note: line.natureEffect === 'PROMO' ? 'Hàng khuyến mãi (giá trị 0)' : undefined,
    });
  }

  // Also include periods from non-inventory invoices so filters list all active invoice months
  for (const inv of dataset.invoices) {
    if (inv.invoiceDate) periodSet.add(getPeriodKey(inv.invoiceDate));
  }

  // 3. Stock Adjustments (Kiểm kê)
  for (const adj of dataset.stockAdjustments) {
    if (!productsById.has(adj.productId)) continue;
    const diff = D(adj.diffQty);
    if (diff.isZero()) continue;
    const isIncrease = diff.isPositive();
    const overrideCost = D(adj.unitCostOverride);
    pushEvent({
      id: `adj_${adj.id}`,
      productId: adj.productId,
      date: adj.adjustmentDate,
      periodKey: getPeriodKey(adj.adjustmentDate),
      kind: isIncrease ? 'ADJUST_IN' : 'ADJUST_OUT',
      priority: isIncrease ? 2 : 4,
      voucherLabel: `KK ${adj.voucherNo}`,
      invoiceNo: adj.voucherNo,
      serialNo: 'KK',
      lineIndex: 0,
      partnerName: 'Điều chỉnh kiểm kê',
      qty: diff.abs(),
      inValue: isIncrease && overrideCost.isPositive() ? roundVND(mul(diff.abs(), overrideCost)) : D(0),
      unitCostOverride: overrideCost.isPositive() ? overrideCost : undefined,
      note: adj.reason || 'Điều chỉnh sau kiểm kê',
    });
  }

  const stockCards: Record<string, StockCardEntry[]> = {};
  const currentStockByProduct: LedgerCalculationResult['currentStockByProduct'] = {};
  const lineCogsByLineId: LedgerCalculationResult['lineCogsByLineId'] = {};
  const negativeAlerts: NegativeStockAlert[] = [];

  for (const prod of dataset.products) {
    const evs = eventsByProduct.get(prod.id) ?? [];
    evs.sort((a, b) => {
      if (a.date !== b.date) return a.date.localeCompare(b.date);
      if (a.priority !== b.priority) return a.priority - b.priority;
      if ((a.invoiceNo ?? '') !== (b.invoiceNo ?? '')) {
        return (a.invoiceNo ?? '').localeCompare(b.invoiceNo ?? '');
      }
      return a.lineIndex - b.lineIndex;
    });

    const card: StockCardEntry[] = [];
    let runningQty = D(0);
    let runningValue = D(0);
    let lastKnownUnitCost = D(0);
    let lastInDate: string | null = null;
    let lastOutDate: string | null = null;
    const fifoLots: FifoLot[] = [];

    // Group events by periodKey (YYYY-MM) so WEIGHTED_END and ClosedPeriod boundaries work cleanly
    const evsByPeriod = new Map<string, RawMovementEvent[]>();
    const prodPeriods: string[] = [];
    for (const ev of evs) {
      if (!evsByPeriod.has(ev.periodKey)) {
        evsByPeriod.set(ev.periodKey, []);
        prodPeriods.push(ev.periodKey);
      }
      evsByPeriod.get(ev.periodKey)!.push(ev);
    }

    for (const periodKey of prodPeriods) {
      const periodEvents = evsByPeriod.get(periodKey)!;
      const locked = closedPeriodMap.get(periodKey);
      const effectiveMethod: CostingMethod = locked ? locked.costingMethod : costingMethod;

      // Pre-compute end-of-month weighted average unit cost if WEIGHTED_END
      let monthlyAvgUnitCost = lastKnownUnitCost;
      if (effectiveMethod === 'WEIGHTED_END') {
        let totalQtyPool = runningQty.isPositive() ? runningQty : D(0);
        let totalValPool = runningValue.isPositive() ? runningValue : D(0);

        for (const ev of periodEvents) {
          if (ev.kind === 'OPENING' || ev.kind === 'IN') {
            totalQtyPool = add(totalQtyPool, ev.qty);
            totalValPool = add(totalValPool, ev.inValue);
          } else if (ev.kind === 'ADJUST_IN') {
            const adjVal = ev.inValue.isPositive()
              ? ev.inValue
              : roundVND(mul(ev.qty, lastKnownUnitCost));
            totalQtyPool = add(totalQtyPool, ev.qty);
            totalValPool = add(totalValPool, adjVal);
          }
        }

        if (totalQtyPool.isPositive()) {
          monthlyAvgUnitCost = div(totalValPool, totalQtyPool);
          lastKnownUnitCost = monthlyAvgUnitCost;
        }
      }

      // Track number of OUT events in period to zero out rounding dust on exact stockout
      const totalOutsInPeriod = periodEvents.filter(
        (e) => e.kind === 'OUT' || e.kind === 'ADJUST_OUT'
      ).length;
      let outsProcessed = 0;

      for (const ev of periodEvents) {
        const qtyBefore = runningQty;

        if (ev.kind === 'OPENING' || ev.kind === 'IN' || ev.kind === 'ADJUST_IN') {
          let entryValue = ev.inValue;
          if (ev.kind === 'ADJUST_IN' && entryValue.isZero() && !ev.isPromo) {
            const fallbackCost =
              ev.unitCostOverride && ev.unitCostOverride.isPositive()
                ? ev.unitCostOverride
                : effectiveMethod === 'WEIGHTED_END'
                ? monthlyAvgUnitCost
                : lastKnownUnitCost;
            entryValue = roundVND(mul(ev.qty, fallbackCost));
          }

          const entryUnitCost = ev.qty.isPositive() ? div(entryValue, ev.qty) : D(0);
          runningQty = add(runningQty, ev.qty);
          runningValue = add(runningValue, entryValue);

          if (ev.kind === 'IN' || ev.kind === 'OPENING') {
            lastInDate = ev.date;
          }

          if (effectiveMethod === 'WEIGHTED_MOVING') {
            if (runningQty.isPositive()) {
              lastKnownUnitCost = div(runningValue, runningQty);
            } else if (entryUnitCost.isPositive()) {
              lastKnownUnitCost = entryUnitCost;
            }
          } else if (effectiveMethod === 'FIFO') {
            fifoLots.push({ qty: ev.qty, unitCost: entryUnitCost, value: entryValue });
            if (entryUnitCost.isPositive()) lastKnownUnitCost = entryUnitCost;
          } else {
            // WEIGHTED_END
            if (monthlyAvgUnitCost.isPositive()) {
              lastKnownUnitCost = monthlyAvgUnitCost;
            } else if (entryUnitCost.isPositive()) {
              lastKnownUnitCost = entryUnitCost;
            }
          }

          card.push({
            id: ev.id,
            productId: prod.id,
            date: ev.date,
            periodKey: ev.periodKey,
            kind: ev.kind,
            voucherLabel: ev.voucherLabel,
            invoiceId: ev.invoiceId,
            invoiceNo: ev.invoiceNo,
            serialNo: ev.serialNo,
            partnerName: ev.partnerName,
            partnerMst: ev.partnerMst,
            referenceTag: ev.referenceTag,
            rawUnit: ev.rawUnit,
            rawQty: ev.rawQty,
            conversionFactor: ev.conversionFactor,
            inQty: toStr(ev.qty),
            inValue: toStr(roundVND(entryValue)),
            outQty: '0',
            outValue: '0',
            unitCost: toStr(entryUnitCost, 2),
            runningQty: toStr(runningQty),
            runningValue: toStr(roundVND(runningValue)),
            note: ev.note,
            isPromo: ev.isPromo,
            allocatedDiscount:
              ev.allocatedDiscount && ev.allocatedDiscount.isPositive()
                ? toStr(roundVND(ev.allocatedDiscount))
                : undefined,
          });
        } else {
          // OUT or ADJUST_OUT
          outsProcessed++;
          if (ev.kind === 'OUT') lastOutDate = ev.date;

          let outValue = D(0);
          let outUnitCost = D(0);

          if (effectiveMethod === 'WEIGHTED_END') {
            outUnitCost = monthlyAvgUnitCost;
            const nextQty = sub(runningQty, ev.qty);
            if (nextQty.isZero() && outsProcessed === totalOutsInPeriod && runningValue.isPositive()) {
              // Exact stockout at end of period: flush residual value to avoid 1-VND rounding dust
              outValue = roundVND(runningValue);
            } else {
              outValue = roundVND(mul(ev.qty, outUnitCost));
            }
          } else if (effectiveMethod === 'WEIGHTED_MOVING') {
            outUnitCost = runningQty.isPositive() ? div(runningValue, runningQty) : lastKnownUnitCost;
            const nextQty = sub(runningQty, ev.qty);
            if (nextQty.isZero() && runningValue.isPositive()) {
              outValue = roundVND(runningValue);
            } else {
              outValue = roundVND(mul(ev.qty, outUnitCost));
            }
          } else {
            // FIFO consumption
            let remainingToConsume = ev.qty;
            let consumedVal = D(0);
            while (remainingToConsume.isPositive() && fifoLots.length > 0) {
              const lot = fifoLots[0];
              if (lot.qty.lte(remainingToConsume)) {
                consumedVal = add(consumedVal, lot.value);
                remainingToConsume = sub(remainingToConsume, lot.qty);
                fifoLots.shift();
              } else {
                const takeVal = roundVND(mul(remainingToConsume, lot.unitCost));
                consumedVal = add(consumedVal, takeVal);
                lot.qty = sub(lot.qty, remainingToConsume);
                lot.value = sub(lot.value, takeVal);
                remainingToConsume = D(0);
              }
            }
            if (remainingToConsume.isPositive()) {
              // Deficit (negative stock) valued at lastKnownUnitCost
              consumedVal = add(consumedVal, roundVND(mul(remainingToConsume, lastKnownUnitCost)));
            }
            outValue = roundVND(consumedVal);
            outUnitCost = ev.qty.isPositive() ? div(outValue, ev.qty) : D(0);
          }

          runningQty = sub(runningQty, ev.qty);
          runningValue = sub(runningValue, outValue);
          if (runningQty.isZero()) {
            runningValue = D(0);
          }

          if (ev.invoiceLineId) {
            lineCogsByLineId[ev.invoiceLineId] = {
              unitCost: toStr(outUnitCost, 2),
              totalCost: toStr(roundVND(outValue)),
              baseQty: toStr(ev.qty),
            };
          }

          // Detect negative stock event with full traceability
          if (runningQty.isNegative()) {
            negativeAlerts.push({
              id: `neg_${ev.id}`,
              productId: prod.id,
              productCode: prod.code,
              productName: prod.name,
              baseUnit: prod.baseUnit,
              date: ev.date,
              invoiceId: ev.invoiceId,
              serialNo: ev.serialNo ?? '',
              invoiceNo: ev.invoiceNo ?? '',
              partnerName: ev.partnerName ?? '',
              qtyBefore: toStr(qtyBefore),
              outQty: toStr(ev.qty),
              qtyAfter: toStr(runningQty),
              voucherLabel: ev.voucherLabel,
            });
          }

          card.push({
            id: ev.id,
            productId: prod.id,
            date: ev.date,
            periodKey: ev.periodKey,
            kind: ev.kind,
            voucherLabel: ev.voucherLabel,
            invoiceId: ev.invoiceId,
            invoiceNo: ev.invoiceNo,
            serialNo: ev.serialNo,
            partnerName: ev.partnerName,
            partnerMst: ev.partnerMst,
            referenceTag: ev.referenceTag,
            rawUnit: ev.rawUnit,
            rawQty: ev.rawQty,
            conversionFactor: ev.conversionFactor,
            inQty: '0',
            inValue: '0',
            outQty: toStr(ev.qty),
            outValue: toStr(roundVND(outValue)),
            unitCost: toStr(outUnitCost, 2),
            runningQty: toStr(runningQty),
            runningValue: toStr(roundVND(runningValue)),
            note: ev.note,
            isPromo: ev.isPromo,
          });
        }
      }

      // If this month is closed and has an explicit snapshot for this product, honor snapshot balance going forward
      if (locked && locked.snapshots[prod.id]) {
        const snap = locked.snapshots[prod.id];
        runningQty = D(snap.closingQty);
        runningValue = D(snap.closingValue);
        lastKnownUnitCost = D(snap.unitCost);
      }
    }

    stockCards[prod.id] = card;
    currentStockByProduct[prod.id] = {
      qty: toStr(runningQty),
      value: toStr(roundVND(runningValue)),
      unitCost: toStr(runningQty.isPositive() ? div(runningValue, runningQty) : lastKnownUnitCost, 2),
      lastInDate,
      lastOutDate,
    };
  }

  negativeAlerts.sort((a, b) => a.date.localeCompare(b.date) || a.productCode.localeCompare(b.productCode));
  const availablePeriods = Array.from(periodSet).sort();

  return {
    stockCards,
    currentStockByProduct,
    lineCogsByLineId,
    negativeAlerts,
    availablePeriods,
  };
}

/**
 * Snapshot balances at end of a given period (YYYY-MM) for Period Closing.
 */
export function computePeriodSnapshots(
  dataset: CompanyDataset,
  ledger: LedgerCalculationResult,
  periodKey: string
): Record<string, PeriodProductSnapshot> {
  const snapshots: Record<string, PeriodProductSnapshot> = {};

  for (const prod of dataset.products) {
    const card = ledger.stockCards[prod.id] ?? [];
    let qty = D(0);
    let val = D(0);
    let unitCost = D(0);

    for (const entry of card) {
      if (entry.periodKey > periodKey) break;
      qty = D(entry.runningQty);
      val = D(entry.runningValue);
      unitCost = qty.isPositive() ? div(val, qty) : D(entry.unitCost);
    }

    snapshots[prod.id] = {
      productId: prod.id,
      closingQty: toStr(qty),
      closingValue: toStr(roundVND(val)),
      unitCost: toStr(unitCost, 2),
    };
  }

  return snapshots;
}

/**
 * Get system stock of a product as of a given date (YYYY-MM-DD) for Stocktake.
 */
export function getSystemStockAsOf(
  ledger: LedgerCalculationResult,
  productId: string,
  asOfDate: string
): { qty: string; value: string; unitCost: string } {
  const card = ledger.stockCards[productId] ?? [];
  let qty = '0';
  let value = '0';
  let unitCost = '0';
  for (const entry of card) {
    if (entry.date > asOfDate) break;
    qty = entry.runningQty;
    value = entry.runningValue;
    unitCost = D(qty).isPositive() ? toStr(div(value, qty), 2) : entry.unitCost;
  }
  return { qty, value, unitCost };
}

/**
 * Report 1: Tổng hợp Nhập - Xuất - Tồn (Số lượng và Giá trị)
 */
export function buildNxtReport(
  dataset: CompanyDataset,
  ledger: LedgerCalculationResult,
  fromDate: string,
  toDate: string
): NxtReportRow[] {
  const rows: NxtReportRow[] = [];

  for (const prod of dataset.products) {
    const card = ledger.stockCards[prod.id] ?? [];
    let openQty = D(0);
    let openValue = D(0);
    let inQty = D(0);
    let inValue = D(0);
    let outQty = D(0);
    let outValue = D(0);

    for (const entry of card) {
      if (entry.date < fromDate) {
        openQty = D(entry.runningQty);
        openValue = D(entry.runningValue);
      } else if (entry.date <= toDate) {
        if (entry.kind === 'OPENING') {
          // Opening entry falling inside the selected range counts toward opening balance
          openQty = add(openQty, entry.inQty);
          openValue = add(openValue, entry.inValue);
        } else {
          inQty = add(inQty, entry.inQty);
          inValue = add(inValue, entry.inValue);
          outQty = add(outQty, entry.outQty);
          outValue = add(outValue, entry.outValue);
        }
      }
    }

    const closeQty = sub(add(openQty, inQty), outQty);
    const closeValue = sub(add(openValue, inValue), outValue);
    const unitCost = closeQty.isPositive()
      ? div(closeValue, closeQty)
      : outQty.isPositive()
      ? div(outValue, outQty)
      : inQty.isPositive()
      ? div(inValue, inQty)
      : openQty.isPositive()
      ? div(openValue, openQty)
      : D(0);

    // Include products that have any balance or movement in the period
    if (
      !openQty.isZero() ||
      !inQty.isZero() ||
      !outQty.isZero() ||
      !closeQty.isZero() ||
      !openValue.isZero()
    ) {
      rows.push({
        productId: prod.id,
        productCode: prod.code,
        productName: prod.name,
        baseUnit: prod.baseUnit,
        minStock: prod.minStock,
        openQty: toStr(openQty),
        openValue: toStr(roundVND(openValue)),
        inQty: toStr(inQty),
        inValue: toStr(roundVND(inValue)),
        outQty: toStr(outQty),
        outValue: toStr(roundVND(outValue)),
        closeQty: toStr(closeQty),
        closeValue: toStr(roundVND(closeValue)),
        unitCost: toStr(unitCost, 2),
      });
    }
  }

  return rows.sort((a, b) => a.productCode.localeCompare(b.productCode));
}

/**
 * Report 3: Lãi gộp theo Mặt hàng, Khách hàng, hoặc Hóa đơn
 */
export function buildGrossMarginReport(
  dataset: CompanyDataset,
  ledger: LedgerCalculationResult,
  fromDate: string,
  toDate: string,
  groupBy: 'PRODUCT' | 'CUSTOMER' | 'INVOICE'
): GrossMarginRow[] {
  const productsById = new Map(dataset.products.map((p) => [p.id, p]));
  const saleInvoices = dataset.invoices.filter(
    (inv) => inv.type === 'SALE' && inv.invoiceDate >= fromDate && inv.invoiceDate <= toDate
  );
  const saleInvoiceMap = new Map(saleInvoices.map((i) => [i.id, i]));

  const linesByInv = new Map<string, InvoiceLine[]>();
  for (const l of dataset.invoiceLines) {
    if (!saleInvoiceMap.has(l.invoiceId)) continue;
    const arr = linesByInv.get(l.invoiceId) ?? [];
    arr.push(l);
    linesByInv.set(l.invoiceId, arr);
  }

  const buckets = new Map<
    string,
    { code: string; label: string; subLabel?: string; date?: string; qty: Decimal; rev: Decimal; cogs: Decimal }
  >();

  const addToBucket = (
    key: string,
    meta: { code: string; label: string; subLabel?: string; date?: string },
    qty: Decimal,
    rev: Decimal,
    cogs: Decimal
  ) => {
    const b = buckets.get(key);
    if (!b) {
      buckets.set(key, { ...meta, qty, rev, cogs });
    } else {
      b.qty = add(b.qty, qty);
      b.rev = add(b.rev, rev);
      b.cogs = add(b.cogs, cogs);
    }
  };

  for (const inv of saleInvoices) {
    const invLines = linesByInv.get(inv.id) ?? [];

    // Compute sales discount on invoice to allocate cleanly when grouping by product
    let invDiscount = D(0);
    let invGrossProductRev = D(0);
    for (const l of invLines) {
      if (l.natureEffect === 'DISCOUNT') {
        invDiscount = add(invDiscount, D(l.amount).abs());
      } else if (l.lineType !== 'NOTE') {
        if (D(l.amount).isPositive()) invGrossProductRev = add(invGrossProductRev, l.amount);
      }
    }

    for (const l of invLines) {
      if (l.lineType === 'NOTE') continue;
      const cogsInfo = ledger.lineCogsByLineId[l.id];
      const cogs = cogsInfo ? D(cogsInfo.totalCost) : D(0);
      const qty = cogsInfo ? D(cogsInfo.baseQty) : D(l.quantity);

      if (groupBy === 'INVOICE') {
        const rev = l.natureEffect === 'DISCOUNT' ? D(l.amount).abs().negated() : D(l.amount);
        addToBucket(
          inv.id,
          {
            code: `${inv.serialNo ? `${inv.serialNo}-` : ''}${inv.invoiceNo}`,
            label: inv.partnerName || '(Khách lẻ)',
            subLabel: inv.partnerMst || undefined,
            date: inv.invoiceDate,
          },
          l.lineType === 'INVENTORY' ? qty : D(0),
          rev,
          cogs
        );
      } else if (groupBy === 'CUSTOMER') {
        const rev = l.natureEffect === 'DISCOUNT' ? D(l.amount).abs().negated() : D(l.amount);
        const custKey = inv.partnerMst || normalizeMatchKey(inv.partnerName) || 'KHACH_LE';
        addToBucket(
          custKey,
          {
            code: inv.partnerMst || '—',
            label: inv.partnerName || '(Khách lẻ)',
          },
          l.lineType === 'INVENTORY' ? qty : D(0),
          rev,
          cogs
        );
      } else {
        // Group by PRODUCT (only Inventory + Service lines; allocate invoice discount proportionally)
        if (l.natureEffect === 'DISCOUNT') continue;
        const grossRev = D(l.amount);
        const discShare =
          invDiscount.isPositive() && invGrossProductRev.isPositive() && grossRev.isPositive()
            ? roundVND(div(mul(invDiscount, grossRev), invGrossProductRev))
            : D(0);
        const netRev = sub(grossRev, discShare);

        if (l.productId && productsById.has(l.productId)) {
          const prod = productsById.get(l.productId)!;
          addToBucket(
            prod.id,
            { code: prod.code, label: prod.name, subLabel: prod.baseUnit },
            qty,
            netRev,
            cogs
          );
        } else {
          const svcKey = `NONINV|${l.lineType}|${normalizeMatchKey(l.rawItemName)}`;
          addToBucket(
            svcKey,
            {
              code: l.lineType === 'SERVICE' ? 'DV' : 'CP',
              label: l.rawItemName,
              subLabel: l.normalizedUnit || l.rawUnit,
            },
            qty,
            netRev,
            D(0)
          );
        }
      }
    }
  }

  const rows: GrossMarginRow[] = [];
  buckets.forEach((b, key) => {
    const rev = roundVND(b.rev);
    const cogs = roundVND(b.cogs);
    const profit = sub(rev, cogs);
    const margin = rev.isPositive() ? mul(div(profit, rev), 100) : D(0);
    rows.push({
      key,
      code: b.code,
      label: b.label,
      subLabel: b.subLabel,
      date: b.date,
      quantity: toStr(b.qty),
      revenue: toStr(rev),
      cogs: toStr(cogs),
      grossProfit: toStr(profit),
      marginPercent: toStr(margin, 2),
    });
  });

  return rows.sort((a, b) => cmp(b.grossProfit, a.grossProfit));
}

/**
 * Report 4: Mua hàng theo Nhà cung cấp / Bán hàng theo Khách hàng
 */
export function buildPartnerReport(
  dataset: CompanyDataset,
  fromDate: string,
  toDate: string,
  type: InvoiceType
): PartnerSummaryRow[] {
  const map = new Map<string, PartnerSummaryRow>();

  for (const inv of dataset.invoices) {
    if (inv.type !== type) continue;
    if (inv.invoiceDate < fromDate || inv.invoiceDate > toDate) continue;

    const key = inv.partnerMst || normalizeMatchKey(inv.partnerName) || 'KHONG_TEN';
    const existing = map.get(key);
    const amt = D(inv.totalAmount);
    const tax = D(inv.totalTax);
    const total = add(amt, tax);

    if (!existing) {
      map.set(key, {
        partnerMst: inv.partnerMst || '—',
        partnerName: inv.partnerName || '(Không có tên)',
        invoiceCount: 1,
        lineCount: inv.lineCount,
        totalAmount: toStr(roundVND(amt)),
        totalTax: toStr(roundVND(tax)),
        totalWithTax: toStr(roundVND(total)),
        lastDate: inv.invoiceDate,
      });
    } else {
      existing.invoiceCount += 1;
      existing.lineCount += inv.lineCount;
      existing.totalAmount = toStr(roundVND(add(existing.totalAmount, amt)));
      existing.totalTax = toStr(roundVND(add(existing.totalTax, tax)));
      existing.totalWithTax = toStr(roundVND(add(existing.totalWithTax, total)));
      if (inv.invoiceDate > existing.lastDate) existing.lastDate = inv.invoiceDate;
    }
  }

  return Array.from(map.values()).sort((a, b) => cmp(b.totalAmount, a.totalAmount));
}

/**
 * Report 5: Hàng tồn lâu & Hàng dưới mức tồn tối thiểu
 */
export function buildAgedAndLowStockReport(
  dataset: CompanyDataset,
  ledger: LedgerCalculationResult,
  asOfDate: string
): AgedStockRow[] {
  const rows: AgedStockRow[] = [];

  for (const prod of dataset.products) {
    const card = ledger.stockCards[prod.id] ?? [];
    let closeQty = D(0);
    let closeValue = D(0);
    let lastInDate: string | null = null;
    let lastOutDate: string | null = null;

    for (const entry of card) {
      if (entry.date > asOfDate) break;
      closeQty = D(entry.runningQty);
      closeValue = D(entry.runningValue);
      if (entry.kind === 'IN' || entry.kind === 'OPENING') lastInDate = entry.date;
      if (entry.kind === 'OUT') lastOutDate = entry.date;
    }

    const minStock = D(prod.minStock);
    const isBelowMin = minStock.isPositive() && closeQty.lt(minStock);
    const shortageQty = isBelowMin ? sub(minStock, closeQty) : D(0);

    // Days since last outbound (or since last inbound if never sold)
    let daysSinceLastOut: number | null = null;
    if (closeQty.isPositive()) {
      const refDate = lastOutDate ?? lastInDate;
      if (refDate) {
        daysSinceLastOut = Math.max(0, daysBetween(refDate, asOfDate));
      }
    }

    if (closeQty.isPositive() || isBelowMin || closeQty.isNegative()) {
      rows.push({
        productId: prod.id,
        productCode: prod.code,
        productName: prod.name,
        baseUnit: prod.baseUnit,
        closeQty: toStr(closeQty),
        closeValue: toStr(roundVND(closeValue)),
        lastInDate,
        lastOutDate,
        daysSinceLastOut,
        minStock: toStr(minStock),
        isBelowMin,
        shortageQty: toStr(shortageQty),
      });
    }
  }

  return rows.sort((a, b) => (b.daysSinceLastOut ?? -1) - (a.daysSinceLastOut ?? -1));
}

/**
 * Reference Tag History (Biển số xe / Công trình / Hợp đồng / Lệnh sản xuất)
 */
export function buildReferenceHistory(
  dataset: CompanyDataset,
  fromDate?: string,
  toDate?: string
): ReferenceHistoryGroup[] {
  const invoicesById = new Map(dataset.invoices.map((i) => [i.id, i]));
  const groups = new Map<string, ReferenceHistoryGroup>();

  for (const line of dataset.invoiceLines) {
    if (!line.referenceTag || line.lineType === 'NOTE') continue;
    const inv = invoicesById.get(line.invoiceId);
    if (!inv) continue;
    if (fromDate && inv.invoiceDate < fromDate) continue;
    if (toDate && inv.invoiceDate > toDate) continue;

    const tag = line.referenceTag;
    let group = groups.get(tag);
    if (!group) {
      group = {
        referenceTag: tag,
        invoiceCount: 0,
        firstDate: inv.invoiceDate,
        lastDate: inv.invoiceDate,
        totalAmount: '0',
        totalTax: '0',
        items: [],
      };
      groups.set(tag, group);
    }

    group.items.push({
      date: inv.invoiceDate,
      invoiceId: inv.id,
      invoiceType: inv.type,
      serialNo: inv.serialNo,
      invoiceNo: inv.invoiceNo,
      partnerName: inv.partnerName,
      itemName: line.rawItemName,
      unit: line.normalizedUnit || line.rawUnit,
      quantity: line.quantity,
      amount: line.amount,
      lineType: line.lineType,
    });
    group.totalAmount = toStr(add(group.totalAmount, line.amount));
    group.totalTax = toStr(add(group.totalTax, line.taxAmount));
    if (inv.invoiceDate < group.firstDate) group.firstDate = inv.invoiceDate;
    if (inv.invoiceDate > group.lastDate) group.lastDate = inv.invoiceDate;
  }

  const list = Array.from(groups.values());
  for (const g of list) {
    g.invoiceCount = new Set(g.items.map((it) => it.invoiceId)).size;
    g.items.sort((a, b) => b.date.localeCompare(a.date));
  }

  return list.sort((a, b) => b.lastDate.localeCompare(a.lastDate));
}

function normalizeVatRateBucket(rawRate: string): string {
  const s = normalizeMatchKey(rawRate).replace(/%/g, '').trim();
  if (!s || s === 'kct' || s === 'kkknt' || s.includes('khong chiu') || s.includes('khong ke')) {
    return 'KCT / Khác';
  }
  const num = Number(s.replace(',', '.'));
  if (Number.isFinite(num)) {
    if (num === 0) return '0%';
    if (num === 5) return '5%';
    if (num === 8) return '8%';
    if (num === 10) return '10%';
    return `${num}%`;
  }
  return 'KCT / Khác';
}

const VAT_RATE_ORDER = ['0%', '5%', '8%', '10%', 'KCT / Khác'];

/**
 * Report 6: Tính thuế GTGT phải nộp hay còn được khấu trừ / xét hoàn theo kỳ kê khai Tháng hoặc Quý
 */
export function buildVatDeclarationReport(
  dataset: CompanyDataset,
  cycle: VatFilingCycle,
  year: number,
  openingDeductibleInput?: string
): VatPeriodRow[] {
  const openingDeductible = Decimal.max(
    D(0),
    roundVND(openingDeductibleInput ?? dataset.company.vatOpeningDeductible ?? '0')
  );

  const periods: { periodKey: string; label: string; fromDate: string; toDate: string }[] = [];
  if (cycle === 'MONTHLY') {
    for (let m = 1; m <= 12; m++) {
      const mStr = String(m).padStart(2, '0');
      const pk = `${year}-${mStr}`;
      const r = getMonthDateRange(pk);
      periods.push({
        periodKey: pk,
        label: `Tháng ${mStr}/${year}`,
        fromDate: r.from,
        toDate: r.to,
      });
    }
  } else {
    for (let q = 1; q <= 4; q++) {
      const r = getQuarterDateRange(year, q);
      periods.push({
        periodKey: `${year}-Q${q}`,
        label: `Quý ${q}/${year}`,
        fromDate: r.from,
        toDate: r.to,
      });
    }
  }

  const linesByInvoice = new Map<string, InvoiceLine[]>();
  for (const l of dataset.invoiceLines) {
    const arr = linesByInvoice.get(l.invoiceId) ?? [];
    arr.push(l);
    linesByInvoice.set(l.invoiceId, arr);
  }

  let carryDeductible = openingDeductible;
  const rows: VatPeriodRow[] = [];

  for (const p of periods) {
    let purchaseInvoiceCount = 0;
    let purchaseAmount = D(0);
    let inputVat = D(0);
    let saleInvoiceCount = 0;
    let saleAmount = D(0);
    let outputVat = D(0);

    const rateBuckets = new Map<
      string,
      { pAmt: Decimal; pTax: Decimal; sAmt: Decimal; sTax: Decimal }
    >();
    for (const label of VAT_RATE_ORDER) {
      rateBuckets.set(label, { pAmt: D(0), pTax: D(0), sAmt: D(0), sTax: D(0) });
    }

    for (const inv of dataset.invoices) {
      if (inv.invoiceDate < p.fromDate || inv.invoiceDate > p.toDate) continue;

      if (inv.type === 'PURCHASE') {
        purchaseInvoiceCount++;
        purchaseAmount = add(purchaseAmount, inv.totalAmount);
        inputVat = add(inputVat, inv.totalTax);
      } else {
        saleInvoiceCount++;
        saleAmount = add(saleAmount, inv.totalAmount);
        outputVat = add(outputVat, inv.totalTax);
      }

      const lines = linesByInvoice.get(inv.id) ?? [];
      for (const l of lines) {
        if (l.lineType === 'NOTE') continue;
        const rateKey = normalizeVatRateBucket(l.taxRate);
        let b = rateBuckets.get(rateKey);
        if (!b) {
          b = { pAmt: D(0), pTax: D(0), sAmt: D(0), sTax: D(0) };
          rateBuckets.set(rateKey, b);
        }
        if (inv.type === 'PURCHASE') {
          b.pAmt = add(b.pAmt, l.amount);
          b.pTax = add(b.pTax, l.taxAmount);
        } else {
          b.sAmt = add(b.sAmt, l.amount);
          b.sTax = add(b.sTax, l.taxAmount);
        }
      }
    }

    const rPurchaseAmt = roundVND(purchaseAmount);
    const rInputVat = roundVND(inputVat);
    const rSaleAmt = roundVND(saleAmount);
    const rOutputVat = roundVND(outputVat);
    const priorDeductible = carryDeductible;

    // Chỉ tiêu [40] / [43] = Đầu ra [35] - (Đầu vào [25] + Khấu trừ kỳ trước [22])
    const net = sub(rOutputVat, add(rInputVat, priorDeductible));
    let vatPayable = D(0);
    let vatDeductibleCarry = D(0);
    let status: VatPeriodRow['status'] = 'BALANCED';

    if (net.isPositive()) {
      vatPayable = net;
      vatDeductibleCarry = D(0);
      status = 'PAYABLE';
      carryDeductible = D(0);
    } else if (net.isNegative()) {
      vatPayable = D(0);
      vatDeductibleCarry = net.abs();
      status = 'REFUND_OR_CARRY';
      carryDeductible = net.abs();
    } else {
      carryDeductible = D(0);
    }

    const rateBreakdown: VatRateBreakdownRow[] = [];
    rateBuckets.forEach((b, rateLabel) => {
      if (!b.pAmt.isZero() || !b.pTax.isZero() || !b.sAmt.isZero() || !b.sTax.isZero()) {
        rateBreakdown.push({
          rateLabel,
          purchaseAmount: toStr(roundVND(b.pAmt)),
          purchaseTax: toStr(roundVND(b.pTax)),
          saleAmount: toStr(roundVND(b.sAmt)),
          saleTax: toStr(roundVND(b.sTax)),
        });
      }
    });

    rows.push({
      periodKey: p.periodKey,
      label: p.label,
      fromDate: p.fromDate,
      toDate: p.toDate,
      purchaseInvoiceCount,
      purchaseAmount: toStr(rPurchaseAmt),
      inputVat: toStr(rInputVat),
      saleInvoiceCount,
      saleAmount: toStr(rSaleAmt),
      outputVat: toStr(rOutputVat),
      priorDeductible: toStr(priorDeductible),
      netVat: toStr(net),
      vatPayable: toStr(vatPayable),
      vatDeductibleCarry: toStr(vatDeductibleCarry),
      status,
      rateBreakdown,
    });
  }

  return rows;
}

export function isQtyNegative(val: string): boolean {
  return isNeg(val);
}

export function isQtyPositive(val: string): boolean {
  return isPos(val);
}

export function isQtyZero(val: string): boolean {
  return isZero(val);
}

/**
 * Report 7: Báo cáo Kết quả Hoạt động Kinh doanh (KQKD — Mẫu B02-DNN) & Tính Lợi nhuận
 * Supports exact Decimal.js computation from either:
 * - 'LEDGER': Official committed vouchers (Revenue, exact Cost of Goods Sold from Stock Ledger, Operating Expenses)
 * - 'GDT_PREVIEW': Real-time preview directly from valid GDT Tax Invoices (using line-level Kho/Chi phí classification)
 */
export function buildIncomeStatementReport(
  dataset: CompanyDataset,
  ledger: LedgerCalculationResult,
  fromDate: string,
  toDate: string,
  options?: { citRatePercent?: string; source?: PnlDataSource }
): IncomeStatementResult {
  const source: PnlDataSource = options?.source ?? 'LEDGER';
  const citRateDec = Decimal.max(D(0), D(options?.citRatePercent ?? '20'));
  const vatDirect = dataset.company.vatMethod === 'DIRECT';

  let saleInvoiceCount = 0;
  let purchaseInventoryInvoiceCount = 0;
  let purchaseExpenseInvoiceCount = 0;

  let goodsRevenue = D(0);
  let serviceRevenue = D(0);
  let revenueDeductions = D(0);
  let cogs = D(0);
  let operatingExpenses = D(0);
  let operatingExpenseVat = D(0);
  let goodsPurchasedInPeriod = D(0);
  let unlinkedSalesLineCount = 0;

  interface MonthBucket {
    periodKey: string;
    saleInvIds: Set<string>;
    expenseInvIds: Set<string>;
    netRev: Decimal;
    cogs: Decimal;
    expenses: Decimal;
  }
  const monthBuckets = new Map<string, MonthBucket>();
  const getMonthBucket = (dateStr: string): MonthBucket => {
    const pk = dateStr ? dateStr.slice(0, 7) : '0000-00';
    let b = monthBuckets.get(pk);
    if (!b) {
      b = {
        periodKey: pk,
        saleInvIds: new Set(),
        expenseInvIds: new Set(),
        netRev: D(0),
        cogs: D(0),
        expenses: D(0),
      };
      monthBuckets.set(pk, b);
    }
    return b;
  };

  const expenseDetails: ExpenseDetailRow[] = [];
  const expensePartnerMap = new Map<
    string,
    { partnerMst: string; partnerName: string; invIds: Set<string>; lineCount: number; amt: Decimal; tax: Decimal }
  >();

  const recordExpenseLine = (params: {
    id: string;
    invId: string;
    date: string;
    serialNo: string;
    invoiceNo: string;
    partnerMst: string;
    partnerName: string;
    itemName: string;
    unit: string;
    quantity: string;
    expenseAmt: Decimal;
    taxAmt: Decimal;
    lineType: InvoiceLine['lineType'];
  }) => {
    operatingExpenses = add(operatingExpenses, params.expenseAmt);
    operatingExpenseVat = add(operatingExpenseVat, params.taxAmt);

    const mb = getMonthBucket(params.date);
    mb.expenseInvIds.add(params.invId);
    mb.expenses = add(mb.expenses, params.expenseAmt);

    expenseDetails.push({
      id: params.id,
      date: params.date,
      serialNo: params.serialNo,
      invoiceNo: params.invoiceNo,
      partnerMst: params.partnerMst,
      partnerName: params.partnerName,
      itemName: params.itemName,
      unit: params.unit,
      quantity: params.quantity,
      amount: toStr(roundVND(params.expenseAmt)),
      taxAmount: toStr(roundVND(params.taxAmt)),
      lineType: params.lineType,
    });

    const pKey = params.partnerMst || normalizeMatchKey(params.partnerName) || 'KHONG_TEN';
    let pb = expensePartnerMap.get(pKey);
    if (!pb) {
      pb = {
        partnerMst: params.partnerMst || '—',
        partnerName: params.partnerName || '(Không có tên)',
        invIds: new Set(),
        lineCount: 0,
        amt: D(0),
        tax: D(0),
      };
      expensePartnerMap.set(pKey, pb);
    }
    pb.invIds.add(params.invId);
    pb.lineCount += 1;
    pb.amt = add(pb.amt, params.expenseAmt);
    pb.tax = add(pb.tax, params.taxAmt);
  };

  if (source === 'LEDGER') {
    const periodInvoices = dataset.invoices.filter(
      (inv) => inv.invoiceDate >= fromDate && inv.invoiceDate <= toDate
    );
    const linesByInv = new Map<string, InvoiceLine[]>();
    for (const l of dataset.invoiceLines) {
      const arr = linesByInv.get(l.invoiceId) ?? [];
      arr.push(l);
      linesByInv.set(l.invoiceId, arr);
    }

    for (const inv of periodInvoices) {
      const invLines = linesByInv.get(inv.id) ?? [];
      const mb = getMonthBucket(inv.invoiceDate);

      if (inv.type === 'SALE') {
        saleInvoiceCount += 1;
        mb.saleInvIds.add(inv.id);

        for (const l of invLines) {
          if (l.lineType === 'NOTE') continue;
          if (l.natureEffect === 'DISCOUNT') {
            const disc = D(l.amount).abs();
            revenueDeductions = add(revenueDeductions, disc);
            mb.netRev = sub(mb.netRev, disc);
            continue;
          }
          const amt = D(l.amount);
          if (l.lineType === 'INVENTORY') {
            goodsRevenue = add(goodsRevenue, amt);
          } else {
            serviceRevenue = add(serviceRevenue, amt);
          }
          mb.netRev = add(mb.netRev, amt);

          const cogsInfo = ledger.lineCogsByLineId[l.id];
          if (cogsInfo) {
            const c = D(cogsInfo.totalCost);
            cogs = add(cogs, c);
            mb.cogs = add(mb.cogs, c);
          } else if (l.lineType === 'INVENTORY' && D(l.quantity).isPositive()) {
            unlinkedSalesLineCount += 1;
          }
        }
      } else {
        // PURCHASE invoice: split INVENTORY lines (goods for stock) vs EXPENSE / SERVICE lines (operating expenses)
        const hasInventory = invLines.some((l) => l.lineType === 'INVENTORY');
        const hasExpense = invLines.some(
          (l) => (l.lineType === 'EXPENSE' || l.lineType === 'SERVICE') && l.natureEffect !== 'DISCOUNT'
        );
        if (hasInventory) purchaseInventoryInvoiceCount += 1;
        if (hasExpense) purchaseExpenseInvoiceCount += 1;

        for (const l of invLines) {
          if (l.lineType === 'NOTE') continue;
          if (l.natureEffect === 'DISCOUNT') {
            // If pure expense invoice, discount reduces operating expenses
            if (!hasInventory && hasExpense) {
              const disc = vatDirect ? add(l.amount, l.taxAmount).abs() : D(l.amount).abs();
              operatingExpenses = sub(operatingExpenses, disc);
              mb.expenses = sub(mb.expenses, disc);
            }
            continue;
          }

          if (l.lineType === 'INVENTORY') {
            if (l.natureEffect !== 'PROMO') {
              const costVal = vatDirect ? add(l.amount, l.taxAmount) : D(l.amount);
              goodsPurchasedInPeriod = add(goodsPurchasedInPeriod, costVal);
            }
          } else {
            // EXPENSE or SERVICE
            const expAmt = vatDirect ? add(l.amount, l.taxAmount) : D(l.amount);
            const taxAmt = D(l.taxAmount);
            recordExpenseLine({
              id: l.id,
              invId: inv.id,
              date: inv.invoiceDate,
              serialNo: inv.serialNo,
              invoiceNo: inv.invoiceNo,
              partnerMst: inv.partnerMst,
              partnerName: inv.partnerName,
              itemName: l.rawItemName,
              unit: l.normalizedUnit || l.rawUnit,
              quantity: l.quantity,
              expenseAmt: expAmt,
              taxAmt,
              lineType: l.lineType,
            });
          }
        }
      }
    }
  } else {
    // GDT_PREVIEW: direct P&L preview from valid (non-cancelled) GDT tax invoices
    const taxInvs = (dataset.taxInvoices ?? []).filter(
      (t) => t.gdtStatus !== 'CANCELLED' && t.invoiceDate >= fromDate && t.invoiceDate <= toDate
    );
    const savedRulesMap = new Map(dataset.classificationRules.map((r) => [r.normalizedKeyword, r.lineType]));

    // Map committed ledger COGS by uniqueKey so any GDT Sale already in warehouse still displays exact COGS
    const ledgerInvByKey = new Map(dataset.invoices.map((i) => [i.uniqueKey, i]));
    const ledgerCogsByInvId = new Map<string, Decimal>();
    for (const l of dataset.invoiceLines) {
      const info = ledger.lineCogsByLineId[l.id];
      if (info) {
        ledgerCogsByInvId.set(
          l.invoiceId,
          add(ledgerCogsByInvId.get(l.invoiceId) ?? D(0), info.totalCost)
        );
      }
    }

    for (const rec of taxInvs) {
      const mb = getMonthBucket(rec.invoiceDate);
      const summary = classifyTaxInvoiceSummary(rec, dataset, savedRulesMap);

      if (rec.type === 'SALE') {
        saleInvoiceCount += 1;
        mb.saleInvIds.add(rec.id);

        for (const item of summary.resolvedLines) {
          if (item.lineType === 'NOTE') continue;
          if (item.natureEffect === 'DISCOUNT') {
            const disc = D(item.line.amount).abs();
            revenueDeductions = add(revenueDeductions, disc);
            mb.netRev = sub(mb.netRev, disc);
            continue;
          }
          const amt = D(item.line.amount);
          if (item.lineType === 'INVENTORY') {
            goodsRevenue = add(goodsRevenue, amt);
          } else {
            serviceRevenue = add(serviceRevenue, amt);
          }
          mb.netRev = add(mb.netRev, amt);
        }

        const matchedLedgerInv = ledgerInvByKey.get(rec.uniqueKey);
        if (matchedLedgerInv) {
          const invCogs = ledgerCogsByInvId.get(matchedLedgerInv.id) ?? D(0);
          cogs = add(cogs, invCogs);
          mb.cogs = add(mb.cogs, invCogs);
        } else {
          unlinkedSalesLineCount += summary.inventoryLineCount;
        }
      } else {
        if (summary.inventoryLineCount > 0) purchaseInventoryInvoiceCount += 1;
        if (summary.expenseLineCount + summary.serviceLineCount > 0) purchaseExpenseInvoiceCount += 1;

        summary.resolvedLines.forEach((item, idx) => {
          if (item.lineType === 'NOTE') return;
          if (item.natureEffect === 'DISCOUNT') {
            if (summary.inventoryLineCount === 0) {
              const disc = vatDirect ? add(item.line.amount, item.line.taxAmount).abs() : D(item.line.amount).abs();
              operatingExpenses = sub(operatingExpenses, disc);
              mb.expenses = sub(mb.expenses, disc);
            }
            return;
          }

          if (item.lineType === 'INVENTORY') {
            if (item.natureEffect !== 'PROMO') {
              const costVal = vatDirect ? add(item.line.amount, item.line.taxAmount) : D(item.line.amount);
              goodsPurchasedInPeriod = add(goodsPurchasedInPeriod, costVal);
            }
          } else {
            const expAmt = vatDirect ? add(item.line.amount, item.line.taxAmount) : D(item.line.amount);
            const taxAmt = D(item.line.taxAmount);
            recordExpenseLine({
              id: `${rec.id}_${idx}`,
              invId: rec.id,
              date: rec.invoiceDate,
              serialNo: rec.serialNo,
              invoiceNo: rec.invoiceNo,
              partnerMst: rec.partnerMst,
              partnerName: rec.partnerName,
              itemName: item.line.itemName,
              unit: item.line.unit,
              quantity: item.line.quantity,
              expenseAmt: expAmt,
              taxAmt,
              lineType: item.lineType,
            });
          }
        });
      }
    }
  }

  const rGoodsRev = roundVND(goodsRevenue);
  const rServiceRev = roundVND(serviceRevenue);
  const rGrossRev = add(rGoodsRev, rServiceRev);
  const rDeductions = roundVND(revenueDeductions);
  const rNetRev = sub(rGrossRev, rDeductions);
  const rCogs = roundVND(cogs);
  const rGrossProfit = sub(rNetRev, rCogs);
  const rGrossMarginPct = rNetRev.isPositive() ? mul(div(rGrossProfit, rNetRev), 100) : D(0);

  const rExpenses = roundVND(operatingExpenses);
  const rExpenseVat = roundVND(operatingExpenseVat);
  const rProfitBeforeTax = sub(rGrossProfit, rExpenses);
  const rEstimatedCit = rProfitBeforeTax.isPositive()
    ? roundVND(div(mul(rProfitBeforeTax, citRateDec), 100))
    : D(0);
  const rNetProfit = sub(rProfitBeforeTax, rEstimatedCit);
  const rNetMarginPct = rNetRev.isPositive() ? mul(div(rNetProfit, rNetRev), 100) : D(0);

  const monthlyBreakdown: IncomeStatementMonthlyRow[] = Array.from(monthBuckets.values())
    .sort((a, b) => a.periodKey.localeCompare(b.periodKey))
    .map((mb) => {
      const mNetRev = roundVND(mb.netRev);
      const mCogs = roundVND(mb.cogs);
      const mGross = sub(mNetRev, mCogs);
      const mExp = roundVND(mb.expenses);
      const mPbt = sub(mGross, mExp);
      const mCit = mPbt.isPositive() ? roundVND(div(mul(mPbt, citRateDec), 100)) : D(0);
      const mNet = sub(mPbt, mCit);
      const [yy, mm] = mb.periodKey.split('-');
      return {
        periodKey: mb.periodKey,
        label: yy && mm ? `T${mm}/${yy}` : mb.periodKey,
        saleInvoiceCount: mb.saleInvIds.size,
        expenseInvoiceCount: mb.expenseInvIds.size,
        netRevenue: toStr(mNetRev),
        cogs: toStr(mCogs),
        grossProfit: toStr(mGross),
        operatingExpenses: toStr(mExp),
        profitBeforeTax: toStr(mPbt),
        estimatedCit: toStr(mCit),
        netProfit: toStr(mNet),
      };
    });

  expenseDetails.sort((a, b) => b.date.localeCompare(a.date) || b.invoiceNo.localeCompare(a.invoiceNo));

  const expenseByPartner: ExpensePartnerSummaryRow[] = Array.from(expensePartnerMap.values())
    .map((pb) => ({
      partnerMst: pb.partnerMst,
      partnerName: pb.partnerName,
      invoiceCount: pb.invIds.size,
      lineCount: pb.lineCount,
      expenseAmount: toStr(roundVND(pb.amt)),
      taxAmount: toStr(roundVND(pb.tax)),
    }))
    .sort((a, b) => cmp(b.expenseAmount, a.expenseAmount));

  return {
    source,
    fromDate,
    toDate,
    citRatePercent: toStr(citRateDec),
    saleInvoiceCount,
    purchaseInventoryInvoiceCount,
    purchaseExpenseInvoiceCount,
    goodsRevenue: toStr(rGoodsRev),
    serviceRevenue: toStr(rServiceRev),
    grossRevenue: toStr(rGrossRev),
    revenueDeductions: toStr(rDeductions),
    netRevenue: toStr(rNetRev),
    cogs: toStr(rCogs),
    grossProfit: toStr(rGrossProfit),
    grossMarginPercent: toStr(rGrossMarginPct, 2),
    operatingExpenses: toStr(rExpenses),
    operatingExpenseVat: toStr(rExpenseVat),
    profitBeforeTax: toStr(rProfitBeforeTax),
    estimatedCit: toStr(rEstimatedCit),
    netProfit: toStr(rNetProfit),
    netMarginPercent: toStr(rNetMarginPct, 2),
    goodsPurchasedInPeriod: toStr(roundVND(goodsPurchasedInPeriod)),
    unlinkedSalesLineCount,
    monthlyBreakdown,
    expenseDetails,
    expenseByPartner,
  };
}
