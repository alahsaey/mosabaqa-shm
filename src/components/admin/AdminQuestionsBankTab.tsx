import React, { useState, useMemo } from 'react';
import {
  Plus,
  Search,
  Edit3,
  Trash2,
  FileText,
  Sparkles,
  Loader2,
  X,
  BookOpen,
  Film,
  Image as ImageIcon,
  Wand2,
  AlertTriangle,
  Upload,
  Target,
} from 'lucide-react';
import {
  ApprovedSource,
  Category,
  Question,
  QuestionDifficulty,
  QuestionType,
  ReviewStatus,
  ScoringSettings,
} from '../../types';
import { dataService, formatFriendlyArabicError, isNetworkOrOfflineError } from '../../lib/dataService';
import { dispatchQuestionsPurgedEvent } from '../../lib/adminSessionGuard';
import { authService } from '../../services/authService';
import { twelverKnowledgeGenerator } from '../../services/twelverKnowledgeGenerator';
import { questionHistoryService } from '../../services/questionHistoryService';
import { DIFFICULTY_LABELS, QUESTION_TYPE_LABELS } from '../../constants';
import { ResetQuestionsModal } from './ResetQuestionsModal';
import { areVideoClipsApproved, formatTimeMMSS } from '../../services/videoService';
import {
  buildHydratedLogoPatch,
  isLogoOrBrandCategory,
  isValidImageUrl,
  isValidSvgMarkup,
  resolveQuestionVisual,
} from '../../services/brandLogoService';
import { QuestionVisualCard } from '../game/QuestionVisualCard';

interface AdminQuestionsBankTabProps {
  categories: Category[];
  sources: ApprovedSource[];
  scoringSettings: ScoringSettings;
  actorEmail: string;
  onOpenVideoStudio?: (catId: string, questionId: string) => void;
}

export const AdminQuestionsBankTab: React.FC<AdminQuestionsBankTabProps> = ({
  categories,
  sources,
  scoringSettings,
  actorEmail,
  onOpenVideoStudio,
}) => {
  const [selectedCatId, setSelectedCatId] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | ReviewStatus>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [editingModal, setEditingModal] = useState<{
    catId: string;
    question: Partial<Question>;
  } | null>(null);
  const [bulkModalOpen, setBulkModalOpen] = useState(false);
  const [bulkCatId, setBulkCatId] = useState<string>(categories[0]?.id || '');
  const [bulkText, setBulkText] = useState('');
  const [bulkSourceName, setBulkSourceName] = useState('');
  const [bulkParsing, setBulkParsing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [generatingOptions, setGeneratingOptions] = useState(false);
  const [repairingLogos, setRepairingLogos] = useState(false);
  const [repairProgress, setRepairProgress] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Strict Domain-Locked category regeneration modal state
  const [regenCatModal, setRegenCatModal] = useState<Category | null>(null);
  const [regenMode, setRegenMode] = useState<'replace' | 'append'>('replace');
  const [regenBusy, setRegenBusy] = useState(false);
  const [regenProgress, setRegenProgress] = useState('');

  // Reset / Purge confirmation modal state
  const [resetModalMode, setResetModalMode] = useState<'category' | 'all' | null>(null);
  const [resetBusy, setResetBusy] = useState(false);
  const [resetProgress, setResetProgress] = useState<string | null>(null);
  const [resetError, setResetError] = useState<string | null>(null);
  const [postResetTargetCatId, setPostResetTargetCatId] = useState<string | null>(null);

  const selectedCategoryObj = useMemo(
    () => (selectedCatId !== 'all' ? categories.find((c) => c.id === selectedCatId) || null : null),
    [categories, selectedCatId]
  );

  const totalQuestionStats = useMemo(() => {
    let total = 0;
    let approved = 0;
    for (const c of categories) {
      for (const q of c.questions || []) {
        total++;
        if (!q.reviewStatus || q.reviewStatus === 'approved') {
          approved++;
        }
      }
    }
    return { total, approved };
  }, [categories]);

  const handleConfirmRegenCategory = async () => {
    if (!regenCatModal || regenBusy) return;
    const cat = regenCatModal;
    setRegenBusy(true);
    setFeedback(null);
    setRegenProgress(`جاري توليد 9 أسئلة مركّزة ومقفولة على قسم «${cat.name}» (3×20 + 3×40 + 3×60 نقطة)...`);

    try {
      const existingList = regenMode === 'append' ? (cat.questions || []).map((q) => q.text) : [];
      const res = await twelverKnowledgeGenerator.generateForCategory({
        category: cat,
        approvedSources: sources,
        scoringSettings,
        tierDistribution: { easy: 3, medium: 3, hard: 3 },
        existingQuestions: existingList,
        autoApproveVerifiedAI: true,
      });

      if (!res.questions || res.questions.length === 0) {
        throw new Error(res.message || `تعذر توليد أسئلة جديدة لقسم «${cat.name}».`);
      }

      if (regenMode === 'replace' && (cat.questions || []).length > 0) {
        const oldQs = cat.questions || [];
        setRegenProgress(`جاري مسح ${oldQs.length} سؤال سابق من قسم «${cat.name}»...`);
        const { deletedIds } = await dataService.resetCategoryQuestions(cat.id);
        await questionHistoryService.removeQuestionIdsFromHistory(deletedIds);
      }

      setRegenProgress(`جاري حفظ ${res.questions.length} سؤالاً جديداً بدفعة واحدة (Firestore + LocalStorage)...`);
      const preparedQuestions = res.questions.map((q) => ({
        text: q.text,
        answer: q.answer,
        points: q.points,
        questionType: q.questionType || 'multiple_choice',
        difficulty: q.difficulty || 'medium',
        options: q.options,
        imageUrl: q.imageUrl || '',
        ...(q.brandSlug ? { brandSlug: q.brandSlug } : {}),
        source: q.sourceName || `مراجع ${cat.name}`,
        sourceName: q.sourceName || `مراجع ${cat.name}`,
        sourceUrl: q.sourceUrl || '',
        sourceId: q.sourceId,
        volumePageOrHadith: q.volumePageOrHadith || cat.name,
        originalExcerpt: q.originalExcerpt || '',
        hint: q.hint || '',
        needsManualVerification: Boolean(q.needsManualVerification),
        verificationNote: q.verificationNote || '',
        reviewStatus: 'approved' as const,
      }));

      await dataService.addQuestionsBatch(cat.id, preparedQuestions, regenMode === 'replace');

      await dataService.logActivity({
        action: regenMode === 'replace' ? 'إعادة توليد أسئلة قسم بدقة (من بنك الأسئلة)' : 'إضافة دفعة أسئلة دقيقة لقسم',
        targetType: 'question',
        targetName: `${cat.name} (${res.questions.length} سؤال)`,
        actorEmail,
      });

      setFeedback(
        `تم ${regenMode === 'replace' ? 'استبدال وتوليد' : 'توليد وإضافة'} ${res.questions.length} سؤالاً متخصصاً لقسم «${cat.name}» (20 / 40 / 60 نقطة) بنجاح.`
      );
      setPostResetTargetCatId(null);
      setRegenCatModal(null);
    } catch (err: any) {
      setFeedback(formatFriendlyArabicError(err, `تعذر إعادة توليد أسئلة قسم «${cat.name}».`));
    } finally {
      setRegenBusy(false);
      setRegenProgress('');
    }
  };

  const handleConfirmResetOrPurge = async () => {
    if (!resetModalMode || resetBusy) return;
    setResetBusy(true);
    setResetError(null);
    setFeedback(null);

    try {
      const currentAdmin = authService.getCurrentUser();
      if (!currentAdmin) {
        setResetError('يجب تسجيل الدخول بحساب الإدارة المعتمد لإتمام عملية الحذف والتصفير.');
        return;
      }

      if (resetModalMode === 'category' && selectedCategoryObj) {
        setResetProgress(`جاري فحص أسئلة قسم «${selectedCategoryObj.name}»...`);
        let deletedCount = 0;
        let deletedIds: string[] = (selectedCategoryObj.questions || []).map((q) => q.id);
        let cloudNetworkError: any = null;

        try {
          const result = await dataService.resetCategoryQuestions(selectedCategoryObj.id, (info) => {
            if (info.totalToDelete > 0) {
              setResetProgress(`جاري الحذف... ${info.deletedSoFar} / ${info.totalToDelete} سؤال`);
            }
          });
          deletedCount = result.deletedCount;
          deletedIds = result.deletedIds;
        } catch (cloudErr: any) {
          if (isNetworkOrOfflineError(cloudErr)) {
            cloudNetworkError = cloudErr;
          } else {
            throw cloudErr;
          }
        }

        await questionHistoryService.removeQuestionIdsFromHistory(deletedIds);
        dispatchQuestionsPurgedEvent(selectedCategoryObj.id);
        setPostResetTargetCatId(selectedCategoryObj.id);

        if (cloudNetworkError) {
          setResetError(
            `${formatFriendlyArabicError(cloudNetworkError)} تم تصفير سجل القسم محلياً وإعادة العدّاد إلى 0.`
          );
          return;
        }

        try {
          await dataService.logActivity({
            action: 'تصفير أسئلة قسم محدد (من بنك الأسئلة)',
            targetType: 'question',
            targetName: `${selectedCategoryObj.name} (${deletedCount} سؤال)`,
            actorEmail,
          });
        } catch {
          // Non-blocking activity log
        }

        setFeedback(
          `تم تصفير وحذف ${deletedCount} سؤالاً من قسم «${selectedCategoryObj.name}» بنجاح. يمكنك الآن توليد أسئلة جديدة متوافقة مع القسم.`
        );
        setResetModalMode(null);
      } else if (resetModalMode === 'all') {
        setResetProgress('جاري فحص الأقسام وتجهيز دفعات الحذف...');
        let deletedCount = 0;
        let categoryCount = categories.length;
        let cloudNetworkError: any = null;

        try {
          const result = await dataService.purgeAllQuestions((info) => {
            if (info.totalToDelete > 0) {
              setResetProgress(`جاري الحذف... ${info.deletedSoFar} / ${info.totalToDelete} سؤال`);
            } else {
              setResetProgress(`جاري فحص الأقسام (${info.processedCategories} / ${info.totalCategories})...`);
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

        setResetProgress('جاري تصفير التخزين المحلي وسجل الأسئلة المستهلكة (IndexedDB / localStorage)...');
        await questionHistoryService.resetDeviceHistory();
        dispatchQuestionsPurgedEvent();
        setPostResetTargetCatId(categories[0]?.id || null);

        if (cloudNetworkError) {
          setResetError(
            `${formatFriendlyArabicError(cloudNetworkError)} تم تصفير التخزين المحلي وسجل الأسئلة المستهلكة وإعادة العدّاد إلى 0.`
          );
          return;
        }

        try {
          await dataService.logActivity({
            action: 'حذف وتصفير كامل الأسئلة في المسابقة وسجل اللعب',
            targetType: 'question',
            targetName: `${deletedCount} سؤال عبر ${categoryCount} قسم`,
            actorEmail,
          });
        } catch {
          // Non-blocking activity log
        }

        setFeedback(
          `تم حذف وتصفير ${deletedCount} سؤالاً من ${categoryCount} أقسام وتصفير سجل الأسئلة المستهلكة وإعادة العدّاد إلى 0 بنجاح.`
        );
        setResetModalMode(null);
      }
    } catch (err: any) {
      setResetError(formatFriendlyArabicError(err, 'حدث خطأ أثناء تصفير الأسئلة.'));
    } finally {
      setResetBusy(false);
      setResetProgress(null);
    }
  };

  const handleDeleteQuestionSafe = async (catId: string, q: Question) => {
    try {
      await dataService.deleteQuestion(catId, q.id);
      await dataService.logActivity({
        action: 'حذف سؤال',
        targetType: 'question',
        targetName: q.text.slice(0, 40),
        actorEmail,
      });
      setFeedback('تم حذف السؤال بنجاح.');
    } catch (err: any) {
      setFeedback(formatFriendlyArabicError(err, 'تعذر حذف السؤال حالياً.'));
    }
  };

  // Count questions in logo/brand categories that are missing persisted logos or still contain spoiler hints
  const logoRepairSummary = useMemo(() => {
    const logoCats = categories.filter((c) => isLogoOrBrandCategory(c));
    let totalLogoQuestions = 0;
    let needsRepairCount = 0;
    let unresolvedCount = 0;

    for (const cat of logoCats) {
      for (const q of cat.questions || []) {
        totalLogoQuestions++;
        const { changed, resolved } = buildHydratedLogoPatch(q, cat);
        if (changed) {
          needsRepairCount++;
        } else if (!resolved.hasVisual) {
          unresolvedCount++;
        }
      }
    }
    return {
      logoCategoryCount: logoCats.length,
      totalLogoQuestions,
      needsRepairCount,
      unresolvedCount,
    };
  }, [categories]);

  const flatQuestions = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    const list: { catId: string; catName: string; q: Question }[] = [];
    categories.forEach((c) => {
      if (selectedCatId !== 'all' && c.id !== selectedCatId) return;
      (c.questions || []).forEach((q) => {
        const status: ReviewStatus = q.reviewStatus || 'approved';
        if (statusFilter !== 'all' && status !== statusFilter) return;
        if (
          term &&
          !q.text.toLowerCase().includes(term) &&
          !q.answer.toLowerCase().includes(term) &&
          !(q.sourceName || q.source || '').toLowerCase().includes(term)
        ) {
          return;
        }
        list.push({ catId: c.id, catName: c.name, q });
      });
    });
    return list;
  }, [categories, selectedCatId, statusFilter, searchTerm]);

  const pointsByDifficulty = (diff: QuestionDifficulty): number => {
    if (diff === 'easy') return scoringSettings.easyPoints;
    if (diff === 'hard') return scoringSettings.hardPoints;
    if (diff === 'expert') return scoringSettings.expertPoints;
    return scoringSettings.mediumPoints;
  };

  const openNewQuestion = () => {
    const defaultCat = selectedCatId !== 'all' ? selectedCatId : categories[0]?.id || '';
    if (!defaultCat) return;
    setEditingModal({
      catId: defaultCat,
      question: {
        text: '',
        answer: '',
        questionType: 'multiple_choice',
        difficulty: 'medium',
        points: scoringSettings.mediumPoints,
        options: ['', '', '', ''],
        sourceName: sources[0]?.name || '',
        sourceUrl: sources[0]?.url || '',
        volumePageOrHadith: '',
        originalExcerpt: '',
        reviewStatus: 'approved',
        needsManualVerification: false,
      },
    });
  };

  const handleSaveQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingModal || !editingModal.catId) return;
    const { catId, question } = editingModal;
    if (!question.text?.trim() || !question.answer?.trim()) return;

    setSaving(true);
    try {
      const cleanOpts = (question.options || []).map((o) => o.trim()).filter(Boolean);
      const payload = {
        text: question.text.trim(),
        answer: question.answer.trim(),
        questionType: question.questionType || 'multiple_choice',
        difficulty: question.difficulty || 'medium',
        points: Number(question.points) || pointsByDifficulty(question.difficulty || 'medium'),
        options: cleanOpts.length > 0 ? cleanOpts : undefined,
        imageUrl: question.imageUrl?.trim() || '',
        logoSvg: question.logoSvg?.trim() || '',
        brandSlug: question.brandSlug?.trim() || '',
        sourceName: question.sourceName?.trim() || 'المصادر الشيعية المعتمدة',
        source: question.sourceName?.trim() || 'المصادر الشيعية المعتمدة',
        sourceUrl: question.sourceUrl?.trim() || '',
        volumePageOrHadith: question.volumePageOrHadith?.trim() || '',
        originalExcerpt: question.originalExcerpt?.trim() || '',
        reviewStatus: question.reviewStatus || 'approved',
        needsManualVerification: Boolean(question.needsManualVerification),
        hint: question.hint?.trim() || undefined,
      };

      if (question.id) {
        await dataService.updateQuestion(catId, question.id, payload);
        await dataService.logActivity({
          action: 'تعديل سؤال في البنك',
          targetType: 'question',
          targetName: payload.text.slice(0, 50),
          actorEmail,
        });
      } else {
        await dataService.addQuestion(catId, payload as any);
        await dataService.logActivity({
          action: 'إضافة سؤال يدوي جديد',
          targetType: 'question',
          targetName: payload.text.slice(0, 50),
          actorEmail,
        });
      }
      setEditingModal(null);
      setFeedback('تم حفظ السؤال وتوثيقه بنجاح.');
    } catch (err: any) {
      setFeedback(formatFriendlyArabicError(err, 'تعذر حفظ السؤال.'));
    } finally {
      setSaving(false);
    }
  };

  // Batch scan & auto-repair all logo/brand questions missing imageUrl/logoSvg or carrying text spoilers
  const handleAutoRepairBrandLogos = async () => {
    if (repairingLogos) return;
    const targetCats =
      selectedCatId !== 'all'
        ? categories.filter((c) => c.id === selectedCatId)
        : categories.filter((c) => isLogoOrBrandCategory(c));

    const scanCats = targetCats.length > 0 ? targetCats : categories;
    const tasks: Array<{ catId: string; qId: string; patch: Partial<Question> }> = [];
    let alreadyValid = 0;
    let unmatched = 0;

    for (const cat of scanCats) {
      const isLogoCat = isLogoOrBrandCategory(cat);
      if (!isLogoCat && selectedCatId === 'all') continue;
      for (const q of cat.questions || []) {
        const { changed, patch, resolved } = buildHydratedLogoPatch(q, cat);
        if (changed && Object.keys(patch).length > 0) {
          tasks.push({ catId: cat.id, qId: q.id, patch });
        } else if (resolved.hasVisual) {
          alreadyValid++;
        } else {
          unmatched++;
        }
      }
    }

    if (tasks.length === 0) {
      setFeedback(
        unmatched > 0
          ? `جميع الشعارات المعروفة مكتملة (${alreadyValid} سؤال)، وتوجد ${unmatched} أسئلة تحتاج إدخال رابط شعار يدوياً.`
          : `جميع أسئلة الشعارات (${alreadyValid} سؤال) مرتبطة بشعارات SVG صالحة ومنظّفة بالفعل.`
      );
      return;
    }

    setRepairingLogos(true);
    setRepairProgress(`0 / ${tasks.length}`);
    let updatedCount = 0;
    let failedCount = 0;

    try {
      for (let i = 0; i < tasks.length; i++) {
        const task = tasks[i];
        try {
          await dataService.updateQuestion(task.catId, task.qId, task.patch);
          updatedCount++;
        } catch {
          failedCount++;
        }
        if ((i + 1) % 3 === 0 || i === tasks.length - 1) {
          setRepairProgress(`${i + 1} / ${tasks.length}`);
        }
      }

      await dataService.logActivity({
        action: 'توليد وإصلاح شعارات البراندات تلقائياً',
        targetType: 'question',
        targetName: `${updatedCount} سؤال`,
        actorEmail,
      });

      setFeedback(
        `تم إصلاح وحفظ ${updatedCount} سؤال بشعارات SVG عالية الدقة وإزالة التلميحات النصية${
          unmatched > 0 ? ` (${unmatched} أسئلة لم يُتعرّف على براندها تلقائياً)` : ''
        }${failedCount > 0 ? ` • تعذر حفظ ${failedCount}` : ''}.`
      );
    } finally {
      setRepairingLogos(false);
      setRepairProgress(null);
    }
  };

  // Auto-resolve brand logo for the single question currently open in the Add/Edit modal
  const handleAutoFetchModalBrandLogo = () => {
    if (!editingModal) return;
    const cat = categories.find((c) => c.id === editingModal.catId);
    const pseudoQ = {
      id: editingModal.question.id || 'draft',
      text: editingModal.question.text || '',
      answer: editingModal.question.answer || '',
      points: editingModal.question.points || 20,
      isAnswered: false,
      imageUrl: '',
      logoSvg: '',
    } as Question;
    const resolved = resolveQuestionVisual(pseudoQ, cat || { id: 'logos', name: 'الشعارات والعلامات التجارية' });
    if (!resolved.hasVisual) {
      setFeedback('لم يتم العثور على شعار تلقائي لهذا الاسم؛ يمكنك لصق رابط الشعار أو رفعه من جهازك.');
      return;
    }
    setEditingModal({
      ...editingModal,
      question: {
        ...editingModal.question,
        imageUrl: resolved.primaryImageUrl,
        logoSvg: resolved.inlineSvg || '',
        brandSlug: resolved.brandSlug || '',
        text: resolved.cleanedSpoiler ? resolved.displayText : editingModal.question.text,
      },
    });
  };

  const handleUploadQuestionImage = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !editingModal) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (dataUrl) {
        setEditingModal((prev) =>
          prev
            ? {
                ...prev,
                question: {
                  ...prev.question,
                  imageUrl: dataUrl,
                  logoSvg: '',
                },
              }
            : prev
        );
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleAutoOptions = async () => {
    if (!editingModal?.question.text || !editingModal?.question.answer) return;
    setGeneratingOptions(true);
    try {
      const opts = await twelverKnowledgeGenerator.generateOptions(
        editingModal.question.text,
        editingModal.question.answer
      );
      setEditingModal({
        ...editingModal,
        question: { ...editingModal.question, options: opts },
      });
    } finally {
      setGeneratingOptions(false);
    }
  };

  const handleBulkImport = async () => {
    const targetCat = bulkCatId || categories[0]?.id;
    if (!targetCat || !bulkText.trim()) return;
    setBulkParsing(true);
    try {
      const parsed = await twelverKnowledgeGenerator.parseBulkQuestions({
        rawText: bulkText,
        sourceName: bulkSourceName || 'المصادر الشيعية المعتمدة',
      });
      for (const q of parsed) {
        await dataService.addQuestion(targetCat, {
          text: q.text,
          answer: q.answer,
          points: q.points || scoringSettings.mediumPoints,
          difficulty: q.difficulty || 'medium',
          questionType: q.questionType || 'multiple_choice',
          options: q.options || [],
          sourceName: q.sourceName || bulkSourceName || 'المصادر الشيعية المعتمدة',
          source: q.sourceName || bulkSourceName || 'المصادر الشيعية المعتمدة',
          volumePageOrHadith: q.volumePageOrHadith || '',
          reviewStatus: 'pending',
          needsManualVerification: true,
        });
      }
      await dataService.logActivity({
        action: 'استيراد دفعة أسئلة للمراجعة',
        targetType: 'question',
        targetName: `${parsed.length} سؤال`,
        actorEmail,
      });
      setBulkModalOpen(false);
      setBulkText('');
      setFeedback(`تم استيراد ${parsed.length} سؤال وإحالتها لقائمة المراجعة الإدارية.`);
    } catch (err: any) {
      setFeedback(err?.message || 'فشل تحليل النص المرفق.');
    } finally {
      setBulkParsing(false);
    }
  };

  return (
    <div className="space-y-6 text-right">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display font-extrabold text-2xl text-[#0B192C]">بنك الأسئلة العام</h2>
          <p className="text-xs text-slate-600 mt-0.5">
            استعراض وتعديل وتوثيق جميع الأسئلة • الأسئلة المعتمدة:{' '}
            <span className="font-mono font-extrabold text-[#0F766E]">{totalQuestionStats.approved}</span>
            {' '}من إجمالي{' '}
            <span className="font-mono font-extrabold text-[#0B192C]">{totalQuestionStats.total}</span>
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {selectedCategoryObj && (
            <>
              <button
                type="button"
                disabled={regenBusy}
                onClick={() => {
                  setRegenMode('replace');
                  setRegenCatModal(selectedCategoryObj);
                }}
                className="px-4 py-2.5 bg-[#0B192C] hover:bg-[#13253E] disabled:opacity-60 text-[#F4D98E] border border-[#C9A24D]/50 text-xs font-extrabold rounded-xl flex items-center gap-2 cursor-pointer shadow-sm"
                title="مسح الأسئلة الخاطئة وتوليد 9 أسئلة مركّزة متدرجة (3×20 + 3×40 + 3×60) مقفولة على هذا القسم"
              >
                <Target className="w-4 h-4 text-[#C9A24D]" />
                <span>
                  {(selectedCategoryObj.questions || []).length === 0
                    ? 'توليد أسئلة جديدة متوافقة مع القسم ✨'
                    : 'إعادة توليد أسئلة هذا القسم بدقة 🎯'}
                </span>
              </button>

              {(selectedCategoryObj.questions || []).length > 0 && (
                <button
                  type="button"
                  disabled={resetBusy}
                  onClick={() => {
                    setResetError(null);
                    setResetModalMode('category');
                  }}
                  className="px-4 py-2.5 bg-rose-50 hover:bg-rose-100 disabled:opacity-50 text-rose-800 border border-rose-200 text-xs font-extrabold rounded-xl flex items-center gap-2 cursor-pointer"
                  title="حذف جميع أسئلة هذا القسم فقط"
                >
                  <Trash2 className="w-4 h-4 text-rose-600" />
                  <span>تصفير أسئلة القسم 🗑️</span>
                </button>
              )}
            </>
          )}

          <button
            type="button"
            disabled={resetBusy || totalQuestionStats.total === 0}
            onClick={() => {
              setResetError(null);
              setResetModalMode('all');
            }}
            className="px-4 py-2.5 bg-rose-600 hover:bg-rose-700 disabled:opacity-45 text-white text-xs font-extrabold rounded-xl flex items-center gap-2 cursor-pointer shadow-sm"
            title="حذف جميع الأسئلة من كافة الأقسام وتصفير سجل الأسئلة المستهلكة"
          >
            <AlertTriangle className="w-4 h-4" />
            <span>حذف وتصفير كامل الأسئلة ⚠️</span>
          </button>

          <button
            type="button"
            disabled={repairingLogos}
            onClick={handleAutoRepairBrandLogos}
            className="px-4 py-2.5 bg-[#C9A24D] hover:bg-[#D9B768] disabled:opacity-60 text-[#0B192C] text-xs font-extrabold rounded-xl flex items-center gap-2 cursor-pointer shadow-sm"
            title="فحص جميع أسئلة قسم الشعارات وتوليد شعارات SVG عالية الدقة وتنظيف التلميحات النصية"
          >
            {repairingLogos ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Wand2 className="w-4 h-4" />
            )}
            <span>
              {repairingLogos
                ? `جاري الإصلاح (${repairProgress || '...'})`
                : 'توليد / إصلاح الشعارات تلقائياً ✨'}
            </span>
            {!repairingLogos && logoRepairSummary.needsRepairCount > 0 && (
              <span className="px-1.5 py-0.5 rounded-md bg-[#0B192C] text-[#F4D98E] font-mono text-[10px]">
                {logoRepairSummary.needsRepairCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              setBulkCatId(selectedCatId !== 'all' ? selectedCatId : categories[0]?.id || '');
              setBulkModalOpen(true);
            }}
            className="px-4 py-2.5 bg-white border border-[#E6DFD1] hover:bg-[#F3EFE6] text-[#0B192C] text-xs font-bold rounded-xl flex items-center gap-2 cursor-pointer"
          >
            <FileText className="w-4 h-4 text-[#9B7729]" />
            <span>استيراد نص جماعي</span>
          </button>

          <button
            type="button"
            onClick={openNewQuestion}
            className="px-5 py-2.5 bg-[#0B192C] hover:bg-[#13253E] text-white text-xs font-bold rounded-xl flex items-center gap-2 cursor-pointer"
          >
            <Plus className="w-4 h-4 text-[#C9A24D]" />
            <span>إضافة سؤال جديد</span>
          </button>
        </div>
      </div>

      {feedback && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-bold flex flex-wrap items-center justify-between gap-2">
          <span>{feedback}</span>
          <div className="flex items-center gap-2">
            {postResetTargetCatId && categories.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  const target =
                    selectedCategoryObj ||
                    categories.find((c) => c.id === postResetTargetCatId) ||
                    categories[0];
                  if (target) {
                    setRegenMode('replace');
                    setRegenCatModal(target);
                  }
                }}
                className="px-3.5 py-1.5 rounded-lg bg-[#0B192C] hover:bg-[#13253E] text-[#F4D98E] border border-[#C9A24D]/50 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5 text-[#C9A24D]" />
                <span>توليد أسئلة جديدة متوافقة مع القسم ✨</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setFeedback(null);
                setPostResetTargetCatId(null);
              }}
              className="cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Filters */}
      <div className="surface-card rounded-2xl p-4 grid grid-cols-1 md:grid-cols-3 gap-3">
        <select
          value={selectedCatId}
          onChange={(e) => setSelectedCatId(e.target.value)}
          className="px-3.5 py-2.5 rounded-xl bg-[#FAF7F2] border border-[#E6DFD1] text-xs font-bold text-[#0B192C]"
        >
          <option value="all">جميع الأقسام ({categories.length})</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name} ({c.questions?.length || 0})
            </option>
          ))}
        </select>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as any)}
          className="px-3.5 py-2.5 rounded-xl bg-[#FAF7F2] border border-[#E6DFD1] text-xs font-bold text-[#0B192C]"
        >
          <option value="all">كل الحالات</option>
          <option value="approved">معتمد وجاهز</option>
          <option value="pending">قيد المراجعة</option>
          <option value="rejected">مرفوض</option>
          <option value="archived">مؤرشف</option>
        </select>

        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="بحث في نص السؤال أو الإجابة أو المصدر..."
            className="w-full pr-9 pl-3 py-2.5 rounded-xl bg-[#FAF7F2] border border-[#E6DFD1] text-xs font-semibold text-[#0B192C]"
          />
        </div>
      </div>

      {/* Questions List */}
      <div className="space-y-3">
        {flatQuestions.slice(0, 80).map(({ catId, catName, q }) => {
          const status = q.reviewStatus || 'approved';
          const catObj = categories.find((c) => c.id === catId);
          const visualInfo = resolveQuestionVisual(q, catObj);
          const missingLogoWarning = visualInfo.isLogoCategory && !visualInfo.hasVisual;

          return (
            <div key={`${catId}-${q.id}`} className="surface-card rounded-2xl p-5 flex flex-col sm:flex-row justify-between gap-4">
              {visualInfo.hasVisual && (
                <QuestionVisualCard question={q} category={catObj} compact />
              )}
              <div className="space-y-2 flex-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold">
                  <span className="text-[#9B7729]">{catName}</span>
                  <span className="text-slate-300">•</span>
                  <span className="text-[#0B192C]">{QUESTION_TYPE_LABELS[q.questionType || 'multiple_choice']}</span>
                  <span className="text-slate-300">•</span>
                  <span className="font-mono text-slate-600">{q.points} نقطة</span>
                  <span className="text-slate-300">•</span>
                  <span
                    className={
                      status === 'approved'
                        ? 'text-emerald-700'
                        : status === 'pending'
                          ? 'text-amber-700'
                          : 'text-rose-700'
                    }
                  >
                    {status === 'approved' ? 'معتمد' : status === 'pending' ? 'بانتظار المراجعة' : status === 'rejected' ? 'مرفوض' : 'مؤرشف'}
                  </span>
                  {missingLogoWarning && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-100 text-amber-800 text-[10px]">
                      <AlertTriangle className="w-3 h-3" />
                      <span>شعار مفقود</span>
                    </span>
                  )}
                </div>

                <h4 className="font-bold text-sm text-[#0B192C]">{q.text}</h4>
                <p className="text-xs text-emerald-800 font-bold">الإجابة: {q.answer}</p>

                <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                  <span className="flex items-center gap-1.5">
                    <BookOpen className="w-3.5 h-3.5 text-[#9B7729]" />
                    <span>
                      {q.sourceName || q.source || 'بدون مصدر مسجل'}
                      {q.volumePageOrHadith ? ` (${q.volumePageOrHadith})` : ''}
                    </span>
                  </span>
                  {q.videoClips && q.videoClips.length > 0 && (
                    <span
                      className={`flex items-center gap-1 font-bold ${
                        areVideoClipsApproved(q.videoClips, q.clipApproved) ? 'text-[#0F766E]' : 'text-amber-700'
                      }`}
                    >
                      <Film className="w-3.5 h-3.5" />
                      <span>
                        {q.videoClips.length} مقطع ({formatTimeMMSS(q.videoClips[0].startTime)} - {formatTimeMMSS(q.videoClips[0].endTime)})
                        {areVideoClipsApproved(q.videoClips, q.clipApproved) ? ' • معتمد' : ' • بانتظار اعتماد المقطع'}
                      </span>
                    </span>
                  )}
                </div>
              </div>

              <div className="flex items-start gap-2 shrink-0">
                {onOpenVideoStudio && (
                  <button
                    type="button"
                    onClick={() => onOpenVideoStudio(catId, q.id)}
                    className="px-3 py-1.5 rounded-lg bg-[#0B192C] hover:bg-[#13253E] text-[#D9B768] text-xs font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <Film className="w-3.5 h-3.5" />
                    <span>{q.videoClips?.length ? 'تحرير المشهد' : 'ربط فيديو'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setEditingModal({ catId, question: q })}
                  className="px-3 py-1.5 rounded-lg bg-[#FAF7F2] hover:bg-[#F3EFE6] border border-[#E6DFD1] text-xs font-bold text-[#0B192C] flex items-center gap-1 cursor-pointer"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  <span>تعديل</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleDeleteQuestionSafe(catId, q)}
                  className="p-2 text-rose-600 hover:bg-rose-50 rounded-lg cursor-pointer"
                  title="حذف السؤال"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          );
        })}

        {flatQuestions.length === 0 && (
          <div className="surface-card rounded-2xl p-10 text-center space-y-4">
            <p className="text-slate-500 text-sm font-bold">
              {selectedCategoryObj
                ? `لا توجد أسئلة مسجلة حالياً في قسم «${selectedCategoryObj.name}».`
                : 'لا توجد أسئلة مطابقة للتصفية الحالية.'}
            </p>
            {(selectedCategoryObj || categories.length > 0) && (
              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  disabled={regenBusy}
                  onClick={() => {
                    const target = selectedCategoryObj || categories[0];
                    if (target) {
                      setRegenMode('replace');
                      setRegenCatModal(target);
                    }
                  }}
                  className="px-5 py-2.5 rounded-xl bg-[#C9A24D] hover:bg-[#D9B768] text-[#0B192C] text-xs font-extrabold inline-flex items-center gap-2 cursor-pointer shadow-sm"
                >
                  <Sparkles className="w-4 h-4" />
                  <span>
                    {selectedCategoryObj
                      ? `توليد أسئلة جديدة متوافقة مع قسم «${selectedCategoryObj.name}» ✨`
                      : 'توليد أسئلة جديدة متوافقة مع القسم ✨'}
                  </span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Add/Edit Question Modal */}
      {editingModal && (
        <div className="fixed inset-0 z-[9995] flex items-center justify-center p-3 sm:p-6 bg-[#07111E]/80">
          <form
            onSubmit={handleSaveQuestion}
            className="w-[94vw] max-w-2xl max-h-[90dvh] flex flex-col bg-white rounded-3xl border border-[#E6DFD1] shadow-2xl overflow-hidden"
          >
            <div className="p-4 sm:p-5 bg-[#0B192C] text-white flex items-center justify-between shrink-0">
              <h3 className="font-display font-extrabold text-base sm:text-lg">
                {editingModal.question.id ? 'تعديل السؤال وتوثيق المصدر' : 'إضافة سؤال موثق جديد'}
              </h3>
              <button
                type="button"
                onClick={() => setEditingModal(null)}
                className="p-2 min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl bg-white/10 hover:bg-white/20 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 sm:p-6 space-y-4 flex-1 min-h-0 overflow-y-auto custom-scrollbar">
              {!editingModal.question.id && (
                <div>
                  <label className="text-xs font-bold text-[#0B192C] block mb-1">القسم</label>
                  <select
                    value={editingModal.catId}
                    onChange={(e) => setEditingModal({ ...editingModal, catId: e.target.value })}
                    className="w-full px-3 py-2.5 rounded-xl bg-[#FAF7F2] border border-[#E6DFD1] text-xs font-bold"
                  >
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="text-xs font-bold text-[#0B192C] block mb-1">نص السؤال</label>
                <textarea
                  rows={2}
                  required
                  value={editingModal.question.text || ''}
                  onChange={(e) =>
                    setEditingModal({
                      ...editingModal,
                      question: { ...editingModal.question, text: e.target.value },
                    })
                  }
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF7F2] border border-[#E6DFD1] text-xs font-bold"
                />
              </div>

              <div>
                <label className="text-xs font-bold text-[#0B192C] block mb-1">الإجابة الصحيحة</label>
                <input
                  type="text"
                  required
                  value={editingModal.question.answer || ''}
                  onChange={(e) =>
                    setEditingModal({
                      ...editingModal,
                      question: { ...editingModal.question, answer: e.target.value },
                    })
                  }
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF7F2] border border-[#E6DFD1] text-xs font-bold"
                />
              </div>

              {/* Question Logo / Image Preview & Auto-Resolver */}
              <div className="p-4 rounded-2xl bg-[#FAF7F2] border border-[#E6DFD1] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs font-extrabold text-[#0B192C] flex items-center gap-1.5">
                    <ImageIcon className="w-4 h-4 text-[#9B7729]" />
                    <span>صورة أو شعار السؤال (SVG / رابط صورة)</span>
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleAutoFetchModalBrandLogo}
                      className="px-3 py-1.5 rounded-lg bg-[#0B192C] hover:bg-[#13253E] text-[#D9B768] text-[11px] font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Wand2 className="w-3.5 h-3.5" />
                      <span>جلب شعار البراند تلقائياً</span>
                    </button>
                    <label className="px-3 py-1.5 rounded-lg bg-white hover:bg-[#F3EFE6] border border-[#E6DFD1] text-[#0B192C] text-[11px] font-bold flex items-center gap-1.5 cursor-pointer">
                      <Upload className="w-3.5 h-3.5 text-[#9B7729]" />
                      <span>رفع صورة</span>
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/svg+xml"
                        onChange={handleUploadQuestionImage}
                        className="hidden"
                      />
                    </label>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row items-center gap-3">
                  {isValidImageUrl(editingModal.question.imageUrl) ||
                  isValidSvgMarkup(editingModal.question.logoSvg) ? (
                    <QuestionVisualCard
                      question={{
                        id: editingModal.question.id || 'preview',
                        text: editingModal.question.text || '',
                        answer: editingModal.question.answer || '',
                        imageUrl: editingModal.question.imageUrl,
                        logoSvg: editingModal.question.logoSvg,
                        brandSlug: editingModal.question.brandSlug,
                      }}
                      category={categories.find((c) => c.id === editingModal.catId)}
                      compact
                    />
                  ) : (
                    <div className="w-24 h-20 rounded-xl bg-white border border-[#E6DFD1] flex items-center justify-center p-2 shrink-0">
                      <span className="text-[10px] font-bold text-slate-400 text-center">
                        لا توجد معاينة
                      </span>
                    </div>
                  )}

                  <div className="flex-1 w-full space-y-2">
                    <input
                      type="text"
                      dir="ltr"
                      value={editingModal.question.imageUrl || ''}
                      onChange={(e) =>
                        setEditingModal({
                          ...editingModal,
                          question: {
                            ...editingModal.question,
                            imageUrl: e.target.value,
                            logoSvg: e.target.value ? '' : editingModal.question.logoSvg,
                          },
                        })
                      }
                      placeholder="https://cdn.simpleicons.org/audi/000000"
                      className="w-full px-3 py-2 rounded-xl bg-white border border-[#E6DFD1] text-xs font-mono text-left"
                    />
                    {(editingModal.question.imageUrl || editingModal.question.logoSvg) && (
                      <button
                        type="button"
                        onClick={() =>
                          setEditingModal({
                            ...editingModal,
                            question: {
                              ...editingModal.question,
                              imageUrl: '',
                              logoSvg: '',
                              brandSlug: '',
                            },
                          })
                        }
                        className="text-[11px] font-bold text-rose-600 hover:underline cursor-pointer"
                      >
                        إزالة الشعار / الصورة
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="text-xs font-bold text-[#0B192C] block mb-1">نوع السؤال</label>
                  <select
                    value={editingModal.question.questionType || 'multiple_choice'}
                    onChange={(e) =>
                      setEditingModal({
                        ...editingModal,
                        question: { ...editingModal.question, questionType: e.target.value as QuestionType },
                      })
                    }
                    className="w-full px-3 py-2.5 rounded-xl bg-[#FAF7F2] border border-[#E6DFD1] text-xs font-bold"
                  >
                    {(Object.keys(QUESTION_TYPE_LABELS) as QuestionType[]).map((qt) => (
                      <option key={qt} value={qt}>
                        {QUESTION_TYPE_LABELS[qt]}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-xs font-bold text-[#0B192C] block mb-1">الصعوبة</label>
                  <select
                    value={editingModal.question.difficulty || 'medium'}
                    onChange={(e) => {
                      const d = e.target.value as QuestionDifficulty;
                      setEditingModal({
                        ...editingModal,
                        question: {
                          ...editingModal.question,
                          difficulty: d,
                          points: pointsByDifficulty(d),
                        },
                      });
                    }}
                    className="w-full px-3 py-2.5 rounded-xl bg-[#FAF7F2] border border-[#E6DFD1] text-xs font-bold"
                  >
                    {(Object.keys(DIFFICULTY_LABELS) as QuestionDifficulty[]).map((d) => (
                      <option key={d} value={d}>
                        {DIFFICULTY_LABELS[d]}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-xs font-bold text-[#0B192C] block mb-1">النقاط</label>
                  <input
                    type="number"
                    value={editingModal.question.points || 20}
                    onChange={(e) =>
                      setEditingModal({
                        ...editingModal,
                        question: { ...editingModal.question, points: Number(e.target.value) },
                      })
                    }
                    className="w-full px-3 py-2.5 rounded-xl bg-[#FAF7F2] border border-[#E6DFD1] text-xs font-bold font-mono"
                  />
                </div>
              </div>

              {/* Options */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-[#0B192C]">خيارات الاختيار المتعدد (اختياري)</label>
                  <button
                    type="button"
                    onClick={handleAutoOptions}
                    disabled={generatingOptions}
                    className="text-xs font-bold text-[#9B7729] flex items-center gap-1 hover:underline cursor-pointer"
                  >
                    {generatingOptions ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                    <span>توليد خيارات منطقية</span>
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {[0, 1, 2, 3].map((idx) => (
                    <input
                      key={idx}
                      type="text"
                      value={(editingModal.question.options || [])[idx] || ''}
                      onChange={(e) => {
                        const next = [...(editingModal.question.options || ['', '', '', ''])];
                        next[idx] = e.target.value;
                        setEditingModal({
                          ...editingModal,
                          question: { ...editingModal.question, options: next },
                        });
                      }}
                      placeholder={`خيار ${idx + 1}`}
                      className="px-3 py-2 rounded-xl bg-[#FAF7F2] border border-[#E6DFD1] text-xs font-semibold"
                    />
                  ))}
                </div>
              </div>

              {/* Shia Source Attribution */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-[#E6DFD1]">
                <div>
                  <label className="text-xs font-bold text-[#0B192C] block mb-1">المصدر الشيعي المعتمد</label>
                  <input
                    type="text"
                    value={editingModal.question.sourceName || ''}
                    onChange={(e) =>
                      setEditingModal({
                        ...editingModal,
                        question: { ...editingModal.question, sourceName: e.target.value },
                      })
                    }
                    placeholder="مثال: بحار الأنوار / نهج البلاغة"
                    className="w-full px-3 py-2 rounded-xl bg-[#FAF7F2] border border-[#E6DFD1] text-xs font-semibold"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-[#0B192C] block mb-1">الجزء / الصفحة / رقم الحديث</label>
                  <input
                    type="text"
                    value={editingModal.question.volumePageOrHadith || ''}
                    onChange={(e) =>
                      setEditingModal({
                        ...editingModal,
                        question: { ...editingModal.question, volumePageOrHadith: e.target.value },
                      })
                    }
                    placeholder="مثال: ج16 ص42 أو الخطبة 193"
                    className="w-full px-3 py-2 rounded-xl bg-[#FAF7F2] border border-[#E6DFD1] text-xs font-semibold"
                  />
                </div>
              </div>

              <div>
                <label className="text-xs font-bold text-[#0B192C] block mb-1">النص المقتبس من المصدر</label>
                <textarea
                  rows={2}
                  value={editingModal.question.originalExcerpt || ''}
                  onChange={(e) =>
                    setEditingModal({
                      ...editingModal,
                      question: { ...editingModal.question, originalExcerpt: e.target.value },
                    })
                  }
                  className="w-full px-3 py-2 rounded-xl bg-[#FAF7F2] border border-[#E6DFD1] text-xs"
                />
              </div>
            </div>

            <div className="p-4 sm:p-5 bg-[#FAF7F2] border-t border-[#E6DFD1] flex justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setEditingModal(null)}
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
                <span>حفظ السؤال</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Bulk Import Modal */}
      {bulkModalOpen && (
        <div className="fixed inset-0 z-[9995] flex items-center justify-center p-3 sm:p-6 bg-[#07111E]/80">
          <div className="w-[94vw] max-w-xl max-h-[90dvh] flex flex-col bg-white rounded-3xl border border-[#E6DFD1] shadow-2xl overflow-hidden">
            <div className="p-4 sm:p-5 bg-[#0B192C] text-white flex items-center justify-between shrink-0">
              <h3 className="font-display font-extrabold text-base sm:text-lg">استيراد أسئلة من نص موثق</h3>
              <button
                type="button"
                onClick={() => setBulkModalOpen(false)}
                className="p-2 min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl bg-white/10 hover:bg-white/20 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-4 sm:p-6 space-y-4 flex-1 min-h-0 overflow-y-auto custom-scrollbar">
              <select
                value={bulkCatId}
                onChange={(e) => setBulkCatId(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF7F2] border border-[#E6DFD1] text-xs font-bold"
              >
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>

              <input
                type="text"
                value={bulkSourceName}
                onChange={(e) => setBulkSourceName(e.target.value)}
                placeholder="اسم المصدر الشيعي الموثق لهذه الدفعة..."
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF7F2] border border-[#E6DFD1] text-xs font-semibold"
              />

              <textarea
                rows={7}
                value={bulkText}
                onChange={(e) => setBulkText(e.target.value)}
                placeholder="الصق هنا نص الأسئلة والأجوبة لاستخراجها وتوجيهها لقائمة المراجعة..."
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF7F2] border border-[#E6DFD1] text-xs"
              />

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setBulkModalOpen(false)}
                  className="px-4 py-2.5 rounded-xl bg-white border border-[#E6DFD1] text-xs font-bold cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="button"
                  disabled={bulkParsing || !bulkText.trim()}
                  onClick={handleBulkImport}
                  className="px-5 py-2.5 rounded-xl bg-[#0B192C] text-white text-xs font-bold flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  {bulkParsing && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>استخراج وإرسال للمراجعة</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Strict Domain-Locked Category Regeneration Modal */}
      {regenCatModal && (
        <div className="fixed inset-0 z-[9996] flex items-center justify-center p-3 sm:p-6 bg-[#07111E]/85">
          <div className="w-[94vw] max-w-lg max-h-[90dvh] flex flex-col bg-white rounded-3xl border border-[#E6DFD1] shadow-2xl overflow-hidden text-right">
            <div className="p-4 sm:p-5 bg-[#0B192C] text-white flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <Target className="w-5 h-5 text-[#C9A24D] shrink-0" />
                <h3 className="font-display font-extrabold text-base sm:text-lg truncate">
                  إعادة توليد أسئلة القسم بدقة 🎯
                </h3>
              </div>
              <button
                type="button"
                disabled={regenBusy}
                onClick={() => setRegenCatModal(null)}
                className="p-2 min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl bg-white/10 hover:bg-white/20 disabled:opacity-40 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 flex-1 min-h-0 overflow-y-auto custom-scrollbar">
              <div className="p-4 rounded-2xl bg-[#FAF7F2] border border-[#E6DFD1] space-y-1">
                <div className="text-xs font-bold text-[#9B7729]">القسم المقفول موضوعياً</div>
                <div className="font-display font-extrabold text-base text-[#0B192C]">
                  {regenCatModal.name}
                </div>
                {regenCatModal.description && (
                  <p className="text-xs text-slate-600 leading-relaxed">{regenCatModal.description}</p>
                )}
              </div>

              <div className="space-y-2">
                <button
                  type="button"
                  disabled={regenBusy}
                  onClick={() => setRegenMode('replace')}
                  className={`w-full p-3.5 rounded-xl border text-right cursor-pointer ${
                    regenMode === 'replace'
                      ? 'bg-[#0B192C] text-white border-[#C9A24D]'
                      : 'bg-[#FAF7F2] text-[#0B192C] border-[#E6DFD1]'
                  }`}
                >
                  <div className="text-xs font-extrabold">استبدال الأسئلة الحالية بالكامل (موصى به)</div>
                  <div className={`text-[11px] mt-1 ${regenMode === 'replace' ? 'text-slate-300' : 'text-slate-600'}`}>
                    حذف الأسئلة السابقة وتوليد 9 أسئلة مركّزة متدرجة (3×20 + 3×40 + 3×60 نقطة) حصراً في «{regenCatModal.name}».
                  </div>
                </button>

                <button
                  type="button"
                  disabled={regenBusy}
                  onClick={() => setRegenMode('append')}
                  className={`w-full p-3.5 rounded-xl border text-right cursor-pointer ${
                    regenMode === 'append'
                      ? 'bg-[#0B192C] text-white border-[#C9A24D]'
                      : 'bg-[#FAF7F2] text-[#0B192C] border-[#E6DFD1]'
                  }`}
                >
                  <div className="text-xs font-extrabold">إضافة 9 أسئلة جديدة مع الإبقاء على الحالية</div>
                  <div className={`text-[11px] mt-1 ${regenMode === 'append' ? 'text-slate-300' : 'text-slate-600'}`}>
                    توليد وإضافة 9 أسئلة مركّزة مقفولة على الموضوع مع الحفاظ على الأسئلة الحالية.
                  </div>
                </button>
              </div>

              {regenProgress && (
                <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-[#0B192C] text-xs font-bold flex items-center gap-2.5">
                  <Loader2 className="w-4 h-4 animate-spin text-[#9B7729] shrink-0" />
                  <span>{regenProgress}</span>
                </div>
              )}
            </div>

            <div className="p-4 sm:p-5 bg-[#FAF7F2] border-t border-[#E6DFD1] flex justify-end gap-2 shrink-0">
              <button
                type="button"
                disabled={regenBusy}
                onClick={() => setRegenCatModal(null)}
                className="px-4 py-2.5 rounded-xl border border-[#E6DFD1] bg-white text-xs font-bold text-slate-700 disabled:opacity-45 cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={regenBusy}
                onClick={handleConfirmRegenCategory}
                className="px-5 py-2.5 rounded-xl bg-[#C9A24D] hover:bg-[#D9B768] disabled:opacity-50 text-[#0B192C] text-xs font-extrabold flex items-center gap-2 cursor-pointer"
              >
                {regenBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Target className="w-4 h-4" />}
                <span>{regenBusy ? 'جاري التوليد والحفظ...' : 'بدء التوليد الدقيق الآن'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reset / Purge Questions Confirmation Modal */}
      <ResetQuestionsModal
        isOpen={Boolean(resetModalMode)}
        mode={resetModalMode || 'all'}
        categoryName={selectedCategoryObj?.name}
        questionCount={
          resetModalMode === 'category'
            ? (selectedCategoryObj?.questions || []).length
            : totalQuestionStats.total
        }
        categoryCount={categories.length}
        busy={resetBusy}
        progressText={resetProgress}
        errorText={resetError}
        onCancel={() => {
          if (!resetBusy) {
            setResetModalMode(null);
            setResetError(null);
          }
        }}
        onConfirm={handleConfirmResetOrPurge}
      />
    </div>
  );
};
