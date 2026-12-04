import React, { useState, useMemo, useEffect } from 'react';
import {
  Sparkles,
  BookOpen,
  ShieldAlert,
  CheckCircle2,
  Loader2,
  AlertTriangle,
  Save,
  ExternalLink,
  Zap,
  Globe,
  Library,
} from 'lucide-react';
import {
  ApprovedSource,
  Category,
  CompetitionConfig,
  QuestionDifficulty,
  QuestionType,
  ScoringSettings,
} from '../../types';
import {
  fetchServerGeminiKeyDiagnostics,
  GeneratedGroundedQuestion,
  GeminiApiKeyDiagnostics,
  GeminiApiKeyTestResult,
  getGeminiKeyDiagnostics,
  testActiveGeminiKey,
  twelverKnowledgeGenerator,
} from '../../services/twelverKnowledgeGenerator';
import { dataService } from '../../lib/dataService';
import { spawnTapRipple } from '../../lib/ripple';
import { DIFFICULTY_LABELS, QUESTION_TYPE_LABELS } from '../../constants';

interface AdminAiGeneratorTabProps {
  categories: Category[];
  sources: ApprovedSource[];
  scoringSettings: ScoringSettings;
  competitionConfig: CompetitionConfig;
  actorEmail: string;
}

export const AdminAiGeneratorTab: React.FC<AdminAiGeneratorTabProps> = ({
  categories,
  sources,
  scoringSettings,
  competitionConfig,
  actorEmail,
}) => {
  const [categoryId, setCategoryId] = useState(categories[0]?.id || '');
  const [selectedSourceIds, setSelectedSourceIds] = useState<string[]>([]);
  const [difficulty, setDifficulty] = useState<QuestionDifficulty>('medium');
  const [questionTypes, setQuestionTypes] = useState<QuestionType[]>(['multiple_choice']);
  const [count, setCount] = useState<number>(3);
  const [isGenerating, setIsGenerating] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [insufficientNotice, setInsufficientNotice] = useState<string | null>(null);
  const [previewList, setPreviewList] = useState<GeneratedGroundedQuestion[]>([]);
  const [saveAsApproved, setSaveAsApproved] = useState(false);
  const [savedSuccess, setSavedSuccess] = useState<string | null>(null);
  const [testingKey, setTestingKey] = useState(false);
  const [keyTestResult, setKeyTestResult] = useState<GeminiApiKeyTestResult | null>(null);
  const [keyDiag, setKeyDiag] = useState<GeminiApiKeyDiagnostics>(() => getGeminiKeyDiagnostics());

  useEffect(() => {
    void fetchServerGeminiKeyDiagnostics().then(setKeyDiag);
  }, []);

  const handleTestKey = async () => {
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

  const activeCategory = useMemo(
    () => categories.find((c) => c.id === categoryId) || categories[0],
    [categories, categoryId]
  );

  const approvedWhitelist = useMemo(() => sources.filter((s) => s.isApproved), [sources]);

  const effectiveSources = useMemo(() => {
    if (selectedSourceIds.length > 0) {
      return approvedWhitelist.filter((s) => selectedSourceIds.includes(s.id));
    }
    if (activeCategory?.linkedSourceIds && activeCategory.linkedSourceIds.length > 0) {
      const linked = approvedWhitelist.filter((s) => activeCategory.linkedSourceIds!.includes(s.id));
      if (linked.length > 0) return linked;
    }
    const catMapped = approvedWhitelist.filter((s) => s.linkedCategoryIds?.includes(activeCategory?.id || ''));
    // Do NOT silently dump unrelated general sources into a specialized category!
    return catMapped;
  }, [approvedWhitelist, selectedSourceIds, activeCategory]);

  const handleGenerate = async (balancedDomainLocked = false) => {
    if (!activeCategory) return;

    setIsGenerating(true);
    setErrorMsg(null);
    setInsufficientNotice(null);
    setSavedSuccess(null);
    setPreviewList([]);

    try {
      const res = balancedDomainLocked
        ? await twelverKnowledgeGenerator.generateForCategory({
            category: activeCategory,
            approvedSources: selectedSourceIds.length > 0 ? effectiveSources : sources,
            scoringSettings,
            tierDistribution: { easy: 3, medium: 3, hard: 3 },
            existingQuestions: (activeCategory.questions || []).map((q) => q.text),
            autoApproveVerifiedAI: competitionConfig.autoApproveVerifiedAI,
          })
        : await twelverKnowledgeGenerator.generateQuestions({
            categoryId: activeCategory.id,
            categoryName: activeCategory.name,
            categoryDescription: activeCategory.description,
            categoryGroup: activeCategory.group,
            approvedSources: effectiveSources,
            difficulty,
            questionTypes: questionTypes.length > 0 ? questionTypes : ['multiple_choice'],
            count,
            existingQuestions: (activeCategory.questions || []).map((q) => q.text),
            scoringSettings,
            autoApproveVerifiedAI: competitionConfig.autoApproveVerifiedAI,
            strictDomainLock: true,
            allowTopicGroundedGeneration: true,
          });

      if (res.insufficientSource || res.questions.length === 0) {
        setInsufficientNotice(
          res.message ||
            'المصادر المعتمدة المحددة لا تحتوي على مادة نصية كافية حالياً لتوليد أسئلة دقيقة مطابقة لموضوع القسم.'
        );
      } else {
        setPreviewList(res.questions);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'تعذر الاتصال بمحرك التوليد الموثق.');
    } finally {
      setIsGenerating(false);
    }
  };

  const handleSaveGenerated = async () => {
    if (!activeCategory || previewList.length === 0) return;
    setIsSaving(true);
    setErrorMsg(null);
    try {
      const preparedBatch = previewList.map((q) => {
        const finalStatus =
          saveAsApproved && !q.needsManualVerification ? 'approved' : q.reviewStatus || 'pending';
        return {
          text: q.text,
          answer: q.answer,
          points: q.points,
          questionType: q.questionType,
          difficulty: q.difficulty,
          options: q.options,
          imageUrl: q.imageUrl || '',
          ...(q.brandSlug ? { brandSlug: q.brandSlug } : {}),
          source: q.sourceName,
          sourceName: q.sourceName,
          sourceUrl: q.sourceUrl,
          sourceId: q.sourceId,
          volumePageOrHadith: q.volumePageOrHadith,
          originalExcerpt: q.originalExcerpt,
          hint: q.hint,
          needsManualVerification: q.needsManualVerification,
          verificationNote: q.verificationNote,
          reviewStatus: finalStatus,
        };
      });

      await dataService.addQuestionsBatch(activeCategory.id, preparedBatch, false);

      await dataService.logActivity({
        action: 'توليد وحفظ أسئلة مقفولة على القسم بالذكاء الاصطناعي',
        targetType: 'question',
        targetName: `${activeCategory.name} (${previewList.length} سؤال)`,
        actorEmail,
      });

      setSavedSuccess(`تم حفظ ${previewList.length} سؤال في قسم «${activeCategory.name}» بنجاح.`);
      setPreviewList([]);
    } catch (err: any) {
      setErrorMsg(err?.message || 'حدث خطأ أثناء حفظ الأسئلة.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="space-y-6 text-right">
      <div>
        <h2 className="font-display font-extrabold text-2xl text-[#0B192C]">
          محرك توليد الأسئلة الموثق (حصراً من المصادر الشيعية المعتمدة)
        </h2>
        <p className="text-xs text-slate-600 mt-1">
          يمنع المحرك منعاً باتاً الاعتماد على الذاكرة العامة أو المواقع غير المعتمدة، ويرفض التوليد إذا لم تتوفر نصوص كافية في القائمة البيضاء.
        </p>
      </div>

      {/* Dual-Mode Twelver Grounding & Engine Health Card */}
      <div className="p-4 sm:p-5 rounded-2xl bg-[#0B192C] text-[#FAF7F2] border border-[#C9A24D]/40 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            {effectiveSources.some((s) => /^https?:\/\//i.test(s.url || '')) ? (
              <Globe className="w-6 h-6 text-[#C9A24D] shrink-0" />
            ) : (
              <Library className="w-6 h-6 text-[#C9A24D] shrink-0" />
            )}
            <div>
              <div className="font-bold text-sm text-[#D9B768]">
                {effectiveSources.some((s) => /^https?:\/\//i.test(s.url || ''))
                  ? 'الوضع الأول: الاستناد إلى الروابط المخصصة عبر Google Search'
                  : 'الوضع الثاني: التوليد التلقائي بأمهات الكتب الشيعية الاثني عشرية'}
              </div>
              <div className="text-xs text-slate-300 mt-0.5">
                {effectiveSources.length > 0
                  ? `مرتبط بـ ${effectiveSources.length} مرجع/رابط معتمد من بنك المراجع.`
                  : 'يلتزم المحرك تلقائياً بمكتبة الكافي وبحار الأنوار والميزان والغدير ونهج البلاغة (أو تخصص القسم العلمي/الثقافي).'}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-mono text-slate-300 bg-white/10 px-2.5 py-1 rounded-lg" dir="ltr">
              {keyDiag.hasKey ? keyDiag.maskedKey : 'NO KEY'}
            </span>
            <button
              type="button"
              disabled={testingKey}
              onPointerDown={(e) => {
                if (!testingKey) spawnTapRipple(e, 'gold');
              }}
              onClick={handleTestKey}
              className="px-3.5 py-1.5 rounded-xl bg-[#C9A24D] hover:bg-[#D9B768] hover:shadow-[0_0_18px_rgba(212,175,55,0.45)] disabled:opacity-55 text-[#0B192C] text-xs font-extrabold flex items-center gap-1.5 cursor-pointer btn-tactile btn-ripple"
            >
              {testingKey ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Zap className="w-3.5 h-3.5" />}
              <span>اختبار صلاحية المفتاح الآن ⚡</span>
            </button>
          </div>
        </div>

        {keyTestResult && (
          <div
            className={`p-3 rounded-xl text-xs font-bold border ${
              keyTestResult.ok
                ? 'bg-emerald-950/60 border-emerald-400/50 text-emerald-200'
                : 'bg-rose-950/60 border-rose-400/50 text-rose-200'
            }`}
          >
            {keyTestResult.message}
          </div>
        )}
      </div>

      {/* Generator Controls */}
      <div className="surface-card rounded-2xl p-6 space-y-5">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className="text-xs font-bold text-[#0B192C] block mb-1.5">القسم الثقافي المستهدف</label>
            <select
              value={activeCategory?.id || ''}
              onChange={(e) => {
                setCategoryId(e.target.value);
                setSelectedSourceIds([]);
              }}
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF7F2] border border-[#E6DFD1] text-xs font-bold text-[#0B192C]"
            >
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="text-xs font-bold text-[#0B192C] block mb-1.5">مستوى الصعوبة</label>
            <select
              value={difficulty}
              onChange={(e) => setDifficulty(e.target.value as QuestionDifficulty)}
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF7F2] border border-[#E6DFD1] text-xs font-bold text-[#0B192C]"
            >
              {(Object.keys(DIFFICULTY_LABELS) as QuestionDifficulty[]).map((d) => (
                <option key={d} value={d}>
                  {DIFFICULTY_LABELS[d]}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="text-xs font-bold text-[#0B192C] block mb-1.5">عدد الأسئلة المطلوب (١ - ١٠)</label>
            <input
              type="number"
              min={1}
              max={10}
              value={count}
              onChange={(e) => setCount(Math.min(10, Math.max(1, Number(e.target.value) || 1)))}
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF7F2] border border-[#E6DFD1] text-xs font-bold font-mono text-[#0B192C]"
            />
          </div>
        </div>

        {/* Question Types */}
        <div>
          <label className="text-xs font-bold text-[#0B192C] block mb-2">أنواع الأسئلة المطلوبة</label>
          <div className="flex flex-wrap gap-2">
            {(Object.keys(QUESTION_TYPE_LABELS) as QuestionType[]).map((qt) => {
              const selected = questionTypes.includes(qt);
              return (
                <button
                  key={qt}
                  type="button"
                  onClick={() =>
                    setQuestionTypes((prev) =>
                      selected ? (prev.length > 1 ? prev.filter((x) => x !== qt) : prev) : [...prev, qt]
                    )
                  }
                  className={`px-3 py-1.5 rounded-xl border text-xs font-bold cursor-pointer ${
                    selected
                      ? 'bg-[#0B192C] text-[#D9B768] border-[#C9A24D]'
                      : 'bg-[#FAF7F2] text-slate-600 border-[#E6DFD1]'
                  }`}
                >
                  {QUESTION_TYPE_LABELS[qt]}
                </button>
              );
            })}
          </div>
        </div>

        {/* Specific Source Filter */}
        <div>
          <label className="text-xs font-bold text-[#0B192C] block mb-2">
            تحديد مصادر بعينها (اتركه فارغاً لاستخدام المصادر المرتبطة بالقسم تلقائياً)
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {approvedWhitelist.map((src) => {
              const picked = selectedSourceIds.includes(src.id);
              const hasExcerpt = Boolean(src.verifiedExcerpt && src.verifiedExcerpt.trim().length >= 40);
              return (
                <button
                  key={src.id}
                  type="button"
                  onClick={() =>
                    setSelectedSourceIds((prev) =>
                      picked ? prev.filter((x) => x !== src.id) : [...prev, src.id]
                    )
                  }
                  className={`p-3 rounded-xl border text-right text-xs transition-all cursor-pointer ${
                    picked
                      ? 'bg-emerald-50 border-emerald-500 text-emerald-950 font-bold'
                      : 'bg-[#FAF7F2] border-[#E6DFD1] text-slate-700 hover:border-[#C9A24D]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-bold">{src.name}</span>
                    {hasExcerpt && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />}
                  </div>
                  <div className="text-[10px] text-slate-500 mt-1 truncate">
                    {hasExcerpt ? 'يحتوي نصاً موثقاً' : src.url || 'بحاجة لنص مقتبس أو فحص رابط'}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
          <label className="flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={saveAsApproved}
              onChange={(e) => setSaveAsApproved(e.target.checked)}
              className="rounded border-[#E6DFD1]"
            />
            <span>اعتماد الأسئلة الموثقة مباشرة عند الحفظ (تُستثنى الأسئلة المحتاجة لمراجعة يدوية)</span>
          </label>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isGenerating || !activeCategory}
              onPointerDown={(e) => {
                if (!isGenerating && activeCategory) spawnTapRipple(e, 'gold');
              }}
              onClick={() => handleGenerate(true)}
              className="group px-5 py-3 bg-[#C9A24D] hover:bg-[#D9B768] hover:shadow-[0_0_25px_rgba(212,175,55,0.45)] disabled:opacity-50 text-[#0B192C] text-xs font-extrabold rounded-xl flex items-center gap-2 cursor-pointer shadow-sm btn-tactile animate-gold-shimmer btn-ripple"
            >
              {isGenerating ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Sparkles className="w-4 h-4 transition-transform duration-300 group-hover:rotate-12 group-hover:scale-110" />
              )}
              <span>توليد متدرج مقفول على القسم (20 / 40 / 60) 🎯</span>
            </button>

            <button
              type="button"
              disabled={isGenerating || !activeCategory}
              onPointerDown={(e) => {
                if (!isGenerating && activeCategory) spawnTapRipple(e, 'gold');
              }}
              onClick={() => handleGenerate(false)}
              className="group px-6 py-3 bg-[#0B192C] hover:bg-[#13253E] hover:shadow-[0_0_20px_rgba(201,162,77,0.3)] disabled:opacity-50 text-white text-xs font-bold rounded-xl flex items-center gap-2 cursor-pointer btn-tactile btn-ripple"
            >
              {isGenerating ? (
                <Loader2 className="w-4 h-4 animate-spin text-[#C9A24D]" />
              ) : (
                <Sparkles className="w-4 h-4 text-[#C9A24D] transition-transform duration-300 group-hover:rotate-12" />
              )}
              <span>{isGenerating ? 'جاري التوليد المقفول على القسم...' : 'توليد الأسئلة حسب الإعدادات'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Notices */}
      {errorMsg && (
        <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold flex items-start gap-2">
          <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}

      {insufficientNotice && (
        <div className="p-5 rounded-2xl bg-[#F7F1DF] border border-[#C9A24D] text-[#0B192C] text-xs font-bold space-y-1.5">
          <div className="flex items-center gap-2 text-[#9B7729]">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>تنبيه عدم كفاية النص المصدري المعتمد</span>
          </div>
          <p className="text-slate-700 leading-relaxed">{insufficientNotice}</p>
          <p className="text-slate-600">
            لضمان عدم التوليد من الذاكرة العامة: انتقل إلى قسم «إدارة المصادر المعتمدة»، واضغط «فحص قراءة الرابط» أو أضف مقتطفاً نصياً موثقاً من الكتاب/المرجع.
          </p>
        </div>
      )}

      {savedSuccess && (
        <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-bold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-700" />
          <span>{savedSuccess}</span>
        </div>
      )}

      {/* Generated Preview */}
      {previewList.length > 0 && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="font-display font-bold text-lg text-[#0B192C]">
              معاينة الأسئلة المولدة ({previewList.length})
            </h3>
            <button
              type="button"
              disabled={isSaving}
              onPointerDown={(e) => {
                if (!isSaving) spawnTapRipple(e, 'light');
              }}
              onClick={handleSaveGenerated}
              className="px-6 py-3 bg-[#0F766E] hover:bg-[#0D5F59] hover:shadow-[0_0_18px_rgba(15,118,110,0.4)] text-white text-xs font-bold rounded-xl flex items-center gap-2 cursor-pointer btn-tactile btn-ripple"
            >
              {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              <span>حفظ جميع الأسئلة في البنك</span>
            </button>
          </div>

          <div className="space-y-3">
            {previewList.map((q, idx) => (
              <div key={idx} className="surface-card rounded-2xl p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 font-bold text-[#9B7729]">
                    <span>#{idx + 1}</span>
                    <span>•</span>
                    <span>{QUESTION_TYPE_LABELS[q.questionType]}</span>
                    <span>•</span>
                    <span>{DIFFICULTY_LABELS[q.difficulty]} ({q.points} نقطة)</span>
                  </div>
                  {q.needsManualVerification && (
                    <span className="text-xs font-bold text-amber-700 flex items-center gap-1">
                      <AlertTriangle className="w-3.5 h-3.5" />
                      يتطلب مراجعة إدارية يدوية
                    </span>
                  )}
                </div>

                <h4 className="font-bold text-base text-[#0B192C]">{q.text}</h4>
                <p className="text-sm font-bold text-emerald-800">الإجابة الصحيحة: {q.answer}</p>

                {q.options && q.options.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {q.options.map((o, oIdx) => (
                      <div key={oIdx} className="px-3 py-2 rounded-xl bg-[#FAF7F2] border border-[#E6DFD1] text-xs font-semibold">
                        {oIdx + 1}. {o}
                      </div>
                    ))}
                  </div>
                )}

                <div className="p-3 rounded-xl bg-[#FAF7F2] border border-[#E6DFD1] text-xs space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 font-bold text-[#0B192C]">
                    <span>
                      المصدر: {q.sourceName} {q.volumePageOrHadith ? `— (${q.volumePageOrHadith})` : ''}
                    </span>
                    {q.sourceUrl && q.sourceUrl.startsWith('http') && (
                      <a
                        href={q.sourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[#0F766E] hover:underline flex items-center gap-1"
                      >
                        <span>الرابط المعتمد</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                  {q.originalExcerpt && (
                    <p className="text-slate-600 leading-relaxed">النص المستخرج: «{q.originalExcerpt}»</p>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
