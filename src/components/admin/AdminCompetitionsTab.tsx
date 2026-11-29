import React, { useState, useMemo } from 'react';
import {
  Trophy,
  Search,
  Trash2,
  Download,
  CheckCircle2,
  Clock,
  Users,
  Sparkles,
  Loader2,
  AlertCircle,
  X,
} from 'lucide-react';
import {
  dataService,
  DBGameSession,
  getSessionRoundCategoryNames,
  isMeaningfulCompetitionSession,
  isPermissionDeniedError,
} from '../../lib/dataService';
import { auth } from '../../lib/firebase';
import { authService } from '../../services/authService';
import { Category } from '../../types';

interface AdminCompetitionsTabProps {
  sessions: DBGameSession[];
  categories?: Category[];
  actorEmail: string;
}

export const AdminCompetitionsTab: React.FC<AdminCompetitionsTabProps> = ({
  sessions,
  categories = [],
  actorEmail,
}) => {
  const [search, setSearch] = useState('');
  const [filterStatus, setFilterStatus] = useState<'all' | 'completed' | 'active'>('all');
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [cleaningZero, setCleaningZero] = useState(false);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Immediately exclude 0-0 / unstarted / placeholder trial sessions from display & stats
  const meaningfulSessions = useMemo(
    () => sessions.filter((s) => isMeaningfulCompetitionSession(s)),
    [sessions]
  );

  const zeroScoreCount = Math.max(0, sessions.length - meaningfulSessions.length);

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return meaningfulSessions.filter((s) => {
      if (filterStatus === 'completed' && !s.isCompleted) return false;
      if (filterStatus === 'active' && s.isCompleted) return false;
      if (!term) return true;
      const teamMatch = (s.teams || []).some((t) => t.name.toLowerCase().includes(term));
      const roundCats = getSessionRoundCategoryNames(s, categories);
      const catMatch = roundCats.some((c) => c.toLowerCase().includes(term));
      return teamMatch || catMatch;
    });
  }, [meaningfulSessions, categories, search, filterStatus]);

  const handleDelete = async (session: DBGameSession) => {
    if (!session.id) return;
    setDeletingId(session.id);
    setBanner(null);

    const runDelete = async () => {
      await dataService.deleteSession(session.id!);
      await dataService.logActivity({
        action: 'حذف سجل مسابقة',
        targetType: 'competition',
        targetName: (session.teams || []).map((t) => t.name).join(' × '),
        actorEmail,
      });
    };

    try {
      await runDelete();
      setBanner({ type: 'success', text: 'تم حذف سجل المسابقة بنجاح.' });
    } catch (err: any) {
      if (isPermissionDeniedError(err) && !auth.currentUser) {
        const linked = await authService.linkFirebaseCloudSession();
        if (linked.success) {
          try {
            await runDelete();
            setBanner({ type: 'success', text: 'تم تفعيل الصلاحية وحذف سجل المسابقة بنجاح.' });
            return;
          } catch (retryErr: any) {
            setBanner({ type: 'error', text: retryErr?.message || 'تعذر حذف السجل.' });
            return;
          }
        }
        setBanner({
          type: 'error',
          text: linked.error || 'يرجى تفعيل صلاحية الحذف عبر Google من الشريط العلوي أولاً.',
        });
      } else {
        setBanner({
          type: 'error',
          text: isPermissionDeniedError(err)
            ? 'يرجى تفعيل صلاحية الحذف عبر حساب Google المعتمد.'
            : err?.message || 'تعذر حذف سجل المسابقة.',
        });
      }
    } finally {
      setDeletingId(null);
    }
  };

  const handlePurgeZeroScoreSessions = async () => {
    if (cleaningZero) return;
    setCleaningZero(true);
    setBanner(null);

    const runCleanup = async () => {
      const { deletedCount } = await dataService.purgeZeroScoreSessions();
      if (deletedCount > 0) {
        await dataService.logActivity({
          action: 'تنظيف السجلات التجريبية الصفرية (0-0)',
          targetType: 'competition',
          targetName: `${deletedCount} سجل صفري`,
          actorEmail,
        });
      }
      return deletedCount;
    };

    try {
      const deletedCount = await runCleanup();
      setBanner({
        type: 'success',
        text:
          deletedCount > 0
            ? `تم تنظيف وحذف ${deletedCount} سجل تجريبي بنتيجة (0 - 0) من قاعدة البيانات بنجاح.`
            : 'لا توجد أي سجلات تجريبية صفرية (0 - 0) في قاعدة البيانات حالياً.',
      });
    } catch (err: any) {
      if (isPermissionDeniedError(err) && !auth.currentUser) {
        const linked = await authService.linkFirebaseCloudSession();
        if (linked.success) {
          try {
            const deletedCount = await runCleanup();
            setBanner({
              type: 'success',
              text:
                deletedCount > 0
                  ? `تم تفعيل الصلاحية وتنظيف ${deletedCount} سجل تجريبي (0 - 0) بنجاح.`
                  : 'لا توجد سجلات تجريبية صفرية حالياً.',
            });
            return;
          } catch (retryErr: any) {
            setBanner({ type: 'error', text: retryErr?.message || 'تعذر تنظيف السجلات التجريبية.' });
            return;
          }
        }
        setBanner({
          type: 'error',
          text: linked.error || 'يرجى تفعيل صلاحية الحذف عبر Google من الشريط العلوي أولاً.',
        });
      } else {
        setBanner({
          type: 'error',
          text: isPermissionDeniedError(err)
            ? 'يرجى تفعيل صلاحية الحذف عبر حساب Google المعتمد من الشريط العلوي أولاً.'
            : err?.message || 'حدث خطأ أثناء تنظيف السجلات التجريبية.',
        });
      }
    } finally {
      setCleaningZero(false);
    }
  };

  const handleExportCSV = () => {
    let csv = '\ufeffالتاريخ,الحالة,الفرق والنتائج,المشاركون,أقسام الجولة (6 كحد أقصى)\n';
    filtered.forEach((s) => {
      const date = s.createdAt?.toDate ? s.createdAt.toDate().toLocaleString('ar-SA') : 'غير محدد';
      const teamsStr = (s.teams || []).map((t) => `${t.name}: ${t.score}`).join(' | ');
      const playersStr = (s.teams || [])
        .map((t) => (t.participants || []).join('، '))
        .filter(Boolean)
        .join(' | ');
      const cats = getSessionRoundCategoryNames(s, categories).join(' - ');
      csv += `"${date}","${s.isCompleted ? 'مكتملة' : 'جارية'}","${teamsStr}","${playersStr}","${cats}"\n`;
    });
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `سجل_المسابقات_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6 text-right">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display font-extrabold text-2xl text-[#0B192C]">إدارة المسابقات والجولات</h2>
          <p className="text-xs text-slate-600 mt-0.5">
            متابعة الجولات الفعلية ذات النتائج المسجلة فقط ({meaningfulSessions.length} جولة فعلية)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={cleaningZero}
            onClick={handlePurgeZeroScoreSessions}
            className="px-4 py-2.5 bg-amber-50 hover:bg-amber-100 disabled:opacity-50 text-amber-900 border border-amber-300 text-xs font-extrabold rounded-xl flex items-center gap-2 cursor-pointer transition-colors"
            title="حذف جميع الجلسات التجريبية السابقة التي انتهت بنتيجة 0 - 0 من قاعدة البيانات"
          >
            {cleaningZero ? (
              <Loader2 className="w-4 h-4 animate-spin text-amber-700" />
            ) : (
              <Sparkles className="w-4 h-4 text-amber-700" />
            )}
            <span>
              {cleaningZero ? 'جاري تنظيف السجلات...' : 'تنظيف السجلات التجريبية (0-0) 🧹'}
            </span>
            {!cleaningZero && zeroScoreCount > 0 && (
              <span className="px-1.5 py-0.5 rounded-md bg-amber-900 text-amber-100 font-mono text-[10px]">
                {zeroScoreCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={handleExportCSV}
            className="px-4 py-2.5 bg-[#0B192C] hover:bg-[#13253E] text-white text-xs font-bold rounded-xl flex items-center gap-2 cursor-pointer"
          >
            <Download className="w-4 h-4 text-[#C9A24D]" />
            <span>تصدير السجل (CSV)</span>
          </button>
        </div>
      </div>

      {banner && (
        <div
          className={`p-3.5 rounded-xl border text-xs font-bold flex items-center justify-between gap-2 ${
            banner.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          <div className="flex items-center gap-2">
            {banner.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            )}
            <span>{banner.text}</span>
          </div>
          <button type="button" onClick={() => setBanner(null)} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      <div className="surface-card rounded-2xl p-4 flex flex-col sm:flex-row gap-3 justify-between">
        <div className="flex gap-2">
          {(['all', 'completed', 'active'] as const).map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => setFilterStatus(k)}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold cursor-pointer ${
                filterStatus === k ? 'bg-[#0B192C] text-white' : 'bg-[#FAF7F2] text-slate-700 border border-[#E6DFD1]'
              }`}
            >
              {k === 'all' ? 'الكل' : k === 'completed' ? 'مكتملة' : 'قيد اللعب'}
            </button>
          ))}
        </div>

        <div className="relative sm:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="بحث باسم الفريق أو القسم..."
            className="w-full pr-9 pl-3 py-2 rounded-xl bg-[#FAF7F2] border border-[#E6DFD1] text-xs font-semibold text-[#0B192C] focus:outline-none focus:border-[#C9A24D]"
          />
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="surface-card rounded-2xl p-10 text-center text-slate-400">
          <Trophy className="w-10 h-10 mx-auto mb-2 opacity-40" />
          <p className="font-bold text-sm">لا توجد مسابقات فعلية مسجلة مطابقة للبحث.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((s) => {
            const dateLabel = s.createdAt?.toDate ? s.createdAt.toDate().toLocaleString('ar-SA') : 'جلسة حديثة';
            const roundCategories = getSessionRoundCategoryNames(s, categories);
            return (
              <div key={s.id} className="surface-card rounded-2xl p-5 flex flex-col md:flex-row justify-between gap-4">
                <div className="space-y-3 flex-1">
                  <div className="flex flex-wrap items-center gap-3 text-xs">
                    <span className="font-bold text-slate-500">{dateLabel}</span>
                    <span
                      className={`inline-flex items-center gap-1 font-bold ${
                        s.isCompleted ? 'text-emerald-700' : 'text-[#9B7729]'
                      }`}
                    >
                      {s.isCompleted ? <CheckCircle2 className="w-3.5 h-3.5" /> : <Clock className="w-3.5 h-3.5" />}
                      {s.isCompleted ? 'مكتملة' : 'قيد التنفيذ'}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {(s.teams || []).map((t, idx) => (
                      <div key={idx} className="p-3 rounded-xl bg-[#FAF7F2] border border-[#E6DFD1] flex items-center justify-between">
                        <div>
                          <div className="font-bold text-sm text-[#0B192C]">{t.name}</div>
                          {t.participants && t.participants.length > 0 && (
                            <div className="text-[11px] text-slate-500 flex items-center gap-1 mt-0.5">
                              <Users className="w-3 h-3" />
                              <span>{t.participants.join('، ')}</span>
                            </div>
                          )}
                        </div>
                        <div className="font-mono font-extrabold text-xl text-[#0B192C] tabular-nums">{t.score}</div>
                      </div>
                    ))}
                  </div>

                  {roundCategories.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 text-[11px] text-slate-600">
                      {roundCategories.map((c, idx) => (
                        <span key={idx} className="px-2.5 py-1 rounded-lg bg-white border border-[#E6DFD1]">
                          {c}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-end">
                  <button
                    type="button"
                    disabled={deletingId === s.id}
                    onClick={() => handleDelete(s)}
                    className="px-3.5 py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 rounded-xl text-xs font-bold flex items-center gap-1.5 border border-rose-200 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>حذف السجل</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
