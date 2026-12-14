import { UiAppearanceSettings } from '../types/inventory';

export const DEFAULT_UI_APPEARANCE: UiAppearanceSettings = {
  bgColor: '#f8fafc',
  fontFamily: 'PUBLIC_SANS',
  fontSizePx: 14,
  brandName: 'Quản Lý Doanh Nghiệp',
};

export const UI_APPEARANCE_STORAGE_KEY = 'qldn_ui_appearance';

export const UI_BG_PRESETS: { label: string; color: string }[] = [
  { label: 'Trắng xám chuẩn', color: '#f8fafc' },
  { label: 'Kem ấm giấy sổ', color: '#faf8f5' },
  { label: 'Xanh băng nhẹ', color: '#f0f7ff' },
  { label: 'Xanh ngọc dịu', color: '#f2fbf7' },
  { label: 'Ghi sáng dịu mắt', color: '#f1f5f9' },
  { label: 'Trắng tinh khiết', color: '#ffffff' },
];

export const UI_FONT_OPTIONS: {
  value: UiAppearanceSettings['fontFamily'];
  label: string;
  cssFamily: string;
}[] = [
  {
    value: 'PUBLIC_SANS',
    label: 'Public Sans (Mặc định)',
    cssFamily: '"Public Sans", -apple-system, BlinkMacSystemFont, sans-serif',
  },
  {
    value: 'INTER',
    label: 'Inter (Hiện đại, sắc nét)',
    cssFamily: '"Inter", -apple-system, BlinkMacSystemFont, sans-serif',
  },
  {
    value: 'BE_VIETNAM',
    label: 'Be Vietnam Pro (Chuẩn tiếng Việt)',
    cssFamily: '"Be Vietnam Pro", -apple-system, BlinkMacSystemFont, sans-serif',
  },
  {
    value: 'ROBOTO',
    label: 'Roboto (Quen thuộc, dễ đọc)',
    cssFamily: '"Roboto", -apple-system, BlinkMacSystemFont, sans-serif',
  },
  {
    value: 'SYSTEM',
    label: 'Font hệ thống (Windows / macOS)',
    cssFamily: 'system-ui, -apple-system, "Segoe UI", sans-serif',
  },
];

const ALLOWED_FONTS = new Set<UiAppearanceSettings['fontFamily']>(
  UI_FONT_OPTIONS.map((f) => f.value)
);

const SAFE_HEX_RE = /^#[0-9a-fA-F]{6}$/;
const SAFE_DATA_IMAGE_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;

export function sanitizeUiAppearance(raw: unknown): UiAppearanceSettings {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_UI_APPEARANCE };
  }
  const obj = raw as Record<string, unknown>;
  const bgColor =
    typeof obj.bgColor === 'string' && SAFE_HEX_RE.test(obj.bgColor.trim())
      ? obj.bgColor.trim().toLowerCase()
      : DEFAULT_UI_APPEARANCE.bgColor;

  const fontFamily =
    typeof obj.fontFamily === 'string' &&
    ALLOWED_FONTS.has(obj.fontFamily as UiAppearanceSettings['fontFamily'])
      ? (obj.fontFamily as UiAppearanceSettings['fontFamily'])
      : DEFAULT_UI_APPEARANCE.fontFamily;

  const rawSize = typeof obj.fontSizePx === 'number' ? obj.fontSizePx : Number(obj.fontSizePx);
  const fontSizePx = Number.isFinite(rawSize)
    ? Math.max(12, Math.min(16, Math.round(rawSize)))
    : DEFAULT_UI_APPEARANCE.fontSizePx;

  const brandName =
    typeof obj.brandName === 'string' && obj.brandName.trim()
      ? obj.brandName.trim().slice(0, 60)
      : DEFAULT_UI_APPEARANCE.brandName;

  const logoDataUrl =
    typeof obj.logoDataUrl === 'string' &&
    obj.logoDataUrl.length < 400_000 &&
    SAFE_DATA_IMAGE_RE.test(obj.logoDataUrl)
      ? obj.logoDataUrl
      : undefined;

  const iconDataUrl =
    typeof obj.iconDataUrl === 'string' &&
    obj.iconDataUrl.length < 150_000 &&
    SAFE_DATA_IMAGE_RE.test(obj.iconDataUrl)
      ? obj.iconDataUrl
      : undefined;

  return {
    bgColor,
    fontFamily,
    fontSizePx,
    brandName,
    ...(logoDataUrl ? { logoDataUrl } : {}),
    ...(iconDataUrl ? { iconDataUrl } : {}),
  };
}

export function applyUiAppearanceToDocument(settings: UiAppearanceSettings): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const fontDef =
    UI_FONT_OPTIONS.find((f) => f.value === settings.fontFamily) ?? UI_FONT_OPTIONS[0];

  root.style.setProperty('--app-bg', settings.bgColor);
  root.style.setProperty('--app-font-sans', fontDef.cssFamily);
  root.style.setProperty('--app-font-size', `${settings.fontSizePx}px`);

  // Update browser tab icon when user uploads custom icon
  const faviconUrl = settings.iconDataUrl || './favicon.svg';
  const existingLink = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (existingLink) {
    existingLink.href = faviconUrl;
    existingLink.type = settings.iconDataUrl ? 'image/png' : 'image/svg+xml';
  }
}

export function loadCachedUiAppearance(): UiAppearanceSettings {
  try {
    const raw = window.localStorage.getItem(UI_APPEARANCE_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_UI_APPEARANCE };
    return sanitizeUiAppearance(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_UI_APPEARANCE };
  }
}

export function saveCachedUiAppearance(settings: UiAppearanceSettings): void {
  try {
    window.localStorage.setItem(UI_APPEARANCE_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // ignore quota errors
  }
}

const ALLOWED_IMAGE_MIME = new Set(['image/png', 'image/jpeg', 'image/webp']);
const MAX_UPLOAD_BYTES = 2 * 1024 * 1024; // 2 MB

/**
 * Validates and re-encodes an uploaded logo/icon via an offscreen canvas to PNG.
 * Strictly blocks SVG/HTML and strips metadata/embedded payloads.
 */
export async function sanitizeImageFileToDataUrl(
  file: File,
  maxWidth: number,
  maxHeight: number
): Promise<string> {
  if (!ALLOWED_IMAGE_MIME.has(file.type)) {
    throw new Error('Chỉ hỗ trợ ảnh định dạng PNG, JPG hoặc WebP (không dùng file SVG).');
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new Error('Dung lượng ảnh vượt quá 2 MB. Vui lòng chọn ảnh nhẹ hơn.');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Không thể đọc dữ liệu hình ảnh. Vui lòng thử ảnh khác.'));
      el.src = objectUrl;
    });

    const scale = Math.min(1, maxWidth / (img.naturalWidth || 1), maxHeight / (img.naturalHeight || 1));
    const targetW = Math.max(1, Math.round((img.naturalWidth || maxWidth) * scale));
    const targetH = Math.max(1, Math.round((img.naturalHeight || maxHeight) * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Trình duyệt không hỗ trợ xử lý ảnh.');
    }
    ctx.clearRect(0, 0, targetW, targetH);
    ctx.drawImage(img, 0, 0, targetW, targetH);

    return canvas.toDataURL('image/png');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
