process.env.JWT_SECRET = "test-secret-with-more-than-thirty-two-bytes";

const assert = require("node:assert/strict");
const { once } = require("node:events");
const express = require("express");
const jwt = require("jsonwebtoken");
const test = require("node:test");

const Admin = require("../models/Admin");
const apiRoutes = require("../routes/api");

const startServer = async (t) => {
  const app = express();
  app.use(express.json());
  app.use("/api", apiRoutes);

  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));

  return `http://127.0.0.1:${server.address().port}`;
};

const adminHeaders = () => ({
  authorization: `Bearer ${jwt.sign(
    { userId: "admin-id", role: "admin" },
    process.env.JWT_SECRET,
    { expiresIn: "1h" },
  )}`,
  "content-type": "application/json",
});

const mockAdminAuth = (t) => {
  const originalFindById = Admin.findById;
  Admin.findById = () => ({
    select: async () => ({
      role: "admin",
      isActive: true,
      email: "admin@example.test",
    }),
  });
  t.after(() => {
    Admin.findById = originalFindById;
  });
};

test("translation requests English-to-Hindi MyMemory and returns its translation", async (t) => {
  mockAdminAuth(t);
  const originalFetch = global.fetch;
  let capturedUrl;
  global.fetch = async (url) => {
    capturedUrl = url;
    return {
      ok: true,
      status: 200,
      json: async () => ({
        responseStatus: 200,
        responseData: { translatedText: "परीक्षा शुरू होती है।" },
      }),
    };
  };
  t.after(() => {
    global.fetch = originalFetch;
  });

  const baseUrl = await startServer(t);
  const response = await originalFetch(`${baseUrl}/api/translate`, {
    method: "POST",
    headers: adminHeaders(),
    body: JSON.stringify({ text: "The exam begins.", target: "hi" }),
  });
  const body = await response.json();
  const providerUrl = new URL(capturedUrl);

  assert.equal(response.status, 200);
  assert.equal(body.translated, "परीक्षा शुरू होती है।");
  assert.equal(providerUrl.searchParams.get("q"), "The exam begins.");
  assert.equal(providerUrl.searchParams.get("langpair"), "en|hi");
});

test("translation reports when MyMemory free quota is exhausted", async (t) => {
  mockAdminAuth(t);
  const originalFetch = global.fetch;
  global.fetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      responseStatus: 200,
      quotaFinished: true,
    }),
  });
  t.after(() => {
    global.fetch = originalFetch;
  });

  const baseUrl = await startServer(t);
  const response = await originalFetch(`${baseUrl}/api/translate`, {
    method: "POST",
    headers: adminHeaders(),
    body: JSON.stringify({ text: "The exam begins.", target: "hi" }),
  });
  const body = await response.json();

  assert.equal(response.status, 429);
  assert.match(body.message, /free translation limit.*try again later/i);
});
