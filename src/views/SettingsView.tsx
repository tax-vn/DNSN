import React, { useEffect, useRef, useState } from 'react';
import { Building2, Download, Plus, Trash2, Upload } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { downloadOpeningBalanceTemplate, downloadSampleBangkeExcel } from '../engines/excelParser';
import { CompanyProfile, CostingMethod, IndustryType, VatFilingCycle, VatMethod } from '../types/inventory';
import { createDefaultCompany, INDUSTRY_LIST, INDUSTRY_PRESETS } from '../utils/industryPresets';
import { createId } from '../utils/normalize';

export const SettingsView: React.FC = () => {
  const {
    companies,
    dataset,
    switchCompany,
    createCompany,
    updateCompany,
    removeCompany,
    exportJsonBackup,
    restoreJsonBackup,
    notify,
  } = useApp();

  const restoreInputRef = useRef<HTMLInputElement | null>(null);

  const [form, setForm] = useState<CompanyProfile | null>(null);
  const [patternsText, setPatternsText] = useState('');
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newName, setNewName] = useState('');
  const [newMst, setNewMst] = useState('');
  const [newIndustry, setNewIndustry] = useState<IndustryType>('TRADE');
  const [newVatMethod, setNewVatMethod] = useState<VatMethod>('DEDUCTION');
  const [replaceAllOnRestore, setReplaceAllOnRestore] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  useEffect(() => {
    if (dataset?.company) {
      setForm({ ...dataset.company });
      setPatternsText((dataset.company.referencePatterns ?? []).join('\n'));
    }
  }, [dataset?.company]);

  if (!dataset || !form) return null;

  const handleIndustryPresetApply = (nextType: IndustryType) => {
    const preset = INDUSTRY_PRESETS[nextType];
    setForm({
      ...form,
      industryType: nextType,
      codePrefix: preset.defaultCodePrefix,
      referenceLabel: preset.defaultReferenceLabel,
      referencePatterns: [...preset.defaultReferencePatterns],
    });
    setPatternsText(preset.defaultReferencePatterns.join('\n'));
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    const patterns = patternsText
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    await updateCompany({
      ...form,
      name: form.name.trim() || 'Doanh nghiệp chưa đặt tên',
      codePrefix: form.codePrefix.trim().toUpperCase() || 'HH',
      referenceLabel: form.referenceLabel.trim() || 'Đối tượng theo dõi',
      referencePatterns: patterns,
    });
  };

  const handleCreateCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) {
      notify('Vui lòng nhập tên doanh nghiệp.', 'error');
      return;
    }
    const created = createDefaultCompany({
      id: createId('comp'),
      name: newName.trim(),
      mst: newMst.trim(),
      industryType: newIndustry,
      vatMethod: newVatMethod,
      costingMethod: 'WEIGHTED_END',
    });
    await createCompany(created);
    setNewName('');
    setNewMst('');
    setShowCreateModal(false);
  };

  const handleRestoreFile = async (file: File | null) => {
    if (!file) return;
    try {
      await restoreJsonBackup(file, replaceAllOnRestore);
    } catch (err) {
      notify(`Lỗi phục hồi sao lưu: ${(err as Error).message}`, 'error');
    } finally {
      if (restoreInputRef.current) restoreInputRef.current.value = '';
    }
  };

  return (
    <div className="space-y-6">
      {/* Multi-Company Switcher & Creation */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Danh sách hồ sơ doanh nghiệp trên máy ({companies.length})
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Hỗ trợ đa loại hình doanh nghiệp (Thương mại, Ô tô, Xây dựng/M&E, Sản xuất, Dịch vụ kỹ thuật) với dữ
              liệu kho tách biệt độc lập.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowCreateModal(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 whitespace-nowrap self-start sm:self-auto"
          >
            <Plus className="w-3.5 h-3.5" />
            Thêm hồ sơ doanh nghiệp
          </button>
        </div>

        <div className="divide-y divide-slate-100">
          {companies.map((c) => {
            const isCurrent = c.id === dataset.company.id;
            const preset = INDUSTRY_PRESETS[c.industryType];
            return (
              <div
                key={c.id}
                className={`px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                  isCurrent ? 'bg-blue-50/40' : 'hover:bg-slate-50/70'
                }`}
              >
                <div className="flex items-start gap-3 min-w-0">
                  <Building2
                    className={`w-4 h-4 mt-0.5 shrink-0 ${isCurrent ? 'text-blue-700' : 'text-slate-400'}`}
                  />
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-slate-900 truncate">{c.name}</div>
                    <div className="text-xs text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5">
                      <span>{preset.label}</span>
                      <span aria-hidden="true">·</span>
                      <span className="num">MST: {c.mst || 'Chưa nhập'}</span>
                      <span aria-hidden="true">·</span>
                      <span>Thuế: {c.vatMethod === 'DIRECT' ? 'Trực tiếp' : 'Khấu trừ'}</span>
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2.5 shrink-0">
                  {isCurrent ? (
                    <span className="text-xs font-semibold text-blue-700">Đang làm việc</span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void switchCompany(c.id)}
                      className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
                    >
                      Chuyển sang hồ sơ này
                    </button>
                  )}
                  {companies.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(c.id)}
                      className="p-1.5 text-slate-400 hover:text-red-600"
                      title="Xóa hồ sơ doanh nghiệp"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Active Company Industry & Accounting Configuration */}
      <form onSubmit={handleSaveProfile} className="bg-white border border-slate-200 rounded-lg p-5 space-y-5">
        <div className="pb-3 border-b border-slate-200">
          <h2 className="text-sm font-semibold text-slate-900">
            Cấu hình nghiệp vụ & loại hình cho &quot;{dataset.company.name}&quot;
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Chọn loại hình doanh nghiệp để tự động nạp tiền tố mã hàng, nhãn đối tượng theo dõi và từ điển gợi ý phân
            loại dòng hóa đơn.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="md:col-span-2">
            <label className="block text-xs font-medium text-slate-700 mb-1">Tên doanh nghiệp</label>
            <input
              type="text"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className="w-full text-xs border border-slate-300 rounded-md px-3 py-2"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Mã số thuế (giữ số 0 đầu)</label>
            <input
              type="text"
              value={form.mst}
              onChange={(e) => setForm({ ...form, mst: e.target.value })}
              className="w-full text-xs num border border-slate-300 rounded-md px-3 py-2"
            />
          </div>
        </div>

        {/* Industry selector grid */}
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-2">
            Loại hình doanh nghiệp (nhấn để áp dụng bộ quy tắc chuẩn ngành)
          </label>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {INDUSTRY_LIST.map((preset) => {
              const active = form.industryType === preset.type;
              return (
                <button
                  key={preset.type}
                  type="button"
                  onClick={() => handleIndustryPresetApply(preset.type)}
                  className={`text-left p-3.5 rounded-md border transition-colors ${
                    active ? 'border-blue-600 bg-blue-50/40' : 'border-slate-200 hover:border-slate-300 bg-white'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-900">{preset.label}</span>
                    {active && <span className="text-[11px] font-semibold text-blue-700">Đang chọn</span>}
                  </div>
                  <p className="mt-1 text-[11px] text-slate-500 leading-relaxed">{preset.description}</p>
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-5 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Tiền tố tự sinh mã hàng</label>
            <input
              type="text"
              value={form.codePrefix}
              onChange={(e) => setForm({ ...form, codePrefix: e.target.value })}
              placeholder="VD: PT, HH, VT, NVL"
              className="w-full text-xs num border border-slate-300 rounded-md px-3 py-2"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Nhãn đối tượng theo dõi</label>
            <input
              type="text"
              value={form.referenceLabel}
              onChange={(e) => setForm({ ...form, referenceLabel: e.target.value })}
              placeholder="VD: Biển số xe, Công trình"
              className="w-full text-xs border border-slate-300 rounded-md px-3 py-2"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Phương pháp thuế GTGT</label>
            <select
              value={form.vatMethod}
              onChange={(e) => setForm({ ...form, vatMethod: e.target.value as VatMethod })}
              className="w-full text-xs border border-slate-300 rounded-md px-2.5 py-2 bg-white"
            >
              <option value="DEDUCTION">Khấu trừ (giá kho chưa thuế)</option>
              <option value="DIRECT">Trực tiếp (giá kho gồm thuế)</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Kỳ kê khai thuế GTGT</label>
            <select
              value={form.vatFilingCycle ?? 'MONTHLY'}
              onChange={(e) => setForm({ ...form, vatFilingCycle: e.target.value as VatFilingCycle })}
              className="w-full text-xs border border-slate-300 rounded-md px-2.5 py-2 bg-white"
            >
              <option value="MONTHLY">Kê khai theo Tháng</option>
              <option value="QUARTERLY">Kê khai theo Quý</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Phương pháp giá vốn</label>
            <select
              value={form.costingMethod}
              onChange={(e) => setForm({ ...form, costingMethod: e.target.value as CostingMethod })}
              className="w-full text-xs border border-slate-300 rounded-md px-2.5 py-2 bg-white"
            >
              <option value="WEIGHTED_END">Bình quân cuối kỳ (tháng)</option>
              <option value="WEIGHTED_MOVING">Bình quân sau mỗi lần nhập</option>
              <option value="FIFO">Nhập trước – Xuất trước (FIFO)</option>
            </select>
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">
            Biểu thức nhận diện tự động &quot;{form.referenceLabel}&quot; từ dòng ghi chú (mỗi dòng 1 mẫu Regex)
          </label>
          <textarea
            rows={2}
            value={patternsText}
            onChange={(e) => setPatternsText(e.target.value)}
            className="w-full text-xs num border border-slate-300 rounded-md px-3 py-2"
          />
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            className="px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800"
          >
            Lưu cấu hình doanh nghiệp
          </button>
        </div>
      </form>

      {/* Backup, Restore & Sample Excel Tools */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Sao lưu & Phục hồi dữ liệu cục bộ</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Dữ liệu lưu hoàn toàn trên trình duyệt máy tính (IndexedDB). Nên tải file sao lưu JSON định kỳ sau mỗi
              lần khóa sổ tháng hoặc khi chuyển máy.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => void exportJsonBackup('SINGLE')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800"
            >
              <Download className="w-3.5 h-3.5" />
              Sao lưu công ty hiện tại (.json)
            </button>
            <button
              type="button"
              onClick={() => void exportJsonBackup('ALL')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
            >
              <Download className="w-3.5 h-3.5 text-slate-500" />
              Sao lưu toàn bộ máy ({companies.length} DN)
            </button>
          </div>

          <div className="pt-4 border-t border-slate-200 space-y-3">
            <label className="flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
              <input
                type="checkbox"
                checked={replaceAllOnRestore}
                onChange={(e) => setReplaceAllOnRestore(e.target.checked)}
                className="rounded border-slate-300"
              />
              Xóa toàn bộ dữ liệu cũ trên máy trước khi phục hồi (nếu bỏ chọn sẽ chỉ cập nhật các công ty có trong file)
            </label>
            <input
              ref={restoreInputRef}
              type="file"
              accept=".json"
              className="hidden"
              onChange={(e) => void handleRestoreFile(e.target.files?.[0] ?? null)}
            />
            <button
              type="button"
              onClick={() => restoreInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-md hover:bg-blue-100"
            >
              <Upload className="w-3.5 h-3.5" />
              Phục hồi từ file sao lưu (.json)
            </button>
          </div>
        </section>

        <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Tải file Excel mẫu chuẩn cấu trúc Bangke</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Các file mẫu đi kèm cả 2 sheet <span className="num">TongHop</span> và{' '}
              <span className="num">Bangke</span>, có MST bắt đầu bằng số 0, dòng chiết khấu, khuyến mãi, dòng trùng
              trong hóa đơn và dòng Tổng cộng để kiểm thử đầy đủ quy trình.
            </p>
          </div>

          <div className="flex flex-wrap gap-2.5">
            <button
              type="button"
              onClick={() => downloadSampleBangkeExcel(dataset.company.industryType, 'PURCHASE')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
            >
              <Download className="w-3.5 h-3.5 text-slate-500" />
              Bảng kê Mua vào mẫu
            </button>
            <button
              type="button"
              onClick={() => downloadSampleBangkeExcel(dataset.company.industryType, 'SALE')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
            >
              <Download className="w-3.5 h-3.5 text-slate-500" />
              Bảng kê Bán ra mẫu
            </button>
            <button
              type="button"
              onClick={downloadOpeningBalanceTemplate}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
            >
              <Download className="w-3.5 h-3.5 text-slate-500" />
              Mẫu Tồn đầu kỳ
            </button>
          </div>
        </section>
      </div>

      {/* Create Company Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateCompany}
            className="bg-white border border-slate-200 rounded-lg max-w-md w-full p-5 space-y-4"
          >
            <h3 className="text-base font-semibold text-slate-900">Tạo hồ sơ doanh nghiệp mới</h3>
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Tên doanh nghiệp</label>
                <input
                  type="text"
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="VD: Công ty TNHH Thương Mại An Khang"
                  className="w-full text-xs border border-slate-300 rounded-md px-3 py-2"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Mã số thuế</label>
                <input
                  type="text"
                  value={newMst}
                  onChange={(e) => setNewMst(e.target.value)}
                  placeholder="VD: 0312345678"
                  className="w-full text-xs num border border-slate-300 rounded-md px-3 py-2"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Loại hình doanh nghiệp</label>
                <select
                  value={newIndustry}
                  onChange={(e) => setNewIndustry(e.target.value as IndustryType)}
                  className="w-full text-xs border border-slate-300 rounded-md px-2.5 py-2 bg-white"
                >
                  {INDUSTRY_LIST.map((p) => (
                    <option key={p.type} value={p.type}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Phương pháp thuế GTGT</label>
                <select
                  value={newVatMethod}
                  onChange={(e) => setNewVatMethod(e.target.value as VatMethod)}
                  className="w-full text-xs border border-slate-300 rounded-md px-2.5 py-2 bg-white"
                >
                  <option value="DEDUCTION">Khấu trừ (giá kho chưa thuế)</option>
                  <option value="DIRECT">Trực tiếp (giá kho gồm thuế)</option>
                </select>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
              >
                Hủy
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800"
              >
                Tạo hồ sơ
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Company Confirm Modal */}
      {confirmDeleteId && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-md w-full p-5 space-y-4">
            <h3 className="text-base font-semibold text-slate-900">Xác nhận xóa hồ sơ doanh nghiệp?</h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              Toàn bộ hóa đơn, danh mục hàng hóa, tồn đầu kỳ và sổ kho của doanh nghiệp này trên máy sẽ bị xóa vĩnh
              viễn. Hãy sao lưu file JSON trước nếu bạn cần lưu trữ.
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteId(null)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={async () => {
                  const id = confirmDeleteId;
                  setConfirmDeleteId(null);
                  await removeCompany(id);
                }}
                className="px-3.5 py-2 text-xs font-medium text-white bg-red-600 rounded-md hover:bg-red-700"
              >
                Xóa vĩnh viễn
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
