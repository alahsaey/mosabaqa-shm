import { ApprovedSource, Category, QuestionDifficulty, QuestionType, ScoringSettings } from '../types';
import { getAdminAuthHeaders } from '../lib/adminAuthHeaders';
import {
  BRAND_LOGO_REGISTRY,
  getSimpleIconsCdnUrl,
  isLogoOrBrandCategory,
  matchBrandSpecFromText,
} from './brandLogoService';

export type GenerationGroundingMode = 'custom_urls' | 'autonomous_twelver' | 'domain_specific';

export interface GeneratedGroundedQuestion {
  categoryId?: string;
  text: string;
  questionType: QuestionType;
  answer: string;
  options?: string[];
  difficulty: QuestionDifficulty;
  points: number;
  imageUrl?: string;
  brandSlug?: string;
  source: string;
  sourceName: string;
  sourceUrl: string;
  sourceId?: string;
  volumePageOrHadith: string;
  originalExcerpt: string;
  hint?: string;
  needsManualVerification: boolean;
  verificationNote?: string;
  reviewStatus: 'pending' | 'approved' | 'rejected' | 'archived';
}

export interface TierDistribution {
  easy: number;
  medium: number;
  hard: number;
}

export interface GenerateGroundedResult {
  insufficientSource: boolean;
  message?: string;
  groundingMode?: GenerationGroundingMode;
  groundingUrlsUsed?: string[];
  questions: GeneratedGroundedQuestion[];
}

export interface ParsedQuestionsPayload {
  questions: any[];
  insufficientSource: boolean;
  insufficientReason: string;
  recoveredFromTruncation: boolean;
}

export type GeminiApiKeySource = 'server_env' | 'vite_env' | 'process_env' | 'localStorage' | 'none';

export interface GeminiApiKeyDiagnostics {
  hasKey: boolean;
  isValidKeyFormat: boolean;
  source: GeminiApiKeySource;
  sourceLabel: string;
  maskedKey: string;
  keyLength: number;
  hasLocalOverride: boolean;
  hasEnvFallback: boolean;
  envSourceLabel: string | null;
  hadWhitespaceOrQuotes: boolean;
  ignoredInvalidSourceNote?: string;
}

export interface GeminiApiKeyTestResult {
  ok: boolean;
  latencyMs: number;
  model: string;
  source: GeminiApiKeySource;
  sourceLabel: string;
  maskedKey: string;
  message: string;
  rawError?: string;
}

export interface SourceVerifyResult {
  ok: boolean;
  statusCode?: number;
  title?: string;
  textLength: number;
  preview: string;
  extractedText: string;
  message: string;
}

export const PRIMARY_GEMINI_MODEL = 'gemini-3.8-flash';
export const FALLBACK_GEMINI_MODELS = [
  'gemini-4-hydrogen',
  'gemini-3.1-flash-lite',
] as const;

const LEGACY_CUSTOM_KEY_STORAGE_KEY = 'CUSTOM_GEMINI_API_KEY';

/**
 * Canonical Twelver Shia Primary Library Registry for Autonomous Grounded Mode
 */
export const TWELVER_PRIMARY_LIBRARIES = {
  hadithAndSirah: [
    'الكافي (للشيخ الكليني)',
    'من لا يحضره الفقيه (للشيخ الصدوق)',
    'تهذيب الأحكام (للشيخ الطوسي)',
    'الاستبصار (للشيخ الطوسي)',
    'بحار الأنوار (للعلامة المجلسي)',
    'الإرشاد في معرفة حجج الله على العباد (للشيخ المفيد)',
    'مناقب آل أبي طالب (لابن شهرآشوب)',
    'إعلام الورى بأعلام الهدى (للشيخ الطبرسي)',
    'كمال الدين وتمام النعمة (للشيخ الصدوق)',
    'نهج البلاغة (للشريف الرضي)',
    'الصحيفة السجادية (للإمام علي بن الحسين زين العابدين ع)',
  ],
  historyTafsirAndCreed: [
    'الميزان في تفسير القرآن (للعلامة الطباطبائي)',
    'الأمثل في تفسير كتاب الله المنزل (للشيخ ناصر مكارم الشيرازي)',
    'الغدير في الكتاب والسنة والأدب (للعلامة الأميني)',
    'المراجعات (للسيد عبد الحسين شرف الدين)',
    'مقتل الحسين عليه السلام (للسيد عبد الرزاق المقرم)',
    'تاريخ الطبري وتاريخ اليعقوبي (فيما يوافق الرواية الشيعية المعتبرة)',
  ],
  trustedWebPortals: [
    { name: 'شبكة رافد للتنمية الثقافية', url: 'https://rafed.net', domain: 'rafed.net' },
    { name: 'مركز الإشعاع الإسلامي', url: 'https://www.al-shia.org', domain: 'al-shia.org' },
    { name: 'مركز الأبحاث العقائدية', url: 'https://www.aqaed.com', domain: 'aqaed.com' },
    { name: 'المكتبة الحيدرية', url: 'https://haydarya.com', domain: 'haydarya.com' },
    { name: 'مكتبة مساحة الثقافية', url: 'https://masaha.org', domain: 'masaha.org' },
  ],
} as const;

function hasLegacyLocalKey(): boolean {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage.getItem(LEGACY_CUSTOM_KEY_STORAGE_KEY) !== null;
    }
  } catch {
    // Ignore storage access errors
  }
  return false;
}

let cachedServerKeyDiagnostics: GeminiApiKeyDiagnostics | null = null;

function buildDefaultServerDiagnostics(): GeminiApiKeyDiagnostics {
  return {
    hasKey: false,
    isValidKeyFormat: false,
    source: 'server_env',
    sourceLabel: 'خادم التطبيق (Settings > Secrets)',
    maskedKey: 'جاري الفحص...',
    keyLength: 0,
    hasLocalOverride: hasLegacyLocalKey(),
    hasEnvFallback: false,
    envSourceLabel: 'متغير البيئة على الخادم (GEMINI_API_KEY)',
    hadWhitespaceOrQuotes: false,
  };
}

export function getGeminiKeyDiagnostics(): GeminiApiKeyDiagnostics {
  const localPresent = hasLegacyLocalKey();
  if (cachedServerKeyDiagnostics) {
    return {
      ...cachedServerKeyDiagnostics,
      hasLocalOverride: localPresent,
    };
  }
  return buildDefaultServerDiagnostics();
}

export async function fetchServerGeminiKeyDiagnostics(): Promise<GeminiApiKeyDiagnostics> {
  const localPresent = hasLegacyLocalKey();
  try {
    const headers = await getAdminAuthHeaders();
    const res = await fetch('/api/ai/key-status', {
      method: 'GET',
      headers,
      credentials: 'same-origin',
    });
    if (!res.ok) {
      return getGeminiKeyDiagnostics();
    }
    const data = await res.json();
    const diag: GeminiApiKeyDiagnostics = {
      hasKey: Boolean(data?.hasKey),
      isValidKeyFormat: Boolean(data?.isValidKeyFormat),
      source: (data?.source as GeminiApiKeySource) || 'server_env',
      sourceLabel: String(data?.sourceLabel || 'خادم التطبيق (GEMINI_API_KEY)'),
      maskedKey: String(data?.maskedKey || 'غير مضبوط'),
      keyLength: Number(data?.keyLength) || 0,
      hasLocalOverride: localPresent,
      hasEnvFallback: Boolean(data?.hasEnvFallback),
      envSourceLabel: data?.envSourceLabel ? String(data.envSourceLabel) : null,
      hadWhitespaceOrQuotes: Boolean(data?.hadWhitespaceOrQuotes),
      ignoredInvalidSourceNote: data?.ignoredInvalidSourceNote
        ? String(data.ignoredInvalidSourceNote)
        : undefined,
    };
    cachedServerKeyDiagnostics = diag;
    return diag;
  } catch {
    return getGeminiKeyDiagnostics();
  }
}

export function clearLocalGeminiApiKey(): boolean {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const existed = window.localStorage.getItem(LEGACY_CUSTOM_KEY_STORAGE_KEY) !== null;
      window.localStorage.removeItem(LEGACY_CUSTOM_KEY_STORAGE_KEY);
      if (cachedServerKeyDiagnostics) {
        cachedServerKeyDiagnostics = {
          ...cachedServerKeyDiagnostics,
          hasLocalOverride: false,
        };
      }
      return existed;
    }
  } catch {
    // Ignore storage errors
  }
  return false;
}

export async function testActiveGeminiKey(): Promise<GeminiApiKeyTestResult> {
  try {
    const headers = await getAdminAuthHeaders({ 'Content-Type': 'application/json' });
    const res = await fetch('/api/ai/test-key', {
      method: 'POST',
      headers,
      credentials: 'same-origin',
      body: JSON.stringify({}),
    });
    const data = await res.json().catch(() => ({}));

    if (!res.ok && !data?.message) {
      const diag = getGeminiKeyDiagnostics();
      return {
        ok: false,
        latencyMs: 0,
        model: PRIMARY_GEMINI_MODEL,
        source: diag.source,
        sourceLabel: diag.sourceLabel,
        maskedKey: diag.maskedKey,
        message:
          data?.error ||
          (res.status === 401 || res.status === 403
            ? 'انتهت جلسة المشرف. يرجى إعادة تسجيل الدخول لاختبار اتصال Gemini عبر الخادم.'
            : `تعذر اختبار الاتصال عبر الخادم (HTTP ${res.status}).`),
      };
    }

    await fetchServerGeminiKeyDiagnostics();

    return {
      ok: Boolean(data?.ok),
      latencyMs: Number(data?.latencyMs) || 0,
      model: String(data?.model || PRIMARY_GEMINI_MODEL),
      source: (data?.source as GeminiApiKeySource) || 'server_env',
      sourceLabel: String(data?.sourceLabel || 'خادم التطبيق (GEMINI_API_KEY)'),
      maskedKey: String(data?.maskedKey || 'غير مضبوط'),
      message: String(data?.message || (data?.ok ? 'المفتاح صالح ويعمل بنجاح ✅' : 'تعذر اختبار المفتاح.')),
      rawError: data?.rawError ? String(data.rawError) : undefined,
    };
  } catch (err: any) {
    const diag = getGeminiKeyDiagnostics();
    return {
      ok: false,
      latencyMs: 0,
      model: PRIMARY_GEMINI_MODEL,
      source: diag.source,
      sourceLabel: diag.sourceLabel,
      maskedKey: diag.maskedKey,
      message: 'تعذر الاتصال بخادم التطبيق لاختبار مفتاح Gemini. تحقق من اتصال الشبكة وحاول مجدداً.',
      rawError: String(err?.message || err || '').slice(0, 260),
    };
  }
}

/**
 * Resilient JSON extractor for structured question payloads.
 */
export function safeParseQuestionsJson(rawText: string): ParsedQuestionsPayload {
  const input = String(rawText || '').trim();
  if (!input) {
    return {
      questions: [],
      insufficientSource: false,
      insufficientReason: '',
      recoveredFromTruncation: false,
    };
  }

  let cleaned = input
    .replace(/^```(?:json|JSON)?\s*/i, '')
    .replace(/```\s*$/i, '')
    .replace(/```(?:json|JSON)?/gi, '')
    .trim();

  const firstBrace = cleaned.indexOf('{');
  const firstBracket = cleaned.indexOf('[');
  if (firstBrace !== -1 || firstBracket !== -1) {
    let startIdx = 0;
    let endChar = '}';
    if (firstBracket !== -1 && (firstBrace === -1 || firstBracket < firstBrace)) {
      startIdx = firstBracket;
      endChar = ']';
    } else {
      startIdx = firstBrace;
      endChar = '}';
    }
    const lastIdx = cleaned.lastIndexOf(endChar);
    if (lastIdx > startIdx) {
      cleaned = cleaned.slice(startIdx, lastIdx + 1);
    } else if (startIdx > 0) {
      cleaned = cleaned.slice(startIdx);
    }
  }

  try {
    const parsed = JSON.parse(cleaned);
    if (Array.isArray(parsed)) {
      return {
        questions: parsed.filter((item) => item && typeof item === 'object'),
        insufficientSource: false,
        insufficientReason: '',
        recoveredFromTruncation: false,
      };
    }
    if (parsed && typeof parsed === 'object') {
      const list = Array.isArray(parsed.questions) ? parsed.questions : [];
      return {
        questions: list.filter((item: any) => item && typeof item === 'object'),
        insufficientSource: Boolean(parsed.insufficientSource),
        insufficientReason: String(parsed.insufficientReason || '').trim(),
        recoveredFromTruncation: false,
      };
    }
  } catch {
    // Fall through to object-by-object truncation recovery
  }

  const arrayAnchor = cleaned.indexOf('"questions"');
  let scanSource = cleaned;
  if (arrayAnchor !== -1) {
    const bracketPos = cleaned.indexOf('[', arrayAnchor);
    if (bracketPos !== -1) {
      scanSource = cleaned.slice(bracketPos);
    }
  }

  const recovered: any[] = [];
  let inString = false;
  let escaped = false;
  let depth = 0;
  let objStart = -1;

  for (let i = 0; i < scanSource.length; i++) {
    const ch = scanSource[i];

    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      continue;
    }

    if (ch === '{') {
      if (depth === 0) {
        objStart = i;
      }
      depth += 1;
    } else if (ch === '}') {
      if (depth > 0) {
        depth -= 1;
        if (depth === 0 && objStart !== -1) {
          const candidate = scanSource.slice(objStart, i + 1);
          objStart = -1;
          try {
            const obj = JSON.parse(candidate);
            if (obj && typeof obj === 'object' && (obj.question || obj.text) && obj.answer) {
              recovered.push(obj);
            }
          } catch {
            // Skip malformed object
          }
        }
      }
    }
  }

  const reasonMatch = cleaned.match(/"insufficientReason"\s*:\s*"([^"]*)"/);
  const insufMatch = cleaned.match(/"insufficientSource"\s*:\s*(true|false)/i);

  return {
    questions: recovered,
    insufficientSource: insufMatch ? insufMatch[1].toLowerCase() === 'true' : false,
    insufficientReason: reasonMatch ? reasonMatch[1] : '',
    recoveredFromTruncation: recovered.length > 0,
  };
}

function sanitizeSimpleIconSlug(rawSlug: string): string {
  return String(rawSlug || '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\/cdn\.simpleicons\.org\//i, '')
    .replace(/\/.*$/, '')
    .replace(/[^a-z0-9]/g, '');
}

function buildSymbolOnlyBrandsCatalogPrompt(): string {
  return BRAND_LOGO_REGISTRY.filter((b) => b.symbolOnly !== false)
    .slice(0, 60)
    .map((b) => `${b.displayName} (slug: ${b.slug})`)
    .join('، ');
}

function isSecularOrGeneralSkillCategory(cat: {
  name: string;
  description?: string;
  group?: string;
}): boolean {
  const combined = `${cat.name || ''} ${cat.description || ''} ${cat.group || ''}`.toLowerCase();
  const secularPatterns = [
    /شعار|شعارات|علامة تجارية|لوقو|logo|brand/,
    /رياضة|كرة|أولمبي|بطولة|كأس|نادي|لاعب/,
    /جغراف|خرائط|خريطة|عواصم|دول|أعلام|معالم|قارات/,
    /تقني|برمج|حاسوب|تكنولوجيا|ذكاء اصطناعي|فضاء|فلك|كيمياء|فيزياء|أحياء|طب/,
    /ألغاز|فوازير|أمثال|شعر عربي|أدب عربي|نحو|بلاغة/,
  ];
  const religiousPatterns = [
    /أهل البيت|النبي|الإمام|السيدة|الزهراء|الحسين|العباس|المهدي|القرآن|تفسير|حديث|فقه|عقائد|سيرة|كربلاء|عاشوراء|غدير|دين|إسلام|شيع|حوز|صحابة|أنبياء/,
  ];
  if (religiousPatterns.some((rx) => rx.test(combined))) {
    return false;
  }
  return secularPatterns.some((rx) => rx.test(combined));
}

function isValidHttpUrl(url?: string): boolean {
  if (!url) return false;
  try {
    const u = new URL(url.trim());
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

export function validateAndFixOptions(
  options: any,
  answer: string,
  otherAnswers: string[] = []
): string[] {
  const cleanAnswer = (answer || '').trim();
  if (!cleanAnswer) return [];

  const normalizeSimple = (str: string): string =>
    (str || '')
      .trim()
      .toLowerCase()
      .replace(/[\u064B-\u065F]/g, '')
      .replace(/[أإآا]/g, 'ا')
      .replace(/ة/g, 'ه')
      .replace(/ى/g, 'ي')
      .replace(/\s+/g, '');

  const answerHash = normalizeSimple(cleanAnswer);
  const seen = new Set<string>();
  const list: string[] = [];

  if (Array.isArray(options)) {
    for (const opt of options) {
      const clean = String(opt).trim();
      if (!clean || clean.includes('خيار بديل')) continue;
      const h = normalizeSimple(clean);
      if (!seen.has(h)) {
        seen.add(h);
        list.push(clean);
      }
    }
  }

  if (!seen.has(answerHash)) {
    if (list.length < 3) {
      list.push(cleanAnswer);
    } else {
      list[0] = cleanAnswer;
    }
    seen.add(answerHash);
  }

  const candidates = otherAnswers.map((a) => (a || '').trim()).filter(Boolean);
  for (const cand of candidates) {
    if (list.length >= 4) break;
    const h = normalizeSimple(cand);
    if (!seen.has(h) && h !== answerHash) {
      seen.add(h);
      list.push(cand);
    }
  }

  return list.slice(0, 4).sort(() => 0.5 - Math.random());
}

async function parseApiError(res: Response, fallbackMessage: string): Promise<string> {
  try {
    const data = await res.json();
    if (data?.error && typeof data.error === 'string') return data.error;
    if (data?.message && typeof data.message === 'string') return data.message;
  } catch {
    // Non-JSON error body
  }
  if (res.status === 401 || res.status === 403) {
    return 'انتهت جلسة المشرف. يرجى إعادة تسجيل الدخول والمحاولة مرة أخرى.';
  }
  return `${fallbackMessage} (HTTP ${res.status})`;
}

export const twelverKnowledgeGenerator = {
  /**
   * Dual-Mode Twelver Shia & Specialty Question Generator (executed server-side via /api/ai/generate-questions).
   */
  async generateQuestions(params: {
    categoryId?: string;
    categoryName: string;
    categoryDescription?: string;
    categoryGroup?: string;
    approvedSources?: ApprovedSource[];
    difficulty?: QuestionDifficulty;
    questionTypes?: QuestionType[];
    count?: number;
    existingQuestions?: string[];
    letter?: string;
    scoringSettings?: ScoringSettings;
    autoApproveVerifiedAI?: boolean;
    strictDomainLock?: boolean;
    allowTopicGroundedGeneration?: boolean;
    tierDistribution?: TierDistribution;
  }): Promise<GenerateGroundedResult> {
    const cleanCategoryName = String(params.categoryName || '').trim();
    const cleanCategoryDesc = String(params.categoryDescription || '').trim();
    const cleanCategoryGroup = String(params.categoryGroup || '').trim();
    const cleanCategoryId = String(params.categoryId || '').trim();

    if (!cleanCategoryName) {
      throw new Error('يجب تحديد اسم القسم أولاً قبل توليد الأسئلة.');
    }

    const isLogoCat = isLogoOrBrandCategory({
      id: cleanCategoryId,
      name: cleanCategoryName,
      description: cleanCategoryDesc,
      group: cleanCategoryGroup,
    });
    const isSecularSpecialty =
      isLogoCat ||
      isSecularOrGeneralSkillCategory({
        name: cleanCategoryName,
        description: cleanCategoryDesc,
        group: cleanCategoryGroup,
      });

    const headers = await getAdminAuthHeaders({ 'Content-Type': 'application/json' });
    const res = await fetch('/api/ai/generate-questions', {
      method: 'POST',
      headers,
      credentials: 'same-origin',
      body: JSON.stringify({
        ...params,
        isLogoCategory: isLogoCat,
        isSecularSpecialty,
        brandCatalogPrompt: isLogoCat ? buildSymbolOnlyBrandsCatalogPrompt() : '',
      }),
    });

    if (!res.ok) {
      throw new Error(await parseApiError(res, 'تعذر توليد الأسئلة عبر الخادم.'));
    }

    const data = await res.json();
    const rawQuestions: GeneratedGroundedQuestion[] = Array.isArray(data?.questions)
      ? data.questions
      : [];

    const enrichedQuestions = isLogoCat
      ? rawQuestions.map((q) => {
          const matchedBrand = matchBrandSpecFromText(q.answer || '', q.text || '');
          const explicitSlug = sanitizeSimpleIconSlug(q.brandSlug || '');
          if (matchedBrand && matchedBrand.symbolOnly !== false) {
            return {
              ...q,
              brandSlug: matchedBrand.slug,
              imageUrl: getSimpleIconsCdnUrl(matchedBrand.slug, matchedBrand.color),
            };
          }
          if (explicitSlug) {
            return {
              ...q,
              brandSlug: explicitSlug,
              imageUrl: q.imageUrl || `https://cdn.simpleicons.org/${explicitSlug}`,
            };
          }
          return q;
        })
      : rawQuestions;

    return {
      insufficientSource: Boolean(data?.insufficientSource),
      message: String(data?.message || ''),
      groundingMode: data?.groundingMode as GenerationGroundingMode | undefined,
      groundingUrlsUsed: Array.isArray(data?.groundingUrlsUsed) ? data.groundingUrlsUsed : [],
      questions: enrichedQuestions,
    };
  },

  /**
   * Category-Level Balanced Generator (9 questions: 3×20 + 3×40 + 3×60).
   */
  async generateForCategory(params: {
    category: Pick<Category, 'id' | 'name' | 'description' | 'group' | 'linkedSourceIds' | 'allowedQuestionTypes'>;
    approvedSources?: ApprovedSource[];
    scoringSettings?: ScoringSettings;
    tierDistribution?: TierDistribution;
    existingQuestions?: string[];
    autoApproveVerifiedAI?: boolean;
  }): Promise<GenerateGroundedResult> {
    const {
      category,
      approvedSources = [],
      scoringSettings,
      tierDistribution = { easy: 3, medium: 3, hard: 3 },
      existingQuestions = [],
      autoApproveVerifiedAI = true,
    } = params;

    const categorySpecific = approvedSources.filter(
      (s) =>
        s.isApproved &&
        ((category.linkedSourceIds || []).includes(s.id) ||
          (s.linkedCategoryIds || []).includes(category.id))
    );

    const globalApproved = approvedSources.filter(
      (s) =>
        s.isApproved &&
        (!Array.isArray(s.linkedCategoryIds) || s.linkedCategoryIds.length === 0) &&
        isValidHttpUrl(s.url)
    );

    const effectiveSources =
      categorySpecific.length > 0
        ? categorySpecific
        : isSecularOrGeneralSkillCategory(category) || isLogoOrBrandCategory(category)
          ? []
          : globalApproved;

    const allowedTypes =
      Array.isArray(category.allowedQuestionTypes) && category.allowedQuestionTypes.length > 0
        ? category.allowedQuestionTypes
        : (['multiple_choice'] as QuestionType[]);

    const rawDesc = String(category.description || '').trim();
    const cleanDesc =
      rawDesc === 'لا يوجد وصف مسجل لهذا القسم.' ||
      rawDesc === 'لا يوجد وصف مسجل لهذا القسم' ||
      rawDesc === 'لا يوجد وصف'
        ? ''
        : rawDesc;

    return this.generateQuestions({
      categoryId: category.id,
      categoryName: category.name,
      categoryDescription: cleanDesc,
      categoryGroup: category.group || '',
      approvedSources: effectiveSources,
      difficulty: 'medium',
      questionTypes: allowedTypes,
      count: tierDistribution.easy + tierDistribution.medium + tierDistribution.hard,
      existingQuestions,
      scoringSettings,
      autoApproveVerifiedAI,
      strictDomainLock: true,
      allowTopicGroundedGeneration: true,
      tierDistribution,
    });
  },

  verifySourceUrlFormat(url: string): SourceVerifyResult {
    const trimmed = String(url || '').trim();
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error('Invalid protocol');
      }
      return {
        ok: true,
        statusCode: 200,
        title: parsed.hostname,
        textLength: 0,
        preview: '',
        extractedText: '',
        message: `الرابط صالح ومفعّل لبحث Google Search Grounding (${parsed.hostname}).`,
      };
    } catch {
      return {
        ok: false,
        textLength: 0,
        preview: '',
        extractedText: '',
        message: 'صيغة الرابط غير صالحة. يرجى إدخال رابط يبدأ بـ https://',
      };
    }
  },

  async generateOptions(question: string, answer: string, otherAnswers: string[] = []): Promise<string[]> {
    try {
      const headers = await getAdminAuthHeaders({ 'Content-Type': 'application/json' });
      const res = await fetch('/api/ai/generate-options', {
        method: 'POST',
        headers,
        credentials: 'same-origin',
        body: JSON.stringify({ question, answer, otherAnswers }),
      });
      if (!res.ok) {
        return validateAndFixOptions([], answer, otherAnswers);
      }
      const data = await res.json();
      return validateAndFixOptions(
        Array.isArray(data?.options) ? data.options.map(String) : [],
        answer,
        otherAnswers
      );
    } catch {
      return validateAndFixOptions([], answer, otherAnswers);
    }
  },

  async generateHint(question: string, answer: string, sourceExcerpt?: string): Promise<string> {
    try {
      const res = await fetch('/api/ai/generate-hint', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ question, answer, sourceExcerpt }),
      });
      if (!res.ok) {
        return 'تأمل في كلمات السؤال للوصول إلى الإجابة الصحيحة.';
      }
      const data = await res.json();
      return String(data?.hint || '').trim() || 'استحضر السياق المعرفي والمصدر المعتمد للسؤال.';
    } catch {
      return 'تأمل في كلمات السؤال للوصول إلى الإجابة الصحيحة.';
    }
  },

  async rephraseText(text: string, type: 'question' | 'answer'): Promise<string> {
    try {
      const headers = await getAdminAuthHeaders({ 'Content-Type': 'application/json' });
      const res = await fetch('/api/ai/rephrase', {
        method: 'POST',
        headers,
        credentials: 'same-origin',
        body: JSON.stringify({ text, type }),
      });
      if (!res.ok) return text;
      const data = await res.json();
      return String(data?.text || '').trim() || text;
    } catch {
      return text;
    }
  },

  async parseBulkQuestions(params: {
    rawText: string;
    sourceName?: string;
    sourceUrl?: string;
    defaultDifficulty?: QuestionDifficulty;
  }): Promise<any[]> {
    const headers = await getAdminAuthHeaders({ 'Content-Type': 'application/json' });
    const res = await fetch('/api/ai/parse-bulk', {
      method: 'POST',
      headers,
      credentials: 'same-origin',
      body: JSON.stringify(params),
    });
    if (!res.ok) {
      throw new Error(await parseApiError(res, 'فشل تحليل النص المجمع عبر الخادم.'));
    }
    const data = await res.json();
    return Array.isArray(data?.questions) ? data.questions : [];
  },

  async craftCategoryImagePrompt(input: {
    name: string;
    description?: string;
    group?: string;
  }): Promise<string | null> {
    try {
      const headers = await getAdminAuthHeaders({ 'Content-Type': 'application/json' });
      const res = await fetch('/api/ai/craft-image-prompt', {
        method: 'POST',
        headers,
        credentials: 'same-origin',
        body: JSON.stringify(input),
      });
      if (!res.ok) return null;
      const data = await res.json();
      const prompt = String(data?.prompt || '').replace(/\s+/g, ' ').replace(/^["']|["']$/g, '').trim();
      return prompt.length >= 25 ? prompt : null;
    } catch {
      return null;
    }
  },
};
