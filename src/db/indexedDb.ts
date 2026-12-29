import { openDB, DBSchema, IDBPDatabase } from 'idb';
import {
  BackupHistoryEntry,
  BackupPayload,
  ClassificationRule,
  ClosedPeriod,
  CompanyDataset,
  CompanyProfile,
  DismissedMergePair,
  GdtProxyConfig,
  ImportBatch,
  Invoice,
  InvoiceLine,
  OpeningBalance,
  Product,
  ProductAlias,
  StockAdjustment,
  TaxInvoiceRecord,
  UiAppearanceSettings,
  UomConversion,
} from '../types/inventory';
import {
  HrCompanySignatory,
  HrCustomTemplates,
  LaborContract,
  LaborContractAddendum,
  PayrollEmployee,
  PayrollMonthRecord,
  PayrollYearPlan,
} from '../types/payroll';
import { enrichTaxInvoiceFromRawXml, getDisplayPartnerName } from '../engines/taxInvoiceEngine';
import { createDefaultCompany } from '../utils/industryPresets';
import { createId, normalizeMatchKey, normalizeSpaces } from '../utils/normalize';
import { sanitizeUiAppearance } from '../utils/uiAppearance';

const PLACEHOLDER_PARTNER_KEYS = new Set([
  '',
  '-',
  'khach le',
  'khong co ten',
  '(khong co ten)',
  'khach hang le',
]);

function isMissingPartnerName(name?: string): boolean {
  const norm = normalizeMatchKey(name || '');
  return !norm || PLACEHOLDER_PARTNER_KEYS.has(norm);
}

function makeLooseInvoiceNoKey(type: string, serialNo: string, invoiceNo: string): string {
  const ser = (serialNo || '').trim().toUpperCase().replace(/\s+/g, '');
  const no = (invoiceNo || '').trim().replace(/^0+/, '') || '0';
  return `${type}|${ser}|${no}`;
}

function mergeTaxInvoiceRecord(existing: TaxInvoiceRecord, incoming: TaxInvoiceRecord): TaxInvoiceRecord {
  const pickStr = (inc?: string, ex?: string): string | undefined => {
    const a = normalizeSpaces(inc || '');
    if (a) return a;
    const b = normalizeSpaces(ex || '');
    return b || undefined;
  };
  const pickMeaningfulName = (inc?: string, ex?: string): string => {
    if (!isMissingPartnerName(inc)) return normalizeSpaces(inc || '');
    if (!isMissingPartnerName(ex)) return normalizeSpaces(ex || '');
    return normalizeSpaces(inc || ex || '');
  };

  const buyerPersonName = pickStr(incoming.buyerPersonName, existing.buyerPersonName);
  const buyerName = pickMeaningfulName(incoming.buyerName, existing.buyerName) || buyerPersonName || '';
  const sellerName = pickMeaningfulName(incoming.sellerName, existing.sellerName);
  const partnerName =
    incoming.type === 'PURCHASE'
      ? sellerName || pickMeaningfulName(incoming.partnerName, existing.partnerName)
      : buyerName || pickMeaningfulName(incoming.partnerName, existing.partnerName);

  const merged: TaxInvoiceRecord = {
    ...existing,
    ...incoming,
    id: existing.id,
    invoiceTitle: pickStr(incoming.invoiceTitle, existing.invoiceTitle),
    invoiceDate: pickStr(incoming.invoiceDate, existing.invoiceDate) || '',
    signingDate: pickStr(incoming.signingDate, existing.signingDate),
    paymentMethod: pickStr(incoming.paymentMethod, existing.paymentMethod),
    currencyCode: pickStr(incoming.currencyCode, existing.currencyCode),
    exchangeRate: pickStr(incoming.exchangeRate, existing.exchangeRate),
    sellerMst: pickStr(incoming.sellerMst, existing.sellerMst) || '',
    sellerName,
    sellerAddress: pickStr(incoming.sellerAddress, existing.sellerAddress),
    sellerPhone: pickStr(incoming.sellerPhone, existing.sellerPhone),
    sellerEmail: pickStr(incoming.sellerEmail, existing.sellerEmail),
    sellerBankAccount: pickStr(incoming.sellerBankAccount, existing.sellerBankAccount),
    sellerBankName: pickStr(incoming.sellerBankName, existing.sellerBankName),
    sellerFax: pickStr(incoming.sellerFax, existing.sellerFax),
    sellerWebsite: pickStr(incoming.sellerWebsite, existing.sellerWebsite),
    buyerMst: pickStr(incoming.buyerMst, existing.buyerMst) || '',
    buyerName,
    buyerPersonName,
    buyerAddress: pickStr(incoming.buyerAddress, existing.buyerAddress),
    buyerCustomerCode: pickStr(incoming.buyerCustomerCode, existing.buyerCustomerCode),
    buyerIdNumber: pickStr(incoming.buyerIdNumber, existing.buyerIdNumber),
    buyerBudgetCode: pickStr(incoming.buyerBudgetCode, existing.buyerBudgetCode),
    buyerPhone: pickStr(incoming.buyerPhone, existing.buyerPhone),
    buyerEmail: pickStr(incoming.buyerEmail, existing.buyerEmail),
    buyerBankAccount: pickStr(incoming.buyerBankAccount, existing.buyerBankAccount),
    buyerBankName: pickStr(incoming.buyerBankName, existing.buyerBankName),
    partnerMst: pickStr(incoming.partnerMst, existing.partnerMst) || '',
    partnerName,
    totalDiscount: pickStr(incoming.totalDiscount, existing.totalDiscount),
    totalFee: pickStr(incoming.totalFee, existing.totalFee),
    amountInWords: pickStr(incoming.amountInWords, existing.amountInWords),
    taxSummary:
      incoming.taxSummary && incoming.taxSummary.length > 0 ? incoming.taxSummary : existing.taxSummary,
    extraFields:
      incoming.extraFields && incoming.extraFields.length > 0 ? incoming.extraFields : existing.extraFields,
    gdtInvoiceCode: pickStr(incoming.gdtInvoiceCode, existing.gdtInvoiceCode),
    gdtNote: pickStr(incoming.gdtNote, existing.gdtNote),
    hasDetailLines: incoming.hasDetailLines || existing.hasDetailLines,
    lines: incoming.lines.length > 0 ? incoming.lines : existing.lines,
    rawXml: incoming.rawXml || existing.rawXml,
    notice04: incoming.notice04 ?? existing.notice04,
    providerInfo: incoming.providerInfo ?? existing.providerInfo,
  };

  return merged;
}

const DB_NAME = 'SoKhoVietDB';
const DB_VERSION = 5;
export const BACKUP_SCHEMA_VERSION = 1;

interface SoKhoDBSchema extends DBSchema {
  companies: {
    key: string;
    value: CompanyProfile;
  };
  importBatches: {
    key: string;
    value: ImportBatch;
    indexes: { 'by-company': string };
  };
  invoices: {
    key: string;
    value: Invoice;
    indexes: { 'by-company': string; 'by-batch': string; 'by-uniqueKey': string };
  };
  invoiceLines: {
    key: string;
    value: InvoiceLine;
    indexes: { 'by-company': string; 'by-invoice': string; 'by-batch': string; 'by-product': string };
  };
  products: {
    key: string;
    value: Product;
    indexes: { 'by-company': string };
  };
  productAliases: {
    key: string;
    value: ProductAlias;
    indexes: { 'by-company': string; 'by-product': string };
  };
  uomConversions: {
    key: string;
    value: UomConversion;
    indexes: { 'by-company': string; 'by-product': string };
  };
  classificationRules: {
    key: string;
    value: ClassificationRule;
    indexes: { 'by-company': string };
  };
  openingBalances: {
    key: string;
    value: OpeningBalance;
    indexes: { 'by-company': string; 'by-product': string };
  };
  stockAdjustments: {
    key: string;
    value: StockAdjustment;
    indexes: { 'by-company': string; 'by-product': string };
  };
  closedPeriods: {
    key: string;
    value: ClosedPeriod;
    indexes: { 'by-company': string };
  };
  dismissedMergePairs: {
    key: string;
    value: DismissedMergePair;
    indexes: { 'by-company': string };
  };
  appMeta: {
    key: string;
    value: { key: string; value: unknown; updatedAt: string };
  };
  backupHistory: {
    key: string;
    value: BackupHistoryEntry;
    indexes: { 'by-timestamp': string };
  };
  taxInvoices: {
    key: string;
    value: TaxInvoiceRecord;
    indexes: { 'by-company': string; 'by-uniqueKey': string };
  };
  payrollEmployees: {
    key: string;
    value: PayrollEmployee;
    indexes: { 'by-company': string };
  };
  payrollYearPlans: {
    key: string;
    value: PayrollYearPlan;
    indexes: { 'by-company': string };
  };
  payrollMonthRecords: {
    key: string;
    value: PayrollMonthRecord;
    indexes: { 'by-company': string };
  };
  laborContracts: {
    key: string;
    value: LaborContract;
    indexes: { 'by-company': string; 'by-employee': string };
  };
  laborContractAddenda: {
    key: string;
    value: LaborContractAddendum;
    indexes: { 'by-company': string; 'by-employee': string; 'by-contract': string };
  };
}

let activeOwnerNamespace = 'LOCAL_GUEST';
let dbPromise: Promise<IDBPDatabase<SoKhoDBSchema>> | null = null;

function resolveDbNameForOwner(ownerUid: string): string {
  if (!ownerUid || ownerUid === 'LOCAL_GUEST') return DB_NAME;
  const safe = ownerUid.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
  return `${DB_NAME}_${safe}`;
}

export function getActiveOwnerNamespace(): string {
  return activeOwnerNamespace;
}

export async function setActiveOwnerNamespace(ownerUid: string): Promise<void> {
  const nextOwner = ownerUid && ownerUid.trim() ? ownerUid.trim() : 'LOCAL_GUEST';
  if (nextOwner === activeOwnerNamespace) return;
  if (dbPromise) {
    try {
      const currentDb = await dbPromise;
      currentDb.close();
    } catch {
      // ignore close errors
    }
    dbPromise = null;
  }
  activeOwnerNamespace = nextOwner;
}

export function getDb(): Promise<IDBPDatabase<SoKhoDBSchema>> {
  if (!dbPromise) {
    const targetDbName = resolveDbNameForOwner(activeOwnerNamespace);
    dbPromise = openDB<SoKhoDBSchema>(targetDbName, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('companies')) {
          db.createObjectStore('companies', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('importBatches')) {
          const store = db.createObjectStore('importBatches', { keyPath: 'id' });
          store.createIndex('by-company', 'companyId');
        }
        if (!db.objectStoreNames.contains('invoices')) {
          const store = db.createObjectStore('invoices', { keyPath: 'id' });
          store.createIndex('by-company', 'companyId');
          store.createIndex('by-batch', 'batchId');
          store.createIndex('by-uniqueKey', 'uniqueKey');
        }
        if (!db.objectStoreNames.contains('invoiceLines')) {
          const store = db.createObjectStore('invoiceLines', { keyPath: 'id' });
          store.createIndex('by-company', 'companyId');
          store.createIndex('by-invoice', 'invoiceId');
          store.createIndex('by-batch', 'batchId');
          store.createIndex('by-product', 'productId');
        }
        if (!db.objectStoreNames.contains('products')) {
          const store = db.createObjectStore('products', { keyPath: 'id' });
          store.createIndex('by-company', 'companyId');
        }
        if (!db.objectStoreNames.contains('productAliases')) {
          const store = db.createObjectStore('productAliases', { keyPath: 'id' });
          store.createIndex('by-company', 'companyId');
          store.createIndex('by-product', 'productId');
        }
        if (!db.objectStoreNames.contains('uomConversions')) {
          const store = db.createObjectStore('uomConversions', { keyPath: 'id' });
          store.createIndex('by-company', 'companyId');
          store.createIndex('by-product', 'productId');
        }
        if (!db.objectStoreNames.contains('classificationRules')) {
          const store = db.createObjectStore('classificationRules', { keyPath: 'id' });
          store.createIndex('by-company', 'companyId');
        }
        if (!db.objectStoreNames.contains('openingBalances')) {
          const store = db.createObjectStore('openingBalances', { keyPath: 'id' });
          store.createIndex('by-company', 'companyId');
          store.createIndex('by-product', 'productId');
        }
        if (!db.objectStoreNames.contains('stockAdjustments')) {
          const store = db.createObjectStore('stockAdjustments', { keyPath: 'id' });
          store.createIndex('by-company', 'companyId');
          store.createIndex('by-product', 'productId');
        }
        if (!db.objectStoreNames.contains('closedPeriods')) {
          const store = db.createObjectStore('closedPeriods', { keyPath: 'id' });
          store.createIndex('by-company', 'companyId');
        }
        if (!db.objectStoreNames.contains('dismissedMergePairs')) {
          const store = db.createObjectStore('dismissedMergePairs', { keyPath: 'id' });
          store.createIndex('by-company', 'companyId');
        }
        if (!db.objectStoreNames.contains('appMeta')) {
          db.createObjectStore('appMeta', { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains('backupHistory')) {
          const store = db.createObjectStore('backupHistory', { keyPath: 'id' });
          store.createIndex('by-timestamp', 'timestamp');
        }
        if (!db.objectStoreNames.contains('taxInvoices')) {
          const store = db.createObjectStore('taxInvoices', { keyPath: 'id' });
          store.createIndex('by-company', 'companyId');
          store.createIndex('by-uniqueKey', 'uniqueKey');
        }
        if (!db.objectStoreNames.contains('payrollEmployees')) {
          const store = db.createObjectStore('payrollEmployees', { keyPath: 'id' });
          store.createIndex('by-company', 'companyId');
        }
        if (!db.objectStoreNames.contains('payrollYearPlans')) {
          const store = db.createObjectStore('payrollYearPlans', { keyPath: 'id' });
          store.createIndex('by-company', 'companyId');
        }
        if (!db.objectStoreNames.contains('payrollMonthRecords')) {
          const store = db.createObjectStore('payrollMonthRecords', { keyPath: 'id' });
          store.createIndex('by-company', 'companyId');
        }
        if (!db.objectStoreNames.contains('laborContracts')) {
          const store = db.createObjectStore('laborContracts', { keyPath: 'id' });
          store.createIndex('by-company', 'companyId');
          store.createIndex('by-employee', 'employeeId');
        }
        if (!db.objectStoreNames.contains('laborContractAddenda')) {
          const store = db.createObjectStore('laborContractAddenda', { keyPath: 'id' });
          store.createIndex('by-company', 'companyId');
          store.createIndex('by-employee', 'employeeId');
          store.createIndex('by-contract', 'contractId');
        }
      },
    });
  }
  return dbPromise;
}

export async function ensureCompaniesInitialized(): Promise<CompanyProfile[]> {
  const db = await getDb();
  let companies = await db.getAll('companies');
  if (companies.length === 0) {
    const def = createDefaultCompany();
    await db.put('companies', def);
    companies = [def];
  }
  return companies.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export async function saveCompany(company: CompanyProfile): Promise<void> {
  const db = await getDb();
  await db.put('companies', company);
}

export async function saveCompaniesBulk(companies: CompanyProfile[]): Promise<void> {
  if (companies.length === 0) return;
  const db = await getDb();
  const tx = db.transaction('companies', 'readwrite');
  for (const c of companies) {
    await tx.objectStore('companies').put(c);
  }
  await tx.done;
}

export async function deleteCompanyAndData(companyId: string): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(
    [
      'companies',
      'importBatches',
      'invoices',
      'invoiceLines',
      'products',
      'productAliases',
      'uomConversions',
      'classificationRules',
      'openingBalances',
      'stockAdjustments',
      'closedPeriods',
      'dismissedMergePairs',
      'taxInvoices',
      'payrollEmployees',
      'payrollYearPlans',
      'payrollMonthRecords',
      'laborContracts',
      'laborContractAddenda',
    ],
    'readwrite'
  );

  await tx.objectStore('companies').delete(companyId);

  const companyStores = [
    'importBatches',
    'invoices',
    'invoiceLines',
    'products',
    'productAliases',
    'uomConversions',
    'classificationRules',
    'openingBalances',
    'stockAdjustments',
    'closedPeriods',
    'dismissedMergePairs',
    'taxInvoices',
    'payrollEmployees',
    'payrollYearPlans',
    'payrollMonthRecords',
    'laborContracts',
    'laborContractAddenda',
  ] as const;

  for (const storeName of companyStores) {
    const keys = await tx.objectStore(storeName).index('by-company').getAllKeys(companyId);
    for (const key of keys) {
      await tx.objectStore(storeName).delete(key);
    }
  }

  await tx.done;
  await db.delete('appMeta', `gdtLocalCred:${companyId}`);
  await db.delete('appMeta', `hrSignatory:${companyId}`);
  await db.delete('appMeta', `hrCustomTemplates:${companyId}`);
}

export async function loadCompanyDataset(companyId: string): Promise<CompanyDataset | null> {
  const db = await getDb();
  const company = await db.get('companies', companyId);
  if (!company) return null;

  const [
    importBatches,
    invoices,
    invoiceLines,
    products,
    productAliases,
    uomConversions,
    classificationRules,
    openingBalances,
    stockAdjustments,
    closedPeriods,
    dismissedMergePairs,
    taxInvoices,
    payrollEmployees,
    payrollYearPlans,
    payrollMonthRecords,
    laborContracts,
    laborContractAddenda,
    hrSignatoryMeta,
    hrCustomTemplatesMeta,
  ] = await Promise.all([
    db.getAllFromIndex('importBatches', 'by-company', companyId),
    db.getAllFromIndex('invoices', 'by-company', companyId),
    db.getAllFromIndex('invoiceLines', 'by-company', companyId),
    db.getAllFromIndex('products', 'by-company', companyId),
    db.getAllFromIndex('productAliases', 'by-company', companyId),
    db.getAllFromIndex('uomConversions', 'by-company', companyId),
    db.getAllFromIndex('classificationRules', 'by-company', companyId),
    db.getAllFromIndex('openingBalances', 'by-company', companyId),
    db.getAllFromIndex('stockAdjustments', 'by-company', companyId),
    db.getAllFromIndex('closedPeriods', 'by-company', companyId),
    db.getAllFromIndex('dismissedMergePairs', 'by-company', companyId),
    db.getAllFromIndex('taxInvoices', 'by-company', companyId),
    db.getAllFromIndex('payrollEmployees', 'by-company', companyId),
    db.getAllFromIndex('payrollYearPlans', 'by-company', companyId),
    db.getAllFromIndex('payrollMonthRecords', 'by-company', companyId),
    db.getAllFromIndex('laborContracts', 'by-company', companyId),
    db.getAllFromIndex('laborContractAddenda', 'by-company', companyId),
    db.get('appMeta', `hrSignatory:${companyId}`),
    db.get('appMeta', `hrCustomTemplates:${companyId}`),
  ]);

  const enrichedTaxInvoices = taxInvoices
    .map((t) => (t.rawXml ? enrichTaxInvoiceFromRawXml(t) : t))
    .sort((a, b) => b.invoiceDate.localeCompare(a.invoiceDate) || b.invoiceNo.localeCompare(a.invoiceNo));

  // Build lookup of known partner names from taxInvoices so any recorded Invoice with blank/placeholder
  // partnerName (e.g. individual buyer before nmtnmua/HVTNMHang fix) immediately displays its real name in Reports & Vouchers.
  const taxNameByUniqueKey = new Map<string, string>();
  const taxNameByLooseKey = new Map<string, string>();
  for (const t of enrichedTaxInvoices) {
    const resolved = getDisplayPartnerName(t);
    if (isMissingPartnerName(resolved)) continue;
    taxNameByUniqueKey.set(t.uniqueKey, resolved);
    taxNameByLooseKey.set(makeLooseInvoiceNoKey(t.type, t.serialNo, t.invoiceNo), resolved);
  }

  const hydratedInvoices = invoices.map((inv) => {
    if (!isMissingPartnerName(inv.partnerName)) return inv;
    const matchedName =
      taxNameByUniqueKey.get(inv.uniqueKey) ??
      taxNameByLooseKey.get(makeLooseInvoiceNoKey(inv.type, inv.serialNo, inv.invoiceNo));
    return matchedName ? { ...inv, partnerName: matchedName } : inv;
  });

  return {
    company,
    importBatches: importBatches.sort((a, b) => b.importedAt.localeCompare(a.importedAt)),
    invoices: hydratedInvoices,
    invoiceLines,
    products: products.sort((a, b) => a.code.localeCompare(b.code)),
    productAliases,
    uomConversions,
    classificationRules: classificationRules.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    openingBalances,
    stockAdjustments: stockAdjustments.sort((a, b) => b.adjustmentDate.localeCompare(a.adjustmentDate)),
    closedPeriods: closedPeriods.sort((a, b) => a.periodKey.localeCompare(b.periodKey)),
    dismissedMergePairs,
    taxInvoices: enrichedTaxInvoices,
    payrollEmployees: payrollEmployees.sort((a, b) => a.code.localeCompare(b.code)),
    payrollYearPlans: payrollYearPlans.sort((a, b) => b.year - a.year),
    payrollMonthRecords: payrollMonthRecords.sort((a, b) => a.year - b.year || a.month - b.month),
    laborContracts: laborContracts.sort((a, b) => b.effectiveDate.localeCompare(a.effectiveDate)),
    laborContractAddenda: laborContractAddenda.sort((a, b) => b.effectiveDate.localeCompare(a.effectiveDate)),
    hrSignatory: (hrSignatoryMeta?.value as HrCompanySignatory | undefined) ?? undefined,
    hrCustomTemplates: (hrCustomTemplatesMeta?.value as HrCustomTemplates | undefined) ?? undefined,
  };
}

export async function commitImportBatch(params: {
  batch: ImportBatch;
  invoices: Invoice[];
  lines: InvoiceLine[];
  newProducts: Product[];
  newRules: ClassificationRule[];
}): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(
    ['importBatches', 'invoices', 'invoiceLines', 'products', 'classificationRules'],
    'readwrite'
  );

  await tx.objectStore('importBatches').put(params.batch);
  for (const p of params.newProducts) {
    await tx.objectStore('products').put(p);
  }
  for (const r of params.newRules) {
    await tx.objectStore('classificationRules').put(r);
  }
  for (const inv of params.invoices) {
    await tx.objectStore('invoices').put(inv);
  }
  for (const line of params.lines) {
    await tx.objectStore('invoiceLines').put(line);
  }

  await tx.done;
}

export async function rollbackImportBatch(batchId: string): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['importBatches', 'invoices', 'invoiceLines'], 'readwrite');

  const batch = await tx.objectStore('importBatches').get(batchId);
  if (batch) {
    batch.status = 'CANCELLED';
    batch.cancelledAt = new Date().toISOString();
    await tx.objectStore('importBatches').put(batch);
  }

  const invKeys = await tx.objectStore('invoices').index('by-batch').getAllKeys(batchId);
  for (const key of invKeys) {
    await tx.objectStore('invoices').delete(key);
  }

  const lineKeys = await tx.objectStore('invoiceLines').index('by-batch').getAllKeys(batchId);
  for (const key of lineKeys) {
    await tx.objectStore('invoiceLines').delete(key);
  }

  await tx.done;
}

export async function saveProduct(product: Product): Promise<void> {
  const db = await getDb();
  await db.put('products', product);
}

export async function saveProductsBulk(products: Product[]): Promise<void> {
  if (products.length === 0) return;
  const db = await getDb();
  const tx = db.transaction('products', 'readwrite');
  for (const p of products) {
    await tx.objectStore('products').put(p);
  }
  await tx.done;
}

export async function importProductsAndAliasesBulk(
  products: Product[],
  aliases: ProductAlias[]
): Promise<void> {
  if (products.length === 0 && aliases.length === 0) return;
  const db = await getDb();
  const tx = db.transaction(['products', 'productAliases'], 'readwrite');
  for (const p of products) {
    await tx.objectStore('products').put(p);
  }
  for (const a of aliases) {
    await tx.objectStore('productAliases').put(a);
  }
  await tx.done;
}

export async function deleteProduct(productId: string): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['products', 'productAliases', 'uomConversions', 'openingBalances'], 'readwrite');
  await tx.objectStore('products').delete(productId);
  const aliasKeys = await tx.objectStore('productAliases').index('by-product').getAllKeys(productId);
  for (const k of aliasKeys) await tx.objectStore('productAliases').delete(k);
  const uomKeys = await tx.objectStore('uomConversions').index('by-product').getAllKeys(productId);
  for (const k of uomKeys) await tx.objectStore('uomConversions').delete(k);
  const obKeys = await tx.objectStore('openingBalances').index('by-product').getAllKeys(productId);
  for (const k of obKeys) await tx.objectStore('openingBalances').delete(k);
  await tx.done;
}

export async function deleteProductsBulk(productIds: string[]): Promise<void> {
  if (productIds.length === 0) return;
  const db = await getDb();
  const tx = db.transaction(['products', 'productAliases', 'uomConversions', 'openingBalances'], 'readwrite');
  for (const productId of productIds) {
    await tx.objectStore('products').delete(productId);
    const aliasKeys = await tx.objectStore('productAliases').index('by-product').getAllKeys(productId);
    for (const k of aliasKeys) await tx.objectStore('productAliases').delete(k);
    const uomKeys = await tx.objectStore('uomConversions').index('by-product').getAllKeys(productId);
    for (const k of uomKeys) await tx.objectStore('uomConversions').delete(k);
    const obKeys = await tx.objectStore('openingBalances').index('by-product').getAllKeys(productId);
    for (const k of obKeys) await tx.objectStore('openingBalances').delete(k);
  }
  await tx.done;
}

/**
 * Merge sourceProduct into targetProduct:
 * - Reassign all invoiceLines, openingBalances, stockAdjustments, uomConversions, existing aliases
 * - Add sourceProduct.name as a ProductAlias on targetProduct
 * - Delete sourceProduct
 */
export async function mergeProducts(
  companyId: string,
  sourceProductId: string,
  targetProductId: string
): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(
    ['products', 'productAliases', 'uomConversions', 'invoiceLines', 'openingBalances', 'stockAdjustments'],
    'readwrite'
  );

  const source = await tx.objectStore('products').get(sourceProductId);
  const target = await tx.objectStore('products').get(targetProductId);
  if (!source || !target) {
    await tx.done;
    return;
  }

  // Reassign invoiceLines
  const lines = await tx.objectStore('invoiceLines').index('by-product').getAll(sourceProductId);
  for (const line of lines) {
    line.productId = targetProductId;
    await tx.objectStore('invoiceLines').put(line);
  }

  // Reassign openingBalances
  const obs = await tx.objectStore('openingBalances').index('by-product').getAll(sourceProductId);
  for (const ob of obs) {
    ob.productId = targetProductId;
    await tx.objectStore('openingBalances').put(ob);
  }

  // Reassign stockAdjustments
  const adjs = await tx.objectStore('stockAdjustments').index('by-product').getAll(sourceProductId);
  for (const adj of adjs) {
    adj.productId = targetProductId;
    await tx.objectStore('stockAdjustments').put(adj);
  }

  // Move UoM conversions (skip if duplicate unit exists on target)
  const targetUoms = await tx.objectStore('uomConversions').index('by-product').getAll(targetProductId);
  const targetUomUnits = new Set(targetUoms.map((u) => normalizeMatchKey(u.fromUnit)));
  const srcUoms = await tx.objectStore('uomConversions').index('by-product').getAll(sourceProductId);
  for (const u of srcUoms) {
    if (!targetUomUnits.has(normalizeMatchKey(u.fromUnit))) {
      u.productId = targetProductId;
      await tx.objectStore('uomConversions').put(u);
    } else {
      await tx.objectStore('uomConversions').delete(u.id);
    }
  }

  // Move existing aliases of source
  const srcAliases = await tx.objectStore('productAliases').index('by-product').getAll(sourceProductId);
  for (const a of srcAliases) {
    a.productId = targetProductId;
    await tx.objectStore('productAliases').put(a);
  }

  // Create alias for source's primary name
  const aliasNorm = normalizeMatchKey(source.name);
  const existingTargetAliases = await tx
    .objectStore('productAliases')
    .index('by-product')
    .getAll(targetProductId);
  const alreadyHasAlias = existingTargetAliases.some((a) => a.normalizedAlias === aliasNorm);
  if (!alreadyHasAlias && aliasNorm !== target.normalizedName) {
    const newAlias: ProductAlias = {
      id: createId('alias'),
      companyId,
      productId: targetProductId,
      aliasName: normalizeSpaces(source.name),
      normalizedAlias: aliasNorm,
      createdAt: new Date().toISOString(),
    };
    await tx.objectStore('productAliases').put(newAlias);
  }

  await tx.objectStore('products').delete(sourceProductId);
  await tx.done;
}

export async function saveProductAlias(alias: ProductAlias): Promise<void> {
  const db = await getDb();
  await db.put('productAliases', alias);
}

export async function deleteProductAlias(id: string): Promise<void> {
  const db = await getDb();
  await db.delete('productAliases', id);
}

export async function saveUomConversion(conv: UomConversion): Promise<void> {
  const db = await getDb();
  await db.put('uomConversions', conv);
}

export async function deleteUomConversion(id: string): Promise<void> {
  const db = await getDb();
  await db.delete('uomConversions', id);
}

export async function saveClassificationRule(rule: ClassificationRule): Promise<void> {
  const db = await getDb();
  await db.put('classificationRules', rule);
}

export async function deleteClassificationRule(id: string): Promise<void> {
  const db = await getDb();
  await db.delete('classificationRules', id);
}

export async function updateInvoiceLine(line: InvoiceLine): Promise<void> {
  const db = await getDb();
  await db.put('invoiceLines', line);
}

export async function saveOpeningBalance(ob: OpeningBalance): Promise<void> {
  const db = await getDb();
  await db.put('openingBalances', ob);
}

export async function saveOpeningBalancesBulk(obs: OpeningBalance[], newProducts: Product[]): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['openingBalances', 'products'], 'readwrite');
  for (const p of newProducts) {
    await tx.objectStore('products').put(p);
  }
  for (const ob of obs) {
    await tx.objectStore('openingBalances').put(ob);
  }
  await tx.done;
}

export async function deleteOpeningBalance(id: string): Promise<void> {
  const db = await getDb();
  await db.delete('openingBalances', id);
}

export async function saveStockAdjustment(adj: StockAdjustment): Promise<void> {
  const db = await getDb();
  await db.put('stockAdjustments', adj);
}

export async function deleteStockAdjustment(id: string): Promise<void> {
  const db = await getDb();
  await db.delete('stockAdjustments', id);
}

export async function saveClosedPeriod(cp: ClosedPeriod): Promise<void> {
  const db = await getDb();
  await db.put('closedPeriods', cp);
}

export async function deleteClosedPeriod(id: string): Promise<void> {
  const db = await getDb();
  await db.delete('closedPeriods', id);
}

export async function saveDismissedMergePair(pair: DismissedMergePair): Promise<void> {
  const db = await getDb();
  await db.put('dismissedMergePairs', pair);
}

export async function exportBackup(companyId?: string): Promise<BackupPayload> {
  const db = await getDb();
  const companies = companyId
    ? [await db.get('companies', companyId)].filter((c): c is CompanyProfile => Boolean(c))
    : await db.getAll('companies');

  const datasets: CompanyDataset[] = [];
  for (const c of companies) {
    const ds = await loadCompanyDataset(c.id);
    if (ds) datasets.push(ds);
  }

  const [proxyMeta, uiMeta] = await Promise.all([
    db.get('appMeta', 'gdtProxyConfig'),
    db.get('appMeta', 'uiAppearance'),
  ]);
  const savedProxy = proxyMeta?.value as GdtProxyConfig | undefined;
  const savedUi = uiMeta?.value as UiAppearanceSettings | undefined;

  return {
    appName: 'QuanLyDoanhNghiep',
    schemaVersion: BACKUP_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    scope: companyId ? 'SINGLE_COMPANY' : 'ALL_COMPANIES',
    datasets,
    ...(savedProxy && (savedProxy.mode === 'BUILTIN_PROXY' || savedProxy.mode === 'CUSTOM_PROXY')
      ? {
          gdtProxyConfig: {
            mode: savedProxy.mode,
            customProxyUrl: typeof savedProxy.customProxyUrl === 'string' ? savedProxy.customProxyUrl : '',
          },
        }
      : {}),
    ...(savedUi ? { uiAppearance: sanitizeUiAppearance(savedUi) } : {}),
  };
}

export async function restoreBackup(payload: BackupPayload, replaceAll: boolean): Promise<string[]> {
  if (
    !payload ||
    (payload.appName !== 'QuanLyDoanhNghiep' && payload.appName !== 'SoKhoViet') ||
    !Array.isArray(payload.datasets)
  ) {
    throw new Error('File sao lưu không đúng định dạng Quản Lý Doanh Nghiệp (.json).');
  }

  const db = await getDb();
  const allStores = [
    'companies',
    'importBatches',
    'invoices',
    'invoiceLines',
    'products',
    'productAliases',
    'uomConversions',
    'classificationRules',
    'openingBalances',
    'stockAdjustments',
    'closedPeriods',
    'dismissedMergePairs',
    'taxInvoices',
    'payrollEmployees',
    'payrollYearPlans',
    'payrollMonthRecords',
    'laborContracts',
    'laborContractAddenda',
  ] as const;

  if (replaceAll) {
    const txClear = db.transaction(allStores, 'readwrite');
    for (const s of allStores) {
      await txClear.objectStore(s).clear();
    }
    await txClear.done;
  } else {
    for (const ds of payload.datasets) {
      if (ds.company?.id) {
        await deleteCompanyAndData(ds.company.id);
      }
    }
  }

  const restoredIds: string[] = [];
  const tx = db.transaction(allStores, 'readwrite');
  for (const ds of payload.datasets) {
    if (!ds.company?.id) continue;
    restoredIds.push(ds.company.id);
    await tx.objectStore('companies').put(ds.company);
    for (const item of ds.importBatches ?? []) await tx.objectStore('importBatches').put(item);
    for (const item of ds.invoices ?? []) await tx.objectStore('invoices').put(item);
    for (const item of ds.invoiceLines ?? []) await tx.objectStore('invoiceLines').put(item);
    for (const item of ds.products ?? []) await tx.objectStore('products').put(item);
    for (const item of ds.productAliases ?? []) await tx.objectStore('productAliases').put(item);
    for (const item of ds.uomConversions ?? []) await tx.objectStore('uomConversions').put(item);
    for (const item of ds.classificationRules ?? []) await tx.objectStore('classificationRules').put(item);
    for (const item of ds.openingBalances ?? []) await tx.objectStore('openingBalances').put(item);
    for (const item of ds.stockAdjustments ?? []) await tx.objectStore('stockAdjustments').put(item);
    for (const item of ds.closedPeriods ?? []) await tx.objectStore('closedPeriods').put(item);
    for (const item of ds.dismissedMergePairs ?? []) await tx.objectStore('dismissedMergePairs').put(item);
    for (const item of ds.taxInvoices ?? []) await tx.objectStore('taxInvoices').put(item);
    for (const item of ds.payrollEmployees ?? []) await tx.objectStore('payrollEmployees').put(item);
    for (const item of ds.payrollYearPlans ?? []) await tx.objectStore('payrollYearPlans').put(item);
    for (const item of ds.payrollMonthRecords ?? []) await tx.objectStore('payrollMonthRecords').put(item);
    for (const item of ds.laborContracts ?? []) await tx.objectStore('laborContracts').put(item);
    for (const item of ds.laborContractAddenda ?? []) await tx.objectStore('laborContractAddenda').put(item);
  }
  await tx.done;

  for (const ds of payload.datasets) {
    if (ds.company?.id && ds.hrSignatory) {
      await saveHrCompanySignatory(ds.hrSignatory);
    }
    if (ds.company?.id && ds.hrCustomTemplates) {
      await saveHrCustomTemplates(ds.hrCustomTemplates);
    }
  }

  if (
    payload.gdtProxyConfig &&
    (payload.gdtProxyConfig.mode === 'BUILTIN_PROXY' || payload.gdtProxyConfig.mode === 'CUSTOM_PROXY')
  ) {
    let safeCustomUrl = '';
    if (typeof payload.gdtProxyConfig.customProxyUrl === 'string') {
      const candidate = payload.gdtProxyConfig.customProxyUrl.trim().replace(/\/+$/, '');
      if (candidate) {
        try {
          const parsedUrl = new URL(candidate);
          const isHttps = parsedUrl.protocol === 'https:';
          const isLocal =
            parsedUrl.protocol === 'http:' &&
            (parsedUrl.hostname === 'localhost' || parsedUrl.hostname === '127.0.0.1');
          if (isHttps || isLocal) {
            safeCustomUrl = candidate;
          }
        } catch {
          // Ignore malformed proxy URL in backup file
        }
      }
    }
    await db.put('appMeta', {
      key: 'gdtProxyConfig',
      value: {
        mode: safeCustomUrl ? payload.gdtProxyConfig.mode : 'BUILTIN_PROXY',
        customProxyUrl: safeCustomUrl,
      },
      updatedAt: new Date().toISOString(),
    });
  }

  if (payload.uiAppearance && typeof payload.uiAppearance === 'object') {
    await db.put('appMeta', {
      key: 'uiAppearance',
      value: sanitizeUiAppearance(payload.uiAppearance),
      updatedAt: new Date().toISOString(),
    });
  }

  return restoredIds;
}

export async function upsertTaxInvoicesBulk(records: TaxInvoiceRecord[]): Promise<void> {
  if (records.length === 0) return;
  const db = await getDb();
  const tx = db.transaction(['taxInvoices', 'invoices'], 'readwrite');
  const store = tx.objectStore('taxInvoices');
  const invStore = tx.objectStore('invoices');
  const byKeyIdx = store.index('by-uniqueKey');

  const resolvedNameByUniqueKey = new Map<string, string>();
  const resolvedNameByLooseKey = new Map<string, string>();
  const companyIds = new Set<string>();

  for (const rawRec of records) {
    const rec = rawRec.rawXml ? enrichTaxInvoiceFromRawXml(rawRec) : rawRec;
    companyIds.add(rec.companyId);
    const existing = await byKeyIdx.get(rec.uniqueKey);
    const finalRec = existing ? mergeTaxInvoiceRecord(existing, rec) : rec;
    await store.put(finalRec);

    const resolvedName = getDisplayPartnerName(finalRec);
    if (!isMissingPartnerName(resolvedName)) {
      resolvedNameByUniqueKey.set(finalRec.uniqueKey, resolvedName);
      resolvedNameByLooseKey.set(
        `${finalRec.companyId}|${makeLooseInvoiceNoKey(finalRec.type, finalRec.serialNo, finalRec.invoiceNo)}`,
        resolvedName
      );
    }
  }

  // Backfill blank/placeholder partnerName on any already-recorded Invoice matching these tax invoices
  if (resolvedNameByUniqueKey.size > 0) {
    const invByComp = invStore.index('by-company');
    for (const compId of companyIds) {
      const compInvoices = await invByComp.getAll(compId);
      for (const inv of compInvoices) {
        if (!isMissingPartnerName(inv.partnerName)) continue;
        const matchedName =
          resolvedNameByUniqueKey.get(inv.uniqueKey) ??
          resolvedNameByLooseKey.get(
            `${compId}|${makeLooseInvoiceNoKey(inv.type, inv.serialNo, inv.invoiceNo)}`
          );
        if (matchedName) {
          await invStore.put({ ...inv, partnerName: matchedName });
        }
      }
    }
  }

  await tx.done;
}

export async function deleteTaxInvoicesByIds(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const db = await getDb();
  const tx = db.transaction('taxInvoices', 'readwrite');
  for (const id of ids) {
    await tx.objectStore('taxInvoices').delete(id);
  }
  await tx.done;
}

export async function clearCompanyTaxInvoices(companyId: string): Promise<void> {
  const db = await getDb();
  const tx = db.transaction('taxInvoices', 'readwrite');
  const keys = await tx.objectStore('taxInvoices').index('by-company').getAllKeys(companyId);
  for (const key of keys) {
    await tx.objectStore('taxInvoices').delete(key);
  }
  await tx.done;
}

export async function getTaxInvoiceCountsByCompany(): Promise<Record<string, number>> {
  const db = await getDb();
  const counts: Record<string, number> = {};
  const tx = db.transaction('taxInvoices', 'readonly');
  const idx = tx.objectStore('taxInvoices').index('by-company');
  let cursor = await idx.openKeyCursor();
  while (cursor) {
    const cid = String(cursor.key);
    counts[cid] = (counts[cid] ?? 0) + 1;
    cursor = await cursor.continue();
  }
  await tx.done;
  return counts;
}

export async function getTaxInvoicesForCompany(companyId: string): Promise<TaxInvoiceRecord[]> {
  if (!companyId) return [];
  const db = await getDb();
  return db.getAllFromIndex('taxInvoices', 'by-company', companyId);
}

export async function getTaxInvoicesByCompanyAndKeys(
  companyId: string,
  uniqueKeys: string[]
): Promise<TaxInvoiceRecord[]> {
  if (!companyId || uniqueKeys.length === 0) return [];
  const keySet = new Set(uniqueKeys);
  const all = await getTaxInvoicesForCompany(companyId);
  return all.filter((rec) => keySet.has(rec.uniqueKey));
}

/**
 * Strips heavy embedded `rawXml` payloads from all `taxInvoices` records in the active owner's DB
 * while preserving 100% of invoice metadata, amounts, partner info, and parsed line items.
 * Prevents deleted XML files from being re-archived into Dexie `localInvoiceFiles` on subsequent syncs.
 */
export async function clearAllTaxInvoiceRawXml(): Promise<number> {
  const db = await getDb();
  const tx = db.transaction('taxInvoices', 'readwrite');
  const store = tx.objectStore('taxInvoices');
  const all = await store.getAll();
  let stripped = 0;
  for (const item of all) {
    if (item.rawXml) {
      const { rawXml: _removed, ...rest } = item;
      await store.put(rest);
      stripped += 1;
    }
  }
  await tx.done;
  return stripped;
}

/**
 * Strips embedded `rawXml` for a specific invoice `uniqueKey` when a user deletes a single XML file.
 */
export async function clearTaxInvoiceRawXmlByKey(uniqueKey: string): Promise<number> {
  if (!uniqueKey) return 0;
  const db = await getDb();
  const tx = db.transaction('taxInvoices', 'readwrite');
  const store = tx.objectStore('taxInvoices');
  const all = await store.getAll();
  let stripped = 0;
  for (const item of all) {
    if (item.uniqueKey === uniqueKey && item.rawXml) {
      const { rawXml: _removed, ...rest } = item;
      await store.put(rest);
      stripped += 1;
    }
  }
  await tx.done;
  return stripped;
}

export async function getAppMeta<T = unknown>(key: string): Promise<T | undefined> {
  const db = await getDb();
  const row = await db.get('appMeta', key);
  return row ? (row.value as T) : undefined;
}

export async function setAppMeta(key: string, value: unknown): Promise<void> {
  const db = await getDb();
  await db.put('appMeta', {
    key,
    value,
    updatedAt: new Date().toISOString(),
  });
}

export async function deleteAppMeta(key: string): Promise<void> {
  const db = await getDb();
  await db.delete('appMeta', key);
}

export async function hasExistingBusinessData(): Promise<boolean> {
  const db = await getDb();
  const [invCount, prodCount, obCount, batchCount] = await Promise.all([
    db.count('invoices'),
    db.count('products'),
    db.count('openingBalances'),
    db.count('importBatches'),
  ]);
  return invCount > 0 || prodCount > 0 || obCount > 0 || batchCount > 0;
}

export async function addBackupHistoryEntry(entry: BackupHistoryEntry): Promise<void> {
  const db = await getDb();
  await db.put('backupHistory', entry);

  // Retain history log entries within 1 year (365 days)
  const cutoffIso = new Date(Date.now() - 365 * 24 * 60 * 60 * 1000).toISOString();
  const all = await db.getAll('backupHistory');
  const expired = all.filter((e) => e.timestamp < cutoffIso);
  if (expired.length > 0) {
    const tx = db.transaction('backupHistory', 'readwrite');
    for (const item of expired) {
      await tx.objectStore('backupHistory').delete(item.id);
    }
    await tx.done;
  }
}

export async function getBackupHistory(): Promise<BackupHistoryEntry[]> {
  const db = await getDb();
  const list = await db.getAll('backupHistory');
  return list.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
}

export async function clearBackupHistory(): Promise<void> {
  const db = await getDb();
  await db.clear('backupHistory');
}

// =========================================================================
// Payroll & Timesheet Module CRUD (100% local per company in IndexedDB)
// =========================================================================

export async function getPayrollDataForCompany(companyId: string): Promise<{
  employees: PayrollEmployee[];
  yearPlans: PayrollYearPlan[];
  monthRecords: PayrollMonthRecord[];
}> {
  if (!companyId) return { employees: [], yearPlans: [], monthRecords: [] };
  const db = await getDb();
  const [employees, yearPlans, monthRecords] = await Promise.all([
    db.getAllFromIndex('payrollEmployees', 'by-company', companyId),
    db.getAllFromIndex('payrollYearPlans', 'by-company', companyId),
    db.getAllFromIndex('payrollMonthRecords', 'by-company', companyId),
  ]);
  return {
    employees: employees.sort((a, b) => a.code.localeCompare(b.code)),
    yearPlans: yearPlans.sort((a, b) => b.year - a.year),
    monthRecords: monthRecords.sort((a, b) => a.year - b.year || a.month - b.month),
  };
}

export async function savePayrollEmployee(employee: PayrollEmployee): Promise<void> {
  const db = await getDb();
  await db.put('payrollEmployees', employee);
}

export async function savePayrollEmployeesBulk(employees: PayrollEmployee[]): Promise<void> {
  if (employees.length === 0) return;
  const db = await getDb();
  const tx = db.transaction('payrollEmployees', 'readwrite');
  for (const emp of employees) {
    await tx.objectStore('payrollEmployees').put(emp);
  }
  await tx.done;
}

export async function deletePayrollEmployee(employeeId: string): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(
    ['payrollEmployees', 'laborContracts', 'laborContractAddenda'],
    'readwrite'
  );
  await tx.objectStore('payrollEmployees').delete(employeeId);

  const contractKeys = await tx
    .objectStore('laborContracts')
    .index('by-employee')
    .getAllKeys(employeeId);
  for (const key of contractKeys) {
    await tx.objectStore('laborContracts').delete(key);
  }

  const addendumKeys = await tx
    .objectStore('laborContractAddenda')
    .index('by-employee')
    .getAllKeys(employeeId);
  for (const key of addendumKeys) {
    await tx.objectStore('laborContractAddenda').delete(key);
  }

  await tx.done;
}

export async function savePayrollYearPlan(plan: PayrollYearPlan): Promise<void> {
  const db = await getDb();
  await db.put('payrollYearPlans', plan);
}

export async function savePayrollMonthRecord(record: PayrollMonthRecord): Promise<void> {
  const db = await getDb();
  await db.put('payrollMonthRecords', record);
}

export async function savePayrollMonthRecordsBulk(records: PayrollMonthRecord[]): Promise<void> {
  if (records.length === 0) return;
  const db = await getDb();
  const tx = db.transaction('payrollMonthRecords', 'readwrite');
  for (const rec of records) {
    await tx.objectStore('payrollMonthRecords').put(rec);
  }
  await tx.done;
}

// --- HR Dossier, Labor Contracts & Addenda CRUD ---

export async function getHrContractsDataForCompany(companyId: string): Promise<{
  contracts: LaborContract[];
  addenda: LaborContractAddendum[];
  signatory: HrCompanySignatory | null;
  customTemplates: HrCustomTemplates | null;
}> {
  if (!companyId) return { contracts: [], addenda: [], signatory: null, customTemplates: null };
  const db = await getDb();
  const [contracts, addenda, sigMeta, tplMeta] = await Promise.all([
    db.getAllFromIndex('laborContracts', 'by-company', companyId),
    db.getAllFromIndex('laborContractAddenda', 'by-company', companyId),
    db.get('appMeta', `hrSignatory:${companyId}`),
    db.get('appMeta', `hrCustomTemplates:${companyId}`),
  ]);
  return {
    contracts: contracts.sort(
      (a, b) => b.effectiveDate.localeCompare(a.effectiveDate) || b.updatedAt.localeCompare(a.updatedAt)
    ),
    addenda: addenda.sort(
      (a, b) => b.effectiveDate.localeCompare(a.effectiveDate) || b.updatedAt.localeCompare(a.updatedAt)
    ),
    signatory: (sigMeta?.value as HrCompanySignatory | undefined) ?? null,
    customTemplates: (tplMeta?.value as HrCustomTemplates | undefined) ?? null,
  };
}

export async function saveLaborContract(contract: LaborContract): Promise<void> {
  const db = await getDb();
  await db.put('laborContracts', contract);
}

export async function deleteLaborContract(contractId: string): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['laborContracts', 'laborContractAddenda'], 'readwrite');
  await tx.objectStore('laborContracts').delete(contractId);

  const addendumKeys = await tx
    .objectStore('laborContractAddenda')
    .index('by-contract')
    .getAllKeys(contractId);
  for (const key of addendumKeys) {
    await tx.objectStore('laborContractAddenda').delete(key);
  }

  await tx.done;
}

export async function saveLaborContractAddendum(addendum: LaborContractAddendum): Promise<void> {
  const db = await getDb();
  await db.put('laborContractAddenda', addendum);
}

export async function deleteLaborContractAddendum(addendumId: string): Promise<void> {
  const db = await getDb();
  await db.delete('laborContractAddenda', addendumId);
}

export async function saveHrCompanySignatory(signatory: HrCompanySignatory): Promise<void> {
  const db = await getDb();
  await db.put('appMeta', {
    key: `hrSignatory:${signatory.companyId}`,
    value: signatory,
    updatedAt: signatory.updatedAt || new Date().toISOString(),
  });
}

export async function saveHrCustomTemplates(templates: HrCustomTemplates): Promise<void> {
  const db = await getDb();
  await db.put('appMeta', {
    key: `hrCustomTemplates:${templates.companyId}`,
    value: templates,
    updatedAt: templates.updatedAt || new Date().toISOString(),
  });
}



