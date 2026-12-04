import React, { useState, useMemo, useRef } from 'react';
import {
  ArrowRight,
  ArrowLeft,
  CheckCircle2,
  Search,
  AlertCircle,
  Sparkles,
  BookOpen,
  Shuffle,
  Layers,
  RefreshCw,
  Lock,
  RotateCcw,
  Undo2,
  X,
} from 'lucide-react';
import { Category, CompetitionConfig, Team } from '../../types';
import { getBespokeCategoryImage, resolveCategoryImage } from '../../lib/assets';
import { spawnTapRipple } from '../../lib/ripple';
import { BrandIcon } from '../ui/BrandIcon';
import { DIFFICULTY_LABELS } from '../../constants';
import {
  ConsumedMap,
  getApprovedQuestions,
  getCategoryFreshStats,
  pickSmartRandomCategories,
  THREE_THIRTEEN_CARDS_PER_CATEGORY,
  THREE_THIRTEEN_CATEGORIES_PER_TEAM,
} from '../../services/questionHistoryService';

export interface DraftSelectionResult {
  orderedCategoryIds: string[];
  teamCategoryMap: Record<string, string[]>;
}

interface DraftPick {
  teamId: string;
  categoryId: string;
}

interface SelectionViewProps {
  teams: Team[];
  categories: Category[];
  competitionConfig: CompetitionConfig;
  consumedMap: ConsumedMap;
  initialSelectedCategoryIds?: string[];
  onBackToSetup: () => void;
  onConfirmAndStart: (result: DraftSelectionResult) => Promise<void> | void;
  playSound?: (type: 'click' | 'correct' | 'wrong' | 'turnSwitch') => void;
}

export const SelectionView: React.FC<SelectionViewProps> = ({
  teams,
  categories,
  consumedMap,
  initialSelectedCategoryIds = [],
  onBackToSetup,
  onConfirmAndStart,
  playSound,
}) => {
  const activeCategories = useMemo(
    () =>
      categories.filter((c) => {
        if (c.isActive === false) return false;
        return getApprovedQuestions(c).length > 0;
      }),
    [categories]
  );

  const teamCount = Math.max(1, teams.length);
  // 3 categories per team (3 + 3 = 6 total), gracefully adapting if fewer than 6 active categories exist in DB
  const picksPerTeam = useMemo(() => {
    if (activeCategories.length === 0) return THREE_THIRTEEN_CATEGORIES_PER_TEAM;
    return Math.max(
      1,
      Math.min(THREE_THIRTEEN_CATEGORIES_PER_TEAM, Math.floor(activeCategories.length / teamCount))
    );
  }, [activeCategories.length, teamCount]);

  const totalRequiredCategories = Math.min(activeCategories.length, picksPerTeam * teamCount);

  const [draftPicks, setDraftPicks] = useState<DraftPick[]>(() => {
    const validIds = new Set(activeCategories.map((c) => c.id));
    const seeded: DraftPick[] = [];
    const used = new Set<string>();

    // First try to restore from each team's saved selections in alternating order
    const maxLen = Math.max(...teams.map((t) => (t.selectedCategories || []).length), 0);
    for (let round = 0; round < Math.min(picksPerTeam, maxLen); round++) {
      for (const t of teams) {
        const cid = (t.selectedCategories || [])[round];
        if (cid && validIds.has(cid) && !used.has(cid)) {
          used.add(cid);
          seeded.push({ teamId: t.id, categoryId: cid });
        }
      }
    }

    if (seeded.length > 0) return seeded.slice(0, totalRequiredCategories);

    // Fallback: restore from initialSelectedCategoryIds alternating across teams
    const fallback: DraftPick[] = [];
    for (const cid of initialSelectedCategoryIds) {
      if (!validIds.has(cid) || used.has(cid) || fallback.length >= totalRequiredCategories) continue;
      used.add(cid);
      const t = teams[fallback.length % teamCount];
      if (t) fallback.push({ teamId: t.id, categoryId: cid });
    }
    return fallback;
  });

  const [selectedGroup, setSelectedGroup] = useState<string>('الكل');
  const [searchTerm, setSearchTerm] = useState('');
  const [selectionError, setSelectionError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const lastPickTapRef = useRef<number>(0);

  // Map categoryId -> owning team
  const ownerByCategoryId = useMemo(() => {
    const map: Record<string, Team> = {};
    for (const pick of draftPicks) {
      const team = teams.find((t) => t.id === pick.teamId);
      if (team) map[pick.categoryId] = team;
    }
    return map;
  }, [draftPicks, teams]);

  // Group picked categories per team
  const picksByTeamId = useMemo(() => {
    const map: Record<string, string[]> = {};
    for (const t of teams) map[t.id] = [];
    for (const pick of draftPicks) {
      if (!map[pick.teamId]) map[pick.teamId] = [];
      map[pick.teamId].push(pick.categoryId);
    }
    return map;
  }, [draftPicks, teams]);

  // Determine which team's turn it is in Alternating Draft Mode (lowest count picks next, tie breaks by team order)
  const isDraftComplete =
    totalRequiredCategories > 0 && draftPicks.length >= totalRequiredCategories;

  const activeDraftTeam = useMemo(() => {
    if (isDraftComplete || teams.length === 0) return null;
    let bestTeam: Team | null = null;
    let minCount = Infinity;
    for (const t of teams) {
      const count = (picksByTeamId[t.id] || []).length;
      if (count < picksPerTeam && count < minCount) {
        minCount = count;
        bestTeam = t;
      }
    }
    return bestTeam;
  }, [isDraftComplete, teams, picksByTeamId, picksPerTeam]);

  const activeDraftTeamPickNumber = activeDraftTeam
    ? (picksByTeamId[activeDraftTeam.id]?.length || 0) + 1
    : picksPerTeam;

  const groups = useMemo(() => {
    const unique = Array.from(new Set(activeCategories.map((c) => c.group || 'عام')));
    return ['الكل', ...unique];
  }, [activeCategories]);

  const filteredCategories = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    return activeCategories.filter((c) => {
      const matchGroup = selectedGroup === 'الكل' || (c.group || 'عام') === selectedGroup;
      const matchSearch =
        !term ||
        c.name.toLowerCase().includes(term) ||
        (c.description || '').toLowerCase().includes(term);
      return matchGroup && matchSearch;
    });
  }, [activeCategories, selectedGroup, searchTerm]);

  const totalBoardQuestionsEstimate = useMemo(() => {
    return draftPicks.reduce((sum, pick) => {
      const cat = activeCategories.find((c) => c.id === pick.categoryId);
      if (!cat) return sum;
      return sum + Math.min(THREE_THIRTEEN_CARDS_PER_CATEGORY, getApprovedQuestions(cat).length);
    }, 0);
  }, [draftPicks, activeCategories]);

  const handlePickCategory = (catId: string) => {
    const now = Date.now();
    if (starting || now - lastPickTapRef.current < 220) return;
    lastPickTapRef.current = now;
    setSelectionError(null);

    const existingOwner = ownerByCategoryId[catId];
    if (existingOwner) {
      playSound?.('wrong');
      setSelectionError(
        `هذا القسم محجوز حصرياً لـ «${existingOwner.name}» ولا يمكن تكراره أو اختياره للفريق الآخر.`
      );
      return;
    }

    if (isDraftComplete || !activeDraftTeam) {
      playSound?.('wrong');
      setSelectionError(
        `اكتمل اختيار جميع الأقسام الـ ${totalRequiredCategories}. يمكنك التراجع عن آخر اختيار أو بدء المسابقة.`
      );
      return;
    }

    playSound?.('correct');
    setDraftPicks((prev) => [...prev, { teamId: activeDraftTeam.id, categoryId: catId }]);
  };

  const handleUndoLastPick = () => {
    if (starting || draftPicks.length === 0) return;
    playSound?.('click');
    setSelectionError(null);
    setDraftPicks((prev) => prev.slice(0, -1));
  };

  const handleRemoveSpecificPick = (catId: string) => {
    if (starting) return;
    playSound?.('click');
    setSelectionError(null);
    setDraftPicks((prev) => prev.filter((p) => p.categoryId !== catId));
  };

  const handleResetDraft = () => {
    if (starting || draftPicks.length === 0) return;
    playSound?.('click');
    setSelectionError(null);
    setDraftPicks([]);
  };

  const handleSmartAutoDraft = () => {
    if (starting || activeCategories.length === 0) return;
    setSelectionError(null);
    playSound?.('turnSwitch');

    const pickedIds = pickSmartRandomCategories(
      activeCategories,
      consumedMap,
      totalRequiredCategories
    );

    const nextPicks: DraftPick[] = pickedIds.map((catId, idx) => ({
      teamId: teams[idx % teamCount].id,
      categoryId: catId,
    }));
    setDraftPicks(nextPicks);
  };

  const handleStartRound = async () => {
    if (!isDraftComplete || starting) {
      playSound?.('wrong');
      setSelectionError(
        `لا يمكن بدء المسابقة قبل اكتمال اختيار جميع الأقسام (${totalRequiredCategories} أقسام — ${picksPerTeam} لكل فريق).`
      );
      return;
    }

    setStarting(true);
    setSelectionError(null);
    try {
      playSound?.('correct');
      // Group board columns cleanly: Team 1's 3 categories followed by Team 2's 3 categories
      const orderedCategoryIds: string[] = [];
      const teamCategoryMap: Record<string, string[]> = {};
      for (const t of teams) {
        const tCats = (picksByTeamId[t.id] || []).slice(0, picksPerTeam);
        teamCategoryMap[t.id] = tCats;
        orderedCategoryIds.push(...tCats);
      }

      await onConfirmAndStart({
        orderedCategoryIds,
        teamCategoryMap,
      });
    } catch (err: any) {
      playSound?.('wrong');
      setSelectionError(err?.message || 'تعذر تجهيز لوحة الأسئلة. يرجى المحاولة مجدداً.');
    } finally {
      setStarting(false);
    }
  };

  const progressPct = Math.min(
    100,
    Math.round((draftPicks.length / Math.max(1, totalRequiredCategories)) * 100)
  );

  return (
    <div className="max-w-7xl mx-auto space-y-5 sm:space-y-6 pb-12 sm:pb-16">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 sm:gap-4">
        <div className="text-right min-w-0">
          <p className="text-xs font-bold text-[#9B7729]">
            الخطوة ٢ من ٣ • نظام الدرافت المتناوب لاختيار الأقسام ({picksPerTeam} + {picksPerTeam})
          </p>
          <h1 className="font-display font-extrabold fluid-page-title text-[#0B192C] mt-1">
            اختيار {totalRequiredCategories} أقسام بدون تكرار ({draftPicks.length} / {totalRequiredCategories})
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 mt-1">
            يختار كل فريق <strong>{picksPerTeam} أقسام</strong> بالتناوب ويُقفل كل قسم فور حجزه، لتتشكل لوحة من{' '}
            <strong>{totalRequiredCategories} أقسام × 6 أسئلة = {totalRequiredCategories * 6} سؤالاً</strong>{' '}
            دون تكرار من بنك المعلومات.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onPointerDown={(e) => spawnTapRipple(e, 'gold')}
            onClick={handleSmartAutoDraft}
            disabled={starting || activeCategories.length === 0}
            className="group min-h-[44px] px-4 py-2.5 bg-[#0B192C] hover:bg-[#13253E] hover:shadow-[0_0_18px_rgba(201,162,77,0.3)] text-[#D9B768] font-bold text-xs rounded-xl flex items-center gap-2 cursor-pointer shadow-sm btn-tactile btn-ripple"
          >
            <Shuffle className="w-4 h-4 transition-transform duration-300 group-hover:rotate-12" />
            <span>درافت تلقائي ({totalRequiredCategories} أقسام)</span>
          </button>

          {draftPicks.length > 0 && (
            <>
              <button
                type="button"
                onPointerDown={(e) => spawnTapRipple(e, 'navy')}
                onClick={handleUndoLastPick}
                disabled={starting}
                className="px-3.5 py-2.5 bg-white border border-[#E6DFD1] hover:bg-[#F3EFE6] text-[#0B192C] font-bold text-xs rounded-xl flex items-center gap-1.5 cursor-pointer btn-tactile btn-ripple"
              >
                <Undo2 className="w-4 h-4 text-[#9B7729]" />
                <span>تراجع</span>
              </button>
              <button
                type="button"
                onPointerDown={(e) => spawnTapRipple(e, 'navy')}
                onClick={handleResetDraft}
                disabled={starting}
                className="px-3.5 py-2.5 bg-white border border-[#E6DFD1] hover:bg-rose-50 hover:border-rose-200 text-slate-600 hover:text-rose-700 font-bold text-xs rounded-xl flex items-center gap-1.5 cursor-pointer btn-tactile btn-ripple"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>إعادة</span>
              </button>
            </>
          )}

          <button
            type="button"
            onPointerDown={(e) => spawnTapRipple(e, 'navy')}
            onClick={() => {
              playSound?.('click');
              onBackToSetup();
            }}
            className="px-4 py-2.5 bg-white border border-[#E6DFD1] hover:bg-[#F3EFE6] text-[#0B192C] font-bold text-xs rounded-xl flex items-center gap-2 cursor-pointer btn-tactile btn-ripple"
          >
            <ArrowRight className="w-4 h-4" />
            <span>تعديل الفرق</span>
          </button>
        </div>
      </div>

      {/* Live Alternating Draft Turn Banner + Team Draft Panels */}
      <div className="rounded-3xl bg-[#0B192C] text-white border border-[#C9A24D]/45 p-5 sm:p-6 space-y-5 shadow-xl text-right">
        {/* Top Turn Indicator Strip */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          {isDraftComplete ? (
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-2xl bg-emerald-500/20 border border-emerald-400/60 text-emerald-300 flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-6 h-6" />
              </div>
              <div>
                <div className="text-xs font-bold text-emerald-300">اكتمل الدرافت بنجاح</div>
                <div className="font-display font-extrabold text-lg sm:text-xl text-white">
                  تم حجز جميع الأقسام الـ {totalRequiredCategories} ({picksPerTeam} لكل فريق) — جاهز لبدء المسابقة!
                </div>
              </div>
            </div>
          ) : activeDraftTeam ? (
            <div className="flex items-center gap-3.5 min-w-0">
              <div
                className="w-11 h-11 sm:w-12 sm:h-12 rounded-2xl text-white font-display font-extrabold text-xl flex items-center justify-center shrink-0 ring-2 ring-[#C9A24D]"
                style={{ backgroundColor: activeDraftTeam.color || '#0F766E' }}
              >
                {activeDraftTeam.name.charAt(0)}
              </div>
              <div className="min-w-0">
                <span className="text-xs font-bold text-[#D9B768] block">الدور الحالي في الدرافت المتناوب</span>
                <div className="font-display font-extrabold text-base sm:text-2xl text-white mt-0.5 leading-snug">
                  دور <span className="text-[#D9B768]">{activeDraftTeam.name}</span> لاختيار القسم (
                  {activeDraftTeamPickNumber} من {picksPerTeam})
                </div>
              </div>
            </div>
          ) : null}

          <div className="flex items-center gap-2.5">
            <span className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#13253E] border border-[#C9A24D]/40 text-[#D9B768] text-xs font-bold tabular-nums">
              <Layers className="w-4 h-4" />
              <span>
                {draftPicks.length} / {totalRequiredCategories} أقسام • {totalBoardQuestionsEstimate} سؤالاً
              </span>
            </span>
          </div>
        </div>

        {/* Team Draft Buckets (3 slots per team) */}
        <div className={`grid grid-cols-1 ${teams.length >= 2 ? 'md:grid-cols-2' : ''} gap-3.5 sm:gap-4`}>
          {teams.map((team, tIdx) => {
            const teamPicks = picksByTeamId[team.id] || [];
            const isPickingNow = activeDraftTeam?.id === team.id;
            const teamDone = teamPicks.length >= picksPerTeam;
            const teamColor = team.color || (tIdx === 0 ? '#0F766E' : '#9B7729');

            return (
              <div
                key={team.id}
                className={`rounded-2xl p-3.5 sm:p-4 border transition-colors duration-150 space-y-3 ${
                  isPickingNow
                    ? 'bg-[#13253E] border-[#C9A24D] ring-2 ring-[#C9A24D]/60'
                    : teamDone
                      ? 'bg-white/8 border-emerald-400/40'
                      : 'bg-white/5 border-white/15'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className="w-8 h-8 rounded-xl text-white font-display font-extrabold text-sm flex items-center justify-center shrink-0 border border-white/25"
                      style={{ backgroundColor: teamColor }}
                    >
                      {tIdx + 1}
                    </span>
                    <div className="min-w-0">
                      <div className="font-display font-extrabold text-sm sm:text-base text-white truncate">
                        {team.name}
                      </div>
                      <div className="text-[11px] font-bold text-slate-300">
                        {isPickingNow ? (
                          <span className="text-[#D9B768]">يختار الآن القسم رقم {activeDraftTeamPickNumber}</span>
                        ) : teamDone ? (
                          <span className="text-emerald-300">اكتملت اختيارات الفريق ✓</span>
                        ) : (
                          <span>في انتظار دوره بالتناوب</span>
                        )}
                      </div>
                    </div>
                  </div>
                  <span className="px-2.5 py-1 rounded-lg bg-black/25 text-xs font-mono font-extrabold text-[#D9B768] tabular-nums shrink-0">
                    {teamPicks.length} / {picksPerTeam}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {Array.from({ length: picksPerTeam }).map((_, sIdx) => {
                    const cid = teamPicks[sIdx];
                    const cat = cid ? activeCategories.find((c) => c.id === cid) : null;
                    return (
                      <div
                        key={sIdx}
                        className={`px-2.5 py-2 rounded-xl border flex items-center justify-between gap-1.5 text-xs ${
                          cat
                            ? 'bg-[#0B192C]/85 border-[#C9A24D]/60 text-white'
                            : 'bg-white/5 border-dashed border-white/15 text-slate-400'
                        }`}
                      >
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span
                            className="w-5 h-5 rounded-md text-[10px] font-mono font-extrabold flex items-center justify-center shrink-0"
                            style={{
                              backgroundColor: cat ? teamColor : 'rgba(255,255,255,0.08)',
                              color: cat ? '#FFFFFF' : '#94A3B8',
                            }}
                          >
                            {sIdx + 1}
                          </span>
                          <span className="font-bold truncate">
                            {cat ? cat.name : `القسم ${sIdx + 1}`}
                          </span>
                        </div>
                        {cat && (
                          <button
                            type="button"
                            onClick={() => handleRemoveSpecificPick(cat.id)}
                            className="text-slate-400 hover:text-rose-300 cursor-pointer shrink-0 p-0.5"
                            title="إلغاء حجز هذا القسم"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>

        {/* Draft Completion Progress Bar */}
        <div className="h-2 rounded-full bg-white/10 overflow-hidden">
          <div
            className="h-full transition-all duration-300"
            style={{
              width: `${progressPct}%`,
              backgroundColor: isDraftComplete ? '#10B981' : '#C9A24D',
            }}
          />
        </div>
      </div>

      {selectionError && (
        <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold flex items-center gap-2.5 text-right">
          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>{selectionError}</span>
        </div>
      )}

      {/* Filter & Search Bar */}
      <div className="surface-card rounded-2xl p-4 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
          {groups.map((grp) => (
            <button
              key={grp}
              type="button"
              onClick={() => {
                playSound?.('click');
                setSelectedGroup(grp);
              }}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold whitespace-nowrap btn-tactile cursor-pointer ${
                selectedGroup === grp
                  ? 'bg-[#0B192C] text-white'
                  : 'bg-[#FAF7F2] text-slate-700 hover:bg-[#F3EFE6] border border-[#E6DFD1]'
              }`}
            >
              {grp}
            </button>
          ))}
        </div>

        <div className="relative sm:w-64">
          <Search className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="ابحث عن قسم..."
            className="w-full pr-10 pl-3 py-2 bg-[#FAF7F2] border border-[#E6DFD1] rounded-xl text-xs font-semibold text-[#0B192C] focus:outline-none focus:border-[#C9A24D]"
          />
        </div>
      </div>

      {/* Categories Grid with Exclusive Lock Badges */}
      {filteredCategories.length === 0 ? (
        <div className="surface-card rounded-2xl p-10 text-center text-slate-500">
          <BookOpen className="w-10 h-10 mx-auto text-slate-300 mb-3" />
          <p className="font-bold">لا توجد أقسام مطابقة أو تحتوي على أسئلة معتمدة.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">
          {filteredCategories.map((cat) => {
            const stats = getCategoryFreshStats(cat, consumedMap);
            const ownerTeam = ownerByCategoryId[cat.id];
            const isLocked = Boolean(ownerTeam);
            const isDisabled = isLocked || isDraftComplete;
            const imgSrc = resolveCategoryImage(cat);
            const willRecycle =
              stats.unconsumedCount < Math.min(THREE_THIRTEEN_CARDS_PER_CATEGORY, stats.totalApproved);
            const ownerColor = ownerTeam?.color || '#0F766E';

            return (
              <button
                key={cat.id}
                type="button"
                disabled={isDisabled}
                aria-disabled={isDisabled}
                onPointerDown={!isDisabled ? (e) => spawnTapRipple(e, 'gold') : undefined}
                onClick={() => handlePickCategory(cat.id)}
                className={`group rounded-2xl border overflow-hidden text-right btn-tactile flex flex-col relative ${
                  isLocked
                    ? 'bg-[#0B192C]/95 text-white border-[#C9A24D]/70 cursor-not-allowed'
                    : isDraftComplete
                      ? 'bg-white/60 border-[#E6DFD1] opacity-55 cursor-not-allowed'
                      : 'bg-white border-[#E6DFD1] hover:border-[#C9A24D] hover:shadow-[0_0_20px_rgba(201,162,77,0.28)] btn-ripple cursor-pointer'
                }`}
              >
                <div className="relative aspect-video w-full bg-[#0B192C] overflow-hidden">
                  <img
                    src={imgSrc}
                    alt={cat.name}
                    loading="lazy"
                    decoding="async"
                    referrerPolicy="no-referrer"
                    className={`w-full h-full object-cover transition-transform duration-200 ${
                      isLocked
                        ? 'opacity-45 grayscale-[30%]'
                        : 'opacity-80 group-hover:scale-105'
                    }`}
                    onError={(e) => {
                      e.currentTarget.src = getBespokeCategoryImage(cat);
                    }}
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#0B192C] via-[#0B192C]/35 to-transparent" />

                  <div className="absolute top-3 left-3 right-3 flex items-center justify-between gap-2">
                    {isLocked && ownerTeam ? (
                      <span
                        key={`locked-${cat.id}-${ownerTeam.id}`}
                        className="animate-bounce-in px-2.5 py-1 rounded-lg text-white text-[11px] font-extrabold inline-flex items-center gap-1.5 shadow-lg border border-white/30"
                        style={{ backgroundColor: ownerColor }}
                      >
                        <Lock className="w-3 h-3 shrink-0" />
                        <span className="truncate max-w-[175px]">محجوز لـ {ownerTeam.name}</span>
                      </span>
                    ) : (
                      <span className="px-2.5 py-1 rounded-lg bg-[#0B192C]/85 text-[#FAF7F2] text-[11px] font-bold font-mono tabular-nums">
                        {stats.unconsumedCount} جديد / {stats.totalApproved} في البنك
                      </span>
                    )}

                    {willRecycle && !isLocked && (
                      <span
                        title="ستُجدَّد أقدم الأسئلة المستهلكة عند الحاجة"
                        className="px-2 py-0.5 rounded-lg bg-amber-950/90 border border-amber-400/50 text-amber-200 text-[10px] font-bold inline-flex items-center gap-1"
                      >
                        <RefreshCw className="w-3 h-3" />
                        <span>تجديد</span>
                      </span>
                    )}
                  </div>

                  <div className="absolute bottom-2.5 right-3 left-3 flex items-center justify-between text-xs text-[#D9B768] font-bold">
                    <span>{cat.group || 'عام'}</span>
                    <span>{DIFFICULTY_LABELS[cat.difficulty || 'medium']}</span>
                  </div>
                </div>

                <div className="p-4 flex-1 flex flex-col justify-between space-y-2.5 w-full">
                  <div>
                    <div className="flex items-center gap-2">
                      <BrandIcon
                        name={cat.iconUrl}
                        className={`w-4 h-4 shrink-0 ${isLocked ? 'text-[#C9A24D]' : 'text-[#9B7729]'}`}
                      />
                      <h3 className="font-display font-bold text-base truncate">{cat.name}</h3>
                    </div>
                    <p
                      className={`text-xs mt-1.5 line-clamp-2 leading-relaxed ${
                        isLocked ? 'text-slate-300' : 'text-slate-600'
                      }`}
                    >
                      {cat.description || 'بنك أسئلة ثقافية موثقة يتم السحب منه عشوائياً دون تكرار.'}
                    </p>
                  </div>

                  <div
                    className={`pt-2 border-t flex items-center justify-between text-[11px] font-semibold ${
                      isLocked ? 'border-white/10 text-[#D9B768]' : 'border-[#E6DFD1] text-slate-500'
                    }`}
                  >
                    <span>
                      6 أسئلة (20 / 40 / 60 مزدوج)
                    </span>
                    {!isLocked && activeDraftTeam ? (
                      <span className="font-bold text-[#9B7729] group-hover:text-[#0B192C]">
                        حجز لـ {activeDraftTeam.name}
                      </span>
                    ) : isLocked ? (
                      <span className="inline-flex items-center gap-1 text-emerald-300 font-bold">
                        <Lock className="w-3 h-3" />
                        مُقفل
                      </span>
                    ) : null}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Bottom Launch Bar (Locked until all 6 categories are drafted) */}
      <div className="surface-card rounded-2xl p-3.5 sm:p-5 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 sm:gap-4 sticky bottom-2 sm:bottom-3 z-20 shadow-lg border-[#C9A24D]/40">
        <div className="flex items-center gap-2.5 text-xs font-bold text-right min-w-0">
          {isDraftComplete ? (
            <>
              <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0" />
              <span className="text-emerald-900">
                اكتمل حجز الـ {totalRequiredCategories} أقسام ({picksPerTeam} لكل فريق) بإجمالي{' '}
                {totalBoardQuestionsEstimate} سؤالاً جديداً. جاهز للانطلاق!
              </span>
            </>
          ) : (
            <>
              <AlertCircle className="w-5 h-5 text-[#9B7729] shrink-0" />
              <span className="text-slate-700">
                دور <strong className="text-[#0B192C]">{activeDraftTeam?.name}</strong> لاختيار القسم (
                {activeDraftTeamPickNumber} من {picksPerTeam}) — متبقي{' '}
                {Math.max(0, totalRequiredCategories - draftPicks.length)} أقسام لتفعيل زر البدء.
              </span>
            </>
          )}
        </div>

        <button
          type="button"
          disabled={!isDraftComplete || starting}
          onPointerDown={(e) => {
            if (isDraftComplete && !starting) spawnTapRipple(e, 'gold');
          }}
          onClick={handleStartRound}
          className={`group w-full sm:w-auto min-h-[48px] px-6 sm:px-8 py-3 font-display font-extrabold text-sm rounded-xl flex items-center justify-center gap-2.5 whitespace-nowrap shadow-lg btn-tactile btn-ripple ${
            isDraftComplete && !starting
              ? 'bg-[#C9A24D] hover:bg-[#D9B768] hover:shadow-[0_0_25px_rgba(212,175,55,0.45)] text-[#0B192C] animate-gold-shimmer cursor-pointer'
              : 'bg-[#0B192C] disabled:opacity-40 disabled:cursor-not-allowed text-white'
          }`}
        >
          <Sparkles
            className={`w-4 h-4 shrink-0 transition-transform duration-300 group-hover:rotate-12 group-hover:scale-110 ${
              isDraftComplete && !starting ? 'text-[#0B192C]' : 'text-[#C9A24D]'
            }`}
          />
          <span>
            {starting
              ? 'جاري سحب الـ 36 سؤالاً...'
              : `ابدأ المسابقة (${totalBoardQuestionsEstimate || totalRequiredCategories * 6} سؤالاً)`}
          </span>
          <ArrowLeft className="w-4 h-4 shrink-0 transition-transform duration-200 group-hover:-translate-x-1" />
        </button>
      </div>
    </div>
  );
};

export default SelectionView;
