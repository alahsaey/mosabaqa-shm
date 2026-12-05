import React, { useRef, useState } from 'react';
import {
  Plus,
  Edit3,
  Trash2,
  FolderPlus,
  Check,
  X,
  Power,
  Loader2,
  BookOpen,
  Sparkles,
  Link2,
  Upload,
  RefreshCw,
  Image as ImageIcon,
  AlertCircle,
  CheckCircle2,
  RotateCcw,
  Target,
  Pause,
  Play,
  Layers,
  StopCircle,
} from 'lucide-react';
import { ApprovedSource, Category, QuestionDifficulty, QuestionType, ScoringSettings } from '../../types';
import { dataService, DBGroup, formatFriendlyArabicError, isNetworkOrOfflineError } from '../../lib/dataService';
import { spawnTapRipple } from '../../lib/ripple';
import { dispatchQuestionsPurgedEvent } from '../../lib/adminSessionGuard';
import { authService } from '../../services/authService';
import { twelverKnowledgeGenerator } from '../../services/twelverKnowledgeGenerator';
import { questionHistoryService } from '../../services/questionHistoryService';
import { DIFFICULTY_LABELS, QUESTION_TYPE_LABELS } from '../../constants';
import { ResetQuestionsModal } from './ResetQuestionsModal';
import { BrandIcon, BRAND_ICON_OPTIONS } from '../ui/BrandIcon';
import {
  getBespokeCategoryImage,
  isLegacyDefaultCategoryImage,
  resolveCategoryImage,
} from '../../lib/assets';
import {
  generateAICategoryImage,
  processCategoryImageUpload,
  validateExternalImageUrl,
} from '../../services/categoryImageService';

type ImageModeTab = 'ai' | 'url' | 'upload';

interface AdminCategoriesTabProps {
  categories: Category[];
  groups: DBGroup[];
  sources: ApprovedSource[];
  scoringSettings?: ScoringSettings;
  actorEmail: string;
}

export const AdminCategoriesTab: React.FC<AdminCategoriesTabProps> = ({
  categories,
  groups,
  sources,
  scoringSettings,
  actorEmail,
}) => {
  const [newGroupName, setNewGroupName] = useState('');
  const [editingCat, setEditingCat] = useState<Partial<Category> | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  // Per-card quick AI image refresh state
  const [refreshingCardId, setRefreshingCardId] = useState<string | null>(null);

  // Strict Domain-Locked Question Regeneration Modal state
  const [regenTargetCat, setRegenTargetCat] = useState<Category | null>(null);
  const [regenMode, setRegenMode] = useState<'replace' | 'append'>('replace');
  const [regenBusy, setRegenBusy] = useState(false);
  const [regenProgress, setRegenProgress] = useState('');
  const [regenError, setRegenError] = useState<string | null>(null);

  // Bulk All-Categories Sequential Generator state
  const [bulkModalOpen, setBulkModalOpen] = useState(false);
  const [bulkScope, setBulkScope] = useState<'empty' | 'all'>('empty');
  const [bulkStatus, setBulkStatus] = useState<'idle' | 'running' | 'paused' | 'completed' | 'cancelled'>('idle');
  const [bulkCurrentIndex, setBulkCurrentIndex] = useState(0);
  const [bulkTotalCount, setBulkTotalCount] = useState(0);
  const [bulkCurrentCatName, setBulkCurrentCatName] = useState('');
  const [bulkSubStatus, setBulkSubStatus] = useState('');
  const [bulkGeneratedTotal, setBulkGeneratedTotal] = useState(0);
  const [bulkSucceededCount, setBulkSucceededCount] = useState(0);
  const [bulkFailedItems, setBulkFailedItems] = useState<
    Array<{ categoryId: string; categoryName: string; error: string }>
  >([]);
  const [bulkLogs, setBulkLogs] = useState<
    Array<{ categoryName: string; status: 'success' | 'error'; count?: number; note: string }>
  >([]);
  const [bulkConfigError, setBulkConfigError] = useState<string | null>(null);
  const bulkCancelRef = useRef(false);
  const bulkPauseRef = useRef(false);

  // Reset single category questions state
  const [resetTargetCat, setResetTargetCat] = useState<Category | null>(null);
  const [resetBusy, setResetBusy] = useState(false);
  const [resetProgress, setResetProgress] = useState<string | null>(null);
  const [resetError, setResetError] = useState<string | null>(null);
  const [recentlyResetCat, setRecentlyResetCat] = useState<Category | null>(null);

  // Modal Image Studio state
  const [imageTab, setImageTab] = useState<ImageModeTab>('ai');
  const [customImageSet, setCustomImageSet] = useState(false);
  const [autoGenerateOnCreate, setAutoGenerateOnCreate] = useState(true);
  const [directUrlInput, setDirectUrlInput] = useState('');
  const [imageBusy, setImageBusy] = useState(false);
  const [imageBusyLabel, setImageBusyLabel] = useState('');
  const [imageError, setImageError] = useState<string | null>(null);
  const [imageNotice, setImageNotice] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const resetModalImageState = (cat: Partial<Category> | null, isNew: boolean) => {
    setImageError(null);
    setImageNotice(null);
    setImageBusy(false);
    setImageBusyLabel('');
    setAutoGenerateOnCreate(isNew);

    const existingUrl = (cat?.imageUrl || '').trim();
    const hasCustom = Boolean(existingUrl && !isLegacyDefaultCategoryImage(existingUrl));
    setCustomImageSet(hasCustom);

    if (existingUrl.startsWith('data:image/')) {
      setImageTab('upload');
      setDirectUrlInput('');
    } else if (/^https?:\/\//i.test(existingUrl) && !existingUrl.includes('pollinations.ai')) {
      setImageTab('url');
      setDirectUrlInput(existingUrl);
    } else {
      setImageTab('ai');
      setDirectUrlInput('');
    }
  };

  const openNewModal = () => {
    const draft: Partial<Category> = {
      name: '',
      group: groups[0]?.name || 'دينية',
      description: '',
      difficulty: 'medium',
      targetQuestionCount: 15,
      allowedQuestionTypes: ['multiple_choice', 'historical', 'islamic_figures'],
      linkedSourceIds: [],
      iconUrl: 'BookOpen',
      imageUrl: '',
      timerDuration: 60,
      isActive: true,
    };
    setEditingCat(draft);
    resetModalImageState(draft, true);
  };

  const openEditModal = (cat: Category) => {
    const resolved = resolveCategoryImage(cat);
    const draft: Partial<Category> = { ...cat, imageUrl: resolved };
    setEditingCat(draft);
    resetModalImageState(cat, false);
  };

  const closeModal = () => {
    if (saving || imageBusy) return;
    setEditingCat(null);
    setImageError(null);
    setImageNotice(null);
  };

  const handleAddGroup = async () => {
    const clean = newGroupName.trim();
    if (!clean) return;
    await dataService.addGroup({ name: clean, order: groups.length });
    await dataService.logActivity({
      action: 'إضافة تصنيف رئيسي',
      targetType: 'category',
      targetName: clean,
      actorEmail,
    });
    setNewGroupName('');
  };

  const handleDeleteGroup = async (grp: DBGroup) => {
    await dataService.deleteGroup(grp.id);
    await dataService.logActivity({
      action: 'حذف تصنيف رئيسي',
      targetType: 'category',
      targetName: grp.name,
      actorEmail,
    });
  };

  // Quick "تحديث الصورة ✨" button directly on a category card
  const handleQuickRefreshCardImage = async (cat: Category) => {
    if (refreshingCardId) return;
    setRefreshingCardId(cat.id);
    setMessage(null);
    setErrorBanner(null);

    try {
      const result = await generateAICategoryImage({
        name: cat.name,
        description: cat.description,
        group: cat.group,
        currentImageUrl: cat.imageUrl,
      });

      await dataService.updateCategory(cat.id, { imageUrl: result.imageUrl });
      await dataService.logActivity({
        action: 'تحديث غلاف قسم بالتراث المحلي',
        targetType: 'category',
        targetName: cat.name,
        actorEmail,
      });
      setMessage(`تم تحديث غلاف قسم «${cat.name}» بنجاح.`);
    } catch (err: any) {
      setErrorBanner(err?.message || `تعذر تحديث صورة قسم «${cat.name}». يرجى المحاولة مجدداً.`);
    } finally {
      setRefreshingCardId(null);
    }
  };

  // Strict Domain-Locked regeneration for a single category (replaces or appends balanced 20/40/60 set)
  const handleConfirmRegenerateCategoryQuestions = async () => {
    if (!regenTargetCat || regenBusy) return;
    const cat = regenTargetCat;
    setRegenBusy(true);
    setRegenError(null);
    setMessage(null);
    setErrorBanner(null);
    setRegenProgress(`جاري توليد 9 أسئلة مركّزة ومقفولة على «${cat.name}» (3×20 + 3×40 + 3×60 نقطة)...`);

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
        throw new Error(res.message || `تعذر توليد أسئلة جديدة لقسم «${cat.name}». يرجى إعادة المحاولة.`);
      }

      if (regenMode === 'replace' && (cat.questions || []).length > 0) {
        const oldQuestions = cat.questions || [];
        setRegenProgress(`جاري حذف ${oldQuestions.length} سؤال سابق من قسم «${cat.name}»...`);
        const { deletedIds } = await dataService.resetCategoryQuestions(cat.id);
        await questionHistoryService.removeQuestionIdsFromHistory(deletedIds);
      }

      setRegenProgress(`جاري حفظ ${res.questions.length} سؤالاً بدفعة واحدة (Firestore + LocalStorage)...`);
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

      try {
        await dataService.logActivity({
          action: regenMode === 'replace' ? 'إعادة توليد أسئلة قسم بدقة (استبدال كامل)' : 'توليد دفعة أسئلة دقيقة لقسم',
          targetType: 'question',
          targetName: `${cat.name} (${res.questions.length} سؤال 20/40/60)`,
          actorEmail,
        });
      } catch {
        // Non-blocking activity log
      }

      setMessage(
        `تم ${regenMode === 'replace' ? 'استبدال وتوليد' : 'توليد وإضافة'} ${res.questions.length} سؤالاً متخصصاً ومقفولاً بدقة على قسم «${cat.name}» (موزعة بين 20 / 40 / 60 نقطة) بنجاح.`
      );
      setRecentlyResetCat(null);
      setRegenTargetCat(null);
    } catch (err: any) {
      const friendly = formatFriendlyArabicError(err, `حدث خطأ أثناء إعادة توليد أسئلة قسم «${cat.name}».`);
      setRegenError(friendly);
      setErrorBanner(friendly);
    } finally {
      setRegenBusy(false);
      setRegenProgress('');
    }
  };

  // Helper to sleep safely while honoring pause/cancel signals during Bulk Sequential Generation
  const waitWithPauseAndCancel = async (ms: number): Promise<'ok' | 'cancelled'> => {
    let elapsed = 0;
    const step = 150;
    while (elapsed < ms || bulkPauseRef.current) {
      if (bulkCancelRef.current) return 'cancelled';
      await new Promise((resolve) => setTimeout(resolve, step));
      if (!bulkPauseRef.current) {
        elapsed += step;
      }
    }
    return bulkCancelRef.current ? 'cancelled' : 'ok';
  };

  const openBulkGeneratorModal = () => {
    const emptyCount = categories.filter((c) => (c.questions || []).length === 0).length;
    setBulkScope(emptyCount > 0 ? 'empty' : 'all');
    setBulkStatus('idle');
    setBulkCurrentIndex(0);
    setBulkTotalCount(0);
    setBulkCurrentCatName('');
    setBulkSubStatus('');
    setBulkGeneratedTotal(0);
    setBulkSucceededCount(0);
    setBulkFailedItems([]);
    setBulkLogs([]);
    setBulkConfigError(null);
    bulkCancelRef.current = false;
    bulkPauseRef.current = false;
    setBulkModalOpen(true);
  };

  const handleToggleBulkPause = () => {
    if (bulkStatus === 'running') {
      bulkPauseRef.current = true;
      setBulkStatus('paused');
      setBulkSubStatus('تم الإيقاف المؤقت — اضغط «استئناف» للمتابعة من نفس القسم أو «إلغاء» للتوقف.');
    } else if (bulkStatus === 'paused') {
      bulkPauseRef.current = false;
      setBulkStatus('running');
      setBulkSubStatus('جاري استئناف التوليد المتسلسل...');
    }
  };

  const handleCancelBulkGeneration = () => {
    bulkCancelRef.current = true;
    bulkPauseRef.current = false;
    setBulkSubStatus('جاري الإيقاف بأمان مع الاحتفاظ بجميع الأسئلة المحفوظة...');
  };

  // Sequential Queue Bulk Generator (9 focused Qs/category: 3×20 + 3×40 + 3×60, 2s delay, auto-retry ×2)
  const handleStartBulkGeneration = async () => {
    if (bulkStatus === 'running' || bulkStatus === 'paused') return;

    const targetCategories =
      bulkScope === 'empty'
        ? categories.filter((c) => (c.questions || []).length === 0)
        : [...categories];

    if (targetCategories.length === 0) {
      setBulkConfigError('لا توجد أقسام فارغة حالياً. يمكنك اختيار «توليد لجميع الأقسام» لزيادة مخزون الأسئلة.');
      return;
    }

    setBulkConfigError(null);
    bulkCancelRef.current = false;
    bulkPauseRef.current = false;
    setBulkStatus('running');
    setBulkTotalCount(targetCategories.length);
    setBulkCurrentIndex(0);
    setBulkGeneratedTotal(0);
    setBulkSucceededCount(0);
    setBulkFailedItems([]);
    setBulkLogs([]);

    let totalQsSaved = 0;
    let totalCatsSucceeded = 0;
    const failedAccumulator: Array<{ categoryId: string; categoryName: string; error: string }> = [];

    for (let idx = 0; idx < targetCategories.length; idx++) {
      // Wait if paused, exit if cancelled before starting next category
      const gate = await waitWithPauseAndCancel(0);
      if (gate === 'cancelled') break;

      const cat = targetCategories[idx];
      setBulkCurrentIndex(idx + 1);
      setBulkCurrentCatName(cat.name);

      let succeeded = false;
      let lastCatError: any = null;
      const maxAttempts = 2; // 1 initial attempt + 1 automatic retry (server also falls back across models)

      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        if (bulkCancelRef.current) break;

        try {
          setBulkSubStatus(
            attempt === 0
              ? `جاري توليد 9 أسئلة مركّزة لقسم «${cat.name}» (3×20 + 3×40 + 3×60 نقطة)...`
              : `إعادة المحاولة التلقائية (${attempt}/1) لقسم «${cat.name}»...`
          );

          const existingList = (cat.questions || []).map((q) => q.text);
          const res = await twelverKnowledgeGenerator.generateForCategory({
            category: cat,
            approvedSources: sources,
            scoringSettings,
            tierDistribution: { easy: 3, medium: 3, hard: 3 },
            existingQuestions: existingList,
            autoApproveVerifiedAI: true,
          });

          if (!res.questions || res.questions.length === 0) {
            throw new Error(res.message || `لم يُرجع الذكاء الاصطناعي أسئلة جديدة لقسم «${cat.name}».`);
          }

          setBulkSubStatus(`جاري حفظ ${res.questions.length} سؤالاً لقسم «${cat.name}» في قاعدة البيانات...`);
          const prepared = res.questions.map((q) => ({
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

          await dataService.addQuestionsBatch(cat.id, prepared, false);

          totalQsSaved += prepared.length;
          totalCatsSucceeded += 1;
          setBulkGeneratedTotal(totalQsSaved);
          setBulkSucceededCount(totalCatsSucceeded);
          setBulkLogs((prev) => [
            {
              categoryName: cat.name,
              status: 'success',
              count: prepared.length,
              note: `تم توليد وحفظ ${prepared.length} سؤالاً بنجاح.`,
            },
            ...prev,
          ]);
          succeeded = true;
          break;
        } catch (err: any) {
          lastCatError = err;
          const rawErrStr = String(err?.message || err || '').toLowerCase();
          const isFatalKeyOrSessionError =
            rawErrStr.includes('api_key_invalid') ||
            rawErrStr.includes('api key not valid') ||
            rawErrStr.includes('settings > secrets') ||
            rawErrStr.includes('vite_gemini_api_key') ||
            rawErrStr.includes('غير مضبوط') ||
            rawErrStr.includes('401') ||
            rawErrStr.includes('انتهت صلاحية الجلسة') ||
            rawErrStr.includes('429') ||
            rawErrStr.includes('resource_exhausted') ||
            rawErrStr.includes('exceeded your current quota') ||
            rawErrStr.includes('استنفاد حصة');

          if (isFatalKeyOrSessionError) {
            break;
          }

          if (attempt < maxAttempts - 1 && !bulkCancelRef.current) {
            const retryWaitMs = 3500;
            setBulkSubStatus(
              `تعثر قسم «${cat.name}»، سيتم إعادة المحاولة تلقائياً خلال ${(retryWaitMs / 1000).toFixed(1)} ث...`
            );
            const waitRes = await waitWithPauseAndCancel(retryWaitMs);
            if (waitRes === 'cancelled') break;
          }
        }
      }

      if (bulkCancelRef.current) break;

      if (!succeeded) {
        const errMsg = formatFriendlyArabicError(
          lastCatError,
          `تعذر توليد أسئلة قسم «${cat.name}».`
        );
        failedAccumulator.push({
          categoryId: cat.id,
          categoryName: cat.name,
          error: errMsg,
        });
        setBulkFailedItems([...failedAccumulator]);
        setBulkLogs((prev) => [
          {
            categoryName: cat.name,
            status: 'error',
            note: errMsg,
          },
          ...prev,
        ]);

        const fatalLower = String(lastCatError?.message || lastCatError || '').toLowerCase();
        if (
          fatalLower.includes('api_key_invalid') ||
          fatalLower.includes('api key not valid') ||
          fatalLower.includes('settings > secrets') ||
          fatalLower.includes('vite_gemini_api_key') ||
          fatalLower.includes('غير مضبوط') ||
          fatalLower.includes('401') ||
          fatalLower.includes('انتهت صلاحية الجلسة') ||
          fatalLower.includes('429') ||
          fatalLower.includes('resource_exhausted') ||
          fatalLower.includes('exceeded your current quota') ||
          fatalLower.includes('استنفاد حصة')
        ) {
          setBulkConfigError(errMsg);
          break;
        }
      }

      // 4.5-second safe rate-limit gap before moving to next category
      if (idx < targetCategories.length - 1 && !bulkCancelRef.current) {
        setBulkSubStatus('استراحة حماية ذكية (4.5 ثانية) قبل القسم التالي لمنع تجاوز حدود Gemini API...');
        const cooldownRes = await waitWithPauseAndCancel(4500);
        if (cooldownRes === 'cancelled') break;
      }
    }

    const wasCancelled = bulkCancelRef.current;
    setBulkStatus(wasCancelled ? 'cancelled' : 'completed');
    setBulkSubStatus(
      wasCancelled
        ? `تم إيقاف التوليد مع الاحتفاظ بـ ${totalQsSaved} سؤالاً في ${totalCatsSucceeded} أقسام.`
        : `اكتمل التوليد الشامل: ${totalQsSaved} سؤالاً عبر ${totalCatsSucceeded} من ${targetCategories.length} قسم.`
    );

    if (totalQsSaved > 0) {
      try {
        await dataService.logActivity({
          action: wasCancelled ? 'توليد شامل متوقف جزئياً للأقسام' : 'توليد أسئلة كافة الأقسام دفعة واحدة',
          targetType: 'question',
          targetName: `${totalQsSaved} سؤال عبر ${totalCatsSucceeded} قسم`,
          actorEmail,
        });
      } catch {
        // Non-blocking activity log
      }
      setMessage(
        `تم توليد وحفظ ${totalQsSaved} سؤالاً عبر ${totalCatsSucceeded} قسم${
          failedAccumulator.length > 0 ? ` (تعثر ${failedAccumulator.length} أقسام)` : ''
        } بنجاح.`
      );
    }
  };

  const handleConfirmResetCategoryQuestions = async () => {
    if (!resetTargetCat || resetBusy) return;
    const cat = resetTargetCat;
    setResetBusy(true);
    setResetError(null);
    setMessage(null);
    setErrorBanner(null);
    setResetProgress(`جاري فحص أسئلة قسم «${cat.name}»...`);

    try {
      const currentAdmin = authService.getCurrentUser();
      if (!currentAdmin) {
        setResetError('يجب تسجيل الدخول بحساب الإدارة المعتمد لإتمام تصفير القسم.');
        return;
      }

      let deletedCount = 0;
      let deletedIds: string[] = (cat.questions || []).map((q) => q.id);
      let cloudNetworkError: any = null;

      try {
        const res = await dataService.resetCategoryQuestions(cat.id, (info) => {
          if (info.totalToDelete > 0) {
            setResetProgress(`جاري الحذف... ${info.deletedSoFar} / ${info.totalToDelete} سؤال`);
          }
        });
        deletedCount = res.deletedCount;
        deletedIds = res.deletedIds;
      } catch (cloudErr: any) {
        if (isNetworkOrOfflineError(cloudErr)) {
          cloudNetworkError = cloudErr;
        } else {
          throw cloudErr;
        }
      }

      await questionHistoryService.removeQuestionIdsFromHistory(deletedIds);
      dispatchQuestionsPurgedEvent(cat.id);
      setRecentlyResetCat({ ...cat, questions: [] });

      if (cloudNetworkError) {
        setResetError(
          `${formatFriendlyArabicError(cloudNetworkError)} تم تصفير سجل القسم محلياً وإعادة العدّاد إلى 0.`
        );
        return;
      }

      try {
        await dataService.logActivity({
          action: 'تصفير أسئلة قسم محدد',
          targetType: 'question',
          targetName: `${cat.name} (${deletedCount} سؤال)`,
          actorEmail,
        });
      } catch {
        // Non-blocking activity log
      }

      setMessage(`تم تصفير وحذف ${deletedCount} سؤالاً من قسم «${cat.name}» بنجاح. القسم جاهز الآن لتوليد أسئلة جديدة.`);
      setResetTargetCat(null);
    } catch (err: any) {
      setResetError(formatFriendlyArabicError(err, 'حدث خطأ أثناء تصفير أسئلة القسم.'));
    } finally {
      setResetBusy(false);
      setResetProgress(null);
    }
  };

  // Modal: Generate AI image
  const handleGenerateModalAIImage = async () => {
    if (!editingCat) return;
    const catName = (editingCat.name || '').trim();
    if (!catName) {
      setImageError('يرجى إدخال اسم القسم أولاً حتى يتم توليد صورة متوافقة مع موضوعه.');
      return;
    }

    setImageError(null);
    setImageNotice(null);
    setImageBusy(true);
    setImageBusyLabel('جاري التوليد بالذكاء الاصطناعي...');
    try {
      const result = await generateAICategoryImage({
        name: catName,
        description: editingCat.description || '',
        group: editingCat.group || '',
      });
      setEditingCat((prev) => (prev ? { ...prev, imageUrl: result.imageUrl } : prev));
      setCustomImageSet(true);
      setImageNotice('تم توليد صورة فنية تراثية متوافقة مع القسم بنجاح.');
    } catch (err: any) {
      setImageError(err?.message || 'تعذر توليد الصورة حالياً. يمكنك إعادة المحاولة أو رفع صورة من الجهاز.');
    } finally {
      setImageBusy(false);
      setImageBusyLabel('');
    }
  };

  // Modal: Apply Direct External URL
  const handleApplyDirectUrl = async () => {
    if (!editingCat) return;
    setImageError(null);
    setImageNotice(null);
    setImageBusy(true);
    setImageBusyLabel('جاري التحقق من رابط الصورة ومعاينتها...');
    try {
      const validatedUrl = await validateExternalImageUrl(directUrlInput);
      setEditingCat((prev) => (prev ? { ...prev, imageUrl: validatedUrl } : prev));
      setCustomImageSet(true);
      setImageNotice('تم التحقق من الرابط وتطبيق الصورة بنجاح.');
    } catch (err: any) {
      setImageError(err?.message || 'الرابط غير صالح أو لا يشير إلى صورة قابلة للعرض.');
    } finally {
      setImageBusy(false);
      setImageBusyLabel('');
    }
  };

  // Modal: Upload Local File (Canvas-resized JPEG Data URL)
  const handleLocalFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !editingCat) return;

    setImageError(null);
    setImageNotice(null);
    setImageBusy(true);
    setImageBusyLabel('جاري معالجة وضغط الصورة المرفوعة...');
    try {
      const { dataUrl, sizeKb } = await processCategoryImageUpload(file);
      setEditingCat((prev) => (prev ? { ...prev, imageUrl: dataUrl } : prev));
      setCustomImageSet(true);
      setImageNotice(`تم رفع الصورة ومعالجتها بنجاح (الحجم المحسّن: ${sizeKb} كيلوبايت).`);
    } catch (err: any) {
      setImageError(err?.message || 'تعذر قراءة ملف الصورة.');
    } finally {
      setImageBusy(false);
      setImageBusyLabel('');
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleRestoreBespokeDefault = () => {
    if (!editingCat) return;
    const bespoke = getBespokeCategoryImage(editingCat);
    setEditingCat({ ...editingCat, imageUrl: bespoke });
    setCustomImageSet(true);
    setDirectUrlInput('');
    setImageError(null);
    setImageNotice('تمت استعادة الغلاف التراثي الافتراضي المناسب لهذا القسم.');
  };

  const handleSaveCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCat || !editingCat.name?.trim()) return;
    setSaving(true);
    setMessage(null);
    setErrorBanner(null);
    setImageError(null);

    try {
      const cleanName = editingCat.name.trim();
      let finalImageUrl = (editingCat.imageUrl || '').trim();

      // Auto-generate matching AI image when creating a new category with no custom cover chosen
      if (!editingCat.id && !customImageSet && autoGenerateOnCreate) {
        setImageBusy(true);
        setImageBusyLabel('جاري توليد غلاف تلقائي متوافق للقسم الجديد...');
        try {
          const generated = await generateAICategoryImage({
            name: cleanName,
            description: editingCat.description || '',
            group: editingCat.group || 'دينية',
          });
          finalImageUrl = generated.imageUrl;
        } catch {
          // Graceful fallback to bespoke artwork matching the category's topic
          finalImageUrl = getBespokeCategoryImage({
            name: cleanName,
            description: editingCat.description,
            group: editingCat.group,
          });
        } finally {
          setImageBusy(false);
          setImageBusyLabel('');
        }
      }

      if (!finalImageUrl || isLegacyDefaultCategoryImage(finalImageUrl)) {
        finalImageUrl = getBespokeCategoryImage({
          id: editingCat.id,
          name: cleanName,
          description: editingCat.description,
          group: editingCat.group,
        });
      }

      const payload = {
        name: cleanName,
        group: editingCat.group || 'دينية',
        description: editingCat.description || '',
        difficulty: editingCat.difficulty || 'medium',
        targetQuestionCount: Number(editingCat.targetQuestionCount) || 15,
        allowedQuestionTypes: editingCat.allowedQuestionTypes || ['multiple_choice'],
        linkedSourceIds: editingCat.linkedSourceIds || [],
        iconUrl: editingCat.iconUrl || 'BookOpen',
        imageUrl: finalImageUrl,
        timerDuration: Number(editingCat.timerDuration) || 60,
        isActive: editingCat.isActive !== false,
      };

      if (editingCat.id) {
        await dataService.updateCategory(editingCat.id, payload);
        await dataService.logActivity({
          action: 'تعديل قسم ثقافي',
          targetType: 'category',
          targetName: payload.name,
          actorEmail,
        });
        setMessage('تم تحديث القسم وصورته بنجاح.');
      } else {
        await dataService.addCategory(payload as any);
        await dataService.logActivity({
          action: 'إنشاء قسم ثقافي جديد',
          targetType: 'category',
          targetName: payload.name,
          actorEmail,
        });
        setMessage('تمت إضافة القسم الجديد وتعيين صورته بنجاح.');
      }
      setEditingCat(null);
    } catch (err: any) {
      setErrorBanner(err?.message || 'حدث خطأ أثناء حفظ القسم.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (cat: Category) => {
    const nextState = cat.isActive === false;
    try {
      await dataService.updateCategory(cat.id, { isActive: nextState });
      await dataService.logActivity({
        action: nextState ? 'تفعيل قسم ثقافي' : 'إيقاف قسم ثقافي مؤقتاً',
        targetType: 'category',
        targetName: cat.name,
        actorEmail,
      });
    } catch (err: any) {
      setErrorBanner(formatFriendlyArabicError(err, 'تعذر تحديث حالة القسم.'));
    }
  };

  const handleDeleteCategory = async (cat: Category) => {
    try {
      await dataService.deleteCategory(cat.id);
      await dataService.logActivity({
        action: 'حذف قسم ثقافي',
        targetType: 'category',
        targetName: cat.name,
        actorEmail,
      });
      setMessage(`تم حذف قسم «${cat.name}» بنجاح.`);
    } catch (err: any) {
      setErrorBanner(formatFriendlyArabicError(err, 'تعذر حذف القسم.'));
    }
  };

  const modalPreviewSrc = editingCat ? resolveCategoryImage(editingCat) : '';

  return (
    <div className="space-y-6 text-right">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display font-extrabold text-2xl text-[#0B192C]">إدارة الأقسام والتصنيفات</h2>
          <p className="text-xs text-slate-600 mt-0.5">
            تخصيص صور وأغلفة الأقسام بالذكاء الاصطناعي أو الرفع المباشر، وإدارة الصعوبة والمصادر المعتمدة
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={categories.length === 0 || regenBusy}
            onPointerDown={(e) => {
              if (categories.length > 0 && !regenBusy) spawnTapRipple(e, 'gold');
            }}
            onClick={openBulkGeneratorModal}
            className="group px-4 sm:px-5 py-2.5 bg-[#C9A24D] hover:bg-[#D9B768] hover:shadow-[0_0_25px_rgba(212,175,55,0.45)] disabled:opacity-50 text-[#0B192C] text-xs font-extrabold rounded-xl flex items-center gap-2 shadow-sm cursor-pointer btn-tactile animate-gold-shimmer btn-ripple"
          >
            <Layers className="w-4 h-4 shrink-0 transition-transform duration-200 group-hover:scale-110" />
            <span>توليد أسئلة كافة الأقسام دفعة واحدة ✨</span>
          </button>

          <button
            type="button"
            onPointerDown={(e) => spawnTapRipple(e, 'gold')}
            onClick={openNewModal}
            className="px-5 py-2.5 bg-[#0B192C] hover:bg-[#13253E] text-white text-xs font-bold rounded-xl flex items-center gap-2 cursor-pointer btn-tactile btn-ripple"
          >
            <Plus className="w-4 h-4 text-[#C9A24D]" />
            <span>إضافة قسم جديد</span>
          </button>
        </div>
      </div>

      {message && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-bold flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>{message}</span>
          </div>
          <div className="flex items-center gap-2">
            {recentlyResetCat && (
              <button
                type="button"
                onClick={() => {
                  const freshCat = categories.find((c) => c.id === recentlyResetCat.id) || recentlyResetCat;
                  setRegenMode('replace');
                  setRegenError(null);
                  setRegenTargetCat(freshCat);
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
                setMessage(null);
                setRecentlyResetCat(null);
              }}
              className="text-emerald-700 hover:text-emerald-900 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {errorBanner && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-900 text-xs font-bold flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{errorBanner}</span>
          </div>
          <button
            type="button"
            onClick={() => setErrorBanner(null)}
            className="text-rose-700 hover:text-rose-900 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Groups Bar */}
      <div className="surface-card rounded-2xl p-5 space-y-3">
        <h3 className="font-display font-bold text-sm text-[#0B192C] flex items-center gap-2">
          <FolderPlus className="w-4 h-4 text-[#9B7729]" />
          <span>المجموعات / التصنيفات الرئيسية</span>
        </h3>
        <div className="flex flex-wrap gap-2">
          {groups.map((grp) => (
            <span
              key={grp.id}
              className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[#FAF7F2] border border-[#E6DFD1] text-xs font-bold text-[#0B192C]"
            >
              <span>{grp.name}</span>
              <button
                type="button"
                onClick={() => handleDeleteGroup(grp)}
                className="text-slate-400 hover:text-rose-600 cursor-pointer"
                title="حذف المجموعة"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </span>
          ))}
        </div>
        <div className="flex flex-col sm:flex-row sm:items-center gap-2 w-full max-w-md">
          <input
            type="text"
            value={newGroupName}
            onChange={(e) => setNewGroupName(e.target.value)}
            placeholder="اسم مجموعة جديدة (مثال: الفقه والعقائد)"
            className="w-full min-w-0 sm:flex-1 px-3.5 py-2.5 rounded-xl bg-[#FAF7F2] border border-[#E6DFD1] text-xs font-semibold focus:outline-none focus:border-[#C9A24D]"
          />
          <button
            type="button"
            onClick={handleAddGroup}
            className="w-full sm:w-auto shrink-0 px-4 py-2.5 bg-[#0B192C] hover:bg-[#13253E] text-white rounded-xl text-xs font-bold cursor-pointer"
          >
            إضافة
          </button>
        </div>
      </div>

      {/* Categories Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {categories.map((cat) => {
          const approvedCount = (cat.questions || []).filter(
            (q) => !q.reviewStatus || q.reviewStatus === 'approved'
          ).length;
          const totalCount = (cat.questions || []).length;
          const active = cat.isActive !== false;
          const linkedNames = sources
            .filter(
              (s) => (cat.linkedSourceIds || []).includes(s.id) || s.linkedCategoryIds?.includes(cat.id)
            )
            .map((s) => s.name);
          const coverSrc = resolveCategoryImage(cat);
          const isRefreshingThis = refreshingCardId === cat.id;

          return (
            <div
              key={cat.id}
              className={`surface-card rounded-2xl overflow-hidden flex flex-col justify-between ${
                !active ? 'opacity-65' : ''
              }`}
            >
              {/* Category Cover Thumbnail with Quick AI Regenerate */}
              <div className="relative h-36 bg-[#0B192C] overflow-hidden">
                <img
                  src={coverSrc}
                  alt={cat.name}
                  loading="lazy"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover opacity-90"
                  onError={(e) => {
                    e.currentTarget.src = getBespokeCategoryImage(cat);
                  }}
                />
                <div className="absolute inset-0 bg-gradient-to-t from-[#0B192C] via-[#0B192C]/35 to-transparent" />

                {/* Top row: Status + One-Click AI Image Refresh */}
                <div className="absolute top-2.5 left-2.5 right-2.5 flex items-center justify-between gap-2">
                  <span
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border ${
                      active
                        ? 'bg-emerald-950/80 border-emerald-400/40 text-emerald-200'
                        : 'bg-slate-900/80 border-slate-500/40 text-slate-300'
                    }`}
                  >
                    {active ? 'نشط' : 'موقوف'}
                  </span>

                  <button
                    type="button"
                    disabled={Boolean(refreshingCardId)}
                    onClick={() => handleQuickRefreshCardImage(cat)}
                    title="توليد صورة جديدة بالذكاء الاصطناعي لهذا القسم"
                    className="px-2.5 py-1 rounded-lg bg-[#0B192C]/85 hover:bg-[#C9A24D] text-[#D9B768] hover:text-[#0B192C] border border-[#C9A24D]/50 text-[11px] font-bold flex items-center gap-1 transition-colors disabled:opacity-50 cursor-pointer"
                  >
                    {isRefreshingThis ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" />
                    )}
                    <span>{isRefreshingThis ? 'جاري التوليد...' : 'تحديث الصورة ✨'}</span>
                  </button>
                </div>

                {/* Bottom row: Group & Difficulty */}
                <div className="absolute bottom-2.5 right-3 left-3 flex items-center justify-between text-[11px] font-bold">
                  <span className="text-[#D9B768]">{cat.group || 'عام'}</span>
                  <span className="text-white/90">{DIFFICULTY_LABELS[cat.difficulty || 'medium']}</span>
                </div>

                {/* Loading overlay when regenerating this card */}
                {isRefreshingThis && (
                  <div className="absolute inset-0 bg-[#0B192C]/80 backdrop-blur-[2px] flex flex-col items-center justify-center gap-2 text-white">
                    <Loader2 className="w-6 h-6 animate-spin text-[#C9A24D]" />
                    <span className="text-xs font-bold text-[#D9B768]">جاري توليد غلاف متوافق...</span>
                  </div>
                )}
              </div>

              <div className="p-4 flex-1 flex flex-col justify-between space-y-4">
                <div className="space-y-2.5">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="w-9 h-9 rounded-xl bg-[#0B192C] text-[#C9A24D] flex items-center justify-center shrink-0">
                      <BrandIcon name={cat.iconUrl} className="w-4 h-4" />
                    </span>
                    <div className="min-w-0">
                      <h4 className="font-display font-bold text-base text-[#0B192C] truncate">
                        {cat.name}
                      </h4>
                    </div>
                  </div>

                  <p className="text-xs text-slate-600 line-clamp-2 leading-relaxed">
                    {cat.description || 'لا يوجد وصف مسجل لهذا القسم.'}
                  </p>

                  <div className="grid grid-cols-2 gap-2 text-[11px] font-bold">
                    <div className="p-2 rounded-lg bg-[#FAF7F2] border border-[#E6DFD1] text-[#0B192C] tabular-nums">
                      المعتمد: {approvedCount} / {cat.targetQuestionCount || 15}
                    </div>
                    <div className="p-2 rounded-lg bg-[#FAF7F2] border border-[#E6DFD1] text-slate-600 tabular-nums">
                      الإجمالي: {totalCount} سؤال
                    </div>
                  </div>

                  {linkedNames.length > 0 && (
                    <div className="text-[11px] text-slate-500 flex items-start gap-1.5">
                      <BookOpen className="w-3.5 h-3.5 text-[#9B7729] shrink-0 mt-0.5" />
                      <span className="line-clamp-1">المصادر: {linkedNames.join('، ')}</span>
                    </div>
                  )}
                </div>

                <div className="pt-3 border-t border-[#E6DFD1] space-y-2">
                  <button
                    type="button"
                    disabled={regenBusy}
                    onPointerDown={(e) => {
                      if (!regenBusy) spawnTapRipple(e, 'gold');
                    }}
                    onClick={() => {
                      setRegenMode('replace');
                      setRegenError(null);
                      setRegenTargetCat(cat);
                    }}
                    className={`w-full px-3 py-2 rounded-xl disabled:opacity-50 text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer btn-tactile btn-ripple ${
                      totalCount === 0
                        ? 'bg-[#C9A24D] hover:bg-[#D9B768] hover:shadow-[0_0_20px_rgba(212,175,55,0.4)] text-[#0B192C] shadow-sm animate-gold-shimmer'
                        : 'bg-[#0B192C] hover:bg-[#13253E] hover:shadow-[0_0_16px_rgba(201,162,77,0.28)] text-[#F4D98E] border border-[#C9A24D]/40'
                    }`}
                    title={
                      totalCount === 0
                        ? 'توليد 12 سؤالاً جديداً متدرجاً (20 / 40 / 60 نقطة) مقفولاً على هذا القسم'
                        : 'حذف الأسئلة الخارجة عن الموضوع وتوليد 12 سؤالاً جديداً مقفولاً على هذا القسم فقط'
                    }
                  >
                    {totalCount === 0 ? (
                      <Sparkles className="w-3.5 h-3.5 shrink-0" />
                    ) : (
                      <Target className="w-3.5 h-3.5 text-[#C9A24D] shrink-0" />
                    )}
                    <span>
                      {totalCount === 0
                        ? 'توليد أسئلة جديدة متوافقة مع القسم ✨'
                        : 'إعادة توليد أسئلة هذا القسم بدقة 🎯'}
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={totalCount === 0 || resetBusy}
                    onClick={() => {
                      setResetError(null);
                      setResetTargetCat(cat);
                    }}
                    className="w-full px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 disabled:opacity-45 text-rose-800 border border-rose-200 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                    title="حذف جميع أسئلة هذا القسم فقط مع إبقاء القسم وصورته ووصفه"
                  >
                    <Trash2 className="w-3.5 h-3.5 shrink-0" />
                    <span>تصفير أسئلة القسم 🗑️ ({totalCount})</span>
                  </button>

                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => openEditModal(cat)}
                        className="px-3 py-1.5 rounded-lg bg-[#FAF7F2] hover:bg-[#F3EFE6] border border-[#E6DFD1] text-xs font-bold text-[#0B192C] flex items-center gap-1 cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>تعديل</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleActive(cat)}
                        className="px-3 py-1.5 rounded-lg bg-[#FAF7F2] hover:bg-[#F3EFE6] border border-[#E6DFD1] text-xs font-bold text-[#0B192C] flex items-center gap-1 cursor-pointer"
                        title={active ? 'إيقاف مؤقت' : 'تفعيل'}
                      >
                        <Power className="w-3.5 h-3.5 text-[#9B7729]" />
                        <span>{active ? 'إيقاف' : 'تفعيل'}</span>
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleDeleteCategory(cat)}
                      className="p-1.5 text-rose-600 hover:bg-rose-50 rounded-lg cursor-pointer"
                      title="حذف القسم بالكامل"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Category Edit / Add Modal */}
      {editingCat && (
        <div className="fixed inset-0 z-[9995] flex items-center justify-center p-3 sm:p-6 bg-[#07111E]/80">
          <form
            onSubmit={handleSaveCategory}
            className="w-[94vw] max-w-2xl max-h-[90dvh] flex flex-col bg-white rounded-3xl border border-[#E6DFD1] shadow-2xl overflow-hidden"
          >
            <div className="p-4 sm:p-5 bg-[#0B192C] text-white flex items-center justify-between shrink-0">
              <h3 className="font-display font-extrabold text-base sm:text-lg">
                {editingCat.id ? 'تعديل القسم الثقافي وغلافه' : 'إضافة قسم ثقافي جديد'}
              </h3>
              <button
                type="button"
                onClick={closeModal}
                disabled={saving || imageBusy}
                className="p-2 min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl bg-white/10 hover:bg-white/20 disabled:opacity-40 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 sm:p-6 space-y-5 flex-1 min-h-0 overflow-y-auto custom-scrollbar">
              {/* Name & Group */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="text-xs font-bold text-[#0B192C] block mb-1">اسم القسم</label>
                  <input
                    type="text"
                    required
                    value={editingCat.name || ''}
                    onChange={(e) => setEditingCat({ ...editingCat, name: e.target.value })}
                    placeholder="مثال: الصحيفة السجادية"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF7F2] border border-[#E6DFD1] text-xs font-bold focus:outline-none focus:border-[#C9A24D]"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-[#0B192C] block mb-1">التصنيف / المجموعة</label>
                  <select
                    value={editingCat.group || 'دينية'}
                    onChange={(e) => setEditingCat({ ...editingCat, group: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF7F2] border border-[#E6DFD1] text-xs font-bold focus:outline-none focus:border-[#C9A24D]"
                  >
                    {groups.map((g) => (
                      <option key={g.id} value={g.name}>
                        {g.name}
                      </option>
                    ))}
                    {!groups.some((g) => g.name === editingCat.group) && (
                      <option value={editingCat.group || 'دينية'}>{editingCat.group || 'دينية'}</option>
                    )}
                  </select>
                </div>
              </div>

              {/* Description */}
              <div>
                <label className="text-xs font-bold text-[#0B192C] block mb-1">وصف القسم</label>
                <textarea
                  rows={2}
                  value={editingCat.description || ''}
                  onChange={(e) => setEditingCat({ ...editingCat, description: e.target.value })}
                  placeholder="وصف مختصر لمحتوى القسم (يُستخدم أيضاً في توليد صورة الغلاف بالذكاء الاصطناعي)"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF7F2] border border-[#E6DFD1] text-xs font-semibold focus:outline-none focus:border-[#C9A24D]"
                />
              </div>

              {/* Category Cover Image Studio (3 Flexible Modes + Live Preview) */}
              <div className="rounded-2xl border border-[#E6DFD1] bg-[#FAF7F2] p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="w-7 h-7 rounded-lg bg-[#0B192C] text-[#C9A24D] flex items-center justify-center">
                      <ImageIcon className="w-4 h-4" />
                    </span>
                    <div>
                      <h4 className="font-display font-bold text-sm text-[#0B192C]">غلاف وصورة القسم</h4>
                      <p className="text-[11px] text-slate-500">
                        اختر توليداً ذكياً متوافقاً مع الهوية التراثية، أو رابطاً مباشراً، أو رفع صورة من جهازك
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={imageBusy}
                    onClick={handleRestoreBespokeDefault}
                    className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-[#F3EFE6] border border-[#E6DFD1] text-[11px] font-bold text-slate-600 flex items-center gap-1 cursor-pointer disabled:opacity-45"
                    title="استعادة التصميم التراثي المناسب للقسم"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>الافتراضي</span>
                  </button>
                </div>

                {/* Live 4:3 Preview + Mode Selector Grid */}
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-start">
                  {/* Live Cover Preview */}
                  <div className="sm:col-span-5">
                    <div className="relative aspect-[4/3] w-full rounded-xl overflow-hidden bg-[#0B192C] border-2 border-[#C9A24D]/45 shadow-sm">
                      <img
                        src={modalPreviewSrc}
                        alt={editingCat.name || 'معاينة غلاف القسم'}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                        onError={(e) => {
                          e.currentTarget.src = getBespokeCategoryImage(editingCat);
                        }}
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-[#0B192C]/85 via-transparent to-transparent" />
                      <div className="absolute bottom-2 right-2.5 left-2.5 flex items-center justify-between text-[11px] font-bold text-white">
                        <span className="truncate">{editingCat.name?.trim() || 'معاينة الغلاف'}</span>
                        <span className="text-[#D9B768] shrink-0 mr-2">{editingCat.group || 'دينية'}</span>
                      </div>

                      {imageBusy && (
                        <div className="absolute inset-0 bg-[#0B192C]/82 backdrop-blur-[2px] flex flex-col items-center justify-center gap-2 px-3 text-center">
                          <Loader2 className="w-6 h-6 animate-spin text-[#C9A24D]" />
                          <span className="text-[11px] font-bold text-[#D9B768]">
                            {imageBusyLabel || 'جاري التوليد...'}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* 3-Mode Selector & Controls */}
                  <div className="sm:col-span-7 space-y-3">
                    <div className="grid grid-cols-3 gap-1.5 bg-white p-1 rounded-xl border border-[#E6DFD1]">
                      <button
                        type="button"
                        onClick={() => {
                          setImageTab('ai');
                          setImageError(null);
                        }}
                        className={`py-2 px-2 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1 transition-colors cursor-pointer ${
                          imageTab === 'ai'
                            ? 'bg-[#0B192C] text-[#D9B768]'
                            : 'text-slate-600 hover:bg-[#FAF7F2]'
                        }`}
                      >
                        <Sparkles className="w-3.5 h-3.5 shrink-0" />
                        <span>ذكاء اصطناعي</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setImageTab('url');
                          setImageError(null);
                        }}
                        className={`py-2 px-2 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1 transition-colors cursor-pointer ${
                          imageTab === 'url'
                            ? 'bg-[#0B192C] text-[#D9B768]'
                            : 'text-slate-600 hover:bg-[#FAF7F2]'
                        }`}
                      >
                        <Link2 className="w-3.5 h-3.5 shrink-0" />
                        <span>رابط مباشر</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setImageTab('upload');
                          setImageError(null);
                        }}
                        className={`py-2 px-2 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1 transition-colors cursor-pointer ${
                          imageTab === 'upload'
                            ? 'bg-[#0B192C] text-[#D9B768]'
                            : 'text-slate-600 hover:bg-[#FAF7F2]'
                        }`}
                      >
                        <Upload className="w-3.5 h-3.5 shrink-0" />
                        <span>رفع صورة</span>
                      </button>
                    </div>

                    {/* Mode 1: AI Generation */}
                    {imageTab === 'ai' && (
                      <div className="space-y-2.5 bg-white p-3 rounded-xl border border-[#E6DFD1]">
                        <p className="text-[11px] text-slate-600 leading-relaxed">
                          يُولّد صورة فنية بطابع إسلامي تراثي دافئ (كحلي وذهبي وإضاءة فوانيس بدون وجوه) مستلهمة تلقائياً من اسم القسم ووصفه.
                        </p>

                        <button
                          type="button"
                          disabled={imageBusy}
                          onClick={handleGenerateModalAIImage}
                          className="w-full py-2.5 px-4 rounded-xl bg-[#0B192C] hover:bg-[#13253E] disabled:opacity-50 text-white text-xs font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer"
                        >
                          {imageBusy ? (
                            <Loader2 className="w-4 h-4 animate-spin text-[#C9A24D]" />
                          ) : customImageSet ? (
                            <RefreshCw className="w-4 h-4 text-[#C9A24D]" />
                          ) : (
                            <Sparkles className="w-4 h-4 text-[#C9A24D]" />
                          )}
                          <span>
                            {imageBusy
                              ? 'جاري التوليد...'
                              : customImageSet
                                ? 'توليد تصميم آخر بالذكاء الاصطناعي ✨'
                                : 'توليد صورة متوافقة بالذكاء الاصطناعي ✨'}
                          </span>
                        </button>

                        {!editingCat.id && (
                          <label className="flex items-center gap-2 text-[11px] font-bold text-[#0B192C] pt-1 cursor-pointer select-none">
                            <input
                              type="checkbox"
                              checked={autoGenerateOnCreate}
                              onChange={(e) => setAutoGenerateOnCreate(e.target.checked)}
                              className="w-4 h-4 rounded accent-[#0B192C]"
                            />
                            <span>توليد صورة تلقائياً عند الحفظ إذا لم يتم اختيار صورة</span>
                          </label>
                        )}
                      </div>
                    )}

                    {/* Mode 2: Direct Image URL */}
                    {imageTab === 'url' && (
                      <div className="space-y-2.5 bg-white p-3 rounded-xl border border-[#E6DFD1]">
                        <label className="text-[11px] font-bold text-[#0B192C] block">
                          رابط الصورة المباشر (HTTPS)
                        </label>
                        <div className="flex gap-2">
                          <input
                            type="url"
                            dir="ltr"
                            value={directUrlInput}
                            onChange={(e) => setDirectUrlInput(e.target.value)}
                            placeholder="https://example.com/category-cover.jpg"
                            className="flex-1 px-3 py-2 rounded-lg bg-[#FAF7F2] border border-[#E6DFD1] text-xs font-mono text-left focus:outline-none focus:border-[#C9A24D]"
                          />
                          <button
                            type="button"
                            disabled={imageBusy || !directUrlInput.trim()}
                            onClick={handleApplyDirectUrl}
                            className="px-3.5 py-2 rounded-lg bg-[#0B192C] hover:bg-[#13253E] disabled:opacity-45 text-white text-xs font-bold whitespace-nowrap cursor-pointer"
                          >
                            معاينة
                          </button>
                        </div>
                        <p className="text-[11px] text-slate-500">
                          يتم التحقق من قابلية تحميل الرابط قبل تطبيقه وحفظه كغلاف رسمي للقسم.
                        </p>
                      </div>
                    )}

                    {/* Mode 3: Local File Upload */}
                    {imageTab === 'upload' && (
                      <div className="space-y-2.5 bg-white p-3 rounded-xl border border-[#E6DFD1]">
                        <input
                          ref={fileInputRef}
                          type="file"
                          accept="image/*"
                          onChange={handleLocalFileChange}
                          className="hidden"
                        />
                        <button
                          type="button"
                          disabled={imageBusy}
                          onClick={() => fileInputRef.current?.click()}
                          className="w-full py-5 px-4 rounded-xl border-2 border-dashed border-[#C9A24D]/60 hover:border-[#0B192C] bg-[#FAF7F2] hover:bg-[#F3EFE6] transition-colors flex flex-col items-center justify-center gap-1.5 text-center cursor-pointer disabled:opacity-50"
                        >
                          <Upload className="w-5 h-5 text-[#9B7729]" />
                          <span className="text-xs font-bold text-[#0B192C]">
                            اضغط لاختيار صورة من جهازك (JPG / PNG / WebP)
                          </span>
                          <span className="text-[11px] text-slate-500">
                            يتم قصّها تلقائياً بمقاس 4:3 وضغطها بذكاء للحفظ السريع في قاعدة البيانات
                          </span>
                        </button>
                      </div>
                    )}

                    {/* Inline Feedback for Image Actions */}
                    {imageError && (
                      <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-[11px] font-bold flex items-center gap-2">
                        <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                        <span>{imageError}</span>
                      </div>
                    )}

                    {imageNotice && !imageError && (
                      <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-[11px] font-bold flex items-center gap-2">
                        <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                        <span>{imageNotice}</span>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Difficulty, Target Count, Timer */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="text-xs font-bold text-[#0B192C] block mb-1">
                    مستوى الصعوبة الافتراضي
                  </label>
                  <select
                    value={editingCat.difficulty || 'medium'}
                    onChange={(e) =>
                      setEditingCat({ ...editingCat, difficulty: e.target.value as QuestionDifficulty })
                    }
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF7F2] border border-[#E6DFD1] text-xs font-bold"
                  >
                    {(Object.keys(DIFFICULTY_LABELS) as QuestionDifficulty[]).map((d) => (
                      <option key={d} value={d}>
                        {DIFFICULTY_LABELS[d]}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-xs font-bold text-[#0B192C] block mb-1">
                    العدد المستهدف للأسئلة
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={200}
                    value={editingCat.targetQuestionCount || 15}
                    onChange={(e) =>
                      setEditingCat({ ...editingCat, targetQuestionCount: Number(e.target.value) })
                    }
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF7F2] border border-[#E6DFD1] text-xs font-bold font-mono"
                  />
                </div>

                <div>
                  <label className="text-xs font-bold text-[#0B192C] block mb-1">
                    مؤقت القسم (ثانية)
                  </label>
                  <input
                    type="number"
                    min={10}
                    max={300}
                    value={editingCat.timerDuration || 60}
                    onChange={(e) =>
                      setEditingCat({ ...editingCat, timerDuration: Number(e.target.value) })
                    }
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF7F2] border border-[#E6DFD1] text-xs font-bold font-mono"
                  />
                </div>
              </div>

              {/* Icon Picker */}
              <div>
                <label className="text-xs font-bold text-[#0B192C] block mb-1">أيقونة القسم</label>
                <div className="flex flex-wrap gap-2">
                  {BRAND_ICON_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setEditingCat({ ...editingCat, iconUrl: opt.value })}
                      className={`px-3 py-2 rounded-xl border text-xs font-bold flex items-center gap-1.5 cursor-pointer ${
                        editingCat.iconUrl === opt.value
                          ? 'bg-[#0B192C] text-white border-[#C9A24D]'
                          : 'bg-[#FAF7F2] text-[#0B192C] border-[#E6DFD1]'
                      }`}
                    >
                      <BrandIcon name={opt.value} className="w-4 h-4" />
                      <span>{opt.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Allowed Question Types */}
              <div>
                <label className="text-xs font-bold text-[#0B192C] block mb-1.5">
                  أنواع الأسئلة المسموحة
                </label>
                <div className="flex flex-wrap gap-2">
                  {(Object.keys(QUESTION_TYPE_LABELS) as QuestionType[]).map((qt) => {
                    const selected = (editingCat.allowedQuestionTypes || []).includes(qt);
                    return (
                      <button
                        key={qt}
                        type="button"
                        onClick={() => {
                          const cur = editingCat.allowedQuestionTypes || [];
                          setEditingCat({
                            ...editingCat,
                            allowedQuestionTypes: selected
                              ? cur.filter((x) => x !== qt)
                              : [...cur, qt],
                          });
                        }}
                        className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-bold cursor-pointer ${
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

              {/* Linked Approved Sources */}
              <div>
                <label className="text-xs font-bold text-[#0B192C] block mb-1.5">
                  المصادر الشيعية المعتمدة المرتبطة
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-40 overflow-y-auto custom-scrollbar p-1">
                  {sources.map((src) => {
                    const picked = (editingCat.linkedSourceIds || []).includes(src.id);
                    return (
                      <button
                        key={src.id}
                        type="button"
                        onClick={() => {
                          const cur = editingCat.linkedSourceIds || [];
                          setEditingCat({
                            ...editingCat,
                            linkedSourceIds: picked
                              ? cur.filter((x) => x !== src.id)
                              : [...cur, src.id],
                          });
                        }}
                        className={`p-2.5 rounded-xl border text-right text-xs font-bold flex items-center justify-between cursor-pointer ${
                          picked
                            ? 'bg-emerald-50 border-emerald-400 text-emerald-900'
                            : 'bg-[#FAF7F2] border-[#E6DFD1] text-slate-700'
                        }`}
                      >
                        <span className="truncate">{src.name}</span>
                        {picked && <Check className="w-4 h-4 text-emerald-700 shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="p-5 bg-[#FAF7F2] border-t border-[#E6DFD1] flex justify-end gap-2">
              <button
                type="button"
                disabled={saving || imageBusy}
                onClick={closeModal}
                className="px-4 py-2.5 rounded-xl border border-[#E6DFD1] bg-white text-xs font-bold text-slate-700 disabled:opacity-45 cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={saving || imageBusy}
                className="px-6 py-2.5 rounded-xl bg-[#0B192C] hover:bg-[#13253E] disabled:opacity-50 text-white text-xs font-bold flex items-center gap-2 cursor-pointer"
              >
                {(saving || imageBusy) && <Loader2 className="w-4 h-4 animate-spin text-[#C9A24D]" />}
                <span>{saving ? 'جاري الحفظ...' : 'حفظ القسم'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Strict Domain-Locked Category Question Regeneration Modal */}
      {regenTargetCat && (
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
                onClick={() => setRegenTargetCat(null)}
                className="p-2 min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl bg-white/10 hover:bg-white/20 disabled:opacity-40 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 flex-1 min-h-0 overflow-y-auto custom-scrollbar">
              <div className="p-4 rounded-2xl bg-[#FAF7F2] border border-[#E6DFD1] space-y-1">
                <div className="text-xs font-bold text-[#9B7729]">القسم المستهدف (قفل موضوعي صارم 100%)</div>
                <div className="font-display font-extrabold text-base text-[#0B192C]">
                  {regenTargetCat.name}
                </div>
                {regenTargetCat.description && (
                  <p className="text-xs text-slate-600 leading-relaxed">{regenTargetCat.description}</p>
                )}
                <div className="text-[11px] font-bold text-slate-500 pt-1">
                  عدد الأسئلة الحالية في هذا القسم: {(regenTargetCat.questions || []).length} سؤال
                </div>
              </div>

              <div className="space-y-2">
                <label className="text-xs font-bold text-[#0B192C] block">اختر طريقة التحديث:</label>
                <button
                  type="button"
                  disabled={regenBusy}
                  onClick={() => setRegenMode('replace')}
                  className={`w-full p-3.5 rounded-xl border text-right transition-colors cursor-pointer ${
                    regenMode === 'replace'
                      ? 'bg-[#0B192C] text-white border-[#C9A24D]'
                      : 'bg-[#FAF7F2] text-[#0B192C] border-[#E6DFD1]'
                  }`}
                >
                  <div className="text-xs font-extrabold">
                    استبدال الأسئلة الحالية بالكامل (موصى به لإزالة الأسئلة الخاطئة)
                  </div>
                  <div className={`text-[11px] mt-1 ${regenMode === 'replace' ? 'text-slate-300' : 'text-slate-600'}`}>
                    يحذف الأسئلة السابقة غير المتوافقة ويولّد 9 أسئلة مركّزة متدرجة (3×20 + 3×40 + 3×60 نقطة) حصراً في «{regenTargetCat.name}».
                  </div>
                </button>

                <button
                  type="button"
                  disabled={regenBusy}
                  onClick={() => setRegenMode('append')}
                  className={`w-full p-3.5 rounded-xl border text-right transition-colors cursor-pointer ${
                    regenMode === 'append'
                      ? 'bg-[#0B192C] text-white border-[#C9A24D]'
                      : 'bg-[#FAF7F2] text-[#0B192C] border-[#E6DFD1]'
                  }`}
                >
                  <div className="text-xs font-extrabold">إضافة 9 أسئلة جديدة مع الإبقاء على الحالية</div>
                  <div className={`text-[11px] mt-1 ${regenMode === 'append' ? 'text-slate-300' : 'text-slate-600'}`}>
                    يضيف 9 أسئلة جديدة مركّزة (3×20 + 3×40 + 3×60 نقطة) مقفولة على القسم دون حذف الموجود.
                  </div>
                </button>
              </div>

              {regenProgress && (
                <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-[#0B192C] text-xs font-bold flex items-center gap-2.5">
                  <Loader2 className="w-4 h-4 animate-spin text-[#9B7729] shrink-0" />
                  <span>{regenProgress}</span>
                </div>
              )}

              {regenError && (
                <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-900 text-xs font-bold flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <div className="space-y-1 leading-relaxed">
                    <div>تعذر إتمام التوليد:</div>
                    <div className="font-semibold text-[11px] text-rose-800 break-words">{regenError}</div>
                  </div>
                </div>
              )}
            </div>

            <div className="p-4 sm:p-5 bg-[#FAF7F2] border-t border-[#E6DFD1] flex justify-end gap-2 shrink-0">
              <button
                type="button"
                disabled={regenBusy}
                onClick={() => {
                  setRegenTargetCat(null);
                  setRegenError(null);
                }}
                className="px-4 py-2.5 rounded-xl border border-[#E6DFD1] bg-white text-xs font-bold text-slate-700 disabled:opacity-45 cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={regenBusy}
                onPointerDown={(e) => {
                  if (!regenBusy) spawnTapRipple(e, 'gold');
                }}
                onClick={handleConfirmRegenerateCategoryQuestions}
                className="px-5 py-2.5 rounded-xl bg-[#C9A24D] hover:bg-[#D9B768] hover:shadow-[0_0_25px_rgba(212,175,55,0.45)] disabled:opacity-50 text-[#0B192C] text-xs font-extrabold flex items-center gap-2 cursor-pointer btn-tactile animate-gold-shimmer btn-ripple"
              >
                {regenBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Target className="w-4 h-4" />}
                <span>{regenBusy ? 'جاري التوليد والحفظ...' : 'بدء التوليد الدقيق الآن'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bulk All-Categories Sequential Generator Modal */}
      {bulkModalOpen && (
        <div className="fixed inset-0 z-[9997] flex items-center justify-center p-3 sm:p-6 bg-[#07111E]/85">
          <div className="w-[95vw] max-w-xl max-h-[90dvh] flex flex-col bg-white rounded-3xl border border-[#E6DFD1] shadow-2xl overflow-hidden text-right">
            <div className="p-4 sm:p-5 bg-[#0B192C] text-white flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <Layers className="w-5 h-5 text-[#C9A24D] shrink-0" />
                <h3 className="font-display font-extrabold text-base sm:text-lg truncate">
                  توليد أسئلة كافة الأقسام دفعة واحدة ✨
                </h3>
              </div>
              <button
                type="button"
                disabled={bulkStatus === 'running' || bulkStatus === 'paused'}
                onClick={() => setBulkModalOpen(false)}
                className="p-2 min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl bg-white/10 hover:bg-white/20 disabled:opacity-35 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 sm:p-6 space-y-4 flex-1 min-h-0 overflow-y-auto custom-scrollbar">
              {bulkStatus === 'idle' && (
                <>
                  <div className="p-4 rounded-2xl bg-[#FAF7F2] border border-[#E6DFD1] space-y-1.5">
                    <div className="text-xs font-extrabold text-[#9B7729]">
                      نظام الطابور المتسلسل الذكي (حماية من حظر الطلبات 429)
                    </div>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      يتم توليد <strong className="text-[#0B192C]">9 أسئلة مركّزة</strong> لكل قسم في كل دورة (3×20 + 3×40 + 3×60 نقطة) مقفولة 100% على موضوع القسم والمصادر الشيعية الاثني عشرية المعتمدة، بالتتابع قسماً تلو الآخر مع فاصل زمني 2 ثانية وإعادة محاولة تلقائية مرتين عند تعثر أي قسم.
                    </p>
                  </div>

                  <div className="space-y-2.5">
                    <label className="text-xs font-bold text-[#0B192C] block">نطاق التوليد المطلوب:</label>

                    <button
                      type="button"
                      onClick={() => {
                        setBulkScope('empty');
                        setBulkConfigError(null);
                      }}
                      className={`w-full p-3.5 rounded-xl border text-right transition-colors cursor-pointer ${
                        bulkScope === 'empty'
                          ? 'bg-[#0B192C] text-white border-[#C9A24D]'
                          : 'bg-[#FAF7F2] text-[#0B192C] border-[#E6DFD1]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-extrabold">توليد للأقسام الفارغة فقط (موصى به)</span>
                        <span
                          className={`px-2 py-0.5 rounded-md text-[11px] font-mono font-bold ${
                            bulkScope === 'empty'
                              ? 'bg-[#C9A24D] text-[#0B192C]'
                              : 'bg-white text-[#0B192C] border border-[#E6DFD1]'
                          }`}
                        >
                          {categories.filter((c) => (c.questions || []).length === 0).length} قسم
                        </span>
                      </div>
                      <div
                        className={`text-[11px] mt-1 ${
                          bulkScope === 'empty' ? 'text-slate-300' : 'text-slate-600'
                        }`}
                      >
                        يملأ جميع الأقسام التي لا تحتوي على أسئلة حالياً بمخزون فوري (9 أسئلة مركّزة لكل قسم).
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setBulkScope('all');
                        setBulkConfigError(null);
                      }}
                      className={`w-full p-3.5 rounded-xl border text-right transition-colors cursor-pointer ${
                        bulkScope === 'all'
                          ? 'bg-[#0B192C] text-white border-[#C9A24D]'
                          : 'bg-[#FAF7F2] text-[#0B192C] border-[#E6DFD1]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-extrabold">توليد لجميع الأقسام (زيادة المخزون)</span>
                        <span
                          className={`px-2 py-0.5 rounded-md text-[11px] font-mono font-bold ${
                            bulkScope === 'all'
                              ? 'bg-[#C9A24D] text-[#0B192C]'
                              : 'bg-white text-[#0B192C] border border-[#E6DFD1]'
                          }`}
                        >
                          {categories.length} قسم
                        </span>
                      </div>
                      <div
                        className={`text-[11px] mt-1 ${
                          bulkScope === 'all' ? 'text-slate-300' : 'text-slate-600'
                        }`}
                      >
                        يولّد 9 أسئلة مركّزة جديدة غير مكررة لكل قسم في المسابقة مع الإبقاء على الأسئلة الحالية.
                      </div>
                    </button>
                  </div>

                  {bulkConfigError && (
                    <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold flex items-center gap-2">
                      <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                      <span>{bulkConfigError}</span>
                    </div>
                  )}
                </>
              )}

              {bulkStatus !== 'idle' && (
                <div className="space-y-4">
                  {/* Live Progress Card */}
                  <div className="p-4 rounded-2xl bg-[#FAF7F2] border border-[#E6DFD1] space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-extrabold text-[#0B192C]">
                        {bulkStatus === 'running' && `القسم الجاري: ${bulkCurrentCatName || '...'}`}
                        {bulkStatus === 'paused' && `متوقف مؤقتاً عند: ${bulkCurrentCatName || '...'}`}
                        {bulkStatus === 'completed' && 'اكتمل التوليد الشامل للأقسام'}
                        {bulkStatus === 'cancelled' && 'تم إيقاف التوليد الشامل مع حفظ المنجز'}
                      </span>
                      <span className="text-xs font-mono font-extrabold text-[#9B7729] tabular-nums">
                        {bulkTotalCount > 0 ? Math.round((bulkCurrentIndex / bulkTotalCount) * 100) : 0}%
                      </span>
                    </div>

                    <div className="w-full h-3 rounded-full bg-white border border-[#E6DFD1] overflow-hidden">
                      <div
                        className={`h-full transition-all duration-300 ${
                          bulkStatus === 'paused' ? 'bg-amber-500' : 'bg-[#C9A24D]'
                        }`}
                        style={{
                          width: `${
                            bulkTotalCount > 0 ? Math.min(100, Math.round((bulkCurrentIndex / bulkTotalCount) * 100)) : 0
                          }%`,
                        }}
                      />
                    </div>

                    <div className="text-xs font-bold text-[#0B192C] tabular-nums">
                      تم إنجاز <span className="text-[#9B7729]">{bulkSucceededCount}</span> من{' '}
                      <span>{bulkTotalCount}</span> قسم • إجمالي الأسئلة المولدة:{' '}
                      <span className="text-emerald-700 font-extrabold">{bulkGeneratedTotal} سؤال</span>
                    </div>

                    {bulkSubStatus && (
                      <div className="flex items-center gap-2 text-[11px] font-semibold text-slate-600">
                        {bulkStatus === 'running' && <Loader2 className="w-3.5 h-3.5 animate-spin text-[#9B7729] shrink-0" />}
                        <span>{bulkSubStatus}</span>
                      </div>
                    )}
                  </div>

                  {/* Failed Items Summary (if any) */}
                  {bulkFailedItems.length > 0 && (
                    <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 space-y-1.5">
                      <div className="text-xs font-extrabold text-rose-900">
                        أقسام تعثر توليدها ({bulkFailedItems.length}):
                      </div>
                      <div className="space-y-1 max-h-28 overflow-y-auto custom-scrollbar">
                        {bulkFailedItems.map((item) => (
                          <div key={item.categoryId} className="text-[11px] text-rose-800 break-words">
                            • <strong>{item.categoryName}:</strong> {item.error}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Sequential Operation Feed */}
                  {bulkLogs.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-bold text-slate-500">سجل التقدم الحي:</div>
                      <div className="max-h-44 overflow-y-auto custom-scrollbar space-y-1.5 p-2 rounded-xl bg-white border border-[#E6DFD1]">
                        {bulkLogs.map((entry, idx) => (
                          <div
                            key={`${entry.categoryName}-${idx}`}
                            className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold flex items-start gap-2 ${
                              entry.status === 'success'
                                ? 'bg-emerald-50 text-emerald-900'
                                : 'bg-rose-50 text-rose-900'
                            }`}
                          >
                            {entry.status === 'success' ? (
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0 mt-0.5" />
                            ) : (
                              <AlertCircle className="w-3.5 h-3.5 text-rose-600 shrink-0 mt-0.5" />
                            )}
                            <span className="break-words">
                              <strong>{entry.categoryName}:</strong> {entry.note}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="p-4 sm:p-5 bg-[#FAF7F2] border-t border-[#E6DFD1] flex flex-wrap items-center justify-end gap-2 shrink-0">
              {bulkStatus === 'idle' && (
                <>
                  <button
                    type="button"
                    onClick={() => setBulkModalOpen(false)}
                    className="px-4 py-2.5 rounded-xl border border-[#E6DFD1] bg-white text-xs font-bold text-slate-700 cursor-pointer"
                  >
                    إلغاء
                  </button>
                  <button
                    type="button"
                    onPointerDown={(e) => spawnTapRipple(e, 'gold')}
                    onClick={handleStartBulkGeneration}
                    className="group px-5 py-2.5 rounded-xl bg-[#C9A24D] hover:bg-[#D9B768] hover:shadow-[0_0_25px_rgba(212,175,55,0.45)] text-[#0B192C] text-xs font-extrabold flex items-center gap-2 cursor-pointer btn-tactile animate-gold-shimmer btn-ripple"
                  >
                    <Sparkles className="w-4 h-4 transition-transform duration-300 group-hover:rotate-12 group-hover:scale-110" />
                    <span>بدء التوليد المتسلسل الآن</span>
                  </button>
                </>
              )}

              {(bulkStatus === 'running' || bulkStatus === 'paused') && (
                <>
                  <button
                    type="button"
                    onClick={handleToggleBulkPause}
                    className="px-4 py-2.5 rounded-xl border border-[#C9A24D] bg-white hover:bg-[#FAF7F2] text-[#0B192C] text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
                  >
                    {bulkStatus === 'paused' ? (
                      <>
                        <Play className="w-4 h-4 text-emerald-700" />
                        <span>استئناف</span>
                      </>
                    ) : (
                      <>
                        <Pause className="w-4 h-4 text-[#9B7729]" />
                        <span>إيقاف مؤقت</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={handleCancelBulkGeneration}
                    className="px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
                  >
                    <StopCircle className="w-4 h-4" />
                    <span>إلغاء وحفظ المنجز</span>
                  </button>
                </>
              )}

              {(bulkStatus === 'completed' || bulkStatus === 'cancelled') && (
                <button
                  type="button"
                  onClick={() => setBulkModalOpen(false)}
                  className="px-6 py-2.5 rounded-xl bg-[#0B192C] hover:bg-[#13253E] text-white text-xs font-extrabold cursor-pointer"
                >
                  إغلاق
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Safeguard Modal for Resetting Single Category Questions */}
      <ResetQuestionsModal
        isOpen={Boolean(resetTargetCat)}
        mode="category"
        categoryName={resetTargetCat?.name}
        questionCount={(resetTargetCat?.questions || []).length}
        busy={resetBusy}
        progressText={resetProgress}
        errorText={resetError}
        onCancel={() => {
          if (!resetBusy) {
            setResetTargetCat(null);
            setResetError(null);
          }
        }}
        onConfirm={handleConfirmResetCategoryQuestions}
      />
    </div>
  );
};
