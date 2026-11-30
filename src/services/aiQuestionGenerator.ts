import { ApprovedSource, Category, QuestionDifficulty, QuestionType, ScoringSettings } from '../types';
import { getAdminAuthHeaders } from '../lib/adminAuthHeaders';

export interface GeneratedGroundedQuestion {
  categoryId?: string;
  text: string;
  questionType: QuestionType;
  answer: string;
  options?: string[];
  difficulty: QuestionDifficulty;
  points: number;
  imageUrl?: string;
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

/**
 * Resilient JSON extractor for question generation responses:
 * 1) Strips markdown fences (```json ... ```) and stray prose outside JSON boundaries.
 * 2) Parses complete JSON object/array payloads when valid.
 * 3) If truncated mid-response, extracts every complete `{ ... }` question object cleanly.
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
    // Fall through to character-level object recovery for truncated outputs
  }

  const arrayStartAnchor = cleaned.indexOf('"questions"');
  let scanSource = cleaned;
  if (arrayStartAnchor !== -1) {
    const bracketPos = cleaned.indexOf('[', arrayStartAnchor);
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
            if (obj && typeof obj === 'object' && obj.text && obj.answer) {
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

function normalizeQuestionRecords(
  rawList: any[],
  params: {
    categoryId?: string;
    categoryName: string;
    difficulty: QuestionDifficulty;
    scoringSettings?: ScoringSettings;
    autoApproveVerifiedAI?: boolean;
    existingQuestions?: string[];
  }
): GeneratedGroundedQuestion[] {
  const pointByDiff: Record<string, number> = {
    easy: Number(params.scoringSettings?.easyPoints) || 20,
    medium: Number(params.scoringSettings?.mediumPoints) || 40,
    hard: Number(params.scoringSettings?.hardPoints) || 60,
    expert: Number(params.scoringSettings?.expertPoints) || 80,
  };

  const existingSet = new Set(
    (params.existingQuestions || []).map((q) => String(q || '').trim().toLowerCase()).filter(Boolean)
  );
  const valid: GeneratedGroundedQuestion[] = [];

  for (const rawQ of rawList) {
    if (!rawQ || typeof rawQ !== 'object') continue;
    const text = String(rawQ.text || '').trim();
    const answer = String(rawQ.answer || '').trim();
    if (!text || !answer) continue;
    if (existingSet.has(text.toLowerCase())) continue;

    const diffRaw = String(rawQ.difficulty || params.difficulty || 'medium').toLowerCase();
    const diff: QuestionDifficulty =
      diffRaw === 'easy' || diffRaw === 'medium' || diffRaw === 'hard' || diffRaw === 'expert'
        ? diffRaw
        : params.difficulty;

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

    const vol = String(rawQ.volumePageOrHadith || '').trim() || `تخصص: ${params.categoryName}`;
    const excerpt =
      String(rawQ.originalExcerpt || '').trim() ||
      vol ||
      `توثيق موضوعي في قسم «${params.categoryName}»`;
    const srcName = String(rawQ.sourceName || '').trim() || `مراجع قسم ${params.categoryName}`;
    const needsManual = Boolean(rawQ.needsManualVerification);
    const reviewStatus: GeneratedGroundedQuestion['reviewStatus'] =
      params.autoApproveVerifiedAI !== false && !needsManual ? 'approved' : 'pending';

    existingSet.add(text.toLowerCase());
    valid.push({
      categoryId: params.categoryId || undefined,
      text,
      questionType: qType,
      answer,
      options: cleanOptions,
      difficulty: diff,
      points: pointByDiff[diff] || 40,
      imageUrl: '',
      source: srcName,
      sourceName: srcName,
      sourceUrl: String(rawQ.sourceUrl || '').trim(),
      sourceId: rawQ.sourceId ? String(rawQ.sourceId) : undefined,
      volumePageOrHadith: vol,
      originalExcerpt: excerpt,
      hint: String(rawQ.hint || '').trim(),
      needsManualVerification: needsManual,
      verificationNote: String(rawQ.verificationNote || '').trim(),
      reviewStatus,
    });
  }

  return valid;
}

export async function generateGroundedQuestionsBatch(params: {
  categoryId?: string;
  categoryName: string;
  categoryDescription?: string;
  categoryGroup?: string;
  approvedSources: ApprovedSource[];
  difficulty: QuestionDifficulty;
  questionTypes: QuestionType[];
  count: number;
  existingQuestions?: string[];
  letter?: string;
  scoringSettings?: ScoringSettings;
  autoApproveVerifiedAI?: boolean;
  strictDomainLock?: boolean;
  allowTopicGroundedGeneration?: boolean;
  tierDistribution?: TierDistribution;
}): Promise<GenerateGroundedResult> {
  const headers = await getAdminAuthHeaders({ 'Content-Type': 'application/json' });
  const res = await fetch('/api/ai/generate-questions', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      strictDomainLock: true,
      ...params,
    }),
  });

  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const rawBody = await res.text();
  const looksLikeHtml =
    contentType.includes('text/html') ||
    rawBody.trim().startsWith('<!') ||
    rawBody.trim().toLowerCase().startsWith('<html');

  if (looksLikeHtml) {
    throw new Error(
      'خادم التوليد (/api/ai/generate-questions) غير متاح في هذه البيئة. يرجى التأكد من تشغيل الخادم الكامل.'
    );
  }

  let data: any = null;
  try {
    data = rawBody ? JSON.parse(rawBody) : {};
  } catch {
    const recovered = safeParseQuestionsJson(rawBody);
    if (recovered.questions.length > 0 && res.ok) {
      return {
        insufficientSource: recovered.insufficientSource,
        message: recovered.insufficientReason,
        questions: normalizeQuestionRecords(recovered.questions, {
          categoryId: params.categoryId,
          categoryName: params.categoryName,
          difficulty: params.difficulty,
          scoringSettings: params.scoringSettings,
          autoApproveVerifiedAI: params.autoApproveVerifiedAI,
          existingQuestions: params.existingQuestions,
        }),
      };
    }
    data = null;
  }

  if (!res.ok) {
    if (res.status === 401) {
      throw new Error(
        data?.error ||
          'انتهت صلاحية جلسة الإدارة على الخادم. يرجى تسجيل الخروج ثم إعادة الدخول لتجديد التصريح.'
      );
    }
    const primaryMsg = data?.error || `تعذر توليد الأسئلة من الخادم (HTTP ${res.status}).`;
    const detail =
      data?.details && !String(primaryMsg).includes(String(data.details))
        ? ` — التفاصيل: ${String(data.details).slice(0, 180)}`
        : !data && rawBody
          ? ` — استجابة الخادم: ${rawBody.slice(0, 140)}`
          : '';
    throw new Error(`${primaryMsg}${detail}`);
  }

  if (!data || typeof data !== 'object') {
    throw new Error('تعذر تحليل استجابة خادم التوليد.');
  }

  return {
    insufficientSource: Boolean(data.insufficientSource),
    message: data.message || '',
    questions: Array.isArray(data.questions) ? data.questions : [],
  };
}

/**
 * Strict Domain-Locked generator bound directly to a single category (name + description + group).
 * Requests focused 9-question batches (3×20 + 3×40 + 3×60) from the server-side Gemini endpoint.
 */
export async function generateFocusedCategoryQuestions(params: {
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

  return generateGroundedQuestionsBatch({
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
}
