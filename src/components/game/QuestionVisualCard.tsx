import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Category, Question } from '../../types';
import {
  resolveQuestionVisual,
  svgMarkupToDataUrl,
} from '../../services/brandLogoService';

interface QuestionVisualCardProps {
  question: Pick<Question, 'id' | 'text' | 'answer' | 'imageUrl' | 'logoSvg' | 'brandSlug'>;
  category?: Pick<Category, 'id' | 'name' | 'description' | 'group' | 'imageMode' | 'imagesEnabled'>;
  isTvBroadcastMode?: boolean;
  /** Called if all visual sources fail to load so the game engine can seamlessly swap in a valid visual question */
  onVisualUnrecoverable?: () => void;
  /** Compact variant for admin preview cards */
  compact?: boolean;
}

export const QuestionVisualCard: React.FC<QuestionVisualCardProps> = ({
  question,
  category,
  isTvBroadcastMode = false,
  onVisualUnrecoverable,
  compact = false,
}) => {
  const resolved = useMemo(
    () => resolveQuestionVisual(question, category),
    [
      question.id,
      question.text,
      question.answer,
      question.imageUrl,
      question.logoSvg,
      question.brandSlug,
      category?.id,
      category?.name,
      category?.description,
      category?.group,
      category?.imageMode,
      category?.imagesEnabled,
    ]
  );

  // Ordered candidate src chain so broken external URLs seamlessly degrade to mirror CDN -> local SVG
  const srcCandidates = useMemo(() => {
    const list: string[] = [];
    const inlineDataUrl = resolved.inlineSvg ? svgMarkupToDataUrl(resolved.inlineSvg) : '';

    const pushIfAllowed = (url: string) => {
      if (!url) return;
      if (/pollinations\.ai|image\.pollinations|free limit/i.test(url)) return;
      if (!list.includes(url)) list.push(url);
    };

    if (resolved.preferInlineSvg && inlineDataUrl) {
      pushIfAllowed(inlineDataUrl);
    }
    pushIfAllowed(resolved.primaryImageUrl);
    pushIfAllowed(resolved.secondaryImageUrl);
    pushIfAllowed(inlineDataUrl);
    return list;
  }, [
    resolved.preferInlineSvg,
    resolved.inlineSvg,
    resolved.primaryImageUrl,
    resolved.secondaryImageUrl,
  ]);

  const [candidateIdx, setCandidateIdx] = useState(0);
  const [exhausted, setExhausted] = useState(false);
  const notifiedIdRef = useRef<string>('');

  // Reset candidate pointer whenever question or candidate list changes
  useEffect(() => {
    setCandidateIdx(0);
    setExhausted(false);
    notifiedIdRef.current = '';
  }, [question.id, srcCandidates.join('|')]);

  useEffect(() => {
    // Only auto-replace unrecoverable questions when the category REQUIRES visuals (logos/images).
    // For standard text questions, simply hide the broken image frame silently.
    if (
      exhausted &&
      (resolved.isVisualRequired || resolved.isLogoCategory) &&
      onVisualUnrecoverable &&
      notifiedIdRef.current !== question.id
    ) {
      notifiedIdRef.current = question.id;
      onVisualUnrecoverable();
    }
  }, [exhausted, onVisualUnrecoverable, question.id, resolved.isLogoCategory, resolved.isVisualRequired]);

  if (!resolved.hasVisual || exhausted || srcCandidates.length === 0) {
    return null;
  }

  const activeSrc = srcCandidates[candidateIdx] || '';
  if (!activeSrc) return null;

  const handleImageError = () => {
    if (candidateIdx + 1 < srcCandidates.length) {
      setCandidateIdx((prev) => prev + 1);
    } else {
      setExhausted(true);
    }
  };

  if (compact) {
    return (
      <div className="bg-white/95 p-3 rounded-xl border border-[#E6DFD1] shadow-sm flex items-center justify-center w-24 h-20 shrink-0 overflow-hidden">
        <img
          src={activeSrc}
          alt="معاينة شعار السؤال"
          loading="lazy"
          decoding="async"
          onError={handleImageError}
          className={`max-w-full max-h-full select-none ${
            resolved.cropBottomWordmark ? 'w-full h-full object-cover object-top scale-110' : 'object-contain'
          }`}
        />
      </div>
    );
  }

  // Crisp, high-contrast symbol-only display card above the question prompt (TV + Mobile optimized)
  if (resolved.isLogoCategory) {
    return (
      <div
        className={`bg-white/95 rounded-2xl shadow-lg border-2 flex items-center justify-center mx-auto w-full overflow-hidden ${
          isTvBroadcastMode
            ? 'max-w-sm sm:max-w-md p-7 sm:p-9 min-h-[190px] sm:min-h-[240px] border-[#F4D98E]'
            : 'max-w-xs sm:max-w-sm p-6 sm:p-7 min-h-[160px] sm:min-h-[200px] border-[#C9A24D]/45'
        }`}
      >
        {resolved.cropBottomWordmark ? (
          <div
            className={`w-full overflow-hidden flex items-start justify-center rounded-xl ${
              isTvBroadcastMode ? 'h-44 sm:h-52' : 'h-32 sm:h-40'
            }`}
          >
            <img
              src={activeSrc}
              alt="رمز العلامة التجارية"
              loading="eager"
              decoding="async"
              onError={handleImageError}
              className="w-full h-[126%] object-contain object-top select-none pointer-events-none"
            />
          </div>
        ) : (
          <img
            src={activeSrc}
            alt="شعار العلامة التجارية"
            loading="eager"
            decoding="async"
            onError={handleImageError}
            className={`w-full object-contain select-none pointer-events-none ${
              isTvBroadcastMode ? 'max-h-48 sm:max-h-56' : 'max-h-36 sm:max-h-44'
            }`}
          />
        )}
      </div>
    );
  }

  // General explicitly-attached photo question card (never renders on pure text questions)
  return (
    <div className="bg-white/95 p-3 sm:p-4 rounded-2xl shadow-lg border border-[#C9A24D]/35 flex items-center justify-center mx-auto w-full max-w-md sm:max-w-xl overflow-hidden">
      <img
        src={activeSrc}
        alt="صورة السؤال"
        loading="eager"
        decoding="async"
        onError={handleImageError}
        className="w-full max-h-64 sm:max-h-80 object-contain rounded-xl select-none"
      />
    </div>
  );
};
