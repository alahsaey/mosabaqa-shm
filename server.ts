import express from "express";
import http from "http";
import { createServer as createViteServer } from "vite";
import path from "path";
import fs from "fs";
import os from "os";
import crypto from "crypto";
import dns from "dns";
import net from "net";
import { execFile } from "child_process";
import { promisify } from "util";
import axios from "axios";
import * as cheerio from "cheerio";
import dotenv from "dotenv";
import { EventEmitter } from "events";
import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";
import {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
} from "@simplewebauthn/server";
import firebaseConfig from "./firebase-applet-config.json";

EventEmitter.defaultMaxListeners = 50;
process.setMaxListeners(50);

dotenv.config();

// Strong secret for short-lived WebAuthn challenges and admin session tokens
// Persisted in .cache/session-secret.key when SESSION_SECRET env var is unset so tokens survive server restarts
const SESSION_SECRET_FILE = path.join(process.cwd(), ".cache", "session-secret.key");
function loadOrCreateSessionHmacKey(): string {
  const envSecret = (process.env.SESSION_SECRET || "").trim();
  if (envSecret) return envSecret;
  try {
    if (fs.existsSync(SESSION_SECRET_FILE)) {
      const saved = fs.readFileSync(SESSION_SECRET_FILE, "utf8").trim();
      if (saved.length >= 32) return saved;
    }
    const generated = crypto.randomBytes(32).toString("hex");
    const dir = path.dirname(SESSION_SECRET_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(SESSION_SECRET_FILE, generated, { mode: 0o600 });
    return generated;
  } catch {
    return crypto.randomBytes(32).toString("hex");
  }
}

const SESSION_HMAC_KEY = loadOrCreateSessionHmacKey();

// Passkey seal key: prefers SESSION_SECRET; retains backward-compatible fallback when unset
const PASSKEY_SEAL_KEY =
  process.env.SESSION_SECRET ||
  crypto
    .createHash("sha256")
    .update(`abf-server-hmac:${firebaseConfig.projectId}:${firebaseConfig.appId}`)
    .digest("hex");

// In-memory replay guard, token revocation registry, and rate-limit buckets
const usedChallengeNonces = new Map<string, number>();
const revokedSessionJtis = new Map<string, number>();
const hintRateBuckets = new Map<string, { count: number; resetAt: number }>();
const loginRateBuckets = new Map<string, { count: number; resetAt: number }>();

setInterval(() => {
  const now = Date.now();
  for (const [k, exp] of usedChallengeNonces.entries()) {
    if (exp < now) usedChallengeNonces.delete(k);
  }
  for (const [k, exp] of revokedSessionJtis.entries()) {
    if (exp < now) revokedSessionJtis.delete(k);
  }
  for (const [k, bucket] of hintRateBuckets.entries()) {
    if (bucket.resetAt < now) hintRateBuckets.delete(k);
  }
  for (const [k, bucket] of loginRateBuckets.entries()) {
    if (bucket.resetAt < now) loginRateBuckets.delete(k);
  }
}, 5 * 60 * 1000).unref();

function hmacSign(payload: string, key = SESSION_HMAC_KEY): string {
  return crypto.createHmac("sha256", key).update(payload).digest("base64url");
}

function safeTimingEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function signToken(data: Record<string, any>): string {
  const encoded = Buffer.from(JSON.stringify(data), "utf8").toString("base64url");
  const sig = hmacSign(encoded);
  return `${encoded}.${sig}`;
}

function verifySignedToken<T = any>(token: string): T | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 2) return null;
    const [encoded, sig] = parts;
    const expectedSig = hmacSign(encoded);
    if (!safeTimingEqual(sig, expectedSig)) return null;
    const parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
    if (parsed.exp && Date.now() > parsed.exp) return null;
    return parsed as T;
  } catch {
    return null;
  }
}

const SUPER_ADMIN_USERNAME = "alahsaey";
const SUPER_ADMIN_USER_ID = "user_alahsaey";
const DEFAULT_SUPER_ADMIN_SALT = "abf_v2_sa_9f4e2c7a1b8d603e5a2f9c4b1e7d3a8c";
const DEFAULT_SUPER_ADMIN_HASH = "73d7d1280fd05049bf8c65687f80ae03b5b37bc2e4c5fe96ffb2e4f9e6a1586c";
const DEFAULT_PBKDF2_ITERATIONS = 120000;
const SERVER_USERS_FILE = path.join(process.cwd(), ".cache", "system-users.json");

interface ServerSystemUser {
  id: string;
  username: string;
  fullName: string;
  role: "super_admin" | "admin" | "operator";
  passwordSalt: string;
  passwordHash: string;
  passwordIterations: number;
  isActive: boolean;
  isProtected: boolean;
  createdAt: string;
  updatedAt?: string;
}

function createServerDefaultSuperAdmin(): ServerSystemUser {
  return {
    id: SUPER_ADMIN_USER_ID,
    username: SUPER_ADMIN_USERNAME,
    fullName: "الدعم الفني والإدارة العامة",
    role: "super_admin",
    passwordSalt: DEFAULT_SUPER_ADMIN_SALT,
    passwordHash: DEFAULT_SUPER_ADMIN_HASH,
    passwordIterations: DEFAULT_PBKDF2_ITERATIONS,
    isActive: true,
    isProtected: true,
    createdAt: "2026-01-01T00:00:00.000Z",
  };
}

function hashPasswordServer(password: string): { salt: string; hash: string; iterations: number } {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto
    .pbkdf2Sync(password, salt, DEFAULT_PBKDF2_ITERATIONS, 32, "sha256")
    .toString("hex");
  return { salt, hash, iterations: DEFAULT_PBKDF2_ITERATIONS };
}

function verifyPbkdf2Password(
  password: string,
  salt: string,
  expectedHashHex: string,
  iterations = DEFAULT_PBKDF2_ITERATIONS
): boolean {
  try {
    const safeIter = Math.min(300000, Math.max(10000, Number(iterations) || DEFAULT_PBKDF2_ITERATIONS));
    const derived = crypto.pbkdf2Sync(password, salt, safeIter, 32, "sha256").toString("hex");
    return safeTimingEqual(derived, expectedHashHex);
  } catch {
    return false;
  }
}

function ensureServerSuperAdmin(users: ServerSystemUser[]): ServerSystemUser[] {
  const defaultSA = createServerDefaultSuperAdmin();
  const idx = users.findIndex(
    (u) => u.username.toLowerCase() === SUPER_ADMIN_USERNAME || u.id === SUPER_ADMIN_USER_ID
  );
  if (idx === -1) return [defaultSA, ...users];
  const existing = users[idx];
  const next = [...users];
  next[idx] = {
    ...defaultSA,
    ...existing,
    id: SUPER_ADMIN_USER_ID,
    username: SUPER_ADMIN_USERNAME,
    role: "super_admin",
    isActive: true,
    isProtected: true,
    passwordSalt: existing.passwordSalt || defaultSA.passwordSalt,
    passwordHash: existing.passwordHash || defaultSA.passwordHash,
    passwordIterations: existing.passwordIterations || DEFAULT_PBKDF2_ITERATIONS,
  };
  return next;
}

function loadServerUsers(): ServerSystemUser[] {
  try {
    if (fs.existsSync(SERVER_USERS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(SERVER_USERS_FILE, "utf8"));
      if (Array.isArray(parsed)) {
        return ensureServerSuperAdmin(parsed);
      }
    }
  } catch (err) {
    console.warn("[AUTH] Failed to read server user store, resetting to default super_admin:", err);
  }
  const initial = [createServerDefaultSuperAdmin()];
  saveServerUsers(initial);
  return initial;
}

function saveServerUsers(users: ServerSystemUser[]): ServerSystemUser[] {
  const safe = ensureServerSuperAdmin(users);
  try {
    const dir = path.dirname(SERVER_USERS_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(SERVER_USERS_FILE, JSON.stringify(safe, null, 2), { mode: 0o600 });
  } catch (err) {
    console.error("[AUTH] Failed to persist server user store:", err);
  }
  return safe;
}

function toPublicServerUser(u: ServerSystemUser) {
  return {
    id: u.id,
    username: u.username,
    fullName: u.fullName,
    role: u.role,
    isActive: u.isActive,
    isProtected: u.isProtected,
    createdAt: u.createdAt,
    updatedAt: u.updatedAt,
  };
}

function computePasskeyIntegrity(input: {
  credentialId: string;
  publicKeyB64: string;
  rpId: string;
  username: string;
}): string {
  return hmacSign(
    `passkey:v2:${input.credentialId}:${input.publicKeyB64}:${input.rpId}:${input.username.toLowerCase()}`,
    PASSKEY_SEAL_KEY
  );
}

function resolveOriginAndRpId(req: express.Request): { origin: string; rpId: string } {
  const headerOrigin = typeof req.headers.origin === "string" ? req.headers.origin : "";
  const bodyOrigin = typeof req.body?.clientOrigin === "string" ? req.body.clientOrigin : "";
  const rawOrigin = bodyOrigin || headerOrigin;

  if (rawOrigin) {
    try {
      const u = new URL(rawOrigin);
      if (u.protocol === "https:" || (u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1"))) {
        return { origin: u.origin, rpId: u.hostname };
      }
    } catch {
      // ignore invalid URL
    }
  }

  const forwardedHost = (req.headers["x-forwarded-host"] as string) || req.headers.host || "localhost:3000";
  const hostClean = forwardedHost.split(",")[0].trim();
  const rpId = hostClean.split(":")[0];
  const proto = ((req.headers["x-forwarded-proto"] as string) || req.protocol || "http").split(",")[0].trim();
  return { origin: `${proto}://${hostClean}`, rpId };
}

function isBlockedPrivateIp(ip: string): boolean {
  const cleaned = ip.replace(/^::ffff:/i, "").trim().toLowerCase();
  const ver = net.isIP(cleaned);
  if (ver === 4) {
    const parts = cleaned.split(".").map((n) => Number(n));
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true; // link-local & cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true; // multicast / reserved
    return false;
  }
  if (ver === 6) {
    if (cleaned === "::1" || cleaned === "::") return true;
    if (cleaned.startsWith("fc") || cleaned.startsWith("fd")) return true; // ULA
    if (/^fe[89ab]/i.test(cleaned)) return true; // link-local
    return false;
  }
  return true;
}

async function assertSafePublicUrl(rawUrl: string): Promise<{ ok: boolean; url?: URL; message?: string }> {
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawUrl);
  } catch {
    return { ok: false, message: "صيغة الرابط غير صحيحة." };
  }

  if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") {
    return { ok: false, message: "رابط غير صالح: يجب أن يبدأ بـ https:// أو http://" };
  }

  const host = parsedUrl.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    !host ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host === "metadata.google.internal"
  ) {
    return { ok: false, message: "غير مسموح بالوصول إلى عناوين الشبكة الداخلية أو المحلية." };
  }

  if (net.isIP(host)) {
    if (isBlockedPrivateIp(host)) {
      return { ok: false, message: "غير مسموح بالوصول إلى عناوين IP الخاصة أو المحلية." };
    }
    return { ok: true, url: parsedUrl };
  }

  try {
    const records = await dns.promises.lookup(host, { all: true });
    if (!records || records.length === 0) {
      return { ok: false, message: "تعذر حل اسم النطاق للرابط المطلوب." };
    }
    for (const rec of records) {
      if (isBlockedPrivateIp(rec.address)) {
        return { ok: false, message: "الرابط يشير إلى عنوان شبكة خاص أو محلي غير مسموح به." };
      }
    }
  } catch {
    return { ok: false, message: "تعذر التحقق من نطاق الرابط المطلوب." };
  }

  return { ok: true, url: parsedUrl };
}

function requireSuperAdmin(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
) {
  const adminUser = (req as any).adminUser;
  if (!adminUser || (adminUser.role !== "super_admin" && adminUser.username !== SUPER_ADMIN_USERNAME)) {
    return res.status(403).json({
      error: "هذه العملية محصورة بحساب الدعم الفني / المدير العام (super_admin) فقط.",
    });
  }
  return next();
}

async function requireAdminAuth(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
) {
  const headerSessionToken =
    (typeof req.headers["x-admin-session"] === "string" ? req.headers["x-admin-session"].trim() : "") ||
    (typeof req.headers.authorization === "string" && req.headers.authorization.startsWith("Bearer ")
      ? req.headers.authorization.slice(7).trim()
      : "");

  if (headerSessionToken) {
    const payload = verifySignedToken<{
      jti: string;
      userId: string;
      username: string;
      fullName?: string;
      role: string;
      authMethod: string;
      exp: number;
    }>(headerSessionToken);

    if (payload && !revokedSessionJtis.has(payload.jti)) {
      const uname = (payload.username || "").toLowerCase();
      const serverUsers = loadServerUsers();
      const liveUser = serverUsers.find((u) => u.username.toLowerCase() === uname);
      if (liveUser && !liveUser.isActive) {
        return res.status(403).json({
          error: "تم تعطيل هذا الحساب من قبل الإدارة.",
        });
      }

      const effectiveRole = liveUser?.role || payload.role || "operator";
      (req as any).adminUser = {
        userId: liveUser?.id || payload.userId || `user_${uname}`,
        username: uname,
        fullName: liveUser?.fullName || payload.fullName || uname,
        role: effectiveRole,
        isOwner: effectiveRole === "super_admin" || uname === SUPER_ADMIN_USERNAME,
        authMethod: payload.authMethod || "password",
      };
      return next();
    }
  }

  return res.status(401).json({
    error: "هذه العملية محمية وتتطلب تسجيل الدخول بحساب الإدارة المعتمد أولاً.",
  });
}

function hintRateLimit(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
) {
  const ip =
    String(req.headers["x-forwarded-for"] || "")
      .split(",")[0]
      .trim() ||
    req.socket.remoteAddress ||
    "unknown";
  const now = Date.now();
  const windowMs = 5 * 60 * 1000;
  const maxReqs = 30;
  const bucket = hintRateBuckets.get(ip);
  if (!bucket || bucket.resetAt < now) {
    hintRateBuckets.set(ip, { count: 1, resetAt: now + windowMs });
    return next();
  }
  if (bucket.count >= maxReqs) {
    return res.status(429).json({
      error: "تم تجاوز الحد المؤقت لطلبات التلميحات. يرجى الانتظار قليلاً ثم المحاولة.",
    });
  }
  bucket.count += 1;
  return next();
}

async function fetchReadableSourceContent(url: string): Promise<{
  ok: boolean;
  statusCode?: number;
  title?: string;
  text: string;
  message: string;
}> {
  const urlCheck = await assertSafePublicUrl(url);
  if (!urlCheck.ok) {
    return { ok: false, text: "", message: urlCheck.message };
  }

  const userAgents = [
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36",
  ];

  let lastError: any = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await axios.get(urlCheck.url.toString(), {
        headers: {
          "User-Agent": userAgents[attempt],
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,text/plain;q=0.8,*/*;q=0.5",
          "Accept-Language": "ar,en-US;q=0.9,en;q=0.8",
          "Cache-Control": "no-cache",
        },
        timeout: 22000,
        maxRedirects: 5,
        validateStatus: (s) => s < 500,
      });

      const finalUrl = response.request?.res?.responseUrl;
      if (typeof finalUrl === "string" && finalUrl && finalUrl !== urlCheck.url.toString()) {
        const redirectCheck = await assertSafePublicUrl(finalUrl);
        if (!redirectCheck.ok) {
          return { ok: false, text: "", message: redirectCheck.message };
        }
      }

      if (response.status === 403 || response.status === 401) {
        return {
          ok: false,
          statusCode: response.status,
          text: "",
          message: "الموقع يفرض حماية تمنع القراءة الآلية (403/401). يمكنك لصق النص الموثق يدوياً في خانة النص المعتمد داخل إدارة المصادر.",
        };
      }

      if (response.status >= 400) {
        return {
          ok: false,
          statusCode: response.status,
          text: "",
          message: `استجابة غير صالحة من المصدر (${response.status}).`,
        };
      }

      const raw = typeof response.data === "string" ? response.data : String(response.data || "");
      const $ = cheerio.load(raw);
      const title = ($("title").first().text() || "").replace(/\s+/g, " ").trim();
      $("script, style, nav, footer, header, noscript, aside, iframe, form").remove();
      const bodyText = ($("main").text() || $("article").text() || $("body").text() || "")
        .replace(/\s+/g, " ")
        .trim();

      if (bodyText.length < 120) {
        return {
          ok: false,
          statusCode: response.status,
          title,
          text: bodyText,
          message: "تم الاتصال بالرابط ولكن النص المقروء قليل جداً أو يتطلب تصفحاً تفاعلياً. أضف النص الموثق يدوياً في بيانات المصدر.",
        };
      }

      return {
        ok: true,
        statusCode: response.status,
        title,
        text: bodyText.substring(0, 35000),
        message: "تم فحص المصدر وقراءة محتواه بنجاح.",
      };
    } catch (err: any) {
      lastError = err;
    }
  }

  return {
    ok: false,
    text: "",
    message: `تعذر الوصول للمصدر (${lastError?.message || "خطأ اتصال"}). يرجى التحقق من الرابط أو تزويد النص الموثق يدوياً.`,
  };
}

const PRIMARY_GEMINI_MODEL = "gemini-3.8-flash";
const FALLBACK_GEMINI_MODELS = ["gemini-4-hydrogen", "gemini-3.1-flash-lite"];
const SERVER_GEMINI_MODELS = [PRIMARY_GEMINI_MODEL, ...FALLBACK_GEMINI_MODELS];

const SERVER_TWELVER_PRIMARY_LIBRARIES = {
  hadithAndSirah: [
    "الكافي (للشيخ الكليني)",
    "من لا يحضره الفقيه (للشيخ الصدوق)",
    "تهذيب الأحكام (للشيخ الطوسي)",
    "الاستبصار (للشيخ الطوسي)",
    "بحار الأنوار (للعلامة المجلسي)",
    "الإرشاد في معرفة حجج الله على العباد (للشيخ المفيد)",
    "مناقب آل أبي طالب (لابن شهرآشوب)",
    "إعلام الورى بأعلام الهدى (للشيخ الطبرسي)",
    "كمال الدين وتمام النعمة (للشيخ الصدوق)",
    "نهج البلاغة (للشريف الرضي)",
    "الصحيفة السجادية (للإمام علي بن الحسين زين العابدين ع)",
  ],
  historyTafsirAndCreed: [
    "الميزان في تفسير القرآن (للعلامة الطباطبائي)",
    "الأمثل في تفسير كتاب الله المنزل (للشيخ ناصر مكارم الشيرازي)",
    "الغدير في الكتاب والسنة والأدب (للعلامة الأميني)",
    "المراجعات (للسيد عبد الحسين شرف الدين)",
    "مقتل الحسين عليه السلام (للسيد عبد الرزاق المقرم)",
    "تاريخ الطبري وتاريخ اليعقوبي (فيما يوافق الرواية الشيعية المعتبرة)",
  ],
};

function sanitizeServerGeminiKey(raw: unknown): string {
  const cleaned = String(raw ?? "")
    .replace(/[\u200B-\u200D\uFEFF\r\n\t]/g, "")
    .trim()
    .replace(/^["']|["']$/g, "")
    .trim();
  if (!cleaned || cleaned === "undefined" || cleaned === "null") return "";
  return cleaned;
}

function isManagedServerProxyKey(raw: unknown): boolean {
  const clean = sanitizeServerGeminiKey(raw);
  if (clean.length < 16) return false;
  return /^__AISTUDIO/i.test(clean) || /^__[A-Z0-9_]{12,}__$/.test(clean);
}

function looksLikeGoogleApiKeyServer(raw: unknown): boolean {
  const clean = sanitizeServerGeminiKey(raw);
  if (!clean) return false;
  return (
    isManagedServerProxyKey(clean) ||
    /^AIza[0-9A-Za-z_-]{20,}$/.test(clean) ||
    /^AQ\.[0-9A-Za-z._-]{20,}$/.test(clean)
  );
}

function maskServerGeminiKey(key: string): string {
  const clean = sanitizeServerGeminiKey(key);
  if (!clean) return "غير مضبوط";
  if (isManagedServerProxyKey(clean)) return "مُدار تلقائياً عبر الخادم (نشط)";
  if (clean.length > 12) return `${clean.slice(0, 8)}...${clean.slice(-4)}`;
  if (clean.length > 4) return `${clean.slice(0, 4)}...${clean.slice(-2)}`;
  return "****";
}

function getServerGeminiKeyInfo() {
  const raw = String(process.env.GEMINI_API_KEY ?? "");
  const clean = sanitizeServerGeminiKey(raw);
  const hasKey = Boolean(clean);
  const managedProxy = isManagedServerProxyKey(clean);
  const isValidKeyFormat = looksLikeGoogleApiKeyServer(clean);
  return {
    key: clean,
    diagnostics: {
      hasKey,
      isValidKeyFormat,
      source: hasKey ? ("process_env" as const) : ("none" as const),
      sourceLabel: !hasKey
        ? "غير مضبوط على الخادم (Settings > Secrets / GEMINI_API_KEY)"
        : managedProxy
          ? "الخادم — مفتاح مُدار تلقائياً (Settings > Secrets)"
          : "الخادم — متغير البيئة الآمن (GEMINI_API_KEY)",
      maskedKey: maskServerGeminiKey(clean),
      keyLength: clean.length,
      hasLocalOverride: false,
      hasEnvFallback: hasKey,
      envSourceLabel: hasKey
        ? managedProxy
          ? "مفتاح الخادم المُدار تلقائياً (GEMINI_API_KEY)"
          : "متغير البيئة على الخادم (GEMINI_API_KEY)"
        : null,
      hadWhitespaceOrQuotes: Boolean(raw && raw !== clean),
    },
  };
}

function getAiClient(): GoogleGenAI | null {
  const { key: apiKey } = getServerGeminiKeyInfo();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

function isToolWithSchemaUnsupportedError(err: any): boolean {
  const msg = String(err?.message || err || "").toLowerCase();
  return (
    (msg.includes("tool") || msg.includes("search") || msg.includes("grounding")) &&
    (msg.includes("responsemimetype") ||
      msg.includes("response_mime_type") ||
      msg.includes("responseschema") ||
      msg.includes("response_schema") ||
      msg.includes("json") ||
      msg.includes("controlled generation") ||
      msg.includes("unsupported"))
  );
}

function isQuotaOrRateLimitError(err: any): boolean {
  const status = err?.status ?? err?.code ?? err?.error?.code;
  const msg = String(err?.message || err || "").toLowerCase();
  return (
    status === 429 ||
    msg.includes("429") ||
    msg.includes("resource_exhausted") ||
    msg.includes("exceeded your current quota") ||
    msg.includes("quota")
  );
}

function isRetryableGeminiError(err: any): boolean {
  if (isQuotaOrRateLimitError(err)) return false;
  const status = err?.status ?? err?.code ?? err?.error?.code;
  const msg = String(err?.message || err || "").toLowerCase();
  return (
    status === 503 ||
    status === 500 ||
    msg.includes("503") ||
    msg.includes("unavailable") ||
    msg.includes("high demand") ||
    msg.includes("overloaded") ||
    msg.includes("econnreset") ||
    msg.includes("etimedout")
  );
}

function isModelNotFoundError(err: any): boolean {
  const status = err?.status ?? err?.code ?? err?.error?.code;
  const msg = String(err?.message || err || "").toLowerCase();
  return (
    status === 404 ||
    msg.includes("404") ||
    msg.includes("not_found") ||
    msg.includes("is not found") ||
    msg.includes("no longer available") ||
    msg.includes("not supported for generatecontent")
  );
}

function isGeminiKeyError(err: any): boolean {
  const status = err?.status ?? err?.code ?? err?.error?.code;
  const msg = String(err?.message || err || "").toLowerCase();
  return (
    status === 403 ||
    msg.includes("api_key_invalid") ||
    msg.includes("api key not valid") ||
    msg.includes("permission_denied") ||
    msg.includes("403")
  );
}

function getGeminiHttpStatus(err: any): number {
  if (isGeminiKeyError(err)) return 503;
  if (isQuotaOrRateLimitError(err)) return 429;
  if (isRetryableGeminiError(err)) return 503;
  return 500;
}

function formatGeminiErrorMessage(err: any): string {
  const raw = String(err?.message || err || "").trim();
  const lower = raw.toLowerCase();
  const detailSuffix = raw ? ` (${raw.slice(0, 220)})` : "";
  if (isQuotaOrRateLimitError(err)) {
    return "تم استنفاد حصة الطلبات الحالية لواجهة Gemini API (429 / RESOURCE_EXHAUSTED). يرجى الانتظار دقيقة ثم إعادة المحاولة، أو اختيار مفتاح API بباقة مدفوعة من لوحة Settings > Secrets لرفع الحد اليومي واللحظي للطلبات.";
  }
  if (lower.includes("503") || lower.includes("unavailable") || lower.includes("high demand") || lower.includes("overloaded")) {
    return `خدمة الذكاء الاصطناعي تشهد ضغطاً مؤقتاً حالياً (503). يرجى إعادة المحاولة بعد بضع ثوانٍ.${detailSuffix}`;
  }
  if (isGeminiKeyError(err)) {
    return `مفتاح GEMINI_API_KEY المضبوط في Settings > Secrets غير صالح أو يفتقر للصلاحية المطلوبة. يرجى التحقق منه وتحديثه في لوحة Settings > Secrets ثم إعادة المحاولة.${detailSuffix}`;
  }
  if (isModelNotFoundError(err)) {
    return `النموذج المطلوب غير متاح أو غير مدعوم في هذا المشروع.${detailSuffix}`;
  }
  return raw ? `تعذر إتمام طلب الذكاء الاصطناعي: ${raw.slice(0, 240)}` : "حدث خطأ أثناء الاتصال بخدمة الذكاء الاصطناعي.";
}

const modelQuotaCooldownUntil = new Map<string, number>();
const MODEL_QUOTA_COOLDOWN_MS = 60_000;

async function callGeminiWithRetry<T>(
  fn: () => Promise<T>,
  options?: { maxRetries?: number; onRetry?: (attempt: number, maxRetries: number) => void }
): Promise<T> {
  const maxRetries = options?.maxRetries ?? 2;
  let lastError: any;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err: any) {
      lastError = err;
      if (attempt >= maxRetries || !isRetryableGeminiError(err)) {
        throw err;
      }
      const backoffMs = 1500 * Math.pow(2, attempt) + Math.floor(Math.random() * 450);
      console.info(
        `[GEMINI RETRY] Attempt ${attempt + 1}/${maxRetries} transient failure (${err?.status || "retryable"}). Retrying in ${backoffMs}ms...`
      );
      options?.onRetry?.(attempt + 1, maxRetries);
      await new Promise((resolve) => setTimeout(resolve, backoffMs));
    }
  }
  throw lastError;
}

async function generateContentWithModelFallbackMeta(
  ai: GoogleGenAI,
  paramsBuilder: (modelName: string) => any,
  options?: { maxRetries?: number; preferredModels?: string[] }
): Promise<{ response: any; modelUsed: string }> {
  const baseModels = options?.preferredModels?.length ? options.preferredModels : SERVER_GEMINI_MODELS;
  const now = Date.now();
  const readyModels = baseModels.filter((m) => (modelQuotaCooldownUntil.get(m) || 0) <= now);
  const coolingModels = baseModels
    .filter((m) => (modelQuotaCooldownUntil.get(m) || 0) > now)
    .sort((a, b) => (modelQuotaCooldownUntil.get(a) || 0) - (modelQuotaCooldownUntil.get(b) || 0));
  const candidateModels = readyModels.length > 0 ? readyModels : coolingModels.slice(0, 1);

  const maxRetries = options?.maxRetries ?? 1;
  let lastError: any;
  for (let i = 0; i < candidateModels.length; i++) {
    const modelName = candidateModels[i];
    try {
      const response = await callGeminiWithRetry(() => ai.models.generateContent(paramsBuilder(modelName)), {
        maxRetries,
      });
      modelQuotaCooldownUntil.delete(modelName);
      return { response, modelUsed: modelName };
    } catch (err: any) {
      lastError = err;
      const isQuota = isQuotaOrRateLimitError(err);
      if (isQuota) {
        modelQuotaCooldownUntil.set(modelName, Date.now() + MODEL_QUOTA_COOLDOWN_MS);
      }
      const canFallback =
        i < candidateModels.length - 1 &&
        (isModelNotFoundError(err) || isQuota || isRetryableGeminiError(err));
      if (canFallback) {
        console.info(
          `[GEMINI FALLBACK] Model "${modelName}" returned ${isQuota ? "429 quota limit" : err?.status || "error"}; switching to "${candidateModels[i + 1]}".`
        );
        continue;
      }
      throw err;
    }
  }
  throw lastError;
}

async function generateContentWithModelFallback(
  ai: GoogleGenAI,
  paramsBuilder: (modelName: string) => any,
  preferredModels: string[] = SERVER_GEMINI_MODELS
) {
  const { response } = await generateContentWithModelFallbackMeta(ai, paramsBuilder, { preferredModels });
  return response;
}

function safeJsonParse(raw: string): any {
  if (!raw) return null;
  let cleaned = raw.trim();
  cleaned = cleaned.replace(/^```json\s*/i, "").replace(/^```\s*/i, "").replace(/```$/, "").trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const objMatch = cleaned.match(/\{[\s\S]*\}/);
    if (objMatch) {
      try {
        return JSON.parse(objMatch[0]);
      } catch {}
    }
    const arrMatch = cleaned.match(/\[[\s\S]*\]/);
    if (arrMatch) {
      try {
        return JSON.parse(arrMatch[0]);
      } catch {}
    }
    return null;
  }
}

function safeParseQuestionsJson(rawText: string): {
  questions: any[];
  insufficientSource: boolean;
  insufficientReason: string;
} {
  const input = String(rawText || "").trim();
  if (!input) return { questions: [], insufficientSource: false, insufficientReason: "" };

  let cleaned = input
    .replace(/^```(?:json|JSON)?\s*/i, "")
    .replace(/```\s*$/i, "")
    .replace(/```(?:json|JSON)?/gi, "")
    .trim();

  const firstBrace = cleaned.indexOf("{");
  const firstBracket = cleaned.indexOf("[");
  if (firstBrace !== -1 || firstBracket !== -1) {
    let startIdx = 0;
    let endChar = "}";
    if (firstBracket !== -1 && (firstBrace === -1 || firstBracket < firstBrace)) {
      startIdx = firstBracket;
      endChar = "]";
    } else {
      startIdx = firstBrace;
      endChar = "}";
    }
    const lastIdx = cleaned.lastIndexOf(endChar);
    if (lastIdx > startIdx) {
      cleaned = cleaned.slice(startIdx, lastIdx + 1);
    } else if (startIdx > 0) {
      cleaned = cleaned.slice(startIdx);
    }
  }

  try {
    const direct = JSON.parse(cleaned);
    if (Array.isArray(direct)) {
      return {
        questions: direct.filter((x) => x && typeof x === "object"),
        insufficientSource: false,
        insufficientReason: "",
      };
    }
    if (direct && typeof direct === "object") {
      return {
        questions: Array.isArray(direct.questions)
          ? direct.questions.filter((x: any) => x && typeof x === "object")
          : [],
        insufficientSource: Boolean(direct.insufficientSource),
        insufficientReason: String(direct.insufficientReason || "").trim(),
      };
    }
  } catch {
    // Fall through to object-by-object recovery
  }

  const qAnchor = cleaned.indexOf('"questions"');
  let scan = cleaned;
  if (qAnchor !== -1) {
    const br = cleaned.indexOf("[", qAnchor);
    if (br !== -1) scan = cleaned.slice(br);
  }

  const recovered: any[] = [];
  let inString = false;
  let escaped = false;
  let depth = 0;
  let objStart = -1;

  for (let i = 0; i < scan.length; i++) {
    const ch = scan[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === "{") {
      if (depth === 0) objStart = i;
      depth += 1;
    } else if (ch === "}") {
      if (depth > 0) {
        depth -= 1;
        if (depth === 0 && objStart !== -1) {
          const candidate = scan.slice(objStart, i + 1);
          objStart = -1;
          try {
            const obj = JSON.parse(candidate);
            if (obj && typeof obj === "object" && (obj.question || obj.text) && obj.answer) {
              recovered.push(obj);
            }
          } catch {}
        }
      }
    }
  }

  const reasonMatch = cleaned.match(/"insufficientReason"\s*:\s*"([^"]*)"/);
  const insufMatch = cleaned.match(/"insufficientSource"\s*:\s*(true|false)/i);
  return {
    questions: recovered,
    insufficientSource: insufMatch ? insufMatch[1].toLowerCase() === "true" : false,
    insufficientReason: reasonMatch ? reasonMatch[1] : "",
  };
}

// =========================================================================
// INTELLIGENT VIDEO FETCHING, TRANSCRIPTION & SCENE CLIPPING HELPERS
// =========================================================================

const execFileAsync = promisify(execFile);
const VIDEO_CACHE_DIR = path.join(process.cwd(), ".cache", "videos");
const CLIP_CACHE_DIR = path.join(process.cwd(), ".cache", "clips");
const TEMP_AUDIO_DIR = path.join(process.cwd(), ".cache", "audio-tmp");

for (const dir of [VIDEO_CACHE_DIR, CLIP_CACHE_DIR, TEMP_AUDIO_DIR]) {
  fs.mkdirSync(dir, { recursive: true });
}

interface VideoTranscriptSeg {
  start: number;
  end: number;
  text: string;
}

interface VideoJobState {
  jobId: string;
  status: "queued" | "processing" | "completed" | "failed";
  progress: number;
  stepLabel: string;
  createdAt: number;
  result?: any;
  error?: string;
}

const videoJobs = new Map<string, VideoJobState>();

setInterval(() => {
  const cutoff = Date.now() - 2 * 60 * 60 * 1000;
  for (const [id, job] of videoJobs.entries()) {
    if (job.createdAt < cutoff) videoJobs.delete(id);
  }
}, 15 * 60 * 1000).unref();

function extractYouTubeId(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.toLowerCase();
    if (host.includes("youtu.be")) {
      const id = u.pathname.replace(/^\/+/, "").split("/")[0];
      return id && id.length === 11 ? id : null;
    }
    if (host.includes("youtube.com") || host.includes("youtube-nocookie.com")) {
      const v = u.searchParams.get("v");
      if (v && v.length === 11) return v;
      const parts = u.pathname.split("/").filter(Boolean);
      const embedIdx = parts.findIndex((p) => p === "embed" || p === "shorts" || p === "live");
      if (embedIdx >= 0 && parts[embedIdx + 1]?.length === 11) {
        return parts[embedIdx + 1];
      }
    }
    return null;
  } catch {
    return null;
  }
}

function resolveLocalVideoInput(videoUrlOrStream: string): string {
  if (videoUrlOrStream.startsWith("/api/video/stream/")) {
    const fileId = videoUrlOrStream.replace("/api/video/stream/", "").split("?")[0];
    if (/^[a-zA-Z0-9._-]+$/.test(fileId)) {
      const localPath = path.join(VIDEO_CACHE_DIR, fileId);
      if (fs.existsSync(localPath)) return localPath;
    }
  }
  return videoUrlOrStream;
}

async function probeMediaMetadata(inputSource: string): Promise<{ duration: number; hasAudio: boolean }> {
  try {
    const { stdout } = await execFileAsync(
      "ffprobe",
      ["-v", "quiet", "-print_format", "json", "-show_format", "-show_streams", inputSource],
      { timeout: 25000, maxBuffer: 4 * 1024 * 1024 }
    );
    const parsed = JSON.parse(stdout || "{}");
    const dur = Math.round(Number(parsed?.format?.duration || 0));
    const hasAudio = Array.isArray(parsed?.streams)
      ? parsed.streams.some((s: any) => s.codec_type === "audio")
      : true;
    return { duration: Number.isFinite(dur) ? Math.max(0, dur) : 0, hasAudio };
  } catch (err: any) {
    console.warn("[FFPROBE] probe failed:", err?.message || err);
    return { duration: 0, hasAudio: false };
  }
}

function formatSecToMMSS(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

function parseTimestampToken(token: string): number {
  const parts = token.trim().split(":").map(Number);
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0] || 0;
}

function parseTimestampedTranscriptLines(rawText: string, offsetSec = 0, fallbackDuration = 60): VideoTranscriptSeg[] {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const segments: VideoTranscriptSeg[] = [];
  const lineRegex = /^\[?(\d{1,2}:\d{2}(?::\d{2})?)(?:\s*[-–]\s*(\d{1,2}:\d{2}(?::\d{2})?))?\]?\s*[:\-–]?\s*(.+)$/;

  for (const line of lines) {
    const m = line.match(lineRegex);
    if (m) {
      const start = parseTimestampToken(m[1]) + offsetSec;
      const explicitEnd = m[2] ? parseTimestampToken(m[2]) + offsetSec : 0;
      const text = m[3].trim();
      if (text) {
        segments.push({
          start,
          end: explicitEnd > start ? explicitEnd : start + 8,
          text,
        });
      }
    } else if (segments.length > 0) {
      segments[segments.length - 1].text += ` ${line}`;
    } else {
      segments.push({
        start: offsetSec,
        end: offsetSec + Math.max(10, fallbackDuration),
        text: line,
      });
    }
  }

  for (let i = 0; i < segments.length - 1; i++) {
    if (segments[i + 1].start > segments[i].start) {
      segments[i].end = Math.max(segments[i].start + 2, segments[i + 1].start);
    }
  }
  return segments;
}

async function fetchYouTubeMetadataAndCaptions(videoUrl: string): Promise<{
  videoId: string;
  title: string;
  thumbnailUrl: string;
  totalDuration: number;
  transcriptSegments: VideoTranscriptSeg[];
  restrictsDirectDownload: boolean;
  message: string;
}> {
  const videoId = extractYouTubeId(videoUrl);
  if (!videoId) {
    throw new Error("تعذر استخراج معرف فيديو YouTube من الرابط.");
  }

  let title = "فيديو موثق من YouTube";
  let thumbnailUrl = `https://img.youtube.com/vi/${videoId}/hqdefault.jpg`;
  let totalDuration = 0;
  let transcriptSegments: VideoTranscriptSeg[] = [];

  try {
    const oembedRes = await axios.get(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`)}&format=json`,
      { timeout: 10000 }
    );
    if (oembedRes.data?.title) title = String(oembedRes.data.title);
    if (oembedRes.data?.thumbnail_url) thumbnailUrl = String(oembedRes.data.thumbnail_url);
  } catch {
    // Fallback to HTML title if oEmbed blocked
  }

  try {
    const watchRes = await axios.get(`https://www.youtube.com/watch?v=${videoId}&hl=ar`, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
        "Accept-Language": "ar,en-US;q=0.9,en;q=0.8",
      },
      timeout: 15000,
    });
    const html = typeof watchRes.data === "string" ? watchRes.data : "";
    const lenMatch = html.match(/"lengthSeconds"\s*:\s*"(\d+)"/);
    if (lenMatch) totalDuration = Number(lenMatch[1]) || 0;

    const titleMatch = html.match(/<title>(.*?)<\/title>/);
    if (titleMatch && title === "فيديو موثق من YouTube") {
      title = titleMatch[1].replace(/\s*-\s*YouTube\s*$/i, "").trim();
    }

    const tracksMatch = html.match(/"captionTracks"\s*:\s*(\[[\s\S]*?\])\s*,\s*"audioTracks"/);
    const fallbackTracksMatch = !tracksMatch ? html.match(/"captionTracks"\s*:\s*(\[.*?\])/) : null;
    const rawTracks = tracksMatch?.[1] || fallbackTracksMatch?.[1];

    if (rawTracks) {
      const tracks = JSON.parse(rawTracks);
      if (Array.isArray(tracks) && tracks.length > 0) {
        const picked =
          tracks.find((t: any) => String(t.languageCode || "").startsWith("ar") && t.kind !== "asr") ||
          tracks.find((t: any) => String(t.languageCode || "").startsWith("ar")) ||
          tracks[0];

        if (picked?.baseUrl) {
          const capUrl = `${picked.baseUrl}&fmt=json3`;
          const capRes = await axios.get(capUrl, { timeout: 12000 });
          const events = capRes.data?.events;
          if (Array.isArray(events)) {
            for (const ev of events) {
              const segText = Array.isArray(ev.segs)
                ? ev.segs.map((s: any) => s.utf8 || "").join("").replace(/\s+/g, " ").trim()
                : "";
              if (!segText) continue;
              const start = Math.max(0, Number(ev.tStartMs || 0) / 1000);
              const dur = Math.max(1, Number(ev.dDurationMs || 4000) / 1000);
              transcriptSegments.push({
                start: Math.round(start * 10) / 10,
                end: Math.round((start + dur) * 10) / 10,
                text: segText,
              });
            }
          }
        }
      }
    }
  } catch (err: any) {
    console.warn("[YOUTUBE] caption/metadata inspect notice:", err?.message || err);
  }

  if (totalDuration === 0 && transcriptSegments.length > 0) {
    totalDuration = Math.ceil(transcriptSegments[transcriptSegments.length - 1].end);
  }

  const message =
    transcriptSegments.length > 0
      ? "تم جلب بيانات الفيديو ونص الترجمة الزمنية من YouTube بنجاح."
      : "تم جلب بيانات الفيديو من YouTube. المنصة تفرض قيوداً على التحميل المباشر ولا تتوفر ترجمة نصية مفعلة؛ يمكنك لصق نص التفريغ أو رفع ملف الصوت لاستخراج المقاطع بالذكاء الاصطناعي.";

  return {
    videoId,
    title,
    thumbnailUrl,
    totalDuration,
    transcriptSegments,
    restrictsDirectDownload: true,
    message,
  };
}

async function transcribeDirectMediaWithGemini(
  ai: GoogleGenAI,
  inputSource: string,
  totalDuration: number,
  onProgress?: (pct: number, label: string) => void
): Promise<VideoTranscriptSeg[]> {
  const effectiveDuration = totalDuration > 0 ? totalDuration : 600;
  const chunkLengthSec = 540; // 9 minutes per compact MP3 chunk to remain comfortably under inline limits
  const numChunks = Math.min(6, Math.max(1, Math.ceil(effectiveDuration / chunkLengthSec)));
  const allSegments: VideoTranscriptSeg[] = [];

  for (let i = 0; i < numChunks; i++) {
    const startSec = i * chunkLengthSec;
    const chunkDur = Math.min(chunkLengthSec, Math.max(15, effectiveDuration - startSec));
    const tmpMp3 = path.join(TEMP_AUDIO_DIR, `chunk_${crypto.randomBytes(8).toString("hex")}.mp3`);

    try {
      onProgress?.(
        35 + Math.round((i / numChunks) * 28),
        `تحويل الصوت إلى نص زمني دقيق (الجزء ${i + 1} من ${numChunks})...`
      );

      await execFileAsync(
        "ffmpeg",
        [
          "-y",
          "-ss",
          String(startSec),
          "-t",
          String(chunkDur),
          "-i",
          inputSource,
          "-vn",
          "-ac",
          "1",
          "-ar",
          "16000",
          "-b:a",
          "32k",
          tmpMp3,
        ],
        { timeout: 120000 }
      );

      if (!fs.existsSync(tmpMp3)) continue;
      const audioBuf = fs.readFileSync(tmpMp3);
      if (audioBuf.length < 512) continue;

      const audioPart = {
        inlineData: {
          mimeType: "audio/mp3",
          data: audioBuf.toString("base64"),
        },
      };

      const resp = await callGeminiWithRetry(
        () =>
          ai.models.generateContent({
            model: "gemini-3.5-transcribe",
            contents: {
              parts: [
                audioPart,
                {
                  text: "فرّغ هذا التسجيل الصوتي باللغة العربية بدقة كاملة وبشكل أسطر زمنية واضحة بالصيغة التالية في كل سطر: [MM:SS] النص المنطوق حرفياً. لا تحذف أي تفصيل مهم أو اسم أو رقم أو دليل علمي.",
                },
              ],
            },
          }),
        {
          maxRetries: 3,
          onRetry: (attempt) => {
            onProgress?.(
              35 + Math.round((i / numChunks) * 28),
              `خدمة التفريغ مزدحمة مؤقتاً، إعادة المحاولة (${attempt}/3) للجزء ${i + 1}...`
            );
          },
        }
      );

      const rawTranscript = (resp.text || "").trim();
      if (rawTranscript) {
        const parsedSegs = parseTimestampedTranscriptLines(rawTranscript, startSec, chunkDur);
        allSegments.push(...parsedSegs);
      }
    } finally {
      if (fs.existsSync(tmpMp3)) {
        try {
          fs.unlinkSync(tmpMp3);
        } catch {}
      }
    }
  }

  return allSegments;
}

function buildCompactTimestampedTranscript(segments: VideoTranscriptSeg[], maxChars = 30000): string {
  const lines: string[] = [];
  let len = 0;
  for (const s of segments) {
    const line = `[${formatSecToMMSS(s.start)} - ${formatSecToMMSS(s.end)}] ${s.text}`;
    if (len + line.length + 1 > maxChars) break;
    lines.push(line);
    len += line.length + 1;
  }
  return lines.join("\n");
}

function clampClipWithNaturalBounds(
  rawStart: number,
  rawEnd: number,
  totalDuration: number,
  segments: VideoTranscriptSeg[]
): { startTime: number; endTime: number; duration: number } {
  let start = Math.max(0, Math.floor(Number(rawStart) || 0));
  let end = Math.max(start + 8, Math.ceil(Number(rawEnd) || start + 20));

  // Snap smoothly to spoken transcript segment boundaries when overlapping mid-sentence
  if (segments.length > 0) {
    const startSeg = segments.find((s) => s.start <= start && s.end > start);
    if (startSeg && start - startSeg.start <= 12) {
      start = Math.max(0, Math.floor(startSeg.start));
    }
    const endSeg = segments.find((s) => s.start < end && s.end >= end);
    if (endSeg && endSeg.end - end <= 12) {
      end = Math.ceil(endSeg.end);
    }
  }

  // Add subtle protective speech padding (min 3s before/after if available without overflowing)
  start = Math.max(0, start - 2);
  end = end + 2;

  if (totalDuration > 0) {
    start = Math.min(start, Math.max(0, totalDuration - 5));
    end = Math.min(totalDuration, Math.max(start + 4, end));
  }

  return {
    startTime: start,
    endTime: end,
    duration: Math.max(1, end - start),
  };
}

async function startServer() {
  const app = express();
  const PORT = 3000;
  const server = http.createServer(app);

  app.set("trust proxy", true);
  app.use(express.json({ limit: "12mb" }));

  process.on("unhandledRejection", (reason, promise) => {
    console.error("[CRITICAL] Unhandled Rejection at:", promise, "reason:", reason);
  });

  process.on("uncaughtException", (error) => {
    console.error("[CRITICAL] Uncaught Exception:", error);
  });

  // Health Check
  app.get("/api/health", (_req, res) => {
    res.json({
      status: "ok",
      uptime: process.uptime(),
      aiConfigured: getServerGeminiKeyInfo().diagnostics.hasKey,
    });
  });

  // Authoritative Server Clock for Synchronized Competition Timers
  app.get("/api/time", (_req, res) => {
    res.set({
      "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
      Pragma: "no-cache",
      Expires: "0",
    });
    res.json({
      serverTime: Date.now(),
    });
  });

  // Privacy-Safe Hashed Network Identifier (for cross-session anti-repeat sync on same network; raw IP never exposed)
  app.get("/api/client-network-id", (req, res) => {
    const rawIp =
      String(req.headers["x-forwarded-for"] || "")
        .split(",")[0]
        .trim() ||
      req.socket.remoteAddress ||
      "local";
    const digest = crypto
      .createHmac("sha256", PASSKEY_SEAL_KEY)
      .update(`network-anti-repeat:v1:${rawIp}`)
      .digest("hex")
      .slice(0, 24);
    res.set("Cache-Control", "no-store");
    res.json({
      networkId: `net_${digest}`,
    });
  });

  // =========================================================================
  // CUSTOM USERNAME/PASSWORD AUTH & SERVER-VERIFIED WEBAUTHN PASSKEYS
  // =========================================================================

  app.post("/api/auth/login", (req, res) => {
    try {
      const rawUsername = typeof req.body?.username === "string" ? req.body.username.trim().toLowerCase() : "";
      const password = typeof req.body?.password === "string" ? req.body.password : "";

      if (!rawUsername || !password) {
        return res.status(400).json({ error: "يرجى إدخال اسم المستخدم وكلمة المرور." });
      }

      // Per-IP + username login attempt rate limiting (15 failed tries / 15 min)
      const clientIp =
        String(req.headers["x-forwarded-for"] || "")
          .split(",")[0]
          .trim() ||
        req.socket.remoteAddress ||
        "unknown";
      const rateKey = `${clientIp}:${rawUsername}`;
      const now = Date.now();
      const bucket = loginRateBuckets.get(rateKey);
      if (bucket && bucket.resetAt > now && bucket.count >= 15) {
        return res.status(429).json({
          error: "تم تجاوز الحد المسموح لمحاولات تسجيل الدخول. يرجى الانتظار قليلاً ثم المحاولة مجدداً.",
        });
      }

      const recordFailure = () => {
        const cur = loginRateBuckets.get(rateKey);
        if (!cur || cur.resetAt <= now) {
          loginRateBuckets.set(rateKey, { count: 1, resetAt: now + 15 * 60 * 1000 });
        } else {
          cur.count += 1;
        }
      };

      // Strictly verify against server-authoritative user registry (never trust client-supplied hashes/roles)
      const serverUsers = loadServerUsers();
      const matched = serverUsers.find((u) => u.username.toLowerCase() === rawUsername);

      if (!matched) {
        recordFailure();
        return res.status(401).json({ error: "اسم المستخدم أو كلمة المرور غير صحيحة." });
      }

      if (!matched.isActive) {
        return res.status(403).json({
          error: "تم تعطيل هذا الحساب من قبل الإدارة. تواصل مع الدعم الفني.",
        });
      }

      let valid = false;
      if (matched.username === SUPER_ADMIN_USERNAME) {
        const envOverride = (process.env.SUPER_ADMIN_PASSWORD || "").trim();
        if (envOverride) {
          valid = safeTimingEqual(password, envOverride);
        } else {
          valid = verifyPbkdf2Password(
            password,
            matched.passwordSalt,
            matched.passwordHash,
            matched.passwordIterations
          );
        }
      } else {
        valid = verifyPbkdf2Password(
          password,
          matched.passwordSalt,
          matched.passwordHash,
          matched.passwordIterations
        );
      }

      if (!valid) {
        recordFailure();
        return res.status(401).json({ error: "اسم المستخدم أو كلمة المرور غير صحيحة." });
      }

      loginRateBuckets.delete(rateKey);

      const jti = crypto.randomBytes(16).toString("hex");
      const exp = Date.now() + 12 * 3600 * 1000;
      const adminSessionToken = signToken({
        jti,
        userId: matched.id,
        username: matched.username,
        fullName: matched.fullName,
        role: matched.role,
        authMethod: "password",
        exp,
      });

      return res.json({
        authenticated: true,
        userId: matched.id,
        username: matched.username,
        fullName: matched.fullName,
        role: matched.role,
        adminSessionToken,
        expiresAt: exp,
      });
    } catch (err: any) {
      console.error("[AUTH] login error:", err);
      return res.status(500).json({ error: "تعذر إتمام تسجيل الدخول حالياً." });
    }
  });

  // Server-verified Firebase Google ID Token -> Admin Session Exchange
  app.post("/api/auth/google-session", async (req, res) => {
    try {
      const idToken = typeof req.body?.idToken === "string" ? req.body.idToken.trim() : "";
      if (!idToken) {
        return res.status(400).json({ error: "رمز تحقق Google غير موجود." });
      }

      const firebaseCfgPath = path.join(process.cwd(), "firebase-applet-config.json");
      let apiKey = process.env.VITE_FIREBASE_API_KEY || "";
      if (!apiKey && fs.existsSync(firebaseCfgPath)) {
        try {
          const parsedCfg = JSON.parse(fs.readFileSync(firebaseCfgPath, "utf-8"));
          apiKey = String(parsedCfg?.apiKey || "").trim();
        } catch {}
      }

      if (!apiKey) {
        return res.status(503).json({ error: "إعدادات مصادقة Firebase غير مكتملة على الخادم." });
      }

      const verifyRes = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ idToken }),
        }
      );

      if (!verifyRes.ok) {
        return res.status(401).json({ error: "جلسة Google غير صالحة أو منتهية الصلاحية." });
      }

      const verifyData: any = await verifyRes.json();
      const userRecord = Array.isArray(verifyData?.users) ? verifyData.users[0] : null;
      const verifiedEmail = String(userRecord?.email || "").trim().toLowerCase();
      const emailVerified = Boolean(userRecord?.emailVerified);

      if (!verifiedEmail || !emailVerified) {
        return res.status(403).json({ error: "يجب استخدام حساب Google موثّق البريد الإلكتروني." });
      }

      const OWNER_EMAIL = "alahsaey@gmail.com";
      const isOwnerEmail = verifiedEmail === OWNER_EMAIL;

      const serverUsers = loadServerUsers();
      const emailPrefix = verifiedEmail.split("@")[0].toLowerCase();
      const matchedUser =
        (isOwnerEmail
          ? serverUsers.find((u) => u.username.toLowerCase() === SUPER_ADMIN_USERNAME)
          : null) ||
        serverUsers.find(
          (u) =>
            u.username.toLowerCase() === verifiedEmail ||
            u.username.toLowerCase() === emailPrefix
        );

      if (!isOwnerEmail && (!matchedUser || !matchedUser.isActive)) {
        return res.status(403).json({
          error: `الحساب (${verifiedEmail}) غير مخوّل للدخول إلى لوحة الإدارة.`,
        });
      }

      const resolvedUserId = matchedUser?.id || (isOwnerEmail ? SUPER_ADMIN_USER_ID : `google_${userRecord.localId}`);
      const resolvedUsername = matchedUser?.username || (isOwnerEmail ? SUPER_ADMIN_USERNAME : emailPrefix);
      const resolvedFullName =
        matchedUser?.fullName || String(userRecord?.displayName || "").trim() || resolvedUsername;
      const resolvedRole = isOwnerEmail ? "super_admin" : matchedUser?.role || "admin";

      const jti = crypto.randomBytes(16).toString("hex");
      const exp = Date.now() + 12 * 3600 * 1000;
      const adminSessionToken = signToken({
        jti,
        userId: resolvedUserId,
        username: resolvedUsername,
        fullName: resolvedFullName,
        role: resolvedRole,
        authMethod: "google",
        exp,
      });

      return res.json({
        authenticated: true,
        userId: resolvedUserId,
        username: resolvedUsername,
        fullName: resolvedFullName,
        role: resolvedRole,
        firebaseEmail: verifiedEmail,
        adminSessionToken,
        expiresAt: exp,
      });
    } catch (err: any) {
      console.error("[AUTH] google-session error:", err);
      return res.status(500).json({ error: "تعذر التحقق من جلسة Google حالياً." });
    }
  });

  // Server-authoritative Users Management API (strictly protected by super_admin)
  app.get("/api/auth/users", requireAdminAuth, requireSuperAdmin, (_req, res) => {
    const users = loadServerUsers().map(toPublicServerUser);
    res.json({ users });
  });

  app.post("/api/auth/users", requireAdminAuth, requireSuperAdmin, (req, res) => {
    try {
      const fullName = typeof req.body?.fullName === "string" ? req.body.fullName.trim() : "";
      const username = typeof req.body?.username === "string" ? req.body.username.trim().toLowerCase() : "";
      const password = typeof req.body?.password === "string" ? req.body.password : "";
      const role: "admin" | "operator" = req.body?.role === "admin" ? "admin" : "operator";
      const requestedId = typeof req.body?.id === "string" && req.body.id.trim() ? req.body.id.trim() : "";

      if (fullName.length < 2) {
        return res.status(400).json({ error: "يرجى إدخال الاسم الكامل للمستخدم." });
      }
      if (!/^[a-z0-9._-]{3,32}$/.test(username)) {
        return res.status(400).json({ error: "صيغة اسم المستخدم غير صالحة." });
      }
      if (password.length < 6) {
        return res.status(400).json({ error: "كلمة المرور يجب أن تكون 6 أحرف على الأقل." });
      }

      const users = loadServerUsers();
      if (users.some((u) => u.username.toLowerCase() === username)) {
        return res.status(409).json({ error: "اسم المستخدم مستخدم بالفعل." });
      }

      const hashed = hashPasswordServer(password);
      const nowIso = new Date().toISOString();
      const newUser: ServerSystemUser = {
        id: requestedId || `user_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
        username,
        fullName,
        role,
        passwordSalt: hashed.salt,
        passwordHash: hashed.hash,
        passwordIterations: hashed.iterations,
        isActive: true,
        isProtected: false,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      saveServerUsers([...users, newUser]);
      return res.status(201).json({ user: toPublicServerUser(newUser) });
    } catch (err: any) {
      console.error("[AUTH] create user error:", err);
      return res.status(500).json({ error: "تعذر إنشاء المستخدم." });
    }
  });

  app.patch("/api/auth/users/:id", requireAdminAuth, requireSuperAdmin, (req, res) => {
    try {
      const targetId = String(req.params.id || "").trim();
      const users = loadServerUsers();
      const target = users.find((u) => u.id === targetId);
      if (!target) {
        return res.status(404).json({ error: "المستخدم غير موجود." });
      }

      const isProtected = target.isProtected || target.username === SUPER_ADMIN_USERNAME;
      if (isProtected) {
        if (req.body?.isActive === false) {
          return res.status(403).json({ error: "لا يمكن تعطيل حساب الدعم الفني الأساسي." });
        }
        if (req.body?.role && req.body.role !== "super_admin") {
          return res.status(403).json({ error: "لا يمكن تغيير صلاحية حساب الدعم الفني الأساسي." });
        }
      }

      const nextRole: ServerSystemUser["role"] = isProtected
        ? "super_admin"
        : req.body?.role === "admin"
          ? "admin"
          : req.body?.role === "operator"
            ? "operator"
            : target.role;

      const updated = users.map((u) =>
        u.id === targetId
          ? {
              ...u,
              fullName:
                typeof req.body?.fullName === "string" && req.body.fullName.trim().length >= 2
                  ? req.body.fullName.trim()
                  : u.fullName,
              role: nextRole,
              isActive: isProtected
                ? true
                : typeof req.body?.isActive === "boolean"
                  ? req.body.isActive
                  : u.isActive,
              updatedAt: new Date().toISOString(),
            }
          : u
      );

      saveServerUsers(updated);
      const saved = updated.find((u) => u.id === targetId)!;
      return res.json({ user: toPublicServerUser(saved) });
    } catch (err: any) {
      console.error("[AUTH] update user error:", err);
      return res.status(500).json({ error: "تعذر تحديث بيانات المستخدم." });
    }
  });

  app.patch("/api/auth/users/:id/password", requireAdminAuth, (req, res) => {
    try {
      const targetId = String(req.params.id || "").trim();
      const actor = (req as any).adminUser;
      const isActorSuperAdmin = actor.role === "super_admin" || actor.username === SUPER_ADMIN_USERNAME;

      if (!isActorSuperAdmin && actor.userId !== targetId) {
        return res.status(403).json({ error: "لا تملك صلاحية تغيير كلمة مرور هذا الحساب." });
      }

      const newPassword = typeof req.body?.password === "string" ? req.body.password : "";
      if (newPassword.length < 6) {
        return res.status(400).json({ error: "كلمة المرور الجديدة يجب أن تكون 6 أحرف على الأقل." });
      }

      const users = loadServerUsers();
      const target = users.find((u) => u.id === targetId);
      if (!target) {
        return res.status(404).json({ error: "المستخدم غير موجود." });
      }

      const hashed = hashPasswordServer(newPassword);
      const updated = users.map((u) =>
        u.id === targetId
          ? {
              ...u,
              passwordSalt: hashed.salt,
              passwordHash: hashed.hash,
              passwordIterations: hashed.iterations,
              updatedAt: new Date().toISOString(),
            }
          : u
      );

      saveServerUsers(updated);
      return res.json({ success: true });
    } catch (err: any) {
      console.error("[AUTH] change password error:", err);
      return res.status(500).json({ error: "تعذر تحديث كلمة المرور." });
    }
  });

  app.delete("/api/auth/users/:id", requireAdminAuth, requireSuperAdmin, (req, res) => {
    try {
      const targetId = String(req.params.id || "").trim();
      const users = loadServerUsers();
      const target = users.find((u) => u.id === targetId);
      if (!target) {
        return res.status(404).json({ error: "المستخدم غير موجود." });
      }
      if (target.isProtected || target.username === SUPER_ADMIN_USERNAME) {
        return res.status(403).json({ error: "حساب الدعم الفني الرئيسي محمي ولا يمكن حذفه." });
      }

      saveServerUsers(users.filter((u) => u.id !== targetId));
      return res.json({ success: true });
    } catch (err: any) {
      console.error("[AUTH] delete user error:", err);
      return res.status(500).json({ error: "تعذر حذف المستخدم." });
    }
  });

  app.post("/api/auth/session/verify", (req, res) => {
    const sessionToken =
      (typeof req.body?.adminSessionToken === "string" ? req.body.adminSessionToken : "") ||
      (typeof req.headers["x-admin-session"] === "string" ? req.headers["x-admin-session"].trim() : "");

    if (sessionToken) {
      const payload = verifySignedToken<{
        jti: string;
        userId: string;
        username: string;
        fullName?: string;
        role: string;
        authMethod: string;
        exp: number;
      }>(sessionToken);

      if (payload && !revokedSessionJtis.has(payload.jti)) {
        return res.json({
          authenticated: true,
          authMethod: payload.authMethod || "password",
          userId: payload.userId,
          username: payload.username,
          fullName: payload.fullName || payload.username,
          isOwner: payload.role === "super_admin" || payload.username === SUPER_ADMIN_USERNAME,
          role: payload.role,
          expiresAt: payload.exp,
        });
      }
    }

    return res.status(401).json({ authenticated: false });
  });

  app.post("/api/auth/logout", (req, res) => {
    const sessionToken = typeof req.body?.adminSessionToken === "string" ? req.body.adminSessionToken : "";
    if (sessionToken) {
      const payload = verifySignedToken<{ jti: string; exp: number }>(sessionToken);
      if (payload?.jti) {
        revokedSessionJtis.set(payload.jti, payload.exp || Date.now() + 12 * 3600 * 1000);
      }
    }
    res.json({ success: true });
  });

  app.post("/api/auth/webauthn/register-options", requireAdminAuth, async (req, res) => {
    try {
      const adminUser = (req as any).adminUser as {
        userId: string;
        username: string;
        fullName: string;
        role: string;
      };

      const { origin, rpId } = resolveOriginAndRpId(req);
      const excludeIds: string[] = Array.isArray(req.body?.excludeCredentialIds)
        ? req.body.excludeCredentialIds.filter((x: any) => typeof x === "string")
        : [];

      const options = await generateRegistrationOptions({
        rpName: "مسابقة ابوالفواطم",
        rpID: rpId,
        userName: adminUser.username,
        userDisplayName: adminUser.fullName || adminUser.username,
        attestationType: "none",
        excludeCredentials: excludeIds.map((id) => ({ id })),
        authenticatorSelection: {
          authenticatorAttachment: "platform",
          residentKey: "preferred",
          userVerification: "required",
        },
        timeout: 60000,
      });

      const nonce = crypto.randomBytes(16).toString("hex");
      const challengeToken = signToken({
        type: "webauthn_reg",
        challenge: options.challenge,
        rpId,
        origin,
        userId: adminUser.userId,
        username: adminUser.username,
        fullName: adminUser.fullName,
        role: adminUser.role,
        nonce,
        exp: Date.now() + 3 * 60 * 1000,
      });

      return res.json({ options, challengeToken });
    } catch (err: any) {
      console.error("[WEBAUTHN] register-options error:", err);
      return res.status(500).json({ error: err?.message || "تعذر تجهيز تحدي تسجيل البصمة." });
    }
  });

  app.post("/api/auth/webauthn/register-verify", requireAdminAuth, async (req, res) => {
    try {
      const adminUser = (req as any).adminUser as {
        userId: string;
        username: string;
        fullName: string;
        role: string;
      };

      const { registrationResponse, challengeToken, deviceName } = req.body || {};
      if (!registrationResponse || typeof challengeToken !== "string") {
        return res.status(400).json({ error: "بيانات التحقق غير مكتملة." });
      }

      const challengePayload = verifySignedToken<{
        type: string;
        challenge: string;
        rpId: string;
        origin: string;
        userId: string;
        username: string;
        fullName: string;
        role: string;
        nonce: string;
        exp: number;
      }>(challengeToken);

      if (
        !challengePayload ||
        challengePayload.type !== "webauthn_reg" ||
        challengePayload.username !== adminUser.username ||
        usedChallengeNonces.has(challengePayload.nonce)
      ) {
        return res.status(400).json({ error: "انتهت صلاحية التحدي الأمني أو استُخدم مسبقاً. أعد المحاولة." });
      }

      usedChallengeNonces.set(challengePayload.nonce, challengePayload.exp);

      const verification = await verifyRegistrationResponse({
        response: registrationResponse,
        expectedChallenge: challengePayload.challenge,
        expectedOrigin: challengePayload.origin,
        expectedRPID: challengePayload.rpId,
        requireUserVerification: true,
      });

      if (!verification.verified || !verification.registrationInfo) {
        return res.status(400).json({ error: "فشل التحقق التشفيري من بصمة الجهاز." });
      }

      const { credential } = verification.registrationInfo;
      const publicKeyB64 = Buffer.from(credential.publicKey).toString("base64url");
      const integrityHash = computePasskeyIntegrity({
        credentialId: credential.id,
        publicKeyB64,
        rpId: challengePayload.rpId,
        username: adminUser.username,
      });

      return res.json({
        verified: true,
        passkey: {
          credentialId: credential.id,
          userId: adminUser.userId,
          username: adminUser.username,
          fullName: adminUser.fullName,
          role: adminUser.role,
          publicKeyB64,
          counter: credential.counter,
          transports: credential.transports || [],
          rpId: challengePayload.rpId,
          deviceName: typeof deviceName === "string" && deviceName.trim() ? deviceName.trim() : "جهاز معتمد بالبصمة",
          isActive: true,
          integrityHash,
        },
      });
    } catch (err: any) {
      console.error("[WEBAUTHN] register-verify error:", err);
      return res.status(400).json({ error: err?.message || "فشل التحقق من تسجيل البصمة." });
    }
  });

  app.post("/api/auth/webauthn/login-options", async (req, res) => {
    try {
      const { origin, rpId } = resolveOriginAndRpId(req);
      const allowCredentialIds: string[] = Array.isArray(req.body?.credentialIds)
        ? req.body.credentialIds.filter((id: any) => typeof id === "string" && id.length > 0)
        : [];

      const options = await generateAuthenticationOptions({
        rpID: rpId,
        userVerification: "required",
        timeout: 60000,
        allowCredentials:
          allowCredentialIds.length > 0
            ? allowCredentialIds.map((id) => ({ id }))
            : undefined,
      });

      const nonce = crypto.randomBytes(16).toString("hex");
      const challengeToken = signToken({
        type: "webauthn_login",
        challenge: options.challenge,
        rpId,
        origin,
        nonce,
        exp: Date.now() + 3 * 60 * 1000,
      });

      return res.json({ options, challengeToken });
    } catch (err: any) {
      console.error("[WEBAUTHN] login-options error:", err);
      return res.status(500).json({ error: err?.message || "تعذر إنشاء تحدي الدخول بالبصمة." });
    }
  });

  app.post("/api/auth/webauthn/login-verify", async (req, res) => {
    try {
      const { assertionResponse, challengeToken, passkeyRecord } = req.body || {};
      if (!assertionResponse || typeof challengeToken !== "string" || !passkeyRecord) {
        return res.status(400).json({ error: "بيانات المصادقة البيومترية ناقصة." });
      }

      const challengePayload = verifySignedToken<{
        type: string;
        challenge: string;
        rpId: string;
        origin: string;
        nonce: string;
        exp: number;
      }>(challengeToken);

      if (!challengePayload || challengePayload.type !== "webauthn_login" || usedChallengeNonces.has(challengePayload.nonce)) {
        return res.status(400).json({ error: "انتهت صلاحية جلسة الفحص البيومتري. يرجى المحاولة مجدداً." });
      }
      usedChallengeNonces.set(challengePayload.nonce, challengePayload.exp);

      if (passkeyRecord.isActive === false) {
        return res.status(403).json({ error: "تم تعطيل هذا الجهاز من قائمة الأجهزة الموثوقة." });
      }

      const boundUsername = typeof passkeyRecord.username === "string" ? passkeyRecord.username.toLowerCase() : "";
      if (!boundUsername) {
        return res.status(400).json({ error: "سجل البصمة غير مرتبط باسم مستخدم صالح." });
      }

      const expectedSeal = computePasskeyIntegrity({
        credentialId: passkeyRecord.credentialId,
        publicKeyB64: passkeyRecord.publicKeyB64,
        rpId: passkeyRecord.rpId || challengePayload.rpId,
        username: boundUsername,
      });

      if (!passkeyRecord.integrityHash || !safeTimingEqual(passkeyRecord.integrityHash, expectedSeal)) {
        return res.status(403).json({ error: "فشل التحقق من سلامة سجل البصمة المسجل لهذا الجهاز." });
      }

      const verification = await verifyAuthenticationResponse({
        response: assertionResponse,
        expectedChallenge: challengePayload.challenge,
        expectedOrigin: challengePayload.origin,
        expectedRPID: passkeyRecord.rpId || challengePayload.rpId,
        requireUserVerification: true,
        credential: {
          id: passkeyRecord.credentialId,
          publicKey: new Uint8Array(Buffer.from(passkeyRecord.publicKeyB64, "base64url")),
          counter: Number(passkeyRecord.counter || 0),
          transports: Array.isArray(passkeyRecord.transports) ? passkeyRecord.transports : undefined,
        },
      });

      if (!verification.verified) {
        return res.status(401).json({ error: "فشلت مطابقة التوقيع التشفيري لبصمة الجهاز." });
      }

      // Confirm user status and authoritative role from server user registry
      const serverUsers = loadServerUsers();
      const matchedServerUser = serverUsers.find((u) => u.username.toLowerCase() === boundUsername);
      if (!matchedServerUser) {
        return res.status(403).json({ error: "الحساب المرتبط بهذه البصمة لم يعد موجوداً في النظام." });
      }
      if (!matchedServerUser.isActive) {
        return res.status(403).json({ error: "تم تعطيل هذا الحساب من قبل الإدارة." });
      }

      const jti = crypto.randomBytes(16).toString("hex");
      const exp = Date.now() + 12 * 3600 * 1000;
      const adminSessionToken = signToken({
        jti,
        userId: matchedServerUser.id,
        username: matchedServerUser.username,
        fullName: matchedServerUser.fullName,
        role: matchedServerUser.role,
        authMethod: "webauthn",
        credentialId: passkeyRecord.credentialId,
        exp,
      });

      return res.json({
        verified: true,
        userId: matchedServerUser.id,
        username: matchedServerUser.username,
        fullName: matchedServerUser.fullName,
        role: matchedServerUser.role,
        newCounter: verification.authenticationInfo.newCounter,
        adminSessionToken,
        expiresAt: exp,
      });
    } catch (err: any) {
      console.error("[WEBAUTHN] login-verify error:", err);
      return res.status(401).json({ error: err?.message || "تعذر التحقق من بصمة الجهاز." });
    }
  });

  // =========================================================================
  // APPROVED SHIA SOURCES VERIFICATION
  // =========================================================================

  app.post("/api/sources/verify", requireAdminAuth, async (req, res) => {
    const { url } = req.body || {};
    if (!url || typeof url !== "string") {
      return res.status(400).json({ ok: false, message: "يرجى إدخال رابط المصدر أولاً." });
    }
    const result = await fetchReadableSourceContent(url.trim());
    return res.json({
      ok: result.ok,
      statusCode: result.statusCode,
      title: result.title || "",
      textLength: result.text.length,
      preview: result.text.substring(0, 800),
      extractedText: result.ok ? result.text.substring(0, 15000) : "",
      message: result.message,
    });
  });

  app.post("/api/fetch-url", requireAdminAuth, async (req, res) => {
    const { url } = req.body || {};
    if (!url || typeof url !== "string") {
      return res.status(400).json({ error: "URL is required" });
    }
    const result = await fetchReadableSourceContent(url.trim());
    if (!result.ok) {
      return res.status(result.statusCode === 403 ? 403 : 422).json({ error: result.message });
    }
    return res.json({ text: result.text, title: result.title });
  });

  // =========================================================================
  // SERVER-SIDE GEMINI KEY STATUS & LIVE HEALTH TEST (READ-ONLY MASKED)
  // =========================================================================

  app.get("/api/ai/key-status", requireAdminAuth, (_req, res) => {
    const { diagnostics } = getServerGeminiKeyInfo();
    return res.json({
      ...diagnostics,
      primaryModel: PRIMARY_GEMINI_MODEL,
      fallbackModels: FALLBACK_GEMINI_MODELS,
    });
  });

  app.post("/api/ai/test-key", requireAdminAuth, async (_req, res) => {
    const { key: apiKey, diagnostics: diag } = getServerGeminiKeyInfo();

    if (!apiKey) {
      return res.json({
        ok: false,
        latencyMs: 0,
        model: PRIMARY_GEMINI_MODEL,
        source: diag.source,
        sourceLabel: diag.sourceLabel,
        maskedKey: diag.maskedKey,
        message:
          "لا يوجد مفتاح GEMINI_API_KEY مضبوط على الخادم حالياً. يرجى إضافته في Settings > Secrets ثم إعادة التشغيل.",
      });
    }

    const ai = getAiClient();
    if (!ai) {
      return res.status(503).json({
        ok: false,
        latencyMs: 0,
        model: PRIMARY_GEMINI_MODEL,
        source: diag.source,
        sourceLabel: diag.sourceLabel,
        maskedKey: diag.maskedKey,
        message: "تعذر تهيئة محرك Gemini على الخادم.",
      });
    }

    const startedAt = Date.now();
    try {
      const { response, modelUsed } = await generateContentWithModelFallbackMeta(
        ai,
        (model) => ({
          model,
          contents: "أجب بكلمة واحدة فقط: جاهز",
          config: { maxOutputTokens: 16 },
        }),
        { maxRetries: 1 }
      );
      const latencyMs = Date.now() - startedAt;
      const reply = String(response.text || "").trim();
      return res.json({
        ok: true,
        latencyMs,
        model: modelUsed,
        source: diag.source,
        sourceLabel: diag.sourceLabel,
        maskedKey: diag.maskedKey,
        message: `المفتاح صالح ويعمل بنجاح عبر الخادم ✅ (${modelUsed} — ${latencyMs} مللي ثانية${reply ? ` • الرد: ${reply.slice(0, 24)}` : ""})`,
      });
    } catch (err: any) {
      const latencyMs = Date.now() - startedAt;
      const rawError = String(err?.message || err || "").trim();
      return res.json({
        ok: false,
        latencyMs,
        model: PRIMARY_GEMINI_MODEL,
        source: diag.source,
        sourceLabel: diag.sourceLabel,
        maskedKey: diag.maskedKey,
        message: formatGeminiErrorMessage(err),
        rawError: rawError.slice(0, 300),
      });
    }
  });

  // =========================================================================
  // DUAL-MODE TWELVER SHIA & SPECIALTY AI ENGINE (SERVER-SIDE GEMINI)
  // =========================================================================

  app.post("/api/ai/generate-questions", requireAdminAuth, async (req, res) => {
    const ai = getAiClient();
    if (!ai) {
      return res.status(503).json({
        error: "مفتاح GEMINI_API_KEY غير مضبوط على الخادم. يرجى إضافته في إعدادات البيئة (Settings > Secrets).",
      });
    }

    const {
      categoryId = "",
      categoryName,
      categoryDescription = "",
      categoryGroup = "",
      approvedSources = [],
      difficulty = "medium",
      questionTypes = ["multiple_choice"],
      count = 9,
      existingQuestions = [],
      letter,
      scoringSettings,
      autoApproveVerifiedAI = true,
      strictDomainLock = true,
      allowTopicGroundedGeneration = true,
      tierDistribution,
      isLogoCategory = false,
      isSecularSpecialty: clientSecularFlag,
      brandCatalogPrompt = "",
    } = req.body || {};

    const cleanCategoryName = String(categoryName || "").trim();
    const rawDesc = String(categoryDescription || "").trim();
    const isPlaceholderDesc =
      !rawDesc ||
      rawDesc === "لا يوجد وصف مسجل لهذا القسم." ||
      rawDesc === "لا يوجد وصف مسجل لهذا القسم" ||
      rawDesc === "لا يوجد وصف" ||
      rawDesc === "بدون وصف";
    const cleanCategoryDesc = isPlaceholderDesc ? "" : rawDesc;
    const cleanCategoryGroup = String(categoryGroup || "").trim();
    const cleanCategoryId = String(categoryId || "").trim();

    if (!cleanCategoryName) {
      return res.status(400).json({ error: "يجب تحديد اسم القسم أولاً قبل توليد الأسئلة." });
    }

    const isValidHttpUrlServer = (url?: string): boolean => {
      if (!url || typeof url !== "string") return false;
      try {
        const u = new URL(url.trim());
        return u.protocol === "http:" || u.protocol === "https:";
      } catch {
        return false;
      }
    };

    const detectSecularCategory = (): boolean => {
      if (typeof clientSecularFlag === "boolean") return clientSecularFlag;
      const combined = `${cleanCategoryName} ${cleanCategoryDesc} ${cleanCategoryGroup}`.toLowerCase();
      const religiousPatterns = [
        /أهل البيت|النبي|الإمام|السيدة|الزهراء|الحسين|العباس|المهدي|القرآن|تفسير|حديث|فقه|عقائد|سيرة|كربلاء|عاشوراء|غدير|دين|إسلام|شيع|حوز|صحابة|أنبياء/,
      ];
      if (religiousPatterns.some((rx) => rx.test(combined))) return false;
      const secularPatterns = [
        /شعار|شعارات|علامة تجارية|لوقو|logo|brand/,
        /رياضة|كرة|أولمبي|بطولة|كأس|نادي|لاعب/,
        /جغراف|خرائط|خريطة|عواصم|دول|أعلام|معالم|قارات/,
        /تقني|برمج|حاسوب|تكنولوجيا|ذكاء اصطناعي|فضاء|فلك|كيمياء|فيزياء|أحياء|طب/,
        /ألغاز|فوازير|أمثال|شعر عربي|أدب عربي|نحو|بلاغة/,
      ];
      return secularPatterns.some((rx) => rx.test(combined));
    };

    const isLogoCat = Boolean(isLogoCategory);
    const isSecularSpecialty = isLogoCat || detectSecularCategory();

    const effectiveCategoryContext = cleanCategoryDesc
      ? `القسم: "${cleanCategoryName}" — الوصف: (${cleanCategoryDesc})${cleanCategoryGroup ? ` — التصنيف الرئيسي: (${cleanCategoryGroup})` : ""}`
      : `القسم: "${cleanCategoryName}" — التصنيف الرئيسي: (${cleanCategoryGroup || "المسابقات الثقافية والإسلامية"})`;

    const activeApprovedSources = Array.isArray(approvedSources)
      ? approvedSources.filter((s: any) => s && s.isApproved === true && (isValidHttpUrlServer(s.url) || s.verifiedExcerpt))
      : [];

    if (activeApprovedSources.length === 0 && !allowTopicGroundedGeneration) {
      return res.json({
        insufficientSource: true,
        message: "لا توجد مصادر معتمدة ومفعلة مرتبطة بهذا القسم أو مختارة للتوليد.",
        questions: [],
      });
    }

    const customUrlSources = activeApprovedSources
      .filter((s: any) => isValidHttpUrlServer(s.url))
      .slice(0, 8);

    const corpusParts = activeApprovedSources
      .slice(0, 4)
      .map((src: any) => ({
        id: String(src.id || ""),
        name: String(src.name || ""),
        url: String(src.url || ""),
        author: String(src.author || ""),
        classification: String(src.classification || ""),
        text: String(src.verifiedExcerpt || "").trim().substring(0, 10000),
      }))
      .filter((c: any) => c.text.length >= 60);

    const useGoogleSearchGrounding = customUrlSources.length > 0 && !isLogoCat;
    const groundingMode: "custom_urls" | "autonomous_twelver" | "domain_specific" = useGoogleSearchGrounding
      ? "custom_urls"
      : isSecularSpecialty
        ? "domain_specific"
        : "autonomous_twelver";

    const hasTierDist =
      tierDistribution &&
      typeof tierDistribution === "object" &&
      (Number(tierDistribution.easy) > 0 ||
        Number(tierDistribution.medium) > 0 ||
        Number(tierDistribution.hard) > 0);

    const easyTarget = hasTierDist ? Math.min(Math.max(Number(tierDistribution.easy) || 0, 0), 6) : 3;
    const mediumTarget = hasTierDist ? Math.min(Math.max(Number(tierDistribution.medium) || 0, 0), 6) : 3;
    const hardTarget = hasTierDist ? Math.min(Math.max(Number(tierDistribution.hard) || 0, 0), 6) : 3;

    const clampedCount = hasTierDist
      ? Math.min(Math.max(easyTarget + mediumTarget + hardTarget, 3), 12)
      : Math.min(Math.max(Number(count) || 9, 1), 12);

    const easyPts = Number(scoringSettings?.easyPoints) || 20;
    const mediumPts = Number(scoringSettings?.mediumPoints) || 40;
    const hardPts = Number(scoringSettings?.hardPoints) || 60;
    const expertPts = Number(scoringSettings?.expertPoints) || 80;

    const normalizePtsAndDiff = (rawPoints: any, rawDifficulty: any) => {
      const numPts = Number(rawPoints);
      if (numPts === 20 || numPts === easyPts) return { points: easyPts, difficulty: "easy" };
      if (numPts === 40 || numPts === mediumPts) return { points: mediumPts, difficulty: "medium" };
      if (numPts === 60 || numPts === hardPts) return { points: hardPts, difficulty: "hard" };
      const diffRaw = String(rawDifficulty || difficulty || "medium").toLowerCase();
      const normDiff = ["easy", "medium", "hard", "expert"].includes(diffRaw) ? diffRaw : difficulty;
      const map: Record<string, number> = {
        easy: easyPts,
        medium: mediumPts,
        hard: hardPts,
        expert: expertPts,
      };
      return { points: map[normDiff] || mediumPts, difficulty: normDiff };
    };

    const customUrlsListText = customUrlSources
      .map((s: any, idx: number) => `${idx + 1}. ${s.name}${s.author ? ` (${s.author})` : ""} — الرابط: ${s.url}`)
      .join("\n");

    const sourcesBundleText = corpusParts
      .map(
        (c: any, idx: number) =>
          `=== نص مرجعي مقتبس (${idx + 1}) ===\nاسم المصدر: ${c.name}\nالمؤلف: ${c.author || "غير محدد"}\nالرابط: ${c.url}\nالنص الموثق:\n${c.text}`
      )
      .join("\n\n");

    const logoRulesClause = isLogoCat
      ? `\nقواعد خاصة بقسم الشعارات والعلامات التجارية (إلزامية 100%):
- صُغ كل سؤال كسؤال تخمين شعار واضح بدون وصف يكشف الإجابة (مثال: "لمن يعود هذا الشعار العالمي؟" أو "ما اسم العلامة التجارية صاحبة هذا الرمز؟").
- اختر حصراً شركات وعلامات تجارية عالمية لها رمز بصري مجرد (Symbol-Only Icon) خالٍ من كتابة اسم الشركة في الشعار!
${brandCatalogPrompt ? `- اكتب في حقل brandSlug المعرف الدقيق للشركة في Simple Icons بالأحرف الإنجليزية الصغيرة فقط مثل: ${String(brandCatalogPrompt).slice(0, 3500)}.` : "- اكتب في حقل brandSlug المعرف الدقيق للشركة في Simple Icons بالأحرف الإنجليزية الصغيرة فقط."}
- اجعل حقل answer هو اسم العلامة التجارية بوضوح (مثال: "أودي (Audi)" أو "أبل (Apple)").
- اجعل خيارات الاختيار من متعدد (4 خيارات) أسماء علامات تجارية متقاربة في نفس المجال.`
      : "";

    const twelverBibliographyClause = isSecularSpecialty
      ? `قواعد التخصص المعرفي الدقيق (إلزامية 100%):
- التزم التزاماً صارماً بتخصص القسم "${cleanCategoryName}" دون إقحام أسئلة دينية أو مواضيع خارجة عن تخصص القسم.
- وثّق المعلومة بمصدر علمي أو تاريخي أو مؤسسي دقيق في حقل source.`
      : `المرجعية المذهبية والعلمية الإلزامية (المدرسة الشيعية الاثني عشرية):
- التزم حصراً وبشكل مطلق بأمهات الكتب والمصادر الشيعية الاثني عشرية المعتبرة، ومن أبرزها:
  * الحديث والسيرة: ${SERVER_TWELVER_PRIMARY_LIBRARIES.hadithAndSirah.join("، ")}.
  * التاريخ والتفسير والعقائد: ${SERVER_TWELVER_PRIMARY_LIBRARIES.historyTafsirAndCreed.join("، ")}.
- قاعدة التوثيق الإلزامية: يُمنع منعاً باتاً توليد أي سؤال ديني أو تاريخي أو عقائدي بدون ذكر **اسم الكتاب والجزء أو الباب** بوضوح في حقل source (مثال: "الكافي - ج ١ / كتاب الحجة" أو "بحار الأنوار - ج ٤٣" أو "الميزان في تفسير القرآن - ج ٥").
- يُستبعد تماماً أي رواية أو تفسير أو قول تاريخي يخالف مدرسة أهل البيت (عليهم السلام) أو يعتمد على مرويات مخالفة غير معتبرة عند الإمامية الاثني عشرية.`;

    const customUrlClause = useGoogleSearchGrounding
      ? `\nالوضع الأول (الاستناد إلى الروابط والمراجع المخصصة عبر بحث Google):
- استخدم أداة البحث في المواقع والروابط المعتمدة التالية لاستخراج المعلومات وصياغة الأسئلة والإجابات بدقة:
${customUrlsListText}
- وثّق اسم المصدر والرابط والصفحة/الباب في حقل source وحقل sourceUrl لكل سؤال.`
      : "";

    const systemInstruction = `أنت محرر علمي ومُعدّ أسئلة مسابقات تلفزيونية عربية رصينة ("مسابقة أبو الفواطم") متخصص حصراً في ${effectiveCategoryContext}.
${
  strictDomainLock
    ? `قفل الموضوع الصارم (Strict Domain Lock):
- التزم بنسبة 100% بموضوع القسم "${cleanCategoryName}" ووصفه ومجموعته.
- يُمنع منعاً باتاً كتابة أي سؤال خارج نطاق "${cleanCategoryName}" أو توليد أسئلة ثقافة عامة عشوائية.`
    : ""
}
${twelverBibliographyClause}${customUrlClause}
قواعد الصياغة وتدرج النقاط:
1. صُغ الأسئلة بلغة عربية فصحى واضحة ومباشرة ومناسبة للعرض التلفزيوني، مع إجابة صحيحة دقيقة ومختصرة.
2. قدّم لكل سؤال تلميحاً ذكياً (hint) لا يحرق الإجابة، وتوثيقاً دقيقاً في حقل source و volumePageOrHadith.
3. حدد قيمة points بدقة من القيم (20 أو 40 أو 60) فقط:
   - 20 نقطة (easy): معلومة أساسية ومباشرة في صلب "${cleanCategoryName}".
   - 40 نقطة (medium): معلومة متوسطة العمق داخل "${cleanCategoryName}".
   - 60 نقطة (hard): تفصيل دقيق ومعمّق للمختصين في "${cleanCategoryName}".
4. في أسئلة الاختيار من متعدد، أدرج 4 خيارات منطقية ومتقاربة في حقل options (من بينها الإجابة الصحيحة).${logoRulesClause}`;

    const safeExisting = Array.isArray(existingQuestions) ? existingQuestions.slice(-70).map(String) : [];

    const prompt = `ولّد ${clampedCount} أسئلة متوازنة ودقيقة ومقفولة 100% على ${effectiveCategoryContext}.
${
  hasTierDist
    ? `التوزيع الإلزامي بالضبط: ${easyTarget} أسئلة بـ 20 نقطة (easy) + ${mediumTarget} أسئلة بـ 40 نقطة (medium) + ${hardTarget} أسئلة بـ 60 نقطة (hard).`
    : `مستوى الصعوبة المطلوب: ${difficulty} (استخدم 20 للسهل و40 للمتوسط و60 للصعب).`
}
أنماط الأسئلة المسموحة: ${Array.isArray(questionTypes) && questionTypes.length > 0 ? questionTypes.join("، ") : "multiple_choice"}.
${letter ? `شرط الحرف: يجب أن تبدأ الإجابة بحرف (${String(letter).slice(0, 4)}).` : ""}
${safeExisting.length > 0 ? `\nأسئلة موجودة مسبقاً (يمنع تكرارها أو التشابه معها):\n- ${safeExisting.join("\n- ")}` : ""}
${corpusParts.length > 0 ? `\nنصوص مراجع القسم المعتمدة للاستناد إليها:\n${sourcesBundleText}` : ""}`;

    const questionResponseSchema = {
      type: Type.OBJECT,
      properties: {
        insufficientSource: { type: Type.BOOLEAN },
        insufficientReason: { type: Type.STRING },
        questions: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              question: { type: Type.STRING },
              answer: { type: Type.STRING },
              hint: { type: Type.STRING },
              source: { type: Type.STRING },
              points: { type: Type.INTEGER },
              questionType: { type: Type.STRING },
              difficulty: { type: Type.STRING },
              options: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              volumePageOrHadith: { type: Type.STRING },
              originalExcerpt: { type: Type.STRING },
              sourceUrl: { type: Type.STRING },
              brandSlug: { type: Type.STRING },
              needsManualVerification: { type: Type.BOOLEAN },
              verificationNote: { type: Type.STRING },
            },
            required: ["question", "answer", "hint", "source", "points"],
          },
        },
      },
      required: ["questions"],
    };

    const executeRequest = async (withSearchTool: boolean, withStrictJsonSchema: boolean) => {
      const jsonInstructionSuffix = !withStrictJsonSchema
        ? `\n\nأخرج النتيجة بصيغة JSON صافية 100% فقط (بدون أي نصوص قبل أو بعد JSON) بالهيكل التالي:\n{"questions":[{"question":"...","answer":"...","hint":"...","source":"اسم الكتاب أو الموقع والجزء/الرابط","sourceUrl":"https://...","volumePageOrHadith":"الجزء/الباب/الصفحة","points":20,"difficulty":"easy","questionType":"multiple_choice","options":["...","...","...","..."]}]}`
        : "";

      const config: Record<string, any> = {
        systemInstruction: `${systemInstruction}${jsonInstructionSuffix}`,
      };
      if (withSearchTool) {
        config.tools = [{ googleSearch: {} }];
      }
      if (withStrictJsonSchema) {
        config.responseMimeType = "application/json";
        config.responseSchema = questionResponseSchema;
      }

      return generateContentWithModelFallback(ai, (modelName) => ({
        model: modelName,
        contents: prompt,
        config,
      }));
    };

    try {
      let response;
      if (useGoogleSearchGrounding) {
        try {
          response = await executeRequest(true, true);
        } catch (firstErr: any) {
          if (isToolWithSchemaUnsupportedError(firstErr)) {
            response = await executeRequest(true, false);
          } else {
            throw firstErr;
          }
        }
      } else {
        response = await executeRequest(false, true);
      }

      const rawOutput = (response.text || "").trim();
      const rawChunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks;
      const groundingChunks: Array<{ uri: string; title: string }> = Array.isArray(rawChunks)
        ? rawChunks
            .map((ch: any) => ({
              uri: String(ch?.web?.uri || "").trim(),
              title: String(ch?.web?.title || "").trim(),
            }))
            .filter((ch) => isValidHttpUrlServer(ch.uri))
        : [];

      const parsedPayload = safeParseQuestionsJson(rawOutput || "{}");
      const rawList = parsedPayload.questions;

      if (!rawList || rawList.length === 0) {
        if (parsedPayload.insufficientSource) {
          return res.json({
            insufficientSource: true,
            groundingMode,
            message:
              parsedPayload.insufficientReason ||
              `تعذر توليد أسئلة مطابقة لموضوع القسم «${cleanCategoryName}».`,
            questions: [],
          });
        }
        return res.status(502).json({
          error: "تعذر قراءة مخرجات الذكاء الاصطناعي بصيغة JSON صالحة.",
          details: rawOutput.slice(0, 200),
        });
      }

      const existingSet = new Set(safeExisting.map((q) => q.trim().toLowerCase()).filter(Boolean));
      const validTypes = new Set([
        "multiple_choice",
        "true_false",
        "complete_phrase",
        "who_said",
        "historical",
        "doctrinal",
        "fiqh",
        "islamic_figures",
        "occasions_events",
      ]);

      const validQuestions: any[] = [];
      for (let idx = 0; idx < rawList.length; idx++) {
        const rawQ = rawList[idx];
        if (!rawQ || typeof rawQ !== "object") continue;
        const text = String(rawQ.question || rawQ.text || "").trim();
        const answer = String(rawQ.answer || "").trim();
        if (!text || !answer) continue;
        if (existingSet.has(text.toLowerCase())) continue;

        const { points, difficulty: normDiff } = normalizePtsAndDiff(rawQ.points, rawQ.difficulty);
        const qTypeRaw = String(rawQ.questionType || "multiple_choice").trim();
        const qType = validTypes.has(qTypeRaw) ? qTypeRaw : "multiple_choice";

        let cleanOptions: string[] | undefined = undefined;
        if (qType === "true_false") {
          cleanOptions = ["صح", "خطأ"];
        } else if (Array.isArray(rawQ.options) && rawQ.options.length >= 2) {
          const opts = Array.from(
            new Set<string>(rawQ.options.map((o: any) => String(o || "").trim()).filter(Boolean))
          );
          if (!opts.includes(answer)) opts.unshift(answer);
          cleanOptions = opts.slice(0, 4).sort(() => 0.5 - Math.random());
        }

        const rawSource = String(rawQ.source || rawQ.sourceName || "").trim();
        let finalSourceName =
          rawSource ||
          (isSecularSpecialty
            ? `مصادر تخصص ${cleanCategoryName}`
            : `المصادر الشيعية الاثني عشرية المعتمدة — ${cleanCategoryName}`);
        let finalSourceUrl = isValidHttpUrlServer(rawQ.sourceUrl) ? String(rawQ.sourceUrl).trim() : "";
        let finalSourceId = "";

        if (customUrlSources.length > 0) {
          const matchedCustom =
            customUrlSources.find(
              (s: any) =>
                String(s.name || "").trim().toLowerCase() === rawSource.toLowerCase() ||
                (finalSourceUrl && s.url && finalSourceUrl.includes(s.url))
            ) || customUrlSources[idx % customUrlSources.length];

          if (matchedCustom) {
            finalSourceId = String(matchedCustom.id || "");
            if (!finalSourceUrl && matchedCustom.url) {
              finalSourceUrl = String(matchedCustom.url);
            }
            if (!rawSource) {
              finalSourceName = `${matchedCustom.name} (${matchedCustom.url})`;
            }
          }
        }

        if (!finalSourceUrl && groundingChunks.length > 0) {
          finalSourceUrl = groundingChunks[idx % groundingChunks.length].uri;
        }

        const explicitSlug = String(rawQ.brandSlug || "")
          .trim()
          .toLowerCase()
          .replace(/^https?:\/\/cdn\.simpleicons\.org\//i, "")
          .replace(/\/.*$/, "")
          .replace(/[^a-z0-9]/g, "");

        const vol =
          String(rawQ.volumePageOrHadith || "").trim() ||
          (finalSourceUrl ? finalSourceUrl : `تخصص: ${cleanCategoryName}`);
        const excerpt =
          String(rawQ.originalExcerpt || "").trim() ||
          String(rawQ.hint || "").trim() ||
          `توثيق معرفي في قسم «${cleanCategoryName}»`;

        const needsManual = Boolean(rawQ.needsManualVerification);
        const reviewStatus = autoApproveVerifiedAI && !needsManual ? "approved" : "pending";

        existingSet.add(text.toLowerCase());
        validQuestions.push({
          categoryId: cleanCategoryId || undefined,
          text,
          questionType: qType,
          answer,
          options: cleanOptions,
          difficulty: normDiff,
          points,
          imageUrl: isLogoCat && explicitSlug ? `https://cdn.simpleicons.org/${explicitSlug}` : "",
          brandSlug: isLogoCat && explicitSlug ? explicitSlug : undefined,
          source: finalSourceName,
          sourceName: finalSourceName,
          sourceUrl: finalSourceUrl,
          sourceId: finalSourceId || undefined,
          volumePageOrHadith: vol,
          originalExcerpt: excerpt,
          hint: String(rawQ.hint || "").trim(),
          needsManualVerification: needsManual,
          verificationNote: String(rawQ.verificationNote || "").trim(),
          reviewStatus,
        });
      }

      if (validQuestions.length === 0) {
        return res.json({
          insufficientSource: true,
          groundingMode,
          message:
            parsedPayload.insufficientReason ||
            `تعذر توليد أسئلة جديدة غير مكررة لقسم «${cleanCategoryName}».`,
          questions: [],
        });
      }

      const groundingUrlsUsed = Array.from(
        new Set([
          ...customUrlSources.map((s: any) => String(s.url || "")).filter(Boolean),
          ...groundingChunks.map((c) => c.uri).filter(Boolean),
        ])
      );

      return res.json({
        insufficientSource: Boolean(parsedPayload.insufficientSource),
        message: parsedPayload.insufficientReason || "",
        groundingMode,
        groundingUrlsUsed,
        questions: validQuestions,
      });
    } catch (err: any) {
      if (isGeminiKeyError(err)) {
        console.info(
          "[AI GENERATE] Gemini API key rejected (API_KEY_INVALID / PERMISSION_DENIED). Update GEMINI_API_KEY in Settings > Secrets."
        );
      } else if (isQuotaOrRateLimitError(err)) {
        console.info("[AI GENERATE] Gemini API quota limit reached (429 / RESOURCE_EXHAUSTED).");
      } else {
        console.warn("[AI GENERATE] warning:", err?.message || err);
      }
      const status = getGeminiHttpStatus(err);
      return res.status(status).json({
        error: formatGeminiErrorMessage(err),
        details: String(err?.message || err || ""),
      });
    }
  });

  // =========================================================================
  // AI SUPPORT ROUTES (OPTIONS, HINTS, REPHRASE, BULK PARSE)
  // =========================================================================

  app.post("/api/ai/generate-options", requireAdminAuth, async (req, res) => {
    const ai = getAiClient();
    const { question, answer, otherAnswers = [] } = req.body || {};
    if (!question || !answer) {
      return res.status(400).json({ error: "السؤال والإجابة مطلوبان." });
    }

    if (!ai) {
      const pool = Array.from(new Set(otherAnswers.filter((a: string) => a && a !== answer))).slice(0, 2);
      return res.json({ options: [answer, ...pool].sort(() => 0.5 - Math.random()) });
    }

    try {
      const response = await generateContentWithModelFallback(ai, (modelName) => ({
        model: modelName,
        contents: `أنت محرر مسابقات ثقافية إسلامية رصينة. للسؤال التالي وإجابته الصحيحة، أنشئ خيارين خاطئين منطقيين ومتقاربين في السياق الثقافي/الشيعي باللغة العربية الفصحى، ثم أعد مصفوفة JSON مكونة من 3 نصوص (الإجابة الصحيحة + الخياران الخاطئان).\nالسؤال: "${String(question).slice(0, 1000)}"\nالإجابة الصحيحة: "${String(answer).slice(0, 400)}"`,
        config: {
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
        },
      }));
      const parsed = safeJsonParse(response.text || "[]");
      const list = Array.isArray(parsed) ? parsed.map(String) : [];
      if (!list.includes(answer)) list.unshift(answer);
      const unique = Array.from(new Set(list)).slice(0, 3);
      return res.json({ options: unique.sort(() => 0.5 - Math.random()) });
    } catch (err: any) {
      return res.status(getGeminiHttpStatus(err)).json({ error: formatGeminiErrorMessage(err) || "تعذر توليد الخيارات." });
    }
  });

  app.post("/api/ai/generate-hint", hintRateLimit, async (req, res) => {
    const ai = getAiClient();
    const { question, answer, sourceExcerpt } = req.body || {};
    if (!question || !answer) {
      return res.status(400).json({ error: "السؤال والإجابة مطلوبان." });
    }
    if (!ai) {
      return res.json({ hint: "تأمل في سياق السؤال والشخصيات المرتبطة به." });
    }

    const qSafe = String(question).slice(0, 1000);
    const aSafe = String(answer).slice(0, 400);
    const excerptSafe = sourceExcerpt ? String(sourceExcerpt).slice(0, 800) : "";

    try {
      const response = await generateContentWithModelFallback(ai, (modelName) => ({
        model: modelName,
        contents: `أنشئ تلميحاً عربياً موجزاً (سطر واحد، أقل من 15 كلمة) يساعد المتسابق على تذكر الإجابة دون ذكر الإجابة أو جذرها صراحة.\nالسؤال: "${qSafe}"\nالإجابة: "${aSafe}"${excerptSafe ? `\nالمقتبس المعتمد: "${excerptSafe}"` : ""}`,
      }));
      return res.json({ hint: (response.text || "").trim() || "استحضر السياق التاريخي والمصدر المعتمد للسؤال." });
    } catch (err: any) {
      return res.status(getGeminiHttpStatus(err)).json({ error: formatGeminiErrorMessage(err) || "تعذر توليد التلميح." });
    }
  });

  app.post("/api/ai/rephrase", requireAdminAuth, async (req, res) => {
    const ai = getAiClient();
    const { text, type = "question" } = req.body || {};
    if (!text) return res.status(400).json({ error: "النص مطلوب." });
    if (!ai) return res.json({ text });

    try {
      const prompt =
        type === "question"
          ? `أعد صياغة هذا السؤال بأسلوب عربي فصيح واضح وجذاب لمسابقة ثقافية تلفزيونية مع الحفاظ التام على المعنى العلمي والمصدرية دون زيادة أو تحريف:\n"${text}"`
          : `أعد صياغة هذه الإجابة بعبارة علمية عربية دقيقة وموجزة:\n"${text}"`;
      const response = await generateContentWithModelFallback(ai, (modelName) => ({
        model: modelName,
        contents: prompt,
      }));
      return res.json({ text: (response.text || "").trim() || text });
    } catch (err: any) {
      return res.status(getGeminiHttpStatus(err)).json({ error: formatGeminiErrorMessage(err) || "تعذر إعادة الصياغة." });
    }
  });

  app.post("/api/ai/parse-bulk", requireAdminAuth, async (req, res) => {
    const ai = getAiClient();
    const { rawText, sourceName, sourceUrl, defaultDifficulty = "medium" } = req.body || {};
    if (!rawText || typeof rawText !== "string") {
      return res.status(400).json({ error: "يرجى لصق النص المراد استخراج الأسئلة منه." });
    }
    if (!ai) {
      return res.status(503).json({ error: "مفتاح GEMINI_API_KEY غير مضبوط على الخادم." });
    }

    try {
      const response = await generateContentWithModelFallback(ai, (modelName) => ({
        model: modelName,
        contents: `استخرج الأسئلة والأجوبة من النص المرفق كما وردت دون اختلاق أي معلومة خارج النص.\nاسم المصدر: ${sourceName || "إدخال إداري موثق"}\nالرابط: ${sourceUrl || ""}\nالمستوى الافتراضي: ${defaultDifficulty}\nالنص:\n${rawText.substring(0, 20000)}`,
        config: {
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                text: { type: Type.STRING },
                answer: { type: Type.STRING },
                questionType: { type: Type.STRING },
                difficulty: { type: Type.STRING },
                options: { type: Type.ARRAY, items: { type: Type.STRING } },
                originalExcerpt: { type: Type.STRING },
              },
              required: ["text", "answer"],
            },
          },
        },
      }));
      const parsed = safeJsonParse(response.text || "[]");
      return res.json({ questions: Array.isArray(parsed) ? parsed : [] });
    } catch (err: any) {
      return res.status(getGeminiHttpStatus(err)).json({ error: formatGeminiErrorMessage(err) || "فشل تحليل النص المجمع." });
    }
  });

  // =========================================================================
  // INTELLIGENT VIDEO UPLOAD, BYTE-RANGE STREAMING, AI CLIPPING & FFMPEG EXPORT
  // =========================================================================

  app.post(
    "/api/video/upload",
    requireAdminAuth,
    express.raw({ type: ["video/*", "audio/*", "application/octet-stream"], limit: "150mb" }),
    async (req, res) => {
      try {
        const buf = req.body as Buffer;
        if (!buf || !Buffer.isBuffer(buf) || buf.length === 0) {
          return res.status(400).json({ error: "ملف الفيديو فارغ أو غير صالح." });
        }

        const rawName = String(req.headers["x-file-name"] || "video.mp4");
        const safeExt = path.extname(rawName).toLowerCase().replace(/[^a-z0-9.]/g, "") || ".mp4";
        const allowedExt = [".mp4", ".webm", ".mov", ".m4v", ".mp3", ".wav", ".m4a", ".ogg"].includes(safeExt)
          ? safeExt
          : ".mp4";
        const fileId = `vid_${Date.now()}_${crypto.randomBytes(5).toString("hex")}${allowedExt}`;
        const destPath = path.join(VIDEO_CACHE_DIR, fileId);
        fs.writeFileSync(destPath, buf);

        const probe = await probeMediaMetadata(destPath);
        return res.json({
          fileId,
          streamUrl: `/api/video/stream/${fileId}`,
          totalDuration: probe.duration,
          hasAudio: probe.hasAudio,
          fileSize: buf.length,
        });
      } catch (err: any) {
        console.error("[VIDEO UPLOAD] error:", err);
        return res.status(500).json({ error: err?.message || "تعذر رفع ملف الفيديو." });
      }
    }
  );

  const serveRangeMedia = (baseDir: string) => (req: express.Request, res: express.Response) => {
    const fileId = String(req.params.fileId || "");
    if (!/^[a-zA-Z0-9._-]+$/.test(fileId)) {
      return res.status(400).json({ error: "Invalid file identifier" });
    }
    const filePath = path.join(baseDir, fileId);
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ error: "Media file not found" });
    }

    const stat = fs.statSync(filePath);
    const totalSize = stat.size;
    const ext = path.extname(fileId).toLowerCase();
    const mimeMap: Record<string, string> = {
      ".mp4": "video/mp4",
      ".m4v": "video/mp4",
      ".webm": "video/webm",
      ".mov": "video/quicktime",
      ".mp3": "audio/mpeg",
      ".wav": "audio/wav",
      ".m4a": "audio/mp4",
      ".ogg": "audio/ogg",
    };
    const contentType = mimeMap[ext] || "video/mp4";
    const range = req.headers.range;

    if (range) {
      const parts = range.replace(/bytes=/, "").split("-");
      const start = parseInt(parts[0], 10);
      const requestedEnd = parts[1] ? parseInt(parts[1], 10) : Math.min(start + 2 * 1024 * 1024 - 1, totalSize - 1);
      const end = Math.min(requestedEnd, totalSize - 1);
      if (isNaN(start) || isNaN(end) || start > end || start >= totalSize) {
        return res.status(416).set({ "Content-Range": `bytes */${totalSize}` }).end();
      }
      const chunkSize = end - start + 1;
      res.writeHead(206, {
        "Content-Range": `bytes ${start}-${end}/${totalSize}`,
        "Accept-Ranges": "bytes",
        "Content-Length": chunkSize,
        "Content-Type": contentType,
        "Cache-Control": "public, max-age=86400",
      });
      fs.createReadStream(filePath, { start, end }).pipe(res);
    } else {
      res.writeHead(200, {
        "Content-Length": totalSize,
        "Content-Type": contentType,
        "Accept-Ranges": "bytes",
        "Cache-Control": "public, max-age=86400",
      });
      fs.createReadStream(filePath).pipe(res);
    }
  };

  app.get("/api/video/stream/:fileId", serveRangeMedia(VIDEO_CACHE_DIR));
  app.get("/api/video/clip-file/:fileId", serveRangeMedia(CLIP_CACHE_DIR));

  app.post("/api/video/inspect", requireAdminAuth, async (req, res) => {
    try {
      const rawUrl = String(req.body?.videoUrl || "").trim();
      const streamUrl = String(req.body?.streamUrl || "").trim();
      if (!rawUrl && !streamUrl) {
        return res.status(400).json({ error: "يرجى إدخال رابط الفيديو أو رفعه أولاً." });
      }
      if (rawUrl && /^https?:\/\//i.test(rawUrl)) {
        const safeCheck = await assertSafePublicUrl(rawUrl);
        if (!safeCheck.ok) {
          return res.status(400).json({ error: safeCheck.message });
        }
      }

      const ytId = rawUrl ? extractYouTubeId(rawUrl) : null;
      if (ytId) {
        const yt = await fetchYouTubeMetadataAndCaptions(rawUrl);
        return res.json({
          sourceType: "youtube",
          title: yt.title,
          thumbnailUrl: yt.thumbnailUrl,
          totalDuration: yt.totalDuration,
          transcriptSegments: yt.transcriptSegments,
          fullTranscript: yt.transcriptSegments.map((s) => s.text).join(" "),
          restrictsDirectDownload: true,
          status: yt.transcriptSegments.length > 0 ? "ready" : "restricted",
          message: yt.message,
        });
      }

      const targetInput = resolveLocalVideoInput(streamUrl || rawUrl);
      const probe = await probeMediaMetadata(targetInput);
      return res.json({
        sourceType: streamUrl.startsWith("/api/video/stream/") ? "uploaded_file" : "direct_video",
        title: path.basename(rawUrl || streamUrl).split("?")[0] || "فيديو مباشر موثق",
        thumbnailUrl: "",
        totalDuration: probe.duration,
        transcriptSegments: [],
        fullTranscript: "",
        restrictsDirectDownload: false,
        status: probe.duration > 0 ? "ready" : "idle",
        message:
          probe.duration > 0
            ? `تم فحص الفيديو بنجاح (المدة: ${formatSecToMMSS(probe.duration)}). جاهز للتحليل الذكي.`
            : "تم حفظ الرابط المباشر. قد يتطلب استخراج النص خطوة التحليل الصوتي.",
      });
    } catch (err: any) {
      return res.status(422).json({ error: err?.message || "تعذر قراءة بيانات الفيديو." });
    }
  });

  app.post("/api/video/export-clip", requireAdminAuth, async (req, res) => {
    try {
      const { videoUrl, streamUrl, startTime, endTime, restrictsDirectDownload } = req.body || {};
      const start = Math.max(0, Number(startTime) || 0);
      const end = Math.max(start + 1, Number(endTime) || start + 15);
      const sourceStr = String(streamUrl || videoUrl || "").trim();

      if (!sourceStr) {
        return res.status(400).json({ error: "مصدر الفيديو غير محدد." });
      }
      if (/^https?:\/\//i.test(sourceStr)) {
        const safeCheck = await assertSafePublicUrl(sourceStr);
        if (!safeCheck.ok) {
          return res.status(400).json({ error: safeCheck.message });
        }
      }
      if (restrictsDirectDownload || extractYouTubeId(sourceStr)) {
        return res.status(422).json({
          error:
            "المصدر يفرض قيوداً على التنزيل المباشر (مثل YouTube). يعتمد النظام تلقائياً على الاقتطاع المنطقي الزمني أثناء العرض دون تجاوز سياسات المصدر.",
        });
      }

      const resolvedInput = resolveLocalVideoInput(sourceStr);
      const hash = crypto
        .createHash("sha256")
        .update(`${resolvedInput}:${start.toFixed(2)}:${end.toFixed(2)}`)
        .digest("hex")
        .slice(0, 16);
      const clipFile = `clip_${hash}.mp4`;
      const outPath = path.join(CLIP_CACHE_DIR, clipFile);

      if (!fs.existsSync(outPath)) {
        await execFileAsync(
          "ffmpeg",
          [
            "-y",
            "-ss",
            String(start),
            "-to",
            String(end),
            "-i",
            resolvedInput,
            "-c:v",
            "libx264",
            "-preset",
            "fast",
            "-crf",
            "23",
            "-c:a",
            "aac",
            "-movflags",
            "+faststart",
            outPath,
          ],
          { timeout: 120000 }
        );
      }

      return res.json({
        cachedClipUrl: `/api/video/clip-file/${clipFile}`,
        duration: Math.round(end - start),
        message: "تم تصدير المقطع المقتطع وتخزينه مؤقتاً مع الحفاظ الكامل على الفيديو الأصلي.",
      });
    } catch (err: any) {
      console.error("[EXPORT CLIP] error:", err);
      return res.status(500).json({ error: err?.message || "تعذر تصدير مقطع الفيديو عبر FFmpeg." });
    }
  });

  app.get("/api/video/jobs/:jobId", requireAdminAuth, (req, res) => {
    const job = videoJobs.get(req.params.jobId);
    if (!job) {
      return res.status(404).json({ error: "المهمة غير موجودة أو انتهت صلاحيتها." });
    }
    return res.json(job);
  });

  app.post("/api/video/analyze", requireAdminAuth, async (req, res) => {
    const ai = getAiClient();
    if (!ai) {
      return res.status(503).json({
        error: "مفتاح GEMINI_API_KEY غير مضبوط على الخادم.",
      });
    }

    const {
      mode = "match_question",
      videoUrl = "",
      streamUrl = "",
      videoTitle = "",
      totalDuration = 0,
      transcriptSegments = [],
      manualTranscript = "",
      approvedSource,
      questionText = "",
      answerText = "",
      categoryName = "",
      count = 3,
      difficulty = "medium",
      scoringSettings,
    } = req.body || {};

    if (mode === "generate_from_video" && (!approvedSource || approvedSource.isApproved !== true)) {
      return res.status(403).json({
        error: "يمنع توليد أسئلة بالذكاء الاصطناعي من فيديو غير مرتبط بمصدر شيعي معتمد ومفعل.",
      });
    }

    if (mode === "match_question" && (!questionText.trim() || !answerText.trim())) {
      return res.status(400).json({
        error: "يجب تحديد نص السؤال والإجابة الصحيحة لمطابقة المشهد المثبت لها.",
      });
    }

    const jobId = `job_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    const job: VideoJobState = {
      jobId,
      status: "queued",
      progress: 5,
      stepLabel: "تم استلام طلب تحليل الفيديو...",
      createdAt: Date.now(),
    };
    videoJobs.set(jobId, job);

    res.json({ jobId });

    // Background async video analysis worker
    setImmediate(async () => {
      const updateJob = (patch: Partial<VideoJobState>) => {
        const cur = videoJobs.get(jobId);
        if (cur) Object.assign(cur, patch);
      };

      try {
        updateJob({ status: "processing", progress: 15, stepLabel: "جلب بيانات الفيديو والتحقق من المصدر..." });

        let resolvedTitle = String(videoTitle || "").trim();
        let resolvedDuration = Number(totalDuration) || 0;
        let resolvedSegments: VideoTranscriptSeg[] = Array.isArray(transcriptSegments) ? transcriptSegments : [];
        let restrictsDirectDownload = false;
        const ytId = videoUrl ? extractYouTubeId(videoUrl) : null;

        if (ytId) {
          restrictsDirectDownload = true;
          if (resolvedSegments.length === 0) {
            const yt = await fetchYouTubeMetadataAndCaptions(videoUrl);
            if (!resolvedTitle) resolvedTitle = yt.title;
            if (!resolvedDuration) resolvedDuration = yt.totalDuration;
            resolvedSegments = yt.transcriptSegments;
          }
        } else if ((streamUrl || videoUrl) && resolvedSegments.length === 0 && !manualTranscript.trim()) {
          const mediaInput = resolveLocalVideoInput(streamUrl || videoUrl);
          if (!resolvedDuration) {
            const probe = await probeMediaMetadata(mediaInput);
            resolvedDuration = probe.duration;
          }
          resolvedSegments = await transcribeDirectMediaWithGemini(ai, mediaInput, resolvedDuration, (pct, lbl) => {
            updateJob({ progress: pct, stepLabel: lbl });
          });
        }

        if (manualTranscript.trim() && resolvedSegments.length === 0) {
          resolvedSegments = parseTimestampedTranscriptLines(
            manualTranscript,
            0,
            resolvedDuration > 0 ? resolvedDuration : 600
          );
        }

        if (resolvedSegments.length === 0) {
          updateJob({
            status: "failed",
            progress: 100,
            stepLabel: "تعذر استخراج نص منطوق تلقائياً من هذا المصدر.",
            error: ytId
              ? "فيديو YouTube لا يحتوي على ترجمة نصية متاحة للتحليل الآلي ويمنع التحميل المباشر. يرجى لصق نص التفريغ في خانة (النص المفرغ) أو استخدام ملف فيديو/صوت مباشر."
              : "تعذر استخراج الصوت أو النص من رابط الفيديو. تحقق من صحة الرابط المباشر أو ارفع ملف الفيديو.",
          });
          return;
        }

        if (resolvedDuration === 0) {
          resolvedDuration = Math.ceil(resolvedSegments[resolvedSegments.length - 1].end);
        }

        const fullTranscript = resolvedSegments.map((s) => s.text).join(" ");
        const compactTimedTranscript = buildCompactTimestampedTranscript(resolvedSegments, 32000);

        if (mode === "transcribe_only") {
          updateJob({
            status: "completed",
            progress: 100,
            stepLabel: "تم تفريغ الصوت إلى نص زمني بنجاح.",
            result: {
              title: resolvedTitle || "فيديو موثق",
              totalDuration: resolvedDuration,
              transcriptSegments: resolvedSegments,
              fullTranscript,
              restrictsDirectDownload,
            },
          });
          return;
        }

        updateJob({
          progress: 72,
          stepLabel:
            mode === "match_question"
              ? "تحليل النص بالذكاء الاصطناعي وتحديد المشهد الذي يثبت الإجابة بدقة..."
              : "توليد أسئلة موثقة وربط كل سؤال بمقطعه الزمني...",
        });

        if (mode === "match_question") {
          const matchPrompt = `أنت خبير مونتاج وتحقق معرفي لبرامج المسابقات التلفزيونية الرصينة (مسابقة ابوالفواطم).
مهمتك: تحليل النص الزمني للفيديو أدناه وتحديد المقطع أو المقاطع المحددة التي تحتوي فعلياً على المعلومة التي **تثبت وتبرهن** الإجابة الصحيحة للسؤال.

قواعد صارمة لا تقبل التهاون:
1. يُمنع منعاً باتاً اختيار مقطع لمجرد تشابه الكلمات أو ذكر الموضوع بشكل عابر دون إثبات الإجابة!
2. تأكد أن المقطع يحتوي فعلياً على المعلومة التي تثبت الإجابة: "${answerText}".
3. يجب أن يكون الاقتطاع ديناميكياً وفق طول الفكرة والكلام، وليس مدة ثابتة.
4. لا تقتطع بداية الجملة ولا تبتر نهاية الإجابة؛ اجعل startTime يبدأ من بداية الجملة التمهيدية قبل المعلومة و endTime ينتهي عند تمام اكتمال الفكرة والإجابة.
5. إذا كانت الإجابة موزعة في موضعين مختلفين داخل الفيديو، أعد مقطعين (أو أكثر) في مصفوفة clips.
6. إذا لم يثبت الفيديو الإجابة بوضوح أو كانت الدقة ضعيفة (< 75%)، فاضبط provesAnswer: false و confidence منخفضة (أقل من 60) واذكر ذلك بصراحة في verificationNote.

معلومات السؤال المستهدف:
- السؤال: ${questionText}
- الإجابة الصحيحة المطلوب إثباتها من الفيديو: ${answerText}
- مدة الفيديو الإجمالية: ${resolvedDuration} ثانية (${formatSecToMMSS(resolvedDuration)})

النص المفرغ مع التوقيتات الزمنية [MM:SS - MM:SS]:
${compactTimedTranscript}`;

          const resp = await callGeminiWithRetry(
            () =>
              ai.models.generateContent({
                model: "gemini-4-hydrogen",
                contents: matchPrompt,
                config: {
                  thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
                  responseMimeType: "application/json",
                  responseSchema: {
                    type: Type.OBJECT,
                    properties: {
                      overallConfidence: { type: Type.NUMBER },
                      needsManualVerification: { type: Type.BOOLEAN },
                      verificationNote: { type: Type.STRING },
                      clips: {
                        type: Type.ARRAY,
                        items: {
                          type: Type.OBJECT,
                          properties: {
                            label: { type: Type.STRING },
                            startTimeSeconds: { type: Type.NUMBER },
                            endTimeSeconds: { type: Type.NUMBER },
                            transcriptExcerpt: { type: Type.STRING },
                            sceneDescription: { type: Type.STRING },
                            confidence: { type: Type.NUMBER },
                            provesAnswer: { type: Type.BOOLEAN },
                          },
                          required: [
                            "startTimeSeconds",
                            "endTimeSeconds",
                            "transcriptExcerpt",
                            "sceneDescription",
                            "confidence",
                            "provesAnswer",
                          ],
                        },
                      },
                    },
                    required: ["overallConfidence", "needsManualVerification", "clips"],
                  },
                },
              }),
            {
              maxRetries: 3,
              onRetry: (attempt) => {
                updateJob({
                  progress: 72,
                  stepLabel: `خادم الذكاء الاصطناعي مزدحم مؤقتاً، إعادة التحليل تلقائياً (${attempt}/3)...`,
                });
              },
            }
          );

          const parsed = safeJsonParse(resp.text || "{}") || {};
          const rawClips = Array.isArray(parsed.clips) ? parsed.clips : [];

          updateJob({ progress: 92, stepLabel: "ضبط الهوامش الزمنية للكلام وتجهيز المعاينة..." });

          const normalizedClips = rawClips.map((c: any, idx: number) => {
            const bounded = clampClipWithNaturalBounds(
              c.startTimeSeconds,
              c.endTimeSeconds,
              resolvedDuration,
              resolvedSegments
            );
            const conf = Math.min(100, Math.max(0, Math.round(Number(c.confidence) || 0)));
            return {
              id: `clip_${Date.now()}_${idx}`,
              label: String(c.label || "").trim() || (rawClips.length > 1 ? `المشهد ${idx + 1}` : "المشهد المثبت للإجابة"),
              startTime: bounded.startTime,
              endTime: bounded.endTime,
              duration: bounded.duration,
              transcriptExcerpt: String(c.transcriptExcerpt || "").trim(),
              sceneDescription: String(c.sceneDescription || "").trim(),
              confidence: conf,
              provesAnswer: Boolean(c.provesAnswer) && conf >= 50,
              isApproved: false,
            };
          });

          const overallConf = Math.min(
            100,
            Math.max(
              0,
              Math.round(Number(parsed.overallConfidence) || normalizedClips[0]?.confidence || 0)
            )
          );
          const needsManual =
            Boolean(parsed.needsManualVerification) ||
            overallConf < 75 ||
            normalizedClips.length === 0 ||
            normalizedClips.every((c: any) => !c.provesAnswer);

          updateJob({
            status: "completed",
            progress: 100,
            stepLabel: "اكتمل التحليل وتحديد المشاهد بنجاح.",
            result: {
              title: resolvedTitle,
              totalDuration: resolvedDuration,
              transcriptSegments: resolvedSegments,
              fullTranscript,
              restrictsDirectDownload,
              overallConfidence: overallConf,
              needsManualVerification: needsManual,
              verificationNote:
                String(parsed.verificationNote || "").trim() ||
                (needsManual ? "مستوى الثقة منخفض أو المعلومة جزئية؛ يرجى مراجعة المشهد وتعديل التوقيت يدوياً قبل الاعتماد." : ""),
              clips: normalizedClips,
            },
          });
          return;
        }

        // mode === 'generate_from_video'
        const clampedCount = Math.min(Math.max(Number(count) || 3, 1), 10);
        const pointByDiff: Record<string, number> = {
          easy: Number(scoringSettings?.easyPoints) || 20,
          medium: Number(scoringSettings?.mediumPoints) || 40,
          hard: Number(scoringSettings?.hardPoints) || 60,
          expert: Number(scoringSettings?.expertPoints) || 80,
        };

        const genPrompt = `أنت محرر علمي لمسابقة ثقافية تلفزيونية شيعية موثقة (${categoryName || "ثقافة إسلامية"}).
اعتمد حصراً على التفريغ الزمني للفيديو المعتمد أدناه لتوليد ${clampedCount} أسئلة وأجوبة دقيقة.
لكل سؤال:
- يجب أن تكون الإجابة مثبتة صراحةً في كلام المتحدث داخل الفيديو.
- حدد المقطع الزمني الدقيق (startTimeSeconds, endTimeSeconds) الذي يثبت الإجابة دون بتر بداية أو نهاية الجملة، وبمدة ديناميكية تناسب المعلومة.
- أدرج transcriptExcerpt (الكلام المقتبس)، sceneDescription (وصف مختصر للمشهد)، و confidence (0..100).

المصدر المعتمد: ${approvedSource.name} (${approvedSource.url || ""})
عنوان الفيديو: ${resolvedTitle || "فيديو معتمد"}
المدة الإجمالية: ${resolvedDuration} ثانية

التفريغ الزمني للفيديو:
${compactTimedTranscript}`;

        const resp = await callGeminiWithRetry(
          () =>
            ai.models.generateContent({
              model: "gemini-4-hydrogen",
              contents: genPrompt,
              config: {
                thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
                responseMimeType: "application/json",
                responseSchema: {
                  type: Type.OBJECT,
                  properties: {
                    questions: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          text: { type: Type.STRING },
                          answer: { type: Type.STRING },
                          questionType: { type: Type.STRING },
                          difficulty: { type: Type.STRING },
                          options: { type: Type.ARRAY, items: { type: Type.STRING } },
                          hint: { type: Type.STRING },
                          startTimeSeconds: { type: Type.NUMBER },
                          endTimeSeconds: { type: Type.NUMBER },
                          transcriptExcerpt: { type: Type.STRING },
                          sceneDescription: { type: Type.STRING },
                          confidence: { type: Type.NUMBER },
                          provesAnswer: { type: Type.BOOLEAN },
                        },
                        required: [
                          "text",
                          "answer",
                          "startTimeSeconds",
                          "endTimeSeconds",
                          "transcriptExcerpt",
                          "sceneDescription",
                          "confidence",
                          "provesAnswer",
                        ],
                      },
                    },
                  },
                  required: ["questions"],
                },
              },
            }),
          {
            maxRetries: 3,
            onRetry: (attempt) => {
              updateJob({
                progress: 72,
                stepLabel: `خادم الذكاء الاصطناعي مزدحم مؤقتاً، إعادة توليد الأسئلة تلقائياً (${attempt}/3)...`,
              });
            },
          }
        );

        const parsed = safeJsonParse(resp.text || "{}") || {};
        const generated = (Array.isArray(parsed.questions) ? parsed.questions : []).map((rawQ: any, i: number) => {
          const bounded = clampClipWithNaturalBounds(
            rawQ.startTimeSeconds,
            rawQ.endTimeSeconds,
            resolvedDuration,
            resolvedSegments
          );
          const conf = Math.min(100, Math.max(0, Math.round(Number(rawQ.confidence) || 0)));
          const diff = ["easy", "medium", "hard", "expert"].includes(rawQ.difficulty) ? rawQ.difficulty : difficulty;
          return {
            text: String(rawQ.text || "").trim(),
            answer: String(rawQ.answer || "").trim(),
            questionType: rawQ.questionType || "multiple_choice",
            difficulty: diff,
            points: pointByDiff[diff] || 40,
            options: Array.isArray(rawQ.options) ? rawQ.options.slice(0, 4) : undefined,
            hint: String(rawQ.hint || "").trim(),
            sourceName: approvedSource.name,
            source: approvedSource.name,
            sourceUrl: approvedSource.url || videoUrl,
            sourceId: approvedSource.id || "",
            originalExcerpt: String(rawQ.transcriptExcerpt || "").trim(),
            confidenceScore: conf,
            needsManualVerification: conf < 75 || !rawQ.provesAnswer,
            reviewStatus: "pending",
            clipApproved: false,
            videoClips: [
              {
                id: `clip_${Date.now()}_${i}`,
                label: "المشهد المثبت للإجابة",
                startTime: bounded.startTime,
                endTime: bounded.endTime,
                duration: bounded.duration,
                transcriptExcerpt: String(rawQ.transcriptExcerpt || "").trim(),
                sceneDescription: String(rawQ.sceneDescription || "").trim(),
                confidence: conf,
                provesAnswer: Boolean(rawQ.provesAnswer),
                isApproved: false,
              },
            ],
          };
        });

        updateJob({
          status: "completed",
          progress: 100,
          stepLabel: `تم توليد ${generated.length} أسئلة مرتبطة بمقاطعها الزمنية.`,
          result: {
            title: resolvedTitle,
            totalDuration: resolvedDuration,
            transcriptSegments: resolvedSegments,
            fullTranscript,
            restrictsDirectDownload,
            questions: generated,
          },
        });
      } catch (err: any) {
        console.error("[VIDEO ANALYZE JOB] error:", err);
        updateJob({
          status: "failed",
          progress: 100,
          stepLabel: "تعذر إكمال تحليل الفيديو.",
          error: formatGeminiErrorMessage(err),
        });
      }
    });
  });

  // Dynamic Web App Manifest & PWA Icon Endpoints (reads live settings from Firestore REST API)
  const PWA_ICON_CACHE_DIR = path.join(os.tmpdir(), "abf_pwa_icons");
  if (!fs.existsSync(PWA_ICON_CACHE_DIR)) {
    fs.mkdirSync(PWA_ICON_CACHE_DIR, { recursive: true });
  }

  let liveBrandingCache: {
    fetchedAt: number;
    data: {
      competitionName: string;
      competitionSlogan: string;
      logoUrl: string;
      logoUpdatedAt: number;
    };
  } | null = null;

  async function fetchLivePwaBranding() {
    const now = Date.now();
    if (liveBrandingCache && now - liveBrandingCache.fetchedAt < 10_000) {
      return liveBrandingCache.data;
    }
    const fallback = {
      competitionName: "مسابقة ابوالفواطم",
      competitionSlogan: "منصة مسابقات ثقافية تفاعلية بنظام الفرق والجولات",
      logoUrl: "",
      logoUpdatedAt: 1,
    };

    try {
      const cfgPath = path.join(process.cwd(), "firebase-applet-config.json");
      if (!fs.existsSync(cfgPath)) return fallback;
      const cfg = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
      const projectId = cfg?.projectId;
      const databaseId = cfg?.firestoreDatabaseId || "(default)";
      if (!projectId) return fallback;

      const restUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
        projectId
      )}/databases/${encodeURIComponent(databaseId)}/documents/settings`;
      const resp = await axios.get(restUrl, { timeout: 4500 });
      const docs = Array.isArray(resp.data?.documents) ? resp.data.documents : [];
      const fields = docs[0]?.fields || {};
      const logoUrl = String(fields.logoUrl?.stringValue || "").trim();
      const logoUpdatedAt = Number(
        fields.logoUpdatedAt?.integerValue || fields.logoUpdatedAt?.doubleValue || 1
      );
      const data = {
        competitionName: String(fields.competitionName?.stringValue || fallback.competitionName).trim(),
        competitionSlogan: String(fields.competitionSlogan?.stringValue || fallback.competitionSlogan).trim(),
        logoUrl:
          logoUrl && !logoUrl.includes("flaticon.com") && !logoUrl.includes("icons8.com")
            ? logoUrl
            : "",
        logoUpdatedAt: Number.isFinite(logoUpdatedAt) && logoUpdatedAt > 0 ? logoUpdatedAt : 1,
      };
      liveBrandingCache = { fetchedAt: now, data };
      return data;
    } catch {
      return liveBrandingCache?.data || fallback;
    }
  }

  function appendServerVersionParam(rawUrl: string, version: number): string {
    if (!rawUrl || rawUrl.startsWith("data:") || rawUrl.startsWith("blob:")) return rawUrl;
    try {
      const parsed = new URL(rawUrl, "https://placeholder.local");
      parsed.searchParams.set("v", String(version));
      return rawUrl.startsWith("/") ? `${parsed.pathname}${parsed.search}` : parsed.toString();
    } catch {
      return `${rawUrl}${rawUrl.includes("?") ? "&" : "?"}v=${version}`;
    }
  }

  function getStaticPublicIconPath(variant: string): string {
    const fileName =
      variant === "192"
        ? "pwa-192x192.png"
        : variant === "maskable-512"
          ? "pwa-maskable-512x512.png"
          : variant === "apple-touch-icon"
            ? "apple-touch-icon.png"
            : "pwa-512x512.png";
    const distFile = path.join(process.cwd(), "dist", fileName);
    if (fs.existsSync(distFile)) return distFile;
    return path.join(process.cwd(), "public", fileName);
  }

  app.get("/api/pwa-icon/:variant.png", async (req, res) => {
    const rawVariant = String(req.params.variant || "512");
    const variant = ["192", "512", "maskable-512", "apple-touch-icon"].includes(rawVariant)
      ? rawVariant
      : "512";

    res.setHeader("Cache-Control", "no-cache, must-revalidate");
    res.setHeader("Content-Type", "image/png");

    try {
      const branding = await fetchLivePwaBranding();
      if (branding.logoUrl && branding.logoUrl.startsWith("data:image/")) {
        const match = branding.logoUrl.match(/^data:image\/([a-zA-Z0-9+.-]+);base64,(.+)$/);
        if (match) {
          const ext = match[1] === "jpeg" ? "jpg" : match[1].replace(/[^a-z0-9]/gi, "") || "png";
          const buf = Buffer.from(match[2], "base64");
          const hash = crypto
            .createHash("sha256")
            .update(buf)
            .update(`:${variant}`)
            .digest("hex")
            .slice(0, 16);
          const outPath = path.join(PWA_ICON_CACHE_DIR, `icon_${variant}_${hash}.png`);
          if (!fs.existsSync(outPath)) {
            const tmpIn = path.join(PWA_ICON_CACHE_DIR, `src_${hash}.${ext}`);
            fs.writeFileSync(tmpIn, buf);
            const vf =
              variant === "192"
                ? "scale=192:192:force_original_aspect_ratio=increase,crop=192:192"
                : variant === "apple-touch-icon"
                  ? "scale=180:180:force_original_aspect_ratio=increase,crop=180:180"
                  : variant === "maskable-512"
                    ? "scale=390:390:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=#0B192C"
                    : "scale=512:512:force_original_aspect_ratio=increase,crop=512:512";
            try {
              await execFileAsync("ffmpeg", ["-y", "-loglevel", "error", "-i", tmpIn, "-vf", vf, outPath], {
                timeout: 15_000,
              });
            } finally {
              try {
                fs.unlinkSync(tmpIn);
              } catch {}
            }
          }
          if (fs.existsSync(outPath)) {
            return res.sendFile(outPath);
          }
        }
      }
    } catch (err: any) {
      console.warn("[PWA ICON] Fallback to static icon:", err?.message || err);
    }

    const fallbackPath = getStaticPublicIconPath(variant);
    if (fs.existsSync(fallbackPath)) {
      return res.sendFile(fallbackPath);
    }
    return res.status(404).end();
  });

  const serveDynamicManifest = async (_req: express.Request, res: express.Response) => {
    const branding = await fetchLivePwaBranding();
    const version = branding.logoUpdatedAt || 1;
    const rawName = branding.competitionName || "مسابقة ابوالفواطم";
    const shortBase = rawName.replace(/^مسابقة\s+/, "").trim() || "ابوالفواطم";
    const shortName = shortBase.length <= 12 ? shortBase : shortBase.slice(0, 12).trim();

    let icons;
    if (branding.logoUrl && branding.logoUrl.startsWith("data:image/")) {
      icons = [
        {
          src: `/api/pwa-icon/192.png?v=${version}`,
          sizes: "192x192",
          type: "image/png",
          purpose: "any",
        },
        {
          src: `/api/pwa-icon/512.png?v=${version}`,
          sizes: "512x512",
          type: "image/png",
          purpose: "any",
        },
        {
          src: `/api/pwa-icon/maskable-512.png?v=${version}`,
          sizes: "512x512",
          type: "image/png",
          purpose: "maskable",
        },
      ];
    } else if (branding.logoUrl && /^https?:\/\//i.test(branding.logoUrl)) {
      const busted = appendServerVersionParam(branding.logoUrl, version);
      const mimeType = /\.webp(\?|$)/i.test(busted)
        ? "image/webp"
        : /\.jpe?g(\?|$)/i.test(busted)
          ? "image/jpeg"
          : "image/png";
      icons = [
        { src: busted, sizes: "192x192", type: mimeType, purpose: "any" },
        { src: busted, sizes: "512x512", type: mimeType, purpose: "any" },
      ];
    } else {
      icons = [
        {
          src: `/pwa-192x192.png?v=${version}`,
          sizes: "192x192",
          type: "image/png",
          purpose: "any",
        },
        {
          src: `/pwa-512x512.png?v=${version}`,
          sizes: "512x512",
          type: "image/png",
          purpose: "any",
        },
        {
          src: `/pwa-maskable-512x512.png?v=${version}`,
          sizes: "512x512",
          type: "image/png",
          purpose: "maskable",
        },
      ];
    }

    res.setHeader("Content-Type", "application/manifest+json; charset=utf-8");
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0");
    return res.json({
      id: "/",
      name: rawName,
      short_name: shortName,
      description: branding.competitionSlogan || "منصة مسابقات ثقافية تفاعلية بنظام الفرق والجولات",
      start_url: "/",
      scope: "/",
      display: "standalone",
      background_color: "#FAF7F2",
      theme_color: "#0B192C",
      orientation: "any",
      dir: "rtl",
      lang: "ar",
      icons,
    });
  };

  app.get("/manifest.json", serveDynamicManifest);
  app.get("/manifest.webmanifest", serveDynamicManifest);

  // Crafts a tailored English Islamic-heritage visual prompt from Arabic category metadata
  app.post("/api/ai/craft-image-prompt", requireAdminAuth, async (req, res) => {
    try {
      const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
      const description = typeof req.body?.description === "string" ? req.body.description.trim() : "";
      const group = typeof req.body?.group === "string" ? req.body.group.trim() : "";

      if (!name) {
        return res.status(400).json({ error: "اسم القسم مطلوب لصياغة الوصف البصري." });
      }

      const ai = getAiClient();
      if (!ai) {
        return res.status(503).json({ error: "AI prompt service not configured" });
      }

      const resp = await generateContentWithModelFallback(ai, (modelName) => ({
        model: modelName,
        contents: [
          `You are an art director for an Islamic cultural quiz competition.`,
          `Create ONE concise, vivid English photographic image prompt (45-65 words, single paragraph, no quotes, no markdown) representing this Arabic quiz category:`,
          `Category Name: ${name}`,
          `Group: ${group || "ثقافة وتراث"}`,
          `Description: ${description || "قسم ثقافي ومعرفي تراثي"}`,
          `Mandatory aesthetic rules:`,
          `- Warm Islamic heritage fine-art still-life or historic architectural scene.`,
          `- Dim warm golden lantern candlelight, deep midnight navy blue shadows, burnished antique gold and warm ivory parchment accents.`,
          `- Feature concrete symbolic historic objects relevant to the category (e.g., antique illuminated manuscripts, brass astrolabe, carved wooden rihal, compass, lanterns, mosque arches, tasbih, reed calligraphy pen).`,
          `- STRICTLY NO human figures, NO people, NO faces, NO silhouettes of persons, NO legible text overlays, NO watermarks.`,
        ].join("\n"),
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      }));

      const prompt = (resp.text || "").replace(/\s+/g, " ").replace(/^["']|["']$/g, "").trim();
      if (!prompt || prompt.length < 20) {
        return res.status(502).json({ error: "Empty visual prompt response" });
      }

      return res.json({ prompt });
    } catch (err: any) {
      console.warn("[AI IMAGE PROMPT] fallback triggered:", err?.message || err);
      return res.status(503).json({ error: formatGeminiErrorMessage(err) });
    }
  });

  // Vite middleware with production-to-development fallback
  const distPath = path.join(process.cwd(), "dist");
  const hasBuild = fs.existsSync(path.join(distPath, "index.html"));

  if (process.env.NODE_ENV !== "production" || !hasBuild) {
    try {
      const hmrDisabled = process.env.DISABLE_HMR === "true";
      if (hmrDisabled) {
        app.get("/@vite/client", (_req, res) => {
          res.type("application/javascript").send(
            `const sheetsMap = new Map();\n` +
              `export function updateStyle(id, content) {\n` +
              `  if (typeof document === 'undefined') return;\n` +
              `  let style = sheetsMap.get(id);\n` +
              `  if (!style) {\n` +
              `    style = document.createElement('style');\n` +
              `    style.setAttribute('type', 'text/css');\n` +
              `    style.setAttribute('data-vite-dev-id', id);\n` +
              `    style.textContent = content;\n` +
              `    document.head.appendChild(style);\n` +
              `    sheetsMap.set(id, style);\n` +
              `  } else {\n` +
              `    style.textContent = content;\n` +
              `  }\n` +
              `}\n` +
              `export function removeStyle(id) {\n` +
              `  const style = sheetsMap.get(id);\n` +
              `  if (style) {\n` +
              `    if (style.parentNode) style.parentNode.removeChild(style);\n` +
              `    sheetsMap.delete(id);\n` +
              `  }\n` +
              `}\n` +
              `export function createHotContext() {\n` +
              `  return { accept(){}, acceptExports(){}, dispose(){}, prune(){}, invalidate(){}, decline(){}, on(){}, off(){}, send(){}, data:{} };\n` +
              `}\n` +
              `export function injectQuery(u) { return u; }\n`
          );
        });
      }
      const vite = await createViteServer({
        server: {
          middlewareMode: true,
          hmr: hmrDisabled ? false : { server },
          ...(hmrDisabled ? { ws: false } : {}),
        },
        appType: "spa",
      });
      app.use(vite.middlewares);
      console.log("[BOOT] Vite development middleware loaded successfully.");

      const shutdown = async () => {
        try {
          await vite.close();
        } catch {}
        server.close(() => process.exit(0));
      };
      process.once("SIGTERM", shutdown);
      process.once("SIGINT", shutdown);
    } catch (e) {
      console.error("[CRITICAL] Vite failed to load:", e);
      if (hasBuild) {
        app.use(express.static(distPath));
        app.get("*", (_req, res) => {
          res.sendFile(path.join(distPath, "index.html"));
        });
      }
    }
  } else {
    console.log("[BOOT] Serving pre-built static files from dist folder.");
    app.use(
      express.static(distPath, {
        setHeaders: (res, filePath) => {
          if (
            filePath.endsWith("sw.js") ||
            filePath.endsWith("manifest.json") ||
            /pwa-.*\.png$|apple-touch-icon\.png$/i.test(filePath)
          ) {
            res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
          }
        },
      })
    );
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  server.on("error", (err: NodeJS.ErrnoException) => {
    console.error("[CRITICAL] HTTP server error:", err);
    if (err.code === "EADDRINUSE") {
      process.exit(1);
    }
  });

  server.listen(PORT, "0.0.0.0", () => {
    console.log(`[BOOT] Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("[CRITICAL] Failed to start server:", err);
  process.exit(1);
});
