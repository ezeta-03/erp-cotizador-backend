const router = require("express").Router();
const auth = require("../middlewares/auth.middleware");
const allowRoles = require("../middlewares/role.middleware");
const controller = require("../controllers/comprobantes.controller");
const multer = require("multer");
const adjunto = require("../middlewares/adjunto.middleware");

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

// Facturación electrónica: emiten y consultan ADMIN y CONTABLE (igual que "Facturar").
const roles = allowRoles("ADMIN", "CONTABLE");

// Un id que no es un entero válido es un error de quien llama (400), no del servidor.
for (const parametro of ["id", "pagoId", "adjuntoId"]) {
  router.param(parametro, (req, res, next, valor) =>
    /^\d{1,10}$/.test(valor) && Number(valor) >= 1 && Number(valor) <= 2147483647
      ? next()
      : res.status(400).json({ message: "Identificador no válido" }));
}

router.get("/", auth, roles, controller.listar);
router.post("/", auth, roles, controller.emitirManual);
router.post("/desde-cotizacion", auth, roles, controller.emitirDesdeCotizacion);
// RUC/DNI del receptor vía Migo (autocompletar)
router.get("/consulta/:documento", auth, roles, controller.consultarDocumento);
router.get("/opciones", auth, roles, controller.opciones);
router.get("/tipo-cambio", auth, roles, controller.tipoCambio);
// Formulario prellenado para convertir una cotización en comprobante
router.get("/cotizacion/:id/borrador", auth, roles, controller.borradorDesdeCotizacion);
// Comprobantes emitidos fuera del ERP (portal SOL), solo para cobrarlos
router.post("/externos", auth, roles, controller.registrarExterno);
router.get("/externos/plantilla", auth, roles, controller.plantillaExternos);
router.post("/externos/importar", auth, roles, upload.single("archivo"), controller.importarExternos);
router.delete("/externos/:id", auth, roles, controller.eliminarExterno);
router.get("/:id", auth, roles, controller.obtener);
// Cobros (cuentas por cobrar)
router.get("/:id/pagos", auth, roles, controller.listarPagos);
router.post("/:id/pagos", auth, roles, adjunto, controller.registrarPago);
router.post("/:id/pagos/:pagoId/adjuntos", auth, roles, adjunto, controller.agregarAdjuntoPago);
router.get("/:id/pagos/:pagoId/adjuntos/:adjuntoId", auth, roles, controller.urlAdjuntoPago);
router.delete("/:id/pagos/:pagoId/adjuntos/:adjuntoId", auth, roles, controller.eliminarAdjuntoPago);
router.delete("/:id/pagos/:pagoId", auth, roles, controller.eliminarPago);
router.post("/:id/verificar", auth, roles, controller.verificarEnSunat);
router.post("/:id/nota-credito", auth, roles, controller.emitirNota("NOTA_CREDITO"));
router.post("/:id/nota-debito", auth, roles, controller.emitirNota("NOTA_DEBITO"));
router.post("/:id/enviar-correo", auth, roles, controller.enviarCorreo);
router.post("/:id/reenviar", auth, roles, controller.reenviar);
// Descargas abiertas desde el navegador: aceptan el token por query string.
router.get("/:id/xml", auth.conQueryToken, roles, controller.descargarArchivo("xmlFirmado", ""));
router.get("/:id/cdr", auth.conQueryToken, roles, controller.descargarArchivo("cdrXml", "R-"));
router.get("/:id/pdf", auth.conQueryToken, roles, controller.pdf);

module.exports = router;
