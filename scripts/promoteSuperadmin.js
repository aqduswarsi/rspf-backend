require("dotenv").config();

const mongoose = require("mongoose");
const Admin = require("../models/Admin");

const promoteSuperadmin = async () => {
  const email = process.argv[2]?.trim().toLowerCase();
  if (!email) {
    throw new Error("Usage: npm run promote-superadmin -- <existing-admin-email>");
  }
  if (!process.env.MONGO_URI) {
    throw new Error("MONGO_URI must be configured");
  }

  await mongoose.connect(process.env.MONGO_URI);
  try {
    const admin = await Admin.findOne({ email });
    if (!admin) {
      throw new Error("No admin account exists for the supplied email");
    }
    if (admin.isActive === false) {
      throw new Error("The selected admin account is disabled");
    }

    admin.role = "superadmin";
    await admin.save();
    console.log(`Promoted ${admin.email} to superadmin`);
  } finally {
    await mongoose.disconnect();
  }
};

promoteSuperadmin().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});
