import JSZip from 'jszip';

export interface HrPlaceholderDef {
  token: string;
  label: string;
  group: 'CONG_TY' | 'HOP_DONG' | 'NGUOI_LAO_DONG' | 'LUONG' | 'PHU_LUC';
  isHtmlBlock?: boolean;
}

export const HR_CONTRACT_PLACEHOLDERS: HrPlaceholderDef[] = [
  // Công ty (Bên A)
  { token: '{{TEN_CONG_TY}}', label: 'Tên công ty (Bên A)', group: 'CONG_TY' },
  { token: '{{TEN_CONG_TY_IN_HOA}}', label: 'Tên công ty IN HOA', group: 'CONG_TY' },
  { token: '{{MST_CONG_TY}}', label: 'Mã số thuế công ty', group: 'CONG_TY' },
  { token: '{{DIA_CHI_CONG_TY}}', label: 'Địa chỉ trụ sở công ty', group: 'CONG_TY' },
  { token: '{{TINH_THANH}}', label: 'Tỉnh / Thành phố ký HĐ', group: 'CONG_TY' },
  { token: '{{DIEN_THOAI_CONG_TY}}', label: 'Điện thoại công ty', group: 'CONG_TY' },
  { token: '{{DAI_DIEN_BEN_A}}', label: 'Người đại diện Bên A', group: 'CONG_TY' },
  { token: '{{CHUC_VU_BEN_A}}', label: 'Chức vụ đại diện Bên A', group: 'CONG_TY' },
  { token: '{{QUOC_TICH_BEN_A}}', label: 'Quốc tịch đại diện Bên A', group: 'CONG_TY' },
  // Hợp đồng
  { token: '{{SO_HOP_DONG}}', label: 'Số Hợp đồng lao động', group: 'HOP_DONG' },
  { token: '{{LOAI_HOP_DONG}}', label: 'Loại hợp đồng', group: 'HOP_DONG' },
  { token: '{{NGAY_KY}}', label: 'Ngày ký (dd/mm/yyyy)', group: 'HOP_DONG' },
  { token: '{{NGAY_KY_CHU}}', label: 'Ngày ký dạng chữ (ngày ... tháng ... năm ...)', group: 'HOP_DONG' },
  { token: '{{NGAY_HIEU_LUC}}', label: 'Ngày hiệu lực', group: 'HOP_DONG' },
  { token: '{{NGAY_HET_HAN}}', label: 'Ngày hết hạn', group: 'HOP_DONG' },
  { token: '{{CHUC_DANH}}', label: 'Chức danh công việc', group: 'HOP_DONG' },
  { token: '{{PHONG_BAN}}', label: 'Phòng ban / Bộ phận', group: 'HOP_DONG' },
  { token: '{{DIA_DIEM_LAM_VIEC}}', label: 'Địa điểm làm việc', group: 'HOP_DONG' },
  { token: '{{THOI_GIAN_LAM_VIEC}}', label: 'Thời giờ làm việc', group: 'HOP_DONG' },
  { token: '{{MO_TA_CONG_VIEC}}', label: 'Mô tả công việc', group: 'HOP_DONG' },
  { token: '{{NGAY_TRA_LUONG}}', label: 'Ngày trả lương hàng tháng', group: 'HOP_DONG' },
  { token: '{{HINH_THUC_TRA_LUONG}}', label: 'Hình thức trả lương', group: 'HOP_DONG' },
  // Người lao động (Bên B)
  { token: '{{HO_TEN_NLD}}', label: 'Họ tên Người lao động', group: 'NGUOI_LAO_DONG' },
  { token: '{{HO_TEN_NLD_IN_HOA}}', label: 'Họ tên NLĐ IN HOA', group: 'NGUOI_LAO_DONG' },
  { token: '{{MA_NV}}', label: 'Mã nhân sự', group: 'NGUOI_LAO_DONG' },
  { token: '{{GIOI_TINH}}', label: 'Giới tính', group: 'NGUOI_LAO_DONG' },
  { token: '{{NGAY_SINH}}', label: 'Ngày sinh', group: 'NGUOI_LAO_DONG' },
  { token: '{{QUOC_TICH_NLD}}', label: 'Quốc tịch NLĐ', group: 'NGUOI_LAO_DONG' },
  { token: '{{SO_CCCD}}', label: 'Số CCCD/CMND', group: 'NGUOI_LAO_DONG' },
  { token: '{{NGAY_CAP_CCCD}}', label: 'Ngày cấp CCCD', group: 'NGUOI_LAO_DONG' },
  { token: '{{NOI_CAP_CCCD}}', label: 'Nơi cấp CCCD', group: 'NGUOI_LAO_DONG' },
  { token: '{{THUONG_TRU}}', label: 'Hộ khẩu thường trú', group: 'NGUOI_LAO_DONG' },
  { token: '{{CHO_O_HIEN_TAI}}', label: 'Chỗ ở hiện tại', group: 'NGUOI_LAO_DONG' },
  { token: '{{TRINH_DO}}', label: 'Trình độ chuyên môn', group: 'NGUOI_LAO_DONG' },
  { token: '{{SDT_NLD}}', label: 'Số điện thoại NLĐ', group: 'NGUOI_LAO_DONG' },
  { token: '{{EMAIL_NLD}}', label: 'Email NLĐ', group: 'NGUOI_LAO_DONG' },
  { token: '{{MST_CA_NHAN}}', label: 'Mã số thuế cá nhân', group: 'NGUOI_LAO_DONG' },
  { token: '{{SO_BHXH}}', label: 'Mã số BHXH', group: 'NGUOI_LAO_DONG' },
  { token: '{{STK_NGAN_HANG}}', label: 'Số tài khoản & Ngân hàng', group: 'NGUOI_LAO_DONG' },
  // Lương & Phụ cấp
  { token: '{{LUONG_CO_BAN}}', label: 'Mức lương cơ bản (VNĐ)', group: 'LUONG' },
  { token: '{{LUONG_CO_BAN_BANG_CHU}}', label: 'Lương cơ bản bằng chữ', group: 'LUONG' },
  { token: '{{LUONG_BHXH}}', label: 'Mức lương đóng BHXH', group: 'LUONG' },
  { token: '{{PC_AN_TRUA}}', label: 'Phụ cấp ăn trưa', group: 'LUONG' },
  { token: '{{PC_DIEN_THOAI}}', label: 'Phụ cấp điện thoại', group: 'LUONG' },
  { token: '{{PC_TRANG_PHUC}}', label: 'Phụ cấp trang phục', group: 'LUONG' },
  { token: '{{PC_XANG_XE}}', label: 'Phụ cấp xăng xe / đi lại', group: 'LUONG' },
  { token: '{{PC_CHUC_VU}}', label: 'Phụ cấp chức vụ', group: 'LUONG' },
  { token: '{{PC_KHAC}}', label: 'Phụ cấp khác', group: 'LUONG' },
  { token: '{{TONG_PHU_CAP}}', label: 'Tổng phụ cấp', group: 'LUONG' },
  { token: '{{TONG_THU_NHAP}}', label: 'Tổng thu nhập định mức', group: 'LUONG' },
  { token: '{{TONG_THU_NHAP_BANG_CHU}}', label: 'Tổng thu nhập bằng chữ', group: 'LUONG' },
  { token: '{{BANG_LUONG_PHU_CAP}}', label: 'Bảng chi tiết lương & phụ cấp (HTML)', group: 'LUONG', isHtmlBlock: true },
];

export const HR_ADDENDUM_PLACEHOLDERS: HrPlaceholderDef[] = [
  ...HR_CONTRACT_PLACEHOLDERS.filter(
    (p) => p.group === 'CONG_TY' || p.group === 'NGUOI_LAO_DONG'
  ),
  { token: '{{SO_PHU_LUC}}', label: 'Số Phụ lục hợp đồng', group: 'PHU_LUC' },
  { token: '{{SO_HD_GOC}}', label: 'Số Hợp đồng gốc', group: 'PHU_LUC' },
  { token: '{{NGAY_KY_HD_GOC}}', label: 'Ngày ký HĐ gốc', group: 'PHU_LUC' },
  { token: '{{NGAY_KY}}', label: 'Ngày ký Phụ lục', group: 'PHU_LUC' },
  { token: '{{NGAY_KY_CHU}}', label: 'Ngày ký dạng chữ', group: 'PHU_LUC' },
  { token: '{{NGAY_HIEU_LUC}}', label: 'Ngày hiệu lực Phụ lục', group: 'PHU_LUC' },
  { token: '{{LY_DO_DIEU_CHINH}}', label: 'Lý do điều chỉnh', group: 'PHU_LUC' },
  { token: '{{CHUC_DANH_CU}}', label: 'Chức danh cũ', group: 'PHU_LUC' },
  { token: '{{CHUC_DANH_MOI}}', label: 'Chức danh mới', group: 'PHU_LUC' },
  { token: '{{LUONG_CU}}', label: 'Lương cơ bản cũ', group: 'PHU_LUC' },
  { token: '{{LUONG_MOI}}', label: 'Lương cơ bản mới', group: 'PHU_LUC' },
  { token: '{{LUONG_MOI_BANG_CHU}}', label: 'Lương cơ bản mới bằng chữ', group: 'PHU_LUC' },
  { token: '{{BHXH_CU}}', label: 'Lương đóng BHXH cũ', group: 'PHU_LUC' },
  { token: '{{BHXH_MOI}}', label: 'Lương đóng BHXH mới', group: 'PHU_LUC' },
  { token: '{{TONG_THU_NHAP_CU}}', label: 'Tổng thu nhập định mức cũ', group: 'PHU_LUC' },
  { token: '{{TONG_THU_NHAP_MOI}}', label: 'Tổng thu nhập định mức mới', group: 'PHU_LUC' },
  { token: '{{TONG_THU_NHAP_MOI_BANG_CHU}}', label: 'Tổng thu nhập mới bằng chữ', group: 'PHU_LUC' },
  { token: '{{DIEU_KHOAN_KHAC}}', label: 'Thỏa thuận bổ sung khác', group: 'PHU_LUC' },
  { token: '{{BANG_SO_SANH_LUONG}}', label: 'Bảng so sánh lương cũ → mới (HTML)', group: 'PHU_LUC', isHtmlBlock: true },
];

const MAX_TEMPLATE_FILE_BYTES = 5 * 1024 * 1024; // 5 MB

const ALLOWED_TAGS = new Set([
  'div',
  'p',
  'span',
  'br',
  'hr',
  'strong',
  'b',
  'em',
  'i',
  'u',
  's',
  'sub',
  'sup',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'ul',
  'ol',
  'li',
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'th',
  'td',
  'colgroup',
  'col',
  'blockquote',
]);

const STRIP_ENTIRE_TAGS = new Set([
  'script',
  'style',
  'iframe',
  'object',
  'embed',
  'applet',
  'form',
  'input',
  'button',
  'select',
  'textarea',
  'svg',
  'math',
  'link',
  'meta',
  'head',
  'title',
  'img',
  'audio',
  'video',
  'source',
  'canvas',
  'noscript',
]);

const ALLOWED_STYLE_PROPS = new Set([
  'text-align',
  'font-weight',
  'font-style',
  'text-decoration',
  'text-transform',
  'text-indent',
  'width',
  'min-width',
  'max-width',
  'height',
  'margin',
  'margin-top',
  'margin-bottom',
  'margin-left',
  'margin-right',
  'padding',
  'padding-top',
  'padding-bottom',
  'padding-left',
  'padding-right',
  'border',
  'border-top',
  'border-bottom',
  'border-left',
  'border-right',
  'border-collapse',
  'background',
  'background-color',
  'color',
  'font-size',
  'line-height',
  'vertical-align',
  'white-space',
  'letter-spacing',
  'page-break-inside',
  'break-inside',
]);

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeHtmlText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function sanitizeInlineStyle(rawStyle: string): string {
  const cleanDecls: string[] = [];
  for (const decl of rawStyle.split(';')) {
    const colonIdx = decl.indexOf(':');
    if (colonIdx <= 0) continue;
    const prop = decl.slice(0, colonIdx).trim().toLowerCase();
    const val = decl.slice(colonIdx + 1).trim();
    if (!ALLOWED_STYLE_PROPS.has(prop)) continue;
    if (!val || val.length > 120) continue;
    // Block dangerous CSS constructs
    if (/url\s*\(|expression\s*\(|javascript:|vbscript:|@import|behavior\s*:/i.test(val)) continue;
    if (!/^[a-zA-Z0-9#%,.\s\-+/()"']+$/.test(val)) continue;
    cleanDecls.push(`${prop}: ${val}`);
  }
  return cleanDecls.join('; ');
}

function serializeSafeNode(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return escapeHtmlText(node.textContent || '');
  }
  if (node.nodeType !== Node.ELEMENT_NODE) {
    return '';
  }
  const el = node as Element;
  const tag = el.tagName.toLowerCase();
  if (STRIP_ENTIRE_TAGS.has(tag)) {
    return '';
  }
  const childrenHtml = Array.from(el.childNodes).map(serializeSafeNode).join('');
  if (!ALLOWED_TAGS.has(tag)) {
    // Unwrap unknown/disallowed container tags (like <a>, <font>, <o:p>, <section>) while keeping their safe inner text
    return childrenHtml;
  }

  if (tag === 'br' || tag === 'hr') {
    return `<${tag} />`;
  }

  const attrs: string[] = [];
  const rawClass = el.getAttribute('class');
  if (rawClass) {
    const safeClasses = rawClass
      .split(/\s+/)
      .filter((c) => /^[a-zA-Z][a-zA-Z0-9_-]{0,40}$/.test(c))
      .join(' ');
    if (safeClasses) attrs.push(`class="${escapeHtmlAttr(safeClasses)}"`);
  }

  if (tag === 'td' || tag === 'th') {
    const colspan = el.getAttribute('colspan');
    if (colspan && /^\d{1,2}$/.test(colspan.trim())) {
      attrs.push(`colspan="${colspan.trim()}"`);
    }
    const rowspan = el.getAttribute('rowspan');
    if (rowspan && /^\d{1,2}$/.test(rowspan.trim())) {
      attrs.push(`rowspan="${rowspan.trim()}"`);
    }
  }

  const align = el.getAttribute('align');
  if (align && /^(left|right|center|justify)$/i.test(align.trim())) {
    attrs.push(`align="${align.trim().toLowerCase()}"`);
  }

  const rawStyle = el.getAttribute('style');
  if (rawStyle) {
    const safeStyle = sanitizeInlineStyle(rawStyle);
    if (safeStyle) attrs.push(`style="${escapeHtmlAttr(safeStyle)}"`);
  }

  const attrStr = attrs.length > 0 ? ` ${attrs.join(' ')}` : '';
  if (tag === 'col') {
    return `<col${attrStr} />`;
  }
  return `<${tag}${attrStr}>${childrenHtml}</${tag}>`;
}

/**
 * Strictly sanitizes user-supplied HTML template strings via DOMParser allowlist traversal.
 * Strips scripts, iframes, objects, forms, event handlers, links, images, and unsafe CSS.
 */
export function sanitizeHrTemplateHtml(rawHtml: string): string {
  if (!rawHtml || !rawHtml.trim()) return '';
  const parser = new DOMParser();
  const doc = parser.parseFromString(rawHtml, 'text/html');
  return Array.from(doc.body.childNodes).map(serializeSafeNode).join('').trim();
}

/**
 * Normalizes Word-split XML runs inside {{PLACEHOLDER}} tokens
 * (e.g. "<strong>{{HO_</strong><strong>TEN_NLD}}</strong>" -> "{{HO_TEN_NLD}}").
 */
function normalizeSplitPlaceholders(html: string): string {
  return html.replace(/\{\{([\s\S]{1,140}?)\}\}/g, (match, inner: string) => {
    const plain = inner.replace(/<[^>]+>/g, '').replace(/\s+/g, '').trim();
    if (/^[A-Z0-9_]{2,40}$/.test(plain)) {
      return `{{${plain}}}`;
    }
    return match;
  });
}

function getDirectChildrenByLocalName(el: Element, localName: string): Element[] {
  const out: Element[] = [];
  for (let i = 0; i < el.childNodes.length; i += 1) {
    const child = el.childNodes[i];
    if (child.nodeType === Node.ELEMENT_NODE) {
      const cEl = child as Element;
      if (cEl.localName === localName || cEl.tagName === `w:${localName}`) {
        out.push(cEl);
      }
    }
  }
  return out;
}

function getFirstDescendantByLocalName(el: Element, localName: string): Element | null {
  const direct = getDirectChildrenByLocalName(el, localName);
  if (direct.length > 0) return direct[0];
  const list = el.getElementsByTagNameNS('*', localName);
  return list.length > 0 ? list[0] : null;
}

function getWordAttr(el: Element, attrLocalName: string): string {
  return (
    el.getAttribute(`w:${attrLocalName}`) ||
    el.getAttribute(attrLocalName) ||
    ''
  );
}

function convertWordParagraphToHtml(pEl: Element): string {
  const pPr = getDirectChildrenByLocalName(pEl, 'pPr')[0];
  let textAlign = '';
  let isHeading = false;

  if (pPr) {
    const jc = getFirstDescendantByLocalName(pPr, 'jc');
    const jcVal = jc ? getWordAttr(jc, 'val').toLowerCase() : '';
    if (jcVal === 'center') textAlign = 'center';
    else if (jcVal === 'right' || jcVal === 'end') textAlign = 'right';
    else if (jcVal === 'both' || jcVal === 'distribute') textAlign = 'justify';

    const pStyle = getFirstDescendantByLocalName(pPr, 'pStyle');
    const styleVal = pStyle ? getWordAttr(pStyle, 'val') : '';
    if (/heading|title/i.test(styleVal)) {
      isHeading = true;
    }
  }

  const runs = getDirectChildrenByLocalName(pEl, 'r');
  let inner = '';
  for (const rEl of runs) {
    const rPr = getDirectChildrenByLocalName(rEl, 'rPr')[0];
    let bold = false;
    let italic = false;
    let underline = false;
    if (rPr) {
      const bEl = getFirstDescendantByLocalName(rPr, 'b');
      if (bEl && getWordAttr(bEl, 'val') !== '0' && getWordAttr(bEl, 'val') !== 'false') {
        bold = true;
      }
      const iEl = getFirstDescendantByLocalName(rPr, 'i');
      if (iEl && getWordAttr(iEl, 'val') !== '0' && getWordAttr(iEl, 'val') !== 'false') {
        italic = true;
      }
      const uEl = getFirstDescendantByLocalName(rPr, 'u');
      if (uEl && getWordAttr(uEl, 'val') !== 'none') {
        underline = true;
      }
    }

    let runText = '';
    for (let i = 0; i < rEl.childNodes.length; i += 1) {
      const child = rEl.childNodes[i];
      if (child.nodeType !== Node.ELEMENT_NODE) continue;
      const cEl = child as Element;
      const ln = cEl.localName;
      if (ln === 't') {
        runText += escapeHtmlText(cEl.textContent || '');
      } else if (ln === 'tab') {
        runText += '&nbsp;&nbsp;&nbsp;&nbsp;';
      } else if (ln === 'br' || ln === 'cr') {
        runText += '<br />';
      }
    }

    if (!runText) continue;
    let chunk = runText;
    if (underline) chunk = `<u>${chunk}</u>`;
    if (italic) chunk = `<em>${chunk}</em>`;
    if (bold) chunk = `<strong>${chunk}</strong>`;
    inner += chunk;
  }

  inner = normalizeSplitPlaceholders(inner);

  if (!inner.trim()) {
    return '<p>&nbsp;</p>';
  }

  const styles: string[] = [];
  if (textAlign) styles.push(`text-align: ${textAlign}`);
  if (isHeading) {
    styles.push('font-weight: bold');
    styles.push('margin-top: 10px');
  }
  const styleAttr = styles.length > 0 ? ` style="${styles.join('; ')}"` : '';
  return `<p${styleAttr}>${inner}</p>`;
}

function convertWordTableToHtml(tblEl: Element): string {
  const rows = getDirectChildrenByLocalName(tblEl, 'tr');
  if (rows.length === 0) return '';

  const tblPr = getDirectChildrenByLocalName(tblEl, 'tblPr')[0];
  let hasBorder = true;
  if (tblPr) {
    const borders = getFirstDescendantByLocalName(tblPr, 'tblBorders');
    if (borders) {
      const top = getFirstDescendantByLocalName(borders, 'top');
      const insideH = getFirstDescendantByLocalName(borders, 'insideH');
      if (
        top &&
        getWordAttr(top, 'val') === 'none' &&
        (!insideH || getWordAttr(insideH, 'val') === 'none')
      ) {
        hasBorder = false;
      }
    }
  }

  const rowHtmls = rows.map((trEl) => {
    const cells = getDirectChildrenByLocalName(trEl, 'tc');
    const cellHtmls = cells.map((tcEl) => {
      const tcPr = getDirectChildrenByLocalName(tcEl, 'tcPr')[0];
      let colspanAttr = '';
      if (tcPr) {
        const gridSpan = getFirstDescendantByLocalName(tcPr, 'gridSpan');
        const spanVal = gridSpan ? Number(getWordAttr(gridSpan, 'val')) : 1;
        if (spanVal > 1 && spanVal <= 20) {
          colspanAttr = ` colspan="${spanVal}"`;
        }
      }
      const cellParts: string[] = [];
      for (let i = 0; i < tcEl.childNodes.length; i += 1) {
        const child = tcEl.childNodes[i];
        if (child.nodeType !== Node.ELEMENT_NODE) continue;
        const cEl = child as Element;
        if (cEl.localName === 'p') {
          cellParts.push(convertWordParagraphToHtml(cEl));
        } else if (cEl.localName === 'tbl') {
          cellParts.push(convertWordTableToHtml(cEl));
        }
      }
      const cellStyle = hasBorder
        ? 'border: 1px solid #334155; padding: 5px 7px; vertical-align: top;'
        : 'padding: 3px 6px; vertical-align: top;';
      return `<td${colspanAttr} style="${cellStyle}">${cellParts.join('')}</td>`;
    });
    return `<tr>${cellHtmls.join('')}</tr>`;
  });

  const tableClass = hasBorder ? ' class="data-table"' : ' class="header-grid"';
  return `<table${tableClass} style="width: 100%; border-collapse: collapse; margin: 6px 0;">${rowHtmls.join('')}</table>`;
}

/**
 * Parses a user-uploaded .docx, .html/.htm, or .txt contract/addendum template into clean, sanitized HTML.
 */
export async function parseUploadedHrTemplateFile(file: File): Promise<{
  html: string;
  detectedPlaceholders: string[];
}> {
  if (file.size > MAX_TEMPLATE_FILE_BYTES) {
    throw new Error('File mẫu hợp đồng vượt quá giới hạn 5 MB. Vui lòng dùng file gọn hơn.');
  }

  const lowerName = file.name.toLowerCase();
  let rawHtml = '';

  if (lowerName.endsWith('.docx')) {
    const buffer = await file.arrayBuffer();
    let zip: JSZip;
    try {
      zip = await JSZip.loadAsync(buffer);
    } catch {
      throw new Error('Không đọc được cấu trúc file Word (.docx). Vui lòng lưu lại bằng định dạng .docx chuẩn.');
    }
    const docEntry = zip.file('word/document.xml');
    if (!docEntry) {
      throw new Error('File .docx không chứa nội dung văn bản (thiếu word/document.xml).');
    }
    const xmlStr = await docEntry.async('string');
    const xmlDoc = new DOMParser().parseFromString(xmlStr, 'application/xml');
    const bodyEl = xmlDoc.getElementsByTagNameNS('*', 'body')[0];
    if (!bodyEl) {
      throw new Error('Không phân tích được phần thân văn bản trong file .docx.');
    }

    const blocks: string[] = [];
    for (let i = 0; i < bodyEl.childNodes.length; i += 1) {
      const child = bodyEl.childNodes[i];
      if (child.nodeType !== Node.ELEMENT_NODE) continue;
      const cEl = child as Element;
      if (cEl.localName === 'p') {
        blocks.push(convertWordParagraphToHtml(cEl));
      } else if (cEl.localName === 'tbl') {
        blocks.push(convertWordTableToHtml(cEl));
      }
    }
    rawHtml = blocks.join('\n');
  } else if (lowerName.endsWith('.html') || lowerName.endsWith('.htm') || lowerName.endsWith('.doc')) {
    const text = await file.text();
    // Note: binary legacy .doc (OLE2) starts with D0 CF 11 E0; detect & guide user clearly
    if (text.startsWith('\u00d0\u00cf\u0011\u00e0') || text.includes('\u0000\u0000\u0000')) {
      throw new Error(
        'File .doc nhị phân cũ (Word 97-2003) chưa được hỗ trợ trực tiếp. Vui lòng mở bằng Microsoft Word → Lưu dưới dạng .docx (Word Document) rồi tải lên lại.'
      );
    }
    rawHtml = normalizeSplitPlaceholders(text);
  } else if (lowerName.endsWith('.txt')) {
    const text = await file.text();
    rawHtml = text
      .split(/\r?\n/)
      .map((line) => (line.trim() ? `<p>${escapeHtmlText(line)}</p>` : '<p>&nbsp;</p>'))
      .join('\n');
  } else {
    throw new Error('Định dạng file chưa hỗ trợ. Vui lòng chọn file .docx, .html/.htm hoặc .txt.');
  }

  const sanitized = sanitizeHrTemplateHtml(rawHtml);
  if (!sanitized) {
    throw new Error('File mẫu không có nội dung văn bản hợp lệ.');
  }

  const matches = sanitized.match(/\{\{[A-Z0-9_]{2,40}\}\}/g) ?? [];
  const detectedPlaceholders = Array.from(new Set(matches));

  return { html: sanitized, detectedPlaceholders };
}

/**
 * Replaces {{PLACEHOLDER}} tokens inside a sanitized custom HTML template with escaped text or trusted HTML tables.
 */
export function renderHrTemplateWithTokens(
  templateHtml: string,
  textValues: Record<string, string>,
  htmlBlocks: Record<string, string> = {}
): string {
  const safeTemplate = sanitizeHrTemplateHtml(normalizeSplitPlaceholders(templateHtml));
  const merged = safeTemplate.replace(/\{\{([A-Z0-9_]{2,40})\}\}/g, (_match, key: string) => {
    const fullToken = `{{${key}}}`;
    if (Object.prototype.hasOwnProperty.call(htmlBlocks, fullToken)) {
      return htmlBlocks[fullToken];
    }
    if (Object.prototype.hasOwnProperty.call(textValues, fullToken)) {
      return escapeHtmlText(textValues[fullToken]);
    }
    return fullToken;
  });
  return sanitizeHrTemplateHtml(merged);
}

/**
 * Generates a starter editable HTML body template pre-filled with {{...}} merge tokens
 * that users can edit in-app or download as Word (.doc), customize, and re-upload.
 */
export function getDefaultStarterMergeTemplateHtml(kind: 'CONTRACT' | 'ADDENDUM'): string {
  if (kind === 'ADDENDUM') {
    return `<table class="header-grid">
  <tr>
    <td style="width: 45%">
      <div class="org-name">{{TEN_CONG_TY_IN_HOA}}</div>
      <div class="doc-no">Số: <strong>{{SO_PHU_LUC}}</strong></div>
    </td>
    <td style="width: 55%">
      <div class="motto-top">CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM</div>
      <div class="motto-sub">Độc lập – Tự do – Hạnh phúc</div>
      <div class="motto-line"></div>
    </td>
  </tr>
</table>
<div class="date-place">{{TINH_THANH}}, {{NGAY_KY_CHU}}</div>
<div class="doc-title">PHỤ LỤC HỢP ĐỒNG LAO ĐỘNG</div>
<p class="legal-basis">- Căn cứ Bộ luật Lao động số 45/2019/QH14;</p>
<p class="legal-basis">- Căn cứ Hợp đồng lao động số <strong>{{SO_HD_GOC}}</strong> ký ngày <strong>{{NGAY_KY_HD_GOC}}</strong>.</p>
<p>Hôm nay, {{NGAY_KY_CHU}}, tại {{TEN_CONG_TY}}, chúng tôi gồm có:</p>
<div class="party-heading">I. BÊN SỬ DỤNG LAO ĐỘNG (BÊN A): {{TEN_CONG_TY_IN_HOA}}</div>
<p>Mã số thuế: <strong>{{MST_CONG_TY}}</strong> · Điện thoại: {{DIEN_THOAI_CONG_TY}}</p>
<p>Địa chỉ trụ sở: {{DIA_CHI_CONG_TY}}</p>
<p>Người đại diện: <strong>{{DAI_DIEN_BEN_A}}</strong> · Chức vụ: {{CHUC_VU_BEN_A}}</p>
<div class="party-heading">II. NGƯỜI LAO ĐỘNG (BÊN B): {{HO_TEN_NLD_IN_HOA}}</div>
<p>Mã nhân sự: <strong>{{MA_NV}}</strong> · Ngày sinh: {{NGAY_SINH}} · Số CCCD: <strong>{{SO_CCCD}}</strong> (cấp ngày {{NGAY_CAP_CCCD}})</p>
<p>Chức danh mới: <strong>{{CHUC_DANH_MOI}}</strong></p>
<div class="article-title">Điều 1. Nội dung điều chỉnh</div>
<p><strong>Lý do:</strong> {{LY_DO_DIEU_CHINH}}</p>
{{BANG_SO_SANH_LUONG}}
<p><em>(Bằng chữ lương cơ bản mới: <strong>{{LUONG_MOI_BANG_CHU}}</strong>).</em></p>
<div class="article-title">Điều 2. Hiệu lực thi hành</div>
<p>Phụ lục này có hiệu lực kể từ ngày <strong>{{NGAY_HIEU_LUC}}</strong> và là bộ phận không tách rời của HĐLĐ số {{SO_HD_GOC}}.</p>
<table class="sign-table">
  <tr>
    <td><div class="sign-title">NGƯỜI LAO ĐỘNG (BÊN B)</div><div class="sign-sub">(Ký, ghi rõ họ tên)</div><div class="sign-space"></div><div class="sign-name">{{HO_TEN_NLD}}</div></td>
    <td><div class="sign-title">NGƯỜI SỬ DỤNG LAO ĐỘNG (BÊN A)</div><div class="sign-sub">(Ký tên, đóng dấu)</div><div class="sign-space"></div><div class="sign-name">{{DAI_DIEN_BEN_A}}</div></td>
  </tr>
</table>`;
  }

  return `<table class="header-grid">
  <tr>
    <td style="width: 45%">
      <div class="org-name">{{TEN_CONG_TY_IN_HOA}}</div>
      <div class="doc-no">Số: <strong>{{SO_HOP_DONG}}</strong></div>
    </td>
    <td style="width: 55%">
      <div class="motto-top">CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM</div>
      <div class="motto-sub">Độc lập – Tự do – Hạnh phúc</div>
      <div class="motto-line"></div>
    </td>
  </tr>
</table>
<div class="date-place">{{TINH_THANH}}, {{NGAY_KY_CHU}}</div>
<div class="doc-title">HỢP ĐỒNG LAO ĐỘNG</div>
<div class="doc-subtitle">({{LOAI_HOP_DONG}})</div>
<p class="legal-basis">- Căn cứ Bộ luật Lao động số 45/2019/QH14 ngày 20/11/2019;</p>
<p class="legal-basis">- Căn cứ nhu cầu công việc và sự thỏa thuận tự nguyện của hai bên.</p>
<p>Hôm nay, {{NGAY_KY_CHU}}, tại {{TEN_CONG_TY}}, chúng tôi gồm có:</p>
<div class="party-heading">I. BÊN SỬ DỤNG LAO ĐỘNG (BÊN A): {{TEN_CONG_TY_IN_HOA}}</div>
<p>Mã số thuế: <strong>{{MST_CONG_TY}}</strong> · Điện thoại: {{DIEN_THOAI_CONG_TY}}</p>
<p>Địa chỉ trụ sở: {{DIA_CHI_CONG_TY}}</p>
<p>Người đại diện: <strong>{{DAI_DIEN_BEN_A}}</strong> · Chức vụ: {{CHUC_VU_BEN_A}} · Quốc tịch: {{QUOC_TICH_BEN_A}}</p>
<div class="party-heading">II. NGƯỜI LAO ĐỘNG (BÊN B): {{HO_TEN_NLD_IN_HOA}}</div>
<p>Mã NV: <strong>{{MA_NV}}</strong> · Giới tính: {{GIOI_TINH}} · Ngày sinh: {{NGAY_SINH}} · Quốc tịch: {{QUOC_TICH_NLD}}</p>
<p>Số CCCD/CMND: <strong>{{SO_CCCD}}</strong> · Ngày cấp: {{NGAY_CAP_CCCD}} · Nơi cấp: {{NOI_CAP_CCCD}}</p>
<p>Hộ khẩu thường trú: {{THUONG_TRU}}</p>
<p>Chỗ ở hiện tại: {{CHO_O_HIEN_TAI}}</p>
<p>Điện thoại: {{SDT_NLD}} · Trình độ: {{TRINH_DO}} · MST cá nhân: {{MST_CA_NHAN}} · Số BHXH: {{SO_BHXH}}</p>
<p>Tài khoản nhận lương: {{STK_NGAN_HANG}}</p>
<div class="article-title">Điều 1. Thời hạn và công việc hợp đồng</div>
<p>- Loại hợp đồng: {{LOAI_HOP_DONG}}.</p>
<p>- Thời hạn: Từ ngày <strong>{{NGAY_HIEU_LUC}}</strong> đến ngày <strong>{{NGAY_HET_HAN}}</strong>.</p>
<p>- Địa điểm làm việc: {{DIA_DIEM_LAM_VIEC}}.</p>
<p>- Chức danh: <strong>{{CHUC_DANH}}</strong> — Bộ phận: {{PHONG_BAN}}.</p>
<p>- Công việc phải làm: {{MO_TA_CONG_VIEC}}.</p>
<div class="article-title">Điều 2. Chế độ làm việc</div>
<p>- Thời giờ làm việc: {{THOI_GIAN_LAM_VIEC}}.</p>
<div class="article-title">Điều 3. Tiền lương, phụ cấp và chế độ thanh toán</div>
{{BANG_LUONG_PHU_CAP}}
<p><em>(Bằng chữ tổng thu nhập định mức: <strong>{{TONG_THU_NHAP_BANG_CHU}}</strong>).</em></p>
<p>- Mức lương đóng BHXH: <strong>{{LUONG_BHXH}}</strong>.</p>
<p>- Hình thức &amp; ngày trả lương: {{HINH_THUC_TRA_LUONG}} vào ngày {{NGAY_TRA_LUONG}} hàng tháng.</p>
<div class="article-title">Điều 4. Điều khoản thi hành</div>
<p>Hợp đồng này được lập thành 02 bản có giá trị pháp lý như nhau, mỗi bên giữ 01 bản và có hiệu lực kể từ ngày <strong>{{NGAY_HIEU_LUC}}</strong>.</p>
<table class="sign-table">
  <tr>
    <td><div class="sign-title">NGƯỜI LAO ĐỘNG (BÊN B)</div><div class="sign-sub">(Ký, ghi rõ họ tên)</div><div class="sign-space"></div><div class="sign-name">{{HO_TEN_NLD}}</div></td>
    <td><div class="sign-title">NGƯỜI SỬ DỤNG LAO ĐỘNG (BÊN A)</div><div class="sign-sub">(Ký tên, ghi rõ họ tên và đóng dấu)</div><div class="sign-space"></div><div class="sign-name">{{DAI_DIEN_BEN_A}}</div></td>
  </tr>
</table>`;
}
