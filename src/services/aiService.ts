import { ApprovedSource, Category, QuestionDifficulty, QuestionType, ScoringSettings } from '../types';
import {
  geminiQuestionEngine,
  GenerateGroundedResult,
  GeneratedGroundedQuestion,
  TierDistribution,
} from './geminiQuestionEngine';

export type { GenerateGroundedResult, GeneratedGroundedQuestion, TierDistribution };

export interface SourceVerifyResult {
  ok: boolean;
  statusCode?: number;
  title?: string;
  textLength: number;
  preview: string;
  extractedText: string;
  message: string;
}

/**
 * Unified Client-Side AI Service facade delegating 100% of Gemini operations
 * directly to the centralized `geminiQuestionEngine` (zero `/api/*` server dependencies).
 */
export const aiService = {
  async verifySourceContent(url: string): Promise<SourceVerifyResult> {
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
        message:
          'تم التحقق من صيغة الرابط بنجاح. في وضع التطبيق السحابي المباشر (SPA) يُنصح بلصق المقتبس النصي الموثق في حقل «النص الموثق» أدناه للاستناد إليه مباشرة.',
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

  async generateGroundedQuestions(params: {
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
    return geminiQuestionEngine.generateQuestions(params);
  },

  async generateQuestionsForCategory(params: {
    category: Pick<Category, 'id' | 'name' | 'description' | 'group' | 'linkedSourceIds' | 'allowedQuestionTypes'>;
    approvedSources?: ApprovedSource[];
    scoringSettings?: ScoringSettings;
    tierDistribution?: TierDistribution;
    existingQuestions?: string[];
    autoApproveVerifiedAI?: boolean;
  }): Promise<GenerateGroundedResult> {
    return geminiQuestionEngine.generateForCategory(params);
  },

  async generateOptions(question: string, answer: string, otherAnswers: string[] = []): Promise<string[]> {
    try {
      const rawOptions = await geminiQuestionEngine.generateOptions(question, answer);
      return validateAndFixOptions(rawOptions, answer, otherAnswers);
    } catch {
      return validateAndFixOptions([], answer, otherAnswers);
    }
  },

  async generateHint(question: string, answer: string, sourceExcerpt?: string): Promise<string> {
    try {
      return await geminiQuestionEngine.generateHint(question, answer, sourceExcerpt);
    } catch {
      return 'تأمل في كلمات السؤال للوصول إلى الإجابة الصحيحة.';
    }
  },

  async rephraseText(text: string, type: 'question' | 'answer'): Promise<string> {
    try {
      return await geminiQuestionEngine.rephraseText(text, type);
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
    return geminiQuestionEngine.parseBulkQuestions(params);
  },
};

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
    if (list.length >= 3) break;
    const h = normalizeSimple(cand);
    if (!seen.has(h) && h !== answerHash) {
      seen.add(h);
      list.push(cand);
    }
  }

  return list.slice(0, 4).sort(() => 0.5 - Math.random());
}
