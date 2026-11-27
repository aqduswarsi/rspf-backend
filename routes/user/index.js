const express = require("express");
const authMiddleware = require("../../middleware/authMiddleware");

const router = express.Router();

router.use("/user", authMiddleware, authMiddleware.userOnly);
router.use(require("./profile"));
router.use(require("./education"));
router.use(require("./support"));
router.use(require("./gallery"));
router.use(require("./feedback"));

module.exports = router;
