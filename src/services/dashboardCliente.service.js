// Dashboard del cliente: sus cotizaciones y lo que tiene por pagar.
// Solo muestra datos del cliente vinculado al usuario (usuario.clienteId).
const prisma = require("../config/prisma");
const { resumenCobro, r2, hoyLima } = require("./cobros.service");

const MESES = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Set", "Oct", "Nov", "Dic"];
const etiquetaMes = (ym) => `${MESES[Number(ym.slice(5, 7)) - 1]} ${ym.slice(2, 4)}`;
const mesDe = (fecha) => fecha.toLocaleDateString("en-CA", { timeZone: "America/Lima" }).slice(0, 7);
const PENDIENTES_RESPUESTA = ["PENDIENTE", "RENEGOCIACION"];
const APROBADAS = ["APROBADA", "FACTURADA"];

async function dashboardCliente(usuarioId) {
  const usuario = await prisma.usuario.findUnique({
    where: { id: usuarioId },
    select: { cliente: { select: { id: true, nombreComercial: true } } },
  });
  if (!usuario?.cliente) return { vinculado: false };
  const clienteId = usuario.cliente.id;
  const hoy = hoyLima();

  const [cotizaciones, comprobantes] = await Promise.all([
    prisma.cotizacion.findMany({
      where: { clienteId },
      select: { id: true, numero: true, total: true, estado: true, createdAt: true, usuario: { select: { nombre: true } } },
      orderBy: { createdAt: "desc" },
    }),
    prisma.comprobante.findMany({
      where: { clienteId, tipo: { in: ["FACTURA", "BOLETA"] }, estado: "ACEPTADO" },
      select: {
        id: true, serie: true, correlativo: true, tipo: true, moneda: true, total: true, estado: true,
        fechaEmision: true, formaPago: true, cuotas: true, detraccionMonto: true, detraccionPorcentaje: true,
        pagos: { select: { tipo: true, monto: true } },
        notasCredito: { where: { estado: "ACEPTADO" }, select: { tipo: true, motivoCodigo: true, total: true } },
      },
      orderBy: { fechaEmision: "desc" },
    }),
  ]);

  // Cotizaciones: totales por estado y serie mensual.
  const mensual = new Map();
  const estados = new Map();
  let pendientes = { cantidad: 0, monto: 0 };
  let aprobadas = { cantidad: 0, monto: 0 };
  for (const c of cotizaciones) {
    const mes = mesDe(c.createdAt);
    const m = mensual.get(mes) || { mes: etiquetaMes(mes), cotizado: 0, aprobado: 0 };
    m.cotizado = r2(m.cotizado + c.total);
    if (APROBADAS.includes(c.estado)) m.aprobado = r2(m.aprobado + c.total);
    mensual.set(mes, m);
    estados.set(c.estado, (estados.get(c.estado) || 0) + 1);
    if (PENDIENTES_RESPUESTA.includes(c.estado)) pendientes = { cantidad: pendientes.cantidad + 1, monto: r2(pendientes.monto + c.total) };
    if (APROBADAS.includes(c.estado)) aprobadas = { cantidad: aprobadas.cantidad + 1, monto: r2(aprobadas.monto + c.total) };
  }

  // Comprobantes: lo que el cliente debe, por moneda, con vencimientos.
  const porPagar = { PEN: 0, USD: 0 };
  const detraccionPorDepositar = { monto: 0 };
  let vencidos = 0;
  const pendientesPago = [];
  for (const c of comprobantes) {
    const r = resumenCobro(c, c.pagos, c.notasCredito);
    if (!r || ["PAGADO", "ANULADO"].includes(r.estado)) continue;
    porPagar[c.moneda] = r2((porPagar[c.moneda] || 0) + r.saldo);
    detraccionPorDepositar.monto = r2(detraccionPorDepositar.monto + r.saldoDetraccion);
    const vencido = r.estado === "VENCIDO";
    if (vencido) vencidos += 1;
    pendientesPago.push({
      id: c.id,
      numero: `${c.serie}-${String(c.correlativo).padStart(8, "0")}`,
      moneda: c.moneda,
      total: r2(c.total),
      saldo: r.saldo,
      vencimiento: r.proximoVencimiento,
      estado: r.estado,
    });
  }

  return {
    vinculado: true,
    cliente: usuario.cliente.nombreComercial,
    hoy,
    cotizaciones: {
      total: cotizaciones.length,
      pendientesRespuesta: pendientes,
      aprobadas,
      mensual: [...mensual.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, v]) => v),
      estados: [...estados.entries()].map(([estado, cantidad]) => ({ estado, cantidad })),
      recientes: cotizaciones.slice(0, 8).map((c) => ({
        id: c.id, numero: c.numero, total: r2(c.total), estado: c.estado,
        vendedor: c.usuario?.nombre || "",
        fecha: c.createdAt.toLocaleDateString("en-CA", { timeZone: "America/Lima" }),
      })),
    },
    pagos: {
      porPagar,
      vencidos,
      detraccionPorDepositar: detraccionPorDepositar.monto,
      pendientes: pendientesPago
        .sort((a, b) => (a.vencimiento || "9999").localeCompare(b.vencimiento || "9999"))
        .slice(0, 8),
    },
  };
}

module.exports = { dashboardCliente };
