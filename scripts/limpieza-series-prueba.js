// Limpieza de los comprobantes emitidos en SUNAT beta (modo demo de SmartPSE),
// antes de pasar a SUNAT real. Borra:
//   - los comprobantes de las series de prueba (F999, B999, FC99, BC99, FD99, BD99),
//   - F001-00000001 si se emitió antes del 2026-11-01 (la prueba previa a las series demo),
//   - las notas que modifican a cualquiera de ellos,
// con sus ítems, cobros, constancias y detracciones por depositar; y las filas de
// numeración de esas series (F001 solo si ya no le queda ningún comprobante).
// Las cotizaciones que quedaron FACTURADAS solo por estos comprobantes vuelven a APROBADA.
// No toca los comprobantes del portal SOL (origen EXTERNO) ni ninguna otra serie.
//
//   node scripts/limpieza-series-prueba.js             → solo muestra lo que borraría
//   node scripts/limpieza-series-prueba.js --ejecutar  → guarda un respaldo JSON y borra todo
//                                                        en UNA transacción
//
// Guardas: la base de datos debe venir de la terminal (DATABASE_URL) y, para borrar,
// también CONFIRMO_BORRADO=si. Si algo falla, la transacción se revierte completa.
const URL_DESTINO = process.env.DATABASE_URL;
if (!URL_DESTINO) {
  console.error("❌ Define DATABASE_URL en la terminal antes de correr el script (no se usa el .env).");
  process.exit(1);
}
const EJECUTAR = process.argv.includes("--ejecutar");
if (EJECUTAR && process.env.CONFIRMO_BORRADO !== "si") {
  console.error("❌ Para borrar define también CONFIRMO_BORRADO=si. Sin eso no se ejecuta nada.");
  process.exit(1);
}
// El .env da las claves de Supabase Storage (constancias); la base sigue siendo la de la terminal.
require("dotenv").config({ quiet: true });
process.env.DATABASE_URL = URL_DESTINO;
const fs = require("fs");
const path = require("path");
const { PrismaClient } = require("@prisma/client");
const almacenamiento = require("../src/services/almacenamiento.service");

const prisma = new PrismaClient({ datasources: { db: { url: URL_DESTINO } } });
const host = new URL(URL_DESTINO.replace(/^postgres(ql)?:/, "http:")).host;

const SERIES_PRUEBA = ["F999", "B999", "FC99", "BC99", "FD99", "BD99"];
const ANTES_DE = new Date("2026-11-01T00:00:00-05:00");
const MOTIVOS_NC_TOTAL = ["01", "02", "06"];
const numero = (c) => `${c.serie}-${String(c.correlativo).padStart(8, "0")}`;

async function calcular(db) {
  const base = await db.comprobante.findMany({
    where: {
      origen: { not: "EXTERNO" },
      OR: [
        { serie: { in: SERIES_PRUEBA } },
        { serie: "F001", correlativo: 1, fechaEmision: { lt: ANTES_DE } },
      ],
    },
    select: { id: true },
  });
  // Notas que modifican a los anteriores (y notas de esas notas, si las hubiera).
  const ids = new Set(base.map((c) => c.id));
  for (let nuevos = [...ids]; nuevos.length;) {
    const notas = await db.comprobante.findMany({ where: { referenciaId: { in: nuevos }, id: { notIn: [...ids] } }, select: { id: true } });
    nuevos = notas.map((n) => n.id);
    nuevos.forEach((id) => ids.add(id));
  }

  const comprobantes = await db.comprobante.findMany({
    where: { id: { in: [...ids] } },
    include: {
      items: true,
      pagos: { include: { adjuntos: true } },
      detraccionesPorDepositar: true,
    },
    orderBy: { id: "asc" },
  });

  // Cotizaciones FACTURADAS que se quedan sin ningún comprobante vigente al borrar estos.
  const cotIds = [...new Set(comprobantes.map((c) => c.cotizacionId).filter(Boolean))];
  const cotizaciones = await db.cotizacion.findMany({
    where: { id: { in: cotIds } },
    select: {
      id: true, numero: true, estado: true,
      comprobantes: {
        where: { id: { notIn: [...ids] }, tipo: { in: ["FACTURA", "BOLETA"] }, estado: { not: "RECHAZADO" } },
        select: { id: true, notasCredito: { where: { estado: "ACEPTADO", tipo: "NOTA_CREDITO", motivoCodigo: { in: MOTIVOS_NC_TOTAL } }, select: { id: true } } },
      },
    },
  });
  const aAprobada = cotizaciones.filter((q) => q.estado === "FACTURADA" && !q.comprobantes.some((c) => c.notasCredito.length === 0));

  // Numeración: las series de prueba, y F001 solo si no le queda ningún comprobante.
  const quedanF001 = await db.comprobante.count({ where: { serie: "F001", id: { notIn: [...ids] } } });
  const series = await db.serieComprobante.findMany({
    where: { serie: { in: [...SERIES_PRUEBA, ...(quedanF001 === 0 ? ["F001"] : [])] } },
  });

  const pagos = comprobantes.flatMap((c) => c.pagos);
  const meses = [...new Set(pagos.filter((p) => p.tipo === "COBRO").map((p) => p.fecha.toISOString().slice(0, 7)))];
  const planillasCerradas = meses.length
    ? await db.planilla.findMany({ where: { periodo: { in: meses }, estado: "CERRADA" }, select: { periodo: true } })
    : [];

  return { comprobantes, aAprobada, series, quedanF001, pagos, planillasCerradas };
}

function mostrar({ comprobantes, aAprobada, series, quedanF001, pagos, planillasCerradas }) {
  console.log(`\nBase de datos destino: ${host}`);
  console.log(`\nComprobantes a borrar (${comprobantes.length}):`);
  for (const c of comprobantes) {
    const cobrado = c.pagos.reduce((a, p) => a + p.monto, 0);
    console.log(`  ${numero(c).padEnd(14)} ${c.tipo.padEnd(12)} ${c.estado.padEnd(9)} ${c.moneda} ${c.total.toFixed(2).padStart(10)}  ${c.clienteNombre.slice(0, 40)}${cobrado ? `  · cobros ${cobrado.toFixed(2)}` : ""}`);
  }
  const adjuntos = pagos.flatMap((p) => p.adjuntos);
  const detracciones = comprobantes.flatMap((c) => c.detraccionesPorDepositar);
  console.log(`\nCon ellos: ${comprobantes.reduce((a, c) => a + c.items.length, 0)} ítems, ${pagos.length} cobros (${pagos.filter((p) => p.cuentaFinancieraId).length} en cuentas de Caja y Bancos), ${adjuntos.length} constancias, ${detracciones.length} detracciones por depositar.`);
  console.log(`\nCotizaciones que vuelven a APROBADA (${aAprobada.length}): ${aAprobada.map((q) => q.numero).join(", ") || "ninguna"}`);
  console.log(`Numeración que se borra: ${series.map((s) => `${s.serie} (iba en ${s.correlativo})`).join(", ") || "ninguna"}`);
  if (quedanF001 > 0) console.log(`⚠️  F001 conserva su numeración: tiene ${quedanF001} comprobante(s) que no se borran.`);
  if (planillasCerradas.length) {
    console.log(`⚠️  Planillas ya cerradas con comisiones de estos cobros: ${planillasCerradas.map((p) => p.periodo).join(", ")} (no se recalculan).`);
  }
}

async function main() {
  const datos = await calcular(prisma);
  mostrar(datos);
  if (!EJECUTAR) {
    console.log("\nSimulación: no se borró nada. Para borrar: CONFIRMO_BORRADO=si y --ejecutar.");
    return;
  }
  if (!datos.comprobantes.length && !datos.series.length) {
    console.log("\nNo hay nada que borrar.");
    return;
  }

  // Respaldo completo antes de tocar nada.
  const archivo = path.resolve(`respaldo-limpieza-series-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  fs.writeFileSync(archivo, JSON.stringify({ host, fecha: new Date().toISOString(), ...datos }, null, 2));
  console.log(`\n💾 Respaldo guardado en ${archivo}`);

  const ids = datos.comprobantes.map((c) => c.id);
  const rutas = datos.pagos.flatMap((p) => p.adjuntos.map((a) => a.ruta));
  await prisma.$transaction(async (tx) => {
    // Primero las notas (referencian a los demás); ítems, cobros, constancias y detracciones caen en cascada.
    await tx.comprobante.deleteMany({ where: { id: { in: ids }, referenciaId: { not: null } } });
    await tx.comprobante.deleteMany({ where: { id: { in: ids } } });
    for (const q of datos.aAprobada) {
      await tx.cotizacion.update({ where: { id: q.id }, data: { estado: "APROBADA", facturadaAt: null } });
    }
    await tx.serieComprobante.deleteMany({ where: { serie: { in: datos.series.map((s) => s.serie) } } });
  }, { timeout: 60000 });
  await almacenamiento.borrar(rutas);
  console.log(`✅ Borrados ${ids.length} comprobantes, ${datos.series.length} series y ${rutas.length} constancias; ${datos.aAprobada.length} cotizaciones vuelven a APROBADA.`);
}

main()
  .catch((e) => {
    console.error("❌ No se borró nada:", e.message);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
