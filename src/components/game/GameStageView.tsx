import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Clock,
  Pause,
  Play,
  Lightbulb,
  CheckCircle2,
  XCircle,
  SkipForward,
  BookOpen,
  ExternalLink,
  Sparkles,
  QrCode,
  Copy,
  Check,
  ArrowRight,
  ArrowLeft,
  Flag,
  Loader2,
  Users,
  Lock,
  AlertTriangle,
  Timer,
  RefreshCw,
  Zap,
  Repeat2,
  Clock3,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import {
  ActiveQuestionTimerState,
  BoardPointTier,
  BoardSlot,
  Category,
  CompetitionConfig,
  GameSession,
  Question,
  QuestionDifficulty,
  ScoringSettings,
} from '../../types';
import { DIFFICULTY_LABELS, QUESTION_TYPE_LABELS } from '../../constants';
import { twelverKnowledgeGenerator } from '../../services/twelverKnowledgeGenerator';
import { BrandIcon } from '../ui/BrandIcon';
import { BoundedVideoClipPlayer } from './BoundedVideoClipPlayer';
import { areVideoClipsApproved } from '../../services/videoService';
import { computeEffectiveTimerSnapshot, timeSyncService } from '../../services/timeSyncService';
import { SoundEffectType } from '../../services/soundService';
import { getBespokeCategoryImage, resolveCategoryImage } from '../../lib/assets';
import { spawnTapRipple } from '../../lib/ripple';
import {
  drawThreeThirteenBoard,
  questionHistoryService,
  THREE_THIRTEEN_MAX_CATEGORIES,
  THREE_THIRTEEN_TIERS,
  THREE_THIRTEEN_TOTAL_CARDS,
} from '../../services/questionHistoryService';
import { resolveQuestionVisual } from '../../services/brandLogoService';
import { QuestionVisualCard } from './QuestionVisualCard';

interface GameStageViewProps {
  session: GameSession;
  sessionId: string | null;
  competitionConfig: CompetitionConfig;
  scoringSettings: ScoringSettings;
  reactions: { id?: string; emoji?: string; comment?: string; senderName?: string }[];
  onSelectQuestion: (categoryId: string, questionId: string) => void;
  onBackToBoard: () => void;
  onSwitchTurn: (teamId: string) => void;
  onUpdateActiveQuestionState: (nextState: ActiveQuestionTimerState) => void;
  onToggleArmDoublePoints: () => void;
  onSwapQuestion: () => Promise<{ swapped: boolean; message?: string }>;
  onAutoReplaceBrokenVisualQuestion?: () => void;
  onAddExtraTime: () => Promise<void> | void;
  onRecordWrongAttempt: (params: {
    categoryId: string;
    questionId: string;
    teamId: string;
    phase: 'first' | 'second';
  }) => Promise<void>;
  onExpireQuestion: (categoryId: string, questionId: string) => Promise<void>;
  onJudgeQuestion: (params: {
    categoryId: string;
    questionId: string;
    outcome: 'correct' | 'wrong' | 'skip';
    targetTeamId: string;
    stayOnReveal?: boolean;
  }) => Promise<void>;
  onFinishCompetition: () => void;
  onReturnHome: () => void;
  isTvBroadcastMode?: boolean;
  onToggleTvBroadcastMode?: () => void;
  playSound?: (type: SoundEffectType) => void;
}

export const GameStageView: React.FC<GameStageViewProps> = ({
  session,
  sessionId,
  competitionConfig,
  scoringSettings,
  reactions,
  onSelectQuestion,
  onBackToBoard,
  onSwitchTurn,
  onUpdateActiveQuestionState,
  onToggleArmDoublePoints,
  onSwapQuestion,
  onAutoReplaceBrokenVisualQuestion,
  onAddExtraTime,
  onRecordWrongAttempt,
  onExpireQuestion,
  onJudgeQuestion,
  onFinishCompetition,
  onReturnHome,
  isTvBroadcastMode = false,
  playSound,
}) => {
  const boardTurnTeam = session.teams.find((t) => t.id === session.currentTurn) || session.teams[0];

  const selectedCategory: Category | undefined = useMemo(
    () => session.categories.find((c) => c.id === session.selectedCategoryId),
    [session.categories, session.selectedCategoryId]
  );

  const selectedQuestion: Question | undefined = useMemo(
    () => selectedCategory?.questions.find((q) => q.id === session.selectedQuestionId),
    [selectedCategory, session.selectedQuestionId]
  );

  const activeQState = useMemo(() => {
    if (!selectedQuestion || !selectedCategory) return null;
    if (
      session.activeQuestionState &&
      session.activeQuestionState.questionId === selectedQuestion.id &&
      session.activeQuestionState.categoryId === selectedCategory.id
    ) {
      return session.activeQuestionState;
    }
    return null;
  }, [selectedQuestion, selectedCategory, session.activeQuestionState]);

  const [syncedNowMs, setSyncedNowMs] = useState<number>(() => timeSyncService.getSyncedNowMs());
  const [selectedOption, setSelectedOption] = useState<string | null>(null);
  const [answerRevealed, setAnswerRevealed] = useState(false);
  const [hintText, setHintText] = useState<string | null>(null);
  const [loadingHint, setLoadingHint] = useState(false);
  const [showSpectatorQr, setShowSpectatorQr] = useState(false);
  const [copiedSpectatorLink, setCopiedSpectatorLink] = useState(false);
  const [statusFeedback, setStatusFeedback] = useState<string | null>(null);
  const [swappingQuestion, setSwappingQuestion] = useState(false);

  const lastTickSecondRef = useRef<number>(-1);
  const transferSentKeyRef = useRef<string>('');
  const expireSentKeyRef = useRef<string>('');
  const legacyInitKeyRef = useRef<string>('');
  const submittingRef = useRef<boolean>(false);
  const lastActionTapRef = useRef<number>(0);
  const autoReturnTimeoutRef = useRef<number | null>(null);

  const canAcceptTap = (minGapMs = 320): boolean => {
    const now = Date.now();
    if (now - lastActionTapRef.current < minGapMs) return false;
    lastActionTapRef.current = now;
    return true;
  };

  const handleDebouncedSelectQuestion = (categoryId: string, questionId: string) => {
    if (!canAcceptTap(350)) return;
    playSound?.('click');
    onSelectQuestion(categoryId, questionId);
  };

  // Reset local stage state cleanly ONLY when selected question changes
  useEffect(() => {
    if (autoReturnTimeoutRef.current) {
      window.clearTimeout(autoReturnTimeoutRef.current);
      autoReturnTimeoutRef.current = null;
    }
    setSelectedOption(null);
    setHintText(selectedQuestion?.hint || null);
    setStatusFeedback(
      activeQState?.swappedFromQuestionId
        ? 'تم تبديل السؤال بنجاح بسؤال جديد غير مكرر من بنك القسم وإعادة ضبط المؤقت!'
        : null
    );
    lastTickSecondRef.current = -1;
    submittingRef.current = false;
    transferSentKeyRef.current = '';
    expireSentKeyRef.current = '';

    if (selectedQuestion && selectedCategory) {
      const slotKey = `${selectedCategory.id}:${selectedQuestion.id}`;
      const alreadyOccupied = session.occupiedSlots.includes(slotKey);
      const stateResolved =
        activeQState?.phase === 'resolved' || activeQState?.phase === 'expired';
      setAnswerRevealed(alreadyOccupied || stateResolved);
      if (!alreadyOccupied && !stateResolved) {
        playSound?.('reveal');
        timeSyncService.syncServerClock().catch(() => {});

        if (!activeQState && legacyInitKeyRef.current !== slotKey) {
          legacyInitKeyRef.current = slotKey;
          const now = timeSyncService.getSyncedNowMs();
          const primaryTeam =
            session.teams.find((t) => t.id === session.currentTurn) || session.teams[0];
          const secondaryTeam =
            session.teams.find((t) => t.id !== primaryTeam?.id) || session.teams[1] || primaryTeam;
          if (primaryTeam && secondaryTeam) {
            onUpdateActiveQuestionState({
              categoryId: selectedCategory.id,
              questionId: selectedQuestion.id,
              primaryTeamId: primaryTeam.id,
              secondaryTeamId: secondaryTeam.id,
              answeringTeamId: primaryTeam.id,
              phase: 'first',
              phase1DurationSec: 60,
              phase2DurationSec: 30,
              questionOpenedAtServerMs: now,
              phaseStartedAtServerMs: now,
              phaseEndsAtServerMs: now + 60_000,
              isPaused: false,
              pausedRemainingMs: null,
              phase1Attempted: false,
              phase2Attempted: false,
              resolvedTeamId: null,
              resolvedOutcome: null,
              transferReason: null,
            });
          }
        }
      }
    } else {
      setAnswerRevealed(false);
    }
  }, [selectedQuestion?.id, selectedCategory?.id]);

  // Authoritative 200ms timer heartbeat computed strictly from server-synced timestamps
  useEffect(() => {
    if (!selectedQuestion || !selectedCategory || !activeQState) return;
    if (activeQState.phase === 'resolved' || activeQState.phase === 'expired') return;

    const tick = () => {
      const now = timeSyncService.getSyncedNowMs();
      setSyncedNowMs(now);

      const snap = computeEffectiveTimerSnapshot(activeQState, now);
      if (!snap) return;

      const qKey = `${selectedCategory.id}:${selectedQuestion.id}`;

      // Beep on last 10 seconds
      if (
        (snap.phase === 'first' || snap.phase === 'second') &&
        !activeQState.isPaused &&
        snap.remainingSec > 0 &&
        snap.remainingSec <= 10 &&
        lastTickSecondRef.current !== snap.remainingSec
      ) {
        lastTickSecondRef.current = snap.remainingSec;
        playSound?.('tick');
      }

      // Automatic Phase 1 (60s) -> Phase 2 (30s) transition without host intervention
      if (snap.autoTransitionedToSecond && transferSentKeyRef.current !== qKey) {
        transferSentKeyRef.current = qKey;
        lastTickSecondRef.current = -1;
        setSelectedOption(null);
        playSound?.('turnTransfer');
        onUpdateActiveQuestionState({
          ...activeQState,
          phase: 'second',
          answeringTeamId: activeQState.secondaryTeamId,
          phaseStartedAtServerMs: snap.newPhaseStartedAt || activeQState.phaseEndsAtServerMs,
          phaseEndsAtServerMs:
            snap.newPhaseEndsAt || activeQState.phaseEndsAtServerMs + activeQState.phase2DurationSec * 1000,
          isPaused: false,
          pausedRemainingMs: null,
          transferReason: 'timeout',
        });
      }

      // Automatic Phase 2 (30s) Expiration -> Close question & advance
      if (snap.autoExpiredAll && expireSentKeyRef.current !== qKey) {
        expireSentKeyRef.current = qKey;
        submittingRef.current = true;
        playSound?.('timeout');
        if (competitionConfig.showAnswerAfterTimeout) {
          setAnswerRevealed(true);
        }
        onExpireQuestion(selectedCategory.id, selectedQuestion.id);
        autoReturnTimeoutRef.current = window.setTimeout(() => {
          onBackToBoard();
        }, 3200);
      }
    };

    tick();
    const intervalId = window.setInterval(tick, 200);
    return () => window.clearInterval(intervalId);
  }, [
    selectedQuestion?.id,
    selectedCategory?.id,
    activeQState,
    competitionConfig.showAnswerAfterTimeout,
    onUpdateActiveQuestionState,
    onExpireQuestion,
    onBackToBoard,
    playSound,
  ]);

  useEffect(() => {
    return () => {
      if (autoReturnTimeoutRef.current) {
        window.clearTimeout(autoReturnTimeoutRef.current);
      }
    };
  }, []);

  const timerSnapshot = useMemo(() => {
    if (!activeQState) return null;
    return computeEffectiveTimerSnapshot(activeQState, syncedNowMs);
  }, [activeQState, syncedNowMs]);

  const slotKey = selectedCategory && selectedQuestion ? `${selectedCategory.id}:${selectedQuestion.id}` : '';
  const isSlotOccupied = Boolean(slotKey && session.occupiedSlots.includes(slotKey));

  const currentPhase = timerSnapshot?.phase || activeQState?.phase || 'first';
  const isResolved = currentPhase === 'resolved' || isSlotOccupied;
  const isExpired = currentPhase === 'expired';
  const isQuestionLocked = isResolved || isExpired;

  const primaryTeam =
    session.teams.find((t) => t.id === (activeQState?.primaryTeamId || boardTurnTeam?.id)) || boardTurnTeam;
  const secondaryTeam =
    session.teams.find(
      (t) => t.id === (activeQState?.secondaryTeamId || '') && t.id !== primaryTeam?.id
    ) ||
    session.teams.find((t) => t.id !== primaryTeam?.id) ||
    primaryTeam;

  const answeringTeam =
    currentPhase === 'second' || currentPhase === 'expired'
      ? secondaryTeam
      : session.teams.find((t) => t.id === (timerSnapshot?.answeringTeamId || activeQState?.answeringTeamId)) ||
        primaryTeam;

  const phaseTotalSec =
    currentPhase === 'second'
      ? activeQState?.phase2DurationSec || 30
      : activeQState?.phase1DurationSec || 60;

  const timeLeft = timerSnapshot ? timerSnapshot.remainingSec : phaseTotalSec;
  const timerPct =
    isExpired || isResolved
      ? 0
      : Math.max(0, Math.min(100, (timeLeft / Math.max(1, phaseTotalSec)) * 100));

  // 6-Category × 6-Question (36 Questions) Board Matrix
  const resolvedBoard = useMemo(() => {
    const explicitCatIds =
      session.boardCategoryIds && session.boardCategoryIds.length > 0
        ? session.boardCategoryIds.slice(0, THREE_THIRTEEN_MAX_CATEGORIES)
        : Array.from(new Set(session.teams.flatMap((t) => t.selectedCategories || []))).slice(
            0,
            THREE_THIRTEEN_MAX_CATEGORIES
          );

    const targetCatIds =
      explicitCatIds.length > 0
        ? explicitCatIds
        : session.categories
            .filter((c) => c.isActive !== false && (c.questions || []).length > 0)
            .slice(0, THREE_THIRTEEN_MAX_CATEGORIES)
            .map((c) => c.id);

    const boardCategories = targetCatIds
      .map((id) => session.categories.find((c) => c.id === id))
      .filter((c): c is Category => Boolean(c))
      .slice(0, THREE_THIRTEEN_MAX_CATEGORIES);

    let slots: BoardSlot[] = [];
    if (session.boardSlots && session.boardSlots.length > 0) {
      const allowedCats = new Set(boardCategories.map((c) => c.id));
      slots = session.boardSlots
        .filter((s) => allowedCats.has(s.categoryId))
        .slice(0, THREE_THIRTEEN_TOTAL_CARDS);
    } else {
      const fallback = drawThreeThirteenBoard({
        categories: session.categories,
        selectedCategoryIds: boardCategories.map((c) => c.id),
        consumedMap: questionHistoryService.getConsumedMapSync(),
        maxCategories: THREE_THIRTEEN_MAX_CATEGORIES,
      });
      slots = fallback.boardSlots;
    }

    // Reconcile status with occupiedSlots & answeredHistory for full consistency
    const normalizedSlots = slots.map((slot) => {
      if (slot.status !== 'available') return slot;
      if (!session.occupiedSlots.includes(slot.slotKey)) return slot;
      const hist = (session.answeredHistory || []).find(
        (h) => h.categoryId === slot.categoryId && h.questionId === slot.questionId && h.isCorrect
      );
      if (hist) {
        const winner = session.teams.find((t) => t.id === hist.teamId);
        return {
          ...slot,
          status: 'answered' as const,
          wonByTeamId: winner?.id || hist.teamId,
          wonByTeamName: winner?.name || null,
          wonByTeamColor: winner?.color || '#0F766E',
        };
      }
      return {
        ...slot,
        status: 'missed' as const,
        wonByTeamId: null,
        wonByTeamName: null,
        wonByTeamColor: null,
      };
    });

    return {
      boardCategories,
      boardSlots: normalizedSlots,
    };
  }, [
    session.boardCategoryIds,
    session.boardSlots,
    session.teams,
    session.categories,
    session.occupiedSlots,
    session.answeredHistory,
  ]);

  const boardCategories = resolvedBoard.boardCategories;
  const boardSlots = resolvedBoard.boardSlots;

  const activeBoardSlot = useMemo(() => {
    if (!selectedCategory || !selectedQuestion) return null;
    const key = `${selectedCategory.id}:${selectedQuestion.id}`;
    return boardSlots.find((s) => s.slotKey === key) || null;
  }, [boardSlots, selectedCategory, selectedQuestion]);

  const computeQuestionPoints = (q: Question, slot?: BoardSlot | null): number => {
    const base =
      slot && slot.tierPoints
        ? slot.tierPoints
        : typeof q.points === 'number' && q.points > 0
          ? q.points
          : q.difficulty === 'easy'
            ? scoringSettings.easyPoints
            : q.difficulty === 'hard'
              ? scoringSettings.hardPoints
              : q.difficulty === 'expert'
                ? scoringSettings.expertPoints
                : scoringSettings.mediumPoints;
    return activeQState?.doublePointsActive ? base * 2 : base;
  };

  const isDoubleArmedForBoardTurn = Boolean(
    boardTurnTeam &&
      session.armedDoublePointsTeamId === boardTurnTeam.id &&
      !boardTurnTeam.lifelines?.doublePointsUsed
  );

  const maxBoardQuestions = boardSlots.length;
  const totalAnsweredCount = boardSlots.filter((s) => s.status !== 'available').length;
  const remainingBoardQuestions = Math.max(0, maxBoardQuestions - totalAnsweredCount);
  const allBoardCompleted = maxBoardQuestions > 0 && remainingBoardQuestions === 0;
  const targetRoundLimit = maxBoardQuestions;

  const spectatorUrl =
    typeof window !== 'undefined' && sessionId
      ? `${window.location.origin}/?session=${encodeURIComponent(sessionId)}&mode=contestant`
      : '';

  const effectiveOptions = useMemo(() => {
    if (!selectedQuestion) return [];
    if (selectedQuestion.options && selectedQuestion.options.length > 0) {
      return selectedQuestion.options;
    }
    if (selectedQuestion.questionType === 'true_false') {
      return ['صح', 'خطأ'];
    }
    return [];
  }, [selectedQuestion]);

  const normalizeArabic = (s: string) =>
    s
      .trim()
      .toLowerCase()
      .replace(/[\u064B-\u065F]/g, '')
      .replace(/[أإآا]/g, 'ا')
      .replace(/ة/g, 'ه')
      .replace(/ى/g, 'ي');

  const handleTogglePause = () => {
    if (!activeQState || isQuestionLocked || answerRevealed) return;
    const now = timeSyncService.getSyncedNowMs();
    if (activeQState.isPaused) {
      const rem = Math.max(1000, activeQState.pausedRemainingMs || phaseTotalSec * 1000);
      onUpdateActiveQuestionState({
        ...activeQState,
        isPaused: false,
        pausedRemainingMs: null,
        phaseEndsAtServerMs: now + rem,
      });
    } else {
      const rem = Math.max(0, activeQState.phaseEndsAtServerMs - now);
      onUpdateActiveQuestionState({
        ...activeQState,
        isPaused: true,
        pausedRemainingMs: rem,
      });
    }
  };

  const handleConfirmOption = async () => {
    if (
      !selectedOption ||
      !selectedQuestion ||
      !selectedCategory ||
      !activeQState ||
      isQuestionLocked ||
      submittingRef.current ||
      !canAcceptTap(350)
    ) {
      return;
    }

    // Strict check: only the team owning the active phase can submit once
    if (currentPhase === 'first' && activeQState.phase1Attempted) return;
    if (currentPhase === 'second' && activeQState.phase2Attempted) return;

    submittingRef.current = true;
    const isMatch = normalizeArabic(selectedOption) === normalizeArabic(selectedQuestion.answer);

    try {
      if (isMatch) {
        // Correct answer -> immediately stop timer, reveal, lock & score ONCE
        setAnswerRevealed(true);
        setStatusFeedback(
          `إجابة صحيحة! تم إيقاف المؤقت واعتماد النقاط لـ ${answeringTeam.name}.`
        );
        await onJudgeQuestion({
          categoryId: selectedCategory.id,
          questionId: selectedQuestion.id,
          outcome: 'correct',
          targetTeamId: answeringTeam.id,
          stayOnReveal: true,
        });
        return;
      }

      // Wrong answer
      if (currentPhase === 'first' && secondaryTeam && secondaryTeam.id !== primaryTeam.id) {
        setSelectedOption(null);
        setStatusFeedback(
          `إجابة خاطئة من ${primaryTeam.name}! انتقل السؤال إلى ${secondaryTeam.name} لمدة 30 ثانية.`
        );
        await onRecordWrongAttempt({
          categoryId: selectedCategory.id,
          questionId: selectedQuestion.id,
          teamId: primaryTeam.id,
          phase: 'first',
        });
      } else {
        setAnswerRevealed(true);
        setStatusFeedback(`إجابة خاطئة من ${answeringTeam.name}! تم إغلاق السؤال.`);
        await onJudgeQuestion({
          categoryId: selectedCategory.id,
          questionId: selectedQuestion.id,
          outcome: 'wrong',
          targetTeamId: answeringTeam.id,
          stayOnReveal: true,
        });
      }
    } finally {
      if (currentPhase === 'first' && !isMatch) {
        submittingRef.current = false;
      }
    }
  };

  const handleHostJudge = async (outcome: 'correct' | 'wrong' | 'skip') => {
    if (!selectedCategory || !selectedQuestion || isQuestionLocked || submittingRef.current || !canAcceptTap(350)) return;
    submittingRef.current = true;

    try {
      if (outcome === 'wrong' && currentPhase === 'first' && secondaryTeam && secondaryTeam.id !== primaryTeam.id) {
        setSelectedOption(null);
        setStatusFeedback(
          `إجابة خاطئة من ${primaryTeam.name}! انتقل السؤال إلى ${secondaryTeam.name} لمدة 30 ثانية.`
        );
        await onRecordWrongAttempt({
          categoryId: selectedCategory.id,
          questionId: selectedQuestion.id,
          teamId: primaryTeam.id,
          phase: 'first',
        });
        submittingRef.current = false;
        return;
      }

      if (outcome === 'correct') {
        setAnswerRevealed(true);
      }

      await onJudgeQuestion({
        categoryId: selectedCategory.id,
        questionId: selectedQuestion.id,
        outcome,
        targetTeamId: answeringTeam.id,
      });
    } catch {
      submittingRef.current = false;
    }
  };

  const handleRequestHint = async () => {
    if (!selectedQuestion || loadingHint || hintText) return;
    setLoadingHint(true);
    playSound?.('click');
    const h = await twelverKnowledgeGenerator.generateHint(
      selectedQuestion.text,
      selectedQuestion.answer,
      selectedQuestion.originalExcerpt
    );
    setHintText(h);
    setLoadingHint(false);
  };

  const handleCopySpectator = async () => {
    if (!spectatorUrl) return;
    try {
      await navigator.clipboard.writeText(spectatorUrl);
      setCopiedSpectatorLink(true);
      playSound?.('click');
      setTimeout(() => setCopiedSpectatorLink(false), 2500);
    } catch {}
  };

  // Host keyboard shortcuts (Space: pause/resume, 1-4: pick option, Enter: confirm option, Escape: back to board)
  useEffect(() => {
    if (!selectedQuestion || !selectedCategory) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (e.code === 'Space' && !isQuestionLocked && !answerRevealed) {
        e.preventDefault();
        handleTogglePause();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        playSound?.('click');
        onBackToBoard();
      } else if (!answerRevealed && !isQuestionLocked && effectiveOptions.length > 0) {
        const idx = Number(e.key) - 1;
        if (idx >= 0 && idx < effectiveOptions.length && /^[1-4]$/.test(e.key)) {
          e.preventDefault();
          playSound?.('click');
          setSelectedOption(effectiveOptions[idx]);
        } else if (e.key === 'Enter' && selectedOption) {
          e.preventDefault();
          handleConfirmOption();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    selectedQuestion?.id,
    selectedCategory?.id,
    isQuestionLocked,
    answerRevealed,
    effectiveOptions,
    selectedOption,
    activeQState,
  ]);

  return (
    <div
      className={`w-full mx-auto pb-8 sm:pb-12 ${
        isTvBroadcastMode ? 'max-w-[1920px] space-y-3 sm:space-y-4' : 'max-w-[1640px] space-y-4 sm:space-y-5'
      }`}
    >
      {/* Responsive Live Scoreboard with High-Contrast Active Turn Indicator & Lifelines Status */}
      <div
        className={
          session.teams.length <= 2
            ? 'grid grid-cols-1 md:grid-cols-12 gap-3 items-stretch'
            : 'space-y-3'
        }
      >
        <div
          className={
            session.teams.length <= 2
              ? 'contents'
              : `grid grid-cols-1 sm:grid-cols-2 ${session.teams.length === 3 ? 'lg:grid-cols-3' : 'lg:grid-cols-4'} gap-3`
          }
        >
          {session.teams.map((team) => {
            const isTurn = selectedQuestion
              ? team.id === answeringTeam?.id && !isQuestionLocked
              : team.id === boardTurnTeam?.id;
            const isLockedOut = Boolean(selectedQuestion && !isQuestionLocked && team.id !== answeringTeam?.id);
            const color = team.color || '#0B192C';
            const lifelines = team.lifelines || {
              doublePointsUsed: false,
              swapQuestionUsed: false,
              extraTimeUsed: false,
            };
            const isTeamDoubleArmed =
              !selectedQuestion &&
              session.armedDoublePointsTeamId === team.id &&
              !lifelines.doublePointsUsed;

            return (
              <div
                key={team.id}
                onClick={() => {
                  if (!selectedQuestion && team.id !== boardTurnTeam?.id) {
                    playSound?.('turnSwitch');
                    onSwitchTurn(team.id);
                  }
                }}
                className={`${session.teams.length <= 2 ? 'md:col-span-5' : ''} rounded-2xl p-3 sm:p-4 border-2 text-right relative overflow-hidden ${
                  !selectedQuestion ? 'cursor-pointer btn-tactile' : 'transition-colors duration-200'
                } ${
                  isTurn
                    ? isTvBroadcastMode
                      ? 'bg-[#050C18] text-white border-[#F4D98E]'
                      : 'bg-[#0B192C] text-white border-[#C9A24D]'
                    : isTvBroadcastMode
                      ? 'bg-[#0E1E34] text-slate-100 border-white/15 hover:border-[#C9A24D]/60'
                      : 'bg-white text-[#0B192C] border-[#E6DFD1] hover:border-[#C9A24D]/60'
                }`}
              >
                {isTurn && (
                  <div className="absolute top-0 inset-x-0 h-1 bg-gradient-to-l from-[#C9A24D] via-[#F4D98E] to-[#C9A24D]" />
                )}

                <div className="flex items-center justify-between gap-2.5 min-w-0">
                  <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
                    <div
                      className={`w-10 h-10 sm:w-11 sm:h-11 rounded-xl text-white font-display font-extrabold text-base sm:text-lg flex items-center justify-center shrink-0 border ${
                        isTurn ? 'border-[#F4D98E]' : 'border-white/25'
                      }`}
                      style={{ backgroundColor: color }}
                    >
                      {team.name.charAt(0)}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h2 className="font-display font-extrabold text-base sm:text-lg truncate">{team.name}</h2>
                        {isTurn && (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-lg bg-[#C9A24D]/20 border border-[#C9A24D]/60 text-[11px] font-extrabold text-[#F4D98E] whitespace-nowrap">
                            {selectedQuestion
                              ? `حق الإجابة (${phaseTotalSec} ث)`
                              : 'الدور الحالي'}
                          </span>
                        )}
                        {isLockedOut && (
                          <span className="text-[11px] font-bold text-slate-400 inline-flex items-center gap-1 whitespace-nowrap">
                            <Lock className="w-3 h-3" />
                            {currentPhase === 'first' ? 'بانتظار دوره' : 'انتهى وقته'}
                          </span>
                        )}
                      </div>
                      {team.participants && team.participants.length > 0 && (
                        <p
                          className={`text-xs truncate mt-0.5 ${
                            isTurn || isTvBroadcastMode ? 'text-slate-300' : 'text-slate-500'
                          }`}
                        >
                          {team.participants.join('، ')}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="text-left shrink-0">
                    <div
                      className={`fluid-score-num font-extrabold font-mono tabular-nums ${
                        isTurn ? 'text-[#F4D98E]' : isTvBroadcastMode ? 'text-white' : 'text-[#0B192C]'
                      }`}
                    >
                      {team.score}
                    </div>
                    <div
                      className={`text-[11px] font-semibold ${
                        isTurn || isTvBroadcastMode ? 'text-slate-300' : 'text-slate-500'
                      }`}
                    >
                      نقطة
                    </div>
                  </div>
                </div>

                {/* Team Stats & 3 One-Time Lifelines Indicator Strip */}
                <div
                  className={`mt-3 pt-2.5 border-t flex flex-wrap items-center justify-between gap-2 text-[11px] font-semibold ${
                    isTurn ? 'border-white/10 text-slate-300' : 'border-[#E6DFD1] text-slate-600'
                  }`}
                >
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span
                      title="مضاعفة النقاط (2X) — مرة واحدة في الجولة"
                      className={`px-2 py-0.5 rounded-md border inline-flex items-center gap-1 font-bold text-[10px] ${
                        lifelines.doublePointsUsed
                          ? isTurn
                            ? 'bg-white/5 border-white/10 text-slate-500 line-through'
                            : 'bg-slate-100 border-slate-200 text-slate-400 line-through'
                          : isTeamDoubleArmed
                            ? 'bg-[#C9A24D] border-[#F4D98E] text-[#0B192C] animate-lifeline-glow-gold shadow-[0_0_12px_rgba(212,175,55,0.55)]'
                            : isTurn
                              ? 'bg-[#C9A24D]/20 border-[#C9A24D]/50 text-[#F4D98E]'
                              : 'bg-[#FAF7F2] border-[#C9A24D]/50 text-[#9B7729]'
                      }`}
                    >
                      <Zap className="w-3 h-3" />
                      <span>2X</span>
                    </span>
                    <span
                      title="تبديل السؤال — مرة واحدة في الجولة"
                      className={`px-2 py-0.5 rounded-md border inline-flex items-center gap-1 font-bold text-[10px] ${
                        lifelines.swapQuestionUsed
                          ? isTurn
                            ? 'bg-white/5 border-white/10 text-slate-500 line-through'
                            : 'bg-slate-100 border-slate-200 text-slate-400 line-through'
                          : isTurn
                            ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200'
                            : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      }`}
                    >
                      <Repeat2 className="w-3 h-3" />
                      <span>تبديل</span>
                    </span>
                    <span
                      title="وقت إضافي +30 ثانية — مرة واحدة في الجولة"
                      className={`px-2 py-0.5 rounded-md border inline-flex items-center gap-1 font-bold text-[10px] ${
                        lifelines.extraTimeUsed
                          ? isTurn
                            ? 'bg-white/5 border-white/10 text-slate-500 line-through'
                            : 'bg-slate-100 border-slate-200 text-slate-400 line-through'
                          : isTurn
                            ? 'bg-sky-500/20 border-sky-400/50 text-sky-200'
                            : 'bg-sky-50 border-sky-200 text-sky-800'
                      }`}
                    >
                      <Clock3 className="w-3 h-3" />
                      <span>+30 ث</span>
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <span>
                      ✓ {team.correctCount || 0} • ✗ {team.wrongCount || 0}
                    </span>
                    {!selectedQuestion && !isTurn && (
                      <span className="text-[#9B7729] font-bold">• نقل الدور</span>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* Center / Bottom Stage Controls */}
        <div
          className={
            session.teams.length <= 2
              ? 'md:col-span-2 surface-card rounded-2xl p-4 flex flex-col justify-between items-center text-center gap-2'
              : 'surface-card rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3'
          }
        >
          <div className={session.teams.length <= 2 ? '' : 'flex items-center gap-3'}>
            <div className="text-[11px] font-bold text-slate-500">تقدم الأسئلة</div>
            <div className="text-lg font-extrabold font-mono text-[#0B192C] tabular-nums mt-0.5">
              {totalAnsweredCount} / {Math.max(totalAnsweredCount, targetRoundLimit)}
            </div>
          </div>

          <div className={session.teams.length <= 2 ? 'w-full space-y-1.5' : 'flex items-center gap-2'}>
            {sessionId && (
              <button
                type="button"
                onPointerDown={(e) => spawnTapRipple(e, 'navy')}
                onClick={() => {
                  playSound?.('click');
                  setShowSpectatorQr((v) => !v);
                }}
                className={`${session.teams.length <= 2 ? 'w-full' : ''} py-1.5 px-3 rounded-lg bg-[#FAF7F2] hover:bg-[#F3EFE6] border border-[#E6DFD1] text-[#0B192C] text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer btn-tactile btn-ripple`}
              >
                <QrCode className="w-3.5 h-3.5 text-[#9B7729]" />
                <span>مشاركة الجمهور</span>
              </button>
            )}

            <button
              type="button"
              onPointerDown={(e) => spawnTapRipple(e, 'gold')}
              onClick={() => {
                playSound?.('victory');
                onFinishCompetition();
              }}
              className={`${session.teams.length <= 2 ? 'w-full' : ''} py-1.5 px-3 rounded-lg bg-[#0B192C] hover:bg-[#13253E] hover:shadow-[0_0_16px_rgba(201,162,77,0.3)] text-[#D9B768] text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer btn-tactile btn-ripple`}
            >
              <Flag className="w-3.5 h-3.5" />
              <span>إنهاء وإعلان النتيجة</span>
            </button>
          </div>
        </div>
      </div>

      {/* Optional Spectator QR Box */}
      {showSpectatorQr && sessionId && (
        <div className="surface-card rounded-2xl p-5 flex flex-col sm:flex-row items-center justify-between gap-4 text-right">
          <div className="flex items-center gap-4">
            <div className="p-2 bg-white border border-[#E6DFD1] rounded-xl shrink-0">
              <QRCodeSVG value={spectatorUrl} size={88} />
            </div>
            <div>
              <h3 className="font-display font-bold text-base text-[#0B192C]">شاشة متابعة وتفاعل الجمهور</h3>
              <p className="text-xs text-slate-600 mt-1">
                امسح الرمز أو شارك الرابط لمتابعة النتائج مباشرة وإرسال التفاعلات التشجيعية للفرق.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onPointerDown={(e) => spawnTapRipple(e, 'light')}
              onClick={handleCopySpectator}
              className="px-4 py-2 bg-[#0B192C] text-white text-xs font-bold rounded-xl flex items-center gap-1.5 cursor-pointer btn-tactile btn-ripple"
            >
              {copiedSpectatorLink ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedSpectatorLink ? 'تم نسخ الرابط' : 'نسخ رابط المتابعة'}</span>
            </button>
          </div>
        </div>
      )}

      {/* MAIN AREA: Either Question TV Stage OR Category Board */}
      {selectedQuestion && selectedCategory ? (
        <div
          className={`tv-stage-panel bg-[#0B192C] text-[#FAF7F2] rounded-2xl sm:rounded-3xl border-2 border-[#C9A24D]/45 shadow-2xl overflow-hidden ${
            isTvBroadcastMode ? 'w-full' : 'w-full max-w-5xl mx-auto'
          }`}
        >
          {/* TV Stage Header */}
          <div className="px-4 sm:px-6 py-3.5 sm:py-4 bg-[#07111E] border-b border-white/10 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 text-right min-w-0">
              <button
                type="button"
                onPointerDown={(e) => spawnTapRipple(e, 'light')}
                onClick={() => {
                  playSound?.('click');
                  onBackToBoard();
                }}
                className="min-h-[44px] px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-bold text-slate-100 flex items-center gap-1.5 cursor-pointer shrink-0 btn-tactile btn-ripple"
              >
                <ArrowRight className="w-4 h-4" />
                <span>اللوحة</span>
              </button>
              <div>
                <div className="text-xs text-[#D9B768] font-bold">
                  {selectedCategory.name} • {QUESTION_TYPE_LABELS[selectedQuestion.questionType || 'multiple_choice']} •{' '}
                  {DIFFICULTY_LABELS[selectedQuestion.difficulty || 'medium']}
                </div>
                <div className="text-xs text-slate-200 mt-0.5 flex items-center gap-2 flex-wrap">
                  <span>صاحب حق الإجابة حالياً:</span>
                  <strong className="text-[#D9B768] font-display text-sm">{answeringTeam?.name}</strong>
                  <span className="text-slate-400">
                    ({currentPhase === 'first' ? 'المدة: 60 ثانية' : currentPhase === 'second' ? 'المدة: 30 ثانية' : isExpired ? 'انتهى الوقت' : 'تم الحسم'})
                  </span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-3 flex-wrap">
              {activeQState?.doublePointsActive && (
                <div className="px-3 py-1.5 rounded-xl bg-[#C9A24D] text-[#0B192C] font-extrabold text-xs inline-flex items-center gap-1.5 shadow-[0_0_16px_rgba(201,162,77,0.5)]">
                  <Zap className="w-3.5 h-3.5" />
                  <span>مضاعفة النقاط 2X مفعّلة</span>
                </div>
              )}

              <div
                className={`px-3.5 py-1.5 rounded-xl border font-bold text-sm tabular-nums ${
                  activeQState?.doublePointsActive
                    ? 'bg-[#C9A24D]/20 border-[#C9A24D] text-[#F4D98E]'
                    : 'bg-[#13253E] border-[#C9A24D]/50 text-[#D9B768]'
                }`}
              >
                {computeQuestionPoints(selectedQuestion, activeBoardSlot)} نقطة
              </div>

              {/* Authoritative Synchronized Countdown Readout */}
              <div
                className={`flex items-center gap-2 px-4 py-2 rounded-xl border ${
                  isExpired
                    ? 'bg-rose-950/80 border-rose-500/60'
                    : timeLeft <= 10 && !isResolved
                      ? 'bg-rose-950/70 border-rose-500/50'
                      : 'bg-[#13253E] border-[#C9A24D]/40'
                }`}
              >
                <Clock
                  className={`w-5 h-5 ${
                    isExpired || (timeLeft <= 10 && !isResolved) ? 'text-rose-400' : 'text-[#C9A24D]'
                  }`}
                />
                <span
                  className={`font-mono font-extrabold text-xl tabular-nums min-w-[42px] text-center ${
                    isExpired || (timeLeft <= 10 && !isResolved) ? 'text-rose-300' : 'text-white'
                  }`}
                >
                  {isResolved ? '✓' : timeLeft}
                </span>
                <span className="text-[11px] font-bold text-slate-300">
                  {isResolved ? 'توقف' : `/ ${phaseTotalSec} ث`}
                </span>
                {!isQuestionLocked && !answerRevealed && (
                  <button
                    type="button"
                    onClick={handleTogglePause}
                    className="p-1 text-slate-300 hover:text-white cursor-pointer border-r border-white/15 pr-2"
                    title={activeQState?.isPaused ? 'استئناف المؤقت' : 'إيقاف مؤقت'}
                  >
                    {activeQState?.isPaused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Visual Turn Transfer Indicator & Two-Phase Timeline */}
          <div className="px-6 py-3 bg-[#0E1E34] border-b border-white/10 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2 flex-wrap">
              {/* Phase 1 Pill */}
              <div
                className={`px-3 py-1.5 rounded-xl border font-bold flex items-center gap-1.5 ${
                  currentPhase === 'first'
                    ? 'bg-[#C9A24D] text-[#0B192C] border-[#D9B768]'
                    : 'bg-white/5 text-slate-400 border-white/10 line-through'
                }`}
              >
                <Timer className="w-3.5 h-3.5" />
                <span>١. {primaryTeam?.name} (60 ثانية)</span>
              </div>

              <ArrowLeft className="w-4 h-4 text-[#C9A24D] shrink-0" />

              {/* Phase 2 Pill */}
              <div
                className={`px-3 py-1.5 rounded-xl border font-bold flex items-center gap-1.5 ${
                  currentPhase === 'second'
                    ? 'bg-[#C9A24D] text-[#0B192C] border-[#D9B768] shadow'
                    : currentPhase === 'expired'
                      ? 'bg-rose-950/60 text-rose-300 border-rose-500/40'
                      : 'bg-white/5 text-slate-400 border-white/10'
                }`}
              >
                <Timer className="w-3.5 h-3.5" />
                <span>٢. {secondaryTeam?.name} (30 ثانية)</span>
              </div>
            </div>

            <div className="text-slate-300 font-semibold">
              {currentPhase === 'first' && (
                <span>
                  الدور للفريق الأول في السؤال (<strong className="text-white">{primaryTeam?.name}</strong>)
                </span>
              )}
              {currentPhase === 'second' && (
                <span className="text-[#D9B768] font-bold">
                  انتقل الدور إلى {secondaryTeam?.name} — المتبقي {timeLeft} ثانية
                </span>
              )}
              {isExpired && <span className="text-rose-300 font-bold">انتهى وقت الإجابة لكلا الفريقين</span>}
              {isResolved && !isExpired && (
                <span className="text-emerald-300 font-bold">تم حسم السؤال وإيقاف العداد</span>
              )}
            </div>
          </div>

          {/* Timer Progress Line */}
          <div className="h-2 w-full bg-[#13253E]">
            <div
              className="h-full transition-all duration-200 ease-linear"
              style={{
                width: `${timerPct}%`,
                backgroundColor: timeLeft <= 10 || isExpired ? '#B91C1C' : '#C9A24D',
              }}
            />
          </div>

          {/* Active In-Question Lifelines Bar (Swap Question & +30s Extra Time) */}
          {!isQuestionLocked && !answerRevealed && answeringTeam && (
            <div className="px-6 py-3 bg-[#091526] border-b border-white/10 flex flex-wrap items-center justify-between gap-3 text-right">
              <div className="text-xs font-bold text-slate-300 flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[#C9A24D]" />
                <span>وسائل المساعدة المتاحة لـ</span>
                <strong className="text-[#F4D98E]">{answeringTeam.name}</strong>
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  disabled={Boolean(answeringTeam.lifelines?.swapQuestionUsed) || swappingQuestion}
                  onPointerDown={(e) => {
                    if (!answeringTeam.lifelines?.swapQuestionUsed && !swappingQuestion) {
                      spawnTapRipple(e, 'gold');
                    }
                  }}
                  onClick={async () => {
                    if (swappingQuestion) return;
                    setSwappingQuestion(true);
                    try {
                      const res = await onSwapQuestion();
                      if (res.swapped) {
                        setSelectedOption(null);
                        setStatusFeedback(
                          res.message || `تم تبديل السؤال لـ ${answeringTeam.name} بسؤال جديد غير مكرر!`
                        );
                      } else if (res.message) {
                        setStatusFeedback(res.message);
                      }
                    } finally {
                      setSwappingQuestion(false);
                    }
                  }}
                  className={`group px-3.5 py-2 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 btn-tactile btn-ripple ${
                    answeringTeam.lifelines?.swapQuestionUsed
                      ? 'bg-white/5 border-white/10 text-slate-500 cursor-not-allowed line-through'
                      : 'bg-emerald-950/75 hover:bg-emerald-900/85 hover:shadow-[0_0_20px_rgba(16,185,129,0.35)] border-emerald-400/60 text-emerald-100 animate-lifeline-glow cursor-pointer'
                  }`}
                >
                  {swappingQuestion ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Repeat2 className="w-3.5 h-3.5 transition-transform duration-300 group-hover:rotate-180" />
                  )}
                  <span>
                    {answeringTeam.lifelines?.swapQuestionUsed ? 'تبديل السؤال (مُستخدمة)' : 'تبديل السؤال'}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={Boolean(answeringTeam.lifelines?.extraTimeUsed)}
                  onPointerDown={(e) => {
                    if (!answeringTeam.lifelines?.extraTimeUsed) {
                      spawnTapRipple(e, 'gold');
                    }
                  }}
                  onClick={async () => {
                    await onAddExtraTime();
                    setStatusFeedback(`تمت إضافة +30 ثانية إضافية لـ ${answeringTeam.name}!`);
                  }}
                  className={`group px-3.5 py-2 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 btn-tactile btn-ripple ${
                    answeringTeam.lifelines?.extraTimeUsed
                      ? 'bg-white/5 border-white/10 text-slate-500 cursor-not-allowed line-through'
                      : 'bg-sky-950/75 hover:bg-sky-900/85 hover:shadow-[0_0_20px_rgba(56,189,248,0.35)] border-sky-400/60 text-sky-100 animate-lifeline-glow cursor-pointer'
                  }`}
                >
                  <Clock3 className="w-3.5 h-3.5 transition-transform duration-200 group-hover:scale-110" />
                  <span>
                    {answeringTeam.lifelines?.extraTimeUsed ? 'وقت إضافي +30 ث (مُستخدمة)' : 'وقت إضافي +30 ثانية'}
                  </span>
                </button>
              </div>
            </div>
          )}

          {/* Transfer & Timeout Clear Alert Banners */}
          {currentPhase === 'second' && !isQuestionLocked && (
            <div className="mx-6 mt-6 p-4 rounded-2xl bg-[#C9A24D]/15 border border-[#C9A24D]/50 text-right flex items-center gap-3">
              <AlertTriangle className="w-5 h-5 text-[#D9B768] shrink-0" />
              <div>
                <div className="font-display font-extrabold text-sm sm:text-base text-[#D9B768]">
                  {activeQState?.transferReason === 'wrong'
                    ? 'إجابة خاطئة! انتقل السؤال إلى الفريق الثاني'
                    : 'انتهى الوقت! انتقل السؤال إلى الفريق الثاني'}
                </div>
                <div className="text-xs text-slate-200 mt-0.5">
                  يملك <strong className="text-white">{secondaryTeam?.name}</strong> حق الإجابة على نفس السؤال الآن خلال 30 ثانية (يُمنع {primaryTeam?.name} من الإجابة).
                </div>
              </div>
            </div>
          )}

          {isExpired && (
            <div className="mx-6 mt-6 p-4 rounded-2xl bg-rose-950/70 border border-rose-500/50 text-right flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <XCircle className="w-6 h-6 text-rose-400 shrink-0" />
                <div>
                  <div className="font-display font-extrabold text-base text-rose-200">انتهى وقت الإجابة</div>
                  <div className="text-xs text-rose-100/80 mt-0.5">
                    انتهت مهلة الـ 30 ثانية دون إجابة صحيحة. سيتم إغلاق السؤال والانتقال للوحة تلقائياً.
                  </div>
                </div>
              </div>
              <button
                type="button"
                onPointerDown={(e) => spawnTapRipple(e, 'light')}
                onClick={onBackToBoard}
                className="px-4 py-2 rounded-xl bg-white/15 hover:bg-white/20 text-white text-xs font-bold cursor-pointer btn-tactile btn-ripple"
              >
                العودة للوحة الآن
              </button>
            </div>
          )}

          {statusFeedback && !isExpired && (
            <div
              className={`mx-6 mt-6 p-4 rounded-2xl border text-right text-xs sm:text-sm font-bold flex flex-wrap items-center justify-between gap-3 ${
                isResolved
                  ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-200'
                  : 'bg-white/10 border-white/15 text-[#D9B768]'
              }`}
            >
              <span>{statusFeedback}</span>
              {isResolved && (
                <button
                  type="button"
                  onPointerDown={(e) => spawnTapRipple(e, 'light')}
                  onClick={onBackToBoard}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer btn-tactile btn-ripple"
                >
                  العودة للوحة الأسئلة
                </button>
              )}
            </div>
          )}

          {/* TV Question Body */}
          <div className="p-4 sm:p-8 lg:p-10 space-y-6 sm:space-y-8 text-right">
            {selectedQuestion.letter && (
              <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-xl bg-[#13253E] border border-[#C9A24D]/40 text-sm font-bold text-[#D9B768]">
                <span>الحرف المعتمد:</span>
                <span className="text-xl text-white font-display">{selectedQuestion.letter}</span>
              </div>
            )}

            {/* Crisp High-Contrast Logo / Visual Display Card ABOVE Question Text */}
            {(() => {
              const visual = resolveQuestionVisual(selectedQuestion, selectedCategory);
              const showVisualCard =
                visual.hasVisual &&
                (visual.isLogoCategory ||
                  visual.isVisualRequired ||
                  Boolean(visual.primaryImageUrl || visual.inlineSvg));

              return (
                <>
                  {showVisualCard && (
                    <QuestionVisualCard
                      question={selectedQuestion}
                      category={selectedCategory}
                      isTvBroadcastMode={isTvBroadcastMode}
                      onVisualUnrecoverable={
                        visual.isVisualRequired || visual.isLogoCategory
                          ? onAutoReplaceBrokenVisualQuestion
                          : undefined
                      }
                    />
                  )}

                  <h2
                    className={`font-display font-extrabold fluid-question-text text-white ${
                      visual.isLogoCategory && showVisualCard ? 'text-center' : ''
                    }`}
                  >
                    {visual.displayText}
                  </h2>
                </>
              );
            })()}

            {selectedQuestion.videoUrl &&
              areVideoClipsApproved(selectedQuestion.videoClips, selectedQuestion.clipApproved) &&
              selectedQuestion.videoClips && (
                <div className="max-w-3xl">
                  <BoundedVideoClipPlayer
                    videoUrl={selectedQuestion.videoUrl}
                    clips={selectedQuestion.videoClips}
                    sourceName={selectedQuestion.videoSourceName || selectedQuestion.sourceName}
                    answerRevealed={answerRevealed}
                  />
                </div>
              )}

            {/* Interactive Options (if MCQ or True/False) */}
            {effectiveOptions.length > 0 && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
                  {effectiveOptions.map((opt, idx) => {
                    const isPicked = selectedOption === opt;
                    const isCorrectOpt = normalizeArabic(opt) === normalizeArabic(selectedQuestion.answer);
                    let styleClass =
                      'bg-[#13253E] border-white/20 text-white hover:border-[#F4D98E]';

                    if (answerRevealed) {
                      if (isCorrectOpt) {
                        styleClass = 'bg-emerald-900/80 border-emerald-400 text-white';
                      } else if (isPicked && !isCorrectOpt) {
                        styleClass = 'bg-rose-900/80 border-rose-400 text-rose-100';
                      } else {
                        styleClass = 'bg-[#13253E]/50 border-white/10 text-slate-400';
                      }
                    } else if (isPicked) {
                      styleClass = 'bg-[#C9A24D] border-[#F4D98E] text-[#0B192C] font-extrabold';
                    }

                    return (
                      <button
                        key={idx}
                        type="button"
                        disabled={answerRevealed || isQuestionLocked}
                        onPointerDown={(e) => {
                          if (!answerRevealed && !isQuestionLocked) {
                            spawnTapRipple(e, isPicked ? 'gold' : 'light');
                          }
                        }}
                        onClick={() => {
                          playSound?.('click');
                          setSelectedOption(opt);
                        }}
                        className={`tv-option-card min-h-[54px] p-3.5 sm:p-4 rounded-2xl border text-right font-bold fluid-option-text btn-tactile flex items-center gap-3 ${
                          answerRevealed || isQuestionLocked
                            ? 'cursor-not-allowed'
                            : 'btn-ripple hover:shadow-[0_0_16px_rgba(201,162,77,0.22)] cursor-pointer'
                        } ${styleClass}`}
                      >
                        <span className="w-8 h-8 sm:w-9 sm:h-9 rounded-lg bg-black/25 flex items-center justify-center font-mono text-sm sm:text-base shrink-0">
                          {idx + 1}
                        </span>
                        <span className="flex-1 min-w-0 break-words">{opt}</span>
                      </button>
                    );
                  })}
                </div>

                {!answerRevealed && !isQuestionLocked && (
                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={!selectedOption || isQuestionLocked}
                      onPointerDown={(e) => {
                        if (selectedOption && !isQuestionLocked) {
                          spawnTapRipple(e, 'gold');
                        }
                      }}
                      onClick={handleConfirmOption}
                      className={`w-full sm:w-auto min-h-[50px] px-7 py-3 bg-[#C9A24D] hover:bg-[#D9B768] disabled:opacity-40 disabled:cursor-not-allowed text-[#0B192C] font-display font-extrabold text-sm sm:text-base rounded-xl cursor-pointer btn-tactile btn-ripple ${
                        selectedOption && !isQuestionLocked
                          ? 'animate-gold-shimmer hover:shadow-[0_0_25px_rgba(212,175,55,0.45)]'
                          : ''
                      }`}
                    >
                      اعتماد الإجابة لـ {answeringTeam?.name}
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Smart Hint Area */}
            <div className="flex flex-wrap items-center gap-3">
              {!hintText && !answerRevealed && !isQuestionLocked && (
                <button
                  type="button"
                  onPointerDown={(e) => spawnTapRipple(e, 'gold')}
                  onClick={handleRequestHint}
                  disabled={loadingHint}
                  className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-[#D9B768] text-xs font-bold flex items-center gap-2 cursor-pointer btn-tactile btn-ripple"
                >
                  {loadingHint ? <Loader2 className="w-4 h-4 animate-spin" /> : <Lightbulb className="w-4 h-4" />}
                  <span>عرض تلميح علمي</span>
                </button>
              )}

              {!answerRevealed && (
                <button
                  type="button"
                  onPointerDown={(e) => spawnTapRipple(e, 'light')}
                  onClick={() => {
                    playSound?.('reveal');
                    setAnswerRevealed(true);
                    if (activeQState && !isQuestionLocked) {
                      onUpdateActiveQuestionState({
                        ...activeQState,
                        isPaused: true,
                        pausedRemainingMs: Math.max(0, activeQState.phaseEndsAtServerMs - timeSyncService.getSyncedNowMs()),
                      });
                    }
                  }}
                  className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-bold flex items-center gap-2 cursor-pointer btn-tactile btn-ripple"
                >
                  <Sparkles className="w-4 h-4 text-[#C9A24D]" />
                  <span>كشف الإجابة والمصدر</span>
                </button>
              )}
            </div>

            {hintText && (
              <div className="p-4 rounded-2xl bg-[#13253E] border border-[#C9A24D]/40 text-sm text-[#FAF7F2] flex items-start gap-3">
                <Lightbulb className="w-5 h-5 text-[#C9A24D] shrink-0 mt-0.5" />
                <div>
                  <span className="text-xs font-bold text-[#D9B768] block mb-0.5">تلميح موجه:</span>
                  <span>{hintText}</span>
                </div>
              </div>
            )}

            {/* Answer Reveal & Shia Source Attribution */}
            {answerRevealed && (
              <div className="p-6 rounded-2xl bg-[#07111E] border border-emerald-500/40 space-y-4">
                <div className="flex items-start justify-between gap-4 flex-wrap">
                  <div>
                    <span className="text-xs font-bold text-emerald-400">الإجابة الصحيحة المعتمدة</span>
                    <h3 className="font-display font-extrabold fluid-answer-text text-white mt-1">
                      {selectedQuestion.answer}
                    </h3>
                  </div>
                </div>

                {/* Source Documentation Box */}
                <div className="pt-3 border-t border-white/10 space-y-2 text-xs text-slate-300">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-bold text-[#D9B768]">
                      <BookOpen className="w-4 h-4" />
                      <span>
                        المصدر: {selectedQuestion.sourceName || selectedQuestion.source || 'المصادر الشيعية المعتمدة'}
                        {selectedQuestion.volumePageOrHadith ? ` — (${selectedQuestion.volumePageOrHadith})` : ''}
                      </span>
                    </div>

                    {selectedQuestion.sourceUrl && selectedQuestion.sourceUrl.startsWith('http') && (
                      <a
                        href={selectedQuestion.sourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-emerald-300 hover:underline font-semibold"
                      >
                        <span>رابط المرجع</span>
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    )}
                  </div>

                  {selectedQuestion.originalExcerpt && (
                    <p className="p-3 rounded-xl bg-[#13253E]/70 border border-white/10 text-slate-200 leading-relaxed">
                      «{selectedQuestion.originalExcerpt}»
                    </p>
                  )}
                </div>
              </div>
            )}

            {/* Host Judging Controls (locked to the exact team owning the current phase) */}
            <div className="pt-4 border-t border-white/10 flex flex-wrap items-center justify-between gap-3">
              {isQuestionLocked ? (
                <button
                  type="button"
                  onPointerDown={(e) => spawnTapRipple(e, 'gold')}
                  onClick={onBackToBoard}
                  className="px-6 py-3 bg-[#C9A24D] hover:bg-[#D9B768] hover:shadow-[0_0_25px_rgba(212,175,55,0.45)] text-[#0B192C] font-display font-extrabold text-sm rounded-xl flex items-center gap-2 cursor-pointer btn-tactile animate-gold-shimmer btn-ripple"
                >
                  <ArrowRight className="w-4 h-4" />
                  <span>الانتقال إلى السؤال التالي على اللوحة</span>
                </button>
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      disabled={isQuestionLocked}
                      onPointerDown={(e) => spawnTapRipple(e, 'light')}
                      onClick={() => handleHostJudge('correct')}
                      className="px-5 py-3 bg-[#0F766E] hover:bg-[#0D5F59] hover:shadow-[0_0_18px_rgba(15,118,110,0.4)] disabled:opacity-45 text-white font-bold text-sm rounded-xl flex items-center gap-2 cursor-pointer btn-tactile btn-ripple"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>إجابة صحيحة لـ {answeringTeam.name}</span>
                    </button>

                    <button
                      type="button"
                      disabled={isQuestionLocked}
                      onPointerDown={(e) => spawnTapRipple(e, 'light')}
                      onClick={() => handleHostJudge('wrong')}
                      className="px-5 py-3 bg-[#B91C1C] hover:bg-[#991B1B] hover:shadow-[0_0_18px_rgba(185,28,28,0.4)] disabled:opacity-45 text-white font-bold text-sm rounded-xl flex items-center gap-2 cursor-pointer btn-tactile btn-ripple"
                    >
                      <XCircle className="w-4 h-4" />
                      <span>
                        {currentPhase === 'first'
                          ? `إجابة خاطئة من ${primaryTeam.name} (نقل للثاني)`
                          : `إجابة خاطئة من ${secondaryTeam.name}`}
                      </span>
                    </button>
                  </div>

                  <button
                    type="button"
                    disabled={isQuestionLocked}
                    onPointerDown={(e) => spawnTapRipple(e, 'light')}
                    onClick={() => handleHostJudge('skip')}
                    className="px-4 py-3 bg-white/10 hover:bg-white/15 disabled:opacity-45 text-slate-200 font-bold text-xs rounded-xl flex items-center gap-2 cursor-pointer btn-tactile btn-ripple"
                  >
                    <SkipForward className="w-4 h-4" />
                    <span>تخطي وإغلاق السؤال</span>
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      ) : (
        /* 6-Category × 6-Question (36 Questions) Adaptive Broadcast Board */
        <div className="space-y-3.5 sm:space-y-4">
          {/* Board Header & Active Team 2X Lifeline Control Bar */}
          <div
            className={`rounded-2xl p-3.5 sm:p-4 flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3 text-right border ${
              isTvBroadcastMode
                ? 'bg-[#0D1D35] border-[#C9A24D]/45 text-white'
                : 'surface-card border-[#E6DFD1]'
            }`}
          >
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2
                  className={`font-display font-extrabold text-lg sm:text-xl ${
                    isTvBroadcastMode ? 'text-white' : 'text-[#0B192C]'
                  }`}
                >
                  لوحة التنافس ({boardCategories.length} أقسام • {maxBoardQuestions} سؤالاً)
                </h2>
                <span className="px-2.5 py-1 rounded-lg bg-[#0B192C] border border-[#C9A24D]/50 text-[#F4D98E] text-xs font-bold inline-flex items-center">
                  دور {boardTurnTeam?.name}
                </span>
              </div>
              <p className={`text-xs mt-1 ${isTvBroadcastMode ? 'text-slate-300' : 'text-slate-600'}`}>
                كل مستوى يحتوي على بطاقة مزدوجة (سؤال 1 | سؤال 2) — 60 ثانية لصاحب الدور و30 ثانية للتحويل.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* Arm 2X Double Points Lifeline before picking a card */}
              {boardTurnTeam && (
                <button
                  type="button"
                  disabled={Boolean(boardTurnTeam.lifelines?.doublePointsUsed)}
                  onPointerDown={(e) => {
                    if (!boardTurnTeam.lifelines?.doublePointsUsed) {
                      spawnTapRipple(e, 'gold');
                    }
                  }}
                  onClick={() => {
                    playSound?.('click');
                    onToggleArmDoublePoints();
                  }}
                  className={`group min-h-[44px] px-3.5 py-2 rounded-xl border font-extrabold text-xs inline-flex items-center gap-2 btn-tactile btn-ripple ${
                    boardTurnTeam.lifelines?.doublePointsUsed
                      ? 'bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed line-through'
                      : isDoubleArmedForBoardTurn
                        ? 'bg-[#C9A24D] border-[#F4D98E] text-[#0B192C] ring-2 ring-[#C9A24D]/60 shadow-[0_0_24px_rgba(212,175,55,0.65)] hover:shadow-[0_0_32px_rgba(212,175,55,0.8)] animate-lifeline-glow-gold animate-gold-shimmer cursor-pointer'
                        : 'bg-[#0B192C] hover:bg-[#13253E] hover:shadow-[0_0_22px_rgba(201,162,77,0.4)] border-[#C9A24D]/70 text-[#F4D98E] animate-lifeline-glow cursor-pointer'
                  }`}
                >
                  <Zap
                    className={`w-4 h-4 shrink-0 transition-transform duration-200 ${
                      isDoubleArmedForBoardTurn ? 'scale-110' : 'group-hover:scale-110'
                    }`}
                  />
                  <span>
                    {boardTurnTeam.lifelines?.doublePointsUsed
                      ? `مضاعفة 2X (${boardTurnTeam.name}: مُستخدمة)`
                      : isDoubleArmedForBoardTurn
                        ? `2X مُفعّلة — اختر بطاقة الآن!`
                        : `مضاعفة 2X لـ ${boardTurnTeam.name}`}
                  </span>
                </button>
              )}

              <button
                type="button"
                onPointerDown={(e) => spawnTapRipple(e, 'navy')}
                onClick={() => {
                  playSound?.('click');
                  onReturnHome();
                }}
                className="min-h-[44px] px-3.5 py-2 bg-white border border-[#E6DFD1] hover:bg-[#F3EFE6] text-xs font-bold text-[#0B192C] rounded-xl cursor-pointer btn-tactile btn-ripple"
              >
                حفظ والعودة
              </button>
            </div>
          </div>

          {isDoubleArmedForBoardTurn && boardTurnTeam && (
            <div className="p-3.5 rounded-2xl bg-[#0B192C] border-2 border-[#C9A24D] text-[#F4D98E] text-xs font-bold flex items-center justify-between gap-3 text-right shadow-[0_0_20px_rgba(201,162,77,0.3)] animate-bounce-in">
              <div className="flex items-center gap-2">
                <Zap className="w-4 h-4 text-[#C9A24D] shrink-0" />
                <span>
                  وسيلة <strong>مضاعفة النقاط (2X)</strong> مفعّلة لـ <strong>{boardTurnTeam.name}</strong>! البطاقة التالية التي ستفتحها ستتضاعف قيمتها تلقائياً (20 ← 40 • 40 ← 80 • 60 ← 120).
                </span>
              </div>
              <button
                type="button"
                onClick={onToggleArmDoublePoints}
                className="px-3 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-white text-[11px] font-bold cursor-pointer btn-tactile shrink-0"
              >
                إلغاء التفعيل
              </button>
            </div>
          )}

          {/* Gentle notice when a category's bank reached 100% consumption and cycled oldest questions */}
          {session.recycledCategories && session.recycledCategories.length > 0 && (
            <div className="p-4 rounded-2xl bg-[#F7F1DF] border border-[#C9A24D]/60 text-[#0B192C] text-xs font-bold flex items-start gap-2.5 text-right">
              <RefreshCw className="w-4 h-4 text-[#9B7729] shrink-0 mt-0.5" />
              <span>
                ملاحظة: اكتملت دورة جميع أسئلة{' '}
                <strong>
                  {session.recycledCategories.map((rc) => `«${rc.categoryName}»`).join('، ')}
                </strong>{' '}
                على هذا الجهاز مسبقاً، فتم تجديد الدورة تلقائياً بسحب أقدم الأسئلة المستهلكة لضمان استمرار اللعب.
              </span>
            </div>
          )}

          {allBoardCompleted && (
            <div className="p-6 rounded-3xl bg-[#0B192C] text-white border-2 border-[#C9A24D] shadow-xl flex flex-col sm:flex-row items-center justify-between gap-4 text-right">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-2xl bg-[#C9A24D]/20 border border-[#C9A24D] text-[#D9B768] flex items-center justify-center shrink-0">
                  <Flag className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="font-display font-extrabold text-xl text-white">
                    اكتملت جميع أسئلة الجولة الـ {maxBoardQuestions}!
                  </h3>
                  <p className="text-xs text-slate-300 mt-0.5">
                    تم حسم كافة أسئلة الأقسام الستة. اعرض الآن النتائج النهائية وإعلان الفريق الفائز.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onPointerDown={(e) => spawnTapRipple(e, 'gold')}
                onClick={() => {
                  playSound?.('victory');
                  onFinishCompetition();
                }}
                className="group px-6 py-3 bg-[#C9A24D] hover:bg-[#D9B768] hover:shadow-[0_0_25px_rgba(212,175,55,0.45)] text-[#0B192C] font-display font-extrabold text-sm rounded-xl flex items-center gap-2 cursor-pointer shrink-0 btn-tactile animate-gold-shimmer btn-ripple"
              >
                <Sparkles className="w-4 h-4 transition-transform duration-300 group-hover:rotate-12 group-hover:scale-110" />
                <span>إعلان الفائز وعرض النتائج</span>
              </button>
            </div>
          )}

          {/* Adaptive 6-Category Matrix:
              - Portrait Mobile (<640px): 1 col (<390px) or compact 2 cols (390-639px)
              - Landscape Mobile & Tablet (640-1024px): 3 cols (2 rows × 3 cols — ideal for phone-to-TV horizontal casting)
              - Desktop & Smart TV (>1024px / 65"+): 3 cols on lg, 6 full-screen cols on xl/2xl */}
          <div className="grid grid-cols-1 min-[390px]:grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-2.5 sm:gap-3.5">
            {boardCategories.map((cat) => {
              const catSlots = boardSlots.filter((s) => s.categoryId === cat.id);
              const remaining = catSlots.filter((s) => s.status === 'available').length;
              const imgSrc = resolveCategoryImage(cat);
              const pickerTeam = session.teams.find((t) =>
                (t.selectedCategories || []).includes(cat.id)
              );

              const tierLabels: Record<BoardPointTier, string> = {
                20: 'سهل',
                40: 'متوسط',
                60: 'صعب',
              };

              return (
                <div
                  key={cat.id}
                  className={`rounded-2xl overflow-hidden border shadow-sm flex flex-col text-right ${
                    isTvBroadcastMode
                      ? 'bg-[#0D1D35] border-[#C9A24D]/45'
                      : 'surface-card border-[#E6DFD1]'
                  }`}
                >
                  {/* Category Header Banner (aspect-video prevents CLS) */}
                  <div className="relative aspect-video sm:aspect-[16/9] bg-[#0B192C] overflow-hidden shrink-0">
                    <img
                      src={imgSrc}
                      alt={cat.name}
                      loading="lazy"
                      decoding="async"
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover opacity-65"
                      onError={(e) => {
                        e.currentTarget.src = getBespokeCategoryImage(cat);
                      }}
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-[#0B192C] via-[#0B192C]/55 to-transparent" />
                    <div className="absolute inset-0 p-2.5 sm:p-3 flex flex-col justify-between">
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="w-6 h-6 sm:w-7 sm:h-7 rounded-lg bg-[#0B192C]/85 border border-[#C9A24D]/50 text-[#D9B768] flex items-center justify-center shrink-0">
                          <BrandIcon name={cat.iconUrl} className="w-3.5 h-3.5" />
                        </span>
                        <span className="px-1.5 py-0.5 rounded-md bg-[#0B192C]/85 border border-white/15 text-[#F4D98E] text-[10px] font-mono font-bold tabular-nums">
                          {remaining} / {catSlots.length}
                        </span>
                      </div>
                      <div className="min-w-0">
                        <h3 className="font-display font-extrabold text-xs sm:text-sm xl:text-base text-white truncate">
                          {cat.name}
                        </h3>
                        {pickerTeam ? (
                          <div className="flex items-center gap-1 mt-0.5 min-w-0">
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{ backgroundColor: pickerTeam.color || '#C9A24D' }}
                            />
                            <span className="text-[10px] font-bold text-slate-200 truncate">
                              {pickerTeam.name}
                            </span>
                          </div>
                        ) : (
                          <span className="text-[10px] text-slate-300 truncate block">
                            {cat.group || 'قسم ثقافي'}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* 3 Split Dual Cards per Category (20 / 40 / 60 — each split into سؤال 1 | سؤال 2) */}
                  <div
                    className={`p-2 sm:p-2.5 space-y-2 flex-1 ${
                      isTvBroadcastMode ? 'bg-[#091526]' : 'bg-[#FAF7F2]/60'
                    }`}
                  >
                    {catSlots.length === 0 ? (
                      <p className="text-xs text-slate-400 py-6 text-center">لا توجد أسئلة معتمدة.</p>
                    ) : (
                      THREE_THIRTEEN_TIERS.map((tier) => {
                        const pairSlots = catSlots.filter((s) => s.tierPoints === tier).slice(0, 2);
                        if (pairSlots.length === 0) return null;
                        const displayTierPts = isDoubleArmedForBoardTurn ? tier * 2 : tier;
                        const bothClosed = pairSlots.every((s) => s.status !== 'available');

                        return (
                          <div
                            key={tier}
                            className={`rounded-xl border overflow-hidden transition-all duration-500 ${
                              bothClosed
                                ? isTvBroadcastMode
                                  ? 'border-white/10 bg-white/5'
                                  : 'border-slate-200/80 bg-slate-100/60'
                                : isDoubleArmedForBoardTurn
                                  ? 'border-[#C9A24D] bg-white shadow-[0_0_14px_rgba(201,162,77,0.22)]'
                                  : isTvBroadcastMode
                                    ? 'border-[#C9A24D]/40 bg-[#13253E]'
                                    : 'border-[#E6DFD1] bg-white'
                            }`}
                          >
                            {/* Tier Split-Card Header */}
                            <div
                              className={`px-2 py-1 flex items-center justify-between text-[10px] sm:text-[11px] font-extrabold border-b transition-colors duration-300 ${
                                bothClosed
                                  ? isTvBroadcastMode
                                    ? 'bg-white/5 border-white/10 text-slate-500'
                                    : 'bg-slate-200/70 border-slate-200 text-slate-500'
                                  : isDoubleArmedForBoardTurn
                                    ? 'bg-[#0B192C] border-[#C9A24D]/50 text-[#F4D98E]'
                                    : isTvBroadcastMode
                                      ? 'bg-[#07111E] border-[#C9A24D]/30 text-[#F4D98E]'
                                      : 'bg-[#F3EFE6]/90 border-[#E6DFD1] text-[#0B192C]'
                              }`}
                            >
                              <span className="font-mono tabular-nums flex items-center gap-1">
                                <span>{displayTierPts} نقطة</span>
                                {isDoubleArmedForBoardTurn && !bothClosed && (
                                  <span className="px-1 rounded bg-[#C9A24D] text-[#0B192C] text-[9px] font-extrabold animate-bounce-in">
                                    2X
                                  </span>
                                )}
                              </span>
                              <span className="text-[10px] opacity-80">{tierLabels[tier]}</span>
                            </div>

                            {/* Split Dual Halves: سؤال 1 | سؤال 2 (min-h-48px touch target) */}
                            <div
                              className={`grid grid-cols-2 divide-x divide-x-reverse ${
                                isTvBroadcastMode ? 'divide-white/15' : 'divide-[#E6DFD1]'
                              }`}
                            >
                              {pairSlots.map((slot, halfIdx) => {
                                const isAnswered = slot.status === 'answered';
                                const isMissed = slot.status === 'missed';
                                const halfLabel = halfIdx === 0 ? 'سؤال 1' : 'سؤال 2';

                                return (
                                  <div
                                    key={slot.slotKey}
                                    className={`min-h-[50px] flex transition-all duration-500 ${
                                      isAnswered
                                        ? 'text-white'
                                        : isMissed
                                          ? isTvBroadcastMode
                                            ? 'bg-slate-900/80 text-slate-500'
                                            : 'bg-slate-200/85 text-slate-500'
                                          : ''
                                    }`}
                                    style={
                                      isAnswered
                                        ? { backgroundColor: slot.wonByTeamColor || '#0F766E' }
                                        : undefined
                                    }
                                  >
                                    {isAnswered ? (
                                      <div className="w-full py-2 px-1 text-center flex flex-col items-center justify-center gap-0.5 select-none animate-scale-in">
                                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0 opacity-95" />
                                        <span className="text-[10px] font-extrabold truncate max-w-full px-0.5">
                                          {slot.wonByTeamName || 'مُجابة'}
                                        </span>
                                      </div>
                                    ) : isMissed ? (
                                      <div className="w-full py-2 px-1 text-center flex flex-col items-center justify-center gap-0.5 select-none animate-scale-in">
                                        <XCircle className="w-3.5 h-3.5 shrink-0 opacity-70" />
                                        <span className="text-[10px] font-bold">لم يُحل</span>
                                      </div>
                                    ) : (
                                      <button
                                        type="button"
                                        onPointerDown={(e) => spawnTapRipple(e, 'gold')}
                                        onClick={() => handleDebouncedSelectQuestion(slot.categoryId, slot.questionId)}
                                        className={`group w-full py-2 px-1 text-center btn-tactile btn-ripple cursor-pointer flex flex-col items-center justify-center gap-0.5 min-h-[50px] border border-transparent hover:border-[#C9A24D] hover:shadow-[0_0_16px_rgba(201,162,77,0.35)] ${
                                          isTvBroadcastMode
                                            ? 'bg-[#13253E] hover:bg-[#C9A24D] text-white hover:text-[#0B192C]'
                                            : 'bg-white hover:bg-[#0B192C] text-[#0B192C] hover:text-white'
                                        }`}
                                      >
                                        <span
                                          className={`font-mono font-extrabold fluid-card-points tabular-nums leading-none transition-transform duration-150 group-hover:scale-105 ${
                                            isTvBroadcastMode
                                              ? 'text-[#F4D98E] group-hover:text-[#0B192C]'
                                              : 'group-hover:text-[#F4D98E]'
                                          }`}
                                        >
                                          {displayTierPts}
                                        </span>
                                        <span
                                          className={`text-[10px] font-bold ${
                                            isTvBroadcastMode
                                              ? 'text-slate-300 group-hover:text-[#0B192C]'
                                              : 'text-slate-500 group-hover:text-slate-200'
                                          }`}
                                        >
                                          {halfLabel}
                                        </span>
                                      </button>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Spectator Reactions Bar (if spectators sent reactions) */}
      {reactions.length > 0 && (
        <div className="surface-card rounded-2xl p-4 space-y-2 text-right">
          <div className="flex items-center gap-2 text-xs font-bold text-[#0B192C]">
            <Users className="w-4 h-4 text-[#9B7729]" />
            <span>تفاعلات الجمهور المباشرة</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {reactions.slice(-6).map((r, i) => (
              <div
                key={r.id || i}
                className="px-3 py-1.5 rounded-xl bg-[#FAF7F2] border border-[#E6DFD1] text-xs font-semibold text-[#0B192C] flex items-center gap-1.5"
              >
                {r.emoji && <span>{r.emoji}</span>}
                {r.senderName && <strong className="text-[#9B7729]">{r.senderName}:</strong>}
                {r.comment && <span>{r.comment}</span>}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

export default GameStageView;
