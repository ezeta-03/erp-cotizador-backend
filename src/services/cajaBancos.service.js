// Caja y Bancos: cuenta de cada cobro/pago y saldos de las cuentas.
// Saldo = saldoInicial (a fechaSaldoInicial) + cobros que entraron − pagos y
// cuotas de paneles que salieron desde esa fecha, en la moneda de la cuenta. El depósito
// de una detracción propia es un traslado: sale de una cuenta y entra a la del BN.
const prisma = require("../config/prisma");
const migo = require("./migo.client");
const { r2 } = require("./cobros.service");
const { fechaLima } = require("./antiguedad.service");
const { numeroDocumento } = require("./sunat/ubl");
const { etiquetaDocumento } = require("../utils/documentoPorPagar");

const TIPOS_CUENTA = ["BANCO", "CAJA", "DETRACCIONES", "BILLETERA"];
const MONEDAS = ["PEN", "USD"];

const errorValidacion = (mensaje, status = 400) => Object.assign(new Error(mensaje), { status });

// Cuenta de un cobro/pago y su monto en la moneda de la cuenta.
// monedaPago: moneda del monto (la detracción siempre es en soles).
// tipoCambio: el indicado o, si falta y las monedas difieren, venta SUNAT de la fecha.
async function resolverCuenta({ cuentaId, monedaPago, monto, fecha, tipoCambio }) {
  if (!cuentaId) throw errorValidacion("Elige la cuenta (banco o caja) del movimiento");
  const cuenta = await prisma.cuentaFinanciera.findUnique({ where: { id: Number(cuentaId) } });
  if (!cuenta) throw errorValidacion("Cuenta no encontrada");
  if (!cuenta.activo) throw errorValidacion(`La cuenta ${cuenta.nombre} está desactivada`);
  const corte = fechaLima(cuenta.fechaSaldoInicial);
  if (fecha < corte) {
    throw errorValidacion(`La fecha es anterior al saldo inicial de ${cuenta.nombre} (${corte.split("-").reverse().join("/")})`);
  }
  if (cuenta.moneda === monedaPago) return { cuentaFinancieraId: cuenta.id, montoCuenta: r2(monto), tipoCambioCuenta: null };

  const tc = Number(tipoCambio) > 0 ? Number(tipoCambio) : (await migo.tipoCambioVenta(fecha)).venta;
  if (!(tc > 0)) throw errorValidacion("Indica el tipo de cambio");
  const montoCuenta = cuenta.moneda === "PEN" ? r2(monto * tc) : r2(monto / tc);
  return { cuentaFinancieraId: cuenta.id, montoCuenta, tipoCambioCuenta: tc };
}

// Movimientos de una cuenta desde su fecha de corte (o desde 'desde' si es posterior).
async function movimientosDe(cuenta, { desde, hasta } = {}) {
  const corte = cuenta.fechaSaldoInicial;
  const rango = {
    gte: desde && new Date(`${desde}T00:00:00-05:00`) > corte ? new Date(`${desde}T00:00:00-05:00`) : corte,
    ...(hasta && { lte: new Date(`${hasta}T23:59:59-05:00`) }),
  };
  const [cobros, pagos, cuotas, detracciones, planillas] = await Promise.all([
    prisma.pagoComprobante.findMany({
      where: { cuentaFinancieraId: cuenta.id, fecha: rango },
      select: {
        id: true, tipo: true, fecha: true, monto: true, montoCuenta: true, medio: true, numeroOperacion: true,
        comprobante: { select: { id: true, serie: true, correlativo: true, clienteNombre: true, moneda: true } },
      },
    }),
    prisma.pagoCuentaPorPagar.findMany({
      where: { cuentaFinancieraId: cuenta.id, fecha: rango },
      select: {
        id: true, tipo: true, fecha: true, monto: true, montoCuenta: true, medio: true, numeroOperacion: true,
        cuenta: { select: { id: true, serie: true, numero: true, numeroInterno: true, moneda: true, proveedor: { select: { razonSocial: true } } } },
      },
    }),
    prisma.proveedorCuota.findMany({
      where: { cuentaFinancieraId: cuenta.id, estado: "CANCELADO", fechaPago: rango },
      select: {
        id: true, numero: true, fechaPago: true, monto: true, igv: true, montoCuenta: true, medioPago: true, numeroOperacion: true,
        proveedor: { select: { nombre: true, razonSocial: true } },
      },
    }),
    prisma.detraccionPorDepositar.findMany({
      where: { OR: [{ cuentaFinancieraId: cuenta.id }, { cuentaOrigenId: cuenta.id }], estado: "DEPOSITADA", depositadaAt: rango },
      select: {
        id: true, cuentaOrigenId: true, cuentaFinancieraId: true, monto: true, depositadaAt: true, numeroOperacion: true,
        comprobante: { select: { id: true, serie: true, correlativo: true } },
      },
    }),
    prisma.planilla.findMany({
      where: { cuentaFinancieraId: cuenta.id, pagadaAt: rango },
      select: { id: true, periodo: true, totalNeto: true, pagadaAt: true, numeroOperacion: true },
    }),
  ]);
  return [
    ...planillas.map((p) => ({
      origen: "PLANILLA", id: p.id, fecha: fechaLima(p.pagadaAt), ingreso: 0, egreso: p.totalNeto,
      concepto: `Pago de planilla ${p.periodo}`,
      tercero: "Trabajadores", medio: "TRANSFERENCIA", numeroOperacion: p.numeroOperacion, documentoId: null,
    })),
    ...detracciones.map((d) => ({
      // Entra a la cuenta del BN y sale de la de origen (los registros antiguos, sin origen, solo salían).
      ...(d.cuentaOrigenId && d.cuentaFinancieraId === cuenta.id ? { ingreso: d.monto, egreso: 0 } : { ingreso: 0, egreso: d.monto }),
      origen: "DETRACCION_BN", id: d.id, fecha: fechaLima(d.depositadaAt),
      concepto: "Depósito de detracción " + numeroDocumento(d.comprobante.serie, d.comprobante.correlativo),
      tercero: "Banco de la Nación", medio: "DEPOSITO", numeroOperacion: d.numeroOperacion, documentoId: d.comprobante.id,
    })),
    ...cobros.map((p) => ({
      origen: "COBRO", id: p.id, fecha: fechaLima(p.fecha), ingreso: p.montoCuenta ?? p.monto, egreso: 0,
      concepto: `${p.tipo === "DETRACCION" ? "Detracción" : "Cobro"} ${numeroDocumento(p.comprobante.serie, p.comprobante.correlativo)}`,
      tercero: p.comprobante.clienteNombre, medio: p.medio, numeroOperacion: p.numeroOperacion, documentoId: p.comprobante.id,
    })),
    ...pagos.map((p) => ({
      origen: "PAGO", id: p.id, fecha: fechaLima(p.fecha), ingreso: 0, egreso: p.montoCuenta ?? p.monto,
      concepto: `${p.tipo === "DETRACCION" ? "Detracción" : "Pago"} ${etiquetaDocumento(p.cuenta)}`,
      tercero: p.cuenta.proveedor.razonSocial, medio: p.medio, numeroOperacion: p.numeroOperacion, documentoId: p.cuenta.id,
    })),
    ...cuotas.map((q) => ({
      origen: "CUOTA_PANEL", id: q.id, fecha: fechaLima(q.fechaPago), ingreso: 0, egreso: q.montoCuenta ?? r2(q.monto + q.igv),
      concepto: `Alquiler de panel — cuota ${q.numero}`,
      tercero: q.proveedor.razonSocial || q.proveedor.nombre, medio: q.medioPago, numeroOperacion: q.numeroOperacion, documentoId: null,
    })),
  ].sort((a, b) => a.fecha.localeCompare(b.fecha) || a.origen.localeCompare(b.origen) || a.id - b.id);
}

// Saldo actual de una cuenta (también ingresos y egresos desde el corte).
async function saldoDe(cuenta) {
  const movs = await movimientosDe(cuenta);
  const ingresos = r2(movs.reduce((a, m) => a + m.ingreso, 0));
  const egresos = r2(movs.reduce((a, m) => a + m.egreso, 0));
  return { ingresos, egresos, saldo: r2(cuenta.saldoInicial + ingresos - egresos), movimientos: movs.length };
}

// ── Cuentas impresas en cotizaciones y comprobantes ──────────────────────
// Las de caja no sirven para que el cliente pague.
const TIPOS_PARA_DOCUMENTOS = ["BANCO", "DETRACCIONES", "BILLETERA"];
const CAMPOS_DOCUMENTO = { id: true, nombre: true, tipo: true, banco: true, numero: true, cci: true, moneda: true };

const cuentasParaDocumentos = () => prisma.cuentaFinanciera.findMany({
  where: { activo: true, tipo: { in: TIPOS_PARA_DOCUMENTOS } },
  select: CAMPOS_DOCUMENTO,
  orderBy: [{ orden: "asc" }, { nombre: "asc" }],
});

// Precarga: las de la moneda del documento (bancos y billeteras) y la de
// detracciones si el documento la tiene.
function cuentasSugeridas(cuentas, { moneda = "PEN", conDetraccion = false } = {}) {
  return cuentas.filter((c) => (c.tipo === "DETRACCIONES" ? conDetraccion : c.moneda === moneda));
}

// Cuentas de una cotización llevadas a su comprobante: la de detracciones va solo si
// el comprobante la tiene (al sumar el IGV puede pasar de S/ 700, o ser una boleta).
function ajustarCuentaDetraccion(cuentas, disponibles, conDetraccion) {
  const resto = cuentas.filter((c) => c.tipo !== "DETRACCIONES");
  return conDetraccion ? [...resto, ...disponibles.filter((c) => c.tipo === "DETRACCIONES")] : resto;
}

// Copia de las cuentas elegidas (ids) para guardar en el documento, en el orden
// del catálogo; así el PDF no cambia si luego se edita la cuenta. null = sin cuentas.
async function copiaCuentas(ids) {
  if (!Array.isArray(ids)) return undefined; // no vino: no se toca
  const elegidas = new Set(ids.map(Number).filter(Boolean));
  if (!elegidas.size) return null;
  const cuentas = (await cuentasParaDocumentos()).filter((c) => elegidas.has(c.id));
  if (cuentas.length !== elegidas.size) throw errorValidacion("Alguna de las cuentas elegidas no existe o está desactivada");
  return cuentas;
}

module.exports = {
  TIPOS_CUENTA, MONEDAS, resolverCuenta, movimientosDe, saldoDe,
  cuentasParaDocumentos, cuentasSugeridas, ajustarCuentaDetraccion, copiaCuentas,
};
