const router = require("express").Router();
const auth = require("../middlewares/auth.middleware");
const allowRoles = require("../middlewares/role.middleware");
const controller = require("../controllers/detracciones.controller");

// Detracciones por depositar en el Banco de la Nación: solo ADMIN y CONTABLE.
const roles = allowRoles("ADMIN", "CONTABLE");

router.get("/", auth, roles, controller.listar);
router.post("/:id/depositar", auth, roles, controller.depositar);

module.exports = router;
