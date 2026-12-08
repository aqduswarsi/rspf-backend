process.env.JWT_SECRET = "test-secret-with-more-than-thirty-two-bytes";

const assert = require("node:assert/strict");
const { once } = require("node:events");
const express = require("express");
const jwt = require("jsonwebtoken");
const test = require("node:test");

const Admin = require("../models/Admin");
const BioData = require("../models/BioData");
const Gallery = require("../models/Gallery");
const GalleryFolder = require("../models/GalleryFolder");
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

const userHeaders = () => ({
  authorization: `Bearer ${jwt.sign(
    { userId: "user-id", role: "user" },
    process.env.JWT_SECRET,
    { expiresIn: "1h" },
  )}`,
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

test("gallery image deletion moves the record into Bin", async (t) => {
  mockAdminAuth(t);
  const originalFindOneAndUpdate = Gallery.findOneAndUpdate;
  let capturedFilter;
  let capturedUpdate;
  Gallery.findOneAndUpdate = async (filter, update) => {
    capturedFilter = filter;
    capturedUpdate = update;
    return { _id: "image-id", ...update.$set };
  };
  t.after(() => {
    Gallery.findOneAndUpdate = originalFindOneAndUpdate;
  });

  const baseUrl = await startServer(t);
  const response = await fetch(`${baseUrl}/api/gallery/image-id`, {
    method: "DELETE",
    headers: adminHeaders(),
  });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.data._id, "image-id");
  assert.deepEqual(capturedFilter, { _id: "image-id", deletedAt: null });
  assert.ok(capturedUpdate.$set.deletedAt instanceof Date);
  assert.equal(capturedUpdate.$set.deletedByFolder, null);
});

test("gallery Bin returns deleted images and folders", async (t) => {
  mockAdminAuth(t);
  const originals = {
    imageFind: Gallery.find,
    folderFind: GalleryFolder.find,
  };
  Gallery.find = (filter) => ({
    sort: async () => {
      assert.deepEqual(filter, {
        deletedAt: { $ne: null },
      });
      return [
        { _id: "deleted-image", deletedByFolder: null },
        { _id: "folder-image", deletedByFolder: "deleted-folder" },
      ];
    },
  });
  GalleryFolder.find = (filter) => ({
    sort: async () => {
      assert.deepEqual(filter, { deletedAt: { $ne: null } });
      return [{ _id: "deleted-folder" }];
    },
  });
  t.after(() => {
    Gallery.find = originals.imageFind;
    GalleryFolder.find = originals.folderFind;
  });

  const baseUrl = await startServer(t);
  const response = await fetch(`${baseUrl}/api/gallery/bin`, {
    headers: adminHeaders(),
  });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.images[0]._id, "deleted-image");
  assert.equal(body.folders[0]._id, "deleted-folder");
  assert.equal(body.folders[0].images[0]._id, "folder-image");
});

test("permanently deleting a Bin image only deletes a standalone deleted image", async (t) => {
  mockAdminAuth(t);
  const originalFindOneAndDelete = Gallery.findOneAndDelete;
  let capturedFilter;
  Gallery.findOneAndDelete = async (filter) => {
    capturedFilter = filter;
    return { _id: "deleted-image" };
  };
  t.after(() => {
    Gallery.findOneAndDelete = originalFindOneAndDelete;
  });

  const baseUrl = await startServer(t);
  const response = await fetch(
    `${baseUrl}/api/gallery/deleted-image/permanent`,
    { method: "DELETE", headers: adminHeaders() },
  );
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.message, "Photo permanently deleted");
  assert.deepEqual(capturedFilter, {
    _id: "deleted-image",
    deletedAt: { $ne: null },
    deletedByFolder: null,
  });
});

test("permanently deleting a Bin folder also deletes its deleted photos", async (t) => {
  mockAdminAuth(t);
  const originals = {
    folderFindOne: GalleryFolder.findOne,
    imageDeleteMany: Gallery.deleteMany,
    folderFindOneAndDelete: GalleryFolder.findOneAndDelete,
  };
  const folder = { _id: "deleted-folder", deletedAt: new Date() };
  let imageFilter;
  let folderDeleteFilter;
  GalleryFolder.findOne = async () => folder;
  Gallery.deleteMany = async (filter) => {
    imageFilter = filter;
    return { deletedCount: 2 };
  };
  GalleryFolder.findOneAndDelete = async (filter) => {
    folderDeleteFilter = filter;
    return folder;
  };
  t.after(() => {
    GalleryFolder.findOne = originals.folderFindOne;
    Gallery.deleteMany = originals.imageDeleteMany;
    GalleryFolder.findOneAndDelete = originals.folderFindOneAndDelete;
  });

  const baseUrl = await startServer(t);
  const response = await fetch(
    `${baseUrl}/api/gallery/folders/deleted-folder/permanent`,
    { method: "DELETE", headers: adminHeaders() },
  );
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.deletedImages, 2);
  assert.deepEqual(imageFilter, {
    deletedByFolder: folder._id,
    deletedAt: { $ne: null },
  });
  assert.deepEqual(folderDeleteFilter, {
    _id: folder._id,
    deletedAt: { $ne: null },
  });
});

test("deleting a gallery folder moves its active images into Bin with it", async (t) => {
  mockAdminAuth(t);
  const originals = {
    folderFindOne: GalleryFolder.findOne,
    imageUpdateMany: Gallery.updateMany,
  };
  const folder = {
    _id: "folder-id",
    name: "Training",
    deletedAt: null,
    async save() {},
  };
  let capturedFilter;
  let capturedUpdate;
  GalleryFolder.findOne = async () => folder;
  Gallery.updateMany = async (filter, update) => {
    capturedFilter = filter;
    capturedUpdate = update;
    return { modifiedCount: 2 };
  };
  t.after(() => {
    GalleryFolder.findOne = originals.folderFindOne;
    Gallery.updateMany = originals.imageUpdateMany;
  });

  const baseUrl = await startServer(t);
  const response = await fetch(`${baseUrl}/api/gallery/folders/folder-id`, {
    method: "DELETE",
    headers: adminHeaders(),
  });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.deletedImages, 2);
  assert.deepEqual(capturedFilter, { category: "Training", deletedAt: null });
  assert.equal(capturedUpdate.$set.deletedByFolder, folder._id);
  assert.ok(capturedUpdate.$set.deletedAt instanceof Date);
  assert.ok(folder.deletedAt instanceof Date);
});

test("restoring a gallery folder restores the images moved with it", async (t) => {
  mockAdminAuth(t);
  const originals = {
    folderFindOne: GalleryFolder.findOne,
    imageUpdateMany: Gallery.updateMany,
  };
  const folder = {
    _id: "folder-id",
    name: "Training",
    deletedAt: new Date(),
    async save() {},
  };
  let capturedFilter;
  let capturedUpdate;
  GalleryFolder.findOne = async () => folder;
  Gallery.updateMany = async (filter, update) => {
    capturedFilter = filter;
    capturedUpdate = update;
    return { modifiedCount: 2 };
  };
  t.after(() => {
    GalleryFolder.findOne = originals.folderFindOne;
    Gallery.updateMany = originals.imageUpdateMany;
  });

  const baseUrl = await startServer(t);
  const response = await fetch(
    `${baseUrl}/api/gallery/folders/folder-id/restore`,
    {
      method: "PATCH",
      headers: adminHeaders(),
    },
  );
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.restoredImages, 2);
  assert.equal(folder.deletedAt, null);
  assert.deepEqual(capturedFilter, {
    deletedByFolder: "folder-id",
    deletedAt: { $ne: null },
  });
  assert.deepEqual(capturedUpdate.$set, {
    deletedAt: null,
    deletedByFolder: null,
  });
});

test("deleted gallery images are excluded from the user gallery", async (t) => {
  const originals = {
    bioFindById: BioData.findById,
    folderFind: GalleryFolder.find,
    imageFind: Gallery.find,
  };
  BioData.findById = () => ({
    select: async () => ({
      status: "verified",
      mobileNumber: "1234567890",
      email: "user@example.test",
      nameEnglish: "Test User",
    }),
  });
  GalleryFolder.find = () => ({
    select: async () => [
      { name: "Training", description: "Training photos", isPublished: true },
    ],
  });
  let capturedFilter;
  Gallery.find = (filter) => {
    capturedFilter = filter;
    return {
      sort: async () => [
        {
          category: "Training",
          toObject: () => ({ _id: "active-image", category: "Training" }),
        },
      ],
    };
  };
  t.after(() => {
    BioData.findById = originals.bioFindById;
    GalleryFolder.find = originals.folderFind;
    Gallery.find = originals.imageFind;
  });

  const baseUrl = await startServer(t);
  const response = await fetch(`${baseUrl}/api/user/gallery`, {
    headers: userHeaders(),
  });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(capturedFilter.deletedAt, null);
  assert.equal(body[0]._id, "active-image");
});

test("gallery soft-deleted records have 30-day MongoDB TTL indexes", () => {
  for (const model of [Gallery, GalleryFolder]) {
    const ttlIndex = model.schema
      .indexes()
      .find(([, options]) => options.expireAfterSeconds !== undefined);
    assert.ok(ttlIndex);
    assert.equal(ttlIndex[1].expireAfterSeconds, 30 * 24 * 60 * 60);
  }
});
