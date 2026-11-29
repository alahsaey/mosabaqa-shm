// Client-Side Logo Optimizer (<120 KB, 512x512 & 192x192), Local Boot Cache,
// and Non-Blocking Dynamic PWA Manifest / Favicon / Apple Touch Icon Manager

export interface DynamicPwaBrandingInput {
  logoUrl?: string;
  logo192Url?: string;
  logoUpdatedAt?: number;
  competitionName?: string;
  competitionSlogan?: string;
}

export interface OptimizedLogoResult {
  logo512: string;
  logo192: string;
  bytes512: number;
  bytes192: number;
  mimeType: 'image/webp' | 'image/png' | 'image/jpeg';
}

export interface CachedBrandingSnapshot {
  logoUrl?: string;
  logo192Url?: string;
  logoUpdatedAt?: number;
  competitionName?: string;
  competitionSlogan?: string;
}

const DEFAULT_FALLBACK_192 = '/pwa-192x192.png';
const DEFAULT_FALLBACK_512 = '/pwa-512x512.png';
const DEFAULT_FALLBACK_MASKABLE = '/pwa-maskable-512x512.png';
const DEFAULT_FALLBACK_APPLE = '/apple-touch-icon.png';

const BRANDING_CACHE_KEY = 'abf_cached_branding_v2';
const MAX_LOGO_512_BYTES = 115 * 1024; // Strictly under 120 KB
const MAX_LOGO_192_BYTES = 45 * 1024;

let currentManifestBlobUrl: string | null = null;
let lastAppliedSignature = '';
let pendingIdleHandle: number | null = null;

export function isValidCustomLogoUrl(url?: string): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (trimmed.includes('flaticon.com') || trimmed.includes('icons8.com')) return false;
  return (
    trimmed.startsWith('data:image/') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('/')
  );
}

export function appendLogoCacheBuster(url: string, version?: number | string): string {
  const trimmed = url.trim();
  if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith('blob:')) {
    return trimmed;
  }
  const stamp = version ? String(version) : String(Date.now());
  try {
    const base = typeof window !== 'undefined' ? window.location.origin : 'https://localhost';
    const parsed = new URL(trimmed, base);
    parsed.searchParams.set('v', stamp);
    if (trimmed.startsWith('/')) {
      return `${parsed.pathname}${parsed.search}${parsed.hash}`;
    }
    return parsed.toString();
  } catch {
    const clean = trimmed.replace(/([?&])v=\d+(&?)/, (_, sep, trail) => (trail ? sep : ''));
    const joiner = clean.includes('?') ? '&' : '?';
    return `${clean}${joiner}v=${stamp}`;
  }
}

export function stripLogoCacheBuster(url: string): string {
  const trimmed = url.trim();
  if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith('blob:')) return trimmed;
  try {
    const base = typeof window !== 'undefined' ? window.location.origin : 'https://localhost';
    const parsed = new URL(trimmed, base);
    parsed.searchParams.delete('v');
    if (trimmed.startsWith('/')) {
      return `${parsed.pathname}${parsed.search}${parsed.hash}`;
    }
    return parsed.toString();
  } catch {
    return trimmed;
  }
}

/**
 * Reads cached branding synchronously on Frame 0 so the splash/home UI never waits
 * for Firestore or network before displaying the saved logo and title.
 */
export function readCachedBranding(): CachedBrandingSnapshot {
  if (typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(BRANDING_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    return {
      logoUrl: typeof parsed.logoUrl === 'string' ? parsed.logoUrl : undefined,
      logo192Url: typeof parsed.logo192Url === 'string' ? parsed.logo192Url : undefined,
      logoUpdatedAt: typeof parsed.logoUpdatedAt === 'number' ? parsed.logoUpdatedAt : undefined,
      competitionName: typeof parsed.competitionName === 'string' ? parsed.competitionName : undefined,
      competitionSlogan:
        typeof parsed.competitionSlogan === 'string' ? parsed.competitionSlogan : undefined,
    };
  } catch {
    return {};
  }
}

export function writeCachedBranding(snapshot: CachedBrandingSnapshot): void {
  if (typeof window === 'undefined') return;
  try {
    const payload: CachedBrandingSnapshot = {
      logoUrl: snapshot.logoUrl || '',
      logo192Url: snapshot.logo192Url || '',
      logoUpdatedAt: snapshot.logoUpdatedAt,
      competitionName: snapshot.competitionName,
      competitionSlogan: snapshot.competitionSlogan,
    };
    const serialized = JSON.stringify(payload);
    // Guard against bloating localStorage (keep under ~240 KB)
    if (serialized.length <= 240_000) {
      localStorage.setItem(BRANDING_CACHE_KEY, serialized);
    } else {
      // Fallback: cache only the smaller 192px logo + metadata so startup stays instant
      const lightPayload: CachedBrandingSnapshot = {
        logoUrl: payload.logo192Url || '',
        logo192Url: payload.logo192Url || '',
        logoUpdatedAt: payload.logoUpdatedAt,
        competitionName: payload.competitionName,
        competitionSlogan: payload.competitionSlogan,
      };
      localStorage.setItem(BRANDING_CACHE_KEY, JSON.stringify(lightPayload));
    }
  } catch {
    // Ignore quota/private-mode storage errors
  }
}

function measureDataUrlBytes(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return dataUrl.length;
  const base64 = dataUrl.slice(commaIdx + 1);
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((base64.length * 3) / 4) - padding);
}

function loadImageForCanvas(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (!src.startsWith('data:') && !src.startsWith('blob:')) {
      img.crossOrigin = 'anonymous';
    }
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to load logo image'));
    img.src = src;
  });
}

function drawSquareToCanvas(
  img: HTMLImageElement,
  size: number,
  options?: { backgroundColor?: string; paddingRatio?: number }
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const bg = options?.backgroundColor || '#0B192C';
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, size, size);

  const iw = img.naturalWidth || img.width || size;
  const ih = img.naturalHeight || img.height || size;
  const paddingRatio = options?.paddingRatio ?? 0;

  if (paddingRatio > 0) {
    const pad = Math.round(size * paddingRatio);
    const box = size - pad * 2;
    const scale = Math.min(box / iw, box / ih);
    const w = iw * scale;
    const h = ih * scale;
    ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
  } else {
    // Center-crop square cover
    const side = Math.min(iw, ih);
    const sx = (iw - side) / 2;
    const sy = (ih - side) / 2;
    ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);
  }

  return canvas;
}

function encodeCanvasUnderLimit(
  canvas: HTMLCanvasElement,
  maxBytes: number
): { dataUrl: string; bytes: number; mimeType: 'image/webp' | 'image/png' | 'image/jpeg' } {
  // 1. Try crisp lossless PNG first if it naturally fits under the target byte budget
  const pngUrl = canvas.toDataURL('image/png');
  const pngBytes = measureDataUrlBytes(pngUrl);
  if (pngBytes <= maxBytes) {
    return { dataUrl: pngUrl, bytes: pngBytes, mimeType: 'image/png' };
  }

  // 2. Try modern WebP with adaptive quality stepping to stay strictly under maxBytes (< 120 KB)
  const webpQualities = [0.88, 0.80, 0.72, 0.64, 0.56, 0.48, 0.40, 0.32];
  let bestWebp: { dataUrl: string; bytes: number } | null = null;
  for (const q of webpQualities) {
    const webpUrl = canvas.toDataURL('image/webp', q);
    if (!webpUrl.startsWith('data:image/webp')) break; // Browser lacks WebP canvas export
    const bytes = measureDataUrlBytes(webpUrl);
    bestWebp = { dataUrl: webpUrl, bytes };
    if (bytes <= maxBytes) {
      return { dataUrl: webpUrl, bytes, mimeType: 'image/webp' };
    }
  }

  // 3. Fallback to JPEG adaptive compression if WebP is unavailable or still over budget
  const jpegQualities = [0.84, 0.74, 0.64, 0.54, 0.44, 0.36];
  let bestJpeg: { dataUrl: string; bytes: number } | null = null;
  for (const q of jpegQualities) {
    const jpegUrl = canvas.toDataURL('image/jpeg', q);
    const bytes = measureDataUrlBytes(jpegUrl);
    bestJpeg = { dataUrl: jpegUrl, bytes };
    if (bytes <= maxBytes) {
      return { dataUrl: jpegUrl, bytes, mimeType: 'image/jpeg' };
    }
  }

  if (bestWebp && (!bestJpeg || bestWebp.bytes <= bestJpeg.bytes)) {
    return { dataUrl: bestWebp.dataUrl, bytes: bestWebp.bytes, mimeType: 'image/webp' };
  }
  if (bestJpeg) {
    return { dataUrl: bestJpeg.dataUrl, bytes: bestJpeg.bytes, mimeType: 'image/jpeg' };
  }
  return { dataUrl: pngUrl, bytes: pngBytes, mimeType: 'image/png' };
}

/**
 * Client-Side Logo Optimizer:
 * Automatically resizes any uploaded image via HTML5 <canvas> into standard PWA sizes
 * (512x512 and 192x192) and compresses to < 120 KB (PNG/WebP) to guarantee fast mobile boot.
 */
export async function optimizeLogoImage(file: File): Promise<OptimizedLogoResult> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadImageForCanvas(objectUrl);

    const canvas512 = drawSquareToCanvas(img, 512, { backgroundColor: '#0B192C' });
    const out512 = encodeCanvasUnderLimit(canvas512, MAX_LOGO_512_BYTES);

    const canvas192 = drawSquareToCanvas(img, 192, { backgroundColor: '#0B192C' });
    const out192 = encodeCanvasUnderLimit(canvas192, MAX_LOGO_192_BYTES);

    return {
      logo512: out512.dataUrl,
      logo192: out192.dataUrl,
      bytes512: out512.bytes,
      bytes192: out192.bytes,
      mimeType: out512.mimeType,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Backward-compatible wrapper returning the optimized 512x512 data URL (< 120 KB).
 */
export async function processUploadedLogoFile(file: File): Promise<string> {
  const optimized = await optimizeLogoImage(file);
  return optimized.logo512;
}

function upsertHeadLink(rel: string, attrs: Record<string, string>) {
  const head = document.head;
  if (!head) return;

  const existing = Array.from(head.querySelectorAll(`link[rel="${rel}"]`));
  let linkEl = existing[0] as HTMLLinkElement | undefined;
  if (!linkEl) {
    linkEl = document.createElement('link');
    linkEl.rel = rel;
    head.appendChild(linkEl);
  }
  existing.slice(1).forEach((el) => el.remove());

  Object.entries(attrs).forEach(([k, v]) => {
    linkEl!.setAttribute(k, v);
  });
}

function upsertMeta(name: string, content: string, isProperty = false) {
  const head = document.head;
  if (!head) return;
  const selector = isProperty ? `meta[property="${name}"]` : `meta[name="${name}"]`;
  let meta = head.querySelector(selector) as HTMLMetaElement | null;
  if (!meta) {
    meta = document.createElement('meta');
    if (isProperty) meta.setAttribute('property', name);
    else meta.setAttribute('name', name);
    head.appendChild(meta);
  }
  meta.setAttribute('content', content);
}

function makeShortName(fullName: string): string {
  const cleaned = fullName.replace(/^مسابقة\s+/, '').trim() || 'ابوالفواطم';
  return cleaned.length <= 12 ? cleaned : cleaned.slice(0, 12).trim();
}

function inferImageMimeType(url: string): string {
  if (url.startsWith('data:image/webp') || /\.webp(\?|$)/i.test(url)) return 'image/webp';
  if (url.startsWith('data:image/png') || /\.png(\?|$)/i.test(url)) return 'image/png';
  if (url.startsWith('data:image/svg') || /\.svg(\?|$)/i.test(url)) return 'image/svg+xml';
  return 'image/jpeg';
}

export function notifyServiceWorkerIconUpdate(version: number | string) {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  try {
    // Non-blocking: purge only the small dynamic branding cache and nudge SW update check
    if ('caches' in window) {
      caches.delete('pwa-branding-fresh').catch(() => {});
    }
    navigator.serviceWorker
      .getRegistration()
      .then((reg) => {
        if (!reg) return;
        reg.active?.postMessage({ type: 'INVALIDATE_PWA_ICONS', version });
        reg.update().catch(() => {});
      })
      .catch(() => {});
  } catch {}
}

function scheduleIdle(task: () => void): void {
  if (typeof window === 'undefined') return;
  if (pendingIdleHandle !== null) {
    if ('cancelIdleCallback' in window && typeof (window as any).cancelIdleCallback === 'function') {
      (window as any).cancelIdleCallback(pendingIdleHandle);
    } else {
      window.clearTimeout(pendingIdleHandle);
    }
    pendingIdleHandle = null;
  }

  if ('requestIdleCallback' in window && typeof (window as any).requestIdleCallback === 'function') {
    pendingIdleHandle = (window as any).requestIdleCallback(
      () => {
        pendingIdleHandle = null;
        task();
      },
      { timeout: 1200 }
    );
  } else {
    pendingIdleHandle = window.setTimeout(() => {
      pendingIdleHandle = null;
      task();
    }, 150);
  }
}

/**
 * Non-blocking Dynamic PWA Branding Updater:
 * 1. Persists lightweight branding into localStorage for instant Frame-0 boot.
 * 2. Immediately refreshes <link rel="icon">, <link rel="apple-touch-icon">, and <title>
 *    with `?v=timestamp` cache-busting (without blocking main thread on heavy canvas work).
 * 3. Updates <link rel="manifest"> asynchronously during browser idle time so mobile splash
 *    dismissal and UI hydration are never stalled.
 */
export async function syncDynamicPwaBranding(input: DynamicPwaBrandingInput): Promise<void> {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  const name = (input.competitionName || 'مسابقة ابوالفواطم').trim();
  const shortName = makeShortName(name);
  const description = (
    input.competitionSlogan || 'منصة مسابقات ثقافية تفاعلية بنظام الفرق والجولات'
  ).trim();
  const version = input.logoUpdatedAt || 1;
  const hasCustomLogo = isValidCustomLogoUrl(input.logoUrl);
  const hasCustom192 = isValidCustomLogoUrl(input.logo192Url);

  const signature = `${name}|${description}|${version}|${hasCustomLogo ? input.logoUrl?.slice(0, 64) : 'default'}|${hasCustom192 ? '192' : 'no192'}`;
  if (signature === lastAppliedSignature) return;
  lastAppliedSignature = signature;

  // Persist to local cache for instant next startup
  writeCachedBranding({
    logoUrl: hasCustomLogo ? input.logoUrl : '',
    logo192Url: hasCustom192 ? input.logo192Url : '',
    logoUpdatedAt: version,
    competitionName: name,
    competitionSlogan: description,
  });

  const origin = window.location.origin;

  // Immediate lightweight head metadata updates
  document.title = `${name} | المنصة الثقافية التفاعلية`;
  upsertMeta('apple-mobile-web-app-title', shortName);
  upsertMeta('og:title', `${name} | المنصة الثقافية التفاعلية`, true);

  const toAbsoluteVersioned = (raw: string): string => {
    const busted = appendLogoCacheBuster(raw, version);
    if (busted.startsWith('/')) return `${origin}${busted}`;
    return busted;
  };

  const icon512 =
    hasCustomLogo && input.logoUrl
      ? toAbsoluteVersioned(input.logoUrl)
      : `${origin}${appendLogoCacheBuster(DEFAULT_FALLBACK_512, version)}`;

  const icon192 =
    hasCustom192 && input.logo192Url
      ? toAbsoluteVersioned(input.logo192Url)
      : hasCustomLogo && input.logoUrl
        ? icon512
        : `${origin}${appendLogoCacheBuster(DEFAULT_FALLBACK_192, version)}`;

  const iconMaskable512 = `${origin}${appendLogoCacheBuster(DEFAULT_FALLBACK_MASKABLE, version)}`;
  const appleTouchIcon =
    hasCustom192 && input.logo192Url
      ? icon192
      : hasCustomLogo && input.logoUrl
        ? icon512
        : `${origin}${appendLogoCacheBuster(DEFAULT_FALLBACK_APPLE, version)}`;

  const type192 = inferImageMimeType(icon192);
  const type512 = inferImageMimeType(icon512);

  // 1. Live Favicon & Apple Touch Icon update (instant, zero canvas stall)
  upsertHeadLink('icon', { type: type192, sizes: '192x192', href: icon192 });
  upsertHeadLink('shortcut icon', { type: type192, href: icon192 });
  upsertHeadLink('apple-touch-icon', { sizes: '180x180', href: appleTouchIcon });

  // 2. Defer dynamic manifest Blob replacement to idle time (non-blocking mobile startup)
  scheduleIdle(() => {
    try {
      // Only use Blob manifest when a custom logo or custom name overrides the static manifest.json
      const isDefaultBranding = !hasCustomLogo && name === 'مسابقة ابوالفواطم';
      let manifestLink =
        (document.getElementById('dynamic-manifest-link') as HTMLLinkElement | null) ||
        (document.querySelector('link[rel="manifest"]') as HTMLLinkElement | null);

      if (!manifestLink) {
        manifestLink = document.createElement('link');
        manifestLink.id = 'dynamic-manifest-link';
        manifestLink.rel = 'manifest';
        document.head.appendChild(manifestLink);
      }

      if (isDefaultBranding) {
        manifestLink.href = `/manifest.json?v=${version}`;
        return;
      }

      const manifestPayload = {
        id: `${origin}/`,
        name,
        short_name: shortName,
        description,
        start_url: `${origin}/`,
        scope: `${origin}/`,
        display: 'standalone',
        background_color: '#FAF7F2',
        theme_color: '#0B192C',
        orientation: 'any',
        dir: 'rtl',
        lang: 'ar',
        icons: [
          {
            src: icon192,
            sizes: '192x192',
            type: type192,
            purpose: 'any',
          },
          {
            src: icon512,
            sizes: '512x512',
            type: type512,
            purpose: 'any',
          },
          {
            src: iconMaskable512,
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      };

      const blob = new Blob([JSON.stringify(manifestPayload)], {
        type: 'application/manifest+json',
      });
      const nextBlobUrl = URL.createObjectURL(blob);
      const oldBlobUrl = currentManifestBlobUrl;
      currentManifestBlobUrl = nextBlobUrl;

      manifestLink.href = nextBlobUrl;

      if (oldBlobUrl) {
        window.setTimeout(() => URL.revokeObjectURL(oldBlobUrl), 5000);
      }
    } catch {
      // Silently preserve default /manifest.json if Blob URL fails
    }

    // 3. Flush only the lightweight branding cache without blocking UI
    notifyServiceWorkerIconUpdate(version);
  });
}
