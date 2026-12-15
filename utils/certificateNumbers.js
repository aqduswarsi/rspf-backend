const mongoose = require("mongoose");

const normalize = value => String(value ?? "").trim().toUpperCase();
const blank = { $or: [{ certificateId: null }, { certificateId: /^\s*$/ }] };

// Only pre-migration rows lack a key. Never rewrite them to build the index.
async function legacyNumbers() {
  const keys = new Set();
  for (const Model of [require("../models/Certificate"), require("../models/TrainingCertificate")]) {
    const rows = Model.find({ numberKey: { $exists: false } }, "certificateId").lean().cursor();
    for await (const row of rows) {
      const key = normalize(row.certificateId);
      if (key) keys.add(key);
    }
  }
  return keys;
}

let legacy;
async function reserve(Model, manual, owner) {
  legacy ??= legacyNumbers().catch(error => {
    legacy = undefined;
    throw error;
  });
  const existing = await legacy;
  const db = mongoose.connection.db;
  const prefix = Model.modelName === "Certificate" ? "CERT" : "TC";
  const series = `${prefix}-${new Date().getUTCFullYear()}`;
  while (true) {
    let certificateId = manual;
    if (!manual) {
      const counter = await db.collection("certificateCounters").findOneAndUpdate(
        { _id: series }, { $inc: { value: 1 } },
        { upsert: true, returnDocument: "after", includeResultMetadata: false },
      );
      certificateId = `${series}-${String(counter.value).padStart(4, "0")}`;
    }
    const numberKey = normalize(certificateId);
    if (!existing.has(numberKey)) {
      try {
        // MongoDB's unique _id index arbitrates concurrent claims across BOTH types.
        // Retain issued numbers even after deletion or an ambiguous write failure.
        await db.collection("certificateNumbers").insertOne({ _id: numberKey, owner });
        return { certificateId, numberKey };
      } catch (error) {
        if (error.code !== 11000) throw error;
      }
    }
    if (manual) {
      throw Object.assign(new Error(`Certificate number "${manual}" is already in use`), { status: 409 });
    }
  }
}

function certificateNumbering(schema) {
  schema.add({
    certificateId: { type: String, trim: true },
    numberKey: { type: String, select: false },
    duration: { type: String, trim: true, default: "" },
  });
  schema.index(
    { numberKey: 1 },
    { unique: true, partialFilterExpression: { numberKey: { $type: "string" } } },
  );
  // Mongoose runs validation before this hook, so invalid rows remain retryable.
  schema.pre("save", async function () {
    if (!this.isNew) {
      if (this.isModified("certificateId") || this.isModified("numberKey")) {
        throw new Error("An issued certificate number cannot be changed");
      }
      return;
    }
    if (!this.dateOfIssue?.trim()) this.dateOfIssue = new Date().toISOString().slice(0, 10);
    this.set(await reserve(this.constructor, this.certificateId, this._id));
  });
}

async function numberMissing(Model) {
  let numbered = 0;
  for await (const row of Model.find(blank, "_id").lean().cursor()) {
    const fields = await reserve(Model, "", row._id);
    const result = await Model.updateOne({ _id: row._id, ...blank }, { $set: fields });
    numbered += result.modifiedCount;
  }
  return numbered;
}

module.exports = { certificateNumbering, numberMissing, normalize };
