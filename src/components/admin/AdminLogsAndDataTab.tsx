import React, { useState, useEffect } from 'react';
import {
  Download,
  Upload,
  Save,
  Volume2,
  RotateCcw,
  Activity,
  BarChart3,
  CheckCircle2,
  Loader2,
  Image as ImageIcon,
  Smartphone,
  Trash2,
  RefreshCw,
  AlertTriangle,
  Sparkles,
  KeyRound,
  Zap,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { ActivityLogEntry, Category } from '../../types';
import {
  dataService,
  DBAppSettings,
  DBGameSession,
  formatFriendlyArabicError,
  isCompletedCompetitionSession,
  isMeaningfulCompetitionSession,
  isNetworkOrOfflineError,
} from '../../lib/dataService';
import { dispatchQuestionsPurgedEvent } from '../../lib/adminSessionGuard';
import { authService } from '../../services/authService';
import { questionHistoryService } from '../../services/questionHistoryService';
import { BRAND_ASSETS } from '../../lib/assets';
import { ResetQuestionsModal } from './ResetQuestionsModal';
import type { AdminTabKey } from './AdminOverviewTab';
import {
  appendLogoCacheBuster,
  isValidCustomLogoUrl,
  makeAppShortName,
  optimizeLogoImage,
  syncDynamicPwaBranding,
} from '../../services/pwaBrandingService';
import {
  DEFAULT_SOUND_VOLUMES,
  normalizeSoundVolumes,
  SOUND_CATEGORY_META,
  SoundCategory,
  soundService,
  SoundVolumes,
} from '../../services/soundService';
import {
  clearLocalGeminiApiKey,
  fetchServerGeminiKeyDiagnostics,
  GeminiApiKeyDiagnostics,
  GeminiApiKeyTestResult,
  getGeminiKeyDiagnostics,
  testActiveGeminiKey,
} from '../../services/twelverKnowledgeGenerator';

interface AdminLogsAndDataTabProps {
  mode: 'reports' | 'activity_logs' | 'general_settings';
  categories: Category[];
  sessions: DBGameSession[];
  activityLogs: ActivityLogEntry[];
  settings: DBAppSettings;
  actorEmail: string;
  onNavigateTab?: (tab: AdminTabKey) => void;
}

export const AdminLogsAndDataTab: React.FC<AdminLogsAndDataTabProps> = ({
  mode,
  categories,
  sessions,
  activityLogs,
  settings,
  actorEmail,
  onNavigateTab,
}) => {
  const [compName, setCompName] = useState(settings.competitionName || 'مسابقة ابوالفواطم');
  const [compSlogan, setCompSlogan] = useState(
    settings.competitionSlogan || 'منصة ثقافية معرفية تنافسية مستندة إلى المصادر المعتبرة'
  );
  const [logoUrl, setLogoUrl] = useState(settings.logoUrl || '');
  const [logo192Url, setLogo192Url] = useState(settings.logo192Url || '');
  const [logoMetaInfo, setLogoMetaInfo] = useState<string | null>(null);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [applyingIcon, setApplyingIcon] = useState(false);
  const [correctUrl, setCorrectUrl] = useState(settings.correctSoundUrl || '');
  const [wrongUrl, setWrongUrl] = useState(settings.wrongSoundUrl || '');
  const [victoryUrl, setVictoryUrl] = useState(settings.victorySoundUrl || '');
  const [turnTransferUrl, setTurnTransferUrl] = useState(settings.turnTransferSoundUrl || '');
  const [timeoutUrl, setTimeoutUrl] = useState(settings.timeoutSoundUrl || '');
  const [soundVolumes, setSoundVolumes] = useState<SoundVolumes>(() =>
    normalizeSoundVolumes(settings.soundVolumes)
  );
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [purgeModalOpen, setPurgeModalOpen] = useState(false);
  const [purgeBusy, setPurgeBusy] = useState(false);
  const [purgeProgress, setPurgeProgress] = useState<string | null>(null);
  const [purgeError, setPurgeError] = useState<string | null>(null);
  const [justPurged, setJustPurged] = useState(false);

  // Active Gemini API Key Diagnostics (read-only masked preview + live test + clear local override)
  const [keyDiag, setKeyDiag] = useState<GeminiApiKeyDiagnostics>(() => getGeminiKeyDiagnostics());
  const [testingKey, setTestingKey] = useState(false);
  const [keyTestResult, setKeyTestResult] = useState<GeminiApiKeyTestResult | null>(null);

  const refreshKeyDiagnostics = async () => {
    const updated = await fetchServerGeminiKeyDiagnostics();
    setKeyDiag(updated);
  };

  useEffect(() => {
    if (mode === 'general_settings') {
      void fetchServerGeminiKeyDiagnostics().then(setKeyDiag);
    }
  }, [mode]);

  const handleTestActiveGeminiKey = async () => {
    if (testingKey) return;
    setTestingKey(true);
    setKeyTestResult(null);
    try {
      const result = await testActiveGeminiKey();
      setKeyTestResult(result);
      const updated = await fetchServerGeminiKeyDiagnostics();
      setKeyDiag(updated);
    } finally {
      setTestingKey(false);
    }
  };

  const handleClearLocalGeminiKey = async () => {
    const removed = clearLocalGeminiApiKey();
    const updated = await fetchServerGeminiKeyDiagnostics();
    setKeyDiag(updated);
    setKeyTestResult(null);
    setNotice(
      removed
        ? updated.hasKey
          ? `تم حذف المفتاح المحلي بنجاح والرجوع للاعتماد على ${updated.sourceLabel} (${updated.maskedKey}).`
          : 'تم حذف المفتاح المحلي من المتصفح بنجاح. لا يوجد حالياً مفتاح في متغيرات البيئة.'
        : updated.hasKey
          ? `لا يوجد مفتاح محلي محفوظ؛ التطبيق يعتمد بالفعل على ${updated.sourceLabel} (${updated.maskedKey}).`
          : 'لا يوجد مفتاح محلي محفوظ في المتصفح.'
    );
    if (removed) {
      try {
        await dataService.logActivity({
          action: 'حذف مفتاح Gemini المحلي والرجوع لمتغيرات البيئة',
          targetType: 'settings',
          actorEmail,
        });
      } catch {
        // Non-blocking activity log
      }
    }
  };

  const totalQuestionsCount = categories.reduce((sum, c) => sum + (c.questions || []).length, 0);
  const approvedQuestionsCount = categories.reduce(
    (sum, c) => sum + (c.questions || []).filter((q) => !q.reviewStatus || q.reviewStatus === 'approved').length,
    0
  );

  useEffect(() => {
    setCompName(settings.competitionName || 'مسابقة ابوالفواطم');
    setCompSlogan(
      settings.competitionSlogan || 'منصة ثقافية معرفية تنافسية مستندة إلى المصادر المعتبرة'
    );
    setLogoUrl(settings.logoUrl || '');
    setLogo192Url(settings.logo192Url || '');
    setCorrectUrl(settings.correctSoundUrl || '');
    setWrongUrl(settings.wrongSoundUrl || '');
    setVictoryUrl(settings.victorySoundUrl || '');
    setTurnTransferUrl(settings.turnTransferSoundUrl || '');
    setTimeoutUrl(settings.timeoutSoundUrl || '');
    setSoundVolumes(normalizeSoundVolumes(settings.soundVolumes));
  }, [settings]);

  const handleUploadLogoFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setNotice('يرجى اختيار ملف صورة صالح (PNG أو JPG أو WebP).');
      return;
    }
    setUploadingLogo(true);
    setNotice(null);
    setLogoMetaInfo(null);
    try {
      const optimized = await optimizeLogoImage(file);
      const kb512 = Math.max(1, Math.round(optimized.bytes512 / 1024));
      const kb192 = Math.max(1, Math.round(optimized.bytes192 / 1024));
      setLogoUrl(optimized.logo512);
      setLogo192Url(optimized.logo192);
      setLogoMetaInfo(`512×512 (${kb512} KB) • 192×192 (${kb192} KB) • PNG`);
      setNotice(
        `تم تجهيز الشعار بصيغة PNG خفيفة بمقاسي 512×512 (${kb512} كيلوبايت) و192×192 (${kb192} كيلوبايت). اضغط «تحديث أيقونة التطبيق» أو «حفظ الإعدادات» لتفعيلها فوراً في نافذة التثبيت.`
      );
    } catch {
      setNotice('تعذر معالجة ملف الصورة. يرجى المحاولة بصورة أخرى.');
    } finally {
      setUploadingLogo(false);
    }
  };

  const handleRefreshAppIcon = async () => {
    setApplyingIcon(true);
    setNotice(null);
    try {
      const nowStamp = Date.now();
      const trimmedLogo = logoUrl.trim();
      const trimmedLogo192 = logo192Url.trim();
      const cacheBustedLogo =
        trimmedLogo && isValidCustomLogoUrl(trimmedLogo)
          ? appendLogoCacheBuster(trimmedLogo, nowStamp)
          : '';
      const cacheBustedLogo192 =
        trimmedLogo192 && isValidCustomLogoUrl(trimmedLogo192)
          ? appendLogoCacheBuster(trimmedLogo192, nowStamp)
          : cacheBustedLogo;
      const resolvedName = compName.trim() || 'مسابقة ابوالفواطم';
      const resolvedSlogan = compSlogan.trim();

      await dataService.updateSettings({
        competitionName: resolvedName,
        competitionSlogan: resolvedSlogan,
        logoUrl: cacheBustedLogo,
        logo192Url: cacheBustedLogo ? cacheBustedLogo192 : '',
        logoUpdatedAt: nowStamp,
      });

      await syncDynamicPwaBranding(
        {
          logoUrl: cacheBustedLogo,
          logo192Url: cacheBustedLogo ? cacheBustedLogo192 : '',
          logoUpdatedAt: nowStamp,
          competitionName: resolvedName,
          competitionSlogan: resolvedSlogan,
        },
        { force: true }
      );

      await dataService.logActivity({
        action: 'تحديث وتوحيد أيقونة تثبيت التطبيق (PWA Dynamic Manifest 512/192 PNG)',
        targetType: 'settings',
        actorEmail,
      });

      setLogoUrl(cacheBustedLogo);
      setLogo192Url(cacheBustedLogo ? cacheBustedLogo192 : '');
      setNotice(
        'تم تحديث أيقونة التطبيق وملف التثبيت (Dynamic Manifest) بنجاح بمقاسي 192×192 و512×512 PNG — ستظهر الأيقونة الجديدة فوراً في نافذة تثبيت التطبيق.'
      );
    } catch {
      setNotice('تعذر تحديث أيقونة التطبيق حالياً. تحقق من الاتصال أو صلاحية الصورة.');
    } finally {
      setApplyingIcon(false);
    }
  };

  const handleSaveGeneral = async () => {
    setSaving(true);
    setNotice(null);
    try {
      const nowStamp = Date.now();
      const trimmedLogo = logoUrl.trim();
      const trimmedLogo192 = logo192Url.trim();
      const cacheBustedLogo =
        trimmedLogo && isValidCustomLogoUrl(trimmedLogo)
          ? appendLogoCacheBuster(trimmedLogo, nowStamp)
          : '';
      const cacheBustedLogo192 =
        trimmedLogo192 && isValidCustomLogoUrl(trimmedLogo192)
          ? appendLogoCacheBuster(trimmedLogo192, nowStamp)
          : cacheBustedLogo;
      const resolvedName = compName.trim() || 'مسابقة ابوالفواطم';
      const resolvedSlogan = compSlogan.trim();

      await dataService.updateSettings({
        competitionName: resolvedName,
        competitionSlogan: resolvedSlogan,
        logoUrl: cacheBustedLogo,
        logo192Url: cacheBustedLogo ? cacheBustedLogo192 : '',
        logoUpdatedAt: nowStamp,
        correctSoundUrl: correctUrl.trim(),
        wrongSoundUrl: wrongUrl.trim(),
        victorySoundUrl: victoryUrl.trim(),
        turnTransferSoundUrl: turnTransferUrl.trim(),
        timeoutSoundUrl: timeoutUrl.trim(),
        soundVolumes,
      });

      await syncDynamicPwaBranding(
        {
          logoUrl: cacheBustedLogo,
          logo192Url: cacheBustedLogo ? cacheBustedLogo192 : '',
          logoUpdatedAt: nowStamp,
          competitionName: resolvedName,
          competitionSlogan: resolvedSlogan,
        },
        { force: true }
      );

      await dataService.logActivity({
        action: 'تحديث الإعدادات العامة وشعار التطبيق المحسّن (PWA 512/192) والصوتيات',
        targetType: 'settings',
        actorEmail,
      });
      setLogoUrl(cacheBustedLogo);
      setLogo192Url(cacheBustedLogo ? cacheBustedLogo192 : '');
      setNotice('تم حفظ الإعدادات وتوحيد شعار وأيقونة تثبيت التطبيق (512×512 و192×192 PNG) وتجاوز الكاش تلقائياً.');
    } finally {
      setSaving(false);
    }
  };

  const handleDownloadBackup = async () => {
    setExporting(true);
    try {
      const backup = await dataService.exportFullBackup();
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `abo_alfawazem_backup_${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      await dataService.logActivity({
        action: 'تصدير نسخة احتياطية كاملة (JSON)',
        targetType: 'settings',
        actorEmail,
      });
      setNotice('تم تنزيل النسخة الاحتياطية الكاملة بنجاح.');
    } finally {
      setExporting(false);
    }
  };

  const handleImportBackup = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const json = JSON.parse(text);
      if (Array.isArray(json.categories)) {
        await dataService.seedInitialData(json.categories);
      }
      if (Array.isArray(json.approvedSources)) {
        await dataService.seedInitialSources(json.approvedSources);
      }
      await dataService.logActivity({
        action: 'استعادة آمنة لنسخة احتياطية (دمج دون حذف)',
        targetType: 'settings',
        actorEmail,
      });
      setNotice('تمت الاستعادة والدمج بنجاح دون فقدان أي بيانات حالية.');
    } catch {
      setNotice('ملف النسخة الاحتياطية غير صالح.');
    }
  };

  const handleConfirmPurgeAll = async () => {
    if (purgeBusy) return;
    setPurgeBusy(true);
    setPurgeError(null);
    setNotice(null);

    try {
      const currentAdmin = authService.getCurrentUser();
      if (!currentAdmin) {
        setPurgeError('يجب تسجيل الدخول بحساب الإدارة المعتمد لإتمام عملية التصفير.');
        return;
      }

      setPurgeProgress('جاري فحص الأقسام وتجهيز دفعات الحذف...');
      let deletedCount = 0;
      let categoryCount = 0;
      let cloudNetworkError: any = null;

      try {
        const result = await dataService.purgeAllQuestions((info) => {
          if (info.totalToDelete > 0) {
            setPurgeProgress(`جاري الحذف... ${info.deletedSoFar} / ${info.totalToDelete} سؤال`);
          } else {
            setPurgeProgress(`جاري مسح الأقسام (${info.processedCategories} / ${info.totalCategories})...`);
          }
        });
        deletedCount = result.deletedCount;
        categoryCount = result.categoryCount;
      } catch (cloudErr: any) {
        if (isNetworkOrOfflineError(cloudErr)) {
          cloudNetworkError = cloudErr;
        } else {
          throw cloudErr;
        }
      }

      setPurgeProgress('جاري تصفير التخزين المحلي وسجل الأسئلة المستهلكة (IndexedDB / localStorage)...');
      await questionHistoryService.resetDeviceHistory();
      dispatchQuestionsPurgedEvent();

      if (cloudNetworkError) {
        setJustPurged(true);
        setPurgeError(
          `${formatFriendlyArabicError(cloudNetworkError)} تم تصفير التخزين المحلي وسجل الأسئلة المستهلكة وإعادة العدّاد إلى 0 على هذا الجهاز.`
        );
        return;
      }

      try {
        await dataService.logActivity({
          action: 'حذف وتصفير كامل الأسئلة من الإعدادات المتقدمة',
          targetType: 'question',
          targetName: `${deletedCount} سؤال عبر ${categoryCount} قسم`,
          actorEmail,
        });
      } catch {
        // Non-blocking activity log
      }

      setJustPurged(true);
      setNotice(
        `تم حذف وتصفير ${deletedCount} سؤالاً من ${categoryCount} أقسام وتصفير سجل الأسئلة المستهلكة وإعادة العدّاد إلى 0 بنجاح.`
      );
      setPurgeModalOpen(false);
    } catch (err: any) {
      setPurgeError(formatFriendlyArabicError(err, 'حدث خطأ أثناء تصفير الأسئلة. يرجى المحاولة مجدداً.'));
    } finally {
      setPurgeBusy(false);
      setPurgeProgress(null);
    }
  };

  if (mode === 'activity_logs') {
    return (
      <div className="space-y-6 text-right">
        <div>
          <h2 className="font-display font-extrabold text-2xl text-[#0B192C]">سجل النشاطات الإدارية</h2>
          <p className="text-xs text-slate-600 mt-0.5">توثيق جميع التعديلات على الأقسام، الأسئلة، المصادر، والإعدادات</p>
        </div>

        <div className="surface-card rounded-2xl p-6 space-y-2.5">
          {activityLogs.length === 0 ? (
            <p className="text-xs text-slate-400 text-center py-8">لا توجد نشاطات مسجلة بعد.</p>
          ) : (
            activityLogs.map((log, i) => {
              const dt = log.createdAt?.toDate ? log.createdAt.toDate().toLocaleString('ar-SA') : 'حديث';
              return (
                <div key={log.id || i} className="p-3.5 rounded-xl bg-[#FAF7F2] border border-[#E6DFD1] flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2.5">
                    <Activity className="w-4 h-4 text-[#9B7729] shrink-0" />
                    <div>
                      <span className="font-bold text-[#0B192C]">{log.action}</span>
                      {log.targetName && <span className="text-slate-600 mr-2">({log.targetName})</span>}
                      <div className="text-[11px] font-mono text-slate-400 mt-0.5">{log.actorEmail}</div>
                    </div>
                  </div>
                  <span className="text-[11px] font-mono text-slate-400">{dt}</span>
                </div>
              );
            })
          )}
        </div>
      </div>
    );
  }

  if (mode === 'reports') {
    const allQs = categories.flatMap((c) => c.questions || []);
    const approvedCount = allQs.filter((q) => !q.reviewStatus || q.reviewStatus === 'approved').length;
    const meaningfulSessions = sessions.filter((s) => isMeaningfulCompetitionSession(s));
    const completedCount = meaningfulSessions.filter((s) => isCompletedCompetitionSession(s)).length;

    return (
      <div className="space-y-6 text-right">
        <div>
          <h2 className="font-display font-extrabold text-2xl text-[#0B192C]">التقارير والإحصائيات الشاملة</h2>
          <p className="text-xs text-slate-600 mt-0.5">ملخص الجاهزية المعرفية ونشاط الفرق والمسابقات</p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="surface-card rounded-2xl p-5">
            <span className="text-xs font-bold text-slate-500">الأسئلة الجاهزة للتنافس</span>
            <div className="text-3xl font-extrabold text-[#0F766E] font-mono mt-2">{approvedCount}</div>
          </div>
          <div className="surface-card rounded-2xl p-5">
            <span className="text-xs font-bold text-slate-500">إجمالي المسابقات المسجلة</span>
            <div className="text-3xl font-extrabold text-[#0B192C] font-mono mt-2">{meaningfulSessions.length}</div>
          </div>
          <div className="surface-card rounded-2xl p-5">
            <span className="text-xs font-bold text-slate-500">المسابقات المكتملة</span>
            <div className="text-3xl font-extrabold text-[#9B7729] font-mono mt-2">{completedCount}</div>
          </div>
        </div>

        <div className="surface-card rounded-2xl p-6 space-y-3">
          <h3 className="font-display font-bold text-base text-[#0B192C] flex items-center gap-2">
            <BarChart3 className="w-5 h-5 text-[#9B7729]" />
            <span>جاهزية كل قسم مقابل الهدف المطلوب</span>
          </h3>
          <div className="space-y-3">
            {categories.map((cat) => {
              const target = cat.targetQuestionCount || 15;
              const current = (cat.questions || []).filter((q) => !q.reviewStatus || q.reviewStatus === 'approved').length;
              const pct = Math.min(100, Math.round((current / target) * 100));
              return (
                <div key={cat.id} className="space-y-1">
                  <div className="flex justify-between text-xs font-bold text-[#0B192C]">
                    <span>{cat.name}</span>
                    <span className="font-mono tabular-nums">
                      {current} / {target} (%{pct})
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-[#FAF7F2] border border-[#E6DFD1] overflow-hidden">
                    <div
                      className="h-full transition-all"
                      style={{
                        width: `${pct}%`,
                        backgroundColor: pct >= 100 ? '#0F766E' : '#C9A24D',
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 text-right max-w-4xl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display font-extrabold text-2xl text-[#0B192C]">الإعدادات العامة والنسخ الاحتياطي</h2>
          <p className="text-xs text-slate-600 mt-0.5">تخصيص اسم المسابقة، المؤثرات الصوتية، وتصدير أو استيراد البيانات بأمان</p>
        </div>
        <button
          type="button"
          onClick={handleSaveGeneral}
          disabled={saving}
          className="px-5 py-2.5 bg-[#0B192C] text-white text-xs font-bold rounded-xl flex items-center gap-2 cursor-pointer"
        >
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4 text-[#C9A24D]" />}
          <span>حفظ الإعدادات</span>
        </button>
      </div>

      {notice && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-bold flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>{notice}</span>
          </div>
          {justPurged && onNavigateTab && (
            <button
              type="button"
              onClick={() => onNavigateTab('categories')}
              className="px-3.5 py-1.5 rounded-lg bg-[#0B192C] hover:bg-[#13253E] text-[#F4D98E] border border-[#C9A24D]/50 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5 text-[#C9A24D]" />
              <span>توليد أسئلة جديدة متوافقة مع القسم ✨</span>
            </button>
          )}
        </div>
      )}

      <div className="surface-card rounded-2xl p-6 space-y-5">
        <h3 className="font-display font-bold text-base text-[#0B192C]">هوية المنصة وشعار أيقونة التطبيق (PWA)</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="text-xs font-bold text-[#0B192C] block mb-1">عنوان المسابقة</label>
            <input
              type="text"
              value={compName}
              onChange={(e) => setCompName(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF7F2] border border-[#E6DFD1] text-xs font-bold"
            />
          </div>
          <div>
            <label className="text-xs font-bold text-[#0B192C] block mb-1">العبارة التعريفية</label>
            <input
              type="text"
              value={compSlogan}
              onChange={(e) => setCompSlogan(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF7F2] border border-[#E6DFD1] text-xs font-semibold"
            />
          </div>
        </div>

        {/* Dynamic PWA App Icon & Logo Manager */}
        <div className="pt-4 border-t border-[#E6DFD1] grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
          {/* Live Mobile Home Screen Icon Preview */}
          <div className="md:col-span-5 p-4 rounded-2xl bg-[#0B192C] border border-[#C9A24D]/40 text-white flex items-center gap-4 shadow-sm">
            <div className="flex flex-col items-center shrink-0">
              <div className="relative w-[68px] h-[68px] rounded-[18px] overflow-hidden border-2 border-[#C9A24D] bg-[#0B192C] shadow-md">
                <img
                  src={isValidCustomLogoUrl(logoUrl) ? logoUrl : BRAND_ASSETS.emblem}
                  alt="معاينة أيقونة الشاشة الرئيسية"
                  className="w-full h-full object-contain p-1"
                  onError={(e) => {
                    e.currentTarget.src = BRAND_ASSETS.emblem;
                  }}
                />
              </div>
              <span className="mt-1.5 text-[10px] font-bold text-[#FAF7F2] max-w-[78px] truncate text-center">
                {makeAppShortName(compName)}
              </span>
            </div>
            <div className="min-w-0 space-y-1.5">
              <div className="flex items-center gap-1.5 text-xs font-extrabold text-[#D9B768]">
                <Smartphone className="w-3.5 h-3.5 shrink-0" />
                <span>معاينة شاشة الجوال</span>
              </div>
              <p className="text-[11px] text-slate-300 leading-relaxed">
                هكذا ستظهر أيقونة التطبيق في نافذة التثبيت وعلى الشاشة الرئيسية (192×192 و512×512 PNG).
              </p>
            </div>
          </div>

          <div className="md:col-span-7 space-y-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <label className="px-4 py-2 rounded-xl bg-[#0B192C] hover:bg-[#13253E] text-[#D9B768] text-xs font-bold inline-flex items-center gap-2 cursor-pointer transition-colors">
                {uploadingLogo ? <Loader2 className="w-4 h-4 animate-spin" /> : <ImageIcon className="w-4 h-4" />}
                <span>{uploadingLogo ? 'جاري معالجة الشعار...' : 'رفع شعار جديد من الجهاز'}</span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/svg+xml"
                  onChange={handleUploadLogoFile}
                  disabled={uploadingLogo}
                  className="hidden"
                />
              </label>

              <button
                type="button"
                onClick={handleRefreshAppIcon}
                disabled={applyingIcon || uploadingLogo}
                className="px-4 py-2 rounded-xl bg-[#0F766E] hover:bg-[#115E59] disabled:opacity-60 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                {applyingIcon ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                <span>{applyingIcon ? 'جاري التحديث...' : 'تحديث أيقونة التطبيق'}</span>
              </button>

              {logoUrl && (
                <button
                  type="button"
                  onClick={() => {
                    setLogoUrl('');
                    setLogo192Url('');
                    setLogoMetaInfo(null);
                  }}
                  className="px-3.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>استعادة الشعار الافتراضي</span>
                </button>
              )}
            </div>

            {logoMetaInfo && (
              <div className="px-3 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-bold font-mono inline-block">
                تجهيز تلقائي خفيف (&lt;100 KB): {logoMetaInfo}
              </div>
            )}

            <div>
              <label className="text-[11px] font-bold text-slate-500 block mb-1">
                أو أدخل رابط شعار مباشر (HTTPS — يُحوّل تلقائياً إلى PNG في Manifest التثبيت)
              </label>
              <input
                type="text"
                value={logoUrl.startsWith('data:image/') ? '' : logoUrl}
                onChange={(e) => {
                  setLogoUrl(e.target.value);
                  setLogo192Url('');
                  setLogoMetaInfo(null);
                }}
                placeholder={
                  logoUrl.startsWith('data:image/')
                    ? 'تم تجهيز الشعار تلقائياً بصيغة PNG بمقاسي 512×512 و192×192 (<100 KB)'
                    : 'https://example.com/logo.png'
                }
                className="w-full px-3.5 py-2 rounded-xl bg-[#FAF7F2] border border-[#E6DFD1] text-xs font-mono dir-ltr"
              />
            </div>
          </div>
        </div>
      </div>

      <div className="surface-card rounded-2xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-display font-bold text-base text-[#0B192C] flex items-center gap-2">
            <Volume2 className="w-5 h-5 text-[#9B7729]" />
            <span>المؤثرات الصوتية ومستوى كل نوع تنبيه</span>
          </h3>
          <button
            type="button"
            onClick={() => setSoundVolumes({ ...DEFAULT_SOUND_VOLUMES })}
            className="text-xs font-bold text-[#9B7729] hover:text-[#0B192C] inline-flex items-center gap-1 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>استعادة المستويات الافتراضية</span>
          </button>
        </div>

        {/* Per-Alert-Type Default Volume Controls */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {SOUND_CATEGORY_META.map((cat) => {
            const pct = Math.round((soundVolumes[cat.id] ?? DEFAULT_SOUND_VOLUMES[cat.id]) * 100);
            const customUrlForCat =
              cat.id === 'turnSwitch'
                ? turnTransferUrl
                : cat.id === 'answers'
                  ? correctUrl
                  : cat.id === 'ceremony'
                    ? victoryUrl
                    : cat.id === 'timer'
                      ? timeoutUrl
                      : '';
            return (
              <div key={cat.id} className="p-3.5 rounded-xl bg-[#FAF7F2] border border-[#E6DFD1] space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold text-[#0B192C]">{cat.label}</div>
                    <div className="text-[11px] text-slate-500">{cat.description}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      soundService.play(cat.previewSound, {
                        customUrl: customUrlForCat,
                        volume: pct > 0 ? pct / 100 : 0.6,
                        manualTest: true,
                      })
                    }
                    className="px-2.5 py-1 rounded-lg bg-white border border-[#E6DFD1] hover:bg-[#0B192C] hover:text-[#D9B768] text-xs font-bold cursor-pointer shrink-0 transition-colors"
                  >
                    تجربة
                  </button>
                </div>
                <div className="flex items-center gap-2.5">
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={pct}
                    onChange={(e) =>
                      setSoundVolumes((prev) => ({
                        ...prev,
                        [cat.id as SoundCategory]: Number(e.target.value) / 100,
                      }))
                    }
                    className="flex-1 h-1.5 rounded-lg appearance-none bg-[#E6DFD1] accent-[#C9A24D] cursor-pointer"
                  />
                  <span className="w-10 text-left font-mono font-bold text-xs tabular-nums text-[#0B192C]">
                    {pct}%
                  </span>
                </div>
              </div>
            );
          })}
        </div>

        {/* Optional Custom Audio URLs */}
        <div className="pt-3 border-t border-[#E6DFD1] space-y-3">
          <div className="text-xs font-bold text-slate-600">
            روابط صوتية مخصصة (اختيارية — عند تركها فارغة تُستخدم النغمات التلفزيونية المدمجة)
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {[
              {
                label: 'انتقال الوقت للفريق الثاني (60 ← 30 ث)',
                val: turnTransferUrl,
                set: setTurnTransferUrl,
                test: 'turnTransfer' as const,
                vol: soundVolumes.turnSwitch,
              },
              {
                label: 'انتهاء الوقت الكامل',
                val: timeoutUrl,
                set: setTimeoutUrl,
                test: 'timeout' as const,
                vol: soundVolumes.timer,
              },
              {
                label: 'صوت الإجابة الصحيحة',
                val: correctUrl,
                set: setCorrectUrl,
                test: 'correct' as const,
                vol: soundVolumes.answers,
              },
              {
                label: 'صوت الإجابة الخاطئة',
                val: wrongUrl,
                set: setWrongUrl,
                test: 'wrong' as const,
                vol: soundVolumes.answers,
              },
              {
                label: 'صوت الفوز والتتويج',
                val: victoryUrl,
                set: setVictoryUrl,
                test: 'victory' as const,
                vol: soundVolumes.ceremony,
              },
            ].map((item) => (
              <div key={item.label} className="space-y-1.5">
                <label className="text-xs font-bold text-[#0B192C] block">{item.label}</label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={item.val}
                    onChange={(e) => item.set(e.target.value)}
                    placeholder="اختياري: رابط MP3..."
                    className="flex-1 px-3 py-2 rounded-xl bg-[#FAF7F2] border border-[#E6DFD1] text-xs font-mono dir-ltr"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      soundService.play(item.test, {
                        customUrl: item.val,
                        volume: item.vol || 0.7,
                        manualTest: true,
                      })
                    }
                    className="px-3 py-2 rounded-xl bg-[#FAF7F2] border border-[#E6DFD1] text-xs font-bold cursor-pointer"
                  >
                    تجربة
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Active Gemini API Key Preview & Live Diagnostics Card (Read-only masked view — no key input UI) */}
      <div className="surface-card rounded-2xl p-6 space-y-4 overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E6DFD1] pb-3">
          <div className="flex items-center gap-2 font-display font-bold text-base text-[#0B192C]">
            <KeyRound className="w-5 h-5 text-[#9B7729]" />
            <span>معاينة وفحص مفتاح Gemini API النشط</span>
          </div>
          <span
            className={`px-3 py-1 rounded-lg text-[11px] font-extrabold border ${
              keyDiag.hasKey && !keyDiag.isValidKeyFormat
                ? 'bg-rose-50 text-rose-800 border-rose-200'
                : keyDiag.source === 'localStorage'
                  ? 'bg-amber-50 text-amber-900 border-amber-300'
                  : keyDiag.hasKey
                    ? 'bg-emerald-50 text-emerald-900 border-emerald-200'
                    : 'bg-rose-50 text-rose-800 border-rose-200'
            }`}
          >
            {!keyDiag.hasKey
              ? 'غير مضبوط'
              : !keyDiag.isValidKeyFormat
                ? 'صيغة المفتاح غير صالحة لـ Gemini'
                : 'مفتاح نشط ومُنظّف تلقائياً'}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="p-3.5 rounded-xl bg-[#FAF7F2] border border-[#E6DFD1] space-y-1">
            <div className="text-[11px] font-bold text-slate-500">مصدر المفتاح المستخدم حالياً</div>
            <div className="text-xs font-extrabold text-[#0B192C] flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-[#0F766E] shrink-0" />
              <span>{keyDiag.sourceLabel}</span>
            </div>
            {keyDiag.source === 'localStorage' && keyDiag.envSourceLabel && (
              <div className="text-[11px] text-amber-800 font-semibold pt-0.5">
                ملاحظة: المفتاح المحلي يتجاوز {keyDiag.envSourceLabel}.
              </div>
            )}
          </div>

          <div className="p-3.5 rounded-xl bg-[#FAF7F2] border border-[#E6DFD1] space-y-1">
            <div className="text-[11px] font-bold text-slate-500">معاينة المفتاح النشط (أول 8 وآخر 4 أحرف فقط)</div>
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <code
                dir="ltr"
                className="text-sm font-mono font-extrabold text-[#0B192C] bg-white px-2.5 py-1 rounded-lg border border-[#E6DFD1] tracking-wide"
              >
                {keyDiag.maskedKey}
              </code>
              {keyDiag.hasKey && (
                <span className="text-[11px] font-mono text-slate-500">
                  الطول: {keyDiag.keyLength} حرف
                </span>
              )}
            </div>
            {keyDiag.hadWhitespaceOrQuotes && (
              <div className="text-[11px] text-emerald-800 font-bold pt-0.5">
                تم تنظيف مسافات مخفية أو علامات تنصيص زائدة تلقائياً من المفتاح.
              </div>
            )}
          </div>
        </div>

        {keyDiag.ignoredInvalidSourceNote && (
          <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-950 text-xs font-bold leading-relaxed break-words">
            {keyDiag.ignoredInvalidSourceNote}
          </div>
        )}

        {keyDiag.hasKey && !keyDiag.isValidKeyFormat && (
          <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-950 text-xs space-y-1.5 leading-relaxed break-words">
            <div className="flex items-start gap-2 font-extrabold">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>
                القيمة الحالية (<code dir="ltr">{keyDiag.maskedKey}</code> — {keyDiag.keyLength} حرفاً) ليست مفتاح Google Gemini API!
              </span>
            </div>
            <p className="text-[11px] text-rose-900">
              مفاتيح Google الرسمية تبدأ عادةً بـ <code dir="ltr" className="font-bold">AIza...</code> أو <code dir="ltr" className="font-bold">AQ....</code> ويزيد طولها عن 35 حرفاً.
              {keyDiag.source !== 'localStorage' && (
                <>
                  {' '}لتحديث المفتاح افتح <strong>Settings &gt; Secrets</strong> وعدّل قيمة <code dir="ltr" className="font-bold">GEMINI_API_KEY</code> بمفتاح Gemini الصحيح ثم أعد التشغيل.
                </>
              )}
            </p>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={testingKey}
            onClick={handleTestActiveGeminiKey}
            className="px-5 py-2.5 bg-[#0B192C] hover:bg-[#13253E] disabled:opacity-55 text-[#F4D98E] border border-[#C9A24D]/50 text-xs font-extrabold rounded-xl flex items-center gap-2 cursor-pointer transition-colors"
          >
            {testingKey ? (
              <Loader2 className="w-4 h-4 animate-spin text-[#C9A24D]" />
            ) : (
              <Zap className="w-4 h-4 text-[#C9A24D]" />
            )}
            <span>{testingKey ? 'جاري اختبار الاتصال بـ Gemini...' : 'اختبار المفتاح الآن ⚡'}</span>
          </button>

          <button
            type="button"
            disabled={testingKey || !keyDiag.hasLocalOverride}
            onClick={handleClearLocalGeminiKey}
            title={
              keyDiag.hasLocalOverride
                ? 'حذف المفتاح المحفوظ في المتصفح والرجوع لمتغيرات البيئة'
                : 'معطل لأن المفتاح الحالي قادم من متغيرات البيئة وليس من المتصفح'
            }
            className="px-4 py-2.5 bg-white hover:bg-rose-50 disabled:opacity-45 border border-[#E6DFD1] hover:border-rose-200 text-rose-800 text-xs font-bold rounded-xl flex items-center gap-2 cursor-pointer transition-colors"
          >
            <Trash2 className="w-4 h-4 text-rose-600" />
            <span>حذف المفتاح المحلي والاعتماد على متغيرات البيئة</span>
          </button>

          <button
            type="button"
            disabled={testingKey}
            onClick={refreshKeyDiagnostics}
            className="px-3.5 py-2.5 bg-[#FAF7F2] hover:bg-[#F3EFE6] border border-[#E6DFD1] text-slate-700 text-xs font-bold rounded-xl flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>تحديث الحالة</span>
          </button>
        </div>

        {keyTestResult && (
          <div
            className={`p-4 rounded-xl border text-xs space-y-1.5 break-words overflow-hidden ${
              keyTestResult.ok
                ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                : 'bg-rose-50 border-rose-200 text-rose-950'
            }`}
          >
            <div className="flex items-start gap-2 font-extrabold">
              {keyTestResult.ok ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
              ) : (
                <XCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              )}
              <span className="min-w-0 break-words">{keyTestResult.message}</span>
            </div>
            <div className="text-[11px] font-mono opacity-80 flex flex-wrap gap-3">
              <span>المصدر: {keyTestResult.sourceLabel}</span>
              <span dir="ltr">Key: {keyTestResult.maskedKey}</span>
              <span>النموذج: {keyTestResult.model}</span>
            </div>
            {!keyTestResult.ok && (
              <p className="text-[11px] text-rose-800 leading-relaxed pt-1">
                تأكد من صلاحية المفتاح <code dir="ltr">GEMINI_API_KEY</code> في <strong>Settings &gt; Secrets</strong> ثم أعد المحاولة.
              </p>
            )}
          </div>
        )}
      </div>

      <div className="surface-card rounded-2xl p-6 space-y-4">
        <h3 className="font-display font-bold text-base text-[#0B192C]">النسخ الاحتياطي والدمج الآمن (Zero Data Loss)</h3>
        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={handleDownloadBackup}
            disabled={exporting}
            className="px-5 py-3 bg-[#0B192C] text-white text-xs font-bold rounded-xl flex items-center gap-2 cursor-pointer"
          >
            {exporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4 text-[#C9A24D]" />}
            <span>تصدير نسخة احتياطية كاملة (JSON)</span>
          </button>

          <label className="px-5 py-3 bg-white border border-[#E6DFD1] hover:bg-[#FAF7F2] text-[#0B192C] text-xs font-bold rounded-xl flex items-center gap-2 cursor-pointer">
            <Upload className="w-4 h-4 text-[#9B7729]" />
            <span>استيراد ودمج نسخة احتياطية</span>
            <input type="file" accept=".json" onChange={handleImportBackup} className="hidden" />
          </label>
        </div>
      </div>

      {/* Advanced Maintenance / Purge All Questions Danger Zone */}
      <div className="rounded-2xl border-2 border-rose-200 bg-rose-50/70 p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h3 className="font-display font-extrabold text-base text-rose-950 flex items-center gap-2">
              <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0" />
              <span>الإعدادات المتقدمة — تصفير وتنظيف بنك الأسئلة</span>
            </h3>
            <p className="text-xs text-rose-900 leading-relaxed max-w-2xl">
              احذف كافة الأسئلة الحالية من جميع الأقسام في قاعدة البيانات والتخزين المحلي وصفّر سجل الأسئلة المستهلكة (<span className="font-mono">consumedIds / played_history</span>) مع إبقاء الأقسام وإعدادات المسابقة لتبدأ من الصفر بنظافة تامة.
            </p>
            <div className="text-[11px] font-bold text-rose-800 pt-1">
              الأسئلة المعتمدة حالياً: <span className="font-mono font-extrabold">{approvedQuestionsCount}</span> • الإجمالي: <span className="font-mono font-extrabold">{totalQuestionsCount}</span> سؤال عبر <span className="font-mono font-extrabold">{categories.length}</span> أقسام
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={purgeBusy || totalQuestionsCount === 0}
              onClick={() => {
                setPurgeError(null);
                setPurgeModalOpen(true);
              }}
              className="px-5 py-3 bg-rose-600 hover:bg-rose-700 disabled:opacity-45 text-white text-xs font-extrabold rounded-xl flex items-center gap-2 cursor-pointer shadow-sm"
            >
              <AlertTriangle className="w-4 h-4" />
              <span>حذف وتصفير كامل الأسئلة ⚠️</span>
            </button>

            {totalQuestionsCount === 0 && onNavigateTab && (
              <button
                type="button"
                onClick={() => onNavigateTab('categories')}
                className="px-5 py-3 bg-[#C9A24D] hover:bg-[#D9B768] text-[#0B192C] text-xs font-extrabold rounded-xl flex items-center gap-2 cursor-pointer shadow-sm"
              >
                <Sparkles className="w-4 h-4" />
                <span>توليد أسئلة جديدة متوافقة مع القسم ✨</span>
              </button>
            )}
          </div>
        </div>
      </div>

      <ResetQuestionsModal
        isOpen={purgeModalOpen}
        mode="all"
        questionCount={totalQuestionsCount}
        categoryCount={categories.length}
        busy={purgeBusy}
        progressText={purgeProgress}
        errorText={purgeError}
        onCancel={() => {
          if (!purgeBusy) {
            setPurgeModalOpen(false);
            setPurgeError(null);
          }
        }}
        onConfirm={handleConfirmPurgeAll}
      />
    </div>
  );
};
