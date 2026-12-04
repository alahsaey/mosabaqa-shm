import React from 'react';
import {
  Volume2,
  VolumeX,
  Tv,
  Minimize2,
  BarChart3,
  History,
  Settings,
  ShieldCheck,
  Home,
  Wifi,
  WifiOff,
  Loader2,
} from 'lucide-react';
import { BRAND_ASSETS } from '../../lib/assets';
import { spawnTapRipple } from '../../lib/ripple';
import { isValidCustomLogoUrl } from '../../services/pwaBrandingService';
import { PWAInstallButton } from './PWAInstallButton';

interface SiteHeaderProps {
  competitionName: string;
  logoUrl?: string;
  dbConnected: 'connecting' | 'connected' | 'error';
  enableSounds: boolean;
  onToggleSounds: () => void;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
  isTvBroadcastMode?: boolean;
  onToggleTvBroadcastMode?: () => void;
  onGoHome: () => void;
  onOpenStats: () => void;
  onOpenRecent: () => void;
  onOpenSettings: () => void;
  onOpenAdmin: () => void;
  isAdmin: boolean;
  adminEmail?: string;
  stageLabel?: string;
  hideControlsInTv?: boolean;
}

export const SiteHeader: React.FC<SiteHeaderProps> = ({
  competitionName,
  logoUrl,
  dbConnected,
  enableSounds,
  onToggleSounds,
  isFullscreen,
  onToggleFullscreen,
  isTvBroadcastMode = false,
  onToggleTvBroadcastMode,
  onGoHome,
  onOpenStats,
  onOpenRecent,
  onOpenSettings,
  onOpenAdmin,
  isAdmin,
  stageLabel,
  hideControlsInTv = false,
}) => {
  if (hideControlsInTv) return null;

  const resolvedLogo = isValidCustomLogoUrl(logoUrl) ? logoUrl! : BRAND_ASSETS.emblem;
  const tvActive = Boolean(isTvBroadcastMode || isFullscreen);
  const handleTvToggle = onToggleTvBroadcastMode || onToggleFullscreen;

  return (
    <header
      className={`sticky top-0 z-50 w-full max-w-[100vw] border-b shadow-sm transition-colors duration-150 ${
        isTvBroadcastMode
          ? 'bg-[#050C18] text-white border-[#F4D98E]/50'
          : 'bg-[#0B192C] text-[#FAF7F2] border-[#C9A24D]/30'
      }`}
    >
      <div className="max-w-[1800px] mx-auto px-2.5 sm:px-5 h-14 sm:h-16 flex items-center justify-between gap-2 min-w-0">
        {/* Zone 1: Brand Identity (Responsive truncate so it never overflows on 360px phones) */}
        <button
          type="button"
          onClick={onGoHome}
          className="flex items-center gap-2 sm:gap-3 text-right hover:opacity-90 btn-tactile active:scale-90 cursor-pointer min-w-0 shrink"
        >
          <img
            src={resolvedLogo}
            alt={competitionName}
            width={40}
            height={40}
            decoding="async"
            loading="eager"
            className="w-10 h-10 object-contain rounded-lg p-0.5 border border-[#C9A24D]/60 bg-[#0B192C] shrink-0"
            onError={(e) => {
              e.currentTarget.src = BRAND_ASSETS.emblem;
            }}
          />
          <span className="font-display font-extrabold text-sm sm:text-base lg:text-lg text-[#FAF7F2] truncate max-w-[125px] min-[400px]:max-w-[170px] sm:max-w-none">
            {competitionName}
          </span>
        </button>

        {/* Zone 2: Stage / Connection (Desktop only) */}
        <div className="hidden lg:flex items-center gap-4 text-xs font-medium text-[#FAF7F2]/80 shrink-0">
          {stageLabel && (
            <span className="text-[#D9B768] font-semibold whitespace-nowrap">{stageLabel}</span>
          )}
          <span className="flex items-center gap-1.5 whitespace-nowrap">
            {dbConnected === 'connected' ? (
              <>
                <Wifi className="w-3.5 h-3.5 text-emerald-400" />
                <span>متصل</span>
              </>
            ) : dbConnected === 'connecting' ? (
              <>
                <Loader2 className="w-3.5 h-3.5 text-[#D9B768] animate-spin" />
                <span>اتصال...</span>
              </>
            ) : (
              <>
                <WifiOff className="w-3.5 h-3.5 text-rose-400" />
                <span>محلي</span>
              </>
            )}
          </span>
        </div>

        {/* Zone 3: Navigation & TV Broadcast Controls (Single-line, touch-friendly >=40px) */}
        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onGoHome}
            title="الرئيسية"
            aria-label="الرئيسية"
            className="hidden min-[400px]:inline-flex items-center justify-center w-10 h-10 rounded-lg text-[#FAF7F2]/80 hover:text-[#FAF7F2] hover:bg-white/10 btn-tactile active:scale-90 cursor-pointer"
          >
            <Home className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={onOpenRecent}
            title="سجل المسابقات"
            className="hidden md:inline-flex items-center gap-1.5 px-2.5 h-10 rounded-lg text-xs font-semibold text-[#FAF7F2]/85 hover:text-[#FAF7F2] hover:bg-white/10 btn-tactile active:scale-90 whitespace-nowrap cursor-pointer"
          >
            <History className="w-4 h-4 text-[#C9A24D]" />
            <span>السجل</span>
          </button>

          <button
            type="button"
            onClick={onOpenStats}
            title="الإحصائيات"
            className="hidden md:inline-flex items-center gap-1.5 px-2.5 h-10 rounded-lg text-xs font-semibold text-[#FAF7F2]/85 hover:text-[#FAF7F2] hover:bg-white/10 btn-tactile active:scale-90 whitespace-nowrap cursor-pointer"
          >
            <BarChart3 className="w-4 h-4 text-[#C9A24D]" />
            <span>الإحصائيات</span>
          </button>

          <button
            type="button"
            onClick={onToggleSounds}
            title={enableSounds ? 'كتم الصوت' : 'تفعيل الصوت'}
            aria-label={enableSounds ? 'كتم الصوت' : 'تفعيل الصوت'}
            className="inline-flex items-center justify-center w-10 h-10 rounded-lg text-[#FAF7F2]/80 hover:text-[#FAF7F2] hover:bg-white/10 btn-tactile active:scale-90 cursor-pointer"
          >
            {enableSounds ? (
              <Volume2 className="w-4 h-4 text-[#C9A24D]" />
            ) : (
              <VolumeX className="w-4 h-4 text-slate-400" />
            )}
          </button>

          {/* TV Broadcast Mode / Fullscreen Toggle (Visible on Mobile + Tablet + Desktop for 65"+ Casting) */}
          <button
            type="button"
            onPointerDown={(e) => spawnTapRipple(e, tvActive ? 'gold' : 'light')}
            onClick={handleTvToggle}
            title={tvActive ? 'إنهاء وضع العرض التلفزيوني' : 'وضع العرض التلفزيوني / ملء الشاشة (+25% خط)'}
            aria-label="وضع العرض التلفزيوني وملء الشاشة"
            aria-pressed={tvActive}
            className={`inline-flex items-center justify-center gap-1.5 h-10 px-2.5 rounded-lg text-xs font-bold border btn-tactile btn-ripple active:scale-90 whitespace-nowrap cursor-pointer ${
              tvActive
                ? 'bg-[#C9A24D] border-[#F4D98E] text-[#0B192C] hover:shadow-[0_0_18px_rgba(212,175,55,0.45)]'
                : 'bg-white/10 border-[#C9A24D]/40 text-[#F4D98E] hover:bg-white/20'
            }`}
          >
            {tvActive ? <Minimize2 className="w-4 h-4 shrink-0" /> : <Tv className="w-4 h-4 shrink-0" />}
            <span className="hidden sm:inline">{tvActive ? 'إنهاء البث' : 'وضع التلفاز'}</span>
          </button>

          <button
            type="button"
            onClick={onOpenSettings}
            title="خيارات المسابقة"
            aria-label="خيارات المسابقة"
            className="group inline-flex items-center justify-center w-10 h-10 rounded-lg text-[#FAF7F2]/80 hover:text-[#FAF7F2] hover:bg-white/10 btn-tactile active:scale-90 cursor-pointer"
          >
            <Settings className="w-4 h-4 transition-transform duration-300 group-hover:rotate-45" />
          </button>

          <div className="hidden sm:block">
            <PWAInstallButton competitionName={competitionName} logoUrl={logoUrl} variant="header" />
          </div>

          <button
            type="button"
            onPointerDown={(e) => spawnTapRipple(e, 'gold')}
            onClick={onOpenAdmin}
            className="inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3 h-10 rounded-lg text-xs font-bold bg-[#C9A24D] hover:bg-[#D9B768] hover:shadow-[0_0_18px_rgba(212,175,55,0.45)] text-[#0B192C] btn-tactile btn-ripple active:scale-90 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ShieldCheck className="w-4 h-4 shrink-0" />
            <span className="hidden min-[360px]:inline">{isAdmin ? 'الإدارة' : 'المشرف'}</span>
          </button>
        </div>
      </div>
    </header>
  );
};

export default SiteHeader;
