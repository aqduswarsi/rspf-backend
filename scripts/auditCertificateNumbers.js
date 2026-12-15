require("dotenv").config({ quiet: true });
const mongoose = require("mongoose");

const { normalize } = require("../utils/certificateNumbers");

async function audit() {
  await mongoose.connect(process.env.MONGO_URI, {
    autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 8000,
  });
  const numbers = new Map();
  for (const name of ["certificates", "trainingcertificates"]) {
    let total = 0, missing = 0;
    const rows = mongoose.connection.db.collection(name).find({}, { projection: { certificateId: 1 } });
    for await (const row of rows) {
      total++;
      const key = normalize(row.certificateId);
      if (!key) {
        missing++;
        continue;
      }
      if (!numbers.has(key)) numbers.set(key, []);
      numbers.get(key).push({ collection: name, id: row._id, number: row.certificateId });
    }
    console.log(name, { total, missing });
  }
  const duplicates = [...numbers.values()].filter(group => group.length > 1);
  console.log(JSON.stringify({ duplicates }, null, 2));
}

audit().catch(error => {
  console.error("Audit failed", error.name, error.code || error.cause?.code, error.errorResponse?.errmsg);
  process.exitCode = 1;
}).finally(() => mongoose.disconnect());
