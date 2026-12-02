const { dashboardCliente } = require("../services/dashboardCliente.service");

// GET /api/dashboard/cliente — resumen del cliente que hace la consulta (solo sus datos).
exports.cliente = async (req, res) => {
  try {
    res.json(await dashboardCliente(req.user.id));
  } catch (error) {
    console.error("Error en dashboard del cliente:", error);
    res.status(500).json({ message: "No se pudo cargar tu resumen" });
  }
};
