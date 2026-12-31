import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Crown,
  Database,
  Download,
  Edit3,
  HardDrive,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  Search,
  Shield,
  Sparkles,
  Trash2,
  UserCheck,
  UserX,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { PRIMARY_ADMIN_EMAIL, useAuth } from '../contexts/AuthContext';
import { useStorage } from '../contexts/StorageContext';
import { adminService } from '../services/storage/admin/adminService';
import { usageMeterService, UsageMeterSummary } from '../services/storage/admin/usageMeterService';
import { AllowedUserRecord, EmailUsageMeterRow } from '../services/storage/types';

type AdminTab = 'whitelist' | 'usage' | 'inspector';

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const AdminDashboardModal: React.FC = () => {
  const { user, userRole, isPrimaryAdmin } = useAuth();
  const { notify } = useApp();
  const { adminModalOpen, closeAdminModal } = useStorage();

  const [tab, setTab] = useState<AdminTab>('whitelist');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Whitelist state
  const [allowedUsers, setAllowedUsers] = useState<AllowedUserRecord[]>([]);
  const [searchText, setSearchText] = useState('');
  const [formEmail, setFormEmail] = useState('');
  const [formRole, setFormRole] = useState<'member' | 'admin'>('member');
  const [formQuotaMB, setFormQuotaMB] = useState<number>(50);
  const [formNote, setFormNote] = useState('');
  const [formActive, setFormActive] = useState(true);
  const [formAiEnabled, setFormAiEnabled] = useState(false);
  const [editingEmail, setEditingEmail] = useState<string | null>(null);
  const [savingForm, setSavingForm] = useState(false);
  const [togglingAiEmail, setTogglingAiEmail] = useState<string | null>(null);
  const [confirmDeleteEmail, setConfirmDeleteEmail] = useState<string | null>(null);

  // Usage meter state
  const [usageSummary, setUsageSummary] = useState<UsageMeterSummary | null>(null);
  const [recountingUid, setRecountingUid] = useState<string | null>(null);

  // Data inspector / cleanup state
  const [selectedRow, setSelectedRow] = useState<EmailUsageMeterRow | null>(null);
  const [inspectedData, setInspectedData] = useState<Awaited<
    ReturnType<typeof adminService.inspectUserCloudData>
  > | null>(null);
  const [inspectLoading, setInspectLoading] = useState(false);
  const [confirmCleanupUid, setConfirmCleanupUid] = useState<string | null>(null);
  const [cleaningUp, setCleaningUp] = useState(false);

  const loadAll = useCallback(async () => {
    if (userRole !== 'admin') return;
    setLoading(true);
    setError(null);
    try {
      const [list, meter] = await Promise.all([
        adminService.listAllowedUsers(),
        usageMeterService.loadUsageMeterFast(),
      ]);
      setAllowedUsers(list);
      setUsageSummary(meter);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể tải dữ liệu quản trị hệ thống.');
    } finally {
      setLoading(false);
    }
  }, [userRole]);

  useEffect(() => {
    if (adminModalOpen && userRole === 'admin') {
      setConfirmDeleteEmail(null);
      setConfirmCleanupUid(null);
      void loadAll();
    }
  }, [adminModalOpen, loadAll, userRole]);

  if (!adminModalOpen || userRole !== 'admin') return null;

  const resetForm = () => {
    setEditingEmail(null);
    setFormEmail('');
    setFormRole('member');
    setFormQuotaMB(50);
    setFormNote('');
    setFormActive(true);
    setFormAiEnabled(false);
  };

  const handleStartEdit = (item: AllowedUserRecord) => {
    setEditingEmail(item.email);
    setFormEmail(item.email);
    setFormRole(item.role);
    setFormQuotaMB(item.quotaLimitMB || 50);
    setFormNote(item.note || '');
    setFormActive(item.active);
    setFormAiEnabled(item.role === 'admin' ? true : item.aiEnabled);
    setTab('whitelist');
  };

  const handleSubmitWhitelist = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingForm(true);
    setError(null);
    try {
      await adminService.upsertAllowedUser({
        email: formEmail,
        role: formRole,
        active: formActive,
        aiEnabled: formRole === 'admin' ? true : formAiEnabled,
        note: formNote,
        quotaLimitMB: formQuotaMB,
        addedBy: user?.email || PRIMARY_ADMIN_EMAIL,
      });
      notify(
        editingEmail
          ? `Đã cập nhật quyền cho ${formEmail.trim().toLowerCase()}.`
          : `Đã cấp quyền đăng nhập Online cho ${formEmail.trim().toLowerCase()}.`
      );
      resetForm();
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể lưu cấu hình cấp quyền email.');
    } finally {
      setSavingForm(false);
    }
  };

  const handleToggleActive = async (item: AllowedUserRecord) => {
    if (item.email === PRIMARY_ADMIN_EMAIL) return;
    setError(null);
    try {
      await adminService.toggleAllowedUserActive(item.email, !item.active);
      notify(
        !item.active
          ? `Đã kích hoạt lại quyền đăng nhập cho ${item.email}.`
          : `Đã tạm khóa quyền đăng nhập của ${item.email}.`
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể thay đổi trạng thái email.');
    }
  };

  const handleToggleAi = async (item: AllowedUserRecord) => {
    if (item.email === PRIMARY_ADMIN_EMAIL || item.role === 'admin') return;
    setTogglingAiEmail(item.email);
    setError(null);
    try {
      const nextAi = !item.aiEnabled;
      await adminService.toggleAllowedUserAi(item.email, nextAi);
      notify(
        nextAi
          ? `Đã bật Quyền sử dụng AI (3 Tầng) cho ${item.email}.`
          : `Đã tắt Quyền sử dụng AI của ${item.email} (có hiệu lực tối đa sau 60 giây trên máy chủ).`
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể cập nhật quyền AI cho email này.');
    } finally {
      setTogglingAiEmail(null);
    }
  };

  const handleDeleteAllowed = async (email: string) => {
    if (email === PRIMARY_ADMIN_EMAIL) return;
    setError(null);
    try {
      await adminService.deleteAllowedUser(email);
      setConfirmDeleteEmail(null);
      notify(`Đã thu hồi & xóa email ${email} khỏi danh sách cấp phép.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể xóa email khỏi danh sách.');
    }
  };

  const handleRecountRow = async (row: EmailUsageMeterRow) => {
    if (!row.uid) {
      notify('Email này chưa từng đăng nhập Online nên chưa có dữ liệu Cloud.', 'info');
      return;
    }
    setRecountingUid(row.uid);
    setError(null);
    try {
      const snap = await usageMeterService.recountUserCloudUsage(row.uid);
      notify(
        `Đã đo lại thực tế cho ${row.email}: ${snap.entityCount} ĐV, ${snap.summaryCount} kỳ, ${snap.invoiceIndexCount} HĐ (${formatBytes(
          snap.estimatedBytes
        )}).`
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể đo lại dung lượng Cloud.');
    } finally {
      setRecountingUid(null);
    }
  };

  const handleInspectRow = async (row: EmailUsageMeterRow) => {
    setSelectedRow(row);
    setTab('inspector');
    setConfirmCleanupUid(null);
    if (!row.uid) {
      setInspectedData(null);
      return;
    }
    setInspectLoading(true);
    setError(null);
    try {
      const data = await adminService.inspectUserCloudData(row.uid);
      setInspectedData(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể tra cứu dữ liệu Cloud của email này.');
    } finally {
      setInspectLoading(false);
    }
  };

  const handleExportInspectedJson = () => {
    if (!selectedRow || !inspectedData) return;
    const payload = {
      exportedAt: new Date().toISOString(),
      email: selectedRow.email,
      uid: selectedRow.uid,
      ...inspectedData,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `cloud_snapshot_${selectedRow.email.replace(/[^a-z0-9]/gi, '_')}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    notify(`Đã xuất JSON số liệu Cloud của ${selectedRow.email}.`);
  };

  const handleCleanupLegacyInvoiceData = async (uid: string, email: string) => {
    setCleaningUp(true);
    setError(null);
    try {
      const res = await adminService.cleanupUserCloudSubcollections(uid, ['invoiceIndexes', 'summaryMetrics']);
      notify(
        `Đã dọn ${res.deletedDocs} bản ghi chỉ mục hóa đơn & kỳ tổng hợp cũ trên Cloud của ${email} (giữ nguyên toàn bộ cấu hình đơn vị & TK Thuế).`
      );
      await loadAll();
      if (selectedRow && selectedRow.uid === uid) {
        const refreshed = await adminService.inspectUserCloudData(uid);
        setInspectedData(refreshed);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể dọn dữ liệu hóa đơn cũ trên Cloud.');
    } finally {
      setCleaningUp(false);
    }
  };

  const handleCleanupUserCloud = async (uid: string, email: string) => {
    setCleaningUp(true);
    setError(null);
    try {
      const res = await adminService.cleanupUserCloudSubcollections(uid);
      setConfirmCleanupUid(null);
      notify(`Đã dọn ${res.deletedDocs} bản ghi Cloud của ${email} (file & dữ liệu trên máy người dùng không bị ảnh hưởng).`);
      await loadAll();
      if (selectedRow && selectedRow.uid === uid) {
        const refreshed = await adminService.inspectUserCloudData(uid);
        setInspectedData(refreshed);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể dọn dữ liệu Cloud.');
    } finally {
      setCleaningUp(false);
    }
  };

  const filteredAllowed = allowedUsers.filter((u) => {
    const q = searchText.trim().toLowerCase();
    if (!q) return true;
    return (
      u.email.toLowerCase().includes(q) ||
      u.displayName.toLowerCase().includes(q) ||
      u.note.toLowerCase().includes(q)
    );
  });

  const aiEnabledCount = allowedUsers.filter((u) => u.active && (u.role === 'admin' || u.aiEnabled)).length;

  const usageRows = usageSummary?.rows ?? [];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/65 backdrop-blur-xs p-3 sm:p-5"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !savingForm && !cleaningUp) closeAdminModal();
      }}
    >
      <div className="w-full max-w-6xl rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-6 py-4 border-b border-slate-200 bg-slate-900 text-white shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-500/20 border border-amber-400/40 text-amber-300 flex items-center justify-center shrink-0">
              <Shield className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-bold">Quản trị Hệ thống (Luồng 2 · Online)</h2>
                {isPrimaryAdmin && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-400/20 border border-amber-300/40 text-amber-200 text-[11px] font-semibold">
                    <Crown className="w-3 h-3" />
                    Quản trị viên chính tối cao
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-300 mt-0.5">
                Cloud chỉ lưu cấu hình doanh nghiệp &amp; TK đăng nhập tải hóa đơn (AES-256) · File &amp; chỉ mục hóa đơn lưu 100% tại máy
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={loading}
              onClick={() => void loadAll()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Tải lại
            </button>
            <button
              type="button"
              onClick={closeAdminModal}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Navigation tabs */}
        <div className="flex items-center gap-1 px-6 pt-3 border-b border-slate-200 bg-slate-50 shrink-0">
          <button
            type="button"
            onClick={() => setTab('whitelist')}
            className={`inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold border-b-2 transition-colors ${
              tab === 'whitelist'
                ? 'border-indigo-600 text-indigo-700 bg-white rounded-t-lg'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <UserCheck className="w-4 h-4" />
            Danh sách Email cấp phép ({allowedUsers.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('usage')}
            className={`inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold border-b-2 transition-colors ${
              tab === 'usage'
                ? 'border-indigo-600 text-indigo-700 bg-white rounded-t-lg'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <BarChart3 className="w-4 h-4" />
            Bảng đo dữ liệu sử dụng theo Email
          </button>
          <button
            type="button"
            onClick={() => setTab('inspector')}
            className={`inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold border-b-2 transition-colors ${
              tab === 'inspector'
                ? 'border-indigo-600 text-indigo-700 bg-white rounded-t-lg'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <Database className="w-4 h-4" />
            Tra cứu · Xuất · Dọn dữ liệu Cloud
          </button>
        </div>

        <div className="p-6 overflow-y-auto flex-1 space-y-5">
          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* TAB 1: WHITELIST MANAGEMENT */}
          {tab === 'whitelist' && (
            <div className="space-y-5">
              {/* Add / Edit form */}
              <form
                onSubmit={handleSubmitWhitelist}
                className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wide text-slate-700">
                    {editingEmail ? `Cập nhật quyền cho ${editingEmail}` : 'Thêm tài khoản Gmail được phép đăng nhập (Luồng 2)'}
                  </h3>
                  {editingEmail && (
                    <button
                      type="button"
                      onClick={resetForm}
                      className="text-xs text-slate-500 hover:text-slate-800 underline"
                    >
                      Hủy sửa
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                  <div className="sm:col-span-4">
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Tài khoản Gmail</label>
                    <input
                      type="email"
                      required
                      disabled={Boolean(editingEmail)}
                      value={formEmail}
                      onChange={(e) => setFormEmail(e.target.value)}
                      placeholder="ketoan@gmail.com"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs disabled:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Vai trò</label>
                    <select
                      value={formRole}
                      disabled={formEmail.trim().toLowerCase() === PRIMARY_ADMIN_EMAIL}
                      onChange={(e) => {
                        const nextRole = e.target.value === 'admin' ? 'admin' : 'member';
                        setFormRole(nextRole);
                        if (nextRole === 'admin') {
                          setFormAiEnabled(true);
                        }
                      }}
                      className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white text-xs disabled:bg-slate-100"
                    >
                      <option value="member">Thành viên (member)</option>
                      <option value="admin">Quản trị viên (admin)</option>
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Hạn mức Cloud (MB)</label>
                    <input
                      type="number"
                      min={1}
                      max={10240}
                      value={formQuotaMB}
                      onChange={(e) => setFormQuotaMB(Number(e.target.value) || 50)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs tabular-nums"
                    />
                  </div>
                  <div className="sm:col-span-4">
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Ghi chú đơn vị / người dùng</label>
                    <input
                      type="text"
                      value={formNote}
                      onChange={(e) => setFormNote(e.target.value)}
                      placeholder="VD: Kế toán trưởng Công ty ABC"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <div className="flex flex-wrap items-center gap-4">
                    <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={formActive}
                        disabled={formEmail.trim().toLowerCase() === PRIMARY_ADMIN_EMAIL}
                        onChange={(e) => setFormActive(e.target.checked)}
                        className="rounded border-slate-300 text-indigo-600"
                      />
                      Kích hoạt quyền đăng nhập ngay
                    </label>
                    <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={formRole === 'admin' ? true : formAiEnabled}
                        disabled={
                          formRole === 'admin' ||
                          formEmail.trim().toLowerCase() === PRIMARY_ADMIN_EMAIL
                        }
                        onChange={(e) => setFormAiEnabled(e.target.checked)}
                        className="rounded border-slate-300 text-indigo-600"
                      />
                      <span className="inline-flex items-center gap-1 font-medium text-indigo-800">
                        <Sparkles className="w-3.5 h-3.5 text-indigo-600" />
                        Cấp quyền sử dụng AI (3 Tầng)
                      </span>
                      {formRole === 'admin' && (
                        <span className="text-[11px] text-slate-500">(Admin luôn bật)</span>
                      )}
                    </label>
                  </div>

                  <button
                    type="submit"
                    disabled={savingForm}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700 disabled:opacity-60"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    {savingForm ? 'Đang lưu...' : editingEmail ? 'Lưu thay đổi' : 'Cấp quyền Email'}
                  </button>
                </div>
              </form>

              {/* Search & table */}
              <div className="rounded-xl border border-slate-200 overflow-hidden">
                <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-3">
                  <div className="relative flex-1 max-w-sm">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={searchText}
                      onChange={(e) => setSearchText(e.target.value)}
                      placeholder="Lọc theo email, tên, ghi chú..."
                      className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 border border-indigo-200 font-semibold">
                      <Sparkles className="w-3 h-3" />
                      Được dùng AI: {aiEnabledCount}/{allowedUsers.length}
                    </span>
                    <span>
                      Quản trị viên chính <strong className="text-slate-700">{PRIMARY_ADMIN_EMAIL}</strong> được khóa bảo vệ cứng.
                    </span>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                      <tr>
                        <th className="text-left font-medium px-4 py-2.5">Email / Tên</th>
                        <th className="text-left font-medium px-3 py-2.5">Vai trò</th>
                        <th className="text-left font-medium px-3 py-2.5">Trạng thái</th>
                        <th className="text-left font-medium px-3 py-2.5">Quyền AI</th>
                        <th className="text-right font-medium px-3 py-2.5">Hạn mức</th>
                        <th className="text-left font-medium px-3 py-2.5">Ghi chú</th>
                        <th className="text-left font-medium px-3 py-2.5">Đăng nhập gần nhất</th>
                        <th className="text-right font-medium px-4 py-2.5">Thao tác</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredAllowed.map((item) => {
                        const isPrimary = item.email === PRIMARY_ADMIN_EMAIL;
                        const isAdminRow = isPrimary || item.role === 'admin';
                        const isTogglingAi = togglingAiEmail === item.email;
                        return (
                          <tr key={item.email} className="hover:bg-slate-50">
                            <td className="px-4 py-2.5">
                              <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                                {isPrimary && <Crown className="w-3.5 h-3.5 text-amber-500 shrink-0" />}
                                <span>{item.email}</span>
                              </div>
                              {item.displayName && (
                                <div className="text-[11px] text-slate-500">{item.displayName}</div>
                              )}
                            </td>
                            <td className="px-3 py-2.5">
                              <span
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold border ${
                                  isPrimary
                                    ? 'bg-amber-50 text-amber-800 border-amber-200'
                                    : item.role === 'admin'
                                    ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                                    : 'bg-slate-100 text-slate-700 border-slate-200'
                                }`}
                              >
                                {isPrimary ? 'Primary Admin' : item.role === 'admin' ? 'Admin' : 'Member'}
                              </span>
                            </td>
                            <td className="px-3 py-2.5">
                              {item.active ? (
                                <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                                  <CheckCircle2 className="w-3.5 h-3.5" /> Hoạt động
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 text-rose-600 font-medium">
                                  <UserX className="w-3.5 h-3.5" /> Tạm khóa
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-2.5 whitespace-nowrap">
                              {isAdminRow ? (
                                <span
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200"
                                  title="Tài khoản Quản trị viên luôn được bật quyền AI"
                                >
                                  <Sparkles className="w-3 h-3" />
                                  Mặc định bật
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  disabled={isTogglingAi}
                                  onClick={() => void handleToggleAi(item)}
                                  title={
                                    item.aiEnabled
                                      ? 'Bấm để tắt quyền sử dụng AI của tài khoản này'
                                      : 'Bấm để bật quyền sử dụng AI (3 Tầng) cho tài khoản này'
                                  }
                                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold border transition-colors disabled:opacity-50 ${
                                    item.aiEnabled
                                      ? 'bg-indigo-600 text-white border-indigo-600 hover:bg-indigo-700'
                                      : 'bg-white text-slate-600 border-slate-300 hover:border-indigo-400 hover:text-indigo-700'
                                  }`}
                                >
                                  <Sparkles className="w-3 h-3" />
                                  {isTogglingAi
                                    ? 'Đang lưu...'
                                    : item.aiEnabled
                                    ? 'Đang bật AI'
                                    : 'Chưa bật AI'}
                                </button>
                              )}
                            </td>
                            <td className="px-3 py-2.5 text-right tabular-nums font-medium text-slate-700">
                              {item.quotaLimitMB} MB
                            </td>
                            <td className="px-3 py-2.5 text-slate-600 max-w-[180px] truncate" title={item.note}>
                              {item.note || '—'}
                            </td>
                            <td className="px-3 py-2.5 text-slate-500 tabular-nums whitespace-nowrap">
                              {item.lastLoginAt
                                ? new Date(item.lastLoginAt).toLocaleString('vi-VN')
                                : 'Chưa đăng nhập'}
                            </td>
                            <td className="px-4 py-2.5 text-right whitespace-nowrap">
                              {isPrimary ? (
                                <div className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => handleStartEdit(item)}
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium text-indigo-700 bg-indigo-50 border border-indigo-200 hover:bg-indigo-100"
                                    title="Chỉnh sửa hạn mức Cloud và ghi chú (vai trò & trạng thái luôn được bảo vệ cứng)"
                                  >
                                    <Edit3 className="w-3 h-3" />
                                    Sửa
                                  </button>
                                  <span className="inline-flex items-center gap-1 text-[11px] text-amber-700 font-medium px-2 py-1 rounded-md bg-amber-50 border border-amber-200">
                                    <Lock className="w-3 h-3" /> Bảo vệ cứng
                                  </span>
                                </div>
                              ) : confirmDeleteEmail === item.email ? (
                                <span className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => void handleDeleteAllowed(item.email)}
                                    className="px-2 py-1 rounded bg-rose-600 text-white text-[11px] font-semibold"
                                  >
                                    Xác nhận xóa
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteEmail(null)}
                                    className="px-2 py-1 rounded border border-slate-300 text-slate-600 text-[11px]"
                                  >
                                    Hủy
                                  </button>
                                </span>
                              ) : (
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => handleStartEdit(item)}
                                    className="p-1.5 rounded-lg text-slate-500 hover:text-indigo-700 hover:bg-indigo-50"
                                    title="Chỉnh sửa quyền / hạn mức"
                                  >
                                    <Edit3 className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void handleToggleActive(item)}
                                    className={`px-2 py-1 rounded-lg text-[11px] font-medium ${
                                      item.active
                                        ? 'text-amber-700 hover:bg-amber-50'
                                        : 'text-emerald-700 hover:bg-emerald-50'
                                    }`}
                                  >
                                    {item.active ? 'Khóa' : 'Mở khóa'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteEmail(item.email)}
                                    className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                                    title="Thu hồi & xóa email"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                      {filteredAllowed.length === 0 && (
                        <tr>
                          <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                            {loading ? 'Đang tải danh sách...' : 'Chưa có email nào khớp bộ lọc.'}
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: PER-EMAIL USAGE METER */}
          {tab === 'usage' && (
            <div className="space-y-4">
              {usageSummary && (
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                    <div className="text-[11px] text-slate-500">Email cấp phép / Đã đăng nhập</div>
                    <div className="mt-1 text-lg font-bold text-slate-900 tabular-nums">
                      {usageSummary.totals.activeCount} / {usageSummary.totals.signedInCount}
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                    <div className="text-[11px] text-slate-500">Tổng cấu hình ĐV trên Cloud</div>
                    <div className="mt-1 text-lg font-bold text-slate-900 tabular-nums">
                      {usageSummary.totals.totalEntities} ĐV
                      {usageSummary.totals.totalInvoiceIndexes > 0 && (
                        <span className="text-xs font-medium text-amber-700 ml-1.5">
                          (+{usageSummary.totals.totalInvoiceIndexes} HĐ cũ)
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 p-3.5">
                    <div className="text-[11px] text-indigo-700">Ước tính Cloud Firestore toàn hệ thống</div>
                    <div className="mt-1 text-lg font-bold text-indigo-900 tabular-nums">
                      {formatBytes(usageSummary.totals.totalEstimatedCloudBytes)}
                    </div>
                  </div>
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5">
                    <div className="text-[11px] text-emerald-700">Tổng file hóa đơn gốc tại máy</div>
                    <div className="mt-1 text-lg font-bold text-emerald-900 tabular-nums">
                      {usageSummary.totals.totalLocalFiles} file · {formatBytes(usageSummary.totals.totalLocalBytes)}
                    </div>
                  </div>
                </div>
              )}

              <div className="rounded-xl border border-slate-200 overflow-hidden">
                <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs text-slate-600">
                  <span className="font-semibold text-slate-800">
                    Bảng đo dữ liệu theo Email (Cloud chỉ lưu cấu hình ĐV &amp; TK Thuế · File &amp; chỉ mục HĐ ở máy)
                  </span>
                  <span className="text-[11px] text-slate-500">
                    Bấm "Đo thực tế" để quét chính xác dữ liệu trên Firestore của email đó
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                      <tr>
                        <th className="text-left font-medium px-4 py-2.5">Email</th>
                        <th className="text-right font-medium px-3 py-2.5">Cấu hình ĐV</th>
                        <th className="text-right font-medium px-3 py-2.5">Kỳ cũ (Cloud)</th>
                        <th className="text-right font-medium px-3 py-2.5">HĐ cũ (Cloud)</th>
                        <th className="text-left font-medium px-3 py-2.5 min-w-[170px]">Cloud / Hạn mức</th>
                        <th className="text-right font-medium px-3 py-2.5">File gốc tại máy</th>
                        <th className="text-right font-medium px-4 py-2.5">Thao tác</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {usageRows.map((row) => {
                        const pct = Math.min(100, row.usagePercent);
                        const barColor =
                          row.usagePercent >= 90
                            ? 'bg-rose-500'
                            : row.usagePercent >= 75
                            ? 'bg-amber-500'
                            : 'bg-indigo-600';
                        return (
                          <tr key={row.email} className="hover:bg-slate-50">
                            <td className="px-4 py-2.5">
                              <div className="font-semibold text-slate-900 flex items-center gap-1.5">
                                {row.email === PRIMARY_ADMIN_EMAIL && (
                                  <Crown className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                                )}
                                <span>{row.email}</span>
                              </div>
                              <div className="text-[11px] text-slate-500">
                                {row.uid ? `UID: ${row.uid.slice(0, 12)}…` : 'Chưa đăng nhập'}
                              </div>
                            </td>
                            <td className="px-3 py-2.5 text-right tabular-nums font-medium">{row.entityCount}</td>
                            <td className="px-3 py-2.5 text-right tabular-nums">{row.summaryCount}</td>
                            <td className="px-3 py-2.5 text-right tabular-nums font-medium">
                              {row.invoiceIndexCount}
                            </td>
                            <td className="px-3 py-2.5">
                              <div className="flex items-center justify-between text-[11px] tabular-nums mb-1">
                                <span className="font-semibold text-slate-800">
                                  {formatBytes(row.estimatedCloudBytes)}
                                </span>
                                <span className="text-slate-500">
                                  {row.usagePercent.toFixed(1)}% / {row.quotaLimitMB} MB
                                </span>
                              </div>
                              <div className="w-full h-1.5 rounded-full bg-slate-200 overflow-hidden">
                                <div className={`h-full rounded-full ${barColor}`} style={{ width: `${pct}%` }} />
                              </div>
                            </td>
                            <td className="px-3 py-2.5 text-right tabular-nums text-slate-700 whitespace-nowrap">
                              <div className="inline-flex items-center gap-1">
                                <HardDrive className="w-3 h-3 text-slate-400" />
                                {row.localFileCount} file ({formatBytes(row.localTotalBytes)})
                              </div>
                            </td>
                            <td className="px-4 py-2.5 text-right whitespace-nowrap space-x-1">
                              <button
                                type="button"
                                disabled={!row.uid || recountingUid === row.uid}
                                onClick={() => void handleRecountRow(row)}
                                className="px-2 py-1 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 text-[11px] font-medium disabled:opacity-40"
                              >
                                {recountingUid === row.uid ? 'Đang đo...' : 'Đo thực tế'}
                              </button>
                              <button
                                type="button"
                                disabled={!row.uid}
                                onClick={() => void handleInspectRow(row)}
                                className="px-2 py-1 rounded-lg bg-indigo-50 text-indigo-700 hover:bg-indigo-100 text-[11px] font-semibold disabled:opacity-40"
                              >
                                Tra cứu
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* TAB 3: INSPECTOR / EXPORT / CLEANUP */}
          {tab === 'inspector' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              {/* Left list of emails */}
              <div className="lg:col-span-4 rounded-xl border border-slate-200 overflow-hidden">
                <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-700">
                  Chọn Email để tra cứu dữ liệu Cloud
                </div>
                <div className="divide-y divide-slate-100 max-h-[420px] overflow-y-auto">
                  {usageRows.map((row) => {
                    const selected = selectedRow?.email === row.email;
                    return (
                      <button
                        key={row.email}
                        type="button"
                        onClick={() => void handleInspectRow(row)}
                        className={`w-full text-left px-3.5 py-2.5 transition-colors ${
                          selected ? 'bg-indigo-50' : 'hover:bg-slate-50'
                        }`}
                      >
                        <div className="text-xs font-semibold text-slate-900 truncate">{row.email}</div>
                        <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                          {row.uid
                            ? `${row.entityCount} ĐV${
                                row.invoiceIndexCount > 0 ? ` · ${row.invoiceIndexCount} HĐ cũ` : ''
                              } · ${formatBytes(row.estimatedCloudBytes)}`
                            : 'Chưa từng đăng nhập Online'}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Right details */}
              <div className="lg:col-span-8 rounded-xl border border-slate-200 p-4 space-y-4">
                {!selectedRow ? (
                  <div className="py-12 text-center text-xs text-slate-500">
                    Chọn một email ở danh sách bên trái để xem cấu hình ĐV &amp; TK Thuế trên Cloud, xuất JSON hoặc dọn dữ liệu.
                  </div>
                ) : !selectedRow.uid ? (
                  <div className="py-12 text-center text-xs text-slate-500">
                    Email <strong>{selectedRow.email}</strong> chưa đăng nhập Online nên chưa phát sinh bản ghi nào trên Firestore.
                  </div>
                ) : inspectLoading ? (
                  <div className="py-12 text-center text-xs text-slate-500">
                    Đang tải chi tiết dữ liệu Cloud cho {selectedRow.email}...
                  </div>
                ) : inspectedData ? (
                  <>
                    <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-slate-200">
                      <div>
                        <h3 className="text-sm font-bold text-slate-900">{selectedRow.email}</h3>
                        <p className="text-[11px] text-slate-500 font-mono">UID: {selectedRow.uid}</p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={handleExportInspectedJson}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800"
                        >
                          <Download className="w-3.5 h-3.5" />
                          Xuất JSON Cloud
                        </button>

                        {(inspectedData.summaries.length > 0 || inspectedData.invoiceIndexes.length > 0) && (
                          <button
                            type="button"
                            disabled={cleaningUp}
                            onClick={() => void handleCleanupLegacyInvoiceData(selectedRow.uid!, selectedRow.email)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-300 bg-amber-50 text-amber-900 text-xs font-semibold hover:bg-amber-100 disabled:opacity-60"
                            title="Xóa toàn bộ chỉ mục hóa đơn & kỳ tổng hợp cũ trên Cloud, giữ nguyên danh sách doanh nghiệp & tài khoản Thuế"
                          >
                            <Trash2 className="w-3.5 h-3.5 text-amber-700" />
                            {cleaningUp ? 'Đang dọn...' : 'Dọn chỉ mục HĐ & kỳ cũ'}
                          </button>
                        )}

                        {confirmCleanupUid === selectedRow.uid ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={cleaningUp}
                              onClick={() => void handleCleanupUserCloud(selectedRow.uid!, selectedRow.email)}
                              className="px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700 disabled:opacity-60"
                            >
                              {cleaningUp ? 'Đang dọn...' : 'Xác nhận dọn sạch Cloud'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmCleanupUid(null)}
                              className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs text-slate-700"
                            >
                              Hủy
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmCleanupUid(selectedRow.uid)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-200 bg-rose-50 text-rose-700 text-xs font-semibold hover:bg-rose-100"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Dọn toàn bộ Cloud
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Policy notice when legacy Cloud invoice data still exists */}
                    {(inspectedData.summaries.length > 0 || inspectedData.invoiceIndexes.length > 0) && (
                      <div className="rounded-lg border border-amber-200 bg-amber-50/80 px-3 py-2 text-[11px] text-amber-900 flex items-start gap-2">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                        <span>
                          Tài khoản này còn{' '}
                          <strong>
                            {inspectedData.summaries.length} kỳ tổng hợp &amp; {inspectedData.invoiceIndexes.length} chỉ mục hóa đơn
                          </strong>{' '}
                          từ phiên bản cũ. Hệ thống hiện đã chuyển 100% file &amp; chỉ mục hóa đơn về lưu tại máy — bấm{' '}
                          <strong>"Dọn chỉ mục HĐ &amp; kỳ cũ"</strong> để giải phóng dung lượng Cloud mà vẫn giữ nguyên cấu hình đơn vị &amp; TK Thuế.
                        </span>
                      </div>
                    )}

                    {/* Quick counts */}
                    <div className="grid grid-cols-3 gap-2.5 text-center">
                      <div className="rounded-lg bg-indigo-50/60 border border-indigo-200 p-2.5">
                        <div className="text-[11px] text-indigo-700">Cấu hình đơn vị &amp; TK Thuế</div>
                        <div className="text-base font-bold text-slate-900 tabular-nums">
                          {inspectedData.entities.length}
                        </div>
                      </div>
                      <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5">
                        <div className="text-[11px] text-slate-500">Kỳ tổng hợp cũ (Cloud)</div>
                        <div className="text-base font-bold text-slate-900 tabular-nums">
                          {inspectedData.summaries.length}
                        </div>
                      </div>
                      <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5">
                        <div className="text-[11px] text-slate-500">Chỉ mục HĐ cũ (Cloud)</div>
                        <div className="text-base font-bold text-slate-900 tabular-nums">
                          {inspectedData.invoiceIndexes.length}
                        </div>
                      </div>
                    </div>

                    {/* Entities list */}
                    <div>
                      <h4 className="text-xs font-semibold text-slate-700 mb-1.5">
                        Danh sách cấu hình doanh nghiệp &amp; TK tải hóa đơn trên Cloud
                      </h4>
                      {inspectedData.entities.length === 0 ? (
                        <p className="text-xs text-slate-400">Chưa có đơn vị nào.</p>
                      ) : (
                        <div className="space-y-1.5 max-h-48 overflow-y-auto">
                          {inspectedData.entities.map((ent) => (
                            <div
                              key={ent.id}
                              className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-slate-200 text-xs"
                            >
                              <div className="min-w-0">
                                <div className="font-semibold text-slate-800 truncate">{ent.tenDonVi}</div>
                                <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5">
                                  <span>
                                    MST: {ent.mst || '—'} · {ent.cheDoKeToan}
                                  </span>
                                  {ent.gdtSavedAccount ? (
                                    <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                                      <KeyRound className="w-3 h-3" />
                                      TK Thuế: {ent.gdtSavedAccount.username} (AES-256)
                                    </span>
                                  ) : (
                                    <span className="text-slate-400">Chưa lưu TK Thuế</span>
                                  )}
                                </div>
                              </div>
                              <span className="text-[11px] font-mono text-slate-400 shrink-0">{ent.id}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Legacy summaries preview — only shown when legacy docs exist */}
                    {inspectedData.summaries.length > 0 && (
                      <div>
                        <h4 className="text-xs font-semibold text-slate-700 mb-1.5">
                          Bản ghi kỳ tổng hợp cũ còn trên Cloud ({inspectedData.summaries.length})
                        </h4>
                        <div className="overflow-x-auto max-h-44 overflow-y-auto rounded-lg border border-slate-200">
                          <table className="w-full text-[11px]">
                            <thead className="bg-slate-50 text-slate-500 border-b border-slate-200 sticky top-0">
                              <tr>
                                <th className="text-left px-2.5 py-1.5">Kỳ</th>
                                <th className="text-right px-2.5 py-1.5">Doanh thu</th>
                                <th className="text-right px-2.5 py-1.5">Chi phí</th>
                                <th className="text-right px-2.5 py-1.5">HĐ Mua / Bán</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {inspectedData.summaries.slice(0, 20).map((s) => (
                                <tr key={s.id}>
                                  <td className="px-2.5 py-1.5 font-mono font-medium">{s.periodKey}</td>
                                  <td className="px-2.5 py-1.5 text-right tabular-nums">
                                    {s.tongDoanhThu.toLocaleString('vi-VN')}
                                  </td>
                                  <td className="px-2.5 py-1.5 text-right tabular-nums">
                                    {s.tongChiPhi.toLocaleString('vi-VN')}
                                  </td>
                                  <td className="px-2.5 py-1.5 text-right tabular-nums">
                                    {s.soLuongHDMua} / {s.soLuongHDBan}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}
                  </>
                ) : null}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
