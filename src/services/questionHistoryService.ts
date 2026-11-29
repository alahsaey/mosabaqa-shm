import { deleteDoc, doc, getDoc, setDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';
import {
  BoardPointTier,
  BoardSlot,
  Category,
  Question,
  RecycledCategoryNotice,
} from '../types';
import { hasValidQuestionVisual } from './brandLogoService';

const LS_HISTORY_KEY = 'abf_played_question_history_v1';
const LS_DEVICE_ID_KEY = 'abf_device_fingerprint_v1';
const IDB_DB_NAME = 'abf_anti_repeat_db';
const IDB_STORE_NAME = 'history_kv';
const IDB_HISTORY_RECORD_KEY = 'played_history_v1';
const IDB_DEVICE_RECORD_KEY = 'device_id_v1';

export const THREE_THIRTEEN_TIERS: BoardPointTier[] = [20, 40, 60];
export const THREE_THIRTEEN_CARDS_PER_TIER = 2;
export const THREE_THIRTEEN_CARDS_PER_CATEGORY = THREE_THIRTEEN_TIERS.length * THREE_THIRTEEN_CARDS_PER_TIER; // 6
export const THREE_THIRTEEN_CATEGORIES_PER_TEAM = 3;
export const THREE_THIRTEEN_MAX_CATEGORIES = 6; // 3 for Team 1 + 3 for Team 2
export const THREE_THIRTEEN_TOTAL_CARDS = THREE_THIRTEEN_MAX_CATEGORIES * THREE_THIRTEEN_CARDS_PER_CATEGORY; // 36

const MAX_STORED_IDS = 2000;

export type ConsumedMap = Record<string, number>; // questionId -> consumedAt (ms timestamp)

interface PersistedHistoryPayload {
  deviceId: string;
  consumedTimestamps: ConsumedMap;
  updatedAt: number;
}

let cachedDeviceId: string | null = null;
let cachedNetworkId: string | null | undefined = undefined;
let memoryConsumedMap: ConsumedMap = {};
let memoryHydrated = false;
const listeners = new Set<(consumedMap: ConsumedMap) => void>();

// ---------------------------------------------------------------------------
// 1. Cryptographically-Assisted Fisher-Yates Shuffle
// ---------------------------------------------------------------------------
export function fisherYatesShuffle<T>(items: readonly T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    let j: number;
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const rand = new Uint32Array(1);
      crypto.getRandomValues(rand);
      j = rand[0] % (i + 1);
    } else {
      j = Math.floor(Math.random() * (i + 1));
    }
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

// ---------------------------------------------------------------------------
// 2. Lightweight Device Fingerprint + Persistent Device ID
// ---------------------------------------------------------------------------
function fnv1aHex(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return ((h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0')).slice(0, 16);
}

function collectFingerprintSignals(): string {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return 'ssr-default-device';
  }
  const ua = navigator.userAgent || '';
  const lang = navigator.language || '';
  const tz = (() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || '';
    } catch {
      return '';
    }
  })();
  const screenSig =
    typeof screen !== 'undefined'
      ? `${screen.width}x${screen.height}x${screen.colorDepth || 24}`
      : '0x0x24';
  const cores = typeof navigator.hardwareConcurrency === 'number' ? navigator.hardwareConcurrency : 0;
  const platform = (navigator as any).userAgentData?.platform || navigator.platform || '';
  return [ua, screenSig, tz, lang, String(cores), platform].join('|');
}

async function computeFingerprintHash(signals: string): Promise<string> {
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle && typeof TextEncoder !== 'undefined') {
      const bytes = new TextEncoder().encode(`abf-device-fp:v1:${signals}`);
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      const hex = Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
      return `dev_${hex.slice(0, 20)}`;
    }
  } catch {
    // Fallback to deterministic FNV-1a
  }
  return `dev_${fnv1aHex(signals)}`;
}

// ---------------------------------------------------------------------------
// 3. IndexedDB Wrapper (Safe fallback if unavailable/private browsing)
// ---------------------------------------------------------------------------
function openHistoryIdb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_DB_NAME, 1);
      req.onupgradeneeded = () => {
        const database = req.result;
        if (!database.objectStoreNames.contains(IDB_STORE_NAME)) {
          database.createObjectStore(IDB_STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbGet<T>(key: string): Promise<T | null> {
  const database = await openHistoryIdb();
  if (!database) return null;
  return new Promise((resolve) => {
    try {
      const tx = database.transaction(IDB_STORE_NAME, 'readonly');
      const store = tx.objectStore(IDB_STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => {
        database.close();
        resolve((req.result as T) ?? null);
      };
      req.onerror = () => {
        database.close();
        resolve(null);
      };
    } catch {
      try {
        database.close();
      } catch {}
      resolve(null);
    }
  });
}

async function idbSet<T>(key: string, value: T): Promise<void> {
  const database = await openHistoryIdb();
  if (!database) return;
  return new Promise((resolve) => {
    try {
      const tx = database.transaction(IDB_STORE_NAME, 'readwrite');
      const store = tx.objectStore(IDB_STORE_NAME);
      store.put(value, key);
      tx.oncomplete = () => {
        database.close();
        resolve();
      };
      tx.onerror = () => {
        database.close();
        resolve();
      };
    } catch {
      try {
        database.close();
      } catch {}
      resolve();
    }
  });
}

async function idbDelete(key: string): Promise<void> {
  const database = await openHistoryIdb();
  if (!database) return;
  return new Promise((resolve) => {
    try {
      const tx = database.transaction(IDB_STORE_NAME, 'readwrite');
      const store = tx.objectStore(IDB_STORE_NAME);
      store.delete(key);
      tx.oncomplete = () => {
        database.close();
        resolve();
      };
      tx.onerror = () => {
        database.close();
        resolve();
      };
    } catch {
      try {
        database.close();
      } catch {}
      resolve();
    }
  });
}

// ---------------------------------------------------------------------------
// 4. LocalStorage Helpers & Bound Enforcement
// ---------------------------------------------------------------------------
function readLocalStorageHistory(): PersistedHistoryPayload | null {
  try {
    const raw = localStorage.getItem(LS_HISTORY_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const map: ConsumedMap = {};
    if (parsed.consumedTimestamps && typeof parsed.consumedTimestamps === 'object') {
      Object.entries(parsed.consumedTimestamps).forEach(([id, ts]) => {
        if (typeof id === 'string' && id.trim() && typeof ts === 'number' && Number.isFinite(ts)) {
          map[id] = ts;
        }
      });
    } else if (Array.isArray(parsed.consumedIds)) {
      const fallbackTs = typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now();
      parsed.consumedIds.forEach((id: unknown) => {
        if (typeof id === 'string' && id.trim()) map[id] = fallbackTs;
      });
    }
    return {
      deviceId: typeof parsed.deviceId === 'string' ? parsed.deviceId : '',
      consumedTimestamps: map,
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

function pruneConsumedMap(map: ConsumedMap, maxEntries = MAX_STORED_IDS): ConsumedMap {
  const entries = Object.entries(map).filter(
    ([id, ts]) => typeof id === 'string' && id.length > 0 && id.length <= 128 && typeof ts === 'number' && Number.isFinite(ts)
  );
  if (entries.length <= maxEntries) {
    return Object.fromEntries(entries);
  }
  // Keep the most recently consumed entries
  entries.sort((a, b) => b[1] - a[1]);
  return Object.fromEntries(entries.slice(0, maxEntries));
}

function mergeConsumedMaps(...maps: Array<ConsumedMap | null | undefined>): ConsumedMap {
  const merged: ConsumedMap = {};
  for (const m of maps) {
    if (!m) continue;
    for (const [id, ts] of Object.entries(m)) {
      if (!id || typeof ts !== 'number' || !Number.isFinite(ts)) continue;
      if (!merged[id] || ts > merged[id]) {
        merged[id] = ts;
      }
    }
  }
  return pruneConsumedMap(merged);
}

function notifyListeners(): void {
  const snapshot = { ...memoryConsumedMap };
  listeners.forEach((cb) => {
    try {
      cb(snapshot);
    } catch {}
  });
}

// ---------------------------------------------------------------------------
// 5. Device ID & Network ID Resolution
// ---------------------------------------------------------------------------
async function resolveDeviceId(): Promise<string> {
  if (cachedDeviceId) return cachedDeviceId;

  let storedLs: string | null = null;
  try {
    storedLs = localStorage.getItem(LS_DEVICE_ID_KEY);
  } catch {}

  const storedIdb = await idbGet<string>(IDB_DEVICE_RECORD_KEY);
  const existing =
    (storedIdb && /^[a-zA-Z0-9_-]{4,80}$/.test(storedIdb) && storedIdb) ||
    (storedLs && /^[a-zA-Z0-9_-]{4,80}$/.test(storedLs) && storedLs) ||
    null;

  if (existing) {
    cachedDeviceId = existing;
  } else {
    cachedDeviceId = await computeFingerprintHash(collectFingerprintSignals());
  }

  try {
    localStorage.setItem(LS_DEVICE_ID_KEY, cachedDeviceId);
  } catch {}
  await idbSet(IDB_DEVICE_RECORD_KEY, cachedDeviceId);

  return cachedDeviceId;
}

async function resolveNetworkId(): Promise<string | null> {
  if (cachedNetworkId !== undefined) return cachedNetworkId;
  try {
    const res = await fetch('/api/client-network-id', {
      method: 'GET',
      cache: 'no-store',
    });
    const contentType = res.headers.get('content-type') || '';
    if (res.ok && contentType.includes('application/json')) {
      const data = await res.json();
      if (typeof data?.networkId === 'string' && /^[a-zA-Z0-9_-]{4,80}$/.test(data.networkId)) {
        cachedNetworkId = data.networkId;
        return cachedNetworkId;
      }
    }
  } catch {
    // Expected on static Cloudflare Pages hosting without Node API
  }
  cachedNetworkId = null;
  return null;
}

// ---------------------------------------------------------------------------
// 6. Firestore `played_history` Read & Write Helpers
// ---------------------------------------------------------------------------
async function fetchFirestorePlayedHistory(historyKey: string): Promise<ConsumedMap> {
  try {
    const ref = doc(db, 'played_history', historyKey);
    const snap = await getDoc(ref);
    if (!snap.exists()) return {};
    const data = snap.data() as {
      consumedIds?: string[];
      consumedTimestamps?: Record<string, number>;
      updatedAt?: number;
    };
    const result: ConsumedMap = {};
    const fallbackTs = typeof data.updatedAt === 'number' ? data.updatedAt : Date.now();
    if (data.consumedTimestamps && typeof data.consumedTimestamps === 'object') {
      for (const [id, ts] of Object.entries(data.consumedTimestamps)) {
        if (typeof id === 'string' && id && typeof ts === 'number' && Number.isFinite(ts)) {
          result[id] = ts;
        }
      }
    }
    if (Array.isArray(data.consumedIds)) {
      for (const id of data.consumedIds) {
        if (typeof id === 'string' && id && !result[id]) {
          result[id] = fallbackTs;
        }
      }
    }
    return result;
  } catch {
    return {};
  }
}

async function persistFirestorePlayedHistory(
  historyKey: string,
  scope: 'device' | 'network',
  consumedMap: ConsumedMap
): Promise<void> {
  try {
    const pruned = pruneConsumedMap(consumedMap, MAX_STORED_IDS);
    const consumedIds = Object.keys(pruned);
    const ref = doc(db, 'played_history', historyKey);
    await setDoc(
      ref,
      {
        deviceId: historyKey,
        scope,
        consumedIds,
        consumedTimestamps: pruned,
        updatedAt: Date.now(),
      },
      { merge: false }
    );
  } catch {
    // Graceful silent fallback if offline or Firestore rules/quota temporarily unavailable
  }
}

async function persistLocalDualStore(deviceId: string, map: ConsumedMap): Promise<void> {
  const payload: PersistedHistoryPayload = {
    deviceId,
    consumedTimestamps: pruneConsumedMap(map, MAX_STORED_IDS),
    updatedAt: Date.now(),
  };
  try {
    localStorage.setItem(LS_HISTORY_KEY, JSON.stringify(payload));
  } catch {}
  await idbSet(IDB_HISTORY_RECORD_KEY, payload);
}

// ---------------------------------------------------------------------------
// 7. ThreeThirteen Tier Classification & Smart Non-Repeating Draw Engine
// ---------------------------------------------------------------------------
export function classifyQuestionTier(q: Question): BoardPointTier {
  if (typeof q.points === 'number' && q.points > 0) {
    if (q.points <= 25) return 20;
    if (q.points <= 50) return 40;
    return 60;
  }
  if (q.difficulty === 'easy') return 20;
  if (q.difficulty === 'hard' || q.difficulty === 'expert') return 60;
  return 40;
}

export function getApprovedQuestions(category: Category): Question[] {
  return (category.questions || []).filter((q) => {
    const isApproved = !q.reviewStatus || q.reviewStatus === 'approved';
    if (!isApproved) return false;
    // Mandatory visual validation gate: never draw a logo/visual question without a valid image or SVG
    return hasValidQuestionVisual(q, category);
  });
}

export function getCategoryFreshStats(
  category: Category,
  consumedMap: ConsumedMap
): {
  totalApproved: number;
  unconsumedCount: number;
  consumedCount: number;
} {
  const approved = getApprovedQuestions(category);
  let consumedCount = 0;
  for (const q of approved) {
    if (consumedMap[q.id]) consumedCount++;
  }
  return {
    totalApproved: approved.length,
    unconsumedCount: Math.max(0, approved.length - consumedCount),
    consumedCount,
  };
}

/**
 * Picks up to `count` (default 3) active categories with approved questions,
 * prioritizing categories that still have plenty of fresh unconsumed questions.
 */
export function pickSmartRandomCategories(
  categories: Category[],
  consumedMap: ConsumedMap,
  count = THREE_THIRTEEN_MAX_CATEGORIES
): string[] {
  const active = categories.filter((c) => c.isActive !== false && getApprovedQuestions(c).length > 0);
  if (active.length <= count) {
    return fisherYatesShuffle(active).map((c) => c.id);
  }

  const richFresh = active.filter(
    (c) => getCategoryFreshStats(c, consumedMap).unconsumedCount >= THREE_THIRTEEN_CARDS_PER_CATEGORY
  );
  const partialFresh = active.filter((c) => {
    const u = getCategoryFreshStats(c, consumedMap).unconsumedCount;
    return u > 0 && u < THREE_THIRTEEN_CARDS_PER_CATEGORY;
  });
  const exhausted = active.filter((c) => getCategoryFreshStats(c, consumedMap).unconsumedCount === 0);

  const prioritized = [
    ...fisherYatesShuffle(richFresh),
    ...fisherYatesShuffle(partialFresh),
    ...fisherYatesShuffle(exhausted),
  ];
  return prioritized.slice(0, count).map((c) => c.id);
}

/**
 * Builds the 6-Category × 6-Question (36-Question) board:
 * - Strictly up to 6 categories (3 picked by Team 1 + 3 picked by Team 2)
 * - Strictly up to 6 cards per category (2 x 20pt, 2 x 40pt, 2 x 60pt => 36 total max)
 * - Draws only unconsumed questions via Fisher-Yates shuffle
 * - If a category's bank is 100% exhausted, recycles the OLDEST consumed questions
 *   for that category ONLY and returns a friendly notice for the UI.
 */
export function drawThreeThirteenBoard(params: {
  categories: Category[];
  selectedCategoryIds: string[];
  consumedMap: ConsumedMap;
  maxCategories?: number;
}): {
  boardCategoryIds: string[];
  boardSlots: BoardSlot[];
  recycledCategories: RecycledCategoryNotice[];
} {
  const { categories, selectedCategoryIds, consumedMap, maxCategories = THREE_THIRTEEN_MAX_CATEGORIES } = params;

  const uniqueCatIds = Array.from(new Set(selectedCategoryIds)).slice(0, maxCategories);
  const boardSlots: BoardSlot[] = [];
  const recycledCategories: RecycledCategoryNotice[] = [];
  const validCategoryIds: string[] = [];

  for (const catId of uniqueCatIds) {
    const category = categories.find((c) => c.id === catId);
    if (!category) continue;

    const approved = getApprovedQuestions(category);
    if (approved.length === 0) continue;

    validCategoryIds.push(catId);

    const usedInRound = new Set<string>();
    const unconsumed = approved.filter((q) => !consumedMap[q.id]);
    const consumedOldestFirst = approved
      .filter((q) => Boolean(consumedMap[q.id]))
      .sort((a, b) => (consumedMap[a.id] || 0) - (consumedMap[b.id] || 0));

    // Pre-shuffle unconsumed buckets per tier
    const unconsumedByTier: Record<BoardPointTier, Question[]> = {
      20: fisherYatesShuffle(unconsumed.filter((q) => classifyQuestionTier(q) === 20)),
      40: fisherYatesShuffle(unconsumed.filter((q) => classifyQuestionTier(q) === 40)),
      60: fisherYatesShuffle(unconsumed.filter((q) => classifyQuestionTier(q) === 60)),
    };
    const allUnconsumedShuffled = fisherYatesShuffle(unconsumed);

    let recycledForCategory = 0;

    const pickOneForTier = (tier: BoardPointTier): { question: Question; wasRecycled: boolean } | null => {
      // Priority 1: Unconsumed question matching the exact tier
      const exactUnconsumed = unconsumedByTier[tier].find((q) => !usedInRound.has(q.id));
      if (exactUnconsumed) {
        usedInRound.add(exactUnconsumed.id);
        return { question: exactUnconsumed, wasRecycled: false };
      }

      // Priority 2: Any unconsumed question in the same category (prefer closest tier)
      const closestOrder: BoardPointTier[] =
        tier === 20 ? [40, 60] : tier === 60 ? [40, 20] : [20, 60];
      for (const altTier of closestOrder) {
        const altUnconsumed = unconsumedByTier[altTier].find((q) => !usedInRound.has(q.id));
        if (altUnconsumed) {
          usedInRound.add(altUnconsumed.id);
          return { question: altUnconsumed, wasRecycled: false };
        }
      }
      const anyUnconsumed = allUnconsumedShuffled.find((q) => !usedInRound.has(q.id));
      if (anyUnconsumed) {
        usedInRound.add(anyUnconsumed.id);
        return { question: anyUnconsumed, wasRecycled: false };
      }

      // Priority 3 (Exhaustion Fallback): Oldest consumed question in this category matching tier
      const exactOldestConsumed = consumedOldestFirst.find(
        (q) => !usedInRound.has(q.id) && classifyQuestionTier(q) === tier
      );
      if (exactOldestConsumed) {
        usedInRound.add(exactOldestConsumed.id);
        recycledForCategory++;
        return { question: exactOldestConsumed, wasRecycled: true };
      }

      // Priority 4 (Exhaustion Fallback): Oldest consumed question in this category regardless of tier
      const anyOldestConsumed = consumedOldestFirst.find((q) => !usedInRound.has(q.id));
      if (anyOldestConsumed) {
        usedInRound.add(anyOldestConsumed.id);
        recycledForCategory++;
        return { question: anyOldestConsumed, wasRecycled: true };
      }

      return null;
    };

    // Strict ThreeThirteen structure: for each tier (20, 40, 60), draw 2 cards (sideIndex 0 & 1)
    for (const tier of THREE_THIRTEEN_TIERS) {
      for (const sideIndex of [0, 1] as const) {
        const picked = pickOneForTier(tier);
        if (!picked) continue;
        boardSlots.push({
          slotKey: `${catId}:${picked.question.id}`,
          categoryId: catId,
          questionId: picked.question.id,
          tierPoints: tier,
          sideIndex,
          status: 'available',
          wonByTeamId: null,
          wonByTeamName: null,
          wonByTeamColor: null,
          wasRecycled: picked.wasRecycled,
        });
      }
    }

    if (recycledForCategory > 0) {
      recycledCategories.push({
        categoryId: catId,
        categoryName: category.name,
        recycledCount: recycledForCategory,
      });
    }
  }

  return {
    boardCategoryIds: validCategoryIds,
    boardSlots: boardSlots.slice(0, maxCategories * THREE_THIRTEEN_CARDS_PER_CATEGORY),
    recycledCategories,
  };
}

/**
 * Draws a fresh replacement question for the "Swap Question" lifeline:
 * - Same category & ideally same point tier (20 / 40 / 60)
 * - Strictly excludes all question IDs already placed on the current round board
 * - Strongly prefers unconsumed questions; falls back to oldest consumed if bank is exhausted
 */
export function drawReplacementQuestion(params: {
  category: Category;
  tierPoints: BoardPointTier;
  excludeQuestionIds: string[];
  consumedMap: ConsumedMap;
}): { question: Question; wasRecycled: boolean } | null {
  const { category, tierPoints, excludeQuestionIds, consumedMap } = params;
  const excludeSet = new Set(excludeQuestionIds);
  const candidates = getApprovedQuestions(category).filter((q) => !excludeSet.has(q.id));
  if (candidates.length === 0) return null;

  const unconsumed = candidates.filter((q) => !consumedMap[q.id]);
  const unconsumedSameTier = fisherYatesShuffle(
    unconsumed.filter((q) => classifyQuestionTier(q) === tierPoints)
  );
  if (unconsumedSameTier.length > 0) {
    return { question: unconsumedSameTier[0], wasRecycled: false };
  }

  const unconsumedOtherTier = fisherYatesShuffle(unconsumed);
  if (unconsumedOtherTier.length > 0) {
    return { question: unconsumedOtherTier[0], wasRecycled: false };
  }

  // Fallback: oldest consumed question in the same category (prefer matching tier)
  const consumedOldest = candidates
    .filter((q) => Boolean(consumedMap[q.id]))
    .sort((a, b) => (consumedMap[a.id] || 0) - (consumedMap[b.id] || 0));

  const consumedSameTier = consumedOldest.find((q) => classifyQuestionTier(q) === tierPoints);
  if (consumedSameTier) {
    return { question: consumedSameTier, wasRecycled: true };
  }

  return consumedOldest[0] ? { question: consumedOldest[0], wasRecycled: true } : null;
}

// ---------------------------------------------------------------------------
// 8. Public Service API
// ---------------------------------------------------------------------------
export const questionHistoryService = {
  /**
   * Synchronizes and returns the merged consumed question map from:
   * localStorage + IndexedDB + Firestore `played_history` (deviceId + hashed networkId).
   */
  async hydrateConsumedHistory(): Promise<ConsumedMap> {
    const deviceId = await resolveDeviceId();
    const lsData = readLocalStorageHistory();
    const idbData = await idbGet<PersistedHistoryPayload>(IDB_HISTORY_RECORD_KEY);

    // Local reconciliation first (instant)
    let merged = mergeConsumedMaps(
      memoryConsumedMap,
      lsData?.consumedTimestamps,
      idbData?.consumedTimestamps
    );

    // Cloud sync (device + network)
    const networkId = await resolveNetworkId();
    const [cloudDeviceMap, cloudNetworkMap] = await Promise.all([
      fetchFirestorePlayedHistory(deviceId),
      networkId ? fetchFirestorePlayedHistory(networkId) : Promise.resolve({}),
    ]);

    merged = mergeConsumedMaps(merged, cloudDeviceMap, cloudNetworkMap);
    memoryConsumedMap = merged;
    memoryHydrated = true;

    // Repair/sync local dual storage if either side had gaps
    await persistLocalDualStore(deviceId, merged);
    notifyListeners();
    return { ...memoryConsumedMap };
  },

  /**
   * Synchronous snapshot of currently loaded consumed map (reads localStorage if not yet hydrated).
   */
  getConsumedMapSync(): ConsumedMap {
    if (!memoryHydrated) {
      const lsData = readLocalStorageHistory();
      if (lsData?.consumedTimestamps) {
        memoryConsumedMap = mergeConsumedMaps(memoryConsumedMap, lsData.consumedTimestamps);
      }
    }
    return { ...memoryConsumedMap };
  },

  subscribe(callback: (consumedMap: ConsumedMap) => void): () => void {
    listeners.add(callback);
    callback(this.getConsumedMapSync());
    return () => {
      listeners.delete(callback);
    };
  },

  /**
   * Marks one or more question IDs as permanently consumed on this device, browser, and network.
   */
  async markQuestionsConsumed(questionIds: string[]): Promise<void> {
    const cleanIds = questionIds.filter((id) => typeof id === 'string' && id.trim().length > 0);
    if (cleanIds.length === 0) return;

    const now = Date.now();
    const deviceId = await resolveDeviceId();
    const additions: ConsumedMap = {};
    for (const id of cleanIds) {
      additions[id] = now;
    }

    const lsData = readLocalStorageHistory();
    const idbData = await idbGet<PersistedHistoryPayload>(IDB_HISTORY_RECORD_KEY);
    memoryConsumedMap = mergeConsumedMaps(
      memoryConsumedMap,
      lsData?.consumedTimestamps,
      idbData?.consumedTimestamps,
      additions
    );
    memoryHydrated = true;

    await persistLocalDualStore(deviceId, memoryConsumedMap);
    notifyListeners();

    // Persist to Firestore `played_history` for both device and network (non-blocking resilient)
    const networkId = await resolveNetworkId();
    await Promise.all([
      persistFirestorePlayedHistory(deviceId, 'device', memoryConsumedMap),
      networkId ? persistFirestorePlayedHistory(networkId, 'network', memoryConsumedMap) : Promise.resolve(),
    ]);
  },

  /**
   * Removes specific question IDs (e.g. after resetting a single category's questions)
   * from memory, localStorage, IndexedDB, and Firestore `played_history`.
   */
  async removeQuestionIdsFromHistory(questionIds: string[]): Promise<number> {
    const removeSet = new Set(questionIds.filter((id) => typeof id === 'string' && id.trim().length > 0));
    if (removeSet.size === 0) return 0;

    const deviceId = await resolveDeviceId();
    const lsData = readLocalStorageHistory();
    const idbData = await idbGet<PersistedHistoryPayload>(IDB_HISTORY_RECORD_KEY);
    const merged = mergeConsumedMaps(
      memoryConsumedMap,
      lsData?.consumedTimestamps,
      idbData?.consumedTimestamps
    );

    let removedCount = 0;
    for (const id of removeSet) {
      if (id in merged) {
        delete merged[id];
        removedCount++;
      }
    }

    memoryConsumedMap = merged;
    memoryHydrated = true;
    await persistLocalDualStore(deviceId, memoryConsumedMap);

    // Clear stale active session cache if it references any deleted question IDs
    try {
      const activeRaw = localStorage.getItem('abf_active_session_v2');
      if (activeRaw) {
        const parsed = JSON.parse(activeRaw);
        const hasDeletedSlot =
          Array.isArray(parsed?.boardSlots) &&
          parsed.boardSlots.some((s: any) => removeSet.has(s?.questionId));
        if (hasDeletedSlot || removeSet.has(parsed?.selectedQuestionId)) {
          localStorage.removeItem('abf_active_session_v2');
          localStorage.removeItem('abf_active_session_id_v1');
          localStorage.removeItem('abf_active_session_id_v2');
        }
      }
    } catch {}

    notifyListeners();

    try {
      const networkId = await resolveNetworkId();
      await Promise.all([
        persistFirestorePlayedHistory(deviceId, 'device', memoryConsumedMap),
        networkId ? persistFirestorePlayedHistory(networkId, 'network', memoryConsumedMap) : Promise.resolve(),
      ]);
    } catch {
      // Offline resilient: local storage and IndexedDB are already cleared
    }

    return removedCount;
  },

  /**
   * Admin utility: resets consumed question history and cached question state
   * across localStorage, IndexedDB, and Firestore `played_history` even offline.
   */
  async resetDeviceHistory(): Promise<{ clearedCount: number; deviceId: string }> {
    const prevCount = Object.keys(this.getConsumedMapSync()).length;

    memoryConsumedMap = {};
    memoryHydrated = true;

    try {
      localStorage.removeItem(LS_HISTORY_KEY);
      localStorage.removeItem('abf_active_session_v2');
      localStorage.removeItem('abf_active_session_id_v1');
      localStorage.removeItem('abf_active_session_id_v2');

      // Remove any legacy question/history cache keys without touching admin auth or branding
      const keysToRemove: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (
          key &&
          (key.startsWith('abf_played_question') ||
            key.startsWith('abf_questions') ||
            key.startsWith('abf_cached_questions'))
        ) {
          keysToRemove.push(key);
        }
      }
      keysToRemove.forEach((k) => localStorage.removeItem(k));
    } catch {}

    await idbDelete(IDB_HISTORY_RECORD_KEY);
    notifyListeners();

    const deviceId = await resolveDeviceId();
    try {
      const networkId = await resolveNetworkId();
      await Promise.all([
        deleteDoc(doc(db, 'played_history', deviceId)).catch(() => {}),
        networkId ? deleteDoc(doc(db, 'played_history', networkId)).catch(() => {}) : Promise.resolve(),
      ]);
    } catch {
      // Offline resilient: local reset already completed
    }

    return { clearedCount: prevCount, deviceId };
  },

  async getHistoryStats(): Promise<{
    deviceId: string;
    networkId: string | null;
    totalConsumed: number;
    hasIndexedDb: boolean;
  }> {
    const deviceId = await resolveDeviceId();
    const networkId = await resolveNetworkId();
    const map = memoryHydrated ? memoryConsumedMap : await this.hydrateConsumedHistory();
    return {
      deviceId,
      networkId,
      totalConsumed: Object.keys(map).length,
      hasIndexedDb: typeof indexedDB !== 'undefined',
    };
  },
};
