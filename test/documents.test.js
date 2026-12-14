process.env.JWT_SECRET = "test-secret-with-more-than-thirty-two-bytes";

const assert = require("node:assert/strict");
const { once } = require("node:events");
const express = require("express");
const jwt = require("jsonwebtoken");
const test = require("node:test");

const Admin = require("../models/Admin");
const BioData = require("../models/BioData");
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

const tokenFor = (userId, role) =>
  jwt.sign({ userId, role }, process.env.JWT_SECRET, { expiresIn: "1h" });

const restore = (t, originals) =>
  t.after(() => {
    Admin.findById = originals.adminFindById;
    BioData.findById = originals.bioFindById;
  });

test("all trainee and admin document routes require the matching valid role", async (t) => {
  const originals = {
    adminFindById: Admin.findById,
    bioFindById: BioData.findById,
  };
  restore(t, originals);
  const baseUrl = await startServer(t);
  const traineeId = "aaaaaaaaaaaaaaaaaaaaaaaa";
  const documentId = "bbbbbbbbbbbbbbbbbbbbbbbb";
  const routes = [
    { method: "GET", path: "/api/user/documents" },
    { method: "POST", path: "/api/user/documents" },
    { method: "GET", path: `/api/user/documents/${documentId}/file` },
    { method: "DELETE", path: `/api/user/documents/${documentId}` },
    { method: "GET", path: `/api/admin/users/${traineeId}/documents` },
    {
      method: "GET",
      path: `/api/admin/users/${traineeId}/documents/${documentId}/file`,
    },
  ];

  for (const route of routes) {
    const response = await fetch(`${baseUrl}${route.path}`, {
      method: route.method,
    });
    assert.equal(response.status, 401, `${route.method} ${route.path}`);
  }

  const adminToken = tokenFor("admin-id", "admin");
  const traineeToken = tokenFor(traineeId, "user");
  for (const route of routes.slice(0, 4)) {
    const response = await fetch(`${baseUrl}${route.path}`, {
      method: route.method,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(response.status, 403, `${route.method} ${route.path}`);
  }
  for (const route of routes.slice(4)) {
    const response = await fetch(`${baseUrl}${route.path}`, {
      headers: { authorization: `Bearer ${traineeToken}` },
    });
    assert.equal(response.status, 403, `${route.method} ${route.path}`);
  }
});

test("trainees use the user documents route and admins use the admin route", async (t) => {
  const originals = {
    adminFindById: Admin.findById,
    bioFindById: BioData.findById,
  };
  restore(t, originals);

  const traineeId = "aaaaaaaaaaaaaaaaaaaaaaaa";
  const adminId = "cccccccccccccccccccccccc";
  const documents = [
    {
      _id: "bbbbbbbbbbbbbbbbbbbbbbbb",
      label: "Identity proof",
      originalName: "identity.pdf",
    },
  ];
  Admin.findById = (id) => ({
    select: async () => ({
      role: "admin",
      isActive: true,
      email: "admin@example.test",
      _id: id,
    }),
  });
  BioData.findById = (id) => ({
    select: async (fields) => {
      if (fields.includes("status")) {
        return {
          _id: id,
          status: "verified",
          mobileNumber: "1234567890",
          nameEnglish: "Trainee One",
          classId: null,
          mustChangePassword: false,
        };
      }
      return {
        _id: id,
        nameEnglish: "Trainee One",
        documents,
      };
    },
  });

  const baseUrl = await startServer(t);
  const traineeResponse = await fetch(`${baseUrl}/api/user/documents`, {
    headers: {
      authorization: `Bearer ${tokenFor(traineeId, "user")}`,
    },
  });
  const traineeBody = await traineeResponse.json();
  assert.equal(traineeResponse.status, 200);
  assert.deepEqual(traineeBody.documents, documents);

  const adminResponse = await fetch(
    `${baseUrl}/api/admin/users/${traineeId}/documents`,
    {
      headers: {
        authorization: `Bearer ${tokenFor(adminId, "admin")}`,
      },
    },
  );
  const adminBody = await adminResponse.json();
  assert.equal(adminResponse.status, 200);
  assert.equal(adminBody.name, "Trainee One");
  assert.deepEqual(adminBody.documents, documents);
});
