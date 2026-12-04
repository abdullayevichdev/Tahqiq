import express from "express";
import path, { dirname } from "path";
import { fileURLToPath } from 'url';
import fs from "fs";
import cookieParser from "cookie-parser";
import dotenv from "dotenv";
import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import helmet from "helmet";
import postgres from "postgres";
import crypto from "crypto";

let __filename = '';
let __dirname = '';
try {
  __filename = fileURLToPath(import.meta.url);
  __dirname = dirname(__filename);
} catch (e) {
  console.error("ESM __dirname error:", e);
  __dirname = process.cwd();
}

dotenv.config();

const app = express();
app.set("trust proxy", 1);
app.use(helmet({
  contentSecurityPolicy: false, // Disable CSP for now to allow external images easily
}));
app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());
const PORT = Number(process.env.PORT) || 3000;
const getEnv = (key: string) => process.env[key] || process.env[`VITE_${key}`];
const IS_PRODUCTION = process.env.NODE_ENV === "production" || process.env.VERCEL === "1";

// JWT secret: must come from the environment in production. Never fall back to
// a value that is published in the repository.
const JWT_SECRET: string = (() => {
  const fromEnv = getEnv('JWT_SECRET');
  if (fromEnv && fromEnv !== "tahqiq-super-secret-key-2026") return fromEnv;
  if (IS_PRODUCTION) {
    console.error("CRITICAL: JWT_SECRET is not set (or uses the public example value). Using a random per-instance secret; sessions will not survive restarts. Set JWT_SECRET in your environment.");
  }
  return crypto.randomBytes(48).toString("hex");
})();

const SESSION_MAX_AGE = 30 * 24 * 60 * 60 * 1000;
const cookieOptions = () => ({
  httpOnly: true,
  secure: IS_PRODUCTION,
  sameSite: "lax" as const,
  path: "/",
});
const setAuthCookie = (res: express.Response, token: string) => {
  res.cookie("auth_token", token, { ...cookieOptions(), maxAge: SESSION_MAX_AGE });
};
const clearAuthCookies = (res: express.Response) => {
  res.clearCookie("auth_token", cookieOptions());
  // Legacy cookie from the old (insecure) admin PIN flow
  res.clearCookie("admin_token", cookieOptions());
  res.clearCookie("auth_token", { secure: true, sameSite: "none" });
  res.clearCookie("admin_token", { secure: true, sameSite: "none" });
};

const toIso = (value: any): string | null => {
  if (!value) return null;
  if (typeof value === "string") return value;
  if (value instanceof Date) return isNaN(value.getTime()) ? null : value.toISOString();
  if (typeof value.toDate === "function") return value.toDate().toISOString();
  if (typeof value.seconds === "number") return new Date(value.seconds * 1000).toISOString();
  if (typeof value._seconds === "number") return new Date(value._seconds * 1000).toISOString();
  return null;
};

const isHttpUrl = (value: unknown): boolean => {
  if (typeof value !== "string" || value === "") return false;
  try {
    const u = new URL(value);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
};
const cleanUrl = (value: unknown): string => (isHttpUrl(value) ? String(value).slice(0, 2000) : "");
const cleanText = (value: unknown, max: number): string =>
  typeof value === "string" ? value.trim().slice(0, max) : "";
const CATEGORIES = ["uzbekistan", "global", "speech", "opinion", "historical"];
const CONTENT_TYPES = ["article", "video", "glossary"];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Very small in-memory rate limiter (best effort; per server instance).
const rateBuckets = new Map<string, { count: number; reset: number }>();
const rateLimit = (max: number, windowMs: number) =>
  (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const key = `${req.path}:${req.ip}`;
    const now = Date.now();
    const bucket = rateBuckets.get(key);
    if (!bucket || bucket.reset < now) {
      rateBuckets.set(key, { count: 1, reset: now + windowMs });
      if (rateBuckets.size > 10000) {
        for (const [k, v] of rateBuckets) if (v.reset < now) rateBuckets.delete(k);
      }
      return next();
    }
    bucket.count++;
    if (bucket.count > max) {
      return res.status(429).json({ error: "Too many requests. Please try again later." });
    }
    next();
  };

// ---------------------------------------------------------------------------
// Database: Supabase (PostgreSQL)
//
// The server connects straight to Postgres with the connection string in
// DATABASE_URL (Supabase -> Connect -> "Transaction pooler", port 6543).
// The browser never talks to the database; every table has Row Level Security
// switched on with no policies (see supabase/schema.sql).
// ---------------------------------------------------------------------------
const DATABASE_URL = process.env.DATABASE_URL || process.env.POSTGRES_URL || "";
let sqlClient: postgres.Sql | null = null;
let dbError: string | null = null;

const getSql = (): postgres.Sql | null => {
  if (sqlClient) return sqlClient;
  if (!DATABASE_URL) {
    dbError = "DATABASE_URL is not set";
    return null;
  }
  try {
    const isLocal = /@(localhost|127\.0\.0\.1)(:|\/)/.test(DATABASE_URL);
    const sslInUrl = /[?&]sslmode=/.test(DATABASE_URL);
    sqlClient = postgres(DATABASE_URL, {
      ssl: isLocal || sslInUrl ? undefined : "require",
      prepare: false,                          // needed by Supabase's transaction pooler
      max: process.env.VERCEL === "1" ? 1 : 5, // one connection per serverless instance
      idle_timeout: 20,
      connect_timeout: 10,
      onnotice: () => {},
    });
    dbError = null;
  } catch (e: any) {
    dbError = `DATABASE_URL could not be used: ${e?.message || e}`;
    sqlClient = null;
  }
  return sqlClient;
};

// Shorthand used by the route handlers (the middleware below guarantees it exists)
const db = (): postgres.Sql => getSql() as postgres.Sql;

app.use("/api", (req, res, next) => {
  if (req.path === "/health") return next();
  if (!getSql()) {
    console.error("Database not configured:", dbError);
    return res.status(503).json({
      error: "Service Temporarily Unavailable",
      details: "The server is not connected to its database. Open /api/health for details.",
    });
  }
  next();
});

// Open /api/health in a browser to see whether the server is set up correctly.
// It lists only the NAMES of missing settings, never their values.
app.get("/api/health", async (req, res) => {
  const missing: string[] = [];
  if (!DATABASE_URL) missing.push("DATABASE_URL");
  if (!getEnv("JWT_SECRET")) missing.push("JWT_SECRET");
  if (!adminPasswordConfigured()) missing.push("ADMIN_PASSWORD (at least 12 characters)");
  if (!process.env.TELEGRAM_BOT_TOKEN || !process.env.TELEGRAM_CHAT_ID) missing.push("TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID (optional)");

  let database = "not_configured";
  let error: string | undefined = dbError || undefined;
  let tablesReady: boolean | undefined;
  const sql = getSql();
  if (sql) {
    try {
      const [row] = await sql`select to_regclass('public.users') is not null and to_regclass('public.content') is not null as ready`;
      database = "connected";
      tablesReady = row.ready;
      if (!row.ready) error = "Connected, but the tables do not exist yet. Run supabase/schema.sql in the Supabase SQL Editor.";
    } catch (e: any) {
      database = "connection_failed";
      error = `Could not connect: ${e?.code || ""} ${e?.message || e}`.trim();
    }
  }
  const ok = database === "connected" && tablesReady === true;
  res.status(ok ? 200 : 503).json({
    status: ok ? "ok" : "problem",
    database,
    tables_ready: tablesReady,
    error,
    missing,
    timestamp: new Date().toISOString(),
  });
});

// ---------------------------------------------------------------------------
// Sessions
//
// A session is a JWT in an httpOnly cookie (and returned to the browser, which
// also sends it as a Bearer header). `m` records how it was created:
//   "phone" -> a visitor who signed in with phone number + PIN
//   "admin" -> the administrator, who signed in with ADMIN_PASSWORD
// ---------------------------------------------------------------------------
type AuthMethod = "phone" | "admin";
const ADMIN_ID = "admin";

const adminPassword = () => process.env.ADMIN_PASSWORD || "";
const adminPasswordConfigured = () => adminPassword().length >= 12;
const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest();
// Ties admin sessions to the current password: changing ADMIN_PASSWORD signs
// every admin out.
const adminPasswordTag = () => sha256(`tahqiq-admin:${adminPassword()}`).toString("hex").slice(0, 16);

const generateToken = (userId: string, method: AuthMethod) =>
  method === "admin"
    ? jwt.sign({ userId, m: method, ah: adminPasswordTag() }, JWT_SECRET, { expiresIn: "12h" })
    : jwt.sign({ userId, m: method }, JWT_SECRET, { expiresIn: "30d" });

const readToken = (req: any): string | null => {
  if (req.cookies?.auth_token) return req.cookies.auth_token;
  const authHeader = req.headers.authorization;
  if (typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
    return authHeader.substring(7);
  }
  return null;
};

const verifySession = (token: string | null): { userId: string; method: AuthMethod } | null => {
  if (!token) return null;
  try {
    const decoded: any = jwt.verify(token, JWT_SECRET);
    if (typeof decoded?.userId !== "string" || decoded?.purpose) return null;
    if (decoded.m === "admin") {
      if (decoded.userId !== ADMIN_ID || !adminPasswordConfigured() || decoded.ah !== adminPasswordTag()) return null;
      return { userId: ADMIN_ID, method: "admin" };
    }
    return { userId: decoded.userId, method: "phone" };
  } catch {
    return null;
  }
};

const authenticateToken = (req: any, res: any, next: any) => {
  const token = readToken(req);
  if (!token) return res.status(401).json({ error: "Unauthorized" });
  const session = verifySession(token);
  if (!session) return res.status(401).json({ error: "Session expired" });
  req.userId = session.userId;
  req.authMethod = session.method;
  next();
};

const requireAdmin = (req: any, res: any, next: any) => {
  const session = verifySession(readToken(req));
  if (!session || session.method !== "admin") return res.status(403).json({ error: "Unauthorized access" });
  req.userId = ADMIN_ID;
  req.authMethod = "admin";
  next();
};

const ADMIN_USER = {
  id: ADMIN_ID,
  name: "Administrator",
  firstName: "Admin",
  lastName: "",
  phone: "",
  email: "",
  picture: "",
  status: "active",
  auth_provider: "admin",
  saved_articles: [] as string[],
  has_pin: false,
  role: "admin",
  created_at: null,
  last_login: null,
};

// A users row as the browser sees it (no PIN data)
const publicUser = (u: any) => ({
  id: u.id,
  name: u.name || u.phone || "",
  firstName: u.first_name || "",
  lastName: u.last_name || "",
  phone: u.phone || "",
  email: u.email || "",
  picture: u.picture || "",
  status: u.status,
  auth_provider: u.auth_provider,
  saved_articles: u.saved_articles || [],
  has_pin: !!u.pin_hash,
  role: "user",
  created_at: toIso(u.created_at),
  last_login: toIso(u.last_login),
});

const getUser = async (id: string) => {
  const [u] = await db()`select * from users where id = ${id}`;
  return u || null;
};

async function logActivity(userId: string | null, email: string, name: string, eventType: string, contentId?: string | null, details?: string, contentTitle?: string) {
  try {
    await db()`
      insert into activity (user_id, email, name, event_type, content_id, details, content_title)
      values (${userId}, ${email || "Noma'lum"}, ${name || "Foydalanuvchi"}, ${eventType}, ${contentId || null}, ${details || ""}, ${contentTitle || ""})`;
  } catch (e) {
    console.error("Failed to log activity", e);
  }
}

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// Sends a message to the admins' Telegram chat(s). Never throws: a Telegram
// outage must not block sign-ups. Needs TELEGRAM_BOT_TOKEN and
// TELEGRAM_CHAT_ID (several chat ids may be separated by commas).
const notifyTelegram = async (html: string) => {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatIds = (process.env.TELEGRAM_CHAT_ID || "").split(",").map(s => s.trim()).filter(Boolean);
  if (!token || chatIds.length === 0) return;
  const base = (process.env.TELEGRAM_API_URL || "https://api.telegram.org").replace(/\/$/, "");
  await Promise.all(chatIds.map(async chat_id => {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      const r = await fetch(`${base}/bot${token}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id, text: html, parse_mode: "HTML", disable_web_page_preview: true }),
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!r.ok) console.error("Telegram sendMessage failed:", r.status, await r.text().catch(() => ""));
    } catch (e: any) {
      console.error("Telegram notify error:", e?.message || e);
    }
  }));
};

const tashkentTime = () =>
  new Date().toLocaleString("uz-UZ", { timeZone: "Asia/Tashkent", dateStyle: "short", timeStyle: "short" });

// ---------------------------------------------------------------------------
// Phone number + 4-digit PIN accounts (the only way visitors sign in)
//   1. /api/auth/phone/check    -> is this number registered?
//   2a. new number              -> /api/auth/phone/register (choose a PIN)
//   2b. registered number       -> /api/auth/phone/login    (enter the PIN)
// ---------------------------------------------------------------------------
const PIN_MAX_ATTEMPTS = 5;
const PIN_LOCK_BASE_MS = 15 * 60 * 1000;      // first lock: 15 minutes
const PIN_LOCK_MAX_MS = 24 * 60 * 60 * 1000;  // locks double up to 24 hours
const DUMMY_PIN_HASH = bcrypt.hashSync("not-a-real-pin", 10);

// Normalises to "+<digits>". Uzbek numbers may be typed without the country
// code ("90 123 45 67") or with a leading 00.
const normalizePhone = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  let digits = value.replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.length === 9) digits = "998" + digits;
  if (digits.startsWith("998")) return digits.length === 12 ? `+${digits}` : null;
  return digits.length >= 10 && digits.length <= 15 ? `+${digits}` : null;
};

const isWeakPin = (pin: string) =>
  /^(\d)\1{3}$/.test(pin) || "0123456789".includes(pin) || "9876543210".includes(pin);

const validatePin = (pin: unknown): string | null => {
  if (typeof pin !== "string" || !/^\d{4}$/.test(pin)) return "PIN must be exactly 4 digits";
  if (isWeakPin(pin)) return "This PIN is too easy to guess (e.g. 1111 or 1234). Please choose another one";
  return null;
};

const findUserByPhone = async (phone: string) => {
  const [u] = await db()`select * from users where phone = ${phone}`;
  return u || null;
};

const PHONE_TAKEN = "This phone number is already registered. Please enter your PIN.";
const INVALID_PHONE = "Please enter a valid phone number, e.g. +998 90 123 45 67";

// Auth Routes
app.post("/api/auth/phone/check", rateLimit(30, 15 * 60 * 1000), async (req: any, res: any) => {
  const phone = normalizePhone(req.body?.phone);
  if (!phone) return res.status(400).json({ error: INVALID_PHONE });
  try {
    res.json({ success: true, phone, exists: !!(await findUserByPhone(phone)) });
  } catch (e) {
    console.error("Phone check error:", e);
    res.status(500).json({ error: "Could not check the phone number. Please try again." });
  }
});

app.post("/api/auth/phone/register", rateLimit(10, 60 * 60 * 1000), async (req: any, res: any) => {
  const phone = normalizePhone(req.body?.phone);
  if (!phone) return res.status(400).json({ error: INVALID_PHONE });
  const pinError = validatePin(req.body?.pin);
  if (pinError) return res.status(400).json({ error: pinError });

  try {
    const pinHash = await bcrypt.hash(req.body.pin, 10);
    const [user] = await db()`
      insert into users (id, phone, name, pin_hash, auth_provider, last_login)
      values (${`ph_${phone.slice(1)}`}, ${phone}, ${phone}, ${pinHash}, 'phone', now())
      on conflict do nothing
      returning *`;
    if (!user) return res.status(409).json({ error: PHONE_TAKEN, code: "PHONE_TAKEN" });

    await logActivity(user.id, phone, phone, "register", null, `Telefon raqam orqali ro'yxatdan o'tdi (${phone})`);
    await notifyTelegram([
      `🆕 <b>Yangi foydalanuvchi</b>`,
      ``,
      `📞 <b>Telefon:</b> ${escapeHtml(phone)}`,
      `🕒 <b>Vaqt:</b> ${tashkentTime()} (Toshkent)`,
      `🆔 <code>${escapeHtml(user.id)}</code>`,
    ].join("\n"));

    const token = generateToken(user.id, "phone");
    setAuthCookie(res, token);
    res.json({ success: true, isNew: true, token, user: publicUser(user) });
  } catch (e) {
    console.error("Phone register error:", e);
    res.status(500).json({ error: "Registration failed. Please try again." });
  }
});

app.post("/api/auth/phone/login", rateLimit(20, 15 * 60 * 1000), async (req: any, res: any) => {
  const phone = normalizePhone(req.body?.phone);
  const pin = req.body?.pin;
  if (!phone || typeof pin !== "string" || !/^\d{4}$/.test(pin)) {
    return res.status(400).json({ error: "Enter your phone number and 4-digit PIN" });
  }
  const WRONG = "Phone number or PIN is incorrect";

  try {
    const user = await findUserByPhone(phone);
    if (!user) {
      // Spend comparable time so the response does not reveal whether the number exists
      await bcrypt.compare(pin, DUMMY_PIN_HASH);
      return res.status(401).json({ error: WRONG });
    }
    if (!user.pin_hash) {
      return res.status(403).json({ error: "This account has no PIN yet. Please contact us and we will set one up for you.", code: "NO_PIN" });
    }

    const lockedUntil = Number(user.pin_locked_until || 0);
    if (lockedUntil > Date.now()) {
      const minutes = Math.ceil((lockedUntil - Date.now()) / 60000);
      return res.status(429).json({ error: `Too many wrong PIN attempts. Try again in ${minutes} minute(s) or contact us.`, code: "PIN_LOCKED" });
    }

    if (!(await bcrypt.compare(pin, user.pin_hash))) {
      // Count atomically so parallel guesses cannot skip the lock
      const [row] = await db()`
        update users set pin_failed_attempts = pin_failed_attempts + 1
        where id = ${user.id} returning pin_failed_attempts, pin_lockouts`;
      const attempts = Number(row.pin_failed_attempts);
      if (attempts >= PIN_MAX_ATTEMPTS) {
        const lockouts = Number(row.pin_lockouts || 0) + 1;
        const lockMs = Math.min(PIN_LOCK_BASE_MS * 2 ** (lockouts - 1), PIN_LOCK_MAX_MS);
        await db()`
          update users set pin_failed_attempts = 0, pin_lockouts = ${lockouts}, pin_locked_until = ${Date.now() + lockMs}
          where id = ${user.id}`;
        await logActivity(user.id, phone, user.name, "pin_locked", null, `PIN ${PIN_MAX_ATTEMPTS} marta noto'g'ri kiritildi, akkaunt ${Math.round(lockMs / 60000)} daqiqaga bloklandi`);
        await notifyTelegram(`⚠️ <b>PIN bloklandi</b>\n📞 ${escapeHtml(phone)}\n${PIN_MAX_ATTEMPTS} marta noto'g'ri PIN. ${Math.round(lockMs / 60000)} daqiqaga bloklandi.`);
        return res.status(429).json({ error: `Too many wrong PIN attempts. Your account is locked for ${Math.round(lockMs / 60000)} minutes.`, code: "PIN_LOCKED" });
      }
      return res.status(401).json({ error: `${WRONG}. ${PIN_MAX_ATTEMPTS - attempts} attempt(s) left.` });
    }

    if (user.status === "suspended") return res.status(403).json({ error: "Your account has been suspended" });

    const [fresh] = await db()`
      update users set pin_failed_attempts = 0, pin_lockouts = 0, pin_locked_until = 0, last_login = now()
      where id = ${user.id} returning *`;
    await logActivity(user.id, phone, user.name, "login", null, "Telefon raqam va PIN orqali kirdi");

    const token = generateToken(user.id, "phone");
    setAuthCookie(res, token);
    res.json({ success: true, isNew: false, token, user: publicUser(fresh) });
  } catch (e) {
    console.error("Phone login error:", e);
    res.status(500).json({ error: "Sign-in failed. Please try again." });
  }
});

// Administrator sign-in (the /admin page). The password lives only in the
// ADMIN_PASSWORD environment variable on the server.
app.post("/api/admin/login", rateLimit(10, 15 * 60 * 1000), async (req: any, res: any) => {
  if (!adminPasswordConfigured()) {
    return res.status(503).json({ error: "Admin sign-in is not set up. Add ADMIN_PASSWORD (at least 12 characters) to the server's environment variables." });
  }
  const given = typeof req.body?.password === "string" ? req.body.password : "";
  if (!crypto.timingSafeEqual(sha256(given), sha256(adminPassword()))) {
    await notifyTelegram(`🚫 <b>Admin panelga noto'g'ri parol bilan kirishga urinish</b>\n🕒 ${tashkentTime()} (Toshkent)`);
    return res.status(401).json({ error: "Incorrect password" });
  }
  await logActivity(ADMIN_ID, "admin", "Administrator", "admin_login", null, "Admin panelga kirdi");
  await notifyTelegram(`🔐 <b>Admin panelga kirildi</b>\n🕒 ${tashkentTime()} (Toshkent)`);
  const token = generateToken(ADMIN_ID, "admin");
  setAuthCookie(res, token);
  res.json({ success: true, token, user: ADMIN_USER });
});

app.get("/api/auth/me", authenticateToken, async (req: any, res) => {
  if (req.authMethod === "admin") return res.json(ADMIN_USER);
  try {
    const user = await getUser(req.userId);
    if (!user) return res.status(401).json({ error: "User not found" });
    if (user.status === "suspended") return res.status(403).json({ error: "Your account has been suspended" });
    res.json(publicUser(user));
  } catch (e: any) {
    console.error("Error in /api/auth/me:", e);
    res.status(500).json({ error: "Server error" });
  }
});

app.post("/api/auth/logout", async (req, res) => {
  const session = verifySession(readToken(req));
  if (session && session.method === "phone") {
    try {
      const user = await getUser(session.userId);
      if (user) await logActivity(user.id, user.phone, user.name, "logout", null, "Tizimdan chiqdi");
    } catch {
      // ignore
    }
  }
  clearAuthCookies(res);
  res.json({ success: true });
});

app.post("/api/admin/logout", (req, res) => {
  clearAuthCookies(res);
  res.json({ success: true });
});

// ---------------------------------------------------------------------------
// Row mappers: keep the JSON shape the pages already use
// ---------------------------------------------------------------------------
const mapContent = (c: any, includeBody: boolean) => {
  const { body_uz, body_ru, body_en, submitted_by, submission_id, ...rest } = c;
  return {
    ...rest,
    ...(includeBody ? { body_uz, body_ru, body_en } : {}),
    submitted_by: submitted_by || undefined,
    submissionId: submission_id || undefined,
    created_at: toIso(c.created_at),
  };
};
const mapSubmission = (s: any) => {
  const { user_id, user_name, ...rest } = s;
  return { ...rest, userId: user_id, userName: user_name, created_at: toIso(s.created_at), updated_at: toIso(s.updated_at) };
};
const mapNotification = (n: any) => ({
  id: n.id,
  userId: n.user_id,
  message: n.message,
  contentId: n.content_id || undefined,
  type: n.type,
  read: n.read,
  created_at: toIso(n.created_at),
});
const mapMessage = (m: any) => {
  const { to_user, ...rest } = m;
  return { ...rest, to: to_user, sent_at: toIso(m.sent_at) };
};

// ---------------------------------------------------------------------------
// Signed-in user
// ---------------------------------------------------------------------------
app.post("/api/user/save-article", authenticateToken, async (req: any, res) => {
  const articleId = cleanText(req.body?.articleId, 128);
  if (!articleId) return res.status(400).json({ error: "articleId is required" });

  try {
    const user = await getUser(req.userId);
    if (!user) return res.status(404).json({ error: "User not found" });
    const saved: string[] = [...(user.saved_articles || [])];
    const index = saved.indexOf(articleId);
    if (index > -1) {
      saved.splice(index, 1);
    } else {
      if (saved.length >= 500) return res.status(400).json({ error: "Too many saved articles" });
      saved.push(articleId);
    }
    await db()`update users set saved_articles = ${saved}::text[] where id = ${req.userId}`;
    res.json({ success: true, saved_articles: saved });
  } catch (e) {
    console.error("Save article error:", e);
    res.status(500).json({ error: "Failed to save article" });
  }
});

app.get("/api/user/notifications", authenticateToken, async (req: any, res) => {
  try {
    const rows = await db()`select * from notifications where user_id = ${req.userId} order by created_at desc limit 200`;
    res.json(rows.map(mapNotification));
  } catch (e) {
    res.status(500).json({ error: "Failed to fetch notifications" });
  }
});

app.post("/api/notifications/:id/dismiss", authenticateToken, async (req: any, res) => {
  try {
    const deleted = await db()`delete from notifications where id = ${req.params.id} and user_id = ${req.userId} returning id`;
    if (deleted.length === 0) return res.status(403).json({ error: "Unauthorized" });
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: "Failed to dismiss notification" });
  }
});

app.get("/api/user/saved-articles", authenticateToken, async (req: any, res) => {
  try {
    const user = await getUser(req.userId);
    if (!user) return res.status(404).json({ error: "User not found" });
    const ids: string[] = user.saved_articles || [];
    if (ids.length === 0) return res.json([]);
    const rows = await db()`select * from content where id = any(${ids}::text[])`;
    const byId = new Map(rows.map((r: any) => [r.id, r]));
    res.json(ids.filter(id => byId.has(id)).map(id => mapContent(byId.get(id), false)));
  } catch (e) {
    res.status(500).json({ error: "Failed to fetch saved articles" });
  }
});

// ---------------------------------------------------------------------------
// Article submissions from readers
// ---------------------------------------------------------------------------
app.post("/api/submissions", authenticateToken, rateLimit(10, 60 * 60 * 1000), async (req: any, res: any) => {
  try {
    const b = req.body || {};
    const title_uz = cleanText(b.title_uz, 300);
    const body_uz = cleanText(b.body_uz, 50000);
    if (!title_uz || !body_uz) return res.status(400).json({ error: "Title and body are required" });
    if ((b.image_url && !isHttpUrl(b.image_url)) || (b.video_url && !isHttpUrl(b.video_url))) {
      return res.status(400).json({ error: "Image and video links must start with http:// or https://" });
    }
    if (req.authMethod === "admin") return res.status(400).json({ error: "Administrators add articles from the admin panel" });

    const user = await getUser(req.userId);
    if (!user) return res.status(404).json({ error: "User not found" });
    if (user.status === "suspended") return res.status(403).json({ error: "Your account has been suspended" });

    const row = {
      user_id: user.id,
      user_name: user.name || user.phone || "Foydalanuvchi",
      title_uz,
      title_ru: cleanText(b.title_ru, 300),
      title_en: cleanText(b.title_en, 300),
      excerpt_uz: cleanText(b.excerpt_uz, 1000),
      excerpt_ru: cleanText(b.excerpt_ru, 1000),
      excerpt_en: cleanText(b.excerpt_en, 1000),
      body_uz,
      body_ru: cleanText(b.body_ru, 50000),
      body_en: cleanText(b.body_en, 50000),
      category: CATEGORIES.includes(b.category) ? b.category : "uzbekistan",
      image_url: cleanUrl(b.image_url),
      video_url: cleanUrl(b.video_url),
    };
    const [created] = await db()`insert into submissions ${db()(row)} returning id`;
    await logActivity(user.id, user.phone, user.name, "submit_article", created.id, "Maqola yubordi", title_uz);
    await notifyTelegram(`📝 <b>Yangi maqola yuborildi</b>\n📞 ${escapeHtml(user.phone || "")}\n📰 ${escapeHtml(title_uz)}`);
    res.json({ success: true, id: created.id });
  } catch (error: any) {
    console.error("Submission error:", error);
    res.status(500).json({ error: "Failed to submit article" });
  }
});

app.get("/api/user/submissions", authenticateToken, async (req: any, res: any) => {
  try {
    const rows = await db()`select * from submissions where user_id = ${req.userId} order by created_at desc`;
    res.json(rows.map(mapSubmission));
  } catch (error: any) {
    res.status(500).json({ error: "Failed to fetch submissions" });
  }
});

app.get("/api/admin/submissions", requireAdmin, async (req, res) => {
  try {
    const rows = await db()`select * from submissions order by created_at desc`;
    res.json(rows.map(mapSubmission));
  } catch (e) {
    res.status(500).json({ error: "Failed to fetch submissions" });
  }
});

app.patch("/api/admin/submissions/:id", requireAdmin, async (req: any, res: any) => {
  const { id } = req.params;
  const { status } = req.body || {};
  const admin_feedback = cleanText(req.body?.admin_feedback, 2000);
  if (!["accepted", "rejected", "pending"].includes(status)) {
    return res.status(400).json({ error: "Invalid status" });
  }

  try {
    await db().begin(async (tx: any) => {
      const [sub] = await tx`
        update submissions set status = ${status}, admin_feedback = ${admin_feedback}, updated_at = now()
        where id = ${id} returning *`;
      if (!sub) throw Object.assign(new Error("not found"), { status: 404 });

      if (status === "accepted") {
        // submission_id is unique, so a submission is never published twice
        await tx`
          insert into content (type, category, title_uz, title_ru, title_en, excerpt_uz, excerpt_ru, excerpt_en,
                               body_uz, body_ru, body_en, author, image_url, video_url, is_admin_added, submitted_by, submission_id)
          values ('article', ${sub.category}, ${sub.title_uz}, ${sub.title_ru}, ${sub.title_en}, ${sub.excerpt_uz}, ${sub.excerpt_ru}, ${sub.excerpt_en},
                  ${sub.body_uz}, ${sub.body_ru}, ${sub.body_en}, ${sub.user_name}, ${cleanUrl(sub.image_url)}, ${cleanUrl(sub.video_url)}, false,
                  (select id from users where id = ${sub.user_id}), ${id})
          on conflict (submission_id) do nothing`;
      }

      if (status !== "pending" && sub.user_id) {
        const message = status === "accepted"
          ? `Tabriklaymiz! Sizning "${sub.title_uz}" maqolangiz qabul qilindi va saytga joylashtirildi.`
          : `Afsuski, sizning "${sub.title_uz}" maqolangiz qabul qilinmadi. ${admin_feedback ? "Sabab: " + admin_feedback : ""}`;
        await tx`
          insert into notifications (user_id, message, content_id, type)
          values (${sub.user_id}, ${message}, ${id}, 'submission_status')`;
      }
    });
    res.json({ success: true });
  } catch (error: any) {
    if (error?.status === 404) return res.status(404).json({ error: "Submission not found" });
    console.error("Update submission error:", error);
    res.status(500).json({ error: "Failed to update submission" });
  }
});

app.delete("/api/admin/submissions/:id", requireAdmin, async (req: any, res: any) => {
  try {
    await db().begin(async (tx: any) => {
      await tx`delete from content where submission_id = ${req.params.id}`;
      await tx`delete from submissions where id = ${req.params.id}`;
    });
    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ error: "Failed to delete submission" });
  }
});

// ---------------------------------------------------------------------------
// Admin: users, activity, messages
// ---------------------------------------------------------------------------
app.get("/api/admin/users", requireAdmin, async (req, res) => {
  try {
    const rows = await db()`select * from users order by created_at desc`;
    res.json(rows.map(publicUser));
  } catch (error) {
    res.status(500).json({ error: "Failed to fetch users" });
  }
});

app.patch("/api/admin/users/:id", requireAdmin, async (req, res) => {
  const status = req.body?.status === "active" || req.body?.status === "suspended" ? req.body.status : null;
  const name = typeof req.body?.name === "string" ? cleanText(req.body.name, 200) : null;
  if (!status && name === null) return res.status(400).json({ error: "Nothing to update" });
  try {
    await db()`
      update users set status = coalesce(${status}, status), name = coalesce(${name}, name)
      where id = ${req.params.id}`;
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: "Update failed" });
  }
});

app.delete("/api/admin/users/:id", requireAdmin, async (req: any, res) => {
  try {
    await db()`delete from users where id = ${req.params.id}`;
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: "Delete failed" });
  }
});

app.get("/api/admin/activity", requireAdmin, async (req, res) => {
  try {
    const rows = await db()`select * from activity order by created_at desc limit 200`;
    res.json(rows.map((a: any) => {
      const { created_at, ...rest } = a;
      return { ...rest, id: String(a.id), timestamp: toIso(created_at) };
    }));
  } catch (e) {
    res.status(500).json({ error: "Failed to fetch activity" });
  }
});

app.post("/api/admin/message", requireAdmin, async (req, res) => {
  const userId = cleanText(req.body?.userId, 128);
  const message = cleanText(req.body?.message, 5000);
  const userName = cleanText(req.body?.userName, 200);
  if (!userId || !message) return res.status(400).json({ error: "userId and message are required" });
  try {
    await db().begin(async (tx: any) => {
      await tx`insert into notifications (user_id, message, type) values (${userId}, ${message}, 'admin_message')`;
      await tx`insert into messages (to_user, to_name, message, type) values (${userId}, ${userName || "Foydalanuvchi"}, ${message}, 'admin_message')`;
    });
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: "Failed to send message" });
  }
});

app.get("/api/admin/messages", requireAdmin, async (req, res) => {
  try {
    const rows = await db()`select * from messages order by sent_at desc limit 500`;
    res.json(rows.map(mapMessage));
  } catch (e) {
    res.status(500).json({ error: "Failed to fetch messages" });
  }
});

// ---------------------------------------------------------------------------
// Admin: content
// ---------------------------------------------------------------------------
app.get("/api/admin/content", requireAdmin, async (req, res) => {
  try {
    const rows = await db()`select * from content order by created_at desc`;
    res.json(rows.map((c: any) => mapContent(c, true)));
  } catch (e) {
    res.status(500).json({ error: "Failed to fetch content" });
  }
});

app.post("/api/admin/content", requireAdmin, async (req, res) => {
  try {
    const b = req.body || {};
    const title_uz = cleanText(b.title_uz, 300);
    const title_en = cleanText(b.title_en, 300);
    const title_ru = cleanText(b.title_ru, 300);
    if (!title_uz && !title_en && !title_ru) return res.status(400).json({ error: "Title is required" });
    if ((b.image_url && !isHttpUrl(b.image_url)) || (b.video_url && !isHttpUrl(b.video_url))) {
      return res.status(400).json({ error: "Image and video links must start with http:// or https://" });
    }

    const row = {
      type: CONTENT_TYPES.includes(b.type) ? b.type : "article",
      category: CATEGORIES.includes(b.category) ? b.category : "uzbekistan",
      author: cleanText(b.author, 200) || "Tahqiq",
      image_url: cleanUrl(b.image_url),
      video_url: cleanUrl(b.video_url),
      title_uz, title_ru, title_en,
      excerpt_uz: cleanText(b.excerpt_uz, 1000),
      excerpt_ru: cleanText(b.excerpt_ru, 1000),
      excerpt_en: cleanText(b.excerpt_en, 1000),
      body_uz: cleanText(b.body_uz, 100000),
      body_ru: cleanText(b.body_ru, 100000),
      body_en: cleanText(b.body_en, 100000),
      is_admin_added: true,
    };
    const [created] = await db()`insert into content ${db()(row)} returning id`;

    // Tell every user about the new article (one statement, however many users)
    const title = title_uz || title_en || title_ru;
    await db()`
      insert into notifications (user_id, message, content_id, type)
      select id, ${`Yangi maqola: ${title}`}, ${created.id}, 'new_content' from users`;

    res.json({ success: true, id: created.id });
  } catch (e) {
    console.error("Add content error:", e);
    res.status(500).json({ error: "Failed to add content" });
  }
});

app.delete("/api/admin/content/:id", requireAdmin, async (req, res) => {
  try {
    await db()`delete from content where id = ${req.params.id}`;
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: "Failed to delete content" });
  }
});

app.get("/api/admin/newsletter", requireAdmin, async (req, res) => {
  try {
    const rows = await db()`select * from newsletter order by subscribed_at desc`;
    res.json(rows.map((n: any) => ({ ...n, subscribed_at: toIso(n.subscribed_at) })));
  } catch (e) {
    res.status(500).json({ error: "Failed to fetch subscribers" });
  }
});

// ---------------------------------------------------------------------------
// Public
// ---------------------------------------------------------------------------
app.post("/api/newsletter/subscribe", rateLimit(10, 60 * 60 * 1000), async (req, res) => {
  const email = cleanText(req.body?.email, 254).toLowerCase();
  if (!email || !EMAIL_RE.test(email)) return res.status(400).json({ error: "A valid email is required" });
  try {
    await db()`insert into newsletter (email) values (${email}) on conflict (email) do nothing`;
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: "Subscription failed" });
  }
});

app.post("/api/contact/submit", rateLimit(5, 60 * 60 * 1000), async (req, res) => {
  const fullName = cleanText(req.body?.fullName, 200);
  const email = cleanText(req.body?.email, 254);
  const message = cleanText(req.body?.message, 5000);
  if (!fullName || !email || !message) {
    return res.status(400).json({ error: "Full name, email, and message are required" });
  }
  if (!EMAIL_RE.test(email)) return res.status(400).json({ error: "Please enter a valid email address" });

  try {
    const [created] = await db()`
      insert into messages (to_user, to_name, from_name, from_email, message, type)
      values ('admin', ${`${fullName} <${email}>`}, ${fullName}, ${email}, ${message}, 'user_inquiry')
      returning id`;
    await notifyTelegram(`✉️ <b>Saytdan yangi xabar</b>\n👤 ${escapeHtml(fullName)} (${escapeHtml(email)})\n\n${escapeHtml(message.slice(0, 1000))}`);
    res.json({ success: true, id: created.id });
  } catch (e) {
    console.error("Error saving message:", e);
    res.status(500).json({ error: "Failed to send message" });
  }
});

app.get("/api/content", async (req, res) => {
  const type = typeof req.query.type === "string" && req.query.type ? req.query.type : null;
  const category = typeof req.query.category === "string" && req.query.category ? req.query.category : null;
  try {
    const rows = await db()`
      select id, type, category, author, image_url, video_url, title_uz, title_ru, title_en,
             excerpt_uz, excerpt_ru, excerpt_en, is_admin_added, created_at
      from content
      where (${type}::text is null or type = ${type}) and (${category}::text is null or category = ${category})
      order by created_at desc
      limit 500`;
    res.json(rows.map((c: any) => mapContent(c, false)));
  } catch (e: any) {
    console.error("Failed to fetch content error:", e);
    res.status(500).json({ error: "Failed to fetch content" });
  }
});

const APOSTROPHES = "ʻ’‘`ʼ";

app.get("/api/search", async (req, res) => {
  const { q } = req.query;
  if (!q || typeof q !== "string" || q.trim().length < 2) return res.json([]);
  // Treat the different apostrophes of Uzbek Latin (o‘, g‘, ʼ) as one
  const needle = q.trim().slice(0, 100).replace(/[ʻ’‘`ʼ]/g, "'").toLowerCase();
  const pattern = `%${needle.replace(/[\\%_]/g, m => "\\" + m)}%`;
  try {
    const rows = await db()`
      select * from content
      where lower(translate(concat_ws(' ', title_uz, title_en, title_ru, excerpt_uz, excerpt_en, excerpt_ru, body_uz, body_en, body_ru),
                            ${APOSTROPHES}, ${"'".repeat(APOSTROPHES.length)})) like ${pattern}
      order by created_at desc
      limit 50`;
    res.json(rows.map((c: any) => mapContent(c, false)));
  } catch (e: any) {
    console.error("Search failed:", e);
    res.status(500).json({ error: "Search failed" });
  }
});

app.get("/api/content/:id", async (req, res) => {
  try {
    const [row] = await db()`select * from content where id = ${req.params.id}`;
    if (!row) return res.status(404).json({ error: "Not found" });
    res.json(mapContent(row, true));
  } catch (e: any) {
    console.error("Failed to fetch content detail:", e);
    res.status(500).json({ error: "Server error" });
  }
});

// Unknown API routes should return JSON 404 instead of the SPA HTML
app.use("/api", (req, res) => {
  res.status(404).json({ error: "Not found" });
});

async function startServer() {
  if (process.env.NODE_ENV !== "production" && process.env.VERCEL !== "1") {
    const viteModule = "vite";
    const { createServer: createViteServer } = await import(/* @vite-ignore */ viteModule);
    const vite = await createViteServer({
      root: process.cwd(),
      server: { middlewareMode: true, hmr: false, watch: null },
      appType: "custom",
    });
    app.use(vite.middlewares);
    app.get("*", async (req, res, next) => {
      try {
        const template = await vite.transformIndexHtml(req.url, fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf-8'));
        res.status(200).set({ 'Content-Type': 'text/html' }).end(template);
      } catch (e) {
        next(e);
      }
    });
  } else if (process.env.VERCEL !== "1") {
    // Vercel serves the static files itself (see vercel.json)
    const distPath = path.join(process.cwd(), "dist");
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get("*", (req, res) => {
        res.sendFile(path.join(distPath, "index.html"));
      });
    } else {
      app.get("*", (req, res) => {
        res.status(404).send("Production build not found. Run 'npm run build' first.");
      });
    }
  }

  // Only listen if not in a serverless environment like Vercel
  if (process.env.VERCEL !== "1") {
    app.listen(PORT, "0.0.0.0", () => {
      console.log(`Server running on http://localhost:${PORT} in ${process.env.NODE_ENV || 'development'} mode`);
    });
  }
}

startServer();

export default app;
