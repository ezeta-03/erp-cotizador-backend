// Dashboard por línea de negocio (Outdoor, BTL, Netwise).
// Clasificación de cada cotización:
//   NETWISE  → marca NETWISE.
//   OUTDOOR  → marca ZAAZMAGO con al menos un ítem de panel.
//   BTL      → el resto de cotizaciones de ZAAZMAGO (catálogo de productos).
// Facturado = comprobantes aceptados (FACTURA/BOLETA) de esas cotizaciones, en soles.
const prisma = require("../config/prisma");
const { r2 } = require("./cobros.service");

const LINEAS = ["OUTDOOR", "BTL", "NETWISE"];
const APROBADAS = ["APROBADA", "FACTURADA"];
const ESTADOS = ["PENDIENTE", "APROBADA", "FACTURADA", "RECHAZADA", "RENEGOCIACION"];
const MESES = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Set", "Oct", "Nov", "Dic"];

const inicioDia = (f) => new Date(`${f}T00:00:00-05:00`);
const finDia = (f) => new Date(`${f}T23:59:59.999-05:00`);
const mesDe = (fecha) => fecha.toLocaleDateString("en-CA", { timeZone: "America/Lima" }).slice(0, 7);
const etiquetaMes = (ym) => `${MESES[Number(ym.slice(5, 7)) - 1]} ${ym.slice(2, 4)}`;
const enSoles = (monto, moneda, tc) => (moneda === "USD" ? r2(monto * (tc || 1)) : r2(monto));

// Facturado neto por cotización, en soles: facturas y boletas aceptadas, más notas de débito
// y menos notas de crédito aceptadas. Devuelve Map(cotizacionId → monto).
function facturadoNeto(comprobantes) {
  const mapa = new Map();
  for (const c of comprobantes) {
    const signo = c.tipo === "NOTA_CREDITO" ? -1 : 1;
    const monto = signo * enSoles(c.total, c.moneda, c.tipoCambio);
    mapa.set(c.cotizacionId, r2((mapa.get(c.cotizacionId) || 0) + monto));
  }
  return mapa;
}

function lineaDe(cot) {
  if (cot.marca === "NETWISE") return "NETWISE";
  if (cot.items.some((i) => i.panelId)) return "OUTDOOR";
  return "BTL";
}

// Nombre legible de un ítem según su catálogo.
function nombreItem(i) {
  return i.servicioNetwise?.nombre || i.panel?.nombre || i.panel?.codigo || i.producto?.servicio || i.nombre || i.descripcion || "Sin nombre";
}

async function dashboardLinea(linea, desde, hasta) {
  const cotizaciones = await prisma.cotizacion.findMany({
    where: { createdAt: { gte: inicioDia(desde), lte: finDia(hasta) } },
    select: {
      id: true, numero: true, total: true, estado: true, marca: true, createdAt: true,
      cliente: { select: { nombreComercial: true } },
      usuario: { select: { nombre: true } },
      items: {
        select: {
          panelId: true, cantidad: true, subtotal: true, nombre: true, descripcion: true,
          producto: { select: { servicio: true } },
          panel: { select: { nombre: true, codigo: true } },
          servicioNetwise: { select: { nombre: true } },
        },
      },
    },
  });
  const delaLinea = cotizaciones.filter((c) => lineaDe(c) === linea);
  const ids = delaLinea.map((c) => c.id);

  const comprobantes = ids.length
    ? await prisma.comprobante.findMany({
      where: { cotizacionId: { in: ids }, tipo: { in: ["FACTURA", "BOLETA", "NOTA_CREDITO", "NOTA_DEBITO"] }, estado: "ACEPTADO" },
      select: { cotizacionId: true, tipo: true, total: true, moneda: true, tipoCambio: true },
    })
    : [];
  const facturadoPorCot = facturadoNeto(comprobantes);

  const mensual = new Map();
  const estados = new Map(ESTADOS.map((e) => [e, 0]));
  const productos = new Map();
  let cotizado = 0;
  let aprobado = 0;
  let facturado = 0;
  let cantAprobadas = 0;

  for (const c of delaLinea) {
    const mes = mesDe(c.createdAt);
    const m = mensual.get(mes) || { mes: etiquetaMes(mes), cotizado: 0, aprobado: 0 };
    m.cotizado = r2(m.cotizado + c.total);
    cotizado += c.total;
    if (APROBADAS.includes(c.estado)) {
      m.aprobado = r2(m.aprobado + c.total);
      aprobado += c.total;
      cantAprobadas += 1;
    }
    mensual.set(mes, m);
    estados.set(c.estado, (estados.get(c.estado) || 0) + 1);
    facturado += facturadoPorCot.get(c.id) || 0;
    for (const i of c.items) {
      const nombre = nombreItem(i);
      const p = productos.get(nombre) || { nombre, cantidad: 0, monto: 0 };
      p.cantidad += i.cantidad || 0;
      p.monto += i.subtotal || 0;
      productos.set(nombre, p);
    }
  }

  const ultimas = delaLinea
    .slice()
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, 8)
    .map((c) => ({
      id: c.id,
      numero: c.numero,
      cliente: c.cliente?.nombreComercial || "Sin cliente",
      vendedor: c.usuario?.nombre || "",
      fecha: c.createdAt.toLocaleDateString("en-CA", { timeZone: "America/Lima" }),
      total: r2(c.total),
      estado: c.estado,
    }));

  return {
    linea,
    desde,
    hasta,
    kpis: {
      cotizaciones: delaLinea.length,
      cotizado: r2(cotizado),
      aprobado: r2(aprobado),
      facturado: r2(facturado),
      tasaAprobacion: delaLinea.length ? r2((cantAprobadas / delaLinea.length) * 100) : 0,
    },
    mensual: [...mensual.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, v]) => v),
    estados: [...estados.entries()].filter(([, n]) => n > 0).map(([estado, cantidad]) => ({ estado, cantidad })),
    productos: [...productos.values()]
      .map((p) => ({ nombre: p.nombre, cantidad: r2(p.cantidad), monto: r2(p.monto) }))
      .sort((a, b) => b.monto - a.monto)
      .slice(0, 8),
    ultimas,
  };
}

module.exports = { dashboardLinea, LINEAS, lineaDe, facturadoNeto };
