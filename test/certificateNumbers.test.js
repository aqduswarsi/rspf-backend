const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const express = require("express");
const { once } = require("node:events");
const Certificate = require("../models/Certificate");
const Training = require("../models/TrainingCertificate");
const { normalize } = require("../utils/certificateNumbers");

test("both certificate schemas index only managed numbers", () => {
  assert.equal(normalize(" abc-1 "), "ABC-1");
  for (const Model of [Certificate, Training]) {
    const [, options] = Model.schema.indexes().find(([keys]) => keys.numberKey);
    assert.equal(options.unique, true);
    assert.deepEqual(options.partialFilterExpression, { numberKey: { $type: "string" } });
  }
});

const uri = process.env.CERT_TEST_MONGO_URI;
test("legacy data, concurrent issuance, bulk failures and safe backfills", { skip: !uri }, async t => {
  const dbName = "cert_test_" + new mongoose.Types.ObjectId();
  await mongoose.connect(uri, { dbName, autoIndex: false });
  t.after(async () => {
    await mongoose.connection.db.dropDatabase();
    await mongoose.disconnect();
  });
  const year = new Date().getUTCFullYear();
  const first = `CERT-${year}-0001`;
  await Certificate.collection.insertMany([
    { certificateId: "Old" }, { certificateId: "Old" }, { certificateId: first },
    {}, { certificateId: "" }, { certificateId: "   " }, { certificateId: null },
  ]);
  await Training.collection.insertMany([{ certificateId: "Old" }, {}]);
  await Promise.all([Certificate.createIndexes(), Training.createIndexes()]);
  const app = express();
  app.use(express.json(), (req, res, next) => {
    req.user = { email: "test@example.com" };
    next();
  }, require("../routes/admin/operations"));
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise(resolve => server.close(resolve)));
  const post = async (path, data = {}) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/${path}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data),
    });
    return { status: response.status, ...await response.json() };
  };
  const completion = { name: "A", courseName: "Math", completedOn: "2025-01-01" };
  const training = { traineeName: "B", trainingCourse: "Arts" };
  const paths = ["certificates", "training-certificates"];
  const rows = [completion, training];
  const requests = await Promise.all(Array.from({ length: 20 }, (_, i) =>
    post(paths[i % 2], rows[i % 2])));
  const numbers = requests.map(result => result.data.certificateId);
  assert.equal(new Set(numbers).size, 20);
  assert.ok(!numbers.includes(first));
  assert.ok(numbers.includes(`CERT-${year}-0002`));
  assert.ok(numbers.includes(`TC-${year}-0001`));
  const race = await Promise.all(paths.map((path, i) =>
    post(path, { ...rows[i], certificateId: i ? "manual" : " MANUAL " })));
  assert.deepEqual(race.map(r => r.status).sort(), [201, 409]);
  for (const [i, path] of paths.entries()) {
    const result = await post(path + "/bulk", {
      certificates: ["", " old ", "manual", "custom" + i, "custom" + i]
        .map(certificateId => ({ ...rows[i], certificateId })),
    });
    assert.equal(result.created, 2);
    assert.deepEqual(result.failed.map(f => f.row), [2, 3, 5]);
    const run = () => post(path + "/number-missing");
    const counts = await Promise.all([run(), run()]);
    assert.equal(counts[0].numbered + counts[1].numbered, i ? 1 : 4);
    assert.equal((await run()).numbered, 0);
  }
  assert.equal(await Certificate.countDocuments({ certificateId: "Old" }), 2);
  assert.equal(await Training.countDocuments({ certificateId: "Old" }), 1);
  assert.equal(await Certificate.countDocuments({ certificateId: first }), 1);
});
