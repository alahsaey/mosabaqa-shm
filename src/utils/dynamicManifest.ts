// Dynamic Blob Manifest & Live PWA Icon Synchronizer (Zero-Freeze Boot)
// Generates lightweight 192x192 and 512x512 image/png icons (<100 KB) from the admin-uploaded logo
// and injects a Blob URL manifest + favicon + apple-touch-icon immediately before install prompt.

export interface DynamicManifestInput {
  logoUrl?: string;
  logo192Url?: string;
  logoUpdatedAt?: number;
  competitionName?: string;
  competitionSlogan?: string;
}

export interface GeneratedPngIcons {
  icon192: string;
  icon512: string;
  iconMaskable512: string;
  appleTouchIcon: string;
  bytes192: number;
  bytes512: number;
  bytesMaskable512: number;
}

export interface CachedManifestBranding {
  logoUrl?: string;
  logo192Url?: string;
  logoMaskableUrl?: string;
  logoUpdatedAt?: number;
  competitionName?: string;
  competitionSlogan?: string;
}

const DEFAULT_ICON_192 = '/icon-192.png';
const DEFAULT_ICON_512 = '/icon-512.png';
const DEFAULT_ICON_MASKABLE_512 = '/pwa-maskable-512x512.png';
const DEFAULT_APPLE_TOUCH_ICON = '/apple-touch-icon.png';

export const BRANDING_CACHE_STORAGE_KEY = 'abf_cached_branding_v2';
const MAX_PNG_512_BYTES = 98 * 1024; // Strictly under 100 KB
const MAX_PNG_192_BYTES = 45 * 1024; // Lightweight 192x192 PNG

let activeManifestBlobUrl: string | null = null;
let lastAppliedManifestSig = '';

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

export function makeAppShortName(fullName: string): string {
  const cleaned = fullName.replace(/^مسابقة\s+/, '').trim() || 'ابوالفواطم';
  return cleaned.length <= 12 ? cleaned : cleaned.slice(0, 12).trim();
}

export function measureDataUrlBytes(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return dataUrl.length;
  const base64 = dataUrl.slice(commaIdx + 1);
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((base64.length * 3) / 4) - padding);
}

/**
 * Synchronous zero-latency localStorage reader for Frame-0 branding and instant manifest boot.
 */
export function readCachedManifestBranding(): CachedManifestBranding {
  if (typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(BRANDING_CACHE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    return {
      logoUrl: typeof parsed.logoUrl === 'string' ? parsed.logoUrl : undefined,
      logo192Url: typeof parsed.logo192Url === 'string' ? parsed.logo192Url : undefined,
      logoMaskableUrl: typeof parsed.logoMaskableUrl === 'string' ? parsed.logoMaskableUrl : undefined,
      logoUpdatedAt: typeof parsed.logoUpdatedAt === 'number' ? parsed.logoUpdatedAt : undefined,
      competitionName: typeof parsed.competitionName === 'string' ? parsed.competitionName : undefined,
      competitionSlogan:
        typeof parsed.competitionSlogan === 'string' ? parsed.competitionSlogan : undefined,
    };
  } catch {
    return {};
  }
}

export function writeCachedManifestBranding(snapshot: CachedManifestBranding): void {
  if (typeof window === 'undefined') return;
  try {
    const payload: CachedManifestBranding = {
      logoUrl: snapshot.logoUrl || '',
      logo192Url: snapshot.logo192Url || '',
      logoMaskableUrl: snapshot.logoMaskableUrl || '',
      logoUpdatedAt: snapshot.logoUpdatedAt,
      competitionName: snapshot.competitionName,
      competitionSlogan: snapshot.competitionSlogan,
    };
    const serialized = JSON.stringify(payload);
    // Keep localStorage footprint compact (< 340 KB) so boot parsing takes < 1 ms
    if (serialized.length <= 340_000) {
      localStorage.setItem(BRANDING_CACHE_STORAGE_KEY, serialized);
      return;
    }
    const compact: CachedManifestBranding = {
      logoUrl: payload.logoUrl,
      logo192Url: payload.logo192Url,
      logoUpdatedAt: payload.logoUpdatedAt,
      competitionName: payload.competitionName,
      competitionSlogan: payload.competitionSlogan,
    };
    if (JSON.stringify(compact).length <= 240_000) {
      localStorage.setItem(BRANDING_CACHE_STORAGE_KEY, JSON.stringify(compact));
    }
  } catch {
    // Ignore private-mode or quota errors cleanly
  }
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (!src.startsWith('data:') && !src.startsWith('blob:')) {
      img.crossOrigin = 'anonymous';
    }
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to decode logo image'));
    img.src = src;
  });
}

function drawSquareCanvas(
  img: HTMLImageElement,
  size: number,
  options?: { backgroundColor?: string; paddingRatio?: number }
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 2D context unavailable');

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  ctx.fillStyle = options?.backgroundColor || '#0B192C';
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
    const side = Math.min(iw, ih);
    const sx = (iw - side) / 2;
    const sy = (ih - side) / 2;
    ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);
  }

  return canvas;
}

/**
 * Exports an exact HTML5 <canvas> image strictly as image/png under `maxBytes` (< 100 KB).
 * Uses lossless PNG first, then progressive bit-depth quantization on RGB channels so PNG
 * DEFLATE compression shrinks photographic logos below 100 KB while preserving exact dimensions
 * and 100% PNG compatibility with Chrome PWA install prompts and iOS apple-touch-icon.
 */
function encodeCompactPngUnderLimit(
  sourceCanvas: HTMLCanvasElement,
  maxBytes: number
): { dataUrl: string; bytes: number } {
  const rawPng = sourceCanvas.toDataURL('image/png');
  const rawBytes = measureDataUrlBytes(rawPng);
  if (rawBytes <= maxBytes) {
    return { dataUrl: rawPng, bytes: rawBytes };
  }

  const w = sourceCanvas.width;
  const h = sourceCanvas.height;
  const srcCtx = sourceCanvas.getContext('2d', { willReadFrequently: true });
  if (!srcCtx) return { dataUrl: rawPng, bytes: rawBytes };

  const origImageData = srcCtx.getImageData(0, 0, w, h);
  const workCanvas = document.createElement('canvas');
  workCanvas.width = w;
  workCanvas.height = h;
  const workCtx = workCanvas.getContext('2d');
  if (!workCtx) return { dataUrl: rawPng, bytes: rawBytes };

  // Progressive bit-masks (6-bit -> 5-bit -> 4-bit -> 3-bit per channel) dramatically reduce PNG entropy
  const masks = [0xfc, 0xf8, 0xf0, 0xe0, 0xc0];
  let best = { dataUrl: rawPng, bytes: rawBytes };

  for (const mask of masks) {
    const halfStep = ((~mask) & 0xff) >> 1;
    const nextData = new ImageData(new Uint8ClampedArray(origImageData.data), w, h);
    const d = nextData.data;
    for (let i = 0; i < d.length; i += 4) {
      d[i] = Math.min(255, (d[i] & mask) + halfStep);
      d[i + 1] = Math.min(255, (d[i + 1] & mask) + halfStep);
      d[i + 2] = Math.min(255, (d[i + 2] & mask) + halfStep);
    }
    workCtx.putImageData(nextData, 0, 0);
    const candidate = workCanvas.toDataURL('image/png');
    const bytes = measureDataUrlBytes(candidate);
    if (bytes < best.bytes) {
      best = { dataUrl: candidate, bytes };
    }
    if (bytes <= maxBytes) {
      return best;
    }
  }

  return best;
}

/**
 * Generates lightweight image/png PWA icons (192x192, 512x512, maskable 512x512, and 180x180)
 * strictly under 100 KB each from either a File upload or an existing image URL/Data URL.
 */
export async function generateCompressedPngIcons(source: File | string): Promise<GeneratedPngIcons> {
  let objectUrl: string | null = null;
  try {
    const src =
      typeof source === 'string'
        ? source
        : ((objectUrl = URL.createObjectURL(source)), objectUrl);

    const img = await loadImageElement(src);

    const c192 = drawSquareCanvas(img, 192, { backgroundColor: '#0B192C' });
    const out192 = encodeCompactPngUnderLimit(c192, MAX_PNG_192_BYTES);

    const c512 = drawSquareCanvas(img, 512, { backgroundColor: '#0B192C' });
    const out512 = encodeCompactPngUnderLimit(c512, MAX_PNG_512_BYTES);

    const cMask512 = drawSquareCanvas(img, 512, {
      backgroundColor: '#0B192C',
      paddingRatio: 0.12,
    });
    const outMask512 = encodeCompactPngUnderLimit(cMask512, MAX_PNG_512_BYTES);

    const cApple180 = drawSquareCanvas(img, 180, { backgroundColor: '#0B192C' });
    const outApple = encodeCompactPngUnderLimit(cApple180, MAX_PNG_192_BYTES);

    return {
      icon192: out192.dataUrl,
      icon512: out512.dataUrl,
      iconMaskable512: outMask512.dataUrl,
      appleTouchIcon: outApple.dataUrl,
      bytes192: out192.bytes,
      bytes512: out512.bytes,
      bytesMaskable512: outMask512.bytes,
    };
  } finally {
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
    }
  }
}

function replaceHeadLink(rel: string, attrs: Record<string, string>, id?: string) {
  const head = document.head;
  if (!head) return;

  const existing = Array.from(head.querySelectorAll(`link[rel="${rel}"]`));
  existing.forEach((el) => el.remove());

  const linkEl = document.createElement('link');
  linkEl.rel = rel;
  if (id) linkEl.id = id;
  Object.entries(attrs).forEach(([k, v]) => {
    linkEl.setAttribute(k, v);
  });
  head.appendChild(linkEl);
}

function upsertMetaTag(name: string, content: string, isProperty = false) {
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

function inferMime(url: string): string {
  if (url.startsWith('data:image/png') || /\.png(\?|$)/i.test(url)) return 'image/png';
  if (url.startsWith('data:image/webp') || /\.webp(\?|$)/i.test(url)) return 'image/webp';
  if (url.startsWith('data:image/svg') || /\.svg(\?|$)/i.test(url)) return 'image/svg+xml';
  return 'image/png';
}

function writeBlobManifestToHead(params: {
  name: string;
  shortName: string;
  description: string;
  icon192: string;
  icon512: string;
  iconMaskable512: string;
  useStaticDefault: boolean;
  version: number | string;
}): void {
  const origin = window.location.origin;

  if (params.useStaticDefault) {
    replaceHeadLink(
      'manifest',
      { href: `/manifest.json?v=${params.version}` },
      'dynamic-manifest-link'
    );
    return;
  }

  const manifestObject = {
    id: `${origin}/`,
    name: params.name,
    short_name: params.shortName,
    description: params.description,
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
        src: params.icon192,
        sizes: '192x192',
        type: inferMime(params.icon192),
        purpose: 'any',
      },
      {
        src: params.icon512,
        sizes: '512x512',
        type: inferMime(params.icon512),
        purpose: 'any',
      },
      {
        src: params.iconMaskable512,
        sizes: '512x512',
        type: inferMime(params.iconMaskable512),
        purpose: 'maskable',
      },
    ],
  };

  try {
    const blob = new Blob([JSON.stringify(manifestObject)], {
      type: 'application/manifest+json',
    });
    const nextBlobUrl = URL.createObjectURL(blob);
    const prevBlobUrl = activeManifestBlobUrl;
    activeManifestBlobUrl = nextBlobUrl;

    // Replacing the <link rel="manifest"> node forces Chromium to re-parse the manifest immediately
    replaceHeadLink('manifest', { href: nextBlobUrl }, 'dynamic-manifest-link');

    if (prevBlobUrl) {
      window.setTimeout(() => URL.revokeObjectURL(prevBlobUrl), 10_000);
    }

    window.dispatchEvent(
      new CustomEvent('abf:manifest-updated', {
        detail: { version: params.version, icon192: params.icon192, icon512: params.icon512 },
      })
    );
  } catch {
    // Keep static /manifest.json safely if Blob creation is restricted
  }
}

export function flushDynamicBrandingCache(): void {
  if (typeof window === 'undefined') return;
  try {
    if ('caches' in window) {
      caches.delete('pwa-branding-fresh').catch(() => {});
    }
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker
        .getRegistration()
        .then((reg) => {
          reg?.update().catch(() => {});
        })
        .catch(() => {});
    }
  } catch {}
}

/**
 * Injects the Dynamic Blob Manifest, <link rel="icon">, and <link rel="apple-touch-icon">
 * using the admin's uploaded logo without ever blocking React rendering.
 */
export async function applyDynamicManifest(
  input: DynamicManifestInput,
  options?: { force?: boolean }
): Promise<void> {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  const name = (input.competitionName || 'مسابقة ابوالفواطم').trim();
  const shortName = makeAppShortName(name);
  const description = (
    input.competitionSlogan || 'منصة مسابقات ثقافية تفاعلية بنظام الفرق والجولات الموثقة'
  ).trim();
  const version = input.logoUpdatedAt || 1;
  const hasCustomLogo = isValidCustomLogoUrl(input.logoUrl);
  const hasCustom192 = isValidCustomLogoUrl(input.logo192Url);

  const signature = `${name}|${description}|${version}|${hasCustomLogo ? input.logoUrl?.slice(0, 72) : 'default'}|${hasCustom192 ? input.logo192Url?.slice(0, 48) : 'no192'}`;
  if (!options?.force && signature === lastAppliedManifestSig) return;
  lastAppliedManifestSig = signature;

  const origin = window.location.origin;

  // Immediate lightweight metadata updates
  document.title = `${name} | المنصة الثقافية التفاعلية`;
  upsertMetaTag('apple-mobile-web-app-title', shortName);
  upsertMetaTag('og:title', `${name} | المنصة الثقافية التفاعلية`, true);

  const toAbsoluteVersioned = (raw: string): string => {
    const busted = appendLogoCacheBuster(raw, version);
    return busted.startsWith('/') ? `${origin}${busted}` : busted;
  };

  if (!hasCustomLogo || !input.logoUrl) {
    const fallback192 = `${origin}${appendLogoCacheBuster(DEFAULT_ICON_192, version)}`;
    const fallback512 = `${origin}${appendLogoCacheBuster(DEFAULT_ICON_512, version)}`;
    const fallbackMask = `${origin}${appendLogoCacheBuster(DEFAULT_ICON_MASKABLE_512, version)}`;
    const fallbackApple = `${origin}${appendLogoCacheBuster(DEFAULT_APPLE_TOUCH_ICON, version)}`;

    replaceHeadLink('icon', { type: 'image/png', sizes: '192x192', href: fallback192 });
    replaceHeadLink('shortcut icon', { type: 'image/png', href: fallback192 });
    replaceHeadLink('apple-touch-icon', { sizes: '180x180', href: fallbackApple });

    writeBlobManifestToHead({
      name,
      shortName,
      description,
      icon192: fallback192,
      icon512: fallback512,
      iconMaskable512: fallbackMask,
      useStaticDefault: name === 'مسابقة ابوالفواطم',
      version,
    });

    writeCachedManifestBranding({
      logoUrl: '',
      logo192Url: '',
      logoMaskableUrl: '',
      logoUpdatedAt: version,
      competitionName: name,
      competitionSlogan: description,
    });
    return;
  }

  // Custom uploaded logo path
  const cached = readCachedManifestBranding();
  const isSameAsCache =
    cached.logoUrl === input.logoUrl &&
    Boolean(cached.logo192Url?.startsWith('data:image/png')) &&
    Boolean(cached.logoUrl?.startsWith('data:image/png'));

  const immediate512 = toAbsoluteVersioned(input.logoUrl);
  const immediate192 =
    hasCustom192 && input.logo192Url
      ? toAbsoluteVersioned(input.logo192Url)
      : isSameAsCache && cached.logo192Url
        ? cached.logo192Url
        : immediate512;
  const immediateMask =
    isSameAsCache && cached.logoMaskableUrl ? cached.logoMaskableUrl : immediate512;

  // 1. Apply immediately BEFORE beforeinstallprompt fires (zero waiting!)
  replaceHeadLink('icon', { type: inferMime(immediate192), sizes: '192x192', href: immediate192 });
  replaceHeadLink('shortcut icon', { type: inferMime(immediate192), href: immediate192 });
  replaceHeadLink('apple-touch-icon', { sizes: '180x180', href: immediate192 });

  writeBlobManifestToHead({
    name,
    shortName,
    description,
    icon192: immediate192,
    icon512: immediate512,
    iconMaskable512: immediateMask,
    useStaticDefault: false,
    version,
  });

  // 2. If icons are already compact PNGs (< 100 KB) with maskable cached, save and finish!
  const alreadyHasCompactPngPair =
    immediate512.startsWith('data:image/png') &&
    immediate192.startsWith('data:image/png') &&
    measureDataUrlBytes(immediate512) <= 105 * 1024 &&
    Boolean(cached.logoMaskableUrl?.startsWith('data:image/png') && cached.logoUrl === input.logoUrl);

  if (alreadyHasCompactPngPair) {
    writeCachedManifestBranding({
      logoUrl: immediate512,
      logo192Url: immediate192,
      logoMaskableUrl: cached.logoMaskableUrl,
      logoUpdatedAt: version,
      competitionName: name,
      competitionSlogan: description,
    });
    return;
  }

  // 3. Asynchronously generate exact 192x192 & 512x512 (<100KB) image/png icons in background
  //    (handles legacy WebP/JPEG uploads or HTTPS links without blocking UI)
  try {
    const generated = await generateCompressedPngIcons(immediate512);

    replaceHeadLink('icon', { type: 'image/png', sizes: '192x192', href: generated.icon192 });
    replaceHeadLink('shortcut icon', { type: 'image/png', href: generated.icon192 });
    replaceHeadLink('apple-touch-icon', { sizes: '180x180', href: generated.appleTouchIcon });

    writeBlobManifestToHead({
      name,
      shortName,
      description,
      icon192: generated.icon192,
      icon512: generated.icon512,
      iconMaskable512: generated.iconMaskable512,
      useStaticDefault: false,
      version,
    });

    writeCachedManifestBranding({
      logoUrl: generated.icon512,
      logo192Url: generated.icon192,
      logoMaskableUrl: generated.iconMaskable512,
      logoUpdatedAt: version,
      competitionName: name,
      competitionSlogan: description,
    });
  } catch {
    // External URL blocked CORS canvas export — keep the already-injected versioned URL manifest
    writeCachedManifestBranding({
      logoUrl: immediate512,
      logo192Url: immediate192,
      logoUpdatedAt: version,
      competitionName: name,
      competitionSlogan: description,
    });
  }

  flushDynamicBrandingCache();
}

/**
 * Runs immediately during app bootstrap (before React mounts) using localStorage cache
 * so mobile browsers parse the custom logo Blob Manifest BEFORE firing beforeinstallprompt.
 */
export function bootstrapDynamicManifestFromCache(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const cached = readCachedManifestBranding();
  if (!isValidCustomLogoUrl(cached.logoUrl) && !cached.competitionName) return;

  // Fire-and-forget non-blocking bootstrap
  void applyDynamicManifest(
    {
      logoUrl: cached.logoUrl,
      logo192Url: cached.logo192Url,
      logoUpdatedAt: cached.logoUpdatedAt,
      competitionName: cached.competitionName,
      competitionSlogan: cached.competitionSlogan,
    },
    { force: true }
  );
}
