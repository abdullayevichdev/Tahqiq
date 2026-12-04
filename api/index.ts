import express from "express";
import path, { dirname } from "path";
import { fileURLToPath } from 'url';
import fs from "fs";
import cookieParser from "cookie-parser";
import dotenv from "dotenv";
import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import helmet from "helmet";
import { initializeApp, getApps, getApp } from "firebase/app";
import { getAuth, signInAnonymously } from "firebase/auth";
import * as clientFs from "firebase/firestore";
import { initializeApp as initializeAdminApp, getApps as getAdminApps, cert } from "firebase-admin/app";
import { getFirestore as getAdminFirestore, FieldValue } from "firebase-admin/firestore";
import { getAuth as getAdminAuth } from "firebase-admin/auth";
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

const ADMIN_EMAILS = [
  "mansur.ox7@gmail.com",
  "abdulxayavazxanov2012@gmail.com"
];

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

// A user is an admin only if their email is on the whitelist AND it was
// verified by Google/Apple through Firebase Authentication (see /api/auth/google).
// Usernames, display names and unverified emails never grant admin rights.
const isAdminUser = (userData: any): boolean => {
  if (!userData || typeof userData.email !== "string") return false;
  if (userData.email_verified !== true) return false;
  return ADMIN_EMAILS.includes(userData.email.toLowerCase());
};

const toIso = (value: any): string | null => {
  if (!value) return null;
  if (typeof value === "string") return value;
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
// Firebase setup
//
// Preferred mode ("admin"): the server talks to Firestore with the Firebase
// Admin SDK using a service account (env FIREBASE_SERVICE_ACCOUNT). This
// bypasses security rules, so the rules can deny all direct client access to
// private collections (users, notifications, submissions, ...).
//
// Fallback mode ("client"): the old behaviour, using the browser SDK with an
// anonymous session. It only works with permissive rules and is kept so the
// site does not go down before the service account is configured.
// ---------------------------------------------------------------------------
let firebaseApp: any = null;
let db: any = null;
let auth: any = null;
let adminAuth: any = null;
let dbMode: "admin" | "client" | null = null;
let initError: any = null;

let firebaseConfig: any = {};
let configFound = false;

const loadConfig = () => {
  firebaseConfig = {
    apiKey: getEnv('FIREBASE_API_KEY'),
    authDomain: getEnv('FIREBASE_AUTH_DOMAIN'),
    projectId: getEnv('FIREBASE_PROJECT_ID'),
    storageBucket: getEnv('FIREBASE_STORAGE_BUCKET'),
    messagingSenderId: getEnv('FIREBASE_MESSAGING_SENDER_ID'),
    appId: getEnv('FIREBASE_APP_ID'),
    measurementId: getEnv('FIREBASE_MEASUREMENT_ID')
  };

  const dbId = getEnv('FIREBASE_DATABASE_ID');
  if (dbId) {
    process.env.FIREBASE_DATABASE_ID = dbId;
  }

  // Fallback to JSON only if env vars are missing and file exists (local/AI Studio)
  if (!firebaseConfig.apiKey) {
    const configPath = path.join(process.cwd(), "firebase-applet-config.json");
    if (fs.existsSync(configPath)) {
      try {
        const localConfig = JSON.parse(fs.readFileSync(configPath, "utf-8"));
        firebaseConfig = {
          apiKey: localConfig.apiKey,
          authDomain: localConfig.authDomain,
          projectId: localConfig.projectId,
          storageBucket: localConfig.storageBucket,
          messagingSenderId: localConfig.messagingSenderId,
          appId: localConfig.appId,
          measurementId: localConfig.measurementId
        };
        if (localConfig.firestoreDatabaseId) {
          process.env.FIREBASE_DATABASE_ID = localConfig.firestoreDatabaseId;
        }
        configFound = true;
        console.log("Firebase config loaded from JSON:", configPath);
      } catch (e) {
        console.error("Failed to read firebase-applet-config.json", e);
      }
    }
  } else {
    configFound = true;
  }
};

loadConfig();

const loadServiceAccount = (): any | null => {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) return null;
  try {
    const text = raw.trim().startsWith("{") ? raw : Buffer.from(raw, "base64").toString("utf-8");
    const parsed = JSON.parse(text);
    if (typeof parsed.private_key === "string") {
      parsed.private_key = parsed.private_key.replace(/\\n/g, "\n");
    }
    return parsed;
  } catch (e) {
    console.error("FIREBASE_SERVICE_ACCOUNT is set but could not be parsed as JSON (or base64 JSON).");
    return null;
  }
};

const getDatabaseId = () => {
  const id = getEnv('FIREBASE_DATABASE_ID');
  return id && id !== "(default)" ? id : undefined;
};

// Firebase initialization
let initPromise: Promise<void> | null = null;
let lastInitAttempt = 0;
const INIT_COOLDOWN = 10000; // 10 seconds cooldown between failed attempts

const initializeFirebase = async () => {
  if (db) return;
  if (initPromise) return initPromise;

  const now = Date.now();
  if (now - lastInitAttempt < INIT_COOLDOWN) return;
  lastInitAttempt = now;

  initPromise = (async () => {
    try {
      if (!firebaseConfig.projectId) loadConfig();
      const serviceAccount = loadServiceAccount();
      const projectId = firebaseConfig.projectId || serviceAccount?.project_id;
      if (!projectId) throw new Error("Missing Firebase config (FIREBASE_PROJECT_ID)");

      // The Admin app is always created: it is also used to verify Google/Apple
      // ID tokens, which only needs the project id.
      const adminApp = getAdminApps().length
        ? getAdminApps()[0]
        : initializeAdminApp(serviceAccount
            ? { credential: cert(serviceAccount), projectId }
            : { projectId });
      adminAuth = getAdminAuth(adminApp);

      const dbId = getDatabaseId();
      if (serviceAccount) {
        db = dbId ? getAdminFirestore(adminApp, dbId) : getAdminFirestore(adminApp);
        dbMode = "admin";
        console.log("Firestore initialized with Admin SDK:", { projectId, databaseId: dbId || "(default)" });
      } else {
        if (!firebaseConfig.apiKey) throw new Error("Missing Firebase config (FIREBASE_API_KEY)");
        console.warn("WARNING: FIREBASE_SERVICE_ACCOUNT is not set. Falling back to the client SDK with an anonymous session. Set a service account and publish the new firestore.rules to secure user data.");
        firebaseApp = getApps().length === 0 ? initializeApp(firebaseConfig) : getApp();
        auth = getAuth(firebaseApp);
        try {
          db = clientFs.initializeFirestore(firebaseApp, {
            experimentalForceLongPolling: true,
            experimentalAutoDetectLongPolling: false,
          }, dbId as any);
        } catch (e) {
          db = clientFs.getFirestore(firebaseApp, dbId);
        }
        dbMode = "client";
        if (!auth.currentUser) {
          await signInAnonymously(auth).catch((e: any) => console.warn("Background server auth failed:", e.message));
        }
      }
      initError = null;
    } catch (error: any) {
      initError = error;
      console.error("CRITICAL: Firebase initialization failed:", error);
    } finally {
      initPromise = null;
    }
  })();

  return initPromise;
};

// --- Small Firestore facade so route code works with both SDKs -------------
type Snap = { id: string; exists: () => boolean; data: () => any };
const wrapAdminSnap = (s: any): Snap => ({ id: s.id, exists: () => s.exists, data: () => s.data() });

const collection = (_db: any, name: string): any =>
  dbMode === "admin" ? _db.collection(name) : clientFs.collection(_db, name);

function doc(colRef: any): any;
function doc(_db: any, name: string, id: string): any;
function doc(a: any, name?: string, id?: string): any {
  if (dbMode === "admin") {
    if (name === undefined) return a.doc();
    return a.collection(name).doc(id);
  }
  return name === undefined ? clientFs.doc(a) : clientFs.doc(a, name, id as string);
}

const where = (field: string, op: any, value: any): any =>
  dbMode === "admin" ? (q: any) => q.where(field, op, value) : clientFs.where(field, op, value);
const orderBy = (field: string, dir: "asc" | "desc" = "asc"): any =>
  dbMode === "admin" ? (q: any) => q.orderBy(field, dir) : clientFs.orderBy(field, dir);
const limit = (n: number): any =>
  dbMode === "admin" ? (q: any) => q.limit(n) : clientFs.limit(n);
const query = (ref: any, ...constraints: any[]): any =>
  dbMode === "admin" ? constraints.reduce((q, c) => c(q), ref) : clientFs.query(ref, ...constraints);

const getDoc = async (ref: any): Promise<Snap> =>
  dbMode === "admin" ? wrapAdminSnap(await ref.get()) : clientFs.getDoc(ref);
const getDocs = async (q: any): Promise<{ empty: boolean; size: number; docs: Snap[] }> => {
  if (dbMode === "admin") {
    const s = await q.get();
    return { empty: s.empty, size: s.size, docs: s.docs.map(wrapAdminSnap) };
  }
  return clientFs.getDocs(q) as any;
};
const addDoc = async (colRef: any, data: any): Promise<{ id: string }> =>
  dbMode === "admin" ? colRef.add(data) : clientFs.addDoc(colRef, data);
const setDoc = async (ref: any, data: any, opts?: { merge?: boolean }) =>
  dbMode === "admin" ? ref.set(data, opts || {}) : clientFs.setDoc(ref, data, opts || {});
const updateDoc = async (ref: any, data: any) =>
  dbMode === "admin" ? ref.update(data) : clientFs.updateDoc(ref, data);
const deleteDoc = async (ref: any) =>
  dbMode === "admin" ? ref.delete() : clientFs.deleteDoc(ref);
const serverTimestamp = (): any =>
  dbMode === "admin" ? FieldValue.serverTimestamp() : clientFs.serverTimestamp();

// initial attempt - non-blocking
initializeFirebase().catch(e => console.error("Initial Firebase setup failed:", e));

// Middleware to check if Firebase DB is initialized
const checkDb = async (req: any, res: any, next: any) => {
  if (!db) {
    try {
      const timeoutPromise = new Promise((_, reject) => setTimeout(() => reject(new Error("Timeout")), 5000));
      await Promise.race([initializeFirebase(), timeoutPromise]);
    } catch (e) {
      // handled below
    }
  }
  if (!db) {
    return res.status(503).json({
      error: "Service Temporarily Unavailable",
      details: "Database connection is not ready. Please refresh in a few seconds."
    });
  }
  next();
};

// Health status
app.get("/api/health", (req, res) => {
  res.json({
    status: "ok",
    timestamp: new Date().toISOString(),
    db: db ? "connected" : "connecting",
  });
});

// Apply db check to all /api routes except health
app.use("/api", (req, res, next) => {
  if (req.path === "/health") return next();
  checkDb(req, res, next);
});

// Helper for JWT
// `m` records how the session was created: "google"/"apple" (verified by
// Firebase Auth), "phone" (phone number + PIN) or "password" (legacy).
// Admin rights are only ever granted to verified Google/Apple sessions.
type AuthMethod = "google" | "apple" | "phone" | "password";
const OAUTH_METHODS: AuthMethod[] = ["google", "apple"];

const generateToken = (userId: string, method: AuthMethod) => {
  return jwt.sign({ userId, m: method }, JWT_SECRET, { expiresIn: "30d" });
};

const readToken = (req: any): string | null => {
  if (req.cookies?.auth_token) return req.cookies.auth_token;
  const authHeader = req.headers.authorization;
  if (typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
    return authHeader.substring(7);
  }
  return null;
};

const verifySession = (token: string | null): { userId: string; method: AuthMethod | null } | null => {
  if (!token) return null;
  try {
    const decoded: any = jwt.verify(token, JWT_SECRET);
    if (typeof decoded?.userId !== "string" || decoded?.purpose) return null;
    return { userId: decoded.userId, method: typeof decoded.m === "string" ? decoded.m : null };
  } catch {
    return null;
  }
};
const verifyToken = (token: string | null): string | null => verifySession(token)?.userId ?? null;

const authenticateToken = (req: any, res: any, next: any) => {
  const token = readToken(req);
  if (!token) return res.status(401).json({ error: "Unauthorized" });
  const session = verifySession(token);
  if (!session) return res.status(401).json({ error: "Session expired" });
  req.userId = session.userId;
  req.authMethod = session.method;
  next();
};

const canBeAdmin = (userData: any, method: AuthMethod | null) =>
  !!method && OAUTH_METHODS.includes(method) && isAdminUser(userData);

const requireAdmin = async (req: any, res: any, next: any) => {
  const session = verifySession(readToken(req));
  if (!session) return res.status(403).json({ error: "Unauthorized access" });
  try {
    const userSnap = await getDoc(doc(db, "users", session.userId));
    if (userSnap.exists()) {
      const userData = userSnap.data();
      if (userData.status !== "suspended" && canBeAdmin(userData, session.method)) {
        req.userId = session.userId;
        req.adminUser = userData;
        return next();
      }
    }
  } catch (e) {
    console.error("Admin check failed:", e);
  }
  res.status(403).json({ error: "Unauthorized access" });
};

const publicUser = (id: string, data: any, method: AuthMethod | null) => {
  const { password, pin_hash, pin_failed_attempts, pin_locked_until, pin_lockouts, ...safeData } = data || {};
  return {
    ...safeData,
    id,
    has_pin: !!pin_hash,
    role: canBeAdmin(data, method) ? "admin" : "user",
    last_login: toIso(data?.last_login),
    created_at: toIso(data?.created_at),
  };
};

async function logActivity(userId: string, email: string, name: string, eventType: string, contentId?: string, details?: string, contentTitle?: string) {
  try {
    await addDoc(collection(db, "activity"), {
      user_id: userId,
      email: email || "Noma'lum",
      name: name || "Foydalanuvchi",
      event_type: eventType,
      content_id: contentId || null,
      details: details || "",
      content_title: contentTitle || "",
      timestamp: serverTimestamp()
    });
  } catch (e) {
    console.error("Failed to log activity", e);
  }
}

// Route for detailed debugging (admins only, no secrets or stack traces)
app.get("/api/debug-firebase", requireAdmin, async (req, res) => {
  const status: any = {
    initialized: !!db,
    mode: dbMode,
    configFound,
    projectId: firebaseConfig.projectId,
    databaseId: getDatabaseId() || "(default)",
    hasServiceAccount: !!process.env.FIREBASE_SERVICE_ACCOUNT,
    hasJwtSecret: !!getEnv('JWT_SECRET'),
  };
  try {
    const testSnap = await getDocs(query(collection(db, "content"), limit(1)));
    status.firestoreRead = "OK";
    status.contentCount = testSnap.size;
  } catch (e: any) {
    status.firestoreRead = "FAILED";
    status.firestoreError = e.message;
  }
  res.json(status);
});

app.post("/api/activity/log", authenticateToken, async (req: any, res: any) => {
  try {
    const userDoc = await getDoc(doc(db, "users", req.userId));
    if (!userDoc.exists()) return res.status(404).json({ error: "User not found" });

    const userData = userDoc.data();
    const { event_type, content_id, details, content_title } = req.body || {};
    const eventType = cleanText(event_type, 50);
    if (!eventType) return res.status(400).json({ error: "event_type is required" });

    await logActivity(
      req.userId,
      userData.username || userData.email,
      userData.name,
      eventType,
      cleanText(content_id, 128) || undefined,
      cleanText(details, 500),
      cleanText(content_title, 300)
    );
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: "Failed to log activity" });
  }
});

// Auth Routes
app.post("/api/auth/register", rateLimit(10, 15 * 60 * 1000), async (req, res) => {
  const { firstName, lastName, birthDate, phone, username, password, picture } = req.body || {};

  if (typeof username !== "string" || typeof password !== "string" || !username.trim() || !password) {
    return res.status(400).json({ error: "Missing required fields" });
  }
  const cleanUsername = username.trim().toLowerCase();
  if (!/^[a-z0-9_.@-]{3,64}$/.test(cleanUsername)) {
    return res.status(400).json({ error: "Login 3-64 ta harf, raqam yoki _.-@ belgilaridan iborat bo'lishi kerak" });
  }
  if (password.length < 8 || password.length > 128) {
    return res.status(400).json({ error: "Parol kamida 8 ta belgidan iborat bo'lishi kerak" });
  }

  try {
    const q = query(collection(db, "users"), where("username", "==", cleanUsername));
    const querySnapshot = await getDocs(q);
    if (!querySnapshot.empty) {
      return res.status(400).json({ error: "Login band, boshqa login tanlang" });
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    const newUserRef = doc(collection(db, "users"));
    const userId = newUserRef.id;
    const first = cleanText(firstName, 100);
    const last = cleanText(lastName, 100);

    const userData = {
      id: userId,
      firstName: first,
      lastName: last,
      name: (first && last) ? `${first} ${last}` : cleanUsername,
      birthDate: cleanText(birthDate, 20),
      phone: cleanText(phone, 30),
      username: cleanUsername,
      password: hashedPassword,
      picture: cleanUrl(picture),
      // Password accounts never get admin rights (see isAdminUser)
      role: "user",
      status: "active",
      last_login: serverTimestamp(),
      created_at: serverTimestamp()
    };

    await setDoc(newUserRef, userData);
    await logActivity(userId, cleanUsername, userData.name, "register", undefined, "Ro'yxatdan o'tdi");

    const token = generateToken(userId, "password");
    setAuthCookie(res, token);
    res.json({
      success: true,
      token,
      user: { id: userId, username: cleanUsername, name: userData.name, picture: userData.picture, role: "user" }
    });
  } catch (error: any) {
    console.error("Registration error details:", error);
    res.status(500).json({ error: "Failed to register" });
  }
});

app.post("/api/auth/login", rateLimit(10, 15 * 60 * 1000), async (req, res) => {
  const { username, password } = req.body || {};
  if (typeof username !== "string" || typeof password !== "string") {
    return res.status(400).json({ error: "Missing required fields" });
  }

  try {
    const q = query(collection(db, "users"), where("username", "==", username.trim().toLowerCase()));
    const querySnapshot = await getDocs(q);
    if (querySnapshot.empty) {
      return res.status(401).json({ error: "Login yoki parol noto'g'ri" });
    }

    const userDoc = querySnapshot.docs[0];
    const userData = userDoc.data();

    if (typeof userData.password !== "string" || !(await bcrypt.compare(password, userData.password))) {
      return res.status(401).json({ error: "Login yoki parol noto'g'ri" });
    }
    if (userData.status === "suspended") {
      return res.status(403).json({ error: "Your account has been suspended" });
    }

    await updateDoc(doc(db, "users", userDoc.id), { last_login: serverTimestamp() });
    await logActivity(userDoc.id, userData.username || userData.email, userData.name, "login", undefined, "Tizimga kirdi");

    const token = generateToken(userDoc.id, "password");
    setAuthCookie(res, token);
    res.json({ success: true, token, user: publicUser(userDoc.id, userData, "password") });
  } catch (error) {
    console.error("Login error:", error);
    res.status(500).json({ error: "Login failed" });
  }
});

// ---------------------------------------------------------------------------
// Phone number + 4-digit PIN accounts
//
// Every account is identified by its phone number. People register either
// with the "Continue with Apple" form (name, surname, phone, optional
// Google/Apple email, PIN) or with Google (Google sign-in, then the same
// phone + PIN step). Afterwards they can always sign in with phone + PIN.
// ---------------------------------------------------------------------------
const PIN_MAX_ATTEMPTS = 5;
const PIN_LOCK_BASE_MS = 15 * 60 * 1000;      // first lock: 15 minutes
const PIN_LOCK_MAX_MS = 24 * 60 * 60 * 1000;  // locks double up to 24 hours
const DUMMY_PIN_HASH = bcrypt.hashSync("not-a-real-pin", 10);

// Normalises to "+<digits>". Uzbek numbers may be typed without the country
// code ("90 123 45 67") or with a leading 0 / 00.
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

const findUserByPhone = async (phone: string): Promise<Snap | null> => {
  const snap = await getDocs(query(collection(db, "users"), where("phone", "==", phone), limit(1)));
  return snap.empty ? null : snap.docs[0];
};

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// Sends a message to the admins' Telegram chat(s). Never throws: a Telegram
// outage must not block registrations. Needs TELEGRAM_BOT_TOKEN and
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

const sendRegistrationToTelegram = (u: { id: string; firstName: string; lastName: string; phone: string; email: string; via: "Apple" | "Google" }) =>
  notifyTelegram([
    `🆕 <b>Yangi foydalanuvchi — ${u.via} orqali</b>`,
    ``,
    `👤 <b>Ism:</b> ${escapeHtml(u.firstName)}`,
    `👤 <b>Familiya:</b> ${escapeHtml(u.lastName)}`,
    `📞 <b>Telefon:</b> ${escapeHtml(u.phone)}`,
    `📧 <b>${u.via === "Google" ? "Google" : "Google/Apple"} akkaunt:</b> ${u.email ? escapeHtml(u.email) : "ko'rsatilmagan"}`,
    `🕒 <b>Vaqt:</b> ${tashkentTime()} (Toshkent)`,
    `🆔 <code>${escapeHtml(u.id)}</code>`,
  ].join("\n"));

// Validates the common profile fields of both registration forms
const readProfileFields = (b: any) => {
  const firstName = cleanText(b?.firstName, 100);
  const lastName = cleanText(b?.lastName, 100);
  const phone = normalizePhone(b?.phone);
  if (!firstName || !lastName) return { error: "Please enter your first name and last name" };
  if (!phone) return { error: "Please enter a valid phone number, e.g. +998 90 123 45 67" };
  const pinError = validatePin(b?.pin);
  if (pinError) return { error: pinError };
  return { firstName, lastName, phone, pin: b.pin as string };
};

const PHONE_TAKEN = "This phone number is already registered. Please sign in with your phone number and PIN.";

// "Continue with Apple": registration form
app.post("/api/auth/phone/register", rateLimit(10, 60 * 60 * 1000), async (req: any, res: any) => {
  const fields = readProfileFields(req.body);
  if ("error" in fields) return res.status(400).json({ error: fields.error });
  const rawEmail = cleanText(req.body?.email, 254).toLowerCase();
  if (rawEmail && !EMAIL_RE.test(rawEmail)) return res.status(400).json({ error: "Please enter a valid email address or leave it empty" });

  try {
    const userId = `ph_${fields.phone.slice(1)}`;
    const userRef = doc(db, "users", userId);
    if ((await getDoc(userRef)).exists() || (await findUserByPhone(fields.phone))) {
      return res.status(409).json({ error: PHONE_TAKEN, code: "PHONE_TAKEN" });
    }

    const userData = {
      id: userId,
      firstName: fields.firstName,
      lastName: fields.lastName,
      name: `${fields.firstName} ${fields.lastName}`,
      phone: fields.phone,
      // Self-declared and unverified: never used for admin rights
      contact_email: rawEmail,
      email_verified: false,
      pin_hash: await bcrypt.hash(fields.pin, 10),
      pin_failed_attempts: 0,
      auth_provider: "apple_form",
      role: "user",
      status: "active",
      created_at: serverTimestamp(),
      last_login: serverTimestamp(),
    };
    await setDoc(userRef, userData);
    await logActivity(userId, fields.phone, userData.name, "register", undefined, `Apple orqali ro'yxatdan o'tdi (${fields.phone}${rawEmail ? ", " + rawEmail : ""})`);
    await sendRegistrationToTelegram({ id: userId, firstName: fields.firstName, lastName: fields.lastName, phone: fields.phone, email: rawEmail, via: "Apple" });

    const token = generateToken(userId, "phone");
    setAuthCookie(res, token);
    res.json({ success: true, isNew: true, token, user: publicUser(userId, userData, "phone") });
  } catch (e) {
    console.error("Phone register error:", e);
    res.status(500).json({ error: "Registration failed. Please try again." });
  }
});

// Sign in with phone number + PIN (works for Apple-form and Google accounts)
app.post("/api/auth/phone/login", rateLimit(20, 15 * 60 * 1000), async (req: any, res: any) => {
  const phone = normalizePhone(req.body?.phone);
  const pin = req.body?.pin;
  if (!phone || typeof pin !== "string" || !/^\d{4}$/.test(pin)) {
    return res.status(400).json({ error: "Enter your phone number and 4-digit PIN" });
  }
  const WRONG = "Phone number or PIN is incorrect";

  try {
    const userSnap = await findUserByPhone(phone);
    if (!userSnap) {
      // Spend comparable time so the response does not reveal whether the number exists
      await bcrypt.compare(pin, DUMMY_PIN_HASH);
      return res.status(401).json({ error: WRONG });
    }
    const userRef = doc(db, "users", userSnap.id);
    const data = userSnap.data();
    if (!data.pin_hash) return res.status(401).json({ error: WRONG });

    const lockedUntil = Number(data.pin_locked_until || 0);
    if (lockedUntil > Date.now()) {
      const minutes = Math.ceil((lockedUntil - Date.now()) / 60000);
      return res.status(429).json({ error: `Too many wrong PIN attempts. Try again in ${minutes} minute(s) or contact us.`, code: "PIN_LOCKED" });
    }

    if (!(await bcrypt.compare(pin, data.pin_hash))) {
      const attempts = Number(data.pin_failed_attempts || 0) + 1;
      if (attempts >= PIN_MAX_ATTEMPTS) {
        const lockouts = Number(data.pin_lockouts || 0) + 1;
        const lockMs = Math.min(PIN_LOCK_BASE_MS * 2 ** (lockouts - 1), PIN_LOCK_MAX_MS);
        await updateDoc(userRef, { pin_failed_attempts: 0, pin_lockouts: lockouts, pin_locked_until: Date.now() + lockMs });
        await logActivity(userSnap.id, phone, data.name, "pin_locked", undefined, `PIN ${PIN_MAX_ATTEMPTS} marta noto'g'ri kiritildi, akkaunt ${Math.round(lockMs / 60000)} daqiqaga bloklandi`);
        await notifyTelegram(`⚠️ <b>PIN bloklandi</b>\n📞 ${escapeHtml(phone)} — ${escapeHtml(data.name || "")}\n${PIN_MAX_ATTEMPTS} marta noto'g'ri PIN. ${Math.round(lockMs / 60000)} daqiqaga bloklandi.`);
        return res.status(429).json({ error: `Too many wrong PIN attempts. Your account is locked for ${Math.round(lockMs / 60000)} minutes.`, code: "PIN_LOCKED" });
      }
      await updateDoc(userRef, { pin_failed_attempts: attempts });
      return res.status(401).json({ error: `${WRONG}. ${PIN_MAX_ATTEMPTS - attempts} attempt(s) left.` });
    }

    if (data.status === "suspended") return res.status(403).json({ error: "Your account has been suspended" });

    await updateDoc(userRef, { pin_failed_attempts: 0, pin_lockouts: 0, pin_locked_until: 0, last_login: serverTimestamp() });
    await logActivity(userSnap.id, phone, data.name, "login", undefined, "Telefon raqam va PIN orqali kirdi");

    const token = generateToken(userSnap.id, "phone");
    setAuthCookie(res, token);
    res.json({ success: true, isNew: false, token, user: publicUser(userSnap.id, data, "phone") });
  } catch (e) {
    console.error("Phone login error:", e);
    res.status(500).json({ error: "Sign-in failed. Please try again." });
  }
});

// Google sign-in. The browser signs in with Firebase Authentication and sends
// us the ID token, which we verify with the Admin SDK (uid/email cannot be
// forged). Accounts that have no phone + PIN yet get a short-lived profile
// token and must complete the same phone + PIN step as Apple users.
const signProfileToken = (p: { uid: string; email: string | null; emailVerified: boolean; name: string; picture: string }) =>
  jwt.sign({ purpose: "google_profile", ...p }, JWT_SECRET, { expiresIn: "20m" });

const splitName = (full: string) => {
  const parts = (full || "").trim().split(/\s+/).filter(Boolean);
  return { firstName: parts[0] || "", lastName: parts.slice(1).join(" ") };
};

app.post("/api/auth/google", rateLimit(30, 15 * 60 * 1000), async (req: any, res: any) => {
  const { idToken } = req.body || {};
  if (typeof idToken !== "string" || !idToken) {
    return res.status(400).json({ error: "Missing ID token. Please refresh the page and try again." });
  }
  if (!adminAuth) return res.status(503).json({ error: "Authentication service is not ready" });

  let decoded: any;
  try {
    decoded = await adminAuth.verifyIdToken(idToken);
  } catch (e) {
    return res.status(401).json({ error: "Invalid or expired sign-in token" });
  }
  if (decoded?.firebase?.sign_in_provider !== "google.com") {
    return res.status(401).json({ error: "Unexpected sign-in provider" });
  }

  const uid: string = decoded.uid;
  const email: string | null = typeof decoded.email === "string" ? decoded.email.toLowerCase() : null;
  const emailVerified = decoded.email_verified === true;

  try {
    const userRef = doc(db, "users", uid);
    const userSnap = await getDoc(userRef);
    const existing = userSnap.exists() ? userSnap.data() : null;

    if (existing?.status === "suspended") {
      return res.status(403).json({ error: "Your account has been suspended" });
    }

    if (!existing || !existing.phone || !existing.pin_hash || !normalizePhone(existing.phone)) {
      const name = cleanText(decoded.name || existing?.name, 200);
      const profileToken = signProfileToken({ uid, email, emailVerified, name, picture: cleanUrl(decoded.picture || existing?.picture) });
      const { firstName, lastName } = splitName(name);
      return res.json({
        success: true,
        needsProfile: true,
        profileToken,
        profile: {
          firstName: existing?.firstName || firstName,
          lastName: existing?.lastName || lastName,
          email: email || "",
        },
      });
    }

    // Always refresh identity fields from the verified token
    const updates: any = { last_login: serverTimestamp(), email_verified: emailVerified, auth_provider: "google.com" };
    if (email) updates.email = email;
    await updateDoc(userRef, updates);
    const userData = { ...existing, ...updates };
    await logActivity(uid, email || userData.email || "", userData.name, "login", undefined, "Google orqali kirdi");

    const token = generateToken(uid, "google");
    setAuthCookie(res, token);
    res.json({ success: true, isNew: false, token, user: publicUser(uid, userData, "google") });
  } catch (e: any) {
    console.error("Google auth error:", e);
    res.status(500).json({ error: "Ma'lumotlar bazasiga yozishda xatolik yuz berdi" });
  }
});

// Second step of Google sign-in: name, surname, phone and PIN
app.post("/api/auth/google/complete", rateLimit(20, 15 * 60 * 1000), async (req: any, res: any) => {
  let profile: any;
  try {
    profile = jwt.verify(String(req.body?.profileToken || ""), JWT_SECRET);
    if (profile?.purpose !== "google_profile" || typeof profile.uid !== "string") throw new Error("bad token");
  } catch {
    return res.status(401).json({ error: "Your Google sign-in has expired. Please continue with Google again." });
  }
  const fields = readProfileFields(req.body);
  if ("error" in fields) return res.status(400).json({ error: fields.error });

  try {
    const owner = await findUserByPhone(fields.phone);
    if (owner && owner.id !== profile.uid) {
      return res.status(409).json({ error: PHONE_TAKEN, code: "PHONE_TAKEN" });
    }

    const uid: string = profile.uid;
    const userRef = doc(db, "users", uid);
    const snap = await getDoc(userRef);
    const isNew = !snap.exists();
    const base = isNew ? { id: uid, role: "user", status: "active", created_at: serverTimestamp() } : {};
    if (!isNew && snap.data().status === "suspended") {
      return res.status(403).json({ error: "Your account has been suspended" });
    }

    const updates: any = {
      ...base,
      firstName: fields.firstName,
      lastName: fields.lastName,
      name: `${fields.firstName} ${fields.lastName}`,
      phone: fields.phone,
      email: profile.email || "",
      email_verified: profile.emailVerified === true,
      picture: profile.picture || "",
      pin_hash: await bcrypt.hash(fields.pin, 10),
      pin_failed_attempts: 0,
      pin_lockouts: 0,
      pin_locked_until: 0,
      auth_provider: "google.com",
      last_login: serverTimestamp(),
    };
    await setDoc(userRef, updates, { merge: true });
    const userData = { ...(isNew ? {} : snap.data()), ...updates };

    await logActivity(uid, profile.email || fields.phone, userData.name, "register", undefined, `Google orqali ro'yxatdan o'tdi (${fields.phone})`);
    await sendRegistrationToTelegram({ id: uid, firstName: fields.firstName, lastName: fields.lastName, phone: fields.phone, email: profile.email || "", via: "Google" });

    const token = generateToken(uid, "google");
    setAuthCookie(res, token);
    res.json({ success: true, isNew: true, token, user: publicUser(uid, userData, "google") });
  } catch (e) {
    console.error("Google profile completion error:", e);
    res.status(500).json({ error: "Could not save your details. Please try again." });
  }
});

app.get("/api/auth/me", authenticateToken, async (req: any, res) => {
  try {
    const userSnap = await getDoc(doc(db, "users", req.userId));
    if (!userSnap.exists()) return res.status(401).json({ error: "User not found" });
    const data = userSnap.data();
    if (data.status === "suspended") return res.status(403).json({ error: "Your account has been suspended" });
    res.json(publicUser(req.userId, data, req.authMethod));
  } catch (e: any) {
    console.error("Error in /api/auth/me:", e);
    res.status(500).json({ error: "Server error" });
  }
});

app.post("/api/auth/logout", async (req, res) => {
  const userId = verifyToken(readToken(req));
  if (userId) {
    try {
      const userDoc = await getDoc(doc(db, "users", userId));
      if (userDoc.exists()) {
        const userData = userDoc.data();
        await logActivity(userId, userData.username || userData.email, userData.name, "logout", undefined, "Tizimdan chiqdi");
      }
    } catch (e) {
      // ignore
    }
  }
  clearAuthCookies(res);
  res.json({ success: true });
});

app.post("/api/user/save-article", authenticateToken, async (req: any, res) => {
  const articleId = cleanText(req.body?.articleId, 128);
  if (!articleId) return res.status(400).json({ error: "articleId is required" });

  try {
    const userRef = doc(db, "users", req.userId);
    const userSnap = await getDoc(userRef);
    if (!userSnap.exists()) return res.status(404).json({ error: "User not found" });

    const savedArticles: string[] = Array.isArray(userSnap.data().saved_articles) ? [...userSnap.data().saved_articles] : [];
    const index = savedArticles.indexOf(articleId);
    if (index > -1) {
      savedArticles.splice(index, 1);
    } else {
      if (savedArticles.length >= 500) return res.status(400).json({ error: "Too many saved articles" });
      savedArticles.push(articleId);
    }

    await updateDoc(userRef, { saved_articles: savedArticles });
    res.json({ success: true, saved_articles: savedArticles });
  } catch (e) {
    res.status(500).json({ error: "Failed to save article" });
  }
});

const mapNotification = (d: Snap) => {
  const data = d.data();
  return { id: d.id, ...data, created_at: toIso(data.created_at) };
};
const mapSubmission = (d: Snap) => {
  const data = d.data();
  return { id: d.id, ...data, created_at: toIso(data.created_at), updated_at: toIso(data.updated_at) };
};
const byCreatedDesc = (a: any, b: any) =>
  new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime();

app.get("/api/user/notifications", authenticateToken, async (req: any, res) => {
  try {
    const snap = await getDocs(query(collection(db, "notifications"), where("userId", "==", req.userId)));
    res.json(snap.docs.map(mapNotification).sort(byCreatedDesc));
  } catch (e) {
    res.status(500).json({ error: "Failed to fetch notifications" });
  }
});

app.post("/api/notifications/:id/dismiss", authenticateToken, async (req: any, res) => {
  try {
    const notifRef = doc(db, "notifications", req.params.id);
    const notifSnap = await getDoc(notifRef);
    if (!notifSnap.exists() || notifSnap.data().userId !== req.userId) {
      return res.status(403).json({ error: "Unauthorized" });
    }
    await deleteDoc(notifRef);
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: "Failed to dismiss notification" });
  }
});

app.get("/api/user/saved-articles", authenticateToken, async (req: any, res) => {
  try {
    const userSnap = await getDoc(doc(db, "users", req.userId));
    if (!userSnap.exists()) return res.status(404).json({ error: "User not found" });

    const savedIds: string[] = userSnap.data().saved_articles || [];
    if (savedIds.length === 0) return res.json([]);

    const snaps = await Promise.all(savedIds.map(id => getDoc(doc(db, "content", id)).catch(() => null)));
    const savedArticles = snaps
      .filter((s): s is Snap => !!s && s.exists())
      .map(s => {
        const { body_uz, body_ru, body_en, ...rest } = s.data();
        return { id: s.id, ...rest, created_at: toIso(rest.created_at) };
      });
    res.json(savedArticles);
  } catch (e) {
    res.status(500).json({ error: "Failed to fetch saved articles" });
  }
});

// Submissions Endpoints
app.post("/api/submissions", authenticateToken, rateLimit(10, 60 * 60 * 1000), async (req: any, res: any) => {
  try {
    const b = req.body || {};
    const title_uz = cleanText(b.title_uz, 300);
    const body_uz = cleanText(b.body_uz, 50000);
    if (!title_uz || !body_uz) {
      return res.status(400).json({ error: "Title and body are required" });
    }
    if ((b.image_url && !isHttpUrl(b.image_url)) || (b.video_url && !isHttpUrl(b.video_url))) {
      return res.status(400).json({ error: "Image and video links must start with http:// or https://" });
    }

    const userDoc = await getDoc(doc(db, "users", req.userId));
    if (!userDoc.exists()) return res.status(404).json({ error: "User not found" });
    const userData = userDoc.data();
    if (userData.status === "suspended") return res.status(403).json({ error: "Your account has been suspended" });

    const submissionData = {
      userId: req.userId,
      userName: userData.name || userData.username || "Foydalanuvchi",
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
      status: 'pending',
      created_at: serverTimestamp(),
      updated_at: serverTimestamp()
    };

    const docRef = await addDoc(collection(db, "submissions"), submissionData);
    await logActivity(req.userId, userData.email || userData.username, userData.name, "submit_article", docRef.id, "Maqola yubordi", title_uz);
    res.json({ success: true, id: docRef.id });
  } catch (error: any) {
    console.error("Submission error:", error);
    res.status(500).json({ error: "Failed to submit article" });
  }
});

app.get("/api/user/submissions", authenticateToken, async (req: any, res: any) => {
  try {
    const snap = await getDocs(query(collection(db, "submissions"), where("userId", "==", req.userId)));
    res.json(snap.docs.map(mapSubmission).sort(byCreatedDesc));
  } catch (error: any) {
    res.status(500).json({ error: "Failed to fetch submissions" });
  }
});

// Batched helper to create one notification per user without awaiting them one by one
const notifyUsers = async (userIds: string[], payload: (userId: string) => any) => {
  const CHUNK = 100;
  for (let i = 0; i < userIds.length; i += CHUNK) {
    await Promise.all(
      userIds.slice(i, i + CHUNK).map(uid => addDoc(collection(db, "notifications"), payload(uid)).catch(e => console.error("notify failed", e)))
    );
  }
};

app.get("/api/admin/submissions", requireAdmin, async (req, res) => {
  try {
    const snap = await getDocs(collection(db, "submissions"));
    res.json(snap.docs.map(mapSubmission).sort(byCreatedDesc));
  } catch (e) {
    res.status(500).json({ error: "Failed to fetch submissions" });
  }
});

app.patch("/api/admin/submissions/:id", requireAdmin, async (req: any, res: any) => {
  try {
    const { id } = req.params;
    const { status } = req.body || {};
    const admin_feedback = cleanText(req.body?.admin_feedback, 2000);
    if (!["accepted", "rejected", "pending"].includes(status)) {
      return res.status(400).json({ error: "Invalid status" });
    }

    const subRef = doc(db, "submissions", id);
    const subSnap = await getDoc(subRef);
    if (!subSnap.exists()) return res.status(404).json({ error: "Submission not found" });
    const subData = subSnap.data();

    await updateDoc(subRef, { status, admin_feedback, updated_at: serverTimestamp() });

    if (status === 'accepted') {
      // Avoid publishing the same submission twice
      const existing = await getDocs(query(collection(db, "content"), where("submissionId", "==", id)));
      if (existing.empty) {
        await addDoc(collection(db, "content"), {
          type: 'article',
          category: subData.category,
          title_uz: subData.title_uz,
          title_ru: subData.title_ru,
          title_en: subData.title_en,
          excerpt_uz: subData.excerpt_uz,
          excerpt_ru: subData.excerpt_ru,
          excerpt_en: subData.excerpt_en,
          body_uz: subData.body_uz,
          body_ru: subData.body_ru,
          body_en: subData.body_en,
          author: subData.userName,
          image_url: cleanUrl(subData.image_url),
          video_url: cleanUrl(subData.video_url),
          created_at: serverTimestamp(),
          is_admin_added: false,
          submitted_by: subData.userId,
          submissionId: id
        });
      }
    }

    if (status !== "pending") {
      await addDoc(collection(db, "notifications"), {
        userId: subData.userId,
        message: status === 'accepted'
          ? `Tabriklaymiz! Sizning "${subData.title_uz}" maqolangiz qabul qilindi va saytga joylashtirildi.`
          : `Afsuski, sizning "${subData.title_uz}" maqolangiz qabul qilinmadi. ${admin_feedback ? 'Sabab: ' + admin_feedback : ''}`,
        contentId: id,
        type: "submission_status",
        read: false,
        created_at: serverTimestamp()
      });
    }

    res.json({ success: true });
  } catch (error: any) {
    console.error("Update submission error:", error);
    res.status(500).json({ error: "Failed to update submission" });
  }
});

app.delete("/api/admin/submissions/:id", requireAdmin, async (req: any, res: any) => {
  try {
    const { id } = req.params;
    const contentSnap = await getDocs(query(collection(db, "content"), where("submissionId", "==", id)));
    for (const docSnap of contentSnap.docs) {
      await deleteDoc(doc(db, "content", docSnap.id));
    }
    await deleteDoc(doc(db, "submissions", id));
    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ error: "Failed to delete submission" });
  }
});

// Admin User Management
app.get("/api/admin/users", requireAdmin, async (req, res) => {
  try {
    const usersSnap = await getDocs(collection(db, "users"));
    res.json(usersSnap.docs.map(d => publicUser(d.id, d.data(), "google")).sort(byCreatedDesc));
  } catch (error) {
    res.status(500).json({ error: "Failed to fetch users" });
  }
});

app.patch("/api/admin/users/:id", requireAdmin, async (req, res) => {
  // Only a small set of fields may be changed; admin rights come from the email whitelist.
  const updates: any = {};
  if (req.body?.status === "active" || req.body?.status === "suspended") updates.status = req.body.status;
  if (typeof req.body?.name === "string") updates.name = cleanText(req.body.name, 200);
  if (Object.keys(updates).length === 0) return res.status(400).json({ error: "Nothing to update" });
  try {
    await updateDoc(doc(db, "users", req.params.id), updates);
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: "Update failed" });
  }
});

app.delete("/api/admin/users/:id", requireAdmin, async (req: any, res) => {
  if (req.params.id === req.userId) return res.status(400).json({ error: "You cannot delete your own account" });
  try {
    await deleteDoc(doc(db, "users", req.params.id));
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: "Delete failed" });
  }
});

app.get("/api/admin/activity", requireAdmin, async (req, res) => {
  try {
    let snap;
    try {
      snap = await getDocs(query(collection(db, "activity"), orderBy("timestamp", "desc"), limit(200)));
    } catch {
      snap = await getDocs(collection(db, "activity"));
    }
    const logs = snap.docs
      .map(d => ({ id: d.id, ...d.data(), timestamp: toIso(d.data().timestamp) }))
      .sort((a: any, b: any) => new Date(b.timestamp || 0).getTime() - new Date(a.timestamp || 0).getTime())
      .slice(0, 200);
    res.json(logs);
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
    await addDoc(collection(db, "notifications"), {
      userId,
      message,
      type: "admin_message",
      read: false,
      created_at: serverTimestamp()
    });
    await addDoc(collection(db, "messages"), {
      to: userId,
      to_name: userName || "Foydalanuvchi",
      message,
      sent_at: serverTimestamp()
    });
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: "Failed to send message" });
  }
});

app.get("/api/admin/messages", requireAdmin, async (req, res) => {
  try {
    const snap = await getDocs(collection(db, "messages"));
    const messages = snap.docs
      .map(d => ({ id: d.id, ...d.data(), sent_at: toIso(d.data().sent_at) }))
      .sort((a: any, b: any) => new Date(b.sent_at || 0).getTime() - new Date(a.sent_at || 0).getTime());
    res.json(messages);
  } catch (e) {
    res.status(500).json({ error: "Failed to fetch messages" });
  }
});

app.get("/api/admin/content", requireAdmin, async (req, res) => {
  try {
    const snap = await getDocs(collection(db, "content"));
    res.json(snap.docs.map(d => ({ id: d.id, ...d.data(), created_at: toIso(d.data().created_at) })).sort(byCreatedDesc));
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

    const contentData = {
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
      created_at: serverTimestamp()
    };
    const docRef = await addDoc(collection(db, "content"), contentData);

    // Notify all users about new content
    const usersSnap = await getDocs(collection(db, "users"));
    const title = title_uz || title_en || title_ru;
    await notifyUsers(usersSnap.docs.map(d => d.id), userId => ({
      userId,
      message: `Yangi maqola: ${title}`,
      contentId: docRef.id,
      type: "new_content",
      read: false,
      created_at: serverTimestamp()
    }));

    res.json({ success: true, id: docRef.id });
  } catch (e) {
    console.error("Add content error:", e);
    res.status(500).json({ error: "Failed to add content" });
  }
});

app.post("/api/newsletter/subscribe", rateLimit(10, 60 * 60 * 1000), async (req, res) => {
  const email = cleanText(req.body?.email, 254).toLowerCase();
  if (!email || !EMAIL_RE.test(email)) return res.status(400).json({ error: "A valid email is required" });

  try {
    const existing = await getDocs(query(collection(db, "newsletter"), where("email", "==", email)));
    if (existing.empty) {
      await addDoc(collection(db, "newsletter"), { email, subscribed_at: serverTimestamp() });
    }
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
    const docRef = await addDoc(collection(db, "messages"), {
      to: "admin",
      to_name: `${fullName} <${email}>`,
      from_name: fullName,
      from_email: email,
      message,
      sent_at: serverTimestamp(),
      type: "user_inquiry"
    });
    res.json({ success: true, id: docRef.id });
  } catch (e) {
    console.error("Error saving message:", e);
    res.status(500).json({ error: "Failed to send message" });
  }
});

app.get("/api/admin/newsletter", requireAdmin, async (req, res) => {
  try {
    const snap = await getDocs(collection(db, "newsletter"));
    res.json(snap.docs.map(d => ({ id: d.id, ...d.data(), subscribed_at: toIso(d.data().subscribed_at) })));
  } catch (e) {
    res.status(500).json({ error: "Failed to fetch subscribers" });
  }
});

app.delete("/api/admin/content/:id", requireAdmin, async (req, res) => {
  try {
    await deleteDoc(doc(db, "content", req.params.id));
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: "Failed to delete content" });
  }
});

app.post("/api/admin/logout", (req, res) => {
  clearAuthCookies(res);
  res.json({ success: true });
});

app.post("/api/admin/seed", requireAdmin, async (req, res) => {
  try {
    await seedContent();
    res.json({ success: true, message: "Content seeded successfully" });
  } catch (e: any) {
    res.status(500).json({ error: "Seeding failed" });
  }
});

// Content Routes
const publicContent = (d: Snap, includeBody: boolean) => {
  const data = d.data();
  if (!includeBody) {
    const { body_uz, body_ru, body_en, ...rest } = data;
    return { ...rest, id: d.id, created_at: toIso(rest.created_at) };
  }
  return { ...data, id: d.id, created_at: toIso(data.created_at) };
};

app.get("/api/content", async (req, res) => {
  const { type, category } = req.query;
  try {
    const snapshot = await getDocs(collection(db, "content"));
    let items: any[] = snapshot.docs.map(d => publicContent(d, false));
    if (typeof type === "string" && type) items = items.filter(i => i.type === type);
    if (typeof category === "string" && category) items = items.filter(i => i.category === category);
    res.json(items.sort(byCreatedDesc));
  } catch (e: any) {
    console.error("Failed to fetch content error:", e);
    res.status(500).json({ error: "Failed to fetch content" });
  }
});

app.get("/api/search", async (req, res) => {
  const { q } = req.query;
  if (!q || typeof q !== "string" || q.trim().length < 2) return res.json([]);

  try {
    const snapshot = await getDocs(collection(db, "content"));
    const normalize = (str: string | null | undefined) =>
      (str || "").replace(/['ʻ’`]/g, "'").toLowerCase();
    const needle = normalize(q.trim().slice(0, 100));

    const results = snapshot.docs.filter(d => {
      const i = d.data();
      return [i.title_uz, i.title_en, i.title_ru, i.excerpt_uz, i.excerpt_en, i.excerpt_ru, i.body_uz, i.body_en, i.body_ru]
        .some(field => normalize(field).includes(needle));
    }).map(d => publicContent(d, false)).slice(0, 50);

    res.json(results);
  } catch (e: any) {
    console.error("Search failed:", e);
    res.status(500).json({ error: "Search failed" });
  }
});

app.get("/api/content/:id", async (req, res) => {
  try {
    const itemSnap = await getDoc(doc(db, "content", req.params.id));
    if (!itemSnap.exists()) return res.status(404).json({ error: "Not found" });
    res.json(publicContent(itemSnap, true));
  } catch (e: any) {
    console.error("Failed to fetch content detail:", e);
    res.status(500).json({ error: "Server error" });
  }
});

// Unknown API routes should return JSON 404 instead of the SPA HTML
app.use("/api", (req, res) => {
  res.status(404).json({ error: "Not found" });
});

// Pictures the seeded articles used before the image refresh. A seeded article
// that still shows one of these is moved to its new picture; an image an admin
// chose is never touched.
const LEGACY_SEED_IMAGES: Record<string, string> = {
  "art-1": "https://images.unsplash.com/photo-1529107386315-e1a2ed48a620?auto=format&fit=crop&q=80&w=1200&h=800",
  "art-2": "https://images.unsplash.com/photo-1451187580459-43490279c0fa?auto=format&fit=crop&q=80&w=1200&h=800",
  "art-3": "https://images.unsplash.com/photo-1454165804606-c3d57bc86b40?auto=format&fit=crop&q=80&w=1200&h=800",
  "art-4": "https://images.unsplash.com/photo-1475721027785-f74eccf877e2?auto=format&fit=crop&q=80&w=1200&h=800",
  "art-5": "https://images.unsplash.com/photo-1461360370896-922624d12aa1?auto=format&fit=crop&q=80&w=1200&h=800",
  "art-6": "https://images.unsplash.com/photo-1541872703-74c5e44368f9?auto=format&fit=crop&q=80&w=1200&h=800",
  "art-7": "https://images.unsplash.com/photo-1517486808906-6ca8b3f04846?auto=format&fit=crop&q=80&w=1200&h=800",
  "art-8": "https://images.unsplash.com/photo-1470071459604-3b5ec3a7fe05?auto=format&fit=crop&q=80&w=1200&h=800",
  "art-9": "https://images.unsplash.com/photo-1526374965328-7f61d4dc18c5?auto=format&fit=crop&q=80&w=1200&h=800",
  "art-10": "https://images.unsplash.com/photo-1504711434969-e33886168f5c?auto=format&fit=crop&q=80&w=1200&h=800",
};

async function seedContent() {
  await initializeFirebase();
  if (!db) {
    console.warn("Skipping seedContent: db not initialized");
    return;
  }
  try {
    const initialContent = [
      {
        id: "art-1",
        type: "article",
        category: "uzbekistan",
        title_uz: "O'zbekistonning yangi iqtisodiy strategiyasi: Tahlil",
        title_ru: "Новая экономическая стратегия Узбекистана: Анализ",
        title_en: "Uzbekistan's New Economic Strategy: An Analysis",
        excerpt_uz: "O'zbekiston iqtisodiyotini modernizatsiya qilish yo'lidagi asosiy qadamlar va kutilayotgan natijalar haqida batafsil tahlil.",
        excerpt_ru: "Подробный анализ основных шагов по модернизации экономики Узбекистана и ожидаемых результатов.",
        excerpt_en: "A detailed analysis of the key steps towards modernizing Uzbekistan's economy and the expected results.",
        body_uz: "O'zbekiston iqtisodiyoti so'nggi yillarda jadal rivojlanish bosqichiga kirdi. Yangi strategiya doirasida xususiylashtirish jarayonlari, xorijiy investitsiyalarni jalb qilish va eksport salohiyatini oshirishga alohida e'tibor qaratilmoqda. Tahlillarga ko'ra, xususiy sektor ulushi yalpi ichki mahsulotda 75 foizga yetishi kutilmoqda. Bu esa ishsizlik darajasini kamaytirish va aholi farovonligini oshirish imkonini beradi.",
        body_ru: "Экономика Узбекистана в последние годы вступила в фазу интенсивного развития. В рамках новой стратегии особое внимание уделяется процессам приватизации, привлечению иностранных инвестиций и повышению экспортного потенциала. Согласно анализу, доля частного сектора в ВВП достигнет 75%. Это позволит существенно снизить уровень безработицы.",
        body_en: "Uzbekistan's economy has entered a phase of rapid development in recent years. Within the framework of the new strategy, special attention is paid to privatization processes, attracting foreign investment and increasing export potential. According to analyses, the private sector's share in GDP is expected to reach 75%, allowing reduction of unemployment and rise of welfare.",
        author: "Tahqiq Tahlilchisi",
        image_url: "https://images.unsplash.com/photo-1494412574643-ff11b0a5c1c3?auto=format&fit=crop&q=80&w=1600",
        is_admin_added: true
      },
      {
        id: "art-2",
        type: "article",
        category: "uzbekistan",
        title_uz: "O'zbekiston raqamli suvereniteti va elektron hukumat taraqqiyoti",
        title_ru: "Цифровой суверенитет Узбекистана и развитие электронного правительства",
        title_en: "Uzbekistan's Digital Sovereignty and E-Government Developments",
        excerpt_uz: "Mamlakatning raqamli infratuzilmasini himoya qilish, kiber-xavfsizlik va davlat xizmatlarini raqamlashtirish tahlili.",
        excerpt_ru: "Анализ защиты цифровой инфраструктуры страны, кибербезопасности и цифровизации государственных услуг.",
        excerpt_en: "Protection of national digital infrastructure, cyber security, and an analysis of public services digitization.",
        body_uz: "Raqamli texnologiyalar davlat boshqaruvining samaradorligini oshirishda eng muhim qurol hisoblanadi. O'zbekiston kiber-xavfsizlikni kuchaytirish, milliy ma'lumotlar bazalarini himoyalash va aholiga ko'rsatiladigan elektron xizmatlarni soddalashtirish orqali o'z raqamli suverenitetini mustahkamlamoqda. Birgina My.gov.uz portali orqali ko'rsatilayotgan xizmatlar soni 500 dan oshdi.",
        body_ru: "Цифровые технологии — важнейший инструмент повышения эффективности государственного управления. Узбекистан укрепляет свой цифровой суверенитет, усиливая кибербезопасность, защищая национальные базы данных и упрощая электронные услуги. Количество услуг через My.gov.uz уже превысило 500.",
        body_en: "Digital technologies are the most crucial instrument for improving state management efficiency. Uzbekistan is strengthening its digital sovereignty by reinforcing cybersecurity, protecting national databases, and simplifying electronic service delivery. The number of services provided via My.gov.uz has already exceeded 500.",
        author: "Prof. Dilshodbek Karimov",
        image_url: "https://images.unsplash.com/photo-1451187580459-43490279c0fa?auto=format&fit=crop&q=80&w=1600",
        is_admin_added: true
      },
      {
        id: "art-3",
        type: "article",
        category: "global",
        title_uz: "Markaziy Osiyoning yangi geosiyosiy muvozanati",
        title_ru: "Новый геополитический баланс Центральной Азии",
        title_en: "Central Asia's New Geopolitical Equilibrium",
        excerpt_uz: "Mintaqadagi ko'p tomonlama tashqi siyosat va global kuchlar o'rtasidagi hamkorlik istiqbollari.",
        excerpt_ru: "Многовекторная внешняя политика в регионе и перспективы сотрудничества между мировыми державами.",
        excerpt_en: "Multivector foreign policies in the region and cooperative outlooks amidst global powers.",
        body_uz: "Bugungi kunda Markaziy Osiyo xalqaro munosabatlarning muhim chorrahasiga aylandi. Mintaqa davlatlari o'rtasidagi integratsiya jarayonlari tashqi siyosatda yangi sahifani ochib bermoqda. Ko'p tomonlama balanslangan munosabatlar mintaqa barqarorligining asosi hisoblanadi. Shimol, janub, sharq va g'arb o'rtasidagi multimodal transport koridorlari mintaqa ahamiyatini yanada oshiradi.",
        body_ru: "Центральная Азия сегодня находится на перекрестке международных интересов. Процессы интеграции открывают новые возможности во внешней политике. Сбалансированный многовекторный диалог способствует устойчивости региона со всеми мировыми центрами силы.",
        body_en: "Today, Central Asia has become an important junction in international relations. Integration processes between the region's nations are opening a new chapter in foreign policy. A multivector balanced relationship serves as the core foundation for regional stability with global trade routes.",
        author: "Farhod Ergashev",
        image_url: "https://images.unsplash.com/photo-1524661135-423995f22d0b?auto=format&fit=crop&q=80&w=1600",
        is_admin_added: true
      },
      {
        id: "art-4",
        type: "article",
        category: "speech",
        title_uz: "Millat taqdirini o'zgartirgan nutqlar diskurs-tahlili",
        title_ru: "Дискурс-анализ речей, изменивших судьбу наций",
        title_en: "Speeches That Shaped Nations: A Discourse Analysis",
        excerpt_uz: "Tarixiy va zamonaviy chiqishlar ortidagi ritorik uslublar, manipulyativ texnikalar va strategiyalar tahlili.",
        excerpt_ru: "Анализ риторических методов, манипулятивных приемов и стратегий исторических и современных выступлений.",
        excerpt_en: "Analysis of rhetorical devices, persuasive techniques, and communication strategies behind historic and modern speeches.",
        body_uz: "Nutq — bu shunchaki so'zlar yig'indisi emas, u siyosiy iroda va g'oyaviy quroldir. Mazkur tahlilda davlat rahbarlarining muhim nutqlaridagi yashirin ma'nolar, ritorik savollar va tinglovchini ishontirish uslublari batafsil tekshiriladi. Siyosiy diskurs o'zgarishi natijasida ijtimoiy ongda yuz beradigan transformatsiyalar tadqiq etiladi.",
        body_ru: "Речь — это не просто набор слов, а инструмент политической воли. В данном анализе подробно исследуются скрытые смыслы, риторические вопросы и способы убеждения аудитории лидерами государств. Раскрываются лингвистические приемы формирования общественного мнения.",
        body_en: "A speech is not merely a collection of words; it is a political will and an ideological instrument. In this research, hidden meanings, rhetorical questions, and audience persuasion methodologies of key public speeches are thoroughly examined.",
        author: "Dildora Tojiyeva",
        image_url: "https://images.unsplash.com/photo-1475721027785-f74eccf877e2?auto=format&fit=crop&q=80&w=1600",
        is_admin_added: true
      },
      {
        id: "art-5",
        type: "article",
        category: "historical",
        title_uz: "Buyuk Ipak yo'li merosi: Siyosiy va madaniy diplomatiya darslari",
        title_ru: "Наследие Великого шелкового пути: Уроки политической и культурной дипломатии",
        title_en: "The Silk Road Legacy: Lessons in Political & Cultural Diplomacy",
        excerpt_uz: "Tarixiy savdo aloqalarining zamonaviy geo-iqtisodiy tashabbuslar va mintaqaviy hamkorlikka ta'siri.",
        excerpt_ru: "Влияние исторических торговых связей на современные геоэкономические инициативы и региональное сотрудничество.",
        excerpt_en: "The impact of historic trade routes on modern geo-economic initiatives and regional collaboration.",
        body_uz: "Buyuk Ipak yo'li faqatgina savdo yo'li emas, balki g'oyalar, dinlar va madaniy diplomatik aloqalar almashinuv o'chog'i edi. Bugungi kunda ushbu meros yangi iqtisodiy koridorlar doirasida qayta tiklanmoqda. Tarixiy aloqalar, o'zaro ishonch va do'stlik madaniyati mintaqaviy tinchlikning poydevori sifatida xizmat qiladi.",
        body_ru: "Великий шелковый путь был не только торговым маршрутом, но и колыбелью обмена идеями, религиями и культурами. Сегодня это наследие возрождается в рамках новых экономических коридоров. Уроки прошлого помогают выстраивать долгосрочное взаимовыгодное партнерство.",
        body_en: "The Great Silk Road was not only a trading route but a crucible for ideas, cultures, and diplomatic exchanges. Today, this legacy is revived in modern economic corridors. Historical interactions teach the values of mutual trust and cultural understanding.",
        author: "Tarix fanlari doktori Jasur Alimov",
        image_url: "https://images.unsplash.com/photo-1547234935-80c7145ec969?auto=format&fit=crop&q=80&w=1600",
        is_admin_added: true
      },
      {
        id: "art-6",
        type: "article",
        category: "opinion",
        title_uz: "Globallashuv va milliy o'zlikni anglash masalalari",
        title_ru: "Глобализация и вопросы национального самосознания",
        title_en: "Globalization and National Identity Dynamics",
        excerpt_uz: "Zamonaviy madaniyatlar to'qnashuvi davrida milliy urf-odatlar va qadriyatlarni asrab qolish haqida mustaqil nuqtai nazar.",
        excerpt_ru: "Независимый взгляд на сохранение национальных традиций и ценностей в эпоху столкновения современных культур.",
        excerpt_en: "An independent opinion on conserving national traditions, linguistic features, and values during modern cultural friction.",
        body_uz: "Globallashuv jarayonlari bizga cheksiz ma'lumot va imkoniyatlar berdi, lekin shu bilan birga milliy o'zlikni yo'qotish xavfini ham tug'dirdi. Milliy til, madaniyat va mafkurani tarbiyalash va yoshlar ongiga to'g'ri singdirish - kelajak asr barqarorligi uchun muhim vazifadir.",
        body_ru: "Процессы глобализации принесли бесконечный поток информации, но также создали риски для культурной уникальности. Национальные ценности, родной язык и историческая память служат главными щитами общества.",
        body_en: "Globalizing streams open unlimited horizons, yet trigger risks of identity erosion. Safeguarding our national heritage, mother tongue, and fundamental values constitutes the supreme goal for successive generations.",
        author: "Nodira Mansurova",
        image_url: "https://images.unsplash.com/photo-1589519160732-57fc498494f8?auto=format&fit=crop&q=80&w=1600",
        is_admin_added: true
      },
      {
        id: "art-7",
        type: "article",
        category: "speech",
        title_uz: "Siyosiy ritorika va xalqaro maydondagi imij tahlili",
        title_ru: "Политическая риторика и анализ международного имиджа",
        title_en: "Political Rhetoric and International Image Analysis",
        excerpt_uz: "Xalqaro sammitlarda davlat rahbarlari nutqlarining lingvistik tahlili va uning milliy imijga ta'siri.",
        excerpt_ru: "Лингвистический анализ ключевых речей на международных саммитах и его влияние на суверенный имидж.",
        excerpt_en: "Linguistic and semantic breakdown of principal speeches at international summits and their influence on country image.",
        body_uz: "Sammitlardagi har bir so'z, metafora va imo-ishoralar puxta rejalashtiriladi. Tashqi siyosatda samarali ritorika millatning ijobiy brendini shakllantirishda bevosita rol o'ynaydi. Nutqlarda pragmatik yondashuv o'ta muhim ahamiyatga ega.",
        body_ru: "Каждое слово, метафора и жест на саммитах тщательно планируются. Эффективная внешнеполитическая риторика напрямую влияет на инвестиционную привлекательность и доверие со стороны глобального сообщества.",
        body_en: "Every metaphor, word choice, and gesture at high-level summits is thoroughly framed. Expressive and clear diplomatic rhetoric plays an immediate role in defining a positive state reputation and soft power globally.",
        author: "Dildora Tojiyeva",
        image_url: "https://images.unsplash.com/photo-1524178232363-1fb2b075b655?auto=format&fit=crop&q=80&w=1600",
        is_admin_added: true
      },
      {
        id: "art-8",
        type: "article",
        category: "global",
        title_uz: "Markaziy Osiyoda suv diplomatiyasi va ekologik hamkorlik",
        title_ru: "Водная дипломатия и экологическое сотрудничество в Центральной Азии",
        title_en: "Water Diplomacy and Ecological Cooperation in Central Asia",
        excerpt_uz: "Amudaryo va Sirdaryo havzalarida suv resurslaridan oqilona foydalanish bo'yicha hamkorlik istiqbollari tahlili.",
        excerpt_ru: "Анализ перспектив совместного использования трансграничных водных ресурсов Амударьи и Сырдарьи.",
        excerpt_en: "An operational focus on water distribution and green diplomacy in Amu Darya and Syr Darya basins.",
        body_uz: "Suv resurslari tansqiligi Markaziy Osiyo uchun eng dolzarb ekologik va geosiyosiy masalalardan biridir. Birgalikda integratsiyalashgan suv menejmenti va yashil energetika loyihalarini tatbiq etish mintaqa davlatlarining mustahkam birdamligini talab qiladi.",
        body_ru: "Дефицит пресной воды становится ключевым вызовом для нашего региона. Интегрированное управление ресурсами и внедрение водосберегающих технологий требуют коллективной стратегии и экологической солидарности.",
        body_en: "Freshwater deficit constitutes a crucial ecological and geopolitical challenge for Central Asia. Transboundary integrated water management and collaborative green projects are foundational for long-term regional security.",
        author: "Farhod Ergashev",
        image_url: "https://images.unsplash.com/photo-1501785888041-af3ef285b470?auto=format&fit=crop&q=80&w=1600",
        is_admin_added: true
      },
      {
        id: "art-9",
        type: "article",
        category: "uzbekistan",
        title_uz: "Davlat boshqaruvida sun'iy intellekt: Istiqbollar va tavakkalchiliklar",
        title_ru: "Искусственный интеллект в госуправлении: Перспективы и риски",
        title_en: "AI in Public Governance: Prospects and Systemic Risks",
        excerpt_uz: "O'zbekiston davlat xizmatlarini raqamlashtirishda sun'iy intellekt modellarini tatbiq etish bo'yicha tahliliy tahrir.",
        excerpt_ru: "Аналитическое обозрение внедрения искусственного интеллекта в госслужбы и системы принятия решений.",
        excerpt_en: "A strategic overview of machine learning and large language models integration in public utility and decision workflows.",
        body_uz: "Sun'iy intellekt davlat xizmatlari sifatini oshiradi, korrupsiyani cheklaydi va tezkor qarorlar qabul qilishga ko'maklashadi. Ammo ma'lumotlar xavfsizligi, kibertahdidlar va texnik xatolardan himoyalanish eng muhim shartlardan qolmoqda.",
        body_ru: "Алгоритмы ИИ способны оптимизировать госуслуги и искоренять коррупционные риски. При этом на передний план выходят вопросы защиты персональных данных граждан и построение устойчивых систем кибербезопасности.",
        body_en: "AI and automation streamline administrative services and mitigate human bias. However, establishing comprehensive cyberguards, strict ethical boundaries, and privacy protection laws remains highly mandatory.",
        author: "Prof. Dilshodbek Karimov",
        image_url: "https://images.unsplash.com/photo-1677442136019-21780ecad995?auto=format&fit=crop&q=80&w=1600",
        is_admin_added: true
      },
      {
        id: "art-10",
        type: "article",
        category: "opinion",
        title_uz: "OAV bevosita jamoatchilik nazorati va ochiqlik kafolati sifatida",
        title_ru: "СМИ как инструмент общественного контроля и гарантия открытости",
        title_en: "Media as a Direct Mirror of Public Control and Transparency",
        excerpt_uz: "OAVning jamiyat hayotidagi o'rni, so'z erkinligi, muammolarni xolis yoritish va davlat organlari mas'uliyati.",
        excerpt_ru: "Роль прессы в современном обществе, свобода выражения мнений и подотчетность государственных органов.",
        excerpt_en: "Exploring journalism's duty, freedom of press, objective problem reporting, and executive responsiveness.",
        body_uz: "Erkin va mustaqil jamoatchilik nazorati rivojlangan davlat qurishning fundamental ustunidir. OAV jamiyatdagi tizimli muammolarni jasorat bilan ko'tarib chiqishi islohotlarning barqaror va samarali bo'lishiga zamin yaratadi.",
        body_ru: "Независимая пресса — фундамент демократического государства. Освещение острых социальных и экономических вопросов средствами массовой информации помогает вовремя реагировать на запросы граждан.",
        body_en: "A free and robust public media landscape defines a resilient democratic society. Exposing systematic errors and citizen complaints through media channels serves as a vital feedback loop for structural modernizations.",
        author: "Nodira Mansurova",
        image_url: "https://images.unsplash.com/photo-1523995462485-3d171b5c8fa9?auto=format&fit=crop&q=80&w=1600",
        is_admin_added: true
      }
    ];

    console.log("Checking and seeding items as needed...");
    for (const item of initialContent) {
      const itemDoc = doc(db, "content", item.id);
      // Only create missing articles. Overwriting on every server start used to
      // reset publication dates and wipe admin edits.
      const existing = await getDoc(itemDoc);
      if (existing.exists()) {
        const current = existing.data()?.image_url;
        if (current && current === LEGACY_SEED_IMAGES[item.id] && item.image_url !== current) {
          await updateDoc(itemDoc, { image_url: item.image_url });
          console.log(`Refreshed image of seeded article: ${item.id}`);
        }
        continue;
      }
      console.log(`Seeding missing article: ${item.id}`);
      await setDoc(itemDoc, {
        ...item,
        created_at: serverTimestamp()
      });
    }
    console.log("Seeding process completed.");
  } catch (e) {
    console.error("Failed to seed content", e);
  }
}

async function startServer() {
  // Seeding occurs in the background to not block app.listen()
  if (process.env.VERCEL !== "1") {
    seedContent().catch(err => console.error("Initial seeding failed:", err));
  }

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
    // Only serve static files manually if NOT on Vercel
    // Vercel handles static file serving and SPA fallback automatically via vercel.json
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
