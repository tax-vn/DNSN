import Decimal from 'decimal.js';

Decimal.set({
  precision: 28,
  rounding: Decimal.ROUND_HALF_UP,
});

export type DecimalInput = Decimal | string | number | null | undefined;

export function D(value: DecimalInput): Decimal {
  if (value instanceof Decimal) return value;
  if (value === null || value === undefined || value === '') return new Decimal(0);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return new Decimal(0);
    return new Decimal(value.toString());
  }
  const trimmed = String(value).trim();
  if (!trimmed) return new Decimal(0);
  try {
    return new Decimal(trimmed);
  } catch {
    return new Decimal(0);
  }
}

export function add(a: DecimalInput, b: DecimalInput): Decimal {
  return D(a).plus(D(b));
}

export function sub(a: DecimalInput, b: DecimalInput): Decimal {
  return D(a).minus(D(b));
}

export function mul(a: DecimalInput, b: DecimalInput): Decimal {
  return D(a).times(D(b));
}

export function div(a: DecimalInput, b: DecimalInput): Decimal {
  const denom = D(b);
  if (denom.isZero()) return new Decimal(0);
  return D(a).dividedBy(denom);
}

export function roundVND(val: DecimalInput): Decimal {
  return D(val).toDecimalPlaces(0, Decimal.ROUND_HALF_UP);
}

export function roundQty(val: DecimalInput, places = 4): Decimal {
  return D(val).toDecimalPlaces(places, Decimal.ROUND_HALF_UP);
}

export function toStr(val: DecimalInput, places?: number): string {
  const d = D(val);
  if (d.isZero()) return '0';
  if (places !== undefined) {
    return d.toDecimalPlaces(places, Decimal.ROUND_HALF_UP).toFixed();
  }
  return d.toFixed();
}

export function isNeg(val: DecimalInput): boolean {
  return D(val).isNegative();
}

export function isPos(val: DecimalInput): boolean {
  return D(val).isPositive() && !D(val).isZero();
}

export function isZero(val: DecimalInput): boolean {
  return D(val).isZero();
}

export function cmp(a: DecimalInput, b: DecimalInput): number {
  return D(a).comparedTo(D(b));
}

/**
 * Parse Vietnamese / US formatted numeric strings cleanly into a Decimal string.
 * Returns { value: string, valid: boolean }.
 */
export function parseLocaleDecimal(raw: unknown): { value: string; valid: boolean } {
  if (raw === null || raw === undefined) {
    return { value: '0', valid: true };
  }
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return { value: '0', valid: false };
    return { value: new Decimal(raw.toString()).toFixed(), valid: true };
  }
  let s = String(raw).trim();
  if (!s || s === '-' || s === '—') {
    return { value: '0', valid: true };
  }

  // Handle accounting parentheses for negative numbers e.g. (120.000)
  let negative = false;
  if (s.startsWith('(') && s.endsWith(')')) {
    negative = true;
    s = s.slice(1, -1).trim();
  }

  // Remove currency symbols, percent signs, and whitespace
  s = s.replace(/[₫đVNDvnd%\s\u00A0]/g, '');

  if (s.startsWith('-')) {
    negative = !negative;
    s = s.slice(1);
  } else if (s.startsWith('+')) {
    s = s.slice(1);
  }

  if (!s) return { value: '0', valid: true };

  // Validate allowed characters
  if (!/^[0-9.,]+$/.test(s)) {
    return { value: '0', valid: false };
  }

  const hasDot = s.includes('.');
  const hasComma = s.includes(',');

  let normalized = s;
  if (hasDot && hasComma) {
    const lastDot = s.lastIndexOf('.');
    const lastComma = s.lastIndexOf(',');
    if (lastComma > lastDot) {
      // Vietnamese style: 1.234.567,89
      normalized = s.replace(/\./g, '').replace(',', '.');
    } else {
      // US style: 1,234,567.89
      normalized = s.replace(/,/g, '');
    }
  } else if (hasComma && !hasDot) {
    const parts = s.split(',');
    if (parts.length > 2) {
      // Multiple commas => thousands separators e.g. 1,234,567
      normalized = s.replace(/,/g, '');
    } else {
      const [intPart, decPart] = parts;
      // Single comma: e.g. 12,500 vs 1,5
      if (decPart.length === 3 && intPart.length >= 1 && intPart.length <= 3) {
        // Ambiguous in isolation; treat comma + 3 digits with integer >= 10 as thousands separator if integer != '0'
        // Wait: in Vietnamese Excel strings, 150,000 is usually US thousands, while 0,500 is decimal.
        normalized = intPart === '0' ? `${intPart}.${decPart}` : `${intPart}${decPart}`;
      } else {
        normalized = `${intPart}.${decPart}`;
      }
    }
  } else if (hasDot && !hasComma) {
    const parts = s.split('.');
    if (parts.length > 2) {
      // Multiple dots => Vietnamese thousands separators e.g. 181.805.370
      normalized = s.replace(/\./g, '');
    } else {
      const [intPart, decPart] = parts;
      // Single dot: e.g. 150.000 (Vietnamese thousands) vs 1.5 or 12.25 (standard decimal)
      if (decPart.length === 3 && intPart.length >= 2 && intPart !== '0') {
        normalized = `${intPart}${decPart}`;
      } else {
        normalized = s;
      }
    }
  }

  try {
    const d = new Decimal(normalized);
    const finalDec = negative ? d.negated() : d;
    return { value: finalDec.isZero() ? '0' : finalDec.toFixed(), valid: true };
  } catch {
    return { value: '0', valid: false };
  }
}

/**
 * Format integer VND with Vietnamese dot thousands separator: 181.805.370
 */
export function formatVND(value: DecimalInput): string {
  const d = roundVND(value);
  if (d.isZero()) return '0';
  const neg = d.isNegative();
  const absStr = d.abs().toFixed(0);
  const grouped = absStr.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return neg ? `-${grouped}` : grouped;
}

/**
 * Format decimal quantity/price using Vietnamese format (dot thousands, comma decimals)
 */
export function formatQty(value: DecimalInput, maxDecimals = 3): string {
  const d = D(value).toDecimalPlaces(maxDecimals, Decimal.ROUND_HALF_UP);
  if (d.isZero()) return '0';
  const neg = d.isNegative();
  const fixed = d.abs().toFixed(maxDecimals);
  const [intPart, rawDecPart = ''] = fixed.split('.');
  const decPart = rawDecPart.replace(/0+$/, '');
  const groupedInt = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const combined = decPart ? `${groupedInt},${decPart}` : groupedInt;
  return neg ? `-${combined}` : combined;
}

export function formatPercent(value: DecimalInput, decimals = 1): string {
  const d = D(value).toDecimalPlaces(decimals, Decimal.ROUND_HALF_UP);
  if (d.isZero()) return '0%';
  return `${d.toFixed(decimals).replace('.', ',')}%`;
}
