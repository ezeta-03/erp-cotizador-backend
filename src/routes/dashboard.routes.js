const router = require("express").Router();
const auth = require("../middlewares/auth.middleware");
const allowRoles = require("../middlewares/role.middleware");
const ctrl = require("../controllers/dashboard.controller");
const erpCtrl = require("../controllers/dashboardErp.controller");
const clienteCtrl = require("../controllers/dashboardCliente.controller");

router.get("/resumen", auth, allowRoles("ADMIN", "VENTAS"), ctrl.resumen);
router.get("/erp", auth, allowRoles("ADMIN", "VENTAS", "CONTABLE"), erpCtrl.erp);
router.get("/cliente", auth, allowRoles("CLIENTE"), clienteCtrl.cliente);

module.exports = router;
