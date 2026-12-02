const prisma = require("../config/prisma");
const { r2, hoyLima } = require("../services/cobros.service");
const { fechaLima } = require("../services/antiguedad.service");
const { diasLaborables, tardanzaMinutos } = require("../services/rrhh.service");
const { calcularLinea, comisionDe, ultimoDia } = require("../services/planilla.service");

const fail = (res, status, message) => res.status(status).json({ message });
const CONFIG_POR_DEFECTO = { horaEntrada: "08:00", horaSalida: "17:00", toleranciaMinutos: 10, diasLaborables: "1,2,3,4,5" };
const enSoles = (monto, moneda, tc) => (moneda === "USD" ? r2(monto * (tc || 1)) : r2(monto));
const inicioDia = (f) => new Date(`${f}T00:00:00-05:00`);
const finDia = (f) => new Date(`${f}T23:59:59.999-05:00`);

const INCLUYE_DETALLE = {
  detalles: {
    orderBy: { id: "asc" },
    include: { empleado: { select: { dni: true, nombres: true, cargo: true } } },
  },
};

// Arma las líneas de la planilla de un periodo a partir de asistencia, cobros y reglas.
// prevOtros: { empleadoId → otrosDescuentos } para conservar lo que RRHH ya escribió.
async function armarDetalles(periodo, prevOtros = {}) {
  const hoy = hoyLima();
  const config = (await prisma.configuracionRRHH.findUnique({ where: { id: 1 } })) || CONFIG_POR_DEFECTO;
  const hasta = periodo === hoy.slice(0, 7) ? hoy : ultimoDia(periodo);
  const laborables = diasLaborables(periodo, hasta, config);
  const empleados = await prisma.empleado.findMany({
    where: { activo: true },
    select: {
      id: true, sueldoBase: true, asignacion: true, comisionPorcentaje: true, usuarioId: true,
      asistencias: { where: { fecha: { startsWith: periodo } }, select: { fecha: true, entrada: true } },
    },
  });
  const usuarios = empleados.map((e) => e.usuarioId).filter(Boolean);
  const pagos = usuarios.length
    ? await prisma.pagoComprobante.findMany({
      where: {
        tipo: "COBRO",
        fecha: { gte: inicioDia(`${periodo}-01`), lte: finDia(ultimoDia(periodo)) },
        comprobante: { OR: [{ cotizacion: { usuarioId: { in: usuarios } } }, { cotizacionId: null, usuarioId: { in: usuarios } }] },
      },
      select: { monto: true, comprobante: { select: { usuarioId: true, moneda: true, tipoCambio: true, cotizacion: { select: { usuarioId: true } } } } },
    })
    : [];
  const cobradoPorUsuario = new Map();
  for (const p of pagos) {
    // El vendedor es quien hizo la cotización: la factura la emite siempre Admin o Contable.
    const u = p.comprobante.cotizacion?.usuarioId ?? p.comprobante.usuarioId;
    cobradoPorUsuario.set(u, r2((cobradoPorUsuario.get(u) || 0) + enSoles(p.monto, p.comprobante.moneda, p.comprobante.tipoCambio)));
  }

  return empleados.map((e) => {
    const marcados = e.asistencias.filter((a) => a.entrada);
    const marcadas = new Set(marcados.map((a) => a.fecha));
    const diasFalta = laborables.filter((f) => !marcadas.has(f)).length;
    const tardanza = marcados.reduce((acc, a) => acc + tardanzaMinutos(a.entrada, config), 0);
    const cobrado = e.usuarioId ? cobradoPorUsuario.get(e.usuarioId) || 0 : 0;
    const comision = comisionDe(cobrado, e.comisionPorcentaje);
    const otros = prevOtros[e.id] || 0;
    const linea = calcularLinea({
      sueldoBase: e.sueldoBase, asignacion: e.asignacion, diasFalta, tardanzaMinutos: tardanza, comision, otrosDescuentos: otros,
    });
    return {
      empleadoId: e.id, ...linea, diasFalta, tardanzaMinutos: tardanza, cobradoPeriodo: r2(cobrado),
    };
  });
}

async function actualizarTotales(planillaId) {
  const detalles = await prisma.planillaDetalle.findMany({ where: { planillaId }, select: { neto: true, comision: true } });
  await prisma.planilla.update({
    where: { id: planillaId },
    data: {
      totalNeto: r2(detalles.reduce((a, d) => a + d.neto, 0)),
      totalComision: r2(detalles.reduce((a, d) => a + d.comision, 0)),
    },
  });
}

async function reemplazarDetalles(planillaId, periodo) {
  const previos = await prisma.planillaDetalle.findMany({ where: { planillaId }, select: { empleadoId: true, otrosDescuentos: true } });
  const prevOtros = Object.fromEntries(previos.map((d) => [d.empleadoId, d.otrosDescuentos]));
  const lineas = await armarDetalles(periodo, prevOtros);
  await prisma.planillaDetalle.deleteMany({ where: { planillaId } });
  await prisma.planillaDetalle.createMany({ data: lineas.map((l) => ({ planillaId, ...l })) });
  await actualizarTotales(planillaId);
}

// GET /api/rrhh/planillas
exports.listar = async (req, res) => {
  try {
    const planillas = await prisma.planilla.findMany({
      orderBy: { periodo: "desc" },
      select: { id: true, periodo: true, estado: true, totalNeto: true, totalComision: true, cerradaAt: true, pagadaAt: true },
    });
    res.json(planillas);
  } catch (error) {
    console.error("Error listando planillas:", error);
    fail(res, 500, "No se pudieron cargar las planillas");
  }
};

// GET /api/rrhh/planillas/:id
exports.obtener = async (req, res) => {
  try {
    const planilla = await prisma.planilla.findUnique({ where: { id: Number(req.params.id) }, include: INCLUYE_DETALLE });
    if (!planilla) return fail(res, 404, "Planilla no encontrada");
    res.json(planilla);
  } catch (error) {
    console.error("Error obteniendo planilla:", error);
    fail(res, 500, "No se pudo cargar la planilla");
  }
};

// POST /api/rrhh/planillas { periodo: "aaaa-mm" } — si ya existe, la devuelve sin recalcular.
exports.crear = async (req, res) => {
  try {
    const periodo = String(req.body?.periodo || "");
    if (!/^\d{4}-\d{2}$/.test(periodo)) return fail(res, 400, "El periodo debe tener formato aaaa-mm");
    if (periodo > hoyLima().slice(0, 7)) return fail(res, 400, "No se puede abrir una planilla de un mes futuro");
    const existente = await prisma.planilla.findUnique({ where: { periodo } });
    if (existente) return res.json(await prisma.planilla.findUnique({ where: { id: existente.id }, include: INCLUYE_DETALLE }));

    const planilla = await prisma.planilla.create({ data: { periodo, usuarioId: req.user.id } });
    await reemplazarDetalles(planilla.id, periodo);
    res.status(201).json(await prisma.planilla.findUnique({ where: { id: planilla.id }, include: INCLUYE_DETALLE }));
  } catch (error) {
    if (error.code === "P2002") return fail(res, 409, "Ya existe la planilla de ese periodo");
    console.error("Error creando planilla:", error);
    fail(res, 500, "No se pudo crear la planilla");
  }
};

async function cargarAbierta(id) {
  const p = await prisma.planilla.findUnique({ where: { id } });
  if (!p) throw Object.assign(new Error("Planilla no encontrada"), { status: 404 });
  if (p.estado !== "ABIERTA") throw Object.assign(new Error("La planilla ya está cerrada"), { status: 400 });
  return p;
}

// POST /api/rrhh/planillas/:id/recalcular (solo abiertas)
exports.recalcular = async (req, res) => {
  try {
    const id = Number(req.params.id);
    const p = await cargarAbierta(id);
    await reemplazarDetalles(id, p.periodo);
    res.json(await prisma.planilla.findUnique({ where: { id }, include: INCLUYE_DETALLE }));
  } catch (error) {
    if (error.status) return fail(res, error.status, error.message);
    console.error("Error recalculando planilla:", error);
    fail(res, 500, "No se pudo recalcular");
  }
};

// PUT /api/rrhh/planillas/:id/descuentos/:empleadoId { otrosDescuentos } (solo abiertas)
exports.actualizarDescuento = async (req, res) => {
  try {
    const id = Number(req.params.id);
    await cargarAbierta(id);
    const otros = Number(req.body?.otrosDescuentos);
    if (!(otros >= 0)) return fail(res, 400, "Los otros descuentos no pueden ser negativos");
    const linea = await prisma.planillaDetalle.findUnique({
      where: { planillaId_empleadoId: { planillaId: id, empleadoId: Number(req.params.empleadoId) } },
    });
    if (!linea) return fail(res, 404, "El empleado no está en esta planilla");
    const recalculada = calcularLinea({ ...linea, diasFalta: linea.diasFalta, otrosDescuentos: otros });
    await prisma.planillaDetalle.update({
      where: { id: linea.id },
      data: { otrosDescuentos: r2(otros), neto: recalculada.neto },
    });
    await actualizarTotales(id);
    res.json(await prisma.planilla.findUnique({ where: { id }, include: INCLUYE_DETALLE }));
  } catch (error) {
    if (error.status) return fail(res, error.status, error.message);
    console.error("Error actualizando descuento:", error);
    fail(res, 500, "No se pudo guardar el descuento");
  }
};

// POST /api/rrhh/planillas/:id/cerrar — pasa la planilla al Libro Mayor.
exports.cerrar = async (req, res) => {
  try {
    const id = Number(req.params.id);
    await cargarAbierta(id);
    const detalles = await prisma.planillaDetalle.count({ where: { planillaId: id } });
    if (detalles === 0) return fail(res, 400, "La planilla no tiene empleados activos");
    await prisma.planilla.update({ where: { id }, data: { estado: "CERRADA", cerradaAt: new Date() } });
    res.json(await prisma.planilla.findUnique({ where: { id }, include: INCLUYE_DETALLE }));
  } catch (error) {
    if (error.status) return fail(res, error.status, error.message);
    console.error("Error cerrando planilla:", error);
    fail(res, 500, "No se pudo cerrar la planilla");
  }
};

// POST /api/rrhh/planillas/:id/pagar { cuentaFinancieraId, fecha, numeroOperacion } — egreso de caja.
exports.pagar = async (req, res) => {
  try {
    const id = Number(req.params.id);
    const p = await prisma.planilla.findUnique({ where: { id } });
    if (!p) return fail(res, 404, "Planilla no encontrada");
    if (p.estado !== "CERRADA") return fail(res, 400, "Cierra la planilla antes de pagarla");
    if (p.pagadaAt) return fail(res, 400, "Esta planilla ya está pagada");
    const cuenta = await prisma.cuentaFinanciera.findFirst({ where: { id: Number(req.body?.cuentaFinancieraId), activo: true } });
    if (!cuenta) return fail(res, 400, "Elige la cuenta desde la que se paga");
    if (cuenta.moneda !== "PEN") return fail(res, 400, "La planilla se paga en soles");
    const dia = req.body?.fecha || hoyLima();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dia) || dia > hoyLima()) return fail(res, 400, "Indica una fecha de pago válida (no futura)");
    const corte = fechaLima(cuenta.fechaSaldoInicial);
    if (dia < corte) return fail(res, 400, `La fecha es anterior al saldo inicial de ${cuenta.nombre} (${corte.split("-").reverse().join("/")})`);
    // updateMany con pagadaAt null: un doble clic no paga dos veces.
    const { count } = await prisma.planilla.updateMany({
      where: { id, pagadaAt: null },
      data: {
        pagadaAt: new Date(`${dia}T12:00:00-05:00`),
        cuentaFinancieraId: cuenta.id,
        numeroOperacion: req.body?.numeroOperacion ? String(req.body.numeroOperacion).trim().slice(0, 60) || null : null,
      },
    });
    if (count === 0) return fail(res, 400, "Esta planilla ya está pagada");
    res.json(await prisma.planilla.findUnique({ where: { id }, include: INCLUYE_DETALLE }));
  } catch (error) {
    console.error("Error pagando planilla:", error);
    fail(res, 500, "No se pudo registrar el pago");
  }
};
