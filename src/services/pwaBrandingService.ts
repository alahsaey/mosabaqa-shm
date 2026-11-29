// Unified PWA Branding Service wrapping dynamicManifest.ts
import {
  appendLogoCacheBuster,
  applyDynamicManifest,
  bootstrapDynamicManifestFromCache,
  CachedManifestBranding,
  DynamicManifestInput,
  flushDynamicBrandingCache,
  generateCompressedPngIcons,
  isValidCustomLogoUrl,
  makeAppShortName,
  readCachedManifestBranding,
  stripLogoCacheBuster,
  writeCachedManifestBranding,
} from '../utils/dynamicManifest';

export type DynamicPwaBrandingInput = DynamicManifestInput;
export type CachedBrandingSnapshot = CachedManifestBranding;

export interface OptimizedLogoResult {
  logo512: string;
  logo192: string;
  logoMaskable512: string;
  appleTouchIcon: string;
  bytes512: number;
  bytes192: number;
  mimeType: 'image/png';
}

export {
  appendLogoCacheBuster,
  bootstrapDynamicManifestFromCache,
  isValidCustomLogoUrl,
  makeAppShortName,
  stripLogoCacheBuster,
};

export function readCachedBranding(): CachedBrandingSnapshot {
  return readCachedManifestBranding();
}

export function writeCachedBranding(snapshot: CachedBrandingSnapshot): void {
  writeCachedManifestBranding(snapshot);
}

/**
 * Optimizes any uploaded image File via HTML5 <canvas> into exact 512x512 and 192x192
 * image/png icons (< 100 KB) ready for Firestore, localStorage, and Dynamic Blob Manifest.
 */
export async function optimizeLogoImage(file: File): Promise<OptimizedLogoResult> {
  const icons = await generateCompressedPngIcons(file);
  return {
    logo512: icons.icon512,
    logo192: icons.icon192,
    logoMaskable512: icons.iconMaskable512,
    appleTouchIcon: icons.appleTouchIcon,
    bytes512: icons.bytes512,
    bytes192: icons.bytes192,
    mimeType: 'image/png',
  };
}

export async function processUploadedLogoFile(file: File): Promise<string> {
  const optimized = await optimizeLogoImage(file);
  return optimized.logo512;
}

export function notifyServiceWorkerIconUpdate(_version: number | string): void {
  flushDynamicBrandingCache();
}

export async function syncDynamicPwaBranding(
  input: DynamicPwaBrandingInput,
  options?: { force?: boolean }
): Promise<void> {
  await applyDynamicManifest(input, options);
}
