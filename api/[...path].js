// Vercel catch-all function: reuse the existing Express API and Mongo-backed sessions.
const { app } = require("../server/server");

module.exports = app;
