import { createWorker, PSM, Worker } from 'tesseract.js';
import { getAiClientPermissionHint, invokeAi3Tier } from './aiClient';

export interface CaptchaSolveResult {
  code: string;
  confidence: number;
  glyphCount: number;
  method?: 'GDT_TEMPLATE' | 'HYBRID_OCR' | 'OCR_FALLBACK' | 'AI_VISION';
  aiProvider?: string;
}

type Point = [number, number];
type Polygon = Point[];

interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

interface ExtractedSolidGlyph {
  solidPolys: Polygon[];
  bounds: Bounds;
  centerX: number;
  aspectRatio: number;
  rawD: string;
}

const GRID_W = 24;
const GRID_H = 32;
const GRID_BITS = GRID_W * GRID_H; // 768 bits = 96 bytes
const TEMPLATE_ACCEPT_SCORE = 0.72;
const TEMPLATE_MIN_MARGIN = 0.04;

/**
 * Consensus 24x32 solid front-face bitmaps for GDT's fixed 30-character svg-captcha font
 * (A-Z excluding I, L, O, U + digits 2-9), packed as 96-byte base64 bitmasks with mean aspect ratio (w/h).
 * Built from live GDT captchas after stripping hollow outlines & 3D drop shadows.
 */
const GDT_FONT_TEMPLATES_RAW: readonly [string, number, string][] = [
  ['2', 0.684, 'wP8H8P8/+P9/+P9/+AH++AD8eAB4eAB4eAB4YAB8AAA8AAA8AAAeAAAfAAAfAIAPAIAHAMAHAOADAPABAPgAAHwAAD4AAB8AgA8AwAcA4P8/8P9/+P9//AD4DgAAAQAA'],
  ['3', 0.644, '+P8B/v8f//9///9/fwD/PwD+HwD8HgD4AAD4AAB8AAB8AAA+AAA+AAAfAOAPAPgDAMAfAAA/AAA+AAB+AAB8AAB8AAB4AAB4HgB8HwB8HwB+f4B///9//v8//v8P+P8A'],
  ['4', 0.648, 'AAA4AAA+AAA/AAAfAIAfAMAfAOAfAPAPAPgPAHgPAHwPAD4PAB4PAA8PgA8PgAcHwAMH4AEH4AEH8AAHeAAHeAAH/P9//v///v//PwDvAQAPAAAPAAAPAAAfAAAfAAAc'],
  ['5', 0.689, 'AADAeAB++P9/+P9/+P8f+AAA+AAA+AAA+AAA+AAA+AAA+D4A+P8B+P8H+P8POIAPAAAfAAAeAAAeAAAeAAAeAAA+AAA+AAA+AAA+AAAfDAAfHsAf/v8P//8H/v8D+D8A'],
  ['6', 0.626, 'AABAAAA/AIAfAMAPAOAHAPADAPgBAPwAAH4AAD8AgB8AwA8A4AcA8AMA8DkA+P8D/P8H/P8P/IAffgAfPgAeHgA+HgA+HwA+HwA+HwA+HwA+PwA///Ef/v8P/v8H8H8A'],
  ['7', 0.749, 'AQAABgCAPgBw/v9/+P8/4P8fAPwfAAAPAAAHAIAHAMADAMABAOABAOAAAPAAAP8DAP8DAP8DADwAABwAAB4AAA4AAA8AAAcAgAcAgAMAwAEA4AEA4AAAcAAAeAAAAAAA'],
  ['8', 0.625, '+P8D/v8f/v8///9//wB/PgB8PgB8PgB8PAB8PAA8eAA++AAe8AEP4P8HgP8D8P8P+P8f/AE/fAB+PgB8PgB8HgD4HwD4HwD4HwD4HwD8PwD8fwD+//N//v8//P8P8H8A'],
  ['9', 0.634, '+P8D/v8///9/////f4D/PwD+HwD8HgD4HgD4HgB4HgB8PAB8PAB+eAA++IE/8P8f4P8fwP8PAMAHAMAHAOADAPABAPgAAPwAAH4AAD8AgB8AgA8AwAcA4AMA8AEACAAA'],
  ['A', 1.035, 'ABgAABgAABwAADwAADwAADwAAD4AAH4AAHYAAGYAAOcAAOcAAOMAAMMBgMMBgMMBgIEDwIEDwP8DwP8H4P8H4AAHYAAOcAAOcAAOOAAcOAAcHAA4HAA4DABwDgDAAQAA'],
  ['B', 0.615, 'AQAABgAAfgAA/P8B/P8f+P9/ePB/eAB+eAB88AB88AB48AB88AA88AAe8AAf4P8H4P8f4P8/4AB+4AB44AD48AD48ADw8ADw8AD48AD8eAD/+P9/+P8/+B8APAAABAAA'],
  ['C', 0.867, 'APD/gP//4P9/+P9//A8w/gEAfgAAPwAAHwAADwAADwAADwAADwAADwAABwAABwAABwAADwAADwAADwAADwAADwAAHwAAHgAAPgAAPgAA/AAg/AM4+P8/8P8/wP8/APh/'],
  ['D', 0.817, 'AQAABgAAfgAA/P8A/P8P+P8fOPw/OAB+OAB8cAD4cADwcADwcADwcADgcADgcADgcADgcADgYADwYADwcADwcADwcAB4cAB4cAB8cAA/OP4/+P8f+P8H+AcAPAAABAAA'],
  ['E', 0.629, 'AQAABgAAPgBw/P9//P9//P8/ePwAeAAAeAAAeAAA+AAA8AAA8AAA8AAA8AMD8P8D8P8D8A8A8AAA8AAA8AAA8AAA8AAA8AAA+AAAeAAAeP4D+P8//P8//Ac+HABABgAA'],
  ['F', 0.623, 'AQAABgCAfgDw/v9//P9//P8ffHgAeAAAeAAAeAAA+AAA8AAA8AAA8AAA8IED8P8D8P8D8P8D8AAA8AAA8AAA8AAA8AAA8AAAeAAAeAAAeAAAeAAAfAAAPAAAPAAAAgAA'],
  ['G', 0.959, 'gP8H8P8//P9//v9//gH/PgD8HwB4HwAwDwAQDwAABwAABwAABwAABwAABwAAB/w/B/w/B/w/B/w/B4APDwAeDwAeDwAcHgA8HgA8PgA8fgA+/AE//P8f+P8P8P8HAP8B'],
  ['H', 0.899, 'AQAABgCADgBwDgBwHAB4HAA4HAA4GAA4OAA4OAAcOAAcMAAcMAAc8AAf8P8f8P8f8P8fcAAccAAMcAAcMAAcMAAcMAAcMAAcOAAcOAAcOAAcOAA4HAA4HAA4HABgAgAA'],
  ['J', 0.513, 'AADAAAB8AAB/AAB/AAA/AAA/AAA/AIA/AIAfAIAfAIAfAIAfAIAfAIAfAIAfAIAPAIAPAIAPAIAPAIAPAIAPAIAPAIAfAIAfAIAfAIAfAIAfMMAf+P8f/P8f//8P/H8A'],
  ['K', 0.790, 'AQAABgAAHgBgHAA+HAAfHIAPOMAHOOADOPAAOHgAcDwAcB4AcA8A8AcA8AMA8AMA8AcAcA8AcB8AcD4AcDwAcHgAcPAAcPABcOADOMAHOIAPOAAfOAA+HAB8HACAAAAA'],
  ['M', 1.179, 'AQAABgCABgBgDgBwHABwHAA4PAA4OAA8eAAceAAeeAAe+AAb8AAbsAEbsIEdsIEdsMMdMMMMMMMMMOccMOYcMGYcMH4YOH4YGDwYGDwYGDwYGBw4HBgwDAAwDABgAgAA'],
  ['N', 0.952, 'AQAAAgAABgDABgBwDABwHABwPAAweAA4eAA4+AA4+AEYsAMYMAcYMAccMA4cMBwcMDgcMDgcMHAcMOAcMOAcMMAdMIAfMAAfOAAfOAAeGAA8GAA4GAAwHAAgDABgBABA'],
  ['P', 0.600, 'AQAABgAAfgAA/P8H/P8//P9/ePD/+AD++AD88AD48AD48AB48AB88AE+8AE/8P8f4P8P4P8D4AEA8AEA8AEA8AEA8AAA8AAA8AAA8AAA+AAA+AAAeAAAfAAAPAAABAAA'],
  ['Q', 0.962, 'wP8A+P8H/P8f/v8/fgA/PwB8HwB4DwB4DwBwBwBwBwBwBwBwBwBwBwBwBwBwBwBwBwBwBgBwBgBwDmBwDuA4DuA4HsA9HoAfPIAf/MAP+P8f8P8fgP84AABwAADgAABA'],
  ['R', 0.735, 'AQAABgAAfgAA/P8A/P8H/P8POPAfeAAfeAAfeAAecAAecAAOcAAP8AAP8MAH8P8D8P8B8A8A8B4A8DwA8HwA8HgA8PAAcOABcMADeMAHeIAPeAAfOAA+PAB8PACABAAA'],
  ['S', 0.654, '4P8B/v8f/v9///9//wD/PwB8PwA8PgAIPgAAPgAAfAAA/AAA+AMA8A8A4H8AwP8DAP4PAPgfAMA/AAA/AAA+AAB8AAB8EAB8HAB8HgB8PwB+fwB//v9//v8//P8f8P8B'],
  ['T', 0.870, 'AQAABgCAHgDw/sd//P9/8P8/gP8HADwAADwAADwAADwAADwAADwAADgAADgAADgAADgAADgAADgAADgAADgAADgAADgAADgAADgAADgAADwAADwAADwAADwAADwAADwA'],
  ['V', 1.071, 'AQAAAgCADgBwHAA4HAA4OAAcOAAccAAMcAAOYAAO4AAH4AAHwAADwIEDwIEDgIEBgIMBgMMBAMMBAMcAAMcAAOcAAOYAAG4AAG4AAH4AADwAADwAADwAADwAABgAABgA'],
  ['W', 1.582, 'AQAABgDABgBgBABgDBgwCBgwGBgYGBgYEBgYMDgIMDgMMDwMYDwEYCwGYCwGYCQGQGQGQGQCwGYCwGYDwEYDwEYDwEIDwMIDgMMDgIMDgIMBgIEBgIEBgAEBgAABgAAB'],
  ['X', 0.861, 'AQAADgCAPAB4OAA8eAAe8AAe4AEPwIEHwIMDgMcDAMcBAO8BAO4AAHwAAHwAADgAAHwAAHwAAP4AAO4AAOcBAMcBgMMDgIMHwAEH4AEP4AAecAAeeAA8OAB4HADAAgAA'],
  ['Y', 0.999, 'AQAABgCAHABwPAA4OAA8cAAc8AAO4AAP4AEHwIEHwIMDgMMBAMcBAOcAAO4AAG4AAHwAADwAADgAADgAADgAADgAADgAADgAADgAADgAADgAADgAADgAADgAADwAADwA'],
  ['Z', 0.755, 'AQAADgBg/gF//v9/+P8/wP8fAAAeAAAPAIAHAMADAMADAOABAPAAAHAAAHgAADwAABwAAB4AAA8AgAcAgAcAwAMA4AEA4AEA8AAAeAAAuP8H/P8//v8//gE/DgBgAQAA'],
];

interface DecodedTemplate {
  char: string;
  aspectRatio: number;
  bits: Uint8Array;
}

let decodedTemplatesCache: DecodedTemplate[] | null = null;

function decodeBase64Bytes(b64: string): Uint8Array {
  if (typeof atob === 'function') {
    const bin = atob(b64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return arr;
  }
  // Node / test environment fallback
  const buf = Buffer.from(b64, 'base64');
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

function getDecodedTemplates(): DecodedTemplate[] {
  if (decodedTemplatesCache) return decodedTemplatesCache;
  decodedTemplatesCache = GDT_FONT_TEMPLATES_RAW.map(([char, aspectRatio, b64]) => {
    const bytes = decodeBase64Bytes(b64);
    const bits = new Uint8Array(GRID_BITS);
    for (let k = 0; k < GRID_BITS; k++) {
      bits[k] = (bytes[k >> 3] >> (k & 7)) & 1;
    }
    return { char, aspectRatio, bits };
  });
  return decodedTemplatesCache;
}

let cachedWorkerPromise: Promise<Worker> | null = null;
const OCR_WORKER_TIMEOUT_MS = 6000;
const AI_VISION_CAPTCHA_TIMEOUT_MS = 7000;

function raceWithTimeoutAndSignal<T>(
  promise: Promise<T>,
  timeoutMs: number,
  signal?: AbortSignal,
  timeoutMessage = 'Quá thời gian chờ nhận diện Captcha.'
): Promise<T> {
  if (signal?.aborted) {
    return Promise.reject(new Error('Đã hủy nhận diện Captcha.'));
  }
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
      fn();
    };
    const onAbort = () => finish(() => reject(new Error('Đã hủy nhận diện Captcha.')));
    const timer = window.setTimeout(
      () => finish(() => reject(new Error(timeoutMessage))),
      timeoutMs
    );
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }
    promise.then(
      (val) => finish(() => resolve(val)),
      (err) => finish(() => reject(err))
    );
  });
}

async function getOcrWorker(signal?: AbortSignal): Promise<Worker> {
  if (signal?.aborted) {
    throw new Error('Đã hủy nhận diện Captcha.');
  }
  if (!cachedWorkerPromise) {
    cachedWorkerPromise = (async () => {
      const worker = await createWorker('eng');
      await worker.setParameters({
        tessedit_char_whitelist: 'ABCDEFGHJKMNPQRSTVWXYZ2345678901ILOU',
        tessedit_pageseg_mode: PSM.SINGLE_LINE,
        user_defined_dpi: '300',
      });
      return worker;
    })();
  }
  try {
    return await raceWithTimeoutAndSignal(
      cachedWorkerPromise,
      OCR_WORKER_TIMEOUT_MS,
      signal,
      'Tải bộ nhận diện OCR cục bộ quá thời gian chờ.'
    );
  } catch (err) {
    cachedWorkerPromise = null;
    throw err;
  }
}

/**
 * Samples an SVG path `d` attribute into closed polygons (supporting M/m, L/l, H/h, V/v, Q/q, C/c, Z/z).
 */
function sampleSvgSubpaths(d: string): Polygon[] {
  const tokens = d.match(/[A-Za-z]|-?\d*\.?\d+(?:e[-+]?\d+)?/g);
  if (!tokens || tokens.length < 3) return [];

  const polys: Polygon[] = [];
  let cur: Polygon = [];
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  let cmd = '';
  let i = 0;

  const isLetter = (tk: string) => /^[A-Za-z]$/.test(tk);

  while (i < tokens.length) {
    const tk = tokens[i];
    if (isLetter(tk)) {
      cmd = tk;
      i++;
      if (cmd === 'Z' || cmd === 'z') {
        if (cur.length > 0) {
          cur.push([sx, sy]);
          polys.push(cur);
          cur = [];
        }
        cx = sx;
        cy = sy;
      }
      continue;
    }

    if (cmd === 'M' || cmd === 'm') {
      if (cur.length > 0) {
        polys.push(cur);
      }
      const nx = Number(tokens[i]);
      const ny = Number(tokens[i + 1]);
      if (cmd === 'm') {
        cx += nx;
        cy += ny;
      } else {
        cx = nx;
        cy = ny;
      }
      sx = cx;
      sy = cy;
      cur = [[cx, cy]];
      i += 2;
      cmd = cmd === 'm' ? 'l' : 'L';
    } else if (cmd === 'L' || cmd === 'l') {
      const nx = Number(tokens[i]);
      const ny = Number(tokens[i + 1]);
      cx = cmd === 'l' ? cx + nx : nx;
      cy = cmd === 'l' ? cy + ny : ny;
      cur.push([cx, cy]);
      i += 2;
    } else if (cmd === 'H' || cmd === 'h') {
      const nx = Number(tokens[i]);
      cx = cmd === 'h' ? cx + nx : nx;
      cur.push([cx, cy]);
      i += 1;
    } else if (cmd === 'V' || cmd === 'v') {
      const ny = Number(tokens[i]);
      cy = cmd === 'v' ? cy + ny : ny;
      cur.push([cx, cy]);
      i += 1;
    } else if (cmd === 'Q' || cmd === 'q') {
      const x1 = cmd === 'q' ? cx + Number(tokens[i]) : Number(tokens[i]);
      const y1 = cmd === 'q' ? cy + Number(tokens[i + 1]) : Number(tokens[i + 1]);
      const x2 = cmd === 'q' ? cx + Number(tokens[i + 2]) : Number(tokens[i + 2]);
      const y2 = cmd === 'q' ? cy + Number(tokens[i + 3]) : Number(tokens[i + 3]);
      for (let step = 1; step <= 6; step++) {
        const t = step / 6;
        const mt = 1 - t;
        cur.push([
          mt * mt * cx + 2 * mt * t * x1 + t * t * x2,
          mt * mt * cy + 2 * mt * t * y1 + t * t * y2,
        ]);
      }
      cx = x2;
      cy = y2;
      i += 4;
    } else if (cmd === 'C' || cmd === 'c') {
      const x1 = cmd === 'c' ? cx + Number(tokens[i]) : Number(tokens[i]);
      const y1 = cmd === 'c' ? cy + Number(tokens[i + 1]) : Number(tokens[i + 1]);
      const x2 = cmd === 'c' ? cx + Number(tokens[i + 2]) : Number(tokens[i + 2]);
      const y2 = cmd === 'c' ? cy + Number(tokens[i + 3]) : Number(tokens[i + 3]);
      const x3 = cmd === 'c' ? cx + Number(tokens[i + 4]) : Number(tokens[i + 4]);
      const y3 = cmd === 'c' ? cy + Number(tokens[i + 5]) : Number(tokens[i + 5]);
      for (let step = 1; step <= 8; step++) {
        const t = step / 8;
        const mt = 1 - t;
        cur.push([
          mt * mt * mt * cx + 3 * mt * mt * t * x1 + 3 * mt * t * t * x2 + t * t * t * x3,
          mt * mt * mt * cy + 3 * mt * mt * t * y1 + 3 * mt * t * t * y2 + t * t * t * y3,
        ]);
      }
      cx = x3;
      cy = y3;
      i += 6;
    } else {
      i += 1;
    }
  }

  if (cur.length > 0) {
    polys.push(cur);
  }
  return polys;
}

function signedPolygonArea(poly: Polygon): number {
  let a = 0;
  for (let i = 0; i < poly.length - 1; i++) {
    a += poly[i][0] * poly[i + 1][1] - poly[i + 1][0] * poly[i][1];
  }
  return a * 0.5;
}

function computePolysBounds(polys: Polygon[]): Bounds | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const poly of polys) {
    for (const [x, y] of poly) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (!Number.isFinite(minX) || !Number.isFinite(minY)) return null;
  return { minX, minY, maxX, maxY };
}

/**
 * Strips the hollow outline and 3D drop shadow from a GDT comic-font SVG glyph,
 * leaving ONLY the crisp solid front face (largest positive-area contour) plus
 * its strictly enclosed interior holes (negative-area contours inside the front face).
 */
function extractSolidFrontFace(polys: Polygon[]): { solidPolys: Polygon[]; bounds: Bounds } | null {
  if (polys.length === 0) return null;
  const scored: { area: number; bounds: Bounds; poly: Polygon }[] = [];
  for (const poly of polys) {
    if (poly.length < 3) continue;
    const bb = computePolysBounds([poly]);
    if (!bb) continue;
    scored.push({ area: signedPolygonArea(poly), bounds: bb, poly });
  }

  const positive = scored.filter((s) => s.area > 5.0);
  if (positive.length === 0) {
    const fallbackBounds = computePolysBounds(polys);
    return fallbackBounds ? { solidPolys: polys, bounds: fallbackBounds } : null;
  }

  positive.sort((a, b) => b.area - a.area);
  const face = positive[0];
  const { minX: fx0, minY: fy0, maxX: fx1, maxY: fy1 } = face.bounds;
  const keep: Polygon[] = [face.poly];

  for (const item of scored) {
    if (
      item.area < -2.0 &&
      item.bounds.minX >= fx0 - 0.6 &&
      item.bounds.minY >= fy0 - 0.6 &&
      item.bounds.maxX <= fx1 + 0.6 &&
      item.bounds.maxY <= fy1 + 0.6
    ) {
      keep.push(item.poly);
    }
  }

  return { solidPolys: keep, bounds: face.bounds };
}

interface ParsedSvgPath {
  fill: string;
  stroke: string;
  d: string;
}

function extractFillFromStyle(styleAttr: string): string {
  const m = /\bfill\s*:\s*([^;]+)/i.exec(styleAttr);
  return m ? m[1].trim().toLowerCase() : '';
}

function extractStrokeFromStyle(styleAttr: string): string {
  const m = /\bstroke\s*:\s*([^;]+)/i.exec(styleAttr);
  return m ? m[1].trim().toLowerCase() : '';
}

function parseSvgPathsViaRegex(rawSvg: string): ParsedSvgPath[] {
  const results: ParsedSvgPath[] = [];
  const pathRe = /<path\s+([^>]+?)\/?\s*>/gi;
  let m: RegExpExecArray | null;
  while ((m = pathRe.exec(rawSvg)) !== null) {
    const attrs = m[1];
    const fillMatch = /\bfill\s*=\s*["']([^"']+)["']/i.exec(attrs);
    const strokeMatch = /\bstroke\s*=\s*["']([^"']+)["']/i.exec(attrs);
    const styleMatch = /\bstyle\s*=\s*["']([^"']+)["']/i.exec(attrs);
    const dMatch = /\bd\s*=\s*["']([^"']+)["']/i.exec(attrs);
    const styleStr = styleMatch?.[1] || '';
    results.push({
      fill: (fillMatch?.[1] || extractFillFromStyle(styleStr)).trim().toLowerCase(),
      stroke: (strokeMatch?.[1] || extractStrokeFromStyle(styleStr)).trim().toLowerCase(),
      d: (dMatch?.[1] || '').trim(),
    });
  }
  return results;
}

function parseSvgPaths(rawSvg: string): ParsedSvgPath[] {
  if (typeof DOMParser !== 'undefined') {
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(rawSvg, 'image/svg+xml');
      const hasError = doc.getElementsByTagName('parsererror').length > 0;
      if (!hasError) {
        const nodes = Array.from(doc.getElementsByTagName('path'));
        if (nodes.length > 0) {
          const parsed = nodes.map((el) => {
            const styleStr = el.getAttribute('style') || '';
            return {
              fill: (el.getAttribute('fill') || extractFillFromStyle(styleStr)).trim().toLowerCase(),
              stroke: (el.getAttribute('stroke') || extractStrokeFromStyle(styleStr)).trim().toLowerCase(),
              d: (el.getAttribute('d') || '').trim(),
            };
          });
          if (parsed.some((p) => p.d.length >= 30)) {
            return parsed;
          }
        }
      }
    } catch {
      // Fall through to regex parser
    }
  }

  return parseSvgPathsViaRegex(rawSvg);
}

function decodeSvgFromDataUrl(imageDataUrl: string): string | undefined {
  if (!/^data:image\/svg\+xml/i.test(imageDataUrl)) return undefined;
  const commaIdx = imageDataUrl.indexOf(',');
  if (commaIdx === -1) return undefined;
  const meta = imageDataUrl.slice(0, commaIdx).toLowerCase();
  const payload = imageDataUrl.slice(commaIdx + 1);
  try {
    if (meta.includes(';base64')) {
      const bytes = decodeBase64Bytes(payload);
      if (typeof TextDecoder !== 'undefined') {
        return new TextDecoder('utf-8').decode(bytes);
      }
      return Array.from(bytes, (b) => String.fromCharCode(b)).join('');
    }
    return decodeURIComponent(payload);
  } catch {
    return undefined;
  }
}

/**
 * Extracts only the real character glyphs from GDT's SVG captcha, strips noise strokes
 * and 3D drop shadows, and sorts strictly left-to-right by horizontal center.
 */
function extractSolidGlyphsFromSvg(rawSvg: string): ExtractedSolidGlyph[] {
  const paths = parseSvgPaths(rawSvg);
  const glyphs: ExtractedSolidGlyph[] = [];

  for (const p of paths) {
    if (!p.d || p.d.length < 30) continue;
    if (p.fill === 'none' || p.fill === 'transparent') continue;
    // Skip stroke-only noise paths that omit fill or have transparent fill
    if (!p.fill && p.stroke && p.stroke !== 'none') continue;

    const subpaths = sampleSvgSubpaths(p.d);
    const solid = extractSolidFrontFace(subpaths);
    if (!solid) continue;

    const width = solid.bounds.maxX - solid.bounds.minX;
    const height = solid.bounds.maxY - solid.bounds.minY;
    if (width < 3 || height < 8 || width > 80) continue;

    glyphs.push({
      solidPolys: solid.solidPolys,
      bounds: solid.bounds,
      centerX: (solid.bounds.minX + solid.bounds.maxX) * 0.5,
      aspectRatio: width / Math.max(1e-3, height),
      rawD: p.d,
    });
  }

  glyphs.sort((a, b) => a.centerX - b.centerX || a.bounds.minX - b.bounds.minX);
  return glyphs;
}

/**
 * Pure-JS scanline even-odd rasterizer mapping a solid glyph onto a normalized 24x32 binary grid.
 * Identical across every browser/OS with zero canvas antialiasing drift.
 */
function rasterizeSolidGlyphToGrid(glyph: ExtractedSolidGlyph): Uint8Array {
  const { minX, minY, maxX, maxY } = glyph.bounds;
  const w = Math.max(1e-3, maxX - minX);
  const h = Math.max(1e-3, maxY - minY);

  const edges: [number, number, number, number][] = [];
  for (const poly of glyph.solidPolys) {
    for (let j = 0; j < poly.length - 1; j++) {
      const ax = ((poly[j][0] - minX) / w) * GRID_W;
      const ay = ((poly[j][1] - minY) / h) * GRID_H;
      const bx = ((poly[j + 1][0] - minX) / w) * GRID_W;
      const by = ((poly[j + 1][1] - minY) / h) * GRID_H;
      if (Math.abs(by - ay) < 1e-6) continue;
      if (ay < by) {
        edges.push([ay, by, ax, bx]);
      } else {
        edges.push([by, ay, bx, ax]);
      }
    }
  }

  const bits = new Uint8Array(GRID_BITS);
  const xs: number[] = [];

  for (let y = 0; y < GRID_H; y++) {
    const yy = y + 0.5;
    xs.length = 0;
    for (let e = 0; e < edges.length; e++) {
      const [ay, by, ax, bx] = edges[e];
      if (ay <= yy && yy < by) {
        xs.push(ax + ((yy - ay) * (bx - ax)) / (by - ay));
      }
    }
    if (xs.length < 2) continue;
    xs.sort((a, b) => a - b);
    const rowOff = y * GRID_W;
    for (let k = 0; k < xs.length - 1; k += 2) {
      const ix0 = Math.max(0, Math.min(GRID_W, Math.round(xs[k])));
      const ix1 = Math.max(0, Math.min(GRID_W, Math.round(xs[k + 1])));
      for (let px = ix0; px < ix1; px++) {
        bits[rowOff + px] = 1;
      }
    }
  }

  return bits;
}

function computeShiftedIoU(bits: Uint8Array, tplBits: Uint8Array, dx: number, dy: number): number {
  let inter = 0;
  let union = 0;
  for (let y = 0; y < GRID_H; y++) {
    const sy = y + dy;
    const rowOff = y * GRID_W;
    const srcOff = sy * GRID_W;
    const inY = sy >= 0 && sy < GRID_H;
    for (let x = 0; x < GRID_W; x++) {
      const sx = x + dx;
      const a = inY && sx >= 0 && sx < GRID_W ? bits[srcOff + sx] : 0;
      const b = tplBits[rowOff + x];
      if (a & b) {
        inter++;
        union++;
      } else if (a | b) {
        union++;
      }
    }
  }
  return union > 0 ? inter / union : 0;
}

function matchGlyphToTemplates(glyph: ExtractedSolidGlyph): {
  char: string;
  score: number;
  margin: number;
} {
  const bits = rasterizeSolidGlyphToGrid(glyph);
  const templates = getDecodedTemplates();

  const evaluate = (allowShift: boolean) => {
    let bestChar = '';
    let bestScore = -1;
    let secondScore = -1;

    for (let t = 0; t < templates.length; t++) {
      const tpl = templates[t];
      const tb = tpl.bits;
      let bestIou = computeShiftedIoU(bits, tb, 0, 0);
      if (allowShift) {
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            const shifted = computeShiftedIoU(bits, tb, dx, dy);
            if (shifted > bestIou) bestIou = shifted;
          }
        }
      }
      const arDiff = Math.abs(glyph.aspectRatio - tpl.aspectRatio);
      const arPenalty = arDiff > 0.12 ? (arDiff - 0.12) * 0.25 : 0;
      const score = bestIou - arPenalty;

      if (score > bestScore) {
        secondScore = bestScore;
        bestScore = score;
        bestChar = tpl.char;
      } else if (score > secondScore) {
        secondScore = score;
      }
    }

    return {
      char: bestChar,
      score: Math.max(0, bestScore),
      margin: Math.max(0, bestScore - Math.max(0, secondScore)),
    };
  };

  const direct = evaluate(false);
  if (direct.score >= 0.85 && direct.margin >= 0.1) {
    return direct;
  }
  const shifted = evaluate(true);
  return shifted.score > direct.score ? shifted : direct;
}

/**
 * Renders a single solid front-face glyph (no hollow outline, no 3D drop shadow) onto a clean canvas
 * for high-accuracy Tesseract.js fallback whenever a glyph is unfamiliar to the template matcher.
 */
function renderSolidGlyphCanvas(glyph: ExtractedSolidGlyph, scale = 3.8): HTMLCanvasElement {
  const pad = 20;
  const { minX, minY, maxX, maxY } = glyph.bounds;
  const w = Math.max(10, maxX - minX);
  const h = Math.max(10, maxY - minY);
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(w * scale + pad * 2);
  canvas.height = Math.ceil(h * scale + pad * 2);

  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.save();
  ctx.beginPath();
  for (const poly of glyph.solidPolys) {
    if (poly.length < 2) continue;
    ctx.moveTo(pad + (poly[0][0] - minX) * scale, pad + (poly[0][1] - minY) * scale);
    for (let i = 1; i < poly.length; i++) {
      ctx.lineTo(pad + (poly[i][0] - minX) * scale, pad + (poly[i][1] - minY) * scale);
    }
    ctx.closePath();
  }
  ctx.fillStyle = '#000000';
  ctx.fill('evenodd');
  ctx.restore();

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
 * Calls the 3-tier AI Vision pipeline (Workers AI -> Groq -> Gemini) to read a GDT captcha image.
 * Converts SVG/raster dataURL into a crisp white-background PNG first so all Vision models read it accurately.
 */
export async function solveCaptchaWithAiVision(
  imageDataUrl: string,
  workerBaseUrl?: string,
  signal?: AbortSignal
): Promise<CaptchaSolveResult | null> {
  if (typeof document === 'undefined' || !imageDataUrl || signal?.aborted) return null;
  if (!getAiClientPermissionHint().aiAllowed) return null;
  try {
    const canvas = await raceWithTimeoutAndSignal(
      renderImageUrlToCanvas(imageDataUrl),
      3000,
      signal
    );
    if (signal?.aborted) return null;
    const pngDataUrl = canvas.toDataURL('image/png');
    const res = await invokeAi3Tier({
      prompt:
        'Đọc chính xác mã Captcha gồm 6 ký tự (chữ in hoa A-Z và chữ số 0-9) trong ảnh này. Chỉ trả về đúng 6 ký tự viết liền, không thêm giải thích hay ký tự khác.',
      imageBase64: pngDataUrl,
      imageMimeType: 'image/png',
      cleanMode: 'captcha',
      temperature: 0,
      maxTokens: 32,
      bypassCache: true,
      workerBaseUrl,
      timeoutMs: AI_VISION_CAPTCHA_TIMEOUT_MS,
      signal,
    });
    if (!res.ok || !res.text) return null;
    const code = sanitizeCaptchaChars(res.text);
    if (code.length < 4 || code.length > 8) return null;
    return {
      code: code.slice(0, 6),
      confidence: code.length === 6 ? 92 : 70,
      glyphCount: code.length,
      method: 'AI_VISION',
      aiProvider: res.providerUsed,
    };
  } catch {
    return null;
  }
}

/**
 * Solves GDT's SVG captcha locally inside the browser using a fast 3-tier pipeline:
 * 1. Strips SVG noise strokes, hollow outlines, and 3D drop shadows to recover crisp solid front faces,
 *    then matches directly against GDT's 30-character consensus templates (< 1ms, ~99% accuracy, works offline).
 * 2. Falls back to bounded-timeout Tesseract.js OCR (max 6s) for any unfamiliar glyph or non-SVG raster image.
 * 3. Falls back to bounded-timeout 3-Tier AI Vision (max 7s, cancellable via AbortSignal) only when local matching
 *    is uncertain/incomplete or when retry requests AI verification on non-trivial captchas.
 */
export async function solveGdtCaptcha(params: {
  rawSvg?: string;
  imageDataUrl: string;
  allowAiFallback?: boolean;
  forceAiVision?: boolean;
  workerBaseUrl?: string;
  signal?: AbortSignal;
}): Promise<CaptchaSolveResult> {
  if (params.signal?.aborted) {
    return { code: '', confidence: 0, glyphCount: 0, method: 'GDT_TEMPLATE' };
  }

  let localResult: CaptchaSolveResult | null = null;
  const effectiveSvg = params.rawSvg?.trim() || decodeSvgFromDataUrl(params.imageDataUrl);
  if (effectiveSvg) {
    const glyphs = extractSolidGlyphsFromSvg(effectiveSvg);
    if (glyphs.length > 0) {
      const matches = glyphs.map((g) => matchGlyphToTemplates(g));
      const allHighConfidence = matches.every(
        (m) => m.char && m.score >= TEMPLATE_ACCEPT_SCORE && m.margin >= TEMPLATE_MIN_MARGIN
      );

      if (allHighConfidence) {
        const avgScore = matches.reduce((s, m) => s + m.score, 0) / matches.length;
        localResult = {
          code: matches.map((m) => m.char).join(''),
          confidence: Math.min(99, Math.round(avgScore * 100)),
          glyphCount: glyphs.length,
          method: 'GDT_TEMPLATE',
        };
      } else if (typeof document !== 'undefined' && !params.signal?.aborted) {
        // Hybrid fallback: keep high-confidence template chars, only OCR unfamiliar glyphs (bounded timeout)
        try {
          const worker = await getOcrWorker(params.signal);
          await raceWithTimeoutAndSignal(
            worker.setParameters({
              tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789',
              tessedit_pageseg_mode: PSM.SINGLE_CHAR,
            }),
            2000,
            params.signal
          );
          const chars: string[] = [];
          let confSum = 0;
          for (let i = 0; i < glyphs.length; i++) {
            if (params.signal?.aborted) break;
            const m = matches[i];
            if (m.char && m.score >= TEMPLATE_ACCEPT_SCORE && m.margin >= TEMPLATE_MIN_MARGIN) {
              chars.push(m.char);
              confSum += Math.min(99, m.score * 100);
            } else {
              const canvas = renderSolidGlyphCanvas(glyphs[i], 3.8);
              const ocrRes = await raceWithTimeoutAndSignal(
                worker.recognize(canvas),
                3500,
                params.signal
              );
              const cleaned = sanitizeCaptchaChars(ocrRes.data.text || '');
              const ocrChar = cleaned.charAt(0);
              if (ocrChar) {
                chars.push(ocrChar);
                confSum += ocrRes.data.confidence || 0;
              } else {
                chars.push(m.char || '');
                confSum += Math.round(m.score * 100);
              }
            }
          }
          if (chars.length === glyphs.length) {
            localResult = {
              code: chars.join(''),
              confidence: Math.round(confSum / Math.max(1, glyphs.length)),
              glyphCount: glyphs.length,
              method: 'HYBRID_OCR',
            };
          }
        } catch {
          // If OCR worker cannot load or times out, fall through to best template match / AI Vision
        }
      }

      if (!localResult) {
        const avgFallbackScore = matches.reduce((s, m) => s + m.score, 0) / matches.length;
        localResult = {
          code: matches.map((m) => m.char).join(''),
          confidence: Math.round(avgFallbackScore * 100),
          glyphCount: glyphs.length,
          method: 'GDT_TEMPLATE',
        };
      }
    }
  }

  // Fast path: if local SVG template got a high-confidence 6-char match (< 1ms) and AI wasn't forced on low confidence, return immediately
  if (
    localResult &&
    localResult.method === 'GDT_TEMPLATE' &&
    localResult.code.length === 6 &&
    localResult.confidence >= (params.forceAiVision ? 90 : 78)
  ) {
    return localResult;
  }

  if (params.signal?.aborted) {
    return localResult || { code: '', confidence: 0, glyphCount: 0, method: 'GDT_TEMPLATE' };
  }

  // Fallback for non-SVG raster captchas
  if (!localResult) {
    try {
      const worker = await getOcrWorker(params.signal);
      const fallbackCanvas = await raceWithTimeoutAndSignal(
        renderImageUrlToCanvas(params.imageDataUrl),
        3000,
        params.signal
      );
      await raceWithTimeoutAndSignal(
        worker.setParameters({
          tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789',
          tessedit_pageseg_mode: PSM.SINGLE_LINE,
        }),
        2000,
        params.signal
      );
      const res = await raceWithTimeoutAndSignal(
        worker.recognize(fallbackCanvas),
        5000,
        params.signal
      );
      localResult = {
        code: sanitizeCaptchaChars(res.data.text || ''),
        confidence: Math.round(res.data.confidence || 0),
        glyphCount: 6,
        method: 'OCR_FALLBACK',
      };
    } catch {
      localResult = {
        code: '',
        confidence: 0,
        glyphCount: 0,
        method: 'OCR_FALLBACK',
      };
    }
  }

  // Tier 3 AI Vision bounded fallback when local matching is uncertain/incomplete or retry requests AI verification
  const needsAiFallback =
    !params.signal?.aborted &&
    params.allowAiFallback !== false &&
    (params.forceAiVision ||
      !localResult.code ||
      localResult.code.length !== 6 ||
      localResult.confidence < 78);

  if (needsAiFallback) {
    const aiRes = await solveCaptchaWithAiVision(
      params.imageDataUrl,
      params.workerBaseUrl,
      params.signal
    );
    if (aiRes && aiRes.code.length === 6) {
      return aiRes;
    }
  }

  return localResult;
}
