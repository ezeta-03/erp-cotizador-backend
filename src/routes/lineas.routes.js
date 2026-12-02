const router = require("express").Router();
const auth = require("../middlewares/auth.middleware");
const allowRoles = require("../middlewares/role.middleware");
const controller = require("../controllers/lineas.controller");

// Dashboards por línea de negocio (Outdoor, BTL, Netwise).
router.get("/:linea/dashboard", auth, allowRoles("ADMIN", "VENTAS", "CONTABLE"), controller.dashboard);

module.exports = router;
