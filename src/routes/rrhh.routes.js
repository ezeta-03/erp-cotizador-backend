const router = require("express").Router();
const auth = require("../middlewares/auth.middleware");
const allowRoles = require("../middlewares/role.middleware");
const c = require("../controllers/rrhh.controller");
const p = require("../controllers/planilla.controller");
const multer = require("multer");
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

// Recursos humanos: la configuración y las fichas las edita solo el administrador.
// Contable puede ver y cargar asistencia; ventas no accede.
const admin = allowRoles("ADMIN");
const adminYContable = allowRoles("ADMIN", "CONTABLE");

router.get("/configuracion", auth, adminYContable, c.getConfiguracion);
router.put("/configuracion", auth, admin, c.putConfiguracion);
router.get("/empleados", auth, adminYContable, c.listarEmpleados);
router.post("/empleados", auth, admin, c.crearEmpleado);
router.put("/empleados/:id", auth, admin, c.actualizarEmpleado);
router.post("/asistencia/importar", auth, adminYContable, upload.single("archivo"), c.importarArchivo);
router.get("/asistencia", auth, adminYContable, c.resumenAsistencia);
// Planilla mensual: ADMIN y CONTABLE.
router.get("/planillas", auth, adminYContable, p.listar);
router.post("/planillas", auth, adminYContable, p.crear);
router.get("/planillas/:id", auth, adminYContable, p.obtener);
router.post("/planillas/:id/recalcular", auth, adminYContable, p.recalcular);
router.put("/planillas/:id/descuentos/:empleadoId", auth, adminYContable, p.actualizarDescuento);
router.post("/planillas/:id/cerrar", auth, adminYContable, p.cerrar);
router.post("/planillas/:id/pagar", auth, adminYContable, p.pagar);

module.exports = router;
