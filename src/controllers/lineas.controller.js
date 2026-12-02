const { dashboardLinea, LINEAS } = require("../services/lineasDashboard.service");
const { hoyLima } = require("../services/cobros.service");

// GET /api/lineas/:linea/dashboard?desde&hasta  (linea: OUTDOOR | BTL | NETWISE)
// Por defecto, el año en curso hasta hoy. NETWISE: solo administradores y usuarios de marca NETWISE.
exports.dashboard = async (req, res) => {
  try {
    const linea = String(req.params.linea || "").toUpperCase();
    if (!LINEAS.includes(linea)) return res.status(404).json({ message: "Línea no encontrada" });
    if (linea === "NETWISE" && req.user.role !== "ADMIN" && req.user.marca !== "NETWISE") {
      return res.status(403).json({ message: "Sin acceso al dashboard de Netwise" });
    }
    const hoy = hoyLima();
    const valida = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || "");
    const desde = valida(req.query.desde) ? req.query.desde : `${hoy.slice(0, 4)}-01-01`;
    const hasta = valida(req.query.hasta) ? req.query.hasta : hoy;
    if (desde > hasta) return res.status(400).json({ message: "La fecha inicial es posterior a la final" });
    res.json(await dashboardLinea(linea, desde, hasta));
  } catch (error) {
    console.error("Error en dashboard de línea:", error);
    res.status(500).json({ message: "No se pudo cargar el dashboard" });
  }
};
