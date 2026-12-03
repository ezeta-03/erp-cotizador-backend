// Cuentas por cobrar de comprobantes emitidos: cuánto debe pagar el cliente
// (total − detracción − notas de crédito parciales + notas de débito), cuánto
// falta, cuánto de la detracción está depositado, la retención y si alguna
// cuota ya venció. Los montos van en la moneda del comprobante, salvo la
// detracción, que SUNAT fija en soles.
const r2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

const TIPOS_PAGO = ["COBRO", "DETRACCION", "RETENCION"];
const MEDIOS_PAGO = ["TRANSFERENCIA", "DEPOSITO", "EFECTIVO", "YAPE_PLIN", "CHEQUE", "OTRO"];
const TOLERANCIA = 0.009;
// Motivos de nota de crédito que anulan el comprobante completo (catálogo 09).
const MOTIVOS_NC_TOTAL = ["01", "02", "06"];

const hoyLima = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Lima" }).format(new Date());
const suma = (lista) => r2(lista.reduce((a, x) => a + x.monto, 0));

// Detracción expresada en la moneda del comprobante (en soles es la misma).
const detraccionEnMoneda = (c) =>
  !c.detraccionMonto ? 0 : c.moneda === "PEN" ? c.detraccionMonto : r2(c.total * c.detraccionPorcentaje / 100);

// El Banco de la Nación recibe la detracción sin céntimos: un depósito redondeado al
// sol (hasta S/ 0.50 de diferencia) cubre toda la detracción.
const REDONDEO_DETRACCION = 0.5;
// Monto de la detracción en soles: siempre redondeado al sol hacia arriba (criterio del contador).
const redondearDetraccion = (n) => Math.ceil(r2(n) - 0.000001);
const detraccionCubierta = (monto, pagada) => pagada > 0 && Math.abs(monto - pagada) <= REDONDEO_DETRACCION + TOLERANCIA;
const saldoDeDetraccion = (monto, pagada) => (detraccionCubierta(monto, pagada) ? 0 : r2(Math.max(monto - pagada, 0)));
// Máximo que se puede registrar como depósito: lo pendiente, o redondeado hacia arriba.
const maximoDetraccion = (monto, pagada) =>
  (saldoDeDetraccion(monto, pagada) > 0 ? r2(Math.max(monto, Math.round(monto)) - pagada) : 0);

// c: comprobante; pagos [{ tipo, monto }]; notas aceptadas que lo modifican [{ tipo, motivoCodigo, total }].
// Devuelve null para lo que no se cobra (notas, no aceptados).
function resumenCobro(c, pagos, notas = []) {
  if (!["FACTURA", "BOLETA"].includes(c.tipo) || c.estado !== "ACEPTADO") return null;

  const anulado = notas.some((n) => n.tipo === "NOTA_CREDITO" && MOTIVOS_NC_TOTAL.includes(n.motivoCodigo));
  const creditos = r2(notas.filter((n) => n.tipo === "NOTA_CREDITO").reduce((a, n) => a + n.total, 0));
  const debitos = r2(notas.filter((n) => n.tipo === "NOTA_DEBITO").reduce((a, n) => a + n.total, 0));

  const cobrado = suma(pagos.filter((p) => p.tipo === "COBRO"));
  const retenido = suma(pagos.filter((p) => p.tipo === "RETENCION"));
  const detraccionPagada = suma(pagos.filter((p) => p.tipo === "DETRACCION"));
  const detraccion = c.detraccionMonto || 0;
  // Con un depósito redondeado, lo que cambia en la detracción lo paga (o deja de pagar) el cliente en el neto.
  const detraccionDescontada = c.moneda === "PEN" && detraccionCubierta(detraccion, detraccionPagada)
    ? detraccionPagada : detraccionEnMoneda(c);
  const exigible = r2(c.total - creditos + debitos);
  const netoCliente = r2(exigible - detraccionDescontada);
  const saldo = r2(Math.max(netoCliente - cobrado - retenido, 0));
  // Si el cliente pagó el total (incluida la detracción), la detracción la depositamos nosotros.
  const pagoTotal = detraccion > 0 && detraccionPagada === 0 && cobrado + retenido >= exigible - TOLERANCIA;
  const saldoDetraccion = pagoTotal ? 0 : saldoDeDetraccion(detraccion, detraccionPagada);
  // Lo que falta para que el cliente pague el 100 % (con la detracción); null si no aplica.
  const faltaTotal = detraccion > 0 && detraccionPagada === 0 && !pagoTotal ? r2(Math.max(exigible - cobrado - retenido, 0)) : null;
  const retencionEsperada = c.agenteRetencion ? r2(c.total * 0.03) : 0;

  // Próximo vencimiento: la primera cuota que lo cobrado (y lo acreditado con notas) aún no cubre.
  let proximoVencimiento = null;
  if (c.formaPago === "CREDITO" && Array.isArray(c.cuotas)) {
    let acumulado = 0;
    for (const q of c.cuotas) {
      acumulado = r2(acumulado + q.monto);
      if (acumulado > cobrado + retenido + creditos + TOLERANCIA) { proximoVencimiento = q.fechaVencimiento; break; }
    }
  }

  let estado;
  if (anulado) estado = "ANULADO";
  else if (saldo <= TOLERANCIA && saldoDetraccion <= TOLERANCIA) estado = "PAGADO";
  else if (proximoVencimiento && proximoVencimiento < hoyLima()) estado = "VENCIDO";
  else if (cobrado > 0 || retenido > 0 || detraccionPagada > 0) estado = "PARCIAL";
  else estado = "PENDIENTE";

  return {
    estado, moneda: c.moneda, netoCliente, cobrado, retenido, retencionEsperada, saldo,
    notasCredito: creditos, notasDebito: debitos,
    detraccion, detraccionPagada, saldoDetraccion, pagoTotal, faltaTotal, proximoVencimiento,
  };
}

module.exports = { resumenCobro, redondearDetraccion, saldoDeDetraccion, maximoDetraccion, REDONDEO_DETRACCION, TIPOS_PAGO, MEDIOS_PAGO, MOTIVOS_NC_TOTAL, TOLERANCIA, hoyLima, r2 };
