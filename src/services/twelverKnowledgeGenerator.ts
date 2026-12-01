import { GoogleGenAI, Type } from '@google/genai';
import { ApprovedSource, Category, QuestionDifficulty, QuestionType, ScoringSettings } from '../types';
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

export type GeminiApiKeySource = 'vite_env' | 'process_env' | 'localStorage' | 'none';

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
  'gemini-3.0-flash',
  'gemini-flash-latest',
  'gemini-4-hydrogen',
] as const;
const GEMINI_MODEL_CANDIDATES: readonly string[] = [
  PRIMARY_GEMINI_MODEL,
  ...FALLBACK_GEMINI_MODELS,
];
const CUSTOM_KEY_STORAGE_KEY = 'CUSTOM_GEMINI_API_KEY';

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

/**
 * Sanitizes any API key string: strips hidden zero-width/newline characters,
 * whitespace, and surrounding quotes.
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

export function looksLikeGoogleApiKey(raw: unknown): boolean {
  const clean = sanitizeGeminiApiKey(raw);
  if (!clean) return false;
  return /^AIza[0-9A-Za-z_-]{20,}$/.test(clean) || /^AQ\.[0-9A-Za-z._-]{20,}$/.test(clean);
}

/**
 * Masks an API key showing only first 8 and last 4 chars (e.g., AIzaSyB4...9xQ2).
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
    // Ignore storage access errors
  }

  let viteRaw = '';
  try {
    if (typeof import.meta !== 'undefined' && (import.meta as any).env) {
      viteRaw = String((import.meta as any).env.VITE_GEMINI_API_KEY ?? '');
    }
  } catch {
    // Ignore import.meta issues
  }

  let processRaw = '';
  try {
    if (typeof process !== 'undefined' && (process as any).env) {
      processRaw = String(
        (process as any).env.GEMINI_API_KEY || (process as any).env.VITE_GEMINI_API_KEY || ''
      );
    }
  } catch {
    // Ignore process ReferenceError in browser
  }

  return { localRaw, localPresent, viteRaw, processRaw };
}

function selectActiveGeminiKey(): {
  key: string;
  diagnostics: GeminiApiKeyDiagnostics;
} {
  const { viteRaw, processRaw, localRaw, localPresent } = readRawKeySources();

  const viteClean = sanitizeGeminiApiKey(viteRaw);
  const procClean = sanitizeGeminiApiKey(processRaw);
  const localClean = sanitizeGeminiApiKey(localRaw);

  const viteValid = looksLikeGoogleApiKey(viteClean);
  const procValid = looksLikeGoogleApiKey(procClean);
  const localValid = looksLikeGoogleApiKey(localClean);

  const hasEnvFallback = Boolean(viteClean || procClean);
  const envSourceLabel = procValid
    ? 'متغير البيئة (GEMINI_API_KEY)'
    : viteValid
      ? 'متغير البيئة (VITE_GEMINI_API_KEY)'
      : viteClean
        ? 'متغير البيئة (VITE_GEMINI_API_KEY)'
        : procClean
          ? 'متغير البيئة (GEMINI_API_KEY)'
          : null;

  const buildInvalidViteNote = () =>
    viteClean && !viteValid
      ? `تم تجاهل القيمة غير الصالحة في VITE_GEMINI_API_KEY (${maskGeminiApiKey(viteClean)} — ${viteClean.length} حرفاً) لأنها ليست مفتاح Google API، وتم الاعتماد تلقائياً على المفتاح الصالح.`
      : undefined;

  if (viteValid) {
    return {
      key: viteClean,
      diagnostics: {
        hasKey: true,
        isValidKeyFormat: true,
        source: 'vite_env',
        sourceLabel: 'متغيرات البيئة (VITE_GEMINI_API_KEY)',
        maskedKey: maskGeminiApiKey(viteClean),
        keyLength: viteClean.length,
        hasLocalOverride: localPresent,
        hasEnvFallback: true,
        envSourceLabel,
        hadWhitespaceOrQuotes: viteRaw !== viteClean,
      },
    };
  }

  if (procValid) {
    return {
      key: procClean,
      diagnostics: {
        hasKey: true,
        isValidKeyFormat: true,
        source: 'process_env',
        sourceLabel: 'متغيرات البيئة (GEMINI_API_KEY)',
        maskedKey: maskGeminiApiKey(procClean),
        keyLength: procClean.length,
        hasLocalOverride: localPresent,
        hasEnvFallback: true,
        envSourceLabel,
        hadWhitespaceOrQuotes: processRaw !== procClean,
        ignoredInvalidSourceNote: buildInvalidViteNote(),
      },
    };
  }

  if (localValid) {
    return {
      key: localClean,
      diagnostics: {
        hasKey: true,
        isValidKeyFormat: true,
        source: 'localStorage',
        sourceLabel: 'التخزين المحلي للمتصفح (localStorage)',
        maskedKey: maskGeminiApiKey(localClean),
        keyLength: localClean.length,
        hasLocalOverride: true,
        hasEnvFallback,
        envSourceLabel,
        hadWhitespaceOrQuotes: localRaw !== localClean,
        ignoredInvalidSourceNote: buildInvalidViteNote(),
      },
    };
  }

  if (viteClean) {
    return {
      key: viteClean,
      diagnostics: {
        hasKey: true,
        isValidKeyFormat: false,
        source: 'vite_env',
        sourceLabel: 'متغيرات البيئة (VITE_GEMINI_API_KEY)',
        maskedKey: maskGeminiApiKey(viteClean),
        keyLength: viteClean.length,
        hasLocalOverride: localPresent,
        hasEnvFallback: true,
        envSourceLabel,
        hadWhitespaceOrQuotes: viteRaw !== viteClean,
      },
    };
  }

  if (procClean) {
    return {
      key: procClean,
      diagnostics: {
        hasKey: true,
        isValidKeyFormat: false,
        source: 'process_env',
        sourceLabel: 'متغيرات البيئة (GEMINI_API_KEY)',
        maskedKey: maskGeminiApiKey(procClean),
        keyLength: procClean.length,
        hasLocalOverride: localPresent,
        hasEnvFallback: true,
        envSourceLabel,
        hadWhitespaceOrQuotes: processRaw !== procClean,
      },
    };
  }

  if (localClean) {
    return {
      key: localClean,
      diagnostics: {
        hasKey: true,
        isValidKeyFormat: false,
        source: 'localStorage',
        sourceLabel: 'التخزين المحلي للمتصفح (localStorage)',
        maskedKey: maskGeminiApiKey(localClean),
        keyLength: localClean.length,
        hasLocalOverride: true,
        hasEnvFallback,
        envSourceLabel,
        hadWhitespaceOrQuotes: localRaw !== localClean,
      },
    };
  }

  return {
    key: '',
    diagnostics: {
      hasKey: false,
      isValidKeyFormat: false,
      source: 'none',
      sourceLabel: 'غير مضبوط في متغيرات البيئة (Settings > Secrets / VITE_GEMINI_API_KEY)',
      maskedKey: 'غير مضبوط',
      keyLength: 0,
      hasLocalOverride: localPresent,
      hasEnvFallback: false,
      envSourceLabel: null,
      hadWhitespaceOrQuotes: false,
    },
  };
}

/**
 * Resolves the sanitized active Gemini API key, prioritizing valid Google API key formats
 * across VITE_GEMINI_API_KEY, process.env.GEMINI_API_KEY, and localStorage.
 */
export function resolveGeminiApiKey(): string {
  return selectActiveGeminiKey().key;
}

export function getGeminiKeyDiagnostics(): GeminiApiKeyDiagnostics {
  return selectActiveGeminiKey().diagnostics;
}

export function clearLocalGeminiApiKey(): boolean {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const existed = window.localStorage.getItem(CUSTOM_KEY_STORAGE_KEY) !== null;
      window.localStorage.removeItem(CUSTOM_KEY_STORAGE_KEY);
      return existed;
    }
  } catch {
    // Ignore storage errors
  }
  return false;
}

export function formatGeminiEngineError(err: any): string {
  const raw = String(err?.message || err || '').trim();
  const lower = raw.toLowerCase();
  const detailSuffix = raw ? ` (${raw.slice(0, 220)})` : '';

  if (lower.includes('429') || lower.includes('quota') || lower.includes('resource_exhausted')) {
    return `تم تجاوز حد الطلبات لواجهة Google Gemini (QUOTA_EXCEEDED / 429). يرجى الانتظار قليلاً ثم إعادة المحاولة.${detailSuffix}`;
  }
  if (
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid') ||
    lower.includes('permission_denied') ||
    lower.includes('403')
  ) {
    return `تم رفض مفتاح Gemini API من Google (API_KEY_INVALID). تأكد من تحديث المفتاح الصالح في إعدادات البيئة (Settings > Secrets أو VITE_GEMINI_API_KEY في Cloudflare Pages) وإزالة أي قيود تمنع نطاق الموقع.${detailSuffix}`;
  }
  if (
    lower.includes('503') ||
    lower.includes('unavailable') ||
    lower.includes('overloaded') ||
    lower.includes('high demand')
  ) {
    return `خادم Google Gemini مزدحم مؤقتاً (503). يرجى إعادة المحاولة بعد بضع ثوانٍ.${detailSuffix}`;
  }
  if (isModelNotFoundError(err)) {
    return `النموذج المطلوب غير متاح (404) حتى بعد تجربة النماذج البديلة (${GEMINI_MODEL_CANDIDATES.join(' ← ')}).${detailSuffix}`;
  }
  if (lower.includes('failed to fetch') || lower.includes('networkerror')) {
    return `تعذر الاتصال بخوادم Google Gemini. تحقق من اتصال الإنترنت أو إعدادات الشبكة.${detailSuffix}`;
  }
  return raw ? `خطأ من محرك Gemini: ${raw.slice(0, 260)}` : 'حدث خطأ غير متوقع أثناء التوليد عبر Gemini.';
}

export async function testActiveGeminiKey(): Promise<GeminiApiKeyTestResult> {
  const { key: apiKey, diagnostics: diag } = selectActiveGeminiKey();

  if (!apiKey) {
    return {
      ok: false,
      latencyMs: 0,
      model: PRIMARY_GEMINI_MODEL,
      source: diag.source,
      sourceLabel: diag.sourceLabel,
      maskedKey: diag.maskedKey,
      message:
        'لا يوجد مفتاح Gemini API مضبوط حالياً. يرجى إضافة المفتاح في Settings > Secrets أو متغير البيئة VITE_GEMINI_API_KEY في Cloudflare Pages ثم إعادة البناء.',
    };
  }

  if (!diag.isValidKeyFormat) {
    const envTargetHint =
      diag.source === 'localStorage'
        ? 'اضغط زر «حذف المفتاح المحلي والاعتماد على متغيرات البيئة» أدناه.'
        : 'القيمة الحالية محفوظة في متغيرات البيئة على المنصة (Settings > Secrets في AI Studio أو Environment Variables في Cloudflare Pages) وليست في متصفحك، لذا لا يمكن حذفها من المتصفح؛ يرجى حذفها أو استبدالها من إعدادات المنصة بمفتاح Gemini الصحيح ثم إعادة تشغيل/نشر التطبيق.';
    return {
      ok: false,
      latencyMs: 0,
      model: PRIMARY_GEMINI_MODEL,
      source: diag.source,
      sourceLabel: diag.sourceLabel,
      maskedKey: diag.maskedKey,
      message: `القيمة المضبوطة في ${diag.sourceLabel} (${diag.maskedKey} — ${diag.keyLength} حرفاً) ليست مفتاح Google Gemini API صالحاً (مفاتيح Google تبدأ بـ AIza أو AQ. ويكون طولها أطول من 35 حرفاً). ${envTargetHint}`,
    };
  }

  const startedAt = Date.now();
  try {
    const ai = new GoogleGenAI({ apiKey });
    const { response, modelUsed } = await generateContentWithModelFallback(
      ai,
      (model) => ({
        model,
        contents: 'أجب بكلمة واحدة فقط: جاهز',
        config: { maxOutputTokens: 16 },
      }),
      { maxRetries: 1 }
    );
    const latencyMs = Date.now() - startedAt;
    const reply = String(response.text || '').trim();
    return {
      ok: true,
      latencyMs,
      model: modelUsed,
      source: diag.source,
      sourceLabel: diag.sourceLabel,
      maskedKey: diag.maskedKey,
      message: `المفتاح صالح ويعمل بنجاح ✅ (${modelUsed} — ${latencyMs} مللي ثانية${reply ? ` • الرد: ${reply.slice(0, 24)}` : ''})`,
    };
  } catch (err: any) {
    const latencyMs = Date.now() - startedAt;
    const rawError = String(err?.message || err || '').trim();
    return {
      ok: false,
      latencyMs,
      model: PRIMARY_GEMINI_MODEL,
      source: diag.source,
      sourceLabel: diag.sourceLabel,
      maskedKey: diag.maskedKey,
      message: formatGeminiEngineError(err),
      rawError: rawError.slice(0, 300),
    };
  }
}

function getDirectGeminiClient(): GoogleGenAI {
  const { key: apiKey, diagnostics: diag } = selectActiveGeminiKey();
  if (!apiKey) {
    throw new Error(
      'مفتاح Gemini API غير مضبوط. يرجى إضافته في Settings > Secrets أو متغير البيئة VITE_GEMINI_API_KEY في Cloudflare Pages ثم إعادة البناء.'
    );
  }
  if (!diag.isValidKeyFormat) {
    throw new Error(
      `القيمة الموجودة في ${diag.sourceLabel} (${diag.maskedKey}) ليست مفتاح Google Gemini API صالحاً (يجب أن يبدأ بـ AIza أو AQ.). يرجى تصحيح VITE_GEMINI_API_KEY من Settings > Secrets أو Cloudflare Pages.`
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

function isModelNotFoundError(err: any): boolean {
  const status = err?.status ?? err?.code ?? err?.error?.code;
  const msg = String(err?.message || err || '').toLowerCase();
  return (
    status === 404 ||
    msg.includes('404') ||
    msg.includes('not_found') ||
    msg.includes('is not found') ||
    msg.includes('no longer available') ||
    msg.includes('not supported for generatecontent')
  );
}

function isToolWithSchemaUnsupportedError(err: any): boolean {
  const msg = String(err?.message || err || '').toLowerCase();
  return (
    (msg.includes('tool') || msg.includes('search') || msg.includes('grounding')) &&
    (msg.includes('responsemimetype') ||
      msg.includes('response_mime_type') ||
      msg.includes('responseschema') ||
      msg.includes('response_schema') ||
      msg.includes('json') ||
      msg.includes('controlled generation') ||
      msg.includes('unsupported'))
  );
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
 * Smart Model Fallback: starts with PRIMARY_GEMINI_MODEL (`gemini-3.8-flash`) and
 * automatically falls back through `FALLBACK_GEMINI_MODELS` if Google returns 404 / NOT_FOUND.
 */
async function generateContentWithModelFallback(
  ai: GoogleGenAI,
  buildParams: (model: string) => any,
  options?: { maxRetries?: number; models?: readonly string[] }
): Promise<{ response: any; modelUsed: string }> {
  const models = options?.models && options.models.length > 0 ? options.models : GEMINI_MODEL_CANDIDATES;
  const maxRetries = options?.maxRetries ?? 2;
  let lastError: any;

  for (let i = 0; i < models.length; i++) {
    const modelName = models[i];
    try {
      const response = await callWithBackoff(
        () => ai.models.generateContent(buildParams(modelName)),
        maxRetries
      );
      return { response, modelUsed: modelName };
    } catch (err: any) {
      lastError = err;
      const canFallback = i < models.length - 1 && isModelNotFoundError(err);
      if (canFallback) {
        console.warn(
          `[Gemini Fallback] Model "${modelName}" returned 404/unavailable; switching automatically to "${models[i + 1]}".`
        );
        continue;
      }
      throw err;
    }
  }

  throw lastError;
}

/**
 * Resilient JSON extractor for Gemini responses (handles markdown fences and stream truncation).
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

const QUESTION_RESPONSE_SCHEMA = {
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
          sourceUrl: { type: Type.STRING },
          brandSlug: { type: Type.STRING },
          needsManualVerification: { type: Type.BOOLEAN },
          verificationNote: { type: Type.STRING },
        },
        required: ['question', 'answer', 'hint', 'source', 'points'],
      },
    },
  },
  required: ['questions'],
};

export const twelverKnowledgeGenerator = {
  /**
   * Dual-Mode Twelver Shia & Specialty Question Generator:
   * - Mode 1 (Custom URLs Grounding): When custom URLs exist for the category, enables `tools: [{ googleSearch: {} }]`
   *   with `gemini-3.8-flash` (with automatic fallback) to extract verified questions/answers from those exact references and cite them in `source`.
   * - Mode 2 (Autonomous Twelver Libraries): When no custom URLs exist, locks religious/historical/doctrinal questions
   *   strictly to authentic Twelver Shia primary works (Al-Kafi, Bihar al-Anwar, Al-Mizan, Nahj al-Balagha, Al-Ghadir, etc.)
   *   requiring explicit Book + Volume/Chapter citation, and excludes opposing narrations.
   * - Secular/Cultural Specialty Categories (Logos, Sports, Maps, Science): 100% locked to the category specialty.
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
    const isSecularSpecialty =
      isLogoCat ||
      isSecularOrGeneralSkillCategory({
        name: cleanCategoryName,
        description: cleanCategoryDesc,
        group: cleanCategoryGroup,
      });

    const effectiveCategoryContext = cleanCategoryDesc
      ? `القسم: "${cleanCategoryName}" — الوصف: (${cleanCategoryDesc})${cleanCategoryGroup ? ` — التصنيف الرئيسي: (${cleanCategoryGroup})` : ''}`
      : `القسم: "${cleanCategoryName}" — التصنيف الرئيسي: (${cleanCategoryGroup || 'المسابقات الثقافية والإسلامية'})`;

    const activeApprovedSources = Array.isArray(approvedSources)
      ? approvedSources.filter((s) => s && s.isApproved === true && (isValidHttpUrl(s.url) || s.verifiedExcerpt))
      : [];

    if (activeApprovedSources.length === 0 && !allowTopicGroundedGeneration) {
      return {
        insufficientSource: true,
        message: 'لا توجد مصادر معتمدة ومفعلة مرتبطة بهذا القسم أو مختارة للتوليد.',
        questions: [],
      };
    }

    const customUrlSources = activeApprovedSources
      .filter((s) => isValidHttpUrl(s.url))
      .slice(0, 8);

    const corpusParts = activeApprovedSources
      .slice(0, 4)
      .map((src) => ({
        id: src.id || '',
        name: src.name,
        url: src.url || '',
        author: src.author || '',
        classification: src.classification || '',
        text: String(src.verifiedExcerpt || '').trim().substring(0, 10000),
      }))
      .filter((c) => c.text.length >= 60);

    const useGoogleSearchGrounding = customUrlSources.length > 0 && !isLogoCat;
    const groundingMode: GenerationGroundingMode = useGoogleSearchGrounding
      ? 'custom_urls'
      : isSecularSpecialty
        ? 'domain_specific'
        : 'autonomous_twelver';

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

    const customUrlsListText = customUrlSources
      .map(
        (s, idx) =>
          `${idx + 1}. ${s.name}${s.author ? ` (${s.author})` : ''} — الرابط: ${s.url}`
      )
      .join('\n');

    const sourcesBundleText = corpusParts
      .map(
        (c, idx) =>
          `=== نص مرجعي مقتبس (${idx + 1}) ===\nاسم المصدر: ${c.name}\nالمؤلف: ${c.author || 'غير محدد'}\nالرابط: ${c.url}\nالنص الموثق:\n${c.text}`
      )
      .join('\n\n');

    const logoRulesClause = isLogoCat
      ? `\nقواعد خاصة بقسم الشعارات والعلامات التجارية (إلزامية 100%):
- صُغ كل سؤال كسؤال تخمين شعار واضح بدون وصف يكشف الإجابة (مثال: "لمن يعود هذا الشعار العالمي؟" أو "ما اسم العلامة التجارية صاحبة هذا الرمز؟").
- اختر حصراً شركات وعلامات تجارية عالمية لها رمز بصري مجرد (Symbol-Only Icon) خالٍ من كتابة اسم الشركة في الشعار!
- اكتب في حقل brandSlug المعرف الدقيق للشركة في Simple Icons بالأحرف الإنجليزية الصغيرة فقط مثل: ${buildSymbolOnlyBrandsCatalogPrompt()}.
- اجعل حقل answer هو اسم العلامة التجارية بوضوح (مثال: "أودي (Audi)" أو "أبل (Apple)").
- اجعل خيارات الاختيار من متعدد (4 خيارات) أسماء علامات تجارية متقاربة في نفس المجال.`
      : '';

    const twelverBibliographyClause = isSecularSpecialty
      ? `قواعد التخصص المعرفي الدقيق (إلزامية 100%):
- التزم التزاماً صارماً بتخصص القسم "${cleanCategoryName}" دون إقحام أسئلة دينية أو مواضيع خارجة عن تخصص القسم.
- وثّق المعلومة بمصدر علمي أو تاريخي أو مؤسسي دقيق في حقل source.`
      : `المرجعية المذهبية والعلمية الإلزامية (المدرسة الشيعية الاثني عشرية):
- التزم حصراً وبشكل مطلق بأمهات الكتب والمصادر الشيعية الاثني عشرية المعتبرة، ومن أبرزها:
  * الحديث والسيرة: ${TWELVER_PRIMARY_LIBRARIES.hadithAndSirah.join('، ')}.
  * التاريخ والتفسير والعقائد: ${TWELVER_PRIMARY_LIBRARIES.historyTafsirAndCreed.join('، ')}.
- قاعدة التوثيق الإلزامية: يُمنع منعاً باتاً توليد أي سؤال ديني أو تاريخي أو عقائدي بدون ذكر **اسم الكتاب والجزء أو الباب** بوضوح في حقل source (مثال: "الكافي - ج ١ / كتاب الحجة" أو "بحار الأنوار - ج ٤٣" أو "الميزان في تفسير القرآن - ج ٥").
- يُستبعد تماماً أي رواية أو تفسير أو قول تاريخي يخالف مدرسة أهل البيت (عليهم السلام) أو يعتمد على مرويات مخالفة غير معتبرة عند الإمامية الاثني عشرية.`;

    const customUrlClause = useGoogleSearchGrounding
      ? `\nالوضع الأول (الاستناد إلى الروابط والمراجع المخصصة عبر بحث Google):
- استخدم أداة البحث في المواقع والروابط المعتمدة التالية لاستخراج المعلومات وصياغة الأسئلة والإجابات بدقة:
${customUrlsListText}
- وثّق اسم المصدر والرابط والصفحة/الباب في حقل source وحقل sourceUrl لكل سؤال.`
      : '';

    const systemInstruction = `أنت محرر علمي ومُعدّ أسئلة مسابقات تلفزيونية عربية رصينة ("مسابقة أبو الفواطم") متخصص حصراً في ${effectiveCategoryContext}.
${
  strictDomainLock
    ? `قفل الموضوع الصارم (Strict Domain Lock):
- التزم بنسبة 100% بموضوع القسم "${cleanCategoryName}" ووصفه ومجموعته.
- يُمنع منعاً باتاً كتابة أي سؤال خارج نطاق "${cleanCategoryName}" أو توليد أسئلة ثقافة عامة عشوائية.`
    : ''
}
${twelverBibliographyClause}${customUrlClause}
قواعد الصياغة وتدرج النقاط:
1. صُغ الأسئلة بلغة عربية فصحى واضحة ومباشرة ومناسبة للعرض التلفزيوني، مع إجابة صحيحة دقيقة ومختصرة.
2. قدّم لكل سؤال تلميحاً ذكياً (hint) لا يحرق الإجابة، وتوثيقاً دقيقاً في حقل source و volumePageOrHadith.
3. حدد قيمة points بدقة من القيم (20 أو 40 أو 60) فقط:
   - 20 نقطة (easy): معلومة أساسية ومباشرة في صلب "${cleanCategoryName}".
   - 40 نقطة (medium): معلومة متوسطة العمق داخل "${cleanCategoryName}".
   - 60 نقطة (hard): تفصيل دقيق ومعمّق للمختصين في "${cleanCategoryName}".
4. في أسئلة الاختيار من متعدد، أدرج 4 خيارات منطقية ومتقاربة في حقل options (من بينها الإجابة الصحيحة).${logoRulesClause}`;

    const prompt = `ولّد ${clampedCount} أسئلة متوازنة ودقيقة ومقفولة 100% على ${effectiveCategoryContext}.
${
  hasTierDist
    ? `التوزيع الإلزامي بالضبط: ${easyTarget} أسئلة بـ 20 نقطة (easy) + ${mediumTarget} أسئلة بـ 40 نقطة (medium) + ${hardTarget} أسئلة بـ 60 نقطة (hard).`
    : `مستوى الصعوبة المطلوب: ${difficulty} (استخدم 20 للسهل و40 للمتوسط و60 للصعب).`
}
أنماط الأسئلة المسموحة: ${Array.isArray(questionTypes) && questionTypes.length > 0 ? questionTypes.join('، ') : 'multiple_choice'}.
${letter ? `شرط الحرف: يجب أن تبدأ الإجابة بحرف (${letter}).` : ''}
${existingQuestions.length > 0 ? `\nأسئلة موجودة مسبقاً (يمنع تكرارها أو التشابه معها):\n- ${existingQuestions.slice(-70).join('\n- ')}` : ''}
${corpusParts.length > 0 ? `\nنصوص مراجع القسم المعتمدة للاستناد إليها:\n${sourcesBundleText}` : ''}`;

    let rawOutput = '';
    let groundingChunks: Array<{ uri: string; title: string }> = [];

    const executeRequest = async (withSearchTool: boolean, withStrictJsonSchema: boolean) => {
      const jsonInstructionSuffix = !withStrictJsonSchema
        ? `\n\nأخرج النتيجة بصيغة JSON صافية 100% فقط (بدون أي نصوص قبل أو بعد JSON) بالهيكل التالي:\n{"questions":[{"question":"...","answer":"...","hint":"...","source":"اسم الكتاب أو الموقع والجزء/الرابط","sourceUrl":"https://...","volumePageOrHadith":"الجزء/الباب/الصفحة","points":20,"difficulty":"easy","questionType":"multiple_choice","options":["...","...","...","..."]}]}`
        : '';

      const config: Record<string, any> = {
        systemInstruction: `${systemInstruction}${jsonInstructionSuffix}`,
      };

      if (withSearchTool) {
        config.tools = [{ googleSearch: {} }];
      }
      if (withStrictJsonSchema) {
        config.responseMimeType = 'application/json';
        config.responseSchema = QUESTION_RESPONSE_SCHEMA;
      }

      const { response } = await generateContentWithModelFallback(ai, (model) => ({
        model,
        contents: prompt,
        config,
      }));
      return response;
    };

    try {
      let response;
      if (useGoogleSearchGrounding) {
        try {
          response = await executeRequest(true, true);
        } catch (firstErr: any) {
          if (isToolWithSchemaUnsupportedError(firstErr)) {
            response = await executeRequest(true, false);
          } else {
            throw firstErr;
          }
        }
      } else {
        response = await executeRequest(false, true);
      }

      rawOutput = (response.text || '').trim();
      const rawChunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks;
      if (Array.isArray(rawChunks)) {
        groundingChunks = rawChunks
          .map((ch: any) => ({
            uri: String(ch?.web?.uri || '').trim(),
            title: String(ch?.web?.title || '').trim(),
          }))
          .filter((ch) => isValidHttpUrl(ch.uri));
      }
    } catch (err: any) {
      throw new Error(formatGeminiEngineError(err));
    }

    const parsedPayload = safeParseQuestionsJson(rawOutput);
    const rawList = parsedPayload.questions;

    if (!rawList || rawList.length === 0) {
      if (parsedPayload.insufficientSource) {
        return {
          insufficientSource: true,
          groundingMode,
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

    for (let idx = 0; idx < rawList.length; idx++) {
      const rawQ = rawList[idx];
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
      let finalSourceName =
        rawSource ||
        (isSecularSpecialty
          ? `مصادر تخصص ${cleanCategoryName}`
          : `المصادر الشيعية الاثني عشرية المعتمدة — ${cleanCategoryName}`);
      let finalSourceUrl = isValidHttpUrl(rawQ.sourceUrl) ? String(rawQ.sourceUrl).trim() : '';
      let finalSourceId = '';

      if (customUrlSources.length > 0) {
        const matchedCustom =
          customUrlSources.find(
            (s) =>
              s.name.trim().toLowerCase() === rawSource.toLowerCase() ||
              (finalSourceUrl && s.url && finalSourceUrl.includes(s.url))
          ) || customUrlSources[idx % customUrlSources.length];

        if (matchedCustom) {
          finalSourceId = matchedCustom.id;
          if (!finalSourceUrl && matchedCustom.url) {
            finalSourceUrl = matchedCustom.url;
          }
          if (!rawSource) {
            finalSourceName = `${matchedCustom.name} (${matchedCustom.url})`;
          }
        }
      }

      if (!finalSourceUrl && groundingChunks.length > 0) {
        finalSourceUrl = groundingChunks[idx % groundingChunks.length].uri;
      }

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

      const vol =
        String(rawQ.volumePageOrHadith || '').trim() ||
        (finalSourceUrl ? finalSourceUrl : `تخصص: ${cleanCategoryName}`);
      const excerpt =
        String(rawQ.originalExcerpt || '').trim() ||
        String(rawQ.hint || '').trim() ||
        `توثيق معرفي في قسم «${cleanCategoryName}»`;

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
        groundingMode,
        message:
          parsedPayload.insufficientReason ||
          `تعذر توليد أسئلة جديدة غير مكررة لقسم «${cleanCategoryName}».`,
        questions: [],
      };
    }

    const groundingUrlsUsed = Array.from(
      new Set([
        ...customUrlSources.map((s) => s.url).filter(Boolean),
        ...groundingChunks.map((c) => c.uri).filter(Boolean),
      ])
    ) as string[];

    return {
      insufficientSource: Boolean(parsedPayload.insufficientSource),
      message: parsedPayload.insufficientReason || '',
      groundingMode,
      groundingUrlsUsed,
      questions: validQuestions,
    };
  },

  /**
   * Category-Level Balanced Generator (9 questions: 3×20 + 3×40 + 3×60).
   * Automatically links both category-specific custom URLs and global approved URLs,
   * or engages Autonomous Twelver Primary Library Mode when no custom URLs apply.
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
    const apiKey = resolveGeminiApiKey();
    if (!apiKey) return validateAndFixOptions([], answer, otherAnswers);
    try {
      const ai = new GoogleGenAI({ apiKey });
      const { response } = await generateContentWithModelFallback(ai, (model) => ({
        model,
        contents: `أنت محرر مسابقات ثقافية عربية رصينة. للسؤال التالي وإجابته الصحيحة، أنشئ خيارين خاطئين منطقيين ومتقاربين باللغة العربية الفصحى، وأعد مصفوفة JSON من 3 نصوص (الإجابة الصحيحة + الخياران الخاطئان).\nالسؤال: "${question}"\nالإجابة الصحيحة: "${answer}"`,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
        },
      }));
      const cleaned = (response.text || '[]')
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/```\s*$/i, '')
        .trim();
      const parsed = JSON.parse(cleaned);
      return validateAndFixOptions(Array.isArray(parsed) ? parsed.map(String) : [], answer, otherAnswers);
    } catch {
      return validateAndFixOptions([], answer, otherAnswers);
    }
  },

  async generateHint(question: string, answer: string, sourceExcerpt?: string): Promise<string> {
    const apiKey = resolveGeminiApiKey();
    if (!apiKey) return 'تأمل في سياق السؤال والشخصيات المرتبطة به.';
    try {
      const ai = new GoogleGenAI({ apiKey });
      const { response } = await generateContentWithModelFallback(ai, (model) => ({
        model,
        contents: `أنشئ تلميحاً عربياً موجزاً (سطر واحد، أقل من 15 كلمة) يساعد المتسابق على تذكر الإجابة دون ذكر الإجابة أو جذرها صراحة.\nالسؤال: "${question}"\nالإجابة: "${answer}"${sourceExcerpt ? `\nالمقتبس المعتمد: "${sourceExcerpt}"` : ''}`,
      }));
      return (response.text || '').trim() || 'استحضر السياق المعرفي والمصدر المعتمد للسؤال.';
    } catch {
      return 'تأمل في كلمات السؤال للوصول إلى الإجابة الصحيحة.';
    }
  },

  async rephraseText(text: string, type: 'question' | 'answer'): Promise<string> {
    const apiKey = resolveGeminiApiKey();
    if (!apiKey) return text;
    try {
      const ai = new GoogleGenAI({ apiKey });
      const prompt =
        type === 'question'
          ? `أعد صياغة هذا السؤال بأسلوب عربي فصيح واضح وجذاب لمسابقة ثقافية تلفزيونية مع الحفاظ التام على المعنى العلمي والمصدرية وفق مدرسة أهل البيت (ع):\n"${text}"`
          : `أعد صياغة هذه الإجابة بعبارة علمية عربية دقيقة وموجزة:\n"${text}"`;
      const { response } = await generateContentWithModelFallback(ai, (model) => ({
        model,
        contents: prompt,
      }));
      return (response.text || '').trim() || text;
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
    const ai = getDirectGeminiClient();
    const { response } = await generateContentWithModelFallback(ai, (model) => ({
      model,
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
    }));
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
      const { response: resp } = await generateContentWithModelFallback(
        ai,
        (model) => ({
          model,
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
        }),
        { maxRetries: 1 }
      );
      const prompt = (resp.text || '').replace(/\s+/g, ' ').replace(/^["']|["']$/g, '').trim();
      return prompt.length >= 25 ? prompt : null;
    } catch {
      return null;
    }
  },
};
