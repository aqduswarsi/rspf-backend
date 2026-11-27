const express = require("express");
const authMiddleware = require("../../middleware/authMiddleware");

const router = express.Router();

router.use(authMiddleware, authMiddleware.adminOnly);
router.use(require("./operations"));
router.use(require("./content"));
router.use(require("./education"));
router.use(require("./accounts"));

module.exports = router;
