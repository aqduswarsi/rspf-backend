const express = require("express");

const router = express.Router();

router.use(require("./publicRoutes"));
router.use(require("./user"));
router.use(require("./admin"));

module.exports = router;
