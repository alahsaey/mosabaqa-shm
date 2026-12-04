import React, { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  Plus,
  Edit3,
  Trash2,
  CheckCircle2,
  XCircle,
  RefreshCcw,
  ExternalLink,
  X,
  Loader2,
  Power,
  Globe,
  ShieldCheck,
  Zap,
  Sparkles,
  Library,
  Search,
  KeyRound,
} from 'lucide-react';
import { ApprovedSource, ApprovedSourceType, Category } from '../types';
import { dataService } from '../lib/dataService';
import {
  clearLocalGeminiApiKey,
  fetchServerGeminiKeyDiagnostics,
  GeminiApiKeyDiagnostics,
  GeminiApiKeyTestResult,
  getGeminiKeyDiagnostics,
  testActiveGeminiKey,
  TWELVER_PRIMARY_LIBRARIES,
  twelverKnowledgeGenerator,
} from '../services/twelverKnowledgeGenerator';

const SOURCE_TYPES: ApprovedSourceType[] = [
  'موقع إلكتروني',
  'موسوعة شيعية',
  'كتاب',
  'مرجع فقهي',
  'بحث علمي',
  'محاضرة موثقة',
];

const QUICK_TWELVER_PRESETS: Array<{
  name: string;
  sourceType: ApprovedSourceType;
  author: string;
  url: string;
  classification: string;
}> = [
  {
    name: 'شبكة رافد للتنمية الثقافية',
    sourceType: 'موقع إلكتروني',
    author: 'مؤسسة رافد',
    url: 'https://rafed.net',
    classification: 'موسوعة شيعية اثني عشرية شاملة',
  },
  {
    name: 'مركز الإشعاع الإسلامي (الشيعة)',
    sourceType: 'موقع إلكتروني',
    author: 'مركز الإشعاع الإسلامي',
    url: 'https://www.al-shia.org',
    classification: 'السيرة والعقائد والقرآن والتاريخ',
  },
  {
    name: 'مركز الأبحاث العقائدية',
    sourceType: 'موقع إلكتروني',
    author: 'مركز الأبحاث العقائدية — النجف الأشرف',
    url: 'https://www.aqaed.com',
    classification: 'العقائد والشبهات والمعارف',
  },
  {
    name: 'المكتبة الحيدرية الإلكترونية',
    sourceType: 'موسوعة شيعية',
    author: 'تراث أهل البيت (ع)',
    url: 'https://haydarya.com',
    classification: 'مكتبة الكتب والمصادر الروائية',
  },
  {
    name: 'مكتبة مساحة الثقافية',
    sourceType: 'موقع إلكتروني',
    author: 'مؤسسة مساحة',
    url: 'https://masaha.org',
    classification: 'مقالات وبحوث معرفية وثقافية',
  },
];

interface ReferenceBankManagerProps {
  sources: ApprovedSource[];
  categories: Category[];
  actorEmail: string;
}

export const ReferenceBankManager: React.FC<ReferenceBankManagerProps> = ({
  sources,
  categories,
  actorEmail,
}) => {
  const [editing, setEditing] = useState<Partial<ApprovedSource> | null>(null);
  const [checkingId, setCheckingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [addingPresetUrl, setAddingPresetUrl] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [filterCatId, setFilterCatId] = useState<string>('all');

  // Read-only Gemini API Key status & live check (no input boxes)
  const [keyDiag, setKeyDiag] = useState<GeminiApiKeyDiagnostics>(() => getGeminiKeyDiagnostics());
  const [testingKey, setTestingKey] = useState(false);
  const [keyTestResult, setKeyTestResult] = useState<GeminiApiKeyTestResult | null>(null);

  useEffect(() => {
    void fetchServerGeminiKeyDiagnostics().then(setKeyDiag);
  }, []);

  const handleTestKeyNow = async () => {
    if (testingKey) return;
    setTestingKey(true);
    setKeyTestResult(null);
    try {
      const res = await testActiveGeminiKey();
      setKeyTestResult(res);
      const updated = await fetchServerGeminiKeyDiagnostics();
      setKeyDiag(updated);
    } finally {
      setTestingKey(false);
    }
  };

  const handleClearStaleLocalKey = async () => {
    const removed = clearLocalGeminiApiKey();
    const updated = await fetchServerGeminiKeyDiagnostics();
    setKeyDiag(updated);
    setKeyTestResult(null);
    setNotice(
      removed
        ? 'تم حذف المفتاح المحلي القديم والرجوع للاعتماد المباشر على متغيرات البيئة في الخادم.'
        : 'لا يوجد مفتاح محلي مخزن حالياً.'
    );
  };

  const filteredSources = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return sources.filter((src) => {
      if (filterCatId === 'global') {
        if (Array.isArray(src.linkedCategoryIds) && src.linkedCategoryIds.length > 0) return false;
      } else if (filterCatId !== 'all') {
        if (!(src.linkedCategoryIds || []).includes(filterCatId)) return false;
      }
      if (!q) return true;
      return (
        src.name.toLowerCase().includes(q) ||
        (src.url || '').toLowerCase().includes(q) ||
        (src.author || '').toLowerCase().includes(q) ||
        (src.classification || '').toLowerCase().includes(q)
      );
    });
  }, [sources, searchTerm, filterCatId]);

  const activeUrlSourcesCount = useMemo(
    () => sources.filter((s) => s.isApproved && /^https?:\/\//i.test(s.url || '')).length,
    [sources]
  );

  const openNew = () => {
    setEditing({
      name: '',
      sourceType: 'موقع إلكتروني',
      author: '',
      publisher: '',
      url: 'https://',
      classification: '',
      linkedCategoryIds: [],
      isApproved: true,
      verifiedExcerpt: '',
      notes: '',
    });
  };

  const handleQuickAddPreset = async (preset: (typeof QUICK_TWELVER_PRESETS)[number]) => {
    const exists = sources.some(
      (s) => (s.url || '').replace(/\/+$/, '').toLowerCase() === preset.url.toLowerCase()
    );
    if (exists) {
      setNotice(`المرجع «${preset.name}» مضاف بالفعل في بنك المراجع.`);
      return;
    }
    setAddingPresetUrl(preset.url);
    setNotice(null);
    try {
      await dataService.addSource({
        name: preset.name,
        sourceType: preset.sourceType,
        author: preset.author,
        publisher: '',
        url: preset.url,
        classification: preset.classification,
        linkedCategoryIds: [],
        isApproved: true,
        verifiedExcerpt: '',
        notes: 'مرجع شيعي اثني عشري موثوق مضاف عبر الإضافة السريعة (متاح كمرجع عام).',
      });
      await dataService.logActivity({
        action: 'إضافة مرجع شيعي موثوق لبنك الروابط',
        targetType: 'source',
        targetName: preset.name,
        actorEmail,
      });
      setNotice(`تمت إضافة «${preset.name}» وتفعيله لبحث Google Search Grounding بنجاح.`);
    } finally {
      setAddingPresetUrl(null);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing || !editing.name?.trim()) return;
    setSaving(true);
    try {
      const payload = {
        name: editing.name.trim(),
        sourceType: editing.sourceType || 'موقع إلكتروني',
        author: editing.author?.trim() || '',
        publisher: editing.publisher?.trim() || '',
        url: editing.url?.trim() === 'https://' ? '' : editing.url?.trim() || '',
        classification: editing.classification?.trim() || '',
        linkedCategoryIds: editing.linkedCategoryIds || [],
        isApproved: editing.isApproved !== false,
        verifiedExcerpt: editing.verifiedExcerpt?.trim() || '',
        notes: editing.notes?.trim() || '',
      };

      if (editing.id) {
        await dataService.updateSource(editing.id, payload);
        await dataService.logActivity({
          action: 'تحديث مرجع/رابط في بنك المصادر الشيعية',
          targetType: 'source',
          targetName: payload.name,
          actorEmail,
        });
      } else {
        await dataService.addSource(payload);
        await dataService.logActivity({
          action: 'إضافة مرجع/رابط لبنك المصادر الشيعية',
          targetType: 'source',
          targetName: payload.name,
          actorEmail,
        });
      }
      setEditing(null);
      setNotice('تم حفظ المرجع في بنك المصادر المعتمدة بنجاح.');
    } finally {
      setSaving(false);
    }
  };

  const handleCheckUrl = async (src: ApprovedSource) => {
    if (!src.url || !src.url.startsWith('http')) {
      setNotice('هذا المرجع كتابي بدون رابط إلكتروني؛ يمكنك تزويد حقل النص المقتبس عند الحاجة.');
      return;
    }
    setCheckingId(src.id);
    setNotice(null);
    try {
      const res = twelverKnowledgeGenerator.verifySourceUrlFormat(src.url);
      await dataService.updateSource(src.id, {
        lastCheckOk: res.ok,
        lastCheckMessage: res.message,
        lastCheckedAt: new Date().toISOString(),
      });
      setNotice(`فحص «${src.name}»: ${res.message}`);
    } finally {
      setCheckingId(null);
    }
  };

  return (
    <div className="space-y-6 text-right">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display font-extrabold text-2xl text-[#0B192C]">
            بنك المراجع والروابط الشيعية الاثني عشرية المعتمدة
          </h2>
          <p className="text-xs text-slate-600 mt-0.5">
            إدارة الروابط المخصصة لبحث Google Grounding ومكتبة أمهات الكتب الاثني عشرية وفحص اتصال محرك التوليد
          </p>
        </div>

        <button
          type="button"
          onClick={openNew}
          className="px-5 py-2.5 bg-[#0B192C] hover:bg-[#13253E] text-white text-xs font-bold rounded-xl flex items-center gap-2 cursor-pointer shadow-sm"
        >
          <Plus className="w-4 h-4 text-[#C9A24D]" />
          <span>إضافة رابط / مرجع مخصص</span>
        </button>
      </div>

      {/* Gemini Engine Status & Live Test Card (Read-Only — No Key Input Fields) */}
      <div className="surface-card rounded-2xl p-5 sm:p-6 space-y-4 border border-[#C9A24D]/40 overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E6DFD1] pb-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#0B192C] text-[#C9A24D] flex items-center justify-center shrink-0">
              <KeyRound className="w-4 h-4" />
            </div>
            <div>
              <h3 className="font-display font-extrabold text-base text-[#0B192C]">
                حالة محرك التوليد (Gemini 3.8 Flash)
              </h3>
              <p className="text-[11px] text-slate-500">
                يعتمد المحرك على المفتاح المضبوط على الخادم في (Settings &gt; Secrets — GEMINI_API_KEY)
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`px-3 py-1 rounded-lg text-[11px] font-extrabold border ${
                keyDiag.hasKey && !keyDiag.isValidKeyFormat
                  ? 'bg-rose-50 text-rose-800 border-rose-200'
                  : keyDiag.hasKey
                    ? 'bg-emerald-50 text-emerald-900 border-emerald-200'
                    : 'bg-rose-50 text-rose-800 border-rose-200'
              }`}
            >
              {keyDiag.hasKey ? `المصدر: ${keyDiag.sourceLabel}` : 'المفتاح غير مضبوط'}
            </span>
            {keyDiag.hasKey && (
              <code
                dir="ltr"
                className="px-2.5 py-1 rounded-lg bg-[#FAF7F2] border border-[#E6DFD1] text-xs font-mono font-bold text-[#0B192C]"
              >
                {keyDiag.maskedKey}
              </code>
            )}
          </div>
        </div>

        {keyDiag.ignoredInvalidSourceNote && (
          <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-950 text-xs font-bold leading-relaxed break-words">
            {keyDiag.ignoredInvalidSourceNote}
          </div>
        )}

        {keyDiag.hasKey && !keyDiag.isValidKeyFormat && (
          <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-950 text-xs leading-relaxed break-words">
            <strong>تنبيه:</strong> القيمة الحالية (<code dir="ltr">{keyDiag.maskedKey}</code> — {keyDiag.keyLength} حرفاً) ليست مفتاح Google Gemini API صالحاً. حدّث <code dir="ltr">GEMINI_API_KEY</code> في <strong>Settings &gt; Secrets</strong> بمفتاح يبدأ بـ <code dir="ltr">AIza</code> أو <code dir="ltr">AQ.</code>.
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={testingKey}
            onClick={handleTestKeyNow}
            className="px-5 py-2.5 bg-[#0B192C] hover:bg-[#13253E] disabled:opacity-55 text-[#F4D98E] border border-[#C9A24D]/50 text-xs font-extrabold rounded-xl flex items-center gap-2 cursor-pointer transition-colors"
          >
            {testingKey ? (
              <Loader2 className="w-4 h-4 animate-spin text-[#C9A24D]" />
            ) : (
              <Zap className="w-4 h-4 text-[#C9A24D]" />
            )}
            <span>{testingKey ? 'جاري اختبار الاتصال بـ Google Gemini...' : 'اختبار صلاحية المفتاح الآن ⚡'}</span>
          </button>

          {keyDiag.hasLocalOverride && (
            <button
              type="button"
              disabled={testingKey}
              onClick={handleClearStaleLocalKey}
              className="px-4 py-2.5 bg-white hover:bg-rose-50 border border-[#E6DFD1] text-rose-800 text-xs font-bold rounded-xl flex items-center gap-1.5 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5 text-rose-600" />
              <span>حذف المفتاح المحلي القديم</span>
            </button>
          )}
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
            {!keyTestResult.ok && (
              <p className="text-[11px] text-rose-800 leading-relaxed">
                حدّث مفتاح <code dir="ltr">GEMINI_API_KEY</code> في لوحة <strong>Settings &gt; Secrets</strong> ثم أعد المحاولة.
              </p>
            )}
          </div>
        )}
      </div>

      {/* Dual-Mode Intelligence Summary + Primary Twelver Library Card */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="p-5 rounded-2xl bg-[#0B192C] text-[#FAF7F2] border border-[#C9A24D]/40 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-extrabold text-[#D9B768]">
              <Globe className="w-4 h-4 shrink-0" />
              <span>الوضع الأول: الروابط المخصصة + Google Search</span>
            </div>
            <span className="px-2.5 py-0.5 rounded-md bg-white/10 text-[11px] font-mono font-bold text-[#F4D98E]">
              {activeUrlSourcesCount} رابط مفعل
            </span>
          </div>
          <p className="text-xs text-slate-300 leading-relaxed">
            عند وجود روابط مضافة ومرتبطة بالقسم (أو روابط عامة)، يفعّل المحرك أداة <code dir="ltr" className="text-[#F4D98E]">googleSearch</code> داخل <code dir="ltr" className="text-[#F4D98E]">gemini-3.8-flash</code> لاستخراج المعلومات من الروابط المحددة وتوثيق اسم الرابط والصفحة في حقل المصدر.
          </p>
          <div className="pt-1 flex flex-wrap gap-1.5">
            {QUICK_TWELVER_PRESETS.map((preset) => (
              <button
                key={preset.url}
                type="button"
                disabled={addingPresetUrl === preset.url}
                onClick={() => handleQuickAddPreset(preset)}
                className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-[#C9A24D] hover:text-[#0B192C] text-[11px] font-bold flex items-center gap-1 transition-colors cursor-pointer"
              >
                {addingPresetUrl === preset.url ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Plus className="w-3 h-3" />
                )}
                <span>{preset.name}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="p-5 rounded-2xl bg-[#FAF7F2] border border-[#E6DFD1] space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-extrabold text-[#0B192C]">
              <Library className="w-4 h-4 text-[#9B7729] shrink-0" />
              <span>الوضع الثاني: مكتبات أمهات الكتب الاثني عشرية (تلقائي)</span>
            </div>
            <span className="px-2.5 py-0.5 rounded-md bg-emerald-100 text-emerald-900 text-[11px] font-extrabold">
              مفعل دائماً ✓
            </span>
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            إذا لم يُربط رابط مخصص بالقسم، يتقيد المحرك تلقائياً بمصادر مدرسة أهل البيت (ع) المعتبرة مع إلزامية ذكر اسم الكتاب والجزء/الباب:
          </p>
          <div className="text-[11px] text-[#0B192C] font-semibold leading-relaxed bg-white p-3 rounded-xl border border-[#E6DFD1]">
            <strong className="text-[#9B7729]">الحديث والسيرة:</strong> الكافي، الفقيه، التهذيب، الاستبصار، بحار الأنوار، الإرشاد، مناقب آل أبي طالب، إعلام الورى، كمال الدين، نهج البلاغة، الصحيفة السجادية.
            <br />
            <strong className="text-[#9B7729]">التفسير والعقائد والتاريخ:</strong> الميزان، الأمثل، الغدير، المراجعات، مقتل الحسين للمقرم، اليعقوبي والطبري (بما يوافق الرواية الشيعية المعتبرة).
          </div>
        </div>
      </div>

      {notice && (
        <div className="p-3.5 rounded-xl bg-[#F7F1DF] border border-[#C9A24D] text-[#0B192C] text-xs font-bold flex items-center justify-between gap-2">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Search & Category Filter Bar */}
      <div className="surface-card rounded-2xl p-4 flex flex-wrap items-center gap-3">
        <div className="flex-1 min-w-[220px] relative">
          <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="ابحث باسم المرجع أو الرابط (rafed.net, al-shia.org...)"
            className="w-full pr-9 pl-3 py-2 rounded-xl bg-[#FAF7F2] border border-[#E6DFD1] text-xs font-semibold"
          />
        </div>

        <select
          value={filterCatId}
          onChange={(e) => setFilterCatId(e.target.value)}
          className="px-3.5 py-2 rounded-xl bg-[#FAF7F2] border border-[#E6DFD1] text-xs font-bold text-[#0B192C]"
        >
          <option value="all">جميع المراجع ({sources.length})</option>
          <option value="global">المراجع العامة لكل الأقسام</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              مرتبطة بـ: {c.name}
            </option>
          ))}
        </select>
      </div>

      {/* References Grid */}
      {filteredSources.length === 0 ? (
        <div className="surface-card rounded-2xl p-10 text-center space-y-2 text-slate-500">
          <Sparkles className="w-8 h-8 mx-auto text-[#C9A24D]" />
          <p className="text-sm font-bold text-[#0B192C]">
            لا توجد روابط مضافة مطابقة حالياً — سيعمل التوليد تلقائياً بالوضع الثاني (أمهات الكتب الاثني عشرية المعتمدة).
          </p>
          <p className="text-xs">
            يمكنك إضافة روابط مخصصة أو اختيار أحد المواقع الشيعية الموثوقة أعلاه بضغطة واحدة.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {filteredSources.map((src) => {
            const linkedNames = (src.linkedCategoryIds || [])
              .map((cid) => categories.find((c) => c.id === cid)?.name)
              .filter(Boolean) as string[];

            return (
              <div
                key={src.id}
                className={`surface-card rounded-2xl p-5 flex flex-col justify-between space-y-4 ${
                  !src.isApproved ? 'opacity-65' : ''
                }`}
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-xl bg-[#0B192C] text-[#C9A24D] flex items-center justify-center shrink-0">
                        {src.url && src.url.startsWith('http') ? (
                          <Globe className="w-5 h-5" />
                        ) : (
                          <BookOpen className="w-5 h-5" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <h4 className="font-display font-bold text-base text-[#0B192C] truncate">{src.name}</h4>
                        <p className="text-[11px] font-bold text-[#9B7729]">
                          {src.sourceType} • {src.author || 'مرجع شيعي اثني عشري'}
                        </p>
                      </div>
                    </div>

                    <span
                      className={`inline-flex items-center gap-1 text-xs font-bold shrink-0 ${
                        src.isApproved ? 'text-emerald-700' : 'text-rose-700'
                      }`}
                    >
                      {src.isApproved ? <CheckCircle2 className="w-3.5 h-3.5" /> : <XCircle className="w-3.5 h-3.5" />}
                      {src.isApproved ? 'مفعل' : 'معطل'}
                    </span>
                  </div>

                  {src.url && src.url.startsWith('http') && (
                    <a
                      href={src.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-xs font-mono text-[#0F766E] hover:underline inline-flex items-center gap-1 dir-ltr max-w-full truncate"
                    >
                      <span className="truncate">{src.url}</span>
                      <ExternalLink className="w-3 h-3 shrink-0" />
                    </a>
                  )}

                  <div className="flex flex-wrap gap-1.5">
                    {linkedNames.length === 0 ? (
                      <span className="px-2.5 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-bold inline-flex items-center gap-1">
                        <ShieldCheck className="w-3 h-3" />
                        <span>مرجع عام لجميع الأقسام الدينية والثقافية</span>
                      </span>
                    ) : (
                      linkedNames.map((name) => (
                        <span
                          key={name}
                          className="px-2 py-0.5 rounded-md bg-[#FAF7F2] border border-[#E6DFD1] text-[11px] font-bold text-[#0B192C]"
                        >
                          {name}
                        </span>
                      ))
                    )}
                  </div>

                  <div className="p-2.5 rounded-xl bg-[#FAF7F2] border border-[#E6DFD1] text-[11px] text-slate-600">
                    {src.verifiedExcerpt && src.verifiedExcerpt.length > 20
                      ? `نص مقتبس محفوظ (${src.verifiedExcerpt.length} حرف) • جاهز للاستخراج المباشر مع بحث Google.`
                      : src.lastCheckMessage ||
                        (src.url && src.url.startsWith('http')
                          ? 'جاهز لتفعيل Google Search Grounding عند توليد أسئلة الأقسام المرتبطة.'
                          : 'مرجع كتابي معتمد في قائمة التوثيق.')}
                  </div>
                </div>

                <div className="pt-3 border-t border-[#E6DFD1] flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleCheckUrl(src)}
                      disabled={checkingId === src.id}
                      className="px-3 py-1.5 rounded-lg bg-[#0B192C] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      {checkingId === src.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <RefreshCcw className="w-3.5 h-3.5 text-[#C9A24D]" />
                      )}
                      <span>فحص الرابط</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setEditing(src)}
                      className="px-3 py-1.5 rounded-lg bg-[#FAF7F2] hover:bg-[#F3EFE6] border border-[#E6DFD1] text-xs font-bold text-[#0B192C] flex items-center gap-1 cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      <span>تعديل / ربط أقسام</span>
                    </button>
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => dataService.updateSource(src.id, { isApproved: !src.isApproved })}
                      className="p-1.5 rounded-lg hover:bg-[#FAF7F2] text-[#9B7729] cursor-pointer"
                      title={src.isApproved ? 'تعطيل الاعتماد' : 'تفعيل الاعتماد'}
                    >
                      <Power className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await dataService.deleteSource(src.id);
                        await dataService.logActivity({
                          action: 'حذف مرجع من بنك المصادر',
                          targetType: 'source',
                          targetName: src.name,
                          actorEmail,
                        });
                      }}
                      className="p-1.5 rounded-lg hover:bg-rose-50 text-rose-600 cursor-pointer"
                      title="حذف المرجع"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Add / Edit Reference Modal */}
      {editing && (
        <div className="fixed inset-0 z-[9995] flex items-center justify-center p-3 sm:p-6 bg-[#07111E]/80">
          <form
            onSubmit={handleSave}
            className="w-[94vw] max-w-2xl max-h-[90dvh] flex flex-col bg-white rounded-3xl border border-[#E6DFD1] shadow-2xl overflow-hidden"
          >
            <div className="p-4 sm:p-5 bg-[#0B192C] text-white flex items-center justify-between shrink-0">
              <h3 className="font-display font-extrabold text-base sm:text-lg">
                {editing.id ? 'تعديل المرجع / الرابط المعتمد' : 'إضافة رابط أو كتاب شيعي موثوق'}
              </h3>
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="p-2 min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl bg-white/10 hover:bg-white/20 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 sm:p-6 space-y-4 flex-1 min-h-0 overflow-y-auto custom-scrollbar">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-[#0B192C] block mb-1">اسم المرجع / الموقع / الكتاب</label>
                  <input
                    type="text"
                    required
                    value={editing.name || ''}
                    onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                    placeholder="مثال: شبكة رافد — سيرة السيدة الزهراء (ع)"
                    className="w-full px-3.5 py-2 rounded-xl bg-[#FAF7F2] border border-[#E6DFD1] text-xs font-bold"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-[#0B192C] block mb-1">نوع المرجع</label>
                  <select
                    value={editing.sourceType || 'موقع إلكتروني'}
                    onChange={(e) => setEditing({ ...editing, sourceType: e.target.value as ApprovedSourceType })}
                    className="w-full px-3.5 py-2 rounded-xl bg-[#FAF7F2] border border-[#E6DFD1] text-xs font-bold"
                  >
                    {SOURCE_TYPES.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-[#0B192C] block mb-1">
                    الرابط الإلكتروني (URL لبحث Google Grounding)
                  </label>
                  <input
                    type="text"
                    value={editing.url || ''}
                    onChange={(e) => setEditing({ ...editing, url: e.target.value })}
                    placeholder="https://rafed.net/..."
                    className="w-full px-3.5 py-2 rounded-xl bg-[#FAF7F2] border border-[#E6DFD1] text-xs font-mono dir-ltr"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-[#0B192C] block mb-1">المؤلف / المؤسسة</label>
                  <input
                    type="text"
                    value={editing.author || ''}
                    onChange={(e) => setEditing({ ...editing, author: e.target.value })}
                    placeholder="مثال: العلامة المجلسي / مركز الإشعاع"
                    className="w-full px-3.5 py-2 rounded-xl bg-[#FAF7F2] border border-[#E6DFD1] text-xs"
                  />
                </div>
              </div>

              <div>
                <label className="text-xs font-bold text-[#0B192C] block mb-1">
                  مقتطف نصي موثق (اختياري — يعزز دقة التوليد الحرفي)
                </label>
                <textarea
                  rows={4}
                  value={editing.verifiedExcerpt || ''}
                  onChange={(e) => setEditing({ ...editing, verifiedExcerpt: e.target.value })}
                  placeholder="الصق هنا نصاً أو حديثاً أو مقالة معتمدة إذا أردت الاستناد إليها مباشرة..."
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF7F2] border border-[#E6DFD1] text-xs leading-relaxed"
                />
              </div>

              <div>
                <label className="text-xs font-bold text-[#0B192C] block mb-1">
                  تخصيص أقسام محددة (اتركه فارغاً لجعله مرجعاً عاماً لكل الأقسام الدينية والثقافية)
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {categories.map((c) => {
                    const checked = (editing.linkedCategoryIds || []).includes(c.id);
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => {
                          const cur = editing.linkedCategoryIds || [];
                          setEditing({
                            ...editing,
                            linkedCategoryIds: checked ? cur.filter((x) => x !== c.id) : [...cur, c.id],
                          });
                        }}
                        className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold cursor-pointer ${
                          checked
                            ? 'bg-[#0B192C] text-[#D9B768] border-[#C9A24D]'
                            : 'bg-[#FAF7F2] text-slate-600 border-[#E6DFD1]'
                        }`}
                      >
                        {c.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="p-5 bg-[#FAF7F2] border-t border-[#E6DFD1] flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="px-4 py-2.5 rounded-xl bg-white border border-[#E6DFD1] text-xs font-bold cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-6 py-2.5 rounded-xl bg-[#0B192C] text-white text-xs font-bold flex items-center gap-2 cursor-pointer"
              >
                {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>حفظ المرجع</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
