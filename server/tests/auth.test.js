"use strict";

const { after, before, test } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");

const configuredTestUri = process.env.MONGODB_TEST_URI;

if (!configuredTestUri) {
  test("authentication integration tests require MONGODB_TEST_URI", {
    skip: "Set MONGODB_TEST_URI to a dedicated disposable test database URI.",
  }, () => {});
} else {
  const databaseUrl = new URL(configuredTestUri);
  const baseDatabaseName = decodeURIComponent(databaseUrl.pathname.slice(1));
  if (!/test/i.test(baseDatabaseName)) {
    throw new Error("MONGODB_TEST_URI database name must contain 'test'. Refusing to run tests.");
  }
  databaseUrl.pathname = `/${baseDatabaseName}_case_${crypto.randomBytes(6).toString("hex")}`;

  process.env.NODE_ENV = "test";
  process.env.MONGODB_URI = databaseUrl.toString();
  process.env.SESSION_SECRET = crypto.randomBytes(48).toString("hex");

  const mongoose = require("mongoose");
  const signature = require("cookie-signature");
  const Trip = require("../models/trip");
  const User = require("../models/user");
  const Invitation = require("../models/invitation");
  const { app } = require("../server");

  let server;
  let baseUrl;

  before(async () => {
    await mongoose.connection.asPromise();
    await User.init();
    server = app.listen(0, "127.0.0.1");
    await new Promise(resolve => server.once("listening", resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    if (server) await new Promise(resolve => server.close(resolve));
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  class TestClient {
    cookie = "";
    csrfToken = "";

    async request(path, { method = "GET", body, csrf = true, origin = baseUrl } = {}) {
      const headers = { Origin: origin };
      if (this.cookie) headers.Cookie = this.cookie;
      if (body !== undefined) headers["Content-Type"] = "application/json";
      if (csrf && method !== "GET" && this.csrfToken) {
        headers["X-CSRF-Token"] = this.csrfToken;
      }
      const response = await fetch(`${baseUrl}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const setCookie = response.headers.get("set-cookie");
      if (setCookie) this.cookie = setCookie.split(";")[0];
      const result = await response.json();
      if (typeof result.csrfToken === "string") {
        this.csrfToken = result.csrfToken;
      }
      return { response, result };
    }

    async getCsrf() {
      const { response, result } = await this.request("/api/v1/auth/csrf");
      assert.equal(response.status, 200);
      this.csrfToken = result.csrfToken;
      return result.csrfToken;
    }

    async register(name, email, password = "TripLite test password 2026", image = null) {
      await this.getCsrf();
      const form = new FormData();
      form.set("name", name);
      form.set("email", email);
      form.set("password", password);
      form.set("passwordConfirmation", password);
      if (image) form.set("profileImage", new Blob([image.bytes], { type: image.type }), image.name);
      else form.set("profileImage", new Blob([]), "");
      const response = await fetch(`${baseUrl}/api/v1/auth/register`, {
        method: "POST",
        headers: { Origin: baseUrl, Cookie: this.cookie, "X-CSRF-Token": this.csrfToken },
        body: form,
      });
      const result = await response.json();
      const setCookie = response.headers.get("set-cookie");
      if (setCookie) this.cookie = setCookie.split(";")[0];
      if (result.csrfToken) this.csrfToken = result.csrfToken;
      return { response, result };
    }

    async login(email, password) {
      await this.getCsrf();
      const result = await this.request("/api/v1/auth/login", {
        method: "POST",
        body: { email, password },
      });
      if (result.result.csrfToken) this.csrfToken = result.result.csrfToken;
      return result;
    }
  }

  const password = "TripLite test password 2026";
  let userA;
  let userB;
  let clientA;
  let clientB;
  let tripAId;
  let packingItemAId;
  let expenseAId;

  test("private trips return 401 before login", async () => {
    const client = new TestClient();
    const { response } = await client.request("/api/trips");
    assert.equal(response.status, 401);
    const write = await client.request("/api/trips", {
      method: "POST",
      body: { name: "Unauthorized", destination: "Nowhere" },
    });
    assert.equal(write.response.status, 401);
  });

  test("signup hashes passwords and returns only a safe profile", async () => {
    clientA = new TestClient();
    const { response, result } = await clientA.register("User A", "USERA@example.test", password);
    assert.equal(response.status, 201);
    assert.equal(result.user.email, "usera@example.test");
    assert.equal(Object.hasOwn(result.user, "passwordHash"), false);
    userA = await User.findById(result.user.id).select("+passwordHash");
    assert.notEqual(userA.passwordHash, password);
    assert.equal(await require("bcryptjs").compare(password, userA.passwordHash), true);
    const cookieAttributes = response.headers.get("set-cookie");
    assert.match(cookieAttributes, /HttpOnly/i);
    assert.match(cookieAttributes, /SameSite=Lax/i);
  });

  test("signup stores a validated profile image outside public static files", async () => {
    const client = new TestClient();
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const { response, result } = await client.register("Image User", "image@example.test", password, {
      bytes: png, type: "image/png", name: "../../portrait.png",
    });
    assert.equal(response.status, 201);
    assert.match(result.user.profileImage, /^\/api\/profile-image\/[a-f0-9-]+\.png$/);
    const savedUser = await User.findById(result.user.id);
    assert.equal(savedUser.profileImage, result.user.profileImage);
    const ownImage = await fetch(`${baseUrl}${result.user.profileImage}`, { headers: { Cookie: client.cookie } });
    assert.equal(ownImage.status, 200);
    assert.equal(ownImage.headers.get("content-type"), "image/png");
    const dashboardProfile = await client.request("/api/auth/me");
    assert.equal(dashboardProfile.result.user.profileImage, result.user.profileImage);
    const stranger = new TestClient();
    await stranger.register("Image Stranger", "image-stranger@example.test");
    const denied = await fetch(`${baseUrl}${result.user.profileImage}`, { headers: { Cookie: stranger.cookie } });
    assert.equal(denied.status, 404);
  });

  test("profile upload rejects unsupported contents and oversized files", async () => {
    const invalid = new TestClient();
    const invalidResult = await invalid.register("Bad Image", "bad-image@example.test", password, {
      bytes: Buffer.from("not an image"), type: "image/png", name: "fake.png",
    });
    assert.equal(invalidResult.response.status, 400);
    const oversized = new TestClient();
    const tooLarge = await oversized.register("Large Image", "large-image@example.test", password, {
      bytes: Buffer.alloc(2 * 1024 * 1024 + 1, 0), type: "image/jpeg", name: "large.jpg",
    });
    assert.equal(tooLarge.response.status, 413);
  });

  test("duplicate normalized email is rejected", async () => {
    const duplicate = new TestClient();
    const { response } = await duplicate.register("Duplicate", "  usera@EXAMPLE.test  ", password);
    assert.equal(response.status, 400);
  });

  test("incorrect password receives a generic login error", async () => {
    const client = new TestClient();
    const { response, result } = await client.login("usera@example.test", "incorrect password");
    assert.equal(response.status, 401);
    assert.equal(result.message, "Email or password is incorrect.");
  });

  test("registration enforces the password length policy", async () => {
    const client = new TestClient();
    const { response } = await client.register("Weak Password", "weak@example.test", "short");
    assert.equal(response.status, 400);
  });

  test("signup and login rotate the server-side session ID", async () => {
    const client = new TestClient();
    await client.getCsrf();
    const oldCookie = client.cookie;
    const oldCsrfToken = client.csrfToken;
    const { response } = await client.request("/api/auth/login", {
      method: "POST",
      body: { email: "usera@example.test", password },
    });
    assert.equal(response.status, 200);
    assert.notEqual(client.cookie, oldCookie);
    assert.notEqual(client.csrfToken, oldCsrfToken);
    clientA = client;
    userA = await User.findOne({ email: "usera@example.test" });
  });

  test("CSRF token is required for authenticated state changes", async () => {
    const { response } = await clientA.request("/api/trips", {
      method: "POST",
      csrf: false,
      body: { name: "No token", destination: "Nowhere" },
    });
    assert.equal(response.status, 403);
  });

  test("state-changing requests reject a foreign Origin", async () => {
    const { response } = await clientA.request("/api/trips", {
      method: "POST",
      origin: "https://attacker.example",
      body: { name: "Blocked", destination: "Nowhere" },
    });
    assert.equal(response.status, 403);
  });

  test("trip creation assigns the session owner and reads only that user's trips", async () => {
    const { response, result } = await clientA.request("/api/trips", {
      method: "POST",
      body: {
        name: "User A trip",
        destination: "Agra",
        startDate: "2027-01-10",
        endDate: "2027-01-12",
        travellers: 1,
        budget: 10000,
        owner: "000000000000000000000001",
      },
    });
    assert.equal(response.status, 201);
    tripAId = result.data._id;
    const storedTrip = await Trip.findById(tripAId).select("+owner");
    assert.equal(String(storedTrip.owner), String(userA._id));
    assert.notEqual(String(storedTrip.owner), "000000000000000000000001");
    const ownTrips = await clientA.request("/api/trips");
    assert.equal(ownTrips.result.count, 1);
  });

  test("second account cannot read another user's trip", async () => {
    clientB = new TestClient();
    const { response, result } = await clientB.register("User B", "userb@example.test", password);
    assert.equal(response.status, 201);
    userB = await User.findById(result.user.id);
    const { response: readResponse } = await clientB.request(`/api/trips/${tripAId}`);
    assert.equal(readResponse.status, 404);
    const ownTrips = await clientB.request("/api/trips");
    assert.equal(ownTrips.result.count, 0);
  });

  test("second account cannot edit another user's trip", async () => {
    const { response } = await clientB.request(`/api/trips/${tripAId}`, {
      method: "PUT",
      body: { name: "Stolen edit" },
    });
    assert.equal(response.status, 404);
    assert.equal((await Trip.findById(tripAId)).name, "User A trip");
  });

  test("second account cannot delete another user's trip", async () => {
    const { response } = await clientB.request(`/api/trips/${tripAId}`, { method: "DELETE", body: {} });
    assert.equal(response.status, 404);
    assert.ok(await Trip.findById(tripAId));
  });

  test("trip dates reject past starts and invalid end order on the server", async () => {
    const past = await clientA.request("/api/trips", { method: "POST", body: { name: "Past trip", destination: "Agra", startDate: "2000-01-01", endDate: "2000-01-02", travellers: 1, budget: 1000 } });
    assert.equal(past.response.status, 400);
    assert.match(past.result.message, /Past dates cannot be selected/);
    const reversed = await clientA.request("/api/trips", { method: "POST", body: { name: "Reversed trip", destination: "Agra", startDate: "2027-01-02", endDate: "2027-01-01", travellers: 1, budget: 1000 } });
    assert.equal(reversed.response.status, 400);
  });

  test("people discovery is private, searchable, and omits account secrets", async () => {
    const anonymous = await new TestClient().request("/api/v1/users/discover?search=User");
    assert.equal(anonymous.response.status, 401);
    const found = await clientA.request("/api/v1/users/discover?search=user&page=1&limit=12");
    assert.equal(found.response.status, 200);
    assert.ok(found.result.data.users.some(person => person.id === String(userB._id)));
    assert.equal(found.result.data.users.some(person => person.id === String(userA._id)), false);
    assert.equal(Object.hasOwn(found.result.data.users[0], "email"), false);
    assert.equal(Object.hasOwn(found.result.data.users[0], "passwordHash"), false);
    assert.match(userA.username, /^user-a-/);
  });

  test("profile edits validate fields and remain private to the signed-in user", async () => {
    const updated = await clientA.request("/api/auth/profile", { method: "PUT", body: { name: "Updated User A", username: "updated-user-a", age: 34, phone: "+91 98765 43210" } });
    assert.equal(updated.response.status, 200);
    assert.equal(updated.result.user.age, 34);
    assert.equal(updated.result.user.phone, "+91 98765 43210");
    assert.equal(Object.hasOwn(updated.result.user, "passwordHash"), false);
    const invalidAge = await clientA.request("/api/auth/profile", { method: "PUT", body: { name: "Updated User A", username: "updated-user-a", age: 0, phone: "" } });
    assert.equal(invalidAge.response.status, 400);
    const stranger = await clientB.request("/api/auth/profile", { method: "PUT", body: { name: "Updated User A", username: "updated-user-a", age: 34, phone: "" } });
    assert.equal(stranger.response.status, 409);
    assert.equal((await User.findById(userB._id)).name, "User B");
  });

  test("invitations can be sent, accepted, cancelled, and queried by their participants", async () => {
    const unauthenticated = await new TestClient().request("/api/v1/invitations", {
      method: "POST", body: { receiverId: String(userB._id) },
    });
    assert.equal(unauthenticated.response.status, 401);

    const selfInvite = await clientA.request("/api/v1/invitations", {
      method: "POST", body: { receiverId: String(userA._id) },
    });
    assert.equal(selfInvite.response.status, 400);
    const sent = await clientA.request("/api/v1/invitations", {
      method: "POST", body: { receiverId: String(userB._id) },
    });
    assert.equal(sent.response.status, 201);
    const invitationId = sent.result.data.id;
    assert.equal((await clientA.request("/api/v1/invitations", {
      method: "POST", body: { receiverId: String(userB._id) },
    })).response.status, 409);
    const received = await clientB.request("/api/v1/invitations/received");
    assert.equal(received.result.data[0].user.id, String(userA._id));
    assert.equal((await clientB.request("/api/v1/invitations/count")).result.data.count, 1);

    const forbidden = await clientA.request(`/api/v1/invitations/${invitationId}/accept`, { method: "PATCH", body: {} });
    assert.equal(forbidden.response.status, 404);
    const accepted = await clientB.request(`/api/v1/invitations/${invitationId}/accept`, { method: "PATCH", body: {} });
    assert.equal(accepted.response.status, 200);
    assert.equal((await clientB.request("/api/v1/invitations/count")).result.data.count, 0);
    const connected = await clientA.request(`/api/v1/users/${userB._id}`);
    assert.equal(connected.result.data.status, "connected");
    assert.equal((await clientA.request("/api/v1/invitations/sent")).result.data[0].status, "accepted");
    assert.equal((await Invitation.findById(invitationId)).status, "accepted");
  });

  test("accepted connections can collaborate with owner-managed viewer and editor permissions", async () => {
    const added = await clientA.request(`/api/trips/${tripAId}/collaborators`, { method: "POST", body: { userId: String(userB._id), role: "editor" } });
    assert.equal(added.response.status, 200);
    const shared = await clientB.request(`/api/trips/${tripAId}`);
    assert.equal(shared.response.status, 200);
    assert.equal(shared.result.data.accessRole, "editor");
    assert.equal(shared.result.data.isOwner, false);
    const edited = await clientB.request(`/api/trips/${tripAId}`, { method: "PUT", body: { itinerary: [{ date: "2027-01-10", activities: [{ name: "Visit a museum" }] }] } });
    assert.equal(edited.response.status, 200);
    const viewer = await clientA.request(`/api/trips/${tripAId}/collaborators`, { method: "POST", body: { userId: String(userB._id), role: "viewer" } });
    assert.equal(viewer.response.status, 200);
    const denied = await clientB.request(`/api/trips/${tripAId}`, { method: "PUT", body: { name: "Unauthorized viewer edit" } });
    assert.equal(denied.response.status, 403);
    const forbiddenManagement = await clientB.request(`/api/trips/${tripAId}/collaborators/${userA._id}`, { method: "DELETE", body: {} });
    assert.equal(forbiddenManagement.response.status, 404);
  });

  test("rejected invitations can be sent again and then cancelled by their sender", async () => {
    const clientC = new TestClient();
    const registeredC = await clientC.register("User C", "userc@example.test", password);
    const rejected = await clientC.request("/api/v1/invitations", {
      method: "POST", body: { receiverId: String(userA._id) },
    });
    assert.equal(rejected.response.status, 201);
    const invitationId = rejected.result.data.id;
    const noLongerPending = await clientA.request(`/api/v1/invitations/${invitationId}/reject`, { method: "PATCH", body: {} });
    assert.equal(noLongerPending.response.status, 200);
    const resent = await clientC.request("/api/v1/invitations", {
      method: "POST", body: { receiverId: String(userA._id) },
    });
    assert.equal(resent.response.status, 200);
    assert.equal(resent.result.data.id, invitationId);
    const forbidden = await clientA.request(`/api/v1/invitations/${invitationId}/cancel`, { method: "PATCH", body: {} });
    assert.equal(forbidden.response.status, 404);
    const cancelled = await clientC.request(`/api/v1/invitations/${invitationId}/cancel`, { method: "PATCH", body: {} });
    assert.equal(cancelled.response.status, 200);
    assert.equal((await Invitation.findById(invitationId)).status, "cancelled");
  });

  test("versioned checklist API creates, updates, lists, and deletes owner-scoped items", async () => {
    const created = await clientA.request("/api/v1/checklist", {
      method: "POST", body: { name: "Passport", tripId: tripAId, packed: false, category: "Documents" },
    });
    assert.equal(created.response.status, 201);
    packingItemAId = created.result.data._id;
    const listed = await clientA.request(`/api/v1/checklist?tripId=${tripAId}`);
    assert.equal(listed.result.count, 1);
    assert.equal(listed.result.data[0].name, "Passport");
    assert.equal(listed.result.data[0].tripId, tripAId);
    const updated = await clientA.request(`/api/v1/checklist/${packingItemAId}`, {
      method: "PUT", body: { name: "Passport and visa", packed: true },
    });
    assert.equal(updated.response.status, 200);
    assert.equal(updated.result.data.packed, true);
    const denied = await clientB.request(`/api/v1/checklist/${packingItemAId}`, { method: "DELETE", body: {} });
    assert.equal(denied.response.status, 404);
    const removed = await clientA.request(`/api/v1/checklist/${packingItemAId}`, { method: "DELETE", body: {} });
    assert.equal(removed.response.status, 200);
    assert.equal((await clientA.request("/api/v1/checklist")).result.count, 0);
  });

  test("versioned expense API creates, updates, lists, and deletes owner-scoped expenses", async () => {
    const created = await clientA.request("/api/v1/expenses", {
      method: "POST", body: { description: "Train ticket", amount: 1200, category: "Transport", tripId: tripAId },
    });
    assert.equal(created.response.status, 201);
    expenseAId = created.result.data._id;
    const listed = await clientA.request("/api/v1/expenses");
    assert.equal(listed.result.count, 1);
    assert.equal(listed.result.data[0].tripId, tripAId);
    const updated = await clientA.request(`/api/v1/expenses/${expenseAId}`, {
      method: "PUT", body: { description: "Return train ticket", amount: 1400, category: "Transport", tripId: "" },
    });
    assert.equal(updated.response.status, 200);
    assert.equal(updated.result.data.amount, 1400);
    assert.equal(updated.result.data.tripId, "");
    const denied = await clientB.request(`/api/v1/expenses/${expenseAId}`, { method: "DELETE", body: {} });
    assert.equal(denied.response.status, 404);
    const removed = await clientA.request(`/api/v1/expenses/${expenseAId}`, { method: "DELETE", body: {} });
    assert.equal(removed.response.status, 200);
    assert.equal((await clientA.request("/api/v1/expenses")).result.count, 0);
  });

  test("owned trips update their dates and disappear after deletion", async () => {
    const updated = await clientA.request(`/api/v1/trips/${tripAId}`, {
      method: "PUT",
      body: { startDate: "2027-01-11", endDate: "2027-01-14" },
    });
    assert.equal(updated.response.status, 200);
    assert.equal(String(updated.result.data.startDate).slice(0, 10), "2027-01-11");
    assert.equal(String(updated.result.data.endDate).slice(0, 10), "2027-01-14");
    const persisted = await clientA.request(`/api/v1/trips/${tripAId}`);
    assert.equal(String(persisted.result.data.startDate).slice(0, 10), "2027-01-11");
    const removed = await clientA.request(`/api/v1/trips/${tripAId}`, { method: "DELETE", body: {} });
    assert.equal(removed.response.status, 200);
    assert.equal((await clientA.request("/api/v1/trips")).result.count, 0);
  });

  test("ownerless legacy trips remain intact and hidden", async () => {
    const legacy = await Trip.collection.insertOne({
      name: "Legacy ownerless trip",
      destination: "Legacy destination",
      startDate: new Date("2027-02-01T00:00:00.000Z"),
      endDate: new Date("2027-02-02T00:00:00.000Z"),
      travellers: 1,
      budget: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const { result } = await clientA.request("/api/trips");
    assert.equal(result.data.some(trip => trip._id === String(legacy.insertedId)), false);
    assert.ok(await Trip.collection.findOne({ _id: legacy.insertedId }));
  });

  test("server-side absolute expiry rejects an aged session", async () => {
    const cookieValue = decodeURIComponent(clientA.cookie.split("=")[1]);
    const sessionId = signature.unsign(cookieValue.slice(2), process.env.SESSION_SECRET);
    assert.ok(sessionId);
    const sessions = mongoose.connection.collection("triplite_sessions");
    const record = await sessions.findOne({ _id: sessionId });
    assert.ok(record);
    const storedSession = JSON.parse(record.session);
    storedSession.authenticatedAt = Date.now() - 13 * 60 * 60 * 1000;
    await sessions.updateOne({ _id: sessionId }, { $set: { session: JSON.stringify(storedSession) } });
    const pageResponse = await fetch(baseUrl, { headers: { Cookie: clientA.cookie } });
    assert.equal(pageResponse.status, 200);
    assert.match(pageResponse.headers.get("content-type"), /text\/html/i);
    const { response } = await clientA.request("/api/auth/me");
    assert.equal(response.status, 401);
  });

  test("logout destroys the session", async () => {
    const client = new TestClient();
    const { response } = await client.login("userb@example.test", password);
    assert.equal(response.status, 200);
    const logout = await client.request("/api/auth/logout", { method: "POST", body: {} });
    assert.equal(logout.response.status, 200);
    const profile = await client.request("/api/auth/me");
    assert.equal(profile.response.status, 401);
  });
}
