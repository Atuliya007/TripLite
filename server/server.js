
require("dotenv").config();

const express = require("express");
const mongoose = require("mongoose");
const path = require("path");
const fs = require("fs/promises");
const crypto = require("crypto");
const multer = require("multer");
const session = require("express-session");
const { MongoStore } = require("connect-mongo");
const bcrypt = require("bcryptjs");
const { rateLimit } = require("express-rate-limit");
const Trip = require("./models/trip");
const User = require("./models/user");
const PackingItem = require("./models/packing-item");
const Expense = require("./models/expense");
const Invitation = require("./models/invitation");
const SavedDestination = require("./models/saved-destination");
const uploadDirectory = path.join(__dirname, "..", "uploads");
const profileUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024, files: 1, fields: 4, parts: 5 },
});

function detectImage(buffer) {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return { extension: "jpg", contentType: "image/jpeg" };
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { extension: "png", contentType: "image/png" };
  if (buffer.length >= 12 && buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP") return { extension: "webp", contentType: "image/webp" };
  if (buffer.length >= 6 && ["GIF87a", "GIF89a"].includes(buffer.toString("ascii", 0, 6))) return { extension: "gif", contentType: "image/gif" };
  return null;
}

const app = express();
app.disable("x-powered-by");
const proxyHops = Number(process.env.TRUST_PROXY_HOPS || 0);
if (Number.isInteger(proxyHops) && proxyHops > 0) {
  app.set("trust proxy", proxyHops);
}
const PORT = process.env.PORT || 3000;
const weatherCache = new Map();

const RETRYABLE_STATUS_CODES = new Set([502, 503, 504]);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function fetchWithRetry(url, options = {}, { timeoutMs = 12000, attempts = 3, retryStatuses = RETRYABLE_STATUS_CODES } = {}) {
  let lastError;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      const response = await fetch(url, {
        ...options,
        signal: AbortSignal.timeout(timeoutMs),
        headers: { "User-Agent": "TripLite travel planner", ...(options.headers || {}) },
      });
      if (response.ok) return response;
      const error = new Error(`Provider returned HTTP ${response.status}`);
      error.status = response.status;
      if (!retryStatuses.has(response.status) || attempt === attempts - 1) throw error;
      lastError = error;
    } catch (error) {
      lastError = error;
      const retryableNetworkError = error.name === "AbortError" || error.name === "TimeoutError" ||
        error.name === "TypeError" || error.code === "ECONNRESET" || error.code === "ETIMEDOUT";
      const retryableStatus = retryStatuses.has(error.status);
      if ((!retryableNetworkError && !retryableStatus) || attempt === attempts - 1) throw error;
    }
    await sleep(350 * (2 ** attempt));
  }
  throw lastError || new Error("Provider request failed.");
}

async function cachedJson(key, url, ttlMs = 30 * 60 * 1000) {
  const cached = weatherCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.value;
  const response = await fetchWithRetry(url, {}, { timeoutMs: 12000, attempts: 3 });
  const value = await response.json();
  if (weatherCache.size > 300) weatherCache.clear();
  weatherCache.set(key, { value, expiresAt: Date.now() + ttlMs });
  return value;
}

const OVERPASS_ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass.nchc.org.tw/api/interpreter",
];

async function fetchNearbyPlaces(query) {
  let lastError;
  for (const endpoint of OVERPASS_ENDPOINTS) {
    try {
      const response = await fetchWithRetry(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
        body: new URLSearchParams({ data: query }).toString(),
      }, { timeoutMs: 25000, attempts: 2 });
      const data = await response.json();
      if (data.remark) {
        const error = new Error(`Overpass query was rejected: ${String(data.remark).slice(0, 180)}`);
        error.retryableOverpass = /timeout|timed out|busy|rate limit|runtime error/i.test(data.remark);
        throw error;
      }
      return data;
    } catch (error) {
      lastError = error;
      if (error.status && !RETRYABLE_STATUS_CODES.has(error.status) && !error.retryableOverpass &&
          !(error.name === "AbortError" || error.name === "TimeoutError" || error.name === "TypeError")) {
        throw error;
      }
    }
  }
  throw lastError || new Error("Nearby places providers are temporarily unavailable.");
}

const MONGODB_URI =
  process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/triplite";
const SESSION_SECRET = process.env.SESSION_SECRET;
const SESSION_IDLE_MS = 30 * 60 * 1000;
const SESSION_ABSOLUTE_MS = 12 * 60 * 60 * 1000;
const SESSION_COOKIE = "triplite.sid";

if (!SESSION_SECRET || Buffer.byteLength(SESSION_SECRET) < 32) {
  throw new Error("SESSION_SECRET must be set to at least 32 bytes in .env");
}

const mongoConnectionPromise = mongoose.connect(MONGODB_URI);
const mongoClientPromise = mongoConnectionPromise.then(() =>
  mongoose.connection.getClient()
);
const sessionStore = MongoStore.create({
  clientPromise: mongoClientPromise,
  collectionName: "triplite_sessions",
  ttl: SESSION_IDLE_MS / 1000,
  autoRemove: "native",
});

const authRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: process.env.NODE_ENV === "test" ? 100 : 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: "Too many authentication attempts. Try again later." },
});
const travelDataRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: "Travel data requests are temporarily limited. Try again shortly." },
});

const dummyPasswordHashPromise = bcrypt.hash(
  "TripLite-invalid-account-placeholder",
  12
);

function parseDateOnly(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return null;
  }

  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));

  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }

  return date;
}

function todayDateOnly() {
  const zone = process.env.APP_TIME_ZONE || "Asia/Kolkata";
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

app.use(express.json({ limit: "20kb" }));
app.use("/api", (req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});
const clientBuildDirectory = path.join(__dirname, "..", "dist", "client");
app.use(express.static(clientBuildDirectory, { index: false }));
app.use(session({
  name: SESSION_COOKIE,
  secret: SESSION_SECRET,
  store: sessionStore,
  resave: false,
  saveUninitialized: false,
  rolling: true,
  cookie: {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: SESSION_IDLE_MS,
  },
}));

app.use((req, res, next) => {
  if (!req.path.startsWith("/api/")) return next();
  const createdAt = req.session?.authenticatedAt;
  if (!createdAt || Date.now() - createdAt < SESSION_ABSOLUTE_MS) return next();

  req.session.destroy(error => {
    if (error) return next(error);
    res.clearCookie(SESSION_COOKIE, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
    });
    res.status(401).json({ success: false, message: "Session expired. Please sign in again." });
  });
});

function safeUser(user) {
  const id = String(user._id);
  return {
    id,
    name: user.name,
    email: user.email,
    username: user.username || `traveller-${id.slice(-6)}`,
    profileImage: user.profileImage || null,
    age: user.age ?? null,
    phone: user.phone || "",
    createdAt: user.createdAt || null,
  };
}

function usernameFor(name, id) {
  const slug = name.normalize("NFKD").toLowerCase()
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 30) || "traveller";
  return `${slug}-${String(id).slice(-6)}`;
}

function safeTrip(trip, currentUserId) {
  const result = trip.toObject ? trip.toObject() : { ...trip };
  result.isOwner = String(trip.owner || "") === String(currentUserId);
  result.accessRole = result.isOwner ? "owner" : (trip.collaborators || []).find(item => String(item.user?._id || item.user) === String(currentUserId))?.role || "viewer";
  delete result.owner;
  delete result.collaborators;
  return result;
}

function authRequired(req, res, next) {
  if (!req.session?.userId) {
    return res.status(401).json({ success: false, message: "Authentication required." });
  }
  req.authUserId = req.session.userId;
  next();
}

function originMatchesRequest(req) {
  const origin = req.get("origin");
  const referer = req.get("referer");
  const source = origin || referer;
  if (!source) return true;

  try {
    return new URL(source).origin === `${req.protocol}://${req.get("host")}`;
  } catch {
    return false;
  }
}

function csrfRequired(req, res, next) {
  if (!originMatchesRequest(req)) {
    return res.status(403).json({ success: false, message: "Request origin is not allowed." });
  }

  const suppliedBuffer = Buffer.from(req.get("x-csrf-token") || "");
  const expectedBuffer = Buffer.from(req.session?.csrfToken || "");
  if (
    !expectedBuffer.length ||
    suppliedBuffer.length !== expectedBuffer.length ||
    !crypto.timingSafeEqual(suppliedBuffer, expectedBuffer)
  ) {
    return res.status(403).json({ success: false, message: "Invalid or missing CSRF token." });
  }

  next();
}

function csrfTokenFor(req) {
  if (!req.session.csrfToken) {
    req.session.csrfToken = crypto.randomBytes(32).toString("hex");
  }
  return req.session.csrfToken;
}

function regenerateSession(req, user) {
  return new Promise((resolve, reject) => {
    req.session.regenerate(error => {
      if (error) return reject(error);
      req.session.userId = String(user._id);
      req.session.authenticatedAt = Date.now();
      req.session.csrfToken = crypto.randomBytes(32).toString("hex");
      req.session.save(saveError => {
        if (saveError) return reject(saveError);
        resolve(req.session.csrfToken);
      });
    });
  });
}

function destroySession(req) {
  return new Promise((resolve, reject) => {
    if (!req.session) return resolve();
    req.session.destroy(error => error ? reject(error) : resolve());
  });
}

const validEmail = email =>
  typeof email === "string" &&
  email.length <= 254 &&
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

// Keep the original /api routes available while exposing the same handlers under /api/v1.
app.use((req, res, next) => {
  if (req.url === "/api/v1") req.url = "/api";
  else if (req.url.startsWith("/api/v1/")) req.url = req.url.replace(/^\/api\/v1/, "/api");
  next();
});

app.get("/api/auth/csrf", (req, res) => {
  res.json({ success: true, csrfToken: csrfTokenFor(req) });
});

app.post("/api/auth/register", authRateLimit, csrfRequired, profileUpload.single("profileImage"), async (req, res) => {
  let savedImagePath;
  let createdUserId;
  try {
    let profileImage = null;
    if (req.file) {
      const imageType = detectImage(req.file.buffer);
      if (!imageType) {
        return res.status(400).json({ success: false, message: "Choose a valid JPEG, PNG, WebP or GIF image." });
      }
      const filename = `${crypto.randomUUID()}.${imageType.extension}`;
      profileImage = `/api/profile-image/${filename}`;
    }
    const { name, email, password, passwordConfirmation } = req.body || {};
    const normalizedEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
    if (
      typeof name !== "string" || !name.trim() || name.trim().length > 80 ||
      !validEmail(normalizedEmail) ||
      typeof password !== "string" || password.length < 12 ||
      Buffer.byteLength(password, "utf8") > 72 ||
      password !== passwordConfirmation
    ) {
      if (savedImagePath) await fs.unlink(savedImagePath).catch(() => {});
      return res.status(400).json({ success: false, message: "Unable to create an account. Check the details and password requirements." });
    }

    const passwordHash = await bcrypt.hash(password, 12);
    const user = new User({ name: name.trim(), email: normalizedEmail, passwordHash, profileImage,
      ...(req.file ? { profileImageData: req.file.buffer, profileImageContentType: detectImage(req.file.buffer).contentType } : {}) });
    user.username = usernameFor(user.name, user._id);
    await user.save();
    createdUserId = user._id;
    const csrfToken = await regenerateSession(req, user);
    res.status(201).json({ success: true, user: safeUser(user), csrfToken });
  } catch (error) {
    if (createdUserId) await User.deleteOne({ _id: createdUserId }).catch(() => {});
    if (savedImagePath) await fs.unlink(savedImagePath).catch(() => {});
    if (error?.code === 11000 || error?.name === "ValidationError") {
      return res.status(400).json({ success: false, message: "Unable to create an account. Check the details and password requirements." });
    }
    console.error("Account registration failed:", error.message);
    res.status(500).json({ success: false, message: "Could not create the account. Please try again." });
  }
});

app.get("/api/profile-image/:filename", authRequired, async (req, res) => {
  try {
    const filename = req.params.filename;
    if (!/^[a-f0-9-]+\.(?:jpg|png|webp|gif)$/.test(filename)) return res.sendStatus(404);
    const owner = await User.findOne({ _id: req.authUserId, profileImage: `/api/profile-image/${filename}` }).select("+profileImageData +profileImageContentType");
    if (!owner) return res.sendStatus(404);
    if (owner.profileImageData?.length) {
      const imageType = detectImage(owner.profileImageData);
      if (!imageType) return res.sendStatus(404);
      res.set({ "Content-Type": imageType.contentType, "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store" });
      return res.send(owner.profileImageData);
    }
    const imagePath = path.join(uploadDirectory, filename);
    const imageType = detectImage(await fs.readFile(imagePath));
    if (!imageType) return res.sendStatus(404);
    res.set({
      "Content-Type": imageType.contentType,
      "Content-Disposition": `inline; filename="profile-image.${imageType.extension}"`,
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Cache-Control": "private, no-store",
    });
    return res.sendFile(imagePath, error => { if (error && !res.headersSent) res.sendStatus(404); });
  } catch (error) {
    if (error.code === "ENOENT") return res.sendStatus(404);
    console.error("Profile image lookup failed:", error.message);
    return res.sendStatus(500);
  }
});

app.put("/api/auth/profile", authRequired, csrfRequired, profileUpload.single("profileImage"), async (req, res) => {
  try {
    const { name, username, age, phone } = req.body || {};
    if (typeof name !== "string" || !name.trim() || name.trim().length > 80) return res.status(400).json({ success: false, message: "Name must be between 1 and 80 characters." });
    const normalizedUsername = typeof username === "string" ? username.trim().toLowerCase() : "";
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(normalizedUsername) || normalizedUsername.length < 3 || normalizedUsername.length > 40) return res.status(400).json({ success: false, message: "Username must be 3–40 characters using letters, numbers, and single hyphens." });
    const parsedAge = age === "" || age == null ? null : Number(age);
    if (parsedAge !== null && (!Number.isInteger(parsedAge) || parsedAge < 1 || parsedAge > 120)) return res.status(400).json({ success: false, message: "Age must be a whole number from 1 to 120." });
    const normalizedPhone = typeof phone === "string" ? phone.trim() : "";
    if (normalizedPhone.length > 20 || (normalizedPhone && !/^\+?[0-9 ()-]{7,20}$/.test(normalizedPhone))) return res.status(400).json({ success: false, message: "Enter a valid phone number." });
    const update = { name: name.trim(), username: normalizedUsername, age: parsedAge, phone: normalizedPhone };
    if (req.file) {
      const imageType = detectImage(req.file.buffer);
      if (!imageType) return res.status(400).json({ success: false, message: "Choose a valid JPEG, PNG, WebP or GIF image." });
      update.profileImage = `/api/profile-image/${crypto.randomUUID()}.${imageType.extension}`;
      update.profileImageData = req.file.buffer;
      update.profileImageContentType = imageType.contentType;
    }
    const user = await User.findByIdAndUpdate(req.authUserId, { $set: update }, { new: true, runValidators: true });
    if (!user) return res.status(404).json({ success: false, message: "Account not found." });
    res.json({ success: true, user: safeUser(user) });
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ success: false, message: "That username is already taken." });
    console.error("Profile update failed:", error.message);
    res.status(500).json({ success: false, message: "Could not update your profile." });
  }
});

app.post("/api/auth/login", authRateLimit, csrfRequired, async (req, res) => {
  try {
    const { email, password } = req.body || {};
    const normalizedEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
    const user = validEmail(normalizedEmail)
      ? await User.findOne({ email: normalizedEmail }).select("+passwordHash")
      : null;
    const passwordHash = user?.passwordHash || await dummyPasswordHashPromise;
    const validPassword = typeof password === "string" && Buffer.byteLength(password, "utf8") <= 72
      ? await bcrypt.compare(password, passwordHash)
      : false;

    if (!user || !validPassword) {
      return res.status(401).json({ success: false, message: "Email or password is incorrect." });
    }

    const csrfToken = await regenerateSession(req, user);
    res.json({ success: true, user: safeUser(user), csrfToken });
  } catch (error) {
    console.error("Login failed:", error.message);
    res.status(500).json({ success: false, message: "Could not sign in. Please try again." });
  }
});

app.get("/api/auth/me", authRequired, async (req, res) => {
  try {
    const user = await User.findById(req.authUserId);
    if (!user) {
      await destroySession(req);
      return res.status(401).json({ success: false, message: "Authentication required." });
    }
    res.json({ success: true, user: safeUser(user) });
  } catch (error) {
    console.error("Session profile lookup failed:", error.message);
    res.status(500).json({ success: false, message: "Could not load the account." });
  }
});

app.post("/api/auth/logout", authRequired, csrfRequired, async (req, res) => {
  try {
    await destroySession(req);
    res.clearCookie(SESSION_COOKIE, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
    });
    res.json({ success: true });
  } catch (error) {
    console.error("Logout failed:", error.message);
    res.status(500).json({ success: false, message: "Could not sign out. Please try again." });
  }
});

// Health check
app.get("/api/health", (req, res) => {
  res.json({
    success: true,
    message: "TripLite backend is running!",
    database:
      mongoose.connection.readyState === 1
        ? "connected"
        : "disconnected",
  });
});

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function invitationPairKey(firstId, secondId) {
  return [String(firstId), String(secondId)].sort().join(":");
}

function publicProfile(user) {
  const id = String(user._id || user.id);
  return {
    id,
    name: user.name,
    username: user.username || `traveller-${id.slice(-6)}`,
    profileImage: null,
  };
}

function relationshipFor(invitation, currentUserId) {
  if (!invitation) return { status: "none", invitationId: null };
  if (invitation.status === "accepted") return { status: "connected", invitationId: String(invitation._id) };
  if (invitation.status !== "pending") return { status: "none", invitationId: null };
  return {
    status: String(invitation.sender) === String(currentUserId) ? "sent" : "received",
    invitationId: String(invitation._id),
  };
}

app.get("/api/users/discover", authRequired, async (req, res) => {
  try {
    const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
    if (search.length > 80 || /[\u0000-\u001f]/.test(search)) {
      return res.status(400).json({ success: false, message: "Search must be 80 characters or fewer." });
    }
    const page = Number(req.query.page || 1);
    const limit = Number(req.query.limit || 12);
    if (!Number.isInteger(page) || page < 1 || !Number.isInteger(limit) || limit < 1) {
      return res.status(400).json({ success: false, message: "Page and limit must be positive whole numbers." });
    }
    const safeLimit = Math.min(limit, 30);
    const filter = { _id: { $ne: req.authUserId } };
    if (search) {
      const pattern = new RegExp(escapeRegex(search), "i");
      filter.$or = [{ name: pattern }, { username: pattern }];
    }
    const [total, users] = await Promise.all([
      User.countDocuments(filter),
      User.find(filter).select("name username").sort({ name: 1, _id: 1 })
        .skip((page - 1) * safeLimit).limit(safeLimit),
    ]);
    const keys = users.map(user => invitationPairKey(req.authUserId, user._id));
    const invitations = await Invitation.find({ pairKey: { $in: keys } }).select("sender receiver status pairKey");
    const byPair = new Map(invitations.map(invitation => [invitation.pairKey, invitation]));
    res.json({
      success: true,
      data: {
        users: users.map(user => ({
          ...publicProfile(user),
          ...relationshipFor(byPair.get(invitationPairKey(req.authUserId, user._id)), req.authUserId),
        })),
        page,
        limit: safeLimit,
        total,
        pages: Math.ceil(total / safeLimit),
      },
    });
  } catch (error) {
    console.error("People discovery failed:", error.message);
    res.status(500).json({ success: false, message: "Could not search people." });
  }
});

app.get("/api/users/:id", authRequired, async (req, res) => {
  try {
    if (!validObjectId(req.params.id)) return res.status(400).json({ success: false, message: "Invalid user ID." });
    if (String(req.params.id) === String(req.authUserId)) return res.status(404).json({ success: false, message: "User not found." });
    const user = await User.findById(req.params.id).select("name username");
    if (!user) return res.status(404).json({ success: false, message: "User not found." });
    const invitation = await Invitation.findOne({ pairKey: invitationPairKey(req.authUserId, user._id) }).select("sender receiver status");
    res.json({ success: true, data: { ...publicProfile(user), ...relationshipFor(invitation, req.authUserId) } });
  } catch (error) {
    res.status(500).json({ success: false, message: "Could not load this profile." });
  }
});

app.get("/api/users/connections", authRequired, async (req, res) => {
  try {
    const connections = await Invitation.find({ $or: [{ sender: req.authUserId }, { receiver: req.authUserId }], status: "accepted" }).select("sender receiver");
    const ids = connections.map(item => String(item.sender) === String(req.authUserId) ? item.receiver : item.sender);
    const users = await User.find({ _id: { $in: ids } }).select("name username profileImage").sort({ name: 1 });
    res.json({ success: true, data: users.map(publicProfile) });
  } catch (error) {
    res.status(500).json({ success: false, message: "Could not load your connections." });
  }
});

app.get("/api/trips/:id/collaborators", authRequired, async (req, res) => {
  try {
    const trip = await Trip.findOne({ _id: req.params.id, owner: req.authUserId }).populate("collaborators.user", "name username profileImage");
    if (!trip) return res.status(404).json({ success: false, message: "Trip not found." });
    res.json({ success: true, data: trip.collaborators.map(item => ({ id: String(item.user._id), name: item.user.name, username: item.user.username, profileImage: item.user.profileImage || null, role: item.role, addedAt: item.addedAt })) });
  } catch (error) {
    if (error.name === "CastError") return res.status(400).json({ success: false, message: "Invalid trip ID." });
    res.status(500).json({ success: false, message: "Could not load trip collaborators." });
  }
});

app.post("/api/trips/:id/collaborators", authRequired, csrfRequired, async (req, res) => {
  try {
    const { userId, role = "viewer" } = req.body || {};
    if (!validObjectId(userId) || !["viewer", "editor"].includes(role)) return res.status(400).json({ success: false, message: "Choose a valid connection and access role." });
    const trip = await Trip.findOne({ _id: req.params.id, owner: req.authUserId });
    if (!trip) return res.status(404).json({ success: false, message: "Trip not found." });
    if (String(userId) === String(req.authUserId)) return res.status(400).json({ success: false, message: "You already own this trip." });
    if (!await Invitation.exists({ pairKey: invitationPairKey(req.authUserId, userId), status: "accepted" })) return res.status(403).json({ success: false, message: "Only accepted connections can collaborate on a trip." });
    const existing = trip.collaborators.find(item => String(item.user) === String(userId));
    if (existing) existing.role = role;
    else trip.collaborators.push({ user: userId, role });
    await trip.save();
    res.json({ success: true, message: existing ? "Collaborator role updated." : "Collaborator added." });
  } catch (error) {
    if (error.name === "CastError") return res.status(400).json({ success: false, message: "Invalid trip or user ID." });
    res.status(500).json({ success: false, message: "Could not update trip collaborators." });
  }
});

app.delete("/api/trips/:id/collaborators/:userId", authRequired, csrfRequired, async (req, res) => {
  try {
    if (!validObjectId(req.params.userId)) return res.status(400).json({ success: false, message: "Invalid user ID." });
    const trip = await Trip.findOneAndUpdate({ _id: req.params.id, owner: req.authUserId }, { $pull: { collaborators: { user: req.params.userId } } }, { new: true });
    if (!trip) return res.status(404).json({ success: false, message: "Trip not found." });
    res.json({ success: true, message: "Collaborator removed." });
  } catch (error) {
    if (error.name === "CastError") return res.status(400).json({ success: false, message: "Invalid trip ID." });
    res.status(500).json({ success: false, message: "Could not remove collaborator." });
  }
});

app.post("/api/invitations", authRequired, csrfRequired, async (req, res) => {
  try {
    const receiverId = req.body?.receiverId;
    if (!validObjectId(receiverId)) return res.status(400).json({ success: false, message: "Provide a valid user ID." });
    if (String(receiverId) === String(req.authUserId)) return res.status(400).json({ success: false, message: "You cannot invite yourself." });
    const receiver = await User.findById(receiverId).select("_id");
    if (!receiver) return res.status(404).json({ success: false, message: "User not found." });
    const pairKey = invitationPairKey(req.authUserId, receiverId);
    const existing = await Invitation.findOne({ pairKey });
    if (existing?.status === "accepted") return res.status(409).json({ success: false, message: "You are already connected." });
    if (existing?.status === "pending") {
      const reciprocal = String(existing.sender) !== String(req.authUserId);
      return res.status(409).json({
        success: false,
        message: reciprocal ? "This person has already invited you." : "Invitation already sent.",
        relationship: reciprocal ? "received" : "sent",
        invitationId: String(existing._id),
      });
    }
    if (existing) {
      const reopened = await Invitation.findOneAndUpdate(
        { _id: existing._id, status: { $in: ["rejected", "cancelled"] } },
        { $set: { sender: req.authUserId, receiver: receiverId, status: "pending" } },
        { new: true, runValidators: true },
      );
      if (!reopened) return res.status(409).json({ success: false, message: "Invitation status changed. Refresh and try again." });
      return res.json({ success: true, data: { id: String(reopened._id), status: reopened.status } });
    }
    try {
      const invitation = await Invitation.create({ pairKey, sender: req.authUserId, receiver: receiverId, status: "pending" });
      return res.status(201).json({ success: true, data: { id: String(invitation._id), status: invitation.status } });
    } catch (error) {
      if (error.code !== 11000) throw error;
      const raced = await Invitation.findOne({ pairKey });
      const reciprocal = raced && String(raced.sender) !== String(req.authUserId);
      return res.status(409).json({
        success: false,
        message: reciprocal ? "This person has already invited you." : "Invitation already sent.",
        relationship: reciprocal ? "received" : "sent",
        invitationId: raced ? String(raced._id) : null,
      });
    }
  } catch (error) {
    console.error("Invitation send failed:", error.message);
    res.status(500).json({ success: false, message: "Could not send the invitation." });
  }
});

app.get("/api/invitations/received", authRequired, async (req, res) => {
  try {
    const invitations = await Invitation.find({ receiver: req.authUserId, status: "pending" })
      .populate({ path: "sender", select: "name username" })
      .sort({ createdAt: -1 }).limit(200);
    res.json({ success: true, data: invitations.map(invitation => ({
      id: String(invitation._id), status: invitation.status, createdAt: invitation.createdAt,
      user: invitation.sender ? publicProfile(invitation.sender) : null,
    })).filter(item => item.user) });
  } catch (error) {
    res.status(500).json({ success: false, message: "Could not load received invitations." });
  }
});

app.get("/api/invitations/sent", authRequired, async (req, res) => {
  try {
    const invitations = await Invitation.find({ sender: req.authUserId })
      .populate({ path: "receiver", select: "name username" })
      .sort({ updatedAt: -1 }).limit(200);
    res.json({ success: true, data: invitations.map(invitation => ({
      id: String(invitation._id), status: invitation.status, createdAt: invitation.createdAt,
      user: invitation.receiver ? publicProfile(invitation.receiver) : null,
    })).filter(item => item.user) });
  } catch (error) {
    res.status(500).json({ success: false, message: "Could not load sent invitations." });
  }
});

app.get("/api/invitations/count", authRequired, async (req, res) => {
  try {
    const count = await Invitation.countDocuments({ receiver: req.authUserId, status: "pending" });
    res.json({ success: true, data: { count } });
  } catch (error) {
    res.status(500).json({ success: false, message: "Could not load invitation count." });
  }
});

async function transitionInvitation(req, res, nextStatus, actorField) {
  try {
    if (!validObjectId(req.params.id)) return res.status(400).json({ success: false, message: "Invalid invitation ID." });
    const invitation = await Invitation.findById(req.params.id);
    if (!invitation || String(invitation[actorField]) !== String(req.authUserId)) {
      return res.status(404).json({ success: false, message: "Invitation not found." });
    }
    if (invitation.status !== "pending") return res.status(409).json({ success: false, message: "This invitation is no longer pending." });
    const changed = await Invitation.findOneAndUpdate(
      { _id: invitation._id, [actorField]: req.authUserId, status: "pending" },
      { $set: { status: nextStatus } },
      { new: true, runValidators: true },
    );
    if (!changed) return res.status(409).json({ success: false, message: "Invitation status changed. Refresh and try again." });
    return res.json({ success: true, data: { id: String(changed._id), status: changed.status } });
  } catch (error) {
    console.error("Invitation update failed:", error.message);
    return res.status(500).json({ success: false, message: "Could not update the invitation." });
  }
}

app.patch("/api/invitations/:id/accept", authRequired, csrfRequired, (req, res) => transitionInvitation(req, res, "accepted", "receiver"));
app.patch("/api/invitations/:id/reject", authRequired, csrfRequired, (req, res) => transitionInvitation(req, res, "rejected", "receiver"));
app.patch("/api/invitations/:id/cancel", authRequired, csrfRequired, (req, res) => transitionInvitation(req, res, "cancelled", "sender"));

function validObjectId(value) {
  return mongoose.isValidObjectId(value);
}

async function ownedTripExists(tripId, ownerId) {
  if (!validObjectId(tripId)) return false;
  return Boolean(await Trip.exists({ _id: tripId, owner: ownerId }));
}

// Packing checklist API. Ownership always comes from the authenticated session.
app.get("/api/checklist", authRequired, async (req, res) => {
  try {
    const filter = { owner: req.authUserId };
    if (req.query.tripId) {
      if (!await ownedTripExists(req.query.tripId, req.authUserId)) {
        return res.status(404).json({ success: false, message: "Trip not found" });
      }
      filter.trip = req.query.tripId;
    }
    const data = await PackingItem.find(filter).sort({ createdAt: 1 }).limit(500);
    res.json({ success: true, count: data.length, data: data.map(item => ({ ...item.toObject(), tripId: String(item.trip) })) });
  } catch (error) {
    res.status(500).json({ success: false, message: "Failed to fetch packing items" });
  }
});

app.post("/api/checklist", authRequired, csrfRequired, async (req, res) => {
  try {
    const { name, tripId, packed = false, category = "" } = req.body || {};
    if (typeof name !== "string" || !name.trim() || name.trim().length > 100 || !await ownedTripExists(tripId, req.authUserId) || typeof packed !== "boolean" || typeof category !== "string" || category.length > 60) {
      return res.status(400).json({ success: false, message: "Provide a valid item name and owned trip." });
    }
    const item = await PackingItem.create({ owner: req.authUserId, trip: tripId, name: name.trim(), packed, category: category.trim() });
    res.status(201).json({ success: true, data: { ...item.toObject(), tripId: String(item.trip) } });
  } catch (error) {
    res.status(500).json({ success: false, message: "Failed to save packing item" });
  }
});

app.put("/api/checklist/:id", authRequired, csrfRequired, async (req, res) => {
  try {
    const updates = {};
    if (Object.hasOwn(req.body || {}, "name")) {
      if (typeof req.body.name !== "string" || !req.body.name.trim() || req.body.name.trim().length > 100) return res.status(400).json({ success: false, message: "Enter an item name up to 100 characters." });
      updates.name = req.body.name.trim();
    }
    if (Object.hasOwn(req.body || {}, "packed")) {
      if (typeof req.body.packed !== "boolean") return res.status(400).json({ success: false, message: "Packed status must be true or false." });
      updates.packed = req.body.packed;
    }
    if (Object.hasOwn(req.body || {}, "category")) {
      if (typeof req.body.category !== "string" || req.body.category.length > 60) return res.status(400).json({ success: false, message: "Category is too long." });
      updates.category = req.body.category.trim();
    }
    if (!Object.keys(updates).length) return res.status(400).json({ success: false, message: "Provide a packing item field to update." });
    const item = await PackingItem.findOneAndUpdate({ _id: req.params.id, owner: req.authUserId }, { $set: updates }, { new: true, runValidators: true });
    if (!item) return res.status(404).json({ success: false, message: "Packing item not found" });
    res.json({ success: true, data: { ...item.toObject(), tripId: String(item.trip) } });
  } catch (error) {
    if (error.name === "CastError") return res.status(400).json({ success: false, message: "Invalid packing item ID" });
    res.status(500).json({ success: false, message: "Failed to update packing item" });
  }
});

app.delete("/api/checklist/:id", authRequired, csrfRequired, async (req, res) => {
  try {
    const item = await PackingItem.findOneAndDelete({ _id: req.params.id, owner: req.authUserId });
    if (!item) return res.status(404).json({ success: false, message: "Packing item not found" });
    res.json({ success: true, message: "Packing item deleted" });
  } catch (error) {
    if (error.name === "CastError") return res.status(400).json({ success: false, message: "Invalid packing item ID" });
    res.status(500).json({ success: false, message: "Failed to delete packing item" });
  }
});

// Expense API with optional trip assignment and owner-scoped access.
app.get("/api/expenses", authRequired, async (req, res) => {
  try {
    const data = await Expense.find({ owner: req.authUserId }).sort({ createdAt: -1 }).limit(500);
    res.json({ success: true, count: data.length, data: data.map(item => ({ ...item.toObject(), tripId: item.trip ? String(item.trip) : "" })) });
  } catch (error) {
    res.status(500).json({ success: false, message: "Failed to fetch expenses" });
  }
});

app.post("/api/expenses", authRequired, csrfRequired, async (req, res) => {
  try {
    const { description, amount, category, tripId = "" } = req.body || {};
    const categories = ["Transport", "Accommodation", "Food", "Activities", "Shopping", "Other"];
    if (typeof description !== "string" || !description.trim() || description.trim().length > 100 || !Number.isFinite(Number(amount)) || Number(amount) < 0.01 || !categories.includes(category)) {
      return res.status(400).json({ success: false, message: "Provide a valid description, positive amount, and category." });
    }
    if (tripId && !await ownedTripExists(tripId, req.authUserId)) return res.status(404).json({ success: false, message: "Trip not found" });
    const expense = await Expense.create({ owner: req.authUserId, trip: tripId || null, description: description.trim(), amount: Number(amount), category });
    res.status(201).json({ success: true, data: { ...expense.toObject(), tripId: expense.trip ? String(expense.trip) : "" } });
  } catch (error) {
    res.status(500).json({ success: false, message: "Failed to save expense" });
  }
});

app.put("/api/expenses/:id", authRequired, csrfRequired, async (req, res) => {
  try {
    const categories = ["Transport", "Accommodation", "Food", "Activities", "Shopping", "Other"];
    const { description, amount, category, tripId = "" } = req.body || {};
    if (typeof description !== "string" || !description.trim() || description.trim().length > 100 || !Number.isFinite(Number(amount)) || Number(amount) < 0.01 || !categories.includes(category)) {
      return res.status(400).json({ success: false, message: "Provide a valid description, positive amount, and category." });
    }
    if (tripId && !await ownedTripExists(tripId, req.authUserId)) return res.status(404).json({ success: false, message: "Trip not found" });
    const expense = await Expense.findOneAndUpdate({ _id: req.params.id, owner: req.authUserId }, { $set: { description: description.trim(), amount: Number(amount), category, trip: tripId || null } }, { new: true, runValidators: true });
    if (!expense) return res.status(404).json({ success: false, message: "Expense not found" });
    res.json({ success: true, data: { ...expense.toObject(), tripId: expense.trip ? String(expense.trip) : "" } });
  } catch (error) {
    if (error.name === "CastError") return res.status(400).json({ success: false, message: "Invalid expense ID" });
    res.status(500).json({ success: false, message: "Failed to update expense" });
  }
});

app.delete("/api/expenses/:id", authRequired, csrfRequired, async (req, res) => {
  try {
    const expense = await Expense.findOneAndDelete({ _id: req.params.id, owner: req.authUserId });
    if (!expense) return res.status(404).json({ success: false, message: "Expense not found" });
    res.json({ success: true, message: "Expense deleted" });
  } catch (error) {
    if (error.name === "CastError") return res.status(400).json({ success: false, message: "Invalid expense ID" });
    res.status(500).json({ success: false, message: "Failed to delete expense" });
  }
});


function validCoordinates(latitude, longitude) {
  return Number.isFinite(latitude) && Number.isFinite(longitude) &&
    latitude >= -90 && latitude <= 90 && longitude >= -180 && longitude <= 180;
}

app.get("/api/destinations/search", authRequired, travelDataRateLimit, async (req, res) => {
  try {
    const query = typeof req.query.q === "string" ? req.query.q.trim() : "";
    if (query.length < 2 || query.length > 100 || /[\\u0000-\\u001f]/.test(query)) {
      return res.status(400).json({ success: false, message: "Search must be between 2 and 100 characters." });
    }
    const geo = await cachedJson(
      `destination-search:${query.toLowerCase()}`,
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(query)}&count=10&language=en&format=json`,
      24 * 60 * 60 * 1000
    );
    const results = (geo.results || []).map(place => ({
      geonameId: Number(place.id), name: place.name, admin1: place.admin1 || "",
      country: place.country || "", countryCode: place.country_code || "",
      latitude: Number(place.latitude), longitude: Number(place.longitude),
    })).filter(place => Number.isInteger(place.geonameId) && place.name && validCoordinates(place.latitude, place.longitude));
    res.json({ success: true, data: results, attribution: "Geocoding data by Open-Meteo" });
  } catch (error) {
    console.error("Destination search failed:", error.message);
    res.status(503).json({ success: false, message: "Destination search is temporarily unavailable. Please try again." });
  }
});

app.get("/api/destinations/weather", authRequired, travelDataRateLimit, async (req, res) => {
  try {
    const latitude = Number(req.query.latitude);
    const longitude = Number(req.query.longitude);
    if (!validCoordinates(latitude, longitude)) return res.status(400).json({ success: false, message: "Provide valid destination coordinates." });
    const data = await cachedJson(
      `destination-weather:${latitude.toFixed(3)}:${longitude.toFixed(3)}`,
      `https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=7`,
      30 * 60 * 1000
    );
    const daily = data.daily || {};
    res.json({ success: true, data: {
      current: data.current || null,
      daily: (daily.time || []).map((date, index) => ({
        date, code: daily.weather_code?.[index], high: daily.temperature_2m_max?.[index],
        low: daily.temperature_2m_min?.[index], rainProbability: daily.precipitation_probability_max?.[index],
      })),
      attribution: "Weather data by Open-Meteo",
    }});
  } catch (error) {
    console.error("Destination weather lookup failed:", error.message);
    res.status(503).json({ success: false, message: "Weather is temporarily unavailable. Please try again." });
  }
});

app.get("/api/destinations/places", authRequired, travelDataRateLimit, async (req, res) => {
  try {
    const latitude = Number(req.query.latitude);
    const longitude = Number(req.query.longitude);
    if (!validCoordinates(latitude, longitude)) return res.status(400).json({ success: false, message: "Provide valid destination coordinates." });
    const radiusMeters = 8000;
    const query = `[out:json][timeout:20];(nwr["tourism"~"attraction|museum|viewpoint|zoo|aquarium"](around:${radiusMeters},${latitude},${longitude});nwr["historic"~"monument|castle|ruins|archaeological_site"](around:${radiusMeters},${latitude},${longitude});nwr["natural"~"beach|waterfall"](around:${radiusMeters},${latitude},${longitude});nwr["amenity"~"restaurant|cafe"](around:${radiusMeters},${latitude},${longitude});nwr["leisure"~"park|garden"](around:${radiusMeters},${latitude},${longitude}););out center tags 40;`;
    const cacheKey = `destination-places:${latitude.toFixed(2)}:${longitude.toFixed(2)}`;
    const cached = weatherCache.get(cacheKey);
    let data;
    if (cached && cached.expiresAt > Date.now()) {
      data = cached.value;
    } else {
      data = await fetchNearbyPlaces(query);
      if (weatherCache.size > 300) weatherCache.clear();
      weatherCache.set(cacheKey, { value: data, expiresAt: Date.now() + 6 * 60 * 60 * 1000 });
    }
    const places = (data.elements || []).map(item => ({
      id: String(item.id),
      name: item.tags?.name || item.tags?.["name:en"] || "",
      type: item.tags?.tourism || item.tags?.historic || item.tags?.natural || item.tags?.amenity || item.tags?.leisure || "place",
      latitude: item.lat ?? item.center?.lat,
      longitude: item.lon ?? item.center?.lon,
    })).filter(item => item.name && validCoordinates(item.latitude, item.longitude)).slice(0, 40);
    res.json({ success: true, data: { places, source: "OpenStreetMap contributors" }, attribution: "© OpenStreetMap contributors" });
  } catch (error) {
    console.error("Destination places lookup failed:", error.message);
    res.status(503).json({ success: false, message: "Nearby places are temporarily unavailable. Please try again." });
  }
});

app.get("/api/destinations/saved", authRequired, async (req, res) => {
  try {
    const items = await SavedDestination.find({ user: req.authUserId }).sort({ createdAt: -1 }).limit(100);
    res.json({ success: true, data: items.map(item => ({ ...item.toObject(), id: String(item._id), geonameId: item.geonameId })) });
  } catch (error) {
    res.status(500).json({ success: false, message: "Could not load saved destinations." });
  }
});

app.post("/api/destinations/saved", authRequired, csrfRequired, async (req, res) => {
  try {
    const body = req.body || {};
    const geonameId = Number(body.geonameId);
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const latitude = Number(body.latitude);
    const longitude = Number(body.longitude);
    if (!Number.isSafeInteger(geonameId) || geonameId <= 0 || !name || name.length > 100 || !validCoordinates(latitude, longitude)) {
      return res.status(400).json({ success: false, message: "Provide a valid destination to save." });
    }
    const saved = await SavedDestination.findOneAndUpdate(
      { user: req.authUserId, geonameId },
      { $set: { name, admin1: typeof body.admin1 === "string" ? body.admin1.trim().slice(0,100) : "", country: typeof body.country === "string" ? body.country.trim().slice(0,100) : "", countryCode: typeof body.countryCode === "string" ? body.countryCode.trim().slice(0,2) : "", latitude, longitude } },
      { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true }
    );
    res.status(201).json({ success: true, data: { ...saved.toObject(), id: String(saved._id) } });
  } catch (error) {
    console.error("Saving destination failed:", error.message);
    res.status(500).json({ success: false, message: "Could not save this destination." });
  }
});

app.delete("/api/destinations/saved/:id", authRequired, csrfRequired, async (req, res) => {
  try {
    const item = await SavedDestination.findOneAndDelete({ _id: req.params.id, user: req.authUserId });
    if (!item) return res.status(404).json({ success: false, message: "Saved destination not found." });
    res.json({ success: true });
  } catch (error) {
    if (error.name === "CastError") return res.status(400).json({ success: false, message: "Invalid saved destination." });
    res.status(500).json({ success: false, message: "Could not remove this saved destination." });
  }
});

// GET: Fetch all trips
app.get("/api/trips", authRequired, async (req, res) => {
  try {
    const trips = await Trip.find({ $or: [{ owner: req.authUserId }, { "collaborators.user": req.authUserId }] }).select("+owner").sort({ createdAt: -1 });

    res.json({
      success: true,
      count: trips.length,
      data: trips.map(trip => safeTrip(trip, req.authUserId)),
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Failed to fetch trips",
    });
  }
});

app.get("/api/trips/:id", authRequired, async (req, res) => {
  try {
    const trip = await Trip.findOne({ _id: req.params.id, $or: [{ owner: req.authUserId }, { "collaborators.user": req.authUserId }] }).select("+owner");
    if (!trip) {
      return res.status(404).json({ success: false, message: "Trip not found" });
    }
    res.json({ success: true, data: safeTrip(trip, req.authUserId) });
  } catch (error) {
    if (error.name === "CastError") {
      return res.status(400).json({ success: false, message: "Invalid trip ID" });
    }
    res.status(500).json({ success: false, message: "Failed to fetch trip" });
  }
});

app.get("/api/trips/:id/weather", authRequired, travelDataRateLimit, async (req, res) => {
  try {
    const trip = await Trip.findOne({ _id: req.params.id, $or: [{ owner: req.authUserId }, { "collaborators.user": req.authUserId }] });
    if (!trip) return res.status(404).json({ success: false, message: "Trip not found." });
    let latitude = trip.location?.latitude;
    let longitude = trip.location?.longitude;
    let label = trip.location?.label;
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
      const geo = await cachedJson(`geo:${trip.destination.toLowerCase()}`, `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(trip.destination)}&count=1&language=en&format=json`);
      const place = geo.results?.[0];
      if (!place) return res.json({ success: true, data: { locationFound: false, forecastAvailable: false, forecast: [], message: "We could not find weather data for this destination." } });
      latitude = place.latitude; longitude = place.longitude; label = [place.name, place.admin1, place.country].filter(Boolean).join(", ");
      trip.location = { latitude, longitude, label };
      await trip.save();
    }
    const forecastData = await cachedJson(`weather:${latitude.toFixed(3)}:${longitude.toFixed(3)}`, `https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}&current=temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,weather_code,wind_speed_10m&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=16`);
    const daily = forecastData.daily || {};
    const forecast = (daily.time || []).map((date, index) => ({ date, code: daily.weather_code?.[index], high: daily.temperature_2m_max?.[index], low: daily.temperature_2m_min?.[index], rainProbability: daily.precipitation_probability_max?.[index] })).filter(day => day.date >= trip.startDate.toISOString().slice(0, 10) && day.date <= trip.endDate.toISOString().slice(0, 10));
    const forecastAvailable = forecast.length > 0;
    res.json({ success: true, data: { locationFound: true, location: { latitude, longitude, label }, current: forecastData.current || null, forecast, forecastAvailable, forecastUnavailable: !forecastAvailable ? "A reliable daily forecast is not available for those trip dates yet." : "", attribution: "Weather data by Open-Meteo" } });
  } catch (error) {
    console.error("Trip weather lookup failed:", error.message);
    res.status(503).json({ success: false, message: "Weather is temporarily unavailable. Please try again later." });
  }
});

app.get("/api/trips/:id/places", authRequired, travelDataRateLimit, async (req, res) => {
  try {
    const trip = await Trip.findOne({ _id: req.params.id, $or: [{ owner: req.authUserId }, { "collaborators.user": req.authUserId }] });
    if (!trip) return res.status(404).json({ success: false, message: "Trip not found." });
    let { latitude, longitude } = trip.location || {};
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
      const geo = await cachedJson(`geo:${trip.destination.toLowerCase()}`, `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(trip.destination)}&count=1&language=en&format=json`);
      const place = geo.results?.[0];
      if (!place) return res.json({ success: true, data: { places: [], message: "We could not resolve this destination to find nearby places." } });
      latitude = place.latitude; longitude = place.longitude;
      trip.location = { latitude, longitude, label: [place.name, place.admin1, place.country].filter(Boolean).join(", ") };
      await trip.save();
    }
    const query = `[out:json][timeout:8];(node["tourism"~"attraction|museum|viewpoint|zoo|aquarium"](around:12000,${latitude},${longitude});way["tourism"~"attraction|museum|viewpoint|zoo|aquarium"](around:12000,${latitude},${longitude});node["historic"~"monument|castle|ruins|archaeological_site"](around:12000,${latitude},${longitude});way["historic"~"monument|castle|ruins|archaeological_site"](around:12000,${latitude},${longitude});node["leisure"="beach_resort"](around:12000,${latitude},${longitude});node["natural"="beach"](around:12000,${latitude},${longitude});way["natural"="beach"](around:12000,${latitude},${longitude});node["amenity"~"restaurant|cafe"](around:12000,${latitude},${longitude});way["amenity"~"restaurant|cafe"](around:12000,${latitude},${longitude}););out center tags 40;`;
    const data = await cachedJson(`places:${latitude.toFixed(2)}:${longitude.toFixed(2)}`, `https://overpass-api.de/api/interpreter?data=${encodeURIComponent(query)}`, 6 * 60 * 60 * 1000);
    const places = (data.elements || []).map(item => ({ id: String(item.id), name: item.tags?.name || item.tags?.["name:en"] || "Unnamed place", type: item.tags?.tourism || item.tags?.historic || item.tags?.amenity || item.tags?.natural || "attraction", latitude: item.lat ?? item.center?.lat ?? latitude, longitude: item.lon ?? item.center?.lon ?? longitude })).filter(item => item.name !== "Unnamed place").slice(0, 40);
    res.json({ success: true, data: { places, source: "OpenStreetMap contributors", message: places.length ? "" : "No named attractions were found near this destination." } });
  } catch (error) {
    console.error("Place search failed:", error.message);
    res.status(503).json({ success: false, message: "Nearby places are temporarily unavailable. Please try again later." });
  }
});

// POST: Create a trip
app.post("/api/trips", authRequired, csrfRequired, async (req, res) => {
  try {
    if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
      return res.status(400).json({
        success: false,
        message: "Please provide trip details as a JSON object",
      });
    }

    const { name, destination, startDate, endDate, travellers, budget } =
      req.body;

    if (
      typeof name !== "string" ||
      !name.trim() ||
      typeof destination !== "string" ||
      !destination.trim() ||
      !startDate ||
      !endDate ||
      travellers === undefined ||
      budget === undefined
    ) {
      return res.status(400).json({
        success: false,
        message: "Please provide all required trip fields",
      });
    }

    if (
      !Number.isFinite(Number(travellers)) ||
      Number(travellers) < 1 ||
      Number(travellers) > 50 ||
      !Number.isInteger(Number(travellers))
    ) {
      return res.status(400).json({
        success: false,
        message: "Travellers must be a whole number between 1 and 50",
      });
    }

    if (!Number.isFinite(Number(budget)) || Number(budget) < 0) {
      return res.status(400).json({
        success: false,
        message: "Budget must be zero or greater",
      });
    }

    const start = parseDateOnly(startDate);
    const end = parseDateOnly(endDate);

    if (!start || !end || end < start || startDate < todayDateOnly()) {
      return res.status(400).json({
        success: false,
        message: startDate < todayDateOnly() ? "Past dates cannot be selected for a new trip." : "Please provide valid trip dates",
      });
    }

    let location = null;
    try {
      if (process.env.NODE_ENV === "test") throw new Error("Skipping external destination lookup in tests.");
      const geo = await cachedJson(`geo:${destination.trim().toLowerCase()}`, `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(destination.trim())}&count=1&language=en&format=json`, 24 * 60 * 60 * 1000);
      const place = geo.results?.[0];
      if (place) location = { latitude: place.latitude, longitude: place.longitude, label: [place.name, place.admin1, place.country].filter(Boolean).join(", ") };
    } catch (error) {
      if (process.env.NODE_ENV !== "test") console.warn("Destination geocoding was unavailable while creating a trip:", error.message);
    }

    const trip = await Trip.create({
      owner: req.authUserId,
      name: name.trim(),
      destination: destination.trim(),
      startDate: start,
      endDate: end,
      travellers: Number(travellers),
      budget: Number(budget),
      ...(location ? { location } : {}),
    });

    res.status(201).json({
      success: true,
      message: "Trip created successfully",
      data: safeTrip(trip, req.authUserId),
    });
  } catch (error) {
    if (error.name === "ValidationError") {
      return res.status(400).json({
        success: false,
        message: error.message,
      });
    }

    res.status(500).json({
      success: false,
      message: "Failed to create trip",
    });
  }
});

// PUT: Update a trip
app.put("/api/trips/:id", authRequired, csrfRequired, async (req, res) => {
  try {
    if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
      return res.status(400).json({
        success: false,
        message: "Please provide trip updates as a JSON object",
      });
    }

    const allowedFields = [
      "name",
      "destination",
      "startDate",
      "endDate",
      "travellers",
      "budget",
      "itinerary",
    ];

    const updates = {};

    for (const field of allowedFields) {
      if (req.body[field] !== undefined) {
        updates[field] = req.body[field];
      }
    }

    if (updates.itinerary !== undefined) {
      if (!Array.isArray(updates.itinerary) || updates.itinerary.length > 60 || updates.itinerary.some(day => !day || typeof day !== "object" || typeof day.date !== "string" || !Array.isArray(day.activities) || day.activities.length > 20 || day.activities.some(activity => !activity || typeof activity.name !== "string" || !activity.name.trim() || activity.name.length > 120))) {
        return res.status(400).json({ success: false, message: "Provide a valid itinerary with named activities." });
      }
    }

    if (updates.name !== undefined) {
      if (typeof updates.name !== "string" || !updates.name.trim()) {
        return res.status(400).json({
          success: false,
          message: "Trip name cannot be empty",
        });
      }
      updates.name = updates.name.trim();
    }

    if (updates.destination !== undefined) {
      if (
        typeof updates.destination !== "string" ||
        !updates.destination.trim()
      ) {
        return res.status(400).json({
          success: false,
          message: "Destination cannot be empty",
        });
      }
      updates.destination = updates.destination.trim();
    }

    if (updates.startDate !== undefined) {
      updates.startDate = parseDateOnly(updates.startDate);
    }

    if (updates.endDate !== undefined) {
      updates.endDate = parseDateOnly(updates.endDate);
    }

    for (const field of ["startDate", "endDate"]) {
      if (
        updates[field] !== undefined &&
        !updates[field]
      ) {
        return res.status(400).json({
          success: false,
          message: `Invalid ${field}`,
        });
      }
    }

    for (const field of ["travellers", "budget"]) {
      if (updates[field] !== undefined) {
        const value = Number(updates[field]);

        if (
          !Number.isFinite(value) ||
          (field === "travellers" &&
            (!Number.isInteger(value) || value < 1 || value > 50)) ||
          (field === "budget" && value < 0)
        ) {
          return res.status(400).json({
            success: false,
            message: `Invalid ${field}`,
          });
        }

        updates[field] = value;
      }
    }

    const existingTrip = await Trip.findOne({ _id: req.params.id, $or: [{ owner: req.authUserId }, { "collaborators.user": req.authUserId }] }).select("+owner");

    if (!existingTrip) {
      return res.status(404).json({
        success: false,
        message: "Trip not found",
      });
    }
    const isOwner = String(existingTrip.owner) === String(req.authUserId);
    const collaboratorRole = existingTrip.collaborators.find(item => String(item.user) === String(req.authUserId))?.role;
    if (!isOwner && collaboratorRole !== "editor") return res.status(403).json({ success: false, message: "You have view-only access to this trip." });

    const finalStart = updates.startDate || existingTrip.startDate;
    const finalEnd = updates.endDate || existingTrip.endDate;

    if (updates.startDate && updates.startDate.getTime() !== new Date(existingTrip.startDate).getTime() && updates.startDate.toISOString().slice(0, 10) < todayDateOnly()) {
      return res.status(400).json({ success: false, message: "Past dates cannot be selected for a new trip." });
    }
    if (updates.endDate && updates.endDate.getTime() !== new Date(existingTrip.endDate).getTime() && updates.endDate.toISOString().slice(0, 10) < todayDateOnly()) {
      return res.status(400).json({ success: false, message: "Past dates cannot be selected for a new trip." });
    }

    if (finalEnd < finalStart) {
      return res.status(400).json({
        success: false,
        message: "End date cannot be before start date",
      });
    }

    const trip = await Trip.findOneAndUpdate(
      { _id: req.params.id, $or: [{ owner: req.authUserId }, { collaborators: { $elemMatch: { user: req.authUserId, role: "editor" } } }] },
      updates,
      { new: true, runValidators: true }
    ).select("+owner");

    res.json({
      success: true,
      message: "Trip updated successfully",
      data: safeTrip(trip, req.authUserId),
    });
  } catch (error) {
    if (error.name === "CastError") {
      return res.status(400).json({
        success: false,
        message: "Invalid trip ID",
      });
    }

    res.status(500).json({
      success: false,
      message: "Failed to update trip",
    });
  }
});

// DELETE: Delete a trip
app.delete("/api/trips/:id", authRequired, csrfRequired, async (req, res) => {
  try {
    const trip = await Trip.findOneAndDelete({
      _id: req.params.id,
      owner: req.authUserId,
    }).select("+owner");

    if (!trip) {
      return res.status(404).json({
        success: false,
        message: "Trip not found",
      });
    }

    await Promise.all([
      PackingItem.deleteMany({ owner: req.authUserId, trip: trip._id }),
      Expense.updateMany({ owner: req.authUserId, trip: trip._id }, { $set: { trip: null } }),
    ]);

    res.json({
      success: true,
      message: "Trip deleted successfully",
      data: safeTrip(trip, req.authUserId),
    });
  } catch (error) {
    if (error.name === "CastError") {
      return res.status(400).json({
        success: false,
        message: "Invalid trip ID",
      });
    }

    res.status(500).json({
      success: false,
      message: "Failed to delete trip",
    });
  }
});

app.get(/^\/(?!api(?:\/|$)).*/, (req, res, next) => {
  res.sendFile(path.join(clientBuildDirectory, "index.html"), error => {
    if (error) next(error);
  });
});

app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  console.error("Unhandled request error:", error.message);
  if (error instanceof multer.MulterError) {
    const status = error.code === "LIMIT_FILE_SIZE" ? 413 : 400;
    return res.status(status).json({ success: false, message: status === 413 ? "Profile picture must be 2 MB or smaller." : "Invalid profile picture upload." });
  }
  const status = error.status >= 400 && error.status < 500 ? error.status : 500;
  res.status(status).json({
    success: false,
    message: status === 400 ? "Invalid request body." : "Server error. Please try again.",
  });
});

async function startServer() {
  await mongoConnectionPromise;
  await Promise.all([User.init(), Trip.init(), PackingItem.init(), Expense.init(), Invitation.init(), SavedDestination.init()]);
  await new Promise((resolve, reject) => {
    const server = app.listen(PORT, () => {
      console.log("MongoDB connected successfully!");
      console.log(`TripLite running at http://localhost:${PORT}`);
      resolve();
    });
    server.once("error", error => {
      if (error.code === "EADDRINUSE") {
        reject(new Error(`Port ${PORT} is already in use. Stop the existing TripLite server or use a free port.`));
        return;
      }
      reject(error);
    });
  });
}

if (require.main === module) {
  startServer().catch(error => {
    console.error("TripLite startup failed:", error.message);
    process.exit(1);
  });
}

module.exports = { app, startServer };
