import React from 'react';
import {
  Play,
  RotateCcw,
  BookOpen,
  Users,
  Clock,
  Award,
  CheckCircle2,
  ShieldCheck,
  Settings,
  Layers,
  Sparkles,
} from 'lucide-react';
import { Category, CompetitionConfig, ScoringSettings } from '../../types';
import { BRAND_ASSETS, getBespokeCategoryImage, resolveCategoryImage } from '../../lib/assets';
import { spawnTapRipple } from '../../lib/ripple';
import { BrandIcon } from '../ui/BrandIcon';
import { DIFFICULTY_LABELS } from '../../constants';

interface HomeViewProps {
  competitionName: string;
  competitionSlogan: string;
  logoUrl?: string;
  categories: Category[];
  approvedSourcesCount: number;
  completedSessionsCount: number;
  dbConnected: 'connecting' | 'connected' | 'error';
  hasSavedActiveGame: boolean;
  competitionConfig: CompetitionConfig;
  scoringSettings: ScoringSettings;
  onStartNewGame: () => void;
  onResumeGame: () => void;
  onOpenSettings: () => void;
  onOpenAdmin: () => void;
}

export const HomeView: React.FC<HomeViewProps> = ({
  competitionName,
  competitionSlogan,
  logoUrl,
  categories,
  approvedSourcesCount,
  completedSessionsCount,
  dbConnected,
  hasSavedActiveGame,
  competitionConfig,
  scoringSettings,
  onStartNewGame,
  onResumeGame,
  onOpenSettings,
  onOpenAdmin,
}) => {
  const activeCategories = categories.filter((c) => c.isActive !== false);
  const totalApprovedQuestions = activeCategories.reduce(
    (sum, cat) =>
      sum +
      (cat.questions || []).filter((q) => !q.reviewStatus || q.reviewStatus === 'approved').length,
    0
  );

  const resolvedLogo =
    logoUrl && logoUrl.trim() && !logoUrl.includes('flaticon.com') && !logoUrl.includes('icons8.com')
      ? logoUrl
      : BRAND_ASSETS.emblem;

  return (
    <div className="space-y-8 sm:space-y-12 pb-12 sm:pb-16">
      {/* Hero Broadcast Stage Section */}
      <section className="relative overflow-hidden rounded-2xl sm:rounded-3xl bg-[#0B192C] text-[#FAF7F2] border border-[#C9A24D]/35 shadow-xl">
        <div
          className="absolute inset-0 opacity-25 bg-cover bg-center pointer-events-none"
          style={{ backgroundImage: `url(${BRAND_ASSETS.heroStage})` }}
        />
        <div className="absolute inset-0 bg-gradient-to-l from-[#0B192C] via-[#0B192C]/92 to-[#0B192C]/75 pointer-events-none" />

        <div className="relative z-10 px-4 py-7 sm:px-10 sm:py-12 lg:px-14 lg:py-14 grid grid-cols-1 lg:grid-cols-12 gap-6 sm:gap-8 items-center">
          <div className="lg:col-span-8 space-y-5 text-right min-w-0">
            <div className="flex items-center gap-3.5 sm:gap-4 min-w-0">
              <img
                src={resolvedLogo}
                alt={competitionName}
                width={128}
                height={128}
                decoding="async"
                loading="eager"
                className="w-20 h-20 sm:w-28 sm:h-28 md:w-32 md:h-32 rounded-2xl object-contain p-1.5 border-2 border-[#C9A24D]/70 shadow-lg bg-[#0B192C] shrink-0"
                onError={(e) => {
                  e.currentTarget.src = BRAND_ASSETS.emblem;
                }}
              />
              <div className="min-w-0">
                <p className="text-xs sm:text-sm font-bold text-[#D9B768] tracking-wide">
                  المنصة الثقافية التلفزيونية التفاعلية
                </p>
                <h1 className="font-display font-black fluid-hero-title text-white mt-1">
                  {competitionName}
                </h1>
              </div>
            </div>

            <p className="text-sm sm:text-lg text-[#FAF7F2]/85 max-w-2xl leading-relaxed font-medium">
              {competitionSlogan}
            </p>

            {/* Primary Actions (min 48px touch height) */}
            <div className="flex flex-wrap items-center gap-2.5 sm:gap-3 pt-1">
              <button
                type="button"
                onPointerDown={(e) => spawnTapRipple(e, 'gold')}
                onClick={onStartNewGame}
                className="group w-full sm:w-auto min-h-[48px] px-6 sm:px-7 py-3.5 bg-[#C9A24D] hover:bg-[#D9B768] hover:shadow-[0_0_25px_rgba(212,175,55,0.45)] text-[#0B192C] font-display font-extrabold text-base sm:text-lg rounded-2xl shadow-lg btn-tactile animate-gold-shimmer btn-ripple flex items-center justify-center gap-2.5 cursor-pointer"
              >
                <Play className="w-5 h-5 fill-current shrink-0 transition-transform duration-200 group-hover:scale-110 group-hover:-translate-x-0.5" />
                <span>بدء مسابقة جديدة</span>
              </button>

              {hasSavedActiveGame && (
                <button
                  type="button"
                  onPointerDown={(e) => spawnTapRipple(e, 'light')}
                  onClick={onResumeGame}
                  className="group w-full sm:w-auto min-h-[48px] px-5 sm:px-6 py-3.5 bg-[#13253E] hover:bg-[#1D3554] hover:border-[#C9A24D] text-[#FAF7F2] border border-[#C9A24D]/45 font-bold text-sm sm:text-base rounded-2xl btn-tactile btn-ripple flex items-center justify-center gap-2 cursor-pointer"
                >
                  <RotateCcw className="w-4 h-4 text-[#C9A24D] shrink-0 transition-transform duration-300 group-hover:-rotate-45" />
                  <span>استئناف المسابقة الحالية</span>
                </button>
              )}

              <button
                type="button"
                onPointerDown={(e) => spawnTapRipple(e, 'light')}
                onClick={onOpenSettings}
                className="group w-full sm:w-auto min-h-[48px] px-5 py-3.5 bg-white/10 hover:bg-white/15 text-white border border-white/15 font-semibold text-sm rounded-2xl btn-tactile btn-ripple flex items-center justify-center gap-2 cursor-pointer"
              >
                <Settings className="w-4 h-4 text-[#C9A24D] shrink-0 transition-transform duration-300 group-hover:rotate-45" />
                <span>خيارات المسابقة</span>
              </button>
            </div>
          </div>

          {/* Right/End Readout Panel */}
          <div className="lg:col-span-4 bg-[#13253E]/90 border border-[#C9A24D]/30 rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <span className="text-xs font-bold text-[#D9B768]">جاهزية المنصة والاتصال</span>
              <span
                className={`text-xs font-bold flex items-center gap-1.5 ${
                  dbConnected === 'connected'
                    ? 'text-emerald-300'
                    : dbConnected === 'connecting'
                      ? 'text-[#D9B768]'
                      : 'text-rose-300'
                }`}
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                {dbConnected === 'connected' ? 'متصل بالسحابة' : dbConnected === 'connecting' ? 'جاري التحقق' : 'وضع محلي'}
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-2 gap-3 text-right">
              <div className="p-3 rounded-xl bg-[#0B192C]/70 border border-white/10">
                <div className="text-2xl font-extrabold text-white tabular-nums">{activeCategories.length}</div>
                <div className="text-xs text-slate-300 mt-0.5">الأقسام النشطة</div>
              </div>
              <div className="p-3 rounded-xl bg-[#0B192C]/70 border border-white/10">
                <div className="text-2xl font-extrabold text-[#D9B768] tabular-nums">{totalApprovedQuestions}</div>
                <div className="text-xs text-slate-300 mt-0.5">أسئلة معتمدة</div>
              </div>
              <div className="p-3 rounded-xl bg-[#0B192C]/70 border border-white/10">
                <div className="text-2xl font-extrabold text-emerald-300 tabular-nums">{approvedSourcesCount}</div>
                <div className="text-xs text-slate-300 mt-0.5">مصادر موثقة</div>
              </div>
              <div className="p-3 rounded-xl bg-[#0B192C]/70 border border-white/10">
                <div className="text-2xl font-extrabold text-white tabular-nums">{completedSessionsCount}</div>
                <div className="text-xs text-slate-300 mt-0.5">مسابقات مكتملة</div>
              </div>
            </div>

            <button
              type="button"
              onPointerDown={(e) => spawnTapRipple(e, 'light')}
              onClick={onOpenAdmin}
              className="w-full py-2.5 px-4 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-bold text-[#D9B768] flex items-center justify-center gap-2 btn-tactile btn-ripple cursor-pointer"
            >
              <ShieldCheck className="w-4 h-4" />
              <span>بوابة المشرف والمصادر المعتمدة</span>
            </button>
          </div>
        </div>
      </section>

      {/* How to Play & Competition Format */}
      <section className="space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
          <div>
            <h2 className="font-display font-extrabold text-2xl text-[#0B192C]">نظام المسابقة وآلية اللعب</h2>
            <p className="text-sm text-slate-600 mt-1">
              منافسة ثقافية منظمة بنظام الفرق والجولات الموثقة بالمصادر الشيعية المعتمدة
            </p>
          </div>
          <span className="text-xs font-semibold text-[#9B7729]">
            {competitionConfig.teamCount} فرق • {competitionConfig.categoriesPerTeam} أقسام لكل فريق • 60 ث للفريق الأول و30 ث للثاني
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          <div className="surface-card rounded-2xl p-6 space-y-3">
            <div className="w-11 h-11 rounded-xl bg-[#0B192C] text-[#C9A24D] flex items-center justify-center">
              <Users className="w-5 h-5" />
            </div>
            <h3 className="font-display font-bold text-lg text-[#0B192C]">١. تجهيز الفريقين والمشاركين</h3>
            <p className="text-sm text-slate-600 leading-relaxed">
              تسمية الفريقين، إضافة أسماء المتسابقين المشاركين في كل فريق، وتخصيص ألوان الهوية قبل انطلاق الجولة.
            </p>
          </div>

          <div className="surface-card rounded-2xl p-6 space-y-3">
            <div className="w-11 h-11 rounded-xl bg-[#0B192C] text-[#C9A24D] flex items-center justify-center">
              <Layers className="w-5 h-5" />
            </div>
            <h3 className="font-display font-bold text-lg text-[#0B192C]">
              ٢. اختيار {competitionConfig.categoriesPerTeam} أقسام لكل فريق
            </h3>
            <p className="text-sm text-slate-600 leading-relaxed">
              يختار كل فريق {competitionConfig.categoriesPerTeam} أقسام ثقافية من القائمة المعتمدة، مع مراجعة وتأكيد الاختيارات قبل البدء.
            </p>
          </div>

          <div className="surface-card rounded-2xl p-6 space-y-3">
            <div className="w-11 h-11 rounded-xl bg-[#0B192C] text-[#C9A24D] flex items-center justify-center">
              <Award className="w-5 h-5" />
            </div>
            <h3 className="font-display font-bold text-lg text-[#0B192C]">٣. منصة الأسئلة والتتويج</h3>
            <p className="text-sm text-slate-600 leading-relaxed">
              تظهر الأسئلة بمؤقت زمني مزدوج (60 ث للأول و30 ث للثاني)، ونقاط مرنة تبدأ من {scoringSettings.easyPoints} نقطة، وصولاً لمنصة التتويج وإصدار الشهادات.
            </p>
          </div>
        </div>
      </section>

      {/* Cultural Categories Showcase */}
      <section className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display font-extrabold text-2xl text-[#0B192C]">الأقسام الثقافية المتاحة</h2>
            <p className="text-sm text-slate-600 mt-1">
              مختارة وموثقة بمصادر شيعية معتمدة ومراجعة إدارياً لضمان الدقة العلمية
            </p>
          </div>
          <button
            type="button"
            onPointerDown={(e) => spawnTapRipple(e, 'gold')}
            onClick={onStartNewGame}
            className="group px-4 py-2.5 bg-[#0B192C] hover:bg-[#13253E] hover:shadow-[0_0_20px_rgba(201,162,77,0.3)] text-white text-xs font-bold rounded-xl btn-tactile btn-ripple flex items-center gap-2 cursor-pointer"
          >
            <Sparkles className="w-4 h-4 text-[#C9A24D] transition-transform duration-300 group-hover:rotate-12 group-hover:scale-110" />
            <span>اختيار الأقسام والبدء</span>
          </button>
        </div>

        {activeCategories.length === 0 ? (
          <div className="surface-card rounded-2xl p-10 text-center text-slate-500">
            <BookOpen className="w-10 h-10 mx-auto text-slate-300 mb-3" />
            <p className="font-bold">لا توجد أقسام نشطة حالياً. يمكن للمشرف إضافة وتفعيل الأقسام من لوحة التحكم.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-5">
            {activeCategories.map((cat) => {
              const approvedCount = (cat.questions || []).filter(
                (q) => !q.reviewStatus || q.reviewStatus === 'approved'
              ).length;
              const imgSrc = resolveCategoryImage(cat);

              return (
                <div
                  key={cat.id}
                  className="surface-card rounded-2xl overflow-hidden flex flex-col hover:border-[#C9A24D] gpu-interactive"
                >
                  <div className="relative aspect-video w-full bg-[#0B192C] overflow-hidden">
                    <img
                      src={imgSrc}
                      alt={cat.name}
                      loading="lazy"
                      decoding="async"
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover opacity-85"
                      onError={(e) => {
                        e.currentTarget.src = getBespokeCategoryImage(cat);
                      }}
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-[#0B192C] via-[#0B192C]/35 to-transparent" />
                    <div className="absolute bottom-3 right-3 left-3 flex items-center justify-between text-white">
                      <span className="text-xs font-bold text-[#D9B768]">{cat.group || 'عام'}</span>
                      <span className="text-xs font-mono text-white/90 tabular-nums">{approvedCount} سؤال</span>
                    </div>
                  </div>

                  <div className="p-4 flex-1 flex flex-col justify-between space-y-3 text-right">
                    <div>
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="w-7 h-7 rounded-lg bg-[#F3EFE6] text-[#0B192C] flex items-center justify-center shrink-0">
                          <BrandIcon name={cat.iconUrl} className="w-4 h-4" />
                        </span>
                        <h3 className="font-display font-bold text-base text-[#0B192C] truncate">{cat.name}</h3>
                      </div>
                      <p className="text-xs text-slate-600 mt-2 line-clamp-2 leading-relaxed">
                        {cat.description || 'أسئلة ثقافية ومعرفية متدرجة الصعوبة ومربوطة بالمراجع المعتمدة.'}
                      </p>
                    </div>

                    <div className="pt-2 border-t border-[#E6DFD1] flex items-center justify-between text-[11px] text-slate-500 font-semibold">
                      <span>المستوى: {DIFFICULTY_LABELS[cat.difficulty || 'medium']}</span>
                      <span className="flex items-center gap-1">
                        <Clock className="w-3 h-3 text-[#9B7729]" />
                        60 / 30 ث
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};

export default HomeView;
