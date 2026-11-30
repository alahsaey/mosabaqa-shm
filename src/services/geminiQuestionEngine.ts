import { GoogleGenAI, Type } from '@google/genai';
import { ApprovedSource, Category, QuestionDifficulty, QuestionType, ScoringSettings } from '../types';
import {
  BRAND_LOGO_REGISTRY,
  getSimpleIconsCdnUrl,
  isLogoOrBrandCategory,
  matchBrandSpecFromText,
} from './brandLogoService';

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
  questions: GeneratedGroundedQuestion[];
}

export interface ParsedQuestionsPayload {
  questions: any[];
  insufficientSource: boolean;
  insufficientReason: string;
  recoveredFromTruncation: boolean;
}

const GEMINI_MODEL = 'gemini-2.5-flash';
const CUSTOM_KEY_STORAGE_KEY = 'CUSTOM_GEMINI_API_KEY';

export type GeminiApiKeySource = 'localStorage' | 'vite_env' | 'process_env' | 'none';

export interface GeminiApiKeyDiagnostics {
  hasKey: boolean;
  source: GeminiApiKeySource;
  sourceLabel: string;
  maskedKey: string;
  keyLength: number;
  hasLocalOverride: boolean;
  hasEnvFallback: boolean;
  envSourceLabel: string | null;
  hadWhitespaceOrQuotes: boolean;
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

/**
 * Sanitizes any API key read from localStorage or environment variables:
 * strips hidden whitespace/zero-width/newline characters and surrounding single/double quotes.
 */
export function sanitizeGeminiApiKey(raw: unknown): string {
  const cleaned = String(raw ?? '')
    .replace(/[\u200B-\u200D\uFEFF\r\n\t]/g, '')
    .trim()
    .replace(/^["']|["']$/g, '')
    .trim();
  if (!cleaned || cleaned === 'undefined' || cleaned === 'null') {
    return '';
  }
  return cleaned;
}

/**
 * Masks an API key for safe display showing only the first 8 and last 4 characters (e.g. AIzaSyB4...9xQ2).
 */
export function maskGeminiApiKey(key: string): string {
  const clean = sanitizeGeminiApiKey(key);
  if (!clean) return 'غير مضبوط';
  if (clean.length > 12) {
    return `${clean.slice(0, 8)}...${clean.slice(-4)}`;
  }
  if (clean.length > 4) {
    return `${clean.slice(0, 4)}...${clean.slice(-2)}`;
  }
  return '****';
}

function readRawKeySources(): {
  localRaw: string;
  localPresent: boolean;
  viteRaw: string;
  processRaw: string;
} {
  let localRaw = '';
  let localPresent = false;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const stored = window.localStorage.getItem(CUSTOM_KEY_STORAGE_KEY);
      if (stored !== null) {
        localPresent = true;
        localRaw = stored;
      }
    }
  } catch {
    // Ignore storage access restrictions
  }

  let viteRaw = '';
  try {
    if (typeof import.meta !== 'undefined' && (import.meta as any).env) {
      viteRaw = String((import.meta as any).env.VITE_GEMINI_API_KEY ?? '');
    }
  } catch {
    // Ignore import.meta access issues
  }

  let processRaw = '';
  try {
    if (typeof process !== 'undefined' && (process as any).env) {
      processRaw = String((process as any).env.GEMINI_API_KEY || (process as any).env.VITE_GEMINI_API_KEY || '');
    }
  } catch {
    // Ignore browser ReferenceError for process
  }

  return { localRaw, localPresent, viteRaw, processRaw };
}

/**
 * Multi-Source API Key Resolver (100% Client-Side, auto-sanitized):
 * 1) Saved key in localStorage ('CUSTOM_GEMINI_API_KEY') if present
 * 2) Vite browser env var (import.meta.env.VITE_GEMINI_API_KEY)
 * 3) Build/runtime env fallback (process.env.GEMINI_API_KEY)
 */
export function resolveGeminiApiKey(): string {
  const { localRaw, viteRaw, processRaw } = readRawKeySources();

  const saved = sanitizeGeminiApiKey(localRaw);
  if (saved) return saved;

  const viteKey = sanitizeGeminiApiKey(viteRaw);
  if (viteKey) return viteKey;

  const procKey = sanitizeGeminiApiKey(processRaw);
  if (procKey) return procKey;

  return '';
}

/**
 * Returns non-sensitive diagnostics about the currently active Gemini API key for the Admin Settings panel.
 */
export function getGeminiApiKeyDiagnostics(): GeminiApiKeyDiagnostics {
  const { localRaw, localPresent, viteRaw, processRaw } = readRawKeySources();

  const localClean = sanitizeGeminiApiKey(localRaw);
  const viteClean = sanitizeGeminiApiKey(viteRaw);
  const procClean = sanitizeGeminiApiKey(processRaw);

  const hasEnvFallback = Boolean(viteClean || procClean);
  const envSourceLabel = viteClean
    ? 'متغيرات البيئة (VITE_GEMINI_API_KEY)'
    : procClean
      ? 'متغيرات البيئة (GEMINI_API_KEY)'
      : null;

  if (localClean) {
    return {
      hasKey: true,
      source: 'localStorage',
      sourceLabel: 'إعدادات المتصفح المحلية (localStorage)',
      maskedKey: maskGeminiApiKey(localClean),
      keyLength: localClean.length,
      hasLocalOverride: true,
      hasEnvFallback,
      envSourceLabel,
      hadWhitespaceOrQuotes: localRaw !== localClean,
    };
  }

  if (viteClean) {
    return {
      hasKey: true,
      source: 'vite_env',
      sourceLabel: 'متغيرات البيئة (VITE_GEMINI_API_KEY)',
      maskedKey: maskGeminiApiKey(viteClean),
      keyLength: viteClean.length,
      hasLocalOverride: localPresent,
      hasEnvFallback: true,
      envSourceLabel,
      hadWhitespaceOrQuotes: viteRaw !== viteClean,
    };
  }

  if (procClean) {
    return {
      hasKey: true,
      source: 'process_env',
      sourceLabel: 'متغيرات البيئة (GEMINI_API_KEY)',
      maskedKey: maskGeminiApiKey(procClean),
      keyLength: procClean.length,
      hasLocalOverride: localPresent,
      hasEnvFallback: true,
      envSourceLabel,
      hadWhitespaceOrQuotes: processRaw !== procClean,
    };
  }

  return {
    hasKey: false,
    source: 'none',
    sourceLabel: 'غير مضبوط (لا يوجد مفتاح في المتصفح ولا في متغيرات البيئة)',
    maskedKey: 'غير مضبوط',
    keyLength: 0,
    hasLocalOverride: localPresent,
    hasEnvFallback: false,
    envSourceLabel: null,
    hadWhitespaceOrQuotes: false,
  };
}

/**
 * Removes any locally cached API key override from localStorage so the engine falls back to environment variables.
 */
export function clearLocalGeminiApiKey(): boolean {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const existed = window.localStorage.getItem(CUSTOM_KEY_STORAGE_KEY) !== null;
      window.localStorage.removeItem(CUSTOM_KEY_STORAGE_KEY);
      return existed;
    }
  } catch {
    // Ignore storage restrictions
  }
  return false;
}

/**
 * Sends a lightweight real request to Gemini API to verify that the currently active key is valid and reachable.
 */
export async function testActiveGeminiApiKey(): Promise<GeminiApiKeyTestResult> {
  const diag = getGeminiApiKeyDiagnostics();
  const apiKey = resolveGeminiApiKey();

  if (!apiKey) {
    return {
      ok: false,
      latencyMs: 0,
      model: GEMINI_MODEL,
      source: diag.source,
      sourceLabel: diag.sourceLabel,
      maskedKey: diag.maskedKey,
      message:
        'لا يوجد مفتاح Gemini API مضبوط حالياً. يرجى ضبط متغير البيئة VITE_GEMINI_API_KEY في إعدادات الاستضافة (Cloudflare Pages / Settings > Secrets) ثم إعادة النشر.',
    };
  }

  const startedAt = Date.now();
  try {
    const ai = new GoogleGenAI({ apiKey });
    const response = await ai.models.generateContent({
      model: GEMINI_MODEL,
      contents: 'أجب بكلمة واحدة فقط: جاهز',
      config: {
        maxOutputTokens: 16,
      },
    });
    const latencyMs = Date.now() - startedAt;
    const reply = String(response.text || '').trim();
    return {
      ok: true,
      latencyMs,
      model: GEMINI_MODEL,
      source: diag.source,
      sourceLabel: diag.sourceLabel,
      maskedKey: diag.maskedKey,
      message: `المفتاح النشط صالح ومتصل بنجاح بنموذج ${GEMINI_MODEL} خلال ${latencyMs} مللي ثانية${reply ? ` (رد النموذج: ${reply.slice(0, 30)})` : ''}.`,
    };
  } catch (err: any) {
    const latencyMs = Date.now() - startedAt;
    const rawError = String(err?.message || err || '').trim();
    return {
      ok: false,
      latencyMs,
      model: GEMINI_MODEL,
      source: diag.source,
      sourceLabel: diag.sourceLabel,
      maskedKey: diag.maskedKey,
      message: formatGeminiEngineError(err),
      rawError: rawError.slice(0, 300),
    };
  }
}

function getDirectGeminiClient(): GoogleGenAI {
  const apiKey = resolveGeminiApiKey();
  if (!apiKey) {
    throw new Error(
      'مفتاح Gemini API غير مضبوط (VITE_GEMINI_API_KEY / GEMINI_API_KEY). يرجى إضافة VITE_GEMINI_API_KEY في إعدادات بيئة الاستضافة (Cloudflare Pages / Settings > Secrets) ثم إعادة النشر.'
    );
  }
  return new GoogleGenAI({ apiKey });
}

function isRetryableGeminiError(err: any): boolean {
  const status = err?.status ?? err?.code ?? err?.error?.code;
  const msg = String(err?.message || err || '').toLowerCase();
  return (
    status === 429 ||
    status === 503 ||
    status === 500 ||
    msg.includes('429') ||
    msg.includes('503') ||
    msg.includes('resource_exhausted') ||
    msg.includes('unavailable') ||
    msg.includes('overloaded') ||
    msg.includes('high demand')
  );
}

export function formatGeminiEngineError(err: any): string {
  const raw = String(err?.message || err || '').trim();
  const lower = raw.toLowerCase();
  const detailSuffix = raw ? ` (${raw.slice(0, 240)})` : '';

  if (lower.includes('429') || lower.includes('quota') || lower.includes('resource_exhausted')) {
    return `تم تجاوز حد الطلبات لواجهة Google Gemini (QUOTA_EXCEEDED / 429). يرجى الانتظار قليلاً ثم إعادة المحاولة.${detailSuffix}`;
  }
  if (
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid') ||
    lower.includes('permission_denied') ||
    lower.includes('403')
  ) {
    return `مفتاح Gemini API غير صالح أو يفتقر للصلاحية المطلوبة (API_KEY_INVALID). يرجى التحقق من المفتاح في متغيرات البيئة (VITE_GEMINI_API_KEY).${detailSuffix}`;
  }
  if (lower.includes('503') || lower.includes('unavailable') || lower.includes('overloaded') || lower.includes('high demand')) {
    return `خادم Google Gemini مزدحم مؤقتاً (503). يرجى إعادة المحاولة بعد بضع ثوانٍ.${detailSuffix}`;
  }
  if (lower.includes('failed to fetch') || lower.includes('networkerror')) {
    return `تعذر الاتصال بخوادم Google Gemini. تحقق من اتصال الإنترنت أو قيود الشبكة.${detailSuffix}`;
  }
  return raw ? `خطأ من محرك Gemini: ${raw.slice(0, 260)}` : 'حدث خطأ غير متوقع أثناء التوليد عبر Gemini.';
}

async function callWithBackoff<T>(fn: () => Promise<T>, maxRetries = 2): Promise<T> {
  let lastError: any;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err: any) {
      lastError = err;
      if (attempt >= maxRetries || !isRetryableGeminiError(err)) {
        throw err;
      }
      const delayMs = 1800 * Math.pow(2, attempt) + Math.floor(Math.random() * 450);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastError;
}

/**
 * Resilient JSON extractor for Gemini responses:
 * 1) Strips markdown fences (```json ... ```) and any prose outside [ ] / { }.
 * 2) Parses full JSON payloads directly when valid.
 * 3) If truncated mid-stream, recovers every complete `{ ... }` question object instead of failing the whole batch.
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
            // Skip incomplete object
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

function normalizePointsAndDifficulty(
  rawPoints: any,
  rawDifficulty: any,
  fallbackDifficulty: QuestionDifficulty,
  scoringSettings?: ScoringSettings
): { points: number; difficulty: QuestionDifficulty } {
  const easyPts = Number(scoringSettings?.easyPoints) || 20;
  const mediumPts = Number(scoringSettings?.mediumPoints) || 40;
  const hardPts = Number(scoringSettings?.hardPoints) || 60;
  const expertPts = Number(scoringSettings?.expertPoints) || 80;

  const numPts = Number(rawPoints);
  if (numPts === 20 || numPts === easyPts) {
    return { points: easyPts, difficulty: 'easy' };
  }
  if (numPts === 40 || numPts === mediumPts) {
    return { points: mediumPts, difficulty: 'medium' };
  }
  if (numPts === 60 || numPts === hardPts) {
    return { points: hardPts, difficulty: 'hard' };
  }

  const diffRaw = String(rawDifficulty || fallbackDifficulty || 'medium').toLowerCase();
  const difficulty: QuestionDifficulty =
    diffRaw === 'easy' || diffRaw === 'medium' || diffRaw === 'hard' || diffRaw === 'expert'
      ? diffRaw
      : fallbackDifficulty;

  const map: Record<QuestionDifficulty, number> = {
    easy: easyPts,
    medium: mediumPts,
    hard: hardPts,
    expert: expertPts,
  };

  return { points: map[difficulty] || mediumPts, difficulty };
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
  const symbolBrands = BRAND_LOGO_REGISTRY.filter((b) => b.symbolOnly !== false)
    .slice(0, 60)
    .map((b) => `${b.displayName} (slug: ${b.slug})`);
  return symbolBrands.join('، ');
}

export const geminiQuestionEngine = {
  /**
   * Direct Client-Side Question Generation Engine (100% Browser -> Google Gemini API via @google/genai).
   * Enforces Strict Domain Locking + Structured JSON Outputs (gemini-2.5-flash) + Logo SimpleIcons support.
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
    const ai = getDirectGeminiClient();

    const {
      categoryId = '',
      categoryName,
      categoryDescription = '',
      categoryGroup = '',
      approvedSources = [],
      difficulty = 'medium',
      questionTypes = ['multiple_choice'],
      count = 9,
      existingQuestions = [],
      letter,
      scoringSettings,
      autoApproveVerifiedAI = true,
      strictDomainLock = true,
      allowTopicGroundedGeneration = true,
      tierDistribution,
    } = params;

    const cleanCategoryName = String(categoryName || '').trim();
    const rawDesc = String(categoryDescription || '').trim();
    const isPlaceholderDesc =
      !rawDesc ||
      rawDesc === 'لا يوجد وصف مسجل لهذا القسم.' ||
      rawDesc === 'لا يوجد وصف مسجل لهذا القسم' ||
      rawDesc === 'لا يوجد وصف' ||
      rawDesc === 'بدون وصف';
    const cleanCategoryDesc = isPlaceholderDesc ? '' : rawDesc;
    const cleanCategoryGroup = String(categoryGroup || '').trim();
    const cleanCategoryId = String(categoryId || '').trim();

    if (!cleanCategoryName) {
      throw new Error('يجب تحديد اسم القسم أولاً قبل توليد الأسئلة.');
    }

    const isLogoCat = isLogoOrBrandCategory({
      id: cleanCategoryId,
      name: cleanCategoryName,
      description: cleanCategoryDesc,
      group: cleanCategoryGroup,
    });

    const effectiveCategoryContext = cleanCategoryDesc
      ? `القسم: "${cleanCategoryName}" — الوصف: (${cleanCategoryDesc})${cleanCategoryGroup ? ` — التصنيف الرئيسي: (${cleanCategoryGroup})` : ''}`
      : `القسم: "${cleanCategoryName}" — التصنيف الرئيسي: (${cleanCategoryGroup || 'المسابقات الثقافية والإسلامية'})`;

    const whitelist = Array.isArray(approvedSources)
      ? approvedSources.filter((s) => s && s.isApproved === true && (s.url || s.verifiedExcerpt))
      : [];

    if (whitelist.length === 0 && !allowTopicGroundedGeneration) {
      return {
        insufficientSource: true,
        message: 'لا توجد مصادر معتمدة ومفعلة مرتبطة بهذا القسم أو مختارة للتوليد.',
        questions: [],
      };
    }

    const corpusParts = whitelist
      .slice(0, 4)
      .map((src) => ({
        id: src.id || '',
        name: src.name,
        url: src.url || '',
        author: src.author || '',
        classification: src.classification || '',
        text: String(src.verifiedExcerpt || '').trim().substring(0, 12000),
      }))
      .filter((c) => c.text.length >= 80);

    const hasTierDist =
      tierDistribution &&
      typeof tierDistribution === 'object' &&
      (Number(tierDistribution.easy) > 0 ||
        Number(tierDistribution.medium) > 0 ||
        Number(tierDistribution.hard) > 0);

    const easyTarget = hasTierDist ? Math.min(Math.max(Number(tierDistribution!.easy) || 0, 0), 6) : 3;
    const mediumTarget = hasTierDist ? Math.min(Math.max(Number(tierDistribution!.medium) || 0, 0), 6) : 3;
    const hardTarget = hasTierDist ? Math.min(Math.max(Number(tierDistribution!.hard) || 0, 0), 6) : 3;

    const clampedCount = hasTierDist
      ? Math.min(Math.max(easyTarget + mediumTarget + hardTarget, 3), 12)
      : Math.min(Math.max(Number(count) || 9, 1), 12);

    const sourcesBundleText = corpusParts
      .map(
        (c, idx) =>
          `=== المصدر المعتمد (${idx + 1}) ===\nاسم المصدر: ${c.name}\nالمؤلف: ${c.author || 'غير محدد'}\nالرابط: ${c.url}\nالنص الموثق:\n${c.text}`
      )
      .join('\n\n');

    const logoRulesClause = isLogoCat
      ? `\nقواعد خاصة بقسم الشعارات والعلامات التجارية (إلزامية 100%):
- صُغ كل سؤال كسؤال تخمين شعار واضح بدون وصف يكشف الإجابة (مثال: "لمن يعود هذا الشعار العالمي؟" أو "ما اسم العلامة التجارية صاحبة هذا الرمز؟").
- اختر حصراً شركات وعلامات تجارية عالمية لها رمز بصري مجرد (Symbol-Only Icon) خالٍ من كتابة اسم الشركة في الشعار!
- اكتب في حقل brandSlug المعرف الدقيق للشركة في Simple Icons بالأحرف الإنجليزية الصغيرة فقط (بدون مسافات أو رموز) مثل: ${buildSymbolOnlyBrandsCatalogPrompt()}.
- اجعل حقل answer هو اسم العلامة التجارية بوضوح (مثال: "أودي (Audi)" أو "أبل (Apple)").
- اجعل خيارات الاختيار من متعدد (4 خيارات) أسماء علامات تجارية متقاربة في نفس المجال.`
      : '';

    const systemInstruction = `أنت محرر علمي ومُعدّ أسئلة مسابقات تلفزيونية عربية رصينة متخصص حصراً في ${effectiveCategoryContext}.
${
  strictDomainLock
    ? `قفل الموضوع الصارم (Strict Domain Lock):
- التزم بنسبة 100% بموضوع القسم "${cleanCategoryName}" ووصفه ومجموعته.
- يُمنع منعاً باتاً كتابة أي سؤال خارج نطاق "${cleanCategoryName}" أو توليد أسئلة ثقافة عامة عشوائية.`
    : ''
}
قواعد الجودة والدقة:
1. تحرَّ الدقة العلمية والتاريخية والدينية التامة (والتزم بالمدرسة الإسلامية الشيعية الإثني عشرية عند تناول المواضيع الدينية أو التاريخية الإسلامية).
2. صُغ الأسئلة بلغة عربية فصحى واضحة ومباشرة ومناسبة للعرض التلفزيوني، مع إجابة صحيحة دقيقة ومختصرة.
3. قدّم لكل سؤال تلميحاً ذكياً (hint) لا يحرق الإجابة، ومصدراً معتمداً واضحاً (source).
4. حدد قيمة points بدقة من القيم (20 أو 40 أو 60) فقط:
   - 20 نقطة (easy): معلومة أساسية ومباشرة في صلب "${cleanCategoryName}".
   - 40 نقطة (medium): معلومة متوسطة العمق داخل "${cleanCategoryName}".
   - 60 نقطة (hard): تفصيل دقيق ومعمّق للمختصين في "${cleanCategoryName}".
5. في أسئلة الاختيار من متعدد، أدرج 4 خيارات منطقية ومتقاربة في حقل options (من بينها الإجابة الصحيحة).${logoRulesClause}`;

    const prompt = `ولّد ${clampedCount} أسئلة متوازنة ودقيقة ومقفولة 100% على ${effectiveCategoryContext}.
${
  hasTierDist
    ? `التوزيع الإلزامي بالضبط: ${easyTarget} أسئلة بـ 20 نقطة (easy) + ${mediumTarget} أسئلة بـ 40 نقطة (medium) + ${hardTarget} أسئلة بـ 60 نقطة (hard).`
    : `مستوى الصعوبة المطلوب: ${difficulty} (استخدم 20 للسهل و40 للمتوسط و60 للصعب).`
}
أنماط الأسئلة المسموحة: ${Array.isArray(questionTypes) && questionTypes.length > 0 ? questionTypes.join('، ') : 'multiple_choice'}.
${letter ? `شرط الحرف: يجب أن تبدأ الإجابة بحرف (${letter}).` : ''}
${existingQuestions.length > 0 ? `\nأسئلة موجودة مسبقاً (يمنع تكرارها أو التشابه معها):\n- ${existingQuestions.slice(-70).join('\n- ')}` : ''}
${corpusParts.length > 0 ? `\nمراجع القسم المعتمدة للاستناد إليها:\n${sourcesBundleText}` : ''}`;

    let rawOutput = '';
    try {
      const response = await callWithBackoff(() =>
        ai.models.generateContent({
          model: GEMINI_MODEL,
          contents: prompt,
          config: {
            systemInstruction,
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                insufficientSource: { type: Type.BOOLEAN },
                insufficientReason: { type: Type.STRING },
                questions: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      question: { type: Type.STRING },
                      answer: { type: Type.STRING },
                      hint: { type: Type.STRING },
                      source: { type: Type.STRING },
                      points: { type: Type.INTEGER },
                      questionType: { type: Type.STRING },
                      difficulty: { type: Type.STRING },
                      options: {
                        type: Type.ARRAY,
                        items: { type: Type.STRING },
                      },
                      volumePageOrHadith: { type: Type.STRING },
                      originalExcerpt: { type: Type.STRING },
                      brandSlug: { type: Type.STRING },
                      needsManualVerification: { type: Type.BOOLEAN },
                      verificationNote: { type: Type.STRING },
                    },
                    required: ['question', 'answer', 'hint', 'source', 'points'],
                  },
                },
              },
              required: ['questions'],
            },
          },
        })
      );
      rawOutput = (response.text || '').trim();
    } catch (err: any) {
      throw new Error(formatGeminiEngineError(err));
    }

    const parsedPayload = safeParseQuestionsJson(rawOutput);
    const rawList = parsedPayload.questions;

    if (!rawList || rawList.length === 0) {
      if (parsedPayload.insufficientSource) {
        return {
          insufficientSource: true,
          message:
            parsedPayload.insufficientReason ||
            `تعذر توليد أسئلة مطابقة لموضوع القسم «${cleanCategoryName}».`,
          questions: [],
        };
      }
      throw new Error(
        `استجابة غير صالحة من Gemini (تعذر استخراج أسئلة JSON صالحة): ${rawOutput.slice(0, 160)}`
      );
    }

    const existingSet = new Set(
      existingQuestions.map((q) => String(q || '').trim().toLowerCase()).filter(Boolean)
    );
    const validTypes = new Set<QuestionType>([
      'multiple_choice',
      'true_false',
      'complete_phrase',
      'who_said',
      'historical',
      'doctrinal',
      'fiqh',
      'islamic_figures',
      'occasions_events',
    ]);

    const validQuestions: GeneratedGroundedQuestion[] = [];

    for (const rawQ of rawList) {
      if (!rawQ || typeof rawQ !== 'object') continue;
      const text = String(rawQ.question || rawQ.text || '').trim();
      const answer = String(rawQ.answer || '').trim();
      if (!text || !answer) continue;
      if (existingSet.has(text.toLowerCase())) continue;

      const { points, difficulty: normDiff } = normalizePointsAndDifficulty(
        rawQ.points,
        rawQ.difficulty,
        difficulty,
        scoringSettings
      );

      const qTypeRaw = String(rawQ.questionType || 'multiple_choice').trim() as QuestionType;
      const qType: QuestionType = validTypes.has(qTypeRaw) ? qTypeRaw : 'multiple_choice';

      let cleanOptions: string[] | undefined = undefined;
      if (qType === 'true_false') {
        cleanOptions = ['صح', 'خطأ'];
      } else if (Array.isArray(rawQ.options) && rawQ.options.length >= 2) {
        const opts = Array.from(
          new Set<string>(rawQ.options.map((o: any) => String(o || '').trim()).filter(Boolean))
        );
        if (!opts.includes(answer)) {
          opts.unshift(answer);
        }
        cleanOptions = opts.slice(0, 4).sort(() => 0.5 - Math.random());
      }

      const rawSource = String(rawQ.source || rawQ.sourceName || '').trim();
      let finalSourceName = rawSource || `مراجع قسم ${cleanCategoryName}`;
      let finalSourceUrl = '';
      let finalSourceId = '';

      if (corpusParts.length > 0) {
        const matchedSource = corpusParts.find(
          (c) => c.name.trim().toLowerCase() === rawSource.toLowerCase()
        );
        if (matchedSource) {
          finalSourceName = matchedSource.name;
          finalSourceUrl = matchedSource.url;
          finalSourceId = matchedSource.id;
        }
      }

      // Logo category icon resolution: bind clean symbol-only SimpleIcons CDN URL without brand text
      let resolvedImageUrl = '';
      let resolvedBrandSlug = '';
      if (isLogoCat) {
        const matchedBrand = matchBrandSpecFromText(answer, text);
        const explicitSlug = sanitizeSimpleIconSlug(rawQ.brandSlug || '');
        if (matchedBrand && matchedBrand.symbolOnly !== false) {
          resolvedBrandSlug = matchedBrand.slug;
          resolvedImageUrl = getSimpleIconsCdnUrl(matchedBrand.slug, matchedBrand.color);
        } else if (explicitSlug) {
          resolvedBrandSlug = explicitSlug;
          resolvedImageUrl = `https://cdn.simpleicons.org/${explicitSlug}`;
        }
      }

      const vol = String(rawQ.volumePageOrHadith || '').trim() || `تخصص: ${cleanCategoryName}`;
      const excerpt =
        String(rawQ.originalExcerpt || '').trim() ||
        String(rawQ.hint || '').trim() ||
        `توثيق موضوعي في قسم «${cleanCategoryName}»`;

      const needsManual = Boolean(rawQ.needsManualVerification);
      const reviewStatus: GeneratedGroundedQuestion['reviewStatus'] =
        autoApproveVerifiedAI && !needsManual ? 'approved' : 'pending';

      existingSet.add(text.toLowerCase());
      validQuestions.push({
        categoryId: cleanCategoryId || undefined,
        text,
        questionType: qType,
        answer,
        options: cleanOptions,
        difficulty: normDiff,
        points,
        imageUrl: resolvedImageUrl,
        brandSlug: resolvedBrandSlug || undefined,
        source: finalSourceName,
        sourceName: finalSourceName,
        sourceUrl: finalSourceUrl,
        sourceId: finalSourceId || undefined,
        volumePageOrHadith: vol,
        originalExcerpt: excerpt,
        hint: String(rawQ.hint || '').trim(),
        needsManualVerification: needsManual,
        verificationNote: String(rawQ.verificationNote || '').trim(),
        reviewStatus,
      });
    }

    if (validQuestions.length === 0) {
      return {
        insufficientSource: true,
        message:
          parsedPayload.insufficientReason ||
          `تعذر توليد أسئلة جديدة غير مكررة لقسم «${cleanCategoryName}».`,
        questions: [],
      };
    }

    return {
      insufficientSource: Boolean(parsedPayload.insufficientSource),
      message: parsedPayload.insufficientReason || '',
      questions: validQuestions,
    };
  },

  /**
   * Strict Domain-Locked Category Generator:
   * Always generates 9 balanced questions (3×20 + 3×40 + 3×60) strictly locked to the category.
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

    const linkedApproved = approvedSources.filter(
      (s) =>
        s.isApproved &&
        ((category.linkedSourceIds || []).includes(s.id) ||
          (s.linkedCategoryIds || []).includes(category.id))
    );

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
      approvedSources: linkedApproved,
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

  async generateOptions(question: string, answer: string): Promise<string[]> {
    const apiKey = resolveGeminiApiKey();
    if (!apiKey) return [];
    const ai = new GoogleGenAI({ apiKey });
    const response = await callWithBackoff(() =>
      ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: `أنت محرر مسابقات ثقافية عربية رصينة. للسؤال التالي وإجابته الصحيحة، أنشئ خيارين خاطئين منطقيين ومتقاربين باللغة العربية الفصحى، وأعد مصفوفة JSON من 3 نصوص (الإجابة الصحيحة + الخياران الخاطئان).\nالسؤال: "${question}"\nالإجابة الصحيحة: "${answer}"`,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
        },
      })
    );
    const cleaned = (response.text || '[]')
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/```\s*$/i, '')
      .trim();
    const parsed = JSON.parse(cleaned);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  },

  async generateHint(question: string, answer: string, sourceExcerpt?: string): Promise<string> {
    const apiKey = resolveGeminiApiKey();
    if (!apiKey) return 'تأمل في سياق السؤال والشخصيات المرتبطة به.';
    const ai = new GoogleGenAI({ apiKey });
    const response = await callWithBackoff(() =>
      ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: `أنشئ تلميحاً عربياً موجزاً (سطر واحد، أقل من 15 كلمة) يساعد المتسابق على تذكر الإجابة دون ذكر الإجابة أو جذرها صراحة.\nالسؤال: "${question}"\nالإجابة: "${answer}"${sourceExcerpt ? `\nالمقتبس المعتمد: "${sourceExcerpt}"` : ''}`,
      })
    );
    return (response.text || '').trim() || 'استحضر السياق المعرفي والمصدر المعتمد للسؤال.';
  },

  async rephraseText(text: string, type: 'question' | 'answer'): Promise<string> {
    const apiKey = resolveGeminiApiKey();
    if (!apiKey) return text;
    const ai = new GoogleGenAI({ apiKey });
    const prompt =
      type === 'question'
        ? `أعد صياغة هذا السؤال بأسلوب عربي فصيح واضح وجذاب لمسابقة ثقافية تلفزيونية مع الحفاظ التام على المعنى العلمي والمصدرية دون زيادة أو تحريف:\n"${text}"`
        : `أعد صياغة هذه الإجابة بعبارة علمية عربية دقيقة وموجزة:\n"${text}"`;
    const response = await callWithBackoff(() =>
      ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: prompt,
      })
    );
    return (response.text || '').trim() || text;
  },

  async parseBulkQuestions(params: {
    rawText: string;
    sourceName?: string;
    sourceUrl?: string;
    defaultDifficulty?: QuestionDifficulty;
  }): Promise<any[]> {
    const ai = getDirectGeminiClient();
    const response = await callWithBackoff(() =>
      ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: `استخرج الأسئلة والأجوبة من النص المرفق كما وردت دون اختلاق أي معلومة خارج النص.\nاسم المصدر: ${params.sourceName || 'إدخال إداري موثق'}\nالرابط: ${params.sourceUrl || ''}\nالمستوى الافتراضي: ${params.defaultDifficulty || 'medium'}\nالنص:\n${params.rawText.substring(0, 20000)}`,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                text: { type: Type.STRING },
                answer: { type: Type.STRING },
                questionType: { type: Type.STRING },
                difficulty: { type: Type.STRING },
                options: { type: Type.ARRAY, items: { type: Type.STRING } },
                originalExcerpt: { type: Type.STRING },
              },
              required: ['text', 'answer'],
            },
          },
        },
      })
    );
    const parsed = safeParseQuestionsJson(response.text || '[]');
    return parsed.questions;
  },

  async craftCategoryImagePrompt(input: {
    name: string;
    description?: string;
    group?: string;
  }): Promise<string | null> {
    const apiKey = resolveGeminiApiKey();
    if (!apiKey) return null;
    try {
      const ai = new GoogleGenAI({ apiKey });
      const resp = await ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: [
          'You are an art director for an Islamic cultural quiz competition.',
          'Create ONE concise, vivid English photographic image prompt (45-65 words, single paragraph, no quotes, no markdown) representing this Arabic quiz category:',
          `Category Name: ${input.name}`,
          `Group: ${input.group || 'ثقافة وتراث'}`,
          `Description: ${input.description || 'قسم ثقافي ومعرفي تراثي'}`,
          'Mandatory aesthetic rules:',
          '- Warm Islamic heritage fine-art still-life or historic architectural scene.',
          '- Dim warm golden lantern candlelight, deep midnight navy blue shadows, burnished antique gold and warm ivory parchment accents.',
          '- STRICTLY NO human figures, NO people, NO faces, NO silhouettes of persons, NO legible text overlays, NO watermarks.',
        ].join('\n'),
      });
      const prompt = (resp.text || '').replace(/\s+/g, ' ').replace(/^["']|["']$/g, '').trim();
      return prompt.length >= 25 ? prompt : null;
    } catch {
      return null;
    }
  },
};
