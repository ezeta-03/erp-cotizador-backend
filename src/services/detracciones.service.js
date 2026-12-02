// Detracciones que la empresa debe depositar en el Banco de la Nación: nacen cuando el
// cliente nos paga el total del comprobante, incluida la detracción (COBRO_TOTAL).
// Si es el cliente quien deposita la detracción en nuestra cuenta del BN, la obligación
// queda cumplida y no hay nada que depositar.
// Plazo: 5.º día hábil siguiente al cobro que completó el total (plazoDetraccionPrestador).
// Las ya depositadas no se tocan.
const prisma = require("../config/prisma");
const { plazoDetraccionPrestador, fechaLima } = require("./antiguedad.service");
const { resumenCobro } = require("./cobros.service");

const ORIGEN = "COBRO_TOTAL";
// Filtro de las pendientes vigentes (descarta las antiguas DEPOSITO_CLIENTE).
const PENDIENTES = { estado: "PENDIENTE", origen: ORIGEN };

// Recalcula la detracción por depositar del comprobante según sus cobros y notas.
async function sincronizarDetracciones(comprobanteId, usuarioId) {
  const c = await prisma.comprobante.findUnique({
    where: { id: comprobanteId },
    select: {
      tipo: true, estado: true, total: true, moneda: true, formaPago: true, cuotas: true,
      detraccionMonto: true, detraccionPorcentaje: true, agenteRetencion: true,
      pagos: { select: { tipo: true, monto: true, fecha: true }, orderBy: { fecha: "asc" } },
      notasCredito: { where: { estado: "ACEPTADO" }, select: { tipo: true, motivoCodigo: true, total: true } },
    },
  });
  const cobro = c?.detraccionMonto ? resumenCobro(c, c.pagos, c.notasCredito) : null;
  if (!cobro) return;

  const debe = cobro.pagoTotal && cobro.estado !== "ANULADO";
  const existente = await prisma.detraccionPorDepositar.findFirst({ where: { comprobanteId, origen: ORIGEN } });
  if (!debe) {
    // Se borró el cobro o se anuló el comprobante: la detracción ya no corresponde.
    if (existente?.estado === "PENDIENTE") await prisma.detraccionPorDepositar.deleteMany({ where: { id: existente.id, estado: "PENDIENTE" } });
    return;
  }
  const ultimoCobro = c.pagos.filter((p) => p.tipo === "COBRO" || p.tipo === "RETENCION").at(-1);
  const datos = {
    monto: c.detraccionMonto,
    vencimiento: new Date(`${plazoDetraccionPrestador(fechaLima(ultimoCobro.fecha))}T12:00:00-05:00`),
  };
  if (!existente) await prisma.detraccionPorDepositar.create({ data: { comprobanteId, origen: ORIGEN, usuarioId, ...datos } });
  else if (existente.estado === "PENDIENTE") await prisma.detraccionPorDepositar.update({ where: { id: existente.id }, data: datos });
}

module.exports = { sincronizarDetracciones, PENDIENTES };
