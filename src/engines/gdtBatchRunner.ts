import {
  CompanyProfile,
  GdtProxyConfig,
  InvoiceType,
  TaxInvoiceRecord,
} from '../types/inventory';
import { solveGdtCaptcha } from '../utils/gdtCaptchaSolver';
import {
  authenticateGdt,
  classifyGdtAuthError,
  fetchGdtCaptcha,
  fetchGdtInvoicesRange,
  fetchGdtInvoiceXml,
  fetchGdtNotice04,
  fetchGdtOriginalExcel,
  GdtAuthErrorCategory,
  splitDateRangeIntoChunks,
} from '../utils/gdtClient';
import {
  buildNotice04FileName,
  buildTaxInvoicePdfFileName,
  generateInvoicePresentationPdfBlob,
  generateNotice04PdfBlob,
  getTaxInvoicePdfSubFolder,
  hasOrNeedsNotice04,
  mergeProviderInfo,
} from '../utils/invoiceProviderAndNotice';
import {
  CompanyBackupFileInput,
  sanitizeCompanyFolderName,
} from '../utils/localBackupManager';
import { formatDisplayDate } from '../utils/normalize';
import {
  buildTaxInvoiceXmlFileName,
  downloadFullGdtArchiveZip,
  enrichTaxInvoiceFromRawXml,
  exportTaxInvoicesToBangkeExcel,
  getTaxInvoiceXmlSubFolder,
} from './taxInvoiceEngine';

export type BatchFetchScope = 'PURCHASE' | 'SALE' | 'BOTH';

export type BatchCompanyStage =
  | 'AUTH'
  | 'LIST'
  | 'DETAILS'
  | 'XML'
  | 'EXCEL'
  | 'PDF_A4'
  | 'ARCHIVE';

export interface BatchCompanyProgress {
  stage: BatchCompanyStage;
  stageLabel: string;
  detailText: string;
  statusNote?: string;
  percent: number; // 0..100 for this company
  fetchedInvoices: number;
  currentCount: number;
  totalCount: number;
}

export interface BatchCompanyRunResult {
  companyId: string;
  companyName: string;
  companyMst: string;
  purchaseCount: number;
  saleCount: number;
  totalInvoices: number;
  xmlCount: number;
  excelCount: number;
  notice04Count: number;
  pdfCount: number;
  filesWritten: number;
  savedVia: 'FOLDER' | 'ZIP' | 'APP_PENDING_EXPORT' | 'EMPTY';
  folderDisplay: string;
  invoiceKeys: string[];
  aborted: boolean;
  durationMs: number;
}

export class BatchGdtAuthError extends Error {
  category: GdtAuthErrorCategory;
  constructor(message: string, category: GdtAuthErrorCategory) {
    super(message);
    this.name = 'BatchGdtAuthError';
    this.category = category;
  }
}

export class BatchGdtStallError extends Error {
  category: 'TIMEOUT' = 'TIMEOUT';
  timeoutSeconds: number;
  constructor(timeoutSeconds: number) {
    super(
      `Kết nối đứng yên không có tiến triển trong ${timeoutSeconds} giây — đã tự ngắt an toàn để không làm treo hàng đợi.`
    );
    this.name = 'BatchGdtStallError';
    this.timeoutSeconds = timeoutSeconds;
  }
}

const CAPTCHA_RETRY_BACKOFF_MS = [800, 1500, 2500, 4000];

export function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      resolve();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Authenticates a single company account against GDT using automatic SVG/OCR captcha solving.
 * Retries up to `maxAttempts` ONLY on Captcha errors; fails fast on wrong password / network / abort.
 */
async function authenticateCompanyAutoCaptcha(params: {
  proxyConfig: GdtProxyConfig;
  username: string;
  password: string;
  maxAttempts?: number;
  signal?: AbortSignal;
  onAttempt?: (attempt: number, maxAttempts: number, note: string) => void;
}): Promise<string> {
  const { proxyConfig, username, password, maxAttempts = 5, signal, onAttempt } = params;
  const cleanUser = username.trim();
  if (!cleanUser || !password) {
    throw new BatchGdtAuthError('Thiếu MST hoặc mật khẩu cổng Thuế.', 'CREDENTIALS');
  }

  let lastError: Error | null = null;
  let lastCategory: GdtAuthErrorCategory = 'NETWORK';

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (signal?.aborted) {
      throw new BatchGdtAuthError('Đã dừng theo yêu cầu người dùng.', 'NETWORK');
    }

    onAttempt?.(attempt, maxAttempts, `Đang lấy & giải Captcha tự động (lần ${attempt}/${maxAttempts})...`);
    let captchaRes;
    try {
      captchaRes = await fetchGdtCaptcha(proxyConfig, signal);
    } catch (err) {
      const msg = (err as Error)?.message || 'Không thể kết nối cổng Tổng cục Thuế để lấy Captcha.';
      throw new BatchGdtAuthError(msg, classifyGdtAuthError(msg));
    }

    if (signal?.aborted) {
      throw new BatchGdtAuthError('Đã dừng theo yêu cầu người dùng.', 'NETWORK');
    }

    let solvedCode = '';
    try {
      const workerBaseUrl =
        proxyConfig.mode === 'CUSTOM_PROXY' ? proxyConfig.customProxyUrl : undefined;
      const solved = await solveGdtCaptcha({
        rawSvg: captchaRes.rawSvg,
        imageDataUrl: captchaRes.imageDataUrl,
        allowAiFallback: true,
        forceAiVision: attempt >= 3,
        workerBaseUrl,
        signal,
      });
      solvedCode = solved.code.trim().toUpperCase();
    } catch {
      solvedCode = '';
    }

    if (!solvedCode || solvedCode.length !== 6) {
      lastError = new Error(`Không nhận diện đủ 6 ký tự Captcha ở lần ${attempt}/${maxAttempts}.`);
      lastCategory = 'CAPTCHA';
      if (attempt < maxAttempts) {
        const waitMs = CAPTCHA_RETRY_BACKOFF_MS[attempt - 1] ?? 4000;
        onAttempt?.(
          attempt,
          maxAttempts,
          `Giải Captcha chưa đủ 6 ký tự (lần ${attempt}/${maxAttempts}) — nghỉ ${Math.round(waitMs / 100) / 10}s để lấy ảnh mới...`
        );
        await sleepAbortable(waitMs, signal);
        continue;
      }
      break;
    }

    onAttempt?.(attempt, maxAttempts, `Đang xác thực MST ${cleanUser} (lần ${attempt}/${maxAttempts})...`);
    try {
      const authRes = await authenticateGdt(
        proxyConfig,
        {
          username: cleanUser,
          password,
          ckey: captchaRes.key,
          cvalue: solvedCode,
        },
        signal
      );
      if (authRes.token) {
        return authRes.token;
      }
      lastError = new Error('Cổng Thuế không trả về phiên đăng nhập hợp lệ.');
      lastCategory = 'NETWORK';
    } catch (err) {
      const errObj = err as Error;
      lastError = errObj;
      lastCategory = classifyGdtAuthError(errObj.message);
      // Fail fast on wrong password / account lockout so we never risk locking the taxpayer account
      if (signal?.aborted || lastCategory !== 'CAPTCHA' || attempt >= maxAttempts) {
        break;
      }
      const waitMs = CAPTCHA_RETRY_BACKOFF_MS[attempt - 1] ?? 5000;
      onAttempt?.(
        attempt,
        maxAttempts,
        `Mã Captcha chưa đúng (lần ${attempt}/${maxAttempts}) — nghỉ ${Math.round(waitMs / 100) / 10}s để lấy ảnh mới...`
      );
      await sleepAbortable(waitMs, signal);
    }
  }

  const finalMsg =
    lastCategory === 'CAPTCHA'
      ? `Tự giải Captcha thất bại sau ${maxAttempts} lần thử. Hệ thống sẽ bỏ qua để chạy tiếp.`
      : lastError?.message || 'Đăng nhập cổng Tổng cục Thuế thất bại.';
  throw new BatchGdtAuthError(finalMsg, lastCategory);
}

/**
 * Runs the complete 5-stage GDT download & archiving pipeline for one company independently:
 * 0) Auto-Captcha Auth -> 1) Invoice List -> 2) Line Details -> 3) Raw XML -> 4) Original GDT Excel + Detailed Bangke Excel + Form 04/SS -> 5) A4 PDFs (Digital Signature) -> Incremental Flush to Target Folder (or ZIP fallback).
 */
export async function runFullCompanyGdtPipeline(params: {
  company: CompanyProfile;
  credentials: { username: string; password: string };
  proxyConfig: GdtProxyConfig;
  fromDate: string;
  toDate: string;
  fetchScope: BatchFetchScope;
  includeStandard: boolean;
  includeSco: boolean;
  saveIndexToAppDb: boolean;
  folderReady: boolean;
  /** When true (scheduled unattended runs) and !folderReady, persist XML/details in app DB without triggering browser .zip downloads. */
  deferFilesWhenNoFolder?: boolean;
  /** Optional watchdog timeout in seconds; aborts only this company if no progress arrives within the window. */
  stallTimeoutSeconds?: number;
  writeFolderBatch: (
    company: CompanyProfile,
    files: CompanyBackupFileInput[]
  ) => Promise<{ ok: boolean; savedCount: number; folderDisplay: string }>;
  saveRecordsForCompany: (companyId: string, records: TaxInvoiceRecord[]) => Promise<void>;
  onProgress?: (progress: BatchCompanyProgress) => void;
  signal?: AbortSignal;
}): Promise<BatchCompanyRunResult> {
  const {
    company,
    credentials,
    proxyConfig,
    fromDate,
    toDate,
    fetchScope,
    includeStandard,
    includeSco,
    saveIndexToAppDb,
    folderReady,
    deferFilesWhenNoFolder = false,
    stallTimeoutSeconds,
    writeFolderBatch,
    saveRecordsForCompany,
    onProgress,
    signal: outerSignal,
  } = params;

  // Watchdog AbortController: resets whenever progress advances; aborts only this company on stall
  const watchdogController = new AbortController();
  let stalled = false;
  let watchdogTimer: number | null = null;
  const timeoutSec = stallTimeoutSeconds && stallTimeoutSeconds > 0 ? Math.round(stallTimeoutSeconds) : 0;

  const clearWatchdog = () => {
    if (watchdogTimer !== null) {
      window.clearTimeout(watchdogTimer);
      watchdogTimer = null;
    }
  };

  const bumpWatchdog = () => {
    if (timeoutSec <= 0 || outerSignal?.aborted) return;
    clearWatchdog();
    watchdogTimer = window.setTimeout(() => {
      stalled = true;
      watchdogController.abort();
    }, timeoutSec * 1000);
  };

  const onOuterAbort = () => {
    clearWatchdog();
    watchdogController.abort();
  };
  if (outerSignal?.aborted) {
    watchdogController.abort();
  } else {
    outerSignal?.addEventListener('abort', onOuterAbort, { once: true });
  }

  const signal = watchdogController.signal;
  const emitProgress = (p: BatchCompanyProgress) => {
    bumpWatchdog();
    onProgress?.(p);
  };

  bumpWatchdog();
  try {
    return await executeCompanyPipelineInner({
      company,
      credentials,
      proxyConfig,
      fromDate,
      toDate,
      fetchScope,
      includeStandard,
      includeSco,
      saveIndexToAppDb,
      folderReady,
      deferFilesWhenNoFolder,
      writeFolderBatch,
      saveRecordsForCompany,
      onProgress: emitProgress,
      signal,
    });
  } catch (err) {
    if (stalled && !outerSignal?.aborted) {
      throw new BatchGdtStallError(timeoutSec);
    }
    throw err;
  } finally {
    clearWatchdog();
    outerSignal?.removeEventListener('abort', onOuterAbort);
  }
}

async function executeCompanyPipelineInner(params: {
  company: CompanyProfile;
  credentials: { username: string; password: string };
  proxyConfig: GdtProxyConfig;
  fromDate: string;
  toDate: string;
  fetchScope: BatchFetchScope;
  includeStandard: boolean;
  includeSco: boolean;
  saveIndexToAppDb: boolean;
  folderReady: boolean;
  deferFilesWhenNoFolder: boolean;
  writeFolderBatch: (
    company: CompanyProfile,
    files: CompanyBackupFileInput[]
  ) => Promise<{ ok: boolean; savedCount: number; folderDisplay: string }>;
  saveRecordsForCompany: (companyId: string, records: TaxInvoiceRecord[]) => Promise<void>;
  onProgress?: (progress: BatchCompanyProgress) => void;
  signal?: AbortSignal;
}): Promise<BatchCompanyRunResult> {
  const {
    company,
    credentials,
    proxyConfig,
    fromDate,
    toDate,
    fetchScope,
    includeStandard,
    includeSco,
    saveIndexToAppDb,
    folderReady,
    deferFilesWhenNoFolder,
    writeFolderBatch,
    saveRecordsForCompany,
    onProgress,
    signal,
  } = params;

  const startedAt = Date.now();
  const safeCompanyFolder = sanitizeCompanyFolderName(company.mst, company.name);
  const typesToFetch: InvoiceType[] = fetchScope === 'BOTH' ? ['PURCHASE', 'SALE'] : [fetchScope];
  const plannedChunks = splitDateRangeIntoChunks(fromDate, toDate);

  onProgress?.({
    stage: 'AUTH',
    stageLabel: 'Đăng nhập GDT & giải Captcha tự động',
    detailText: `MST ${credentials.username}`,
    percent: 2,
    fetchedInvoices: 0,
    currentCount: 0,
    totalCount: 5,
  });

  const token = await authenticateCompanyAutoCaptcha({
    proxyConfig,
    username: credentials.username,
    password: credentials.password,
    maxAttempts: 5,
    signal,
    onAttempt: (attempt, maxAttempts, note) => {
      onProgress?.({
        stage: 'AUTH',
        stageLabel: 'Đăng nhập GDT & giải Captcha tự động',
        detailText: note,
        percent: 2 + Math.min(8, attempt * 2),
        fetchedInvoices: 0,
        currentCount: attempt,
        totalCount: maxAttempts,
      });
    },
  });

  const allFetched: TaxInvoiceRecord[] = [];
  const allZipFallbackFiles: { subFolder: string; fileName: string; data: Blob }[] = [];
  let aborted = false;
  let xmlCount = 0;
  let excelCount = 0;
  let notice04Count = 0;
  let pdfCount = 0;
  let filesWrittenToFolder = 0;
  let folderDisplay = '';

  const flushToDisk = async (files: { subFolder: string; fileName: string; data: Blob }[]) => {
    if (files.length === 0) return;
    if (folderReady) {
      const res = await writeFolderBatch(company, files);
      if (res.ok) {
        filesWrittenToFolder += res.savedCount;
        if (res.folderDisplay) folderDisplay = res.folderDisplay;
      }
    } else if (!deferFilesWhenNoFolder) {
      allZipFallbackFiles.push(...files);
    }
  };

  // ============================================================
  // STAGE 1 & STAGE 2: Invoice List + Itemized Line Details
  // ============================================================
  const dirSpan = 30 / Math.max(1, typesToFetch.length);
  for (let tIdx = 0; tIdx < typesToFetch.length; tIdx++) {
    const invType = typesToFetch[tIdx];
    const dirLabel = invType === 'PURCHASE' ? 'Mua vào' : 'Bán ra';
    if (signal?.aborted) {
      aborted = true;
      break;
    }
    if (tIdx > 0) {
      await sleepAbortable(900, signal);
      if (signal?.aborted) {
        aborted = true;
        break;
      }
    }

    const dirBase = 8 + tIdx * dirSpan;
    const alreadyCount = allFetched.length;

    const res = await fetchGdtInvoicesRange({
      config: proxyConfig,
      token,
      companyId: company.id,
      type: invType,
      fromDate,
      toDate,
      includeDetails: true,
      includeStandard,
      includeSco,
      signal,
      onProgress: (p) => {
        const isDetail = p.phase === 'DETAILS';
        const subFrac = isDetail
          ? 0.45 + (p.detailCurrent / Math.max(1, p.detailTotal)) * 0.55
          : (p.chunkIndex / Math.max(1, p.totalChunks)) * 0.45;
        onProgress?.({
          stage: isDetail ? 'DETAILS' : 'LIST',
          stageLabel: isDetail
            ? `Bước 2/5 · Tải chi tiết dòng (${dirLabel})`
            : `Bước 1/5 · Tải danh sách (${dirLabel})`,
          detailText: isDetail
            ? `Hóa đơn ${p.currentRangeLabel} (${p.detailCurrent}/${p.detailTotal})`
            : `Đợt ${p.chunkIndex}/${p.totalChunks} · ${p.currentRangeLabel}`,
          statusNote: p.statusNote,
          percent: Math.min(38, Math.max(8, Math.round(dirBase + subFrac * dirSpan))),
          fetchedInvoices: alreadyCount + p.fetchedInvoices,
          currentCount: isDetail ? p.detailCurrent : p.chunkIndex,
          totalCount: isDetail ? p.detailTotal : p.totalChunks,
        });
      },
      onPartialErrorSave: async (partialRecords) => {
        if (saveIndexToAppDb && partialRecords.length > 0) {
          await saveRecordsForCompany(company.id, partialRecords);
        }
      },
    });

    if (res.records.length > 0) {
      if (saveIndexToAppDb) {
        await saveRecordsForCompany(company.id, res.records);
      }
      allFetched.push(...res.records);
    }
    if (res.aborted) {
      aborted = true;
      break;
    }
  }

  if (allFetched.length === 0) {
    return {
      companyId: company.id,
      companyName: company.name,
      companyMst: company.mst,
      purchaseCount: 0,
      saleCount: 0,
      totalInvoices: 0,
      xmlCount: 0,
      excelCount: 0,
      notice04Count: 0,
      pdfCount: 0,
      filesWritten: 0,
      savedVia: 'EMPTY',
      folderDisplay,
      invoiceKeys: [],
      aborted,
      durationMs: Date.now() - startedAt,
    };
  }

  // ============================================================
  // STAGE 3: Download Raw XML Files Directly from GDT
  // ============================================================
  if (!aborted && !signal?.aborted) {
    const xmlFiles: { subFolder: string; fileName: string; data: Blob }[] = [];
    const xmlUpdatedRecords: TaxInvoiceRecord[] = [];

    for (let xIdx = 0; xIdx < allFetched.length; xIdx++) {
      if (signal?.aborted) {
        aborted = true;
        break;
      }
      const inv = allFetched[xIdx];
      const xmlName = buildTaxInvoiceXmlFileName(inv);
      onProgress?.({
        stage: 'XML',
        stageLabel: 'Bước 3/5 · Tải file XML gốc',
        detailText: `${inv.type === 'PURCHASE' ? 'Mua vào' : 'Bán ra'} · ${xmlName}`,
        percent: 38 + Math.round(((xIdx + 1) / Math.max(1, allFetched.length)) * 24),
        fetchedInvoices: allFetched.length,
        currentCount: xIdx + 1,
        totalCount: allFetched.length,
      });

      try {
        const xml = await fetchGdtInvoiceXml(
          proxyConfig,
          token,
          inv,
          false,
          signal,
          (status, waitSec, attempt, maxRetries) => {
            onProgress?.({
              stage: 'XML',
              stageLabel: 'Bước 3/5 · Tải file XML gốc',
              detailText: `${inv.type === 'PURCHASE' ? 'Mua vào' : 'Bán ra'} · ${xmlName}`,
              statusNote:
                status === 429
                  ? `Cổng Thuế giới hạn tốc độ XML (HTTP 429) — đợi ${waitSec}s (lần ${attempt}/${maxRetries})...`
                  : `Cổng Thuế phản hồi chậm khi tải XML (HTTP ${status}) — thử lại sau ${waitSec}s...`,
              percent: 38 + Math.round(((xIdx + 1) / Math.max(1, allFetched.length)) * 24),
              fetchedInvoices: allFetched.length,
              currentCount: xIdx + 1,
              totalCount: allFetched.length,
            });
          }
        );
        const enriched = enrichTaxInvoiceFromRawXml({ ...inv, rawXml: xml });
        allFetched[xIdx] = enriched;
        xmlUpdatedRecords.push(enriched);
        xmlCount++;

        xmlFiles.push({
          subFolder: getTaxInvoiceXmlSubFolder(enriched.type),
          fileName: buildTaxInvoiceXmlFileName(enriched),
          data: new Blob([xml], { type: 'application/xml;charset=utf-8' }),
        });
      } catch {
        // Continue remaining invoices if a single XML is unavailable on GDT
      }

      if (!signal?.aborted && xIdx < allFetched.length - 1) {
        await sleepAbortable(300, signal);
      }
    }

    if (saveIndexToAppDb && xmlUpdatedRecords.length > 0) {
      await saveRecordsForCompany(company.id, xmlUpdatedRecords);
    }
    await flushToDisk(xmlFiles);
  }

  // ============================================================
  // STAGE 4: Original GDT Excel + Detailed Bangke Excel + Genuine Form 04/SS
  // ============================================================
  if (!aborted && !signal?.aborted) {
    const stage4Files: { subFolder: string; fileName: string; data: Blob }[] = [];

    // 4a. Original Excel workbooks from GDT portal
    const excelJobs: { invType: InvoiceType; chunk: (typeof plannedChunks)[number]; sco: boolean }[] = [];
    for (const invType of typesToFetch) {
      if (!allFetched.some((r) => r.type === invType)) continue;
      for (const chunk of plannedChunks) {
        if (includeStandard) excelJobs.push({ invType, chunk, sco: false });
        if (includeSco) excelJobs.push({ invType, chunk, sco: true });
      }
    }

    for (let eIdx = 0; eIdx < excelJobs.length; eIdx++) {
      if (signal?.aborted) {
        aborted = true;
        break;
      }
      const job = excelJobs[eIdx];
      const dirLabel = job.invType === 'PURCHASE' ? 'Mua vào' : 'Bán ra';
      const dirSlug = job.invType === 'PURCHASE' ? 'MuaVao' : 'BanRa';
      const scoSlug = job.sco ? '_MayTinhTien' : '';
      onProgress?.({
        stage: 'EXCEL',
        stageLabel: 'Bước 4/5 · Tải Excel gốc GDT & lập bảng kê chi tiết',
        detailText: `Excel gốc (${dirLabel}${job.sco ? ' - POS' : ''}) · ${job.chunk.fromDmy} – ${job.chunk.toDmy}`,
        percent: 62 + Math.round(((eIdx + 1) / Math.max(1, excelJobs.length)) * 10),
        fetchedInvoices: allFetched.length,
        currentCount: eIdx + 1,
        totalCount: Math.max(1, excelJobs.length),
      });

      const origBlob = await fetchGdtOriginalExcel(
        proxyConfig,
        token,
        {
          type: job.invType,
          fromDmy: job.chunk.fromDmy,
          toDmy: job.chunk.toDmy,
          sco: job.sco,
        },
        signal,
        (status, waitSec, attempt, maxRetries) => {
          onProgress?.({
            stage: 'EXCEL',
            stageLabel: 'Bước 4/5 · Tải Excel gốc GDT & lập bảng kê chi tiết',
            detailText: `Excel gốc (${dirLabel}${job.sco ? ' - POS' : ''}) · ${job.chunk.fromDmy} – ${job.chunk.toDmy}`,
            statusNote: `Cổng Thuế phản hồi chậm khi tải Excel (HTTP ${status}) — thử lại sau ${waitSec}s (lần ${attempt}/${maxRetries})...`,
            percent: 62 + Math.round(((eIdx + 1) / Math.max(1, excelJobs.length)) * 10),
            fetchedInvoices: allFetched.length,
            currentCount: eIdx + 1,
            totalCount: Math.max(1, excelJobs.length),
          });
        }
      );
      if (origBlob) {
        excelCount++;
        stage4Files.push({
          subFolder: 'BangKe_Excel',
          fileName: `BangKe_Goc_GDT_${dirSlug}${scoSlug}_${safeCompanyFolder}_${job.chunk.fromIso}_den_${job.chunk.toIso}.xlsx`,
          data: origBlob,
        });
      }
      if (!signal?.aborted && eIdx < excelJobs.length - 1) {
        await sleepAbortable(320, signal);
      }
    }

    // 4b. Detailed itemized Bangke Excel (Mua vào & Bán ra)
    if (!aborted && !signal?.aborted) {
      const validFetched = allFetched.filter((r) => r.gdtStatus !== 'CANCELLED');
      const periodLabel = `${formatDisplayDate(fromDate)} – ${formatDisplayDate(toDate)}`;
      const filePrefix = `BangKe_ChiTiet_GDT_${safeCompanyFolder}_${fromDate}_den_${toDate}`;
      const exportOpts = {
        companyName: company.name,
        companyMst: company.mst,
        periodLabel,
        skipBrowserDownload: true,
      };
      const buyValid = validFetched.filter((r) => r.type === 'PURCHASE');
      const sellValid = validFetched.filter((r) => r.type === 'SALE');
      if (buyValid.length > 0) {
        const buyXlsx = exportTaxInvoicesToBangkeExcel(buyValid, 'PURCHASE', filePrefix, exportOpts);
        stage4Files.push({ subFolder: 'BangKe_Excel', fileName: buyXlsx.fileName, data: buyXlsx.blob });
        excelCount++;
      }
      if (sellValid.length > 0) {
        const sellXlsx = exportTaxInvoicesToBangkeExcel(sellValid, 'SALE', filePrefix, exportOpts);
        stage4Files.push({ subFolder: 'BangKe_Excel', fileName: sellXlsx.fileName, data: sellXlsx.blob });
        excelCount++;
      }
    }

    // 4c. Genuine Form 04/SS-HĐĐT notices for cancelled / replaced / adjusted invoices
    const affectedIndices: number[] = [];
    allFetched.forEach((inv, idx) => {
      if (hasOrNeedsNotice04(inv)) affectedIndices.push(idx);
    });
    if (affectedIndices.length > 0 && !aborted && !signal?.aborted) {
      const noticeUpdated: TaxInvoiceRecord[] = [];
      for (let nIdx = 0; nIdx < affectedIndices.length; nIdx++) {
        if (signal?.aborted) {
          aborted = true;
          break;
        }
        const origIdx = affectedIndices[nIdx];
        const inv = allFetched[origIdx];
        onProgress?.({
          stage: 'EXCEL',
          stageLabel: 'Bước 4/5 · Kiểm tra Mẫu 04/SS-HĐĐT',
          detailText: `Tra cứu 04/SS (${nIdx + 1}/${affectedIndices.length}): ${inv.serialNo}-${inv.invoiceNo}`,
          percent: 75,
          fetchedInvoices: allFetched.length,
          currentCount: nIdx + 1,
          totalCount: affectedIndices.length,
        });
        try {
          const res04 = await fetchGdtNotice04(
            proxyConfig,
            token,
            inv,
            false,
            signal,
            (status, waitSec) => {
              onProgress?.({
                stage: 'EXCEL',
                stageLabel: 'Bước 4/5 · Kiểm tra Mẫu 04/SS-HĐĐT',
                detailText: `Tra cứu 04/SS (${nIdx + 1}/${affectedIndices.length}): ${inv.serialNo}-${inv.invoiceNo}`,
                statusNote: `Cổng Thuế chậm khi tra cứu 04/SS (HTTP ${status}) — đợi ${waitSec}s...`,
                percent: 75,
                fetchedInvoices: allFetched.length,
                currentCount: nIdx + 1,
                totalCount: affectedIndices.length,
              });
            }
          );
          const enriched: TaxInvoiceRecord = {
            ...inv,
            notice04: res04.notice04,
            providerInfo: mergeProviderInfo(inv.providerInfo, res04.providerInfo),
          };
          allFetched[origIdx] = enriched;
          noticeUpdated.push(enriched);
          if (res04.notice04.hasNotice) {
            notice04Count++;
            if (enriched.notice04?.rawNoticeXml) {
              stage4Files.push({
                subFolder: 'Mau04_TBSS',
                fileName: buildNotice04FileName(enriched, 'xml'),
                data: new Blob([enriched.notice04.rawNoticeXml], { type: 'application/xml;charset=utf-8' }),
              });
            }
            stage4Files.push({
              subFolder: 'Mau04_TBSS',
              fileName: buildNotice04FileName(enriched, 'pdf'),
              data: generateNotice04PdfBlob({
                invoices: [enriched],
                taxpayerName: enriched.sellerName || company.name,
                taxpayerMst: enriched.sellerMst || company.mst,
              }),
            });
          }
        } catch {
          // Never fabricate 04/SS notice on GDT error
        }
        if (!signal?.aborted && nIdx < affectedIndices.length - 1) {
          await sleepAbortable(300, signal);
        }
      }
      if (saveIndexToAppDb && noticeUpdated.length > 0) {
        await saveRecordsForCompany(company.id, noticeUpdated);
      }
    }

    await flushToDisk(stage4Files);
  }

  // ============================================================
  // STAGE 5: Auto-Generate A4 PDFs (Digital Signature) + Finalize Disk / ZIP Flush
  // (When deferFilesWhenNoFolder is active and folder is locked, skip heavy PDF synthesis now
  //  and export cleanly later from IndexedDB once the user grants folder permission.)
  // ============================================================
  const shouldDeferExport = !folderReady && deferFilesWhenNoFolder;
  if (!aborted && !signal?.aborted && !shouldDeferExport) {
    const pdfFiles: { subFolder: string; fileName: string; data: Blob }[] = [];
    for (let pIdx = 0; pIdx < allFetched.length; pIdx++) {
      if (signal?.aborted) {
        aborted = true;
        break;
      }
      const inv = allFetched[pIdx];
      const pdfName = buildTaxInvoicePdfFileName(inv);
      onProgress?.({
        stage: 'PDF_A4',
        stageLabel: 'Bước 5/5 · Xuất PDF A4 (Chữ ký số)',
        detailText: `${inv.type === 'PURCHASE' ? 'Mua vào' : 'Bán ra'} · ${pdfName}`,
        percent: 77 + Math.round(((pIdx + 1) / Math.max(1, allFetched.length)) * 19),
        fetchedInvoices: allFetched.length,
        currentCount: pIdx + 1,
        totalCount: allFetched.length,
      });

      const pdfBlob = generateInvoicePresentationPdfBlob(inv, {
        showDigitalSignature: true,
        showCqtStamp: true,
        showAmountInWords: true,
      });
      pdfFiles.push({
        subFolder: getTaxInvoicePdfSubFolder(inv.type),
        fileName: pdfName,
        data: pdfBlob,
      });
      pdfCount++;

      // Yield to browser paint loop so progress bar & Stop button stay responsive during PDF generation
      if (pIdx < allFetched.length - 1) {
        await new Promise<void>((resolve) => {
          if (typeof window.requestAnimationFrame === 'function') {
            window.requestAnimationFrame(() => window.setTimeout(resolve, 0));
          } else {
            window.setTimeout(resolve, 16);
          }
        });
      }
    }

    onProgress?.({
      stage: 'ARCHIVE',
      stageLabel: 'Ghi dữ liệu vào thư mục chỉ định',
      detailText: folderReady
        ? `Đang ghi ${pdfFiles.length} file PDF A4 vào thư mục ${safeCompanyFolder}...`
        : `Đang đóng gói ${allZipFallbackFiles.length + pdfFiles.length} tệp thành file .zip cho MST ${safeCompanyFolder}...`,
      percent: 98,
      fetchedInvoices: allFetched.length,
      currentCount: pdfFiles.length,
      totalCount: pdfFiles.length,
    });

    await flushToDisk(pdfFiles);
  }

  let savedVia: 'FOLDER' | 'ZIP' | 'APP_PENDING_EXPORT' | 'EMPTY' = 'EMPTY';
  let totalFilesWritten = filesWrittenToFolder;

  if (folderReady) {
    savedVia = totalFilesWritten > 0 ? 'FOLDER' : 'EMPTY';
  } else if (deferFilesWhenNoFolder) {
    savedVia = allFetched.length > 0 ? 'APP_PENDING_EXPORT' : 'EMPTY';
    folderDisplay = 'Chờ cấp quyền thư mục để xuất XML / Excel / PDF';
  } else if (allZipFallbackFiles.length > 0) {
    const zipCount = await downloadFullGdtArchiveZip({
      companyMst: company.mst || company.name,
      fromDate,
      toDate,
      files: allZipFallbackFiles,
    });
    totalFilesWritten = zipCount;
    savedVia = zipCount > 0 ? 'ZIP' : 'EMPTY';
    folderDisplay = `ZIP (${safeCompanyFolder})`;
  }

  const purchaseCount = allFetched.filter((r) => r.type === 'PURCHASE').length;
  const saleCount = allFetched.filter((r) => r.type === 'SALE').length;

  return {
    companyId: company.id,
    companyName: company.name,
    companyMst: company.mst,
    purchaseCount,
    saleCount,
    totalInvoices: allFetched.length,
    xmlCount,
    excelCount,
    notice04Count,
    pdfCount,
    filesWritten: totalFilesWritten,
    savedVia,
    folderDisplay,
    invoiceKeys: allFetched.map((r) => r.uniqueKey),
    aborted,
    durationMs: Date.now() - startedAt,
  };
}

/**
 * Generates and writes the complete structured invoice archive (Raw XML, Form 04/SS,
 * Detailed Bangke Excel, and Digital Signature A4 PDFs) directly from already-saved
 * IndexedDB `taxInvoices` records — zero GDT network calls required.
 */
export async function exportSavedInvoicesToFolder(params: {
  companyMst: string;
  companyName: string;
  fromDate: string;
  toDate: string;
  records: TaxInvoiceRecord[];
  writeFolderBatch: (
    files: CompanyBackupFileInput[]
  ) => Promise<{ ok: boolean; savedCount: number; folderDisplay: string }>;
  onProgress?: (detailText: string, percent: number) => void;
}): Promise<{ savedCount: number; folderDisplay: string }> {
  const { companyMst, companyName, fromDate, toDate, records, writeFolderBatch, onProgress } = params;
  if (records.length === 0) {
    return { savedCount: 0, folderDisplay: '' };
  }

  const safeCompanyFolder = sanitizeCompanyFolderName(companyMst, companyName);
  const files: CompanyBackupFileInput[] = [];

  // 1) Raw XMLs
  onProgress?.(`Đang chuẩn bị XML gốc (${records.length} HĐ)...`, 15);
  for (const inv of records) {
    if (inv.rawXml) {
      files.push({
        subFolder: getTaxInvoiceXmlSubFolder(inv.type),
        fileName: buildTaxInvoiceXmlFileName(inv),
        data: new Blob([inv.rawXml], { type: 'application/xml;charset=utf-8' }),
      });
    }
  }

  // 2) Detailed Bangke Excel (Mua vào & Bán ra)
  onProgress?.('Đang lập bảng kê Excel chi tiết...', 30);
  const validRecords = records.filter((r) => r.gdtStatus !== 'CANCELLED');
  const periodLabel = `${formatDisplayDate(fromDate)} – ${formatDisplayDate(toDate)}`;
  const filePrefix = `BangKe_ChiTiet_GDT_${safeCompanyFolder}_${fromDate}_den_${toDate}`;
  const exportOpts = {
    companyName,
    companyMst,
    periodLabel,
    skipBrowserDownload: true,
  };
  const buyValid = validRecords.filter((r) => r.type === 'PURCHASE');
  const sellValid = validRecords.filter((r) => r.type === 'SALE');
  if (buyValid.length > 0) {
    const buyXlsx = exportTaxInvoicesToBangkeExcel(buyValid, 'PURCHASE', filePrefix, exportOpts);
    files.push({ subFolder: 'BangKe_Excel', fileName: buyXlsx.fileName, data: buyXlsx.blob });
  }
  if (sellValid.length > 0) {
    const sellXlsx = exportTaxInvoicesToBangkeExcel(sellValid, 'SALE', filePrefix, exportOpts);
    files.push({ subFolder: 'BangKe_Excel', fileName: sellXlsx.fileName, data: sellXlsx.blob });
  }

  // 3) Form 04/SS notices (if fetched and saved)
  for (const inv of records) {
    if (inv.notice04?.hasNotice) {
      if (inv.notice04.rawNoticeXml) {
        files.push({
          subFolder: 'Mau04_TBSS',
          fileName: buildNotice04FileName(inv, 'xml'),
          data: new Blob([inv.notice04.rawNoticeXml], { type: 'application/xml;charset=utf-8' }),
        });
      }
      files.push({
        subFolder: 'Mau04_TBSS',
        fileName: buildNotice04FileName(inv, 'pdf'),
        data: generateNotice04PdfBlob({
          invoices: [inv],
          taxpayerName: inv.sellerName || companyName,
          taxpayerMst: inv.sellerMst || companyMst,
        }),
      });
    }
  }

  // 4) A4 PDFs with Digital Signature
  for (let i = 0; i < records.length; i++) {
    const inv = records[i];
    const pdfName = buildTaxInvoicePdfFileName(inv);
    onProgress?.(
      `Đang xuất PDF A4 (${i + 1}/${records.length}) · ${pdfName}`,
      35 + Math.round(((i + 1) / Math.max(1, records.length)) * 55)
    );
    const pdfBlob = generateInvoicePresentationPdfBlob(inv, {
      showDigitalSignature: true,
      showCqtStamp: true,
      showAmountInWords: true,
    });
    files.push({
      subFolder: getTaxInvoicePdfSubFolder(inv.type),
      fileName: pdfName,
      data: pdfBlob,
    });
    if (i < records.length - 1) {
      await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
    }
  }

  onProgress?.(`Đang ghi ${files.length} tệp vào thư mục ${safeCompanyFolder}...`, 95);
  const res = await writeFolderBatch(files);
  return {
    savedCount: res.ok ? res.savedCount : 0,
    folderDisplay: res.folderDisplay,
  };
}
