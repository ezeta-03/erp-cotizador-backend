const { dashboardErp } = require("../services/dashboardErp.service");
const { hoyLima } = require("../services/cobros.service");

// GET /api/dashboard/erp?desde&hasta — resumen de las áreas del ERP según el rol.
exports.erp = async (req, res) => {
  try {
    const hoy = hoyLima();
    const valida = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || "");
    const desde = valida(req.query.desde) ? req.query.desde : `${hoy.slice(0, 7)}-01`;
    const hasta = valida(req.query.hasta) ? req.query.hasta : hoy;
    if (desde > hasta) return res.status(400).json({ message: "La fecha inicial es posterior a la final" });
    res.json(await dashboardErp({ role: req.user.role, marca: req.user.marca }, desde, hasta));
  } catch (error) {
    console.error("Error en dashboard general:", error);
    res.status(500).json({ message: "No se pudo cargar el dashboard" });
  }
};
