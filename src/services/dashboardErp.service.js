// Dashboard general del ERP: un resumen de cada área, según el rol.
//   ADMIN    → ventas, líneas, finanzas, operaciones y alertas.
//   VENTAS   → ventas, líneas (Netwise solo con marca NETWISE) y solicitudes de margen.
//   CONTABLE → finanzas y alertas de cobro y pago.
const prisma = require("../config/prisma");
const { r2, hoyLima } = require("./cobros.service");
const { dashboardLinea } = require("./lineasDashboard.service");
const { saldoDe } = require("./cajaBancos.service");
const { flujoEfectivo } = require("./flujoEfectivo.service");
const { cartera } = require("../controllers/cuentasPorCobrar.controller");
const { PENDIENTES } = require("./detracciones.service");
const { saldoPorPagar } = require("../controllers/cuentasPorPagar.controller");

const inicioDia = (f) => new Date(`${f}T00:00:00-05:00`);
const finDia = (f) => new Date(`${f}T23:59:59.999-05:00`);
const enSoles = (monto, moneda, tc) => (moneda === "USD" ? r2(monto * (tc || 1)) : r2(monto));

// Qué secciones ve cada rol. Netwise solo para administradores y usuarios de marca Netwise.
function seccionesPara(role, marca) {
  const netwise = role === "ADMIN" || marca === "NETWISE";
  const lineas = netwise ? ["OUTDOOR", "BTL", "NETWISE"] : ["OUTDOOR", "BTL"];
  if (role === "ADMIN") return { ventas: true, lineas, finanzas: true, operaciones: true, alertas: true };
  if (role === "VENTAS") return { ventas: true, lineas, finanzas: false, operaciones: false, alertas: "margen" };
  if (role === "CONTABLE") return { ventas: false, lineas: [], finanzas: true, operaciones: false, alertas: "cobros" };
  return { ventas: false, lineas: [], finanzas: false, operaciones: false, alertas: false };
}

async function ventas(desde, hasta) {
  const [cotizaciones, comprobantes] = await Promise.all([
    prisma.cotizacion.findMany({
      where: { createdAt: { gte: inicioDia(desde), lte: finDia(hasta) } },
      select: { id: true, total: true, estado: true },
    }),
    prisma.comprobante.findMany({
      where: {
        tipo: { in: ["FACTURA", "BOLETA", "NOTA_CREDITO", "NOTA_DEBITO"] },
        estado: "ACEPTADO",
        fechaEmision: { gte: inicioDia(desde), lte: finDia(hasta) },
      },
      select: { cotizacionId: true, tipo: true, total: true, moneda: true, tipoCambio: true },
    }),
  ]);
  const aprobadas = cotizaciones.filter((c) => ["APROBADA", "FACTURADA"].includes(c.estado));
  // Facturado neto del periodo: facturas y boletas, menos notas de crédito, más notas de débito.
  let facturado = 0;
  for (const c of comprobantes) {
    const signo = c.tipo === "NOTA_CREDITO" ? -1 : 1;
    facturado += signo * enSoles(c.total, c.moneda, c.tipoCambio);
  }
  return {
    cotizaciones: cotizaciones.length,
    cotizado: r2(cotizaciones.reduce((a, c) => a + c.total, 0)),
    aprobado: r2(aprobadas.reduce((a, c) => a + c.total, 0)),
    facturado: r2(facturado),
  };
}

async function lineas(desde, hasta, lista) {
  const resultado = await Promise.all(lista.map((l) => dashboardLinea(l, desde, hasta)));
  return resultado.map((r) => ({ linea: r.linea, ...r.kpis }));
}

async function finanzas(desde, hasta) {
  const [cuentas, flujo, cxc, cxp, detracciones] = await Promise.all([
    prisma.cuentaFinanciera.findMany({ where: { activo: true } }),
    flujoEfectivo(desde, hasta),
    cartera(),
    saldoPorPagar(),
    prisma.detraccionPorDepositar.findMany({ where: PENDIENTES, select: { monto: true, vencimiento: true } }),
  ]);
  const saldos = await Promise.all(cuentas.map((c) => saldoDe(c)));
  const caja = {};
  cuentas.forEach((c, i) => {
    caja[c.moneda] = r2((caja[c.moneda] || 0) + (saldos[i]?.saldo || 0));
  });
  const hoy = hoyLima();
  const detraccionesPend = detracciones.reduce((a, d) => a + d.monto, 0);
  const detraccionesVencidas = detracciones.filter((d) => d.vencimiento.toISOString().slice(0, 10) < hoy);
  return {
    caja,
    flujoEntradas: r2(flujo.entradas?.totales?.total || 0),
    flujoSalidas: r2(flujo.salidas?.totales?.total || 0),
    flujoNeto: r2(flujo.neto?.total || 0),
    porCobrar: cxc.totales?.PEN?.saldo ?? 0,
    porPagar: cxp.saldo?.PEN ?? 0,
    detraccionesPorDepositar: r2(detraccionesPend),
    detraccionesVencidas: detraccionesVencidas.length,
  };
}

async function operaciones() {
  const [solicitudes, ordenes, proyectos] = await Promise.all([
    prisma.solicitudAlmacen.groupBy({ by: ["estado"], _count: true }),
    prisma.ordenCompra.groupBy({ by: ["estado"], _count: true }),
    prisma.proyecto.groupBy({ by: ["estado"], _count: true }),
  ]);
  const conteo = (grupos) => grupos.map((g) => ({ estado: g.estado, cantidad: g._count }));
  return {
    solicitudesAlmacen: conteo(solicitudes),
    ordenesCompra: conteo(ordenes),
    proyectos: conteo(proyectos),
  };
}

async function alertas(rol) {
  const out = {};
  if (rol === "margen" || rol === true) {
    out.solicitudesMargenPendientes = await prisma.solicitudMargen.count({ where: { estado: "PENDIENTE" } });
  }
  if (rol === "cobros" || rol === true) {
    const cxc = await cartera();
    out.cobrosVencidos = { cantidad: cxc.alertas.vencidos.cantidad, montos: cxc.alertas.vencidos.montos };
    out.cobrosPorVencer = { cantidad: cxc.alertas.porVencer.cantidad, montos: cxc.alertas.porVencer.montos };
    const cxp = await saldoPorPagar();
    out.pagosVencidos = cxp.vencidas;
  }
  return out;
}

async function dashboardErp({ role, marca }, desde, hasta) {
  const secciones = seccionesPara(role, marca);
  const bloques = { periodo: { desde, hasta }, secciones };
  const tareas = {};
  if (secciones.ventas) tareas.ventas = ventas(desde, hasta);
  if (secciones.lineas.length) tareas.lineas = lineas(desde, hasta, secciones.lineas);
  if (secciones.finanzas) tareas.finanzas = finanzas(desde, hasta);
  if (secciones.operaciones) tareas.operaciones = operaciones();
  if (secciones.alertas) tareas.alertas = alertas(secciones.alertas);
  const claves = Object.keys(tareas);
  const valores = await Promise.all(claves.map((k) => tareas[k]));
  claves.forEach((k, i) => { bloques[k] = valores[i]; });
  return bloques;
}

module.exports = { dashboardErp, seccionesPara };
