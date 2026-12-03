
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
  return { id: String(user._id), name: user.name, email: user.email, profileImage: user.profileImage || null };
}

function safeTrip(trip) {
  const result = trip.toObject ? trip.toObject() : { ...trip };
  delete result.owner;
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
      await fs.mkdir(uploadDirectory, { recursive: true });
      const filename = `${crypto.randomUUID()}.${imageType.extension}`;
      savedImagePath = path.join(uploadDirectory, filename);
      await fs.writeFile(savedImagePath, req.file.buffer, { flag: "wx", mode: 0o644 });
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
    const user = await User.create({ name: name.trim(), email: normalizedEmail, passwordHash, profileImage });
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
    const user = await User.findById(req.authUserId).select("profileImage");
    if (!user || user.profileImage !== `/api/profile-image/${filename}`) return res.sendStatus(404);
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

// GET: Fetch all trips
app.get("/api/trips", authRequired, async (req, res) => {
  try {
    const trips = await Trip.find({ owner: req.authUserId }).sort({ createdAt: -1 });

    res.json({
      success: true,
      count: trips.length,
      data: trips.map(safeTrip),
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
    const trip = await Trip.findOne({
      _id: req.params.id,
      owner: req.authUserId,
    });
    if (!trip) {
      return res.status(404).json({ success: false, message: "Trip not found" });
    }
    res.json({ success: true, data: safeTrip(trip) });
  } catch (error) {
    if (error.name === "CastError") {
      return res.status(400).json({ success: false, message: "Invalid trip ID" });
    }
    res.status(500).json({ success: false, message: "Failed to fetch trip" });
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

    if (!start || !end || end < start) {
      return res.status(400).json({
        success: false,
        message: "Please provide valid trip dates",
      });
    }

    const trip = await Trip.create({
      owner: req.authUserId,
      name: name.trim(),
      destination: destination.trim(),
      startDate: start,
      endDate: end,
      travellers: Number(travellers),
      budget: Number(budget),
    });

    res.status(201).json({
      success: true,
      message: "Trip created successfully",
      data: safeTrip(trip),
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
    ];

    const updates = {};

    for (const field of allowedFields) {
      if (req.body[field] !== undefined) {
        updates[field] = req.body[field];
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

    const existingTrip = await Trip.findOne({
      _id: req.params.id,
      owner: req.authUserId,
    });

    if (!existingTrip) {
      return res.status(404).json({
        success: false,
        message: "Trip not found",
      });
    }

    const finalStart = updates.startDate || existingTrip.startDate;
    const finalEnd = updates.endDate || existingTrip.endDate;

    if (finalEnd < finalStart) {
      return res.status(400).json({
        success: false,
        message: "End date cannot be before start date",
      });
    }

    const trip = await Trip.findOneAndUpdate(
      { _id: req.params.id, owner: req.authUserId },
      updates,
      { new: true, runValidators: true }
    );

    res.json({
      success: true,
      message: "Trip updated successfully",
      data: safeTrip(trip),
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
    });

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
      data: safeTrip(trip),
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
  await Promise.all([User.init(), Trip.init(), PackingItem.init(), Expense.init()]);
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
