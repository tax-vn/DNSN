import { createWorker, PSM, Worker } from 'tesseract.js';

export interface CaptchaSolveResult {
  code: string;
  confidence: number;
  glyphCount: number;
}

interface ExtractedGlyph {
  d: string;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

let cachedWorkerPromise: Promise<Worker> | null = null;

async function getOcrWorker(): Promise<Worker> {
  if (!cachedWorkerPromise) {
    cachedWorkerPromise = (async () => {
      const worker = await createWorker('eng');
      await worker.setParameters({
        tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789',
        tessedit_pageseg_mode: PSM.SINGLE_LINE,
        user_defined_dpi: '300',
      });
      return worker;
    })();
  }
  try {
    return await cachedWorkerPromise;
  } catch (err) {
    cachedWorkerPromise = null;
    throw err;
  }
}

/**
 * Computes approximate bounding box from absolute SVG path coordinates (M, L, Q, C commands used by GDT svg-captcha).
 */
function computePathBounds(d: string): { minX: number; minY: number; maxX: number; maxY: number } | null {
  const tokens = d.match(/[A-Za-z]|-?\d*\.?\d+(?:e[-+]?\d+)?/g);
  if (!tokens || tokens.length < 3) return null;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  let cmd = '';
  let i = 0;

  const recordPoint = (x: number, y: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  };

  while (i < tokens.length) {
    const tk = tokens[i];
    if (/^[A-Za-z]$/.test(tk)) {
      cmd = tk;
      i++;
      continue;
    }

    if (cmd === 'M' || cmd === 'L' || cmd === 'T') {
      const x = Number(tokens[i]);
      const y = Number(tokens[i + 1]);
      recordPoint(x, y);
      i += 2;
    } else if (cmd === 'Q' || cmd === 'S') {
      const cx = Number(tokens[i]);
      const cy = Number(tokens[i + 1]);
      const x = Number(tokens[i + 2]);
      const y = Number(tokens[i + 3]);
      recordPoint(cx, cy);
      recordPoint(x, y);
      i += 4;
    } else if (cmd === 'C') {
      const x1 = Number(tokens[i]);
      const y1 = Number(tokens[i + 1]);
      const x2 = Number(tokens[i + 2]);
      const y2 = Number(tokens[i + 3]);
      const x = Number(tokens[i + 4]);
      const y = Number(tokens[i + 5]);
      recordPoint(x1, y1);
      recordPoint(x2, y2);
      recordPoint(x, y);
      i += 6;
    } else if (cmd === 'H') {
      const x = Number(tokens[i]);
      if (Number.isFinite(x)) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
      }
      i += 1;
    } else if (cmd === 'V') {
      const y = Number(tokens[i]);
      if (Number.isFinite(y)) {
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      i += 1;
    } else {
      i += 1;
    }
  }

  if (!Number.isFinite(minX) || !Number.isFinite(minY)) return null;
  return { minX, minY, maxX, maxY };
}

/**
 * Extracts only the real character <path> elements from GDT's SVG captcha,
 * stripping all noise lines (fill="none" / stroke-only paths), and sorts left-to-right.
 */
function extractCharacterGlyphsFromSvg(rawSvg: string): ExtractedGlyph[] {
  const parser = new DOMParser();
  const doc = parser.parseFromString(rawSvg, 'image/svg+xml');
  const paths = Array.from(doc.getElementsByTagName('path'));

  const glyphs: ExtractedGlyph[] = [];
  for (const el of paths) {
    const fill = (el.getAttribute('fill') || '').trim().toLowerCase();
    const d = (el.getAttribute('d') || '').trim();
    if (!d || d.length < 60) continue;
    if (fill === 'none' || fill === 'transparent') continue;

    const bounds = computePathBounds(d);
    if (!bounds) continue;
    const width = bounds.maxX - bounds.minX;
    const height = bounds.maxY - bounds.minY;
    // Filter out tiny specks or full-width noise strokes
    if (width < 3 || height < 8 || width > 65) continue;

    glyphs.push({
      d,
      minX: bounds.minX,
      minY: bounds.minY,
      maxX: bounds.maxX,
      maxY: bounds.maxY,
    });
  }

  glyphs.sort((a, b) => a.minX - b.minX);
  return glyphs;
}

/**
 * Renders a single denoised glyph into a clean high-contrast white-background canvas.
 */
function renderSingleGlyphCanvas(glyph: ExtractedGlyph, scale = 3.2): HTMLCanvasElement {
  const pad = 18;
  const w = Math.max(10, glyph.maxX - glyph.minX);
  const h = Math.max(10, glyph.maxY - glyph.minY);
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(w * scale + pad * 2);
  canvas.height = Math.ceil(h * scale + pad * 2);

  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.save();
  ctx.translate(pad - glyph.minX * scale, pad - glyph.minY * scale);
  ctx.scale(scale, scale);
  const p2d = new Path2D(glyph.d);
  ctx.fillStyle = '#000000';
  ctx.fill(p2d, 'nonzero');
  ctx.restore();

  return canvas;
}

/**
 * Renders all sorted character glyphs onto one clean, zero-noise, well-spaced canvas line.
 */
function renderCompositeLineCanvas(glyphs: ExtractedGlyph[], scale = 3.5): HTMLCanvasElement {
  const padX = 24;
  const padY = 20;
  const gapX = 12;

  const glyphWidths = glyphs.map((g) => Math.max(10, g.maxX - g.minX) * scale);
  const maxGlyphHeight = Math.max(...glyphs.map((g) => Math.max(10, g.maxY - g.minY) * scale), 64);

  const totalWidth = Math.ceil(
    padX * 2 + glyphWidths.reduce((s, w) => s + w, 0) + gapX * Math.max(0, glyphs.length - 1)
  );
  const totalHeight = Math.ceil(maxGlyphHeight + padY * 2);

  const canvas = document.createElement('canvas');
  canvas.width = totalWidth;
  canvas.height = totalHeight;

  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  let cursorX = padX;
  for (let i = 0; i < glyphs.length; i++) {
    const g = glyphs[i];
    const gw = glyphWidths[i];
    const gh = Math.max(10, g.maxY - g.minY) * scale;
    const offsetY = padY + (maxGlyphHeight - gh) / 2;

    ctx.save();
    ctx.translate(cursorX - g.minX * scale, offsetY - g.minY * scale);
    ctx.scale(scale, scale);
    const p2d = new Path2D(g.d);
    ctx.fillStyle = '#000000';
    ctx.fill(p2d, 'nonzero');
    ctx.restore();

    cursorX += gw + gapX;
  }

  return canvas;
}

/**
 * Fallback renderer for raster/dataURL captchas when raw SVG is unavailable.
 */
async function renderImageUrlToCanvas(imageDataUrl: string): Promise<HTMLCanvasElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const scale = 3;
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(100, img.naturalWidth * scale);
      canvas.height = Math.max(40, img.naturalHeight * scale);
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      }
      resolve(canvas);
    };
    img.onerror = () => reject(new Error('Không thể dựng ảnh Captcha để nhận diện.'));
    img.src = imageDataUrl;
  });
}

function sanitizeCaptchaChars(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/**
 * Automatically solves GDT's SVG captcha locally inside the browser:
 * 1. Strips SVG noise lines (fill="none") and extracts exact character <path>s sorted left-to-right.
 * 2. Renders razor-sharp glyphs onto a zero-noise canvas line and runs SINGLE_LINE OCR.
 * 3. Runs per-character SINGLE_CHAR OCR whenever line-mode count differs or confidence is low,
 *    always prioritizing exact glyph-count alignment (never accepting 8-char hallucinations over 6 glyphs).
 */
export async function solveGdtCaptcha(params: {
  rawSvg?: string;
  imageDataUrl: string;
}): Promise<CaptchaSolveResult> {
  const worker = await getOcrWorker();

  if (params.rawSvg && typeof Path2D !== 'undefined') {
    const glyphs = extractCharacterGlyphsFromSvg(params.rawSvg);
    if (glyphs.length > 0) {
      const lineCanvas = renderCompositeLineCanvas(glyphs, 3.5);
      await worker.setParameters({
        tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789',
        tessedit_pageseg_mode: PSM.SINGLE_LINE,
      });
      const lineRes = await worker.recognize(lineCanvas);
      const lineCode = sanitizeCaptchaChars(lineRes.data.text || '');
      const lineConf = Math.round(lineRes.data.confidence || 0);

      if (lineCode.length === glyphs.length && lineConf >= 75) {
        return {
          code: lineCode,
          confidence: lineConf,
          glyphCount: glyphs.length,
        };
      }

      // Per-glyph OCR guarantees strict 1-to-1 character alignment for each isolated SVG path
      await worker.setParameters({
        tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789',
        tessedit_pageseg_mode: PSM.SINGLE_CHAR,
      });

      const chars: string[] = [];
      let confSum = 0;
      for (const g of glyphs) {
        const singleCanvas = renderSingleGlyphCanvas(g, 3.6);
        const charRes = await worker.recognize(singleCanvas);
        const cleaned = sanitizeCaptchaChars(charRes.data.text || '');
        chars.push(cleaned.charAt(0) || '');
        confSum += charRes.data.confidence || 0;
      }
      const perCharCode = chars.join('');
      const avgConf = Math.round(confSum / Math.max(1, glyphs.length));

      const lineDelta = Math.abs(lineCode.length - glyphs.length);
      const perCharDelta = Math.abs(perCharCode.length - glyphs.length);

      // Prefer whichever matches the exact glyph count (and higher confidence on tie)
      if (
        perCharCode.length > 0 &&
        (perCharDelta < lineDelta || (perCharDelta === lineDelta && avgConf >= lineConf))
      ) {
        return {
          code: perCharCode,
          confidence: avgConf,
          glyphCount: glyphs.length,
        };
      }

      return {
        code: lineCode.slice(0, glyphs.length),
        confidence: lineConf,
        glyphCount: glyphs.length,
      };
    }
  }

  // Fallback for non-SVG image captchas
  const fallbackCanvas = await renderImageUrlToCanvas(params.imageDataUrl);
  await worker.setParameters({
    tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789',
    tessedit_pageseg_mode: PSM.SINGLE_LINE,
  });
  const res = await worker.recognize(fallbackCanvas);
  return {
    code: sanitizeCaptchaChars(res.data.text || ''),
    confidence: Math.round(res.data.confidence || 0),
    glyphCount: 6,
  };
}
