const prisma = require("../config/prisma");
const { numeroDocumento } = require("../services/sunat/ubl");
const { fechaLima } = require("../services/antiguedad.service");
const { hoyLima, r2, REDONDEO_DETRACCION, TOLERANCIA } = require("../services/cobros.service");
const { PENDIENTES } = require("../services/detracciones.service");

// GET /api/detracciones?estado=PENDIENTE|DEPOSITADA|TODAS (por defecto PENDIENTE)
exports.listar = async (req, res) => {
  try {
    const estado = req.query.estado || "PENDIENTE";
    // Las pendientes antiguas "por reenviar" (DEPOSITO_CLIENTE) ya no son una deuda.
    const where = estado === "TODAS" ? { OR: [PENDIENTES, { estado: "DEPOSITADA" }] }
      : estado === "PENDIENTE" ? PENDIENTES : { estado };
    const filas = await prisma.detraccionPorDepositar.findMany({
      where,
      orderBy: [{ estado: "asc" }, { vencimiento: "asc" }],
      include: {
        comprobante: { select: { tipo: true, serie: true, correlativo: true, clienteNombre: true, detraccionCodigo: true, detraccionPorcentaje: true } },
        cuentaFinanciera: { select: { nombre: true } },
        cuentaOrigen: { select: { nombre: true } },
      },
    });
    const hoy = hoyLima();
    const pendientes = filas.filter((f) => f.estado === "PENDIENTE");
    res.json({
      filas: filas.map((f) => ({
        id: f.id,
        origen: f.origen,
        numero: numeroDocumento(f.comprobante.serie, f.comprobante.correlativo),
        cliente: f.comprobante.clienteNombre,
        detraccionCodigo: f.comprobante.detraccionCodigo,
        porcentaje: f.comprobante.detraccionPorcentaje,
        monto: f.monto,
        vencimiento: fechaLima(f.vencimiento),
        vencido: f.estado === "PENDIENTE" && fechaLima(f.vencimiento) < hoy,
        estado: f.estado,
        depositadaAt: f.depositadaAt ? fechaLima(f.depositadaAt) : null,
        cuenta: f.cuentaFinanciera?.nombre || null,
        cuentaOrigen: f.cuentaOrigen?.nombre || null,
        numeroOperacion: f.numeroOperacion,
      })),
      totales: {
        pendiente: r2(pendientes.reduce((a, f) => a + f.monto, 0)),
        vencido: r2(pendientes.filter((f) => fechaLima(f.vencimiento) < hoy).reduce((a, f) => a + f.monto, 0)),
        cantidadPendientes: pendientes.length,
      },
    });
  } catch (error) {
    console.error("Error listando detracciones:", error);
    res.status(500).json({ message: "No se pudieron cargar las detracciones" });
  }
};

// POST /api/detracciones/:id/depositar { cuentaFinancieraId, fecha, numeroOperacion }
const errorValidacion = (mensaje) => Object.assign(new Error(mensaje), { status: 400 });

// Cuenta activa, en soles y con saldo inicial a esa fecha.
async function cuentaParaDeposito(id, dia, falta) {
  const cuenta = id ? await prisma.cuentaFinanciera.findFirst({ where: { id: Number(id), activo: true } }) : null;
  if (!cuenta) throw errorValidacion(falta);
  if (cuenta.moneda !== "PEN") throw errorValidacion("La detracción se deposita en soles");
  const corte = fechaLima(cuenta.fechaSaldoInicial);
  if (dia < corte) throw errorValidacion(`La fecha es anterior al saldo inicial de ${cuenta.nombre} (${corte.split("-").reverse().join("/")})`);
  return cuenta;
}

// Marca la detracción como depositada y la registra como traslado: sale de la cuenta
// donde entró el pago del cliente y entra a la cuenta de detracciones del BN.
// body: { cuentaOrigenId, cuentaFinancieraId (BN), fecha, monto?, numeroOperacion? }
exports.depositar = async (req, res) => {
  try {
    const id = Number(req.params.id);
    const { cuentaFinancieraId, cuentaOrigenId, fecha, numeroOperacion } = req.body || {};
    const fila = await prisma.detraccionPorDepositar.findUnique({ where: { id } });
    if (!fila) return res.status(404).json({ message: "Detracción no encontrada" });
    if (fila.estado !== "PENDIENTE") return res.status(400).json({ message: "Esta detracción ya está depositada" });

    const dia = String(fecha || hoyLima()).slice(0, 10);
    const valida = /^\d{4}-\d{2}-\d{2}$/.test(dia) && !isNaN(new Date(`${dia}T12:00:00-05:00`));
    if (!valida || dia > hoyLima()) throw errorValidacion("Indica una fecha de depósito válida (no futura)");
    const origen = await cuentaParaDeposito(cuentaOrigenId, dia, "Elige la cuenta de la que sale el dinero");
    const destino = await cuentaParaDeposito(cuentaFinancieraId, dia, "Elige la cuenta de detracciones del Banco de la Nación");
    if (destino.tipo !== "DETRACCIONES") throw errorValidacion("La cuenta de destino debe ser de tipo Detracciones (Banco de la Nación)");
    if (origen.id === destino.id) throw errorValidacion("La cuenta de origen y la del Banco de la Nación deben ser distintas");
    // El BN recibe montos sin céntimos: se acepta el redondeo al sol.
    const monto = req.body?.monto === undefined || req.body.monto === "" ? fila.monto : r2(Number(req.body.monto));
    if (!(monto > 0) || Math.abs(monto - fila.monto) > REDONDEO_DETRACCION + TOLERANCIA) {
      throw errorValidacion(`El depósito debe ser S/ ${fila.monto.toFixed(2)} (se admite redondeado al sol)`);
    }

    const { count } = await prisma.detraccionPorDepositar.updateMany({
      where: { id, estado: "PENDIENTE" },
      data: {
        estado: "DEPOSITADA",
        monto,
        depositadaAt: new Date(`${dia}T12:00:00-05:00`),
        cuentaOrigenId: origen.id,
        cuentaFinancieraId: destino.id,
        numeroOperacion: numeroOperacion ? String(numeroOperacion).trim().slice(0, 60) || null : null,
      },
    });
    if (count === 0) throw errorValidacion("Esta detracción ya está depositada");
    res.json({ ok: true });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ message: error.message });
    console.error("Error depositando detracción:", error);
    res.status(500).json({ message: "No se pudo registrar el depósito" });
  }
};
