// Limpieza de datos de prueba en producción: SOLO lo ligado a "Cliente Prueba"
// y a los proveedores Zenteno y Claude. No toca otros clientes ni proveedores
// (en particular, las cuentas por pagar de Blanca Vergara).
//
//   node scripts/limpieza-prueba.js             → solo cuenta lo que se borraría (no borra)
//   node scripts/limpieza-prueba.js --ejecutar  → borra todo en UNA transacción
//
// Si cualquier paso falla (una relación que no se previó), la transacción se
// revierte completa: nada queda a medias.
// Guardas: el destino debe venir de la terminal. Prisma lee el .env (que apunta a
// producción) al cargarse, así que la URL se captura ANTES de cargarlo.
const URL_DESTINO = process.env.DATABASE_URL;
if (!URL_DESTINO) {
  console.error("❌ Define DATABASE_URL en la terminal antes de correr el script (no se usa el .env).");
  process.exit(1);
}
const { PrismaClient } = require("@prisma/client");
const prisma = new PrismaClient({ datasources: { db: { url: URL_DESTINO } } });

const EJECUTAR = process.argv.includes("--ejecutar");
const host = new URL(URL_DESTINO.replace(/^postgres(ql)?:/, "http:")).host;
console.log(`Base de datos destino: ${host}`);
if (EJECUTAR && process.env.CONFIRMO_BORRADO !== "si") {
  console.error("❌ Para borrar define también CONFIRMO_BORRADO=si. Sin eso no se ejecuta nada.");
  process.exit(1);
}
const CLIENTE = "Cliente Prueba";
const PROVEEDORES = ["ZENTENO RAMIREZ", "Claude"];
const PROTEGIDOS = ["Blanca Vergara"];

const ids = (lista) => lista.map((x) => x.id);
const contiene = (texto) => ({ contains: texto, mode: "insensitive" });

async function calcular(db) {
  // ── Cliente Prueba ───────────────────────────────────────────────
  const clientes = ids(await db.cliente.findMany({ where: { nombreComercial: contiene(CLIENTE) }, select: { id: true } }));
  const cotizaciones = ids(await db.cotizacion.findMany({ where: { clienteId: { in: clientes } }, select: { id: true } }));
  const proyectos = ids(await db.proyecto.findMany({
    where: { OR: [{ clienteId: { in: clientes } }, { cotizacionId: { in: cotizaciones } }] }, select: { id: true },
  }));
  const reservas = ids(await db.reserva.findMany({
    where: { OR: [{ clienteId: { in: clientes } }, { cotizacionId: { in: cotizaciones } }] }, select: { id: true },
  }));
  const eventos = ids(await db.eventoProduccionInstalacion.findMany({ where: { reservaId: { in: reservas } }, select: { id: true } }));
  const cotItems = ids(await db.cotizacionItem.findMany({ where: { cotizacionId: { in: cotizaciones } }, select: { id: true } }));
  const adicionales = ids(await db.cotizacionAdicional.findMany({ where: { cotizacionItemId: { in: cotItems } }, select: { id: true } }));
  const logs = ids(await db.cotizacionLog.findMany({ where: { cotizacionId: { in: cotizaciones } }, select: { id: true } }));
  const margenes = ids(await db.solicitudMargen.findMany({
    where: { OR: [{ clienteId: { in: clientes } }, { cotizacionId: { in: cotizaciones } }] }, select: { id: true },
  }));

  // ── Comprobantes (facturas, boletas, notas) de Cliente Prueba y de Zenteno como cliente ───
  const compsDirectos = ids(await db.comprobante.findMany({
    where: { OR: [{ clienteId: { in: clientes } }, { cotizacionId: { in: cotizaciones } }, { clienteNombre: contiene(CLIENTE) }, { clienteNombre: contiene('ZENTENO RAMIREZ') }, { clienteNumDoc: { in: ['20414245489', '10459939259'] } }] },
    select: { id: true },
  }));
  const notasDeEstos = ids(await db.comprobante.findMany({
    where: { referenciaId: { in: compsDirectos }, id: { notIn: compsDirectos } }, select: { id: true },
  }));
  const comprobantes = [...new Set([...compsDirectos, ...notasDeEstos])];

  // ── Almacén y proyectos ligados al cliente ──────────────────────
  const ordenesAlm = ids(await db.ordenAlmacen.findMany({
    where: { OR: [{ clienteId: { in: clientes } }, { proyectoId: { in: proyectos } }] }, select: { id: true },
  }));
  const movimientos = ids(await db.movimientoAlmacen.findMany({
    where: { OR: [{ clienteId: { in: clientes } }, { proyectoId: { in: proyectos } }, { ordenId: { in: ordenesAlm } }] }, select: { id: true },
  }));
  const ordenAlmItems = ids(await db.ordenAlmacenItem.findMany({ where: { ordenId: { in: ordenesAlm } }, select: { id: true } }));
  const solicitudes = ids(await db.solicitudAlmacen.findMany({
    where: { OR: [{ proyectoId: { in: proyectos } }, { movimientoId: { in: movimientos } }] }, select: { id: true },
  }));

  // ── Proveedores Zenteno y Claude (cuentas por pagar y compras) ──
  const proveedores = await db.proveedorCompra.findMany({
    where: { OR: PROVEEDORES.flatMap((p) => [{ razonSocial: contiene(p) }, { nombreComercial: contiene(p) }]) },
    select: { id: true, razonSocial: true },
  });
  const provIds = ids(proveedores);
  const cuentasPagar = ids(await db.cuentaPorPagar.findMany({ where: { proveedorId: { in: provIds } }, select: { id: true } }));
  const pagosCxP = await db.pagoCuentaPorPagar.count({ where: { cuentaId: { in: cuentasPagar } } });
  const ordenesCompra = ids(await db.ordenCompra.findMany({ where: { proveedorId: { in: provIds } }, select: { id: true } }));

  // Protección: ninguna cuenta/proveedor protegido puede estar en el alcance.
  const protegidos = await db.proveedorCompra.findMany({
    where: { OR: PROTEGIDOS.flatMap((p) => [{ razonSocial: contiene(p) }, { nombreComercial: contiene(p) }]), id: { in: provIds } },
    select: { id: true, razonSocial: true },
  });

  return {
    clientes, cotizaciones, proyectos, reservas, eventos, cotItems, adicionales, logs, margenes,
    comprobantes, ordenesAlm, ordenAlmItems, movimientos, solicitudes,
    proveedores, provIds, cuentasPagar, ordenesCompra, pagosCxP, protegidos,
  };
}

async function borrar(tx, s) {
  // 1. Reservas (ocupación de paneles) y sus eventos de instalación.
  await tx.eventoProduccionInstalacion.deleteMany({ where: { id: { in: s.eventos } } });
  await tx.reserva.deleteMany({ where: { id: { in: s.reservas } } });
  // 2. Comprobantes: primero soltar notas que referencian a los que se borran.
  await tx.comprobante.updateMany({ where: { referenciaId: { in: s.comprobantes }, id: { notIn: s.comprobantes } }, data: { referenciaId: null } });
  await tx.comprobante.deleteMany({ where: { id: { in: s.comprobantes } } });
  // 3. Cuentas por pagar de Zenteno y Claude (cascada a pagos y adjuntos).
  await tx.cuentaPorPagar.deleteMany({ where: { id: { in: s.cuentasPagar } } });
  // 4. Compras de esos proveedores (cascada a sus ítems).
  await tx.ordenCompra.deleteMany({ where: { id: { in: s.ordenesCompra } } });
  // 5. Almacén: solicitudes, movimientos, órdenes (con sus ítems).
  await tx.solicitudAlmacen.deleteMany({ where: { id: { in: s.solicitudes } } });
  await tx.movimientoAlmacen.deleteMany({ where: { id: { in: s.movimientos } } });
  await tx.ordenAlmacenItem.deleteMany({ where: { id: { in: s.ordenAlmItems } } });
  await tx.ordenAlmacen.deleteMany({ where: { id: { in: s.ordenesAlm } } });
  // 6. Cotizaciones de Cliente Prueba (todas las modalidades): hijos primero.
  await tx.cotizacionAdicional.deleteMany({ where: { id: { in: s.adicionales } } });
  await tx.cotizacionItem.deleteMany({ where: { id: { in: s.cotItems } } });
  await tx.cotizacionLog.deleteMany({ where: { id: { in: s.logs } } });
  await tx.solicitudMargen.deleteMany({ where: { id: { in: s.margenes } } });
  // 7. Proyectos (cascada a presupuestos) y luego cotizaciones.
  await tx.proyecto.deleteMany({ where: { id: { in: s.proyectos } } });
  await tx.cotizacion.deleteMany({ where: { id: { in: s.cotizaciones } } });
  // 8. Registros de proveedor de Zenteno y Claude (después de todos sus documentos).
  await tx.itemProveedor.deleteMany({ where: { proveedorId: { in: s.provIds } } });
  await tx.proveedorCompra.deleteMany({ where: { id: { in: s.provIds } } });
}

(async () => {
  const s = await calcular(prisma);
  console.log(`\nAlcance (${EJECUTAR ? "BORRADO" : "DIAGNÓSTICO, no se borra nada"}):`);
  const filas = [
    ["Cliente Prueba (clientes que coinciden)", s.clientes.length],
    ["Cotizaciones de Cliente Prueba (todas las modalidades)", s.cotizaciones.length],
    ["  ítems de cotización", s.cotItems.length],
    ["  adicionales de ítems", s.adicionales.length],
    ["  bitácora de cotización", s.logs.length],
    ["  solicitudes de margen", s.margenes.length],
    ["Proyectos del cliente o de sus cotizaciones", s.proyectos.length],
    ["Reservas de paneles (ocupación)", s.reservas.length],
    ["  eventos de instalación", s.eventos.length],
    ["Comprobantes (facturas, boletas, notas) del cliente", s.comprobantes.length],
    ["Órdenes de almacén del cliente o proyectos", s.ordenesAlm.length],
    ["  ítems de orden de almacén", s.ordenAlmItems.length],
    ["Movimientos de almacén", s.movimientos.length],
    ["Solicitudes de almacén", s.solicitudes.length],
    ["Registros de proveedor que se borrarán (Zenteno/Claude)", s.proveedores.length],
    ["Cuentas por pagar de esos proveedores", s.cuentasPagar.length],
    ["  pagos de esas cuentas (incluye Caja y Bancos)", s.pagosCxP],
    ["Órdenes de compra de esos proveedores", s.ordenesCompra.length],
  ];
  for (const [etiqueta, n] of filas) console.log(`  ${String(n).padStart(5)}  ${etiqueta}`);
  console.log("\nProveedores que se borrarán sus documentos:", s.proveedores.map((p) => p.razonSocial).join(" | ") || "(ninguno)");

  if (s.protegidos.length) {
    console.log("\n❌ ALTO: hay un proveedor protegido en el alcance:", s.protegidos.map((p) => p.razonSocial).join(", "));
    console.log("   No se borra nada. Revisa el criterio.");
    return;
  }
  if (!EJECUTAR) {
    console.log("\nSin --ejecutar no se borra nada. Revisa los números y vuelve a correr con --ejecutar.");
    return;
  }

  await prisma.$transaction((tx) => borrar(tx, s), { timeout: 120000, maxWait: 20000 });
  console.log("\n✅ Borrado completo en una transacción. Vuelve a correr sin --ejecutar para confirmar que el alcance quedó en cero.");
})()
  .catch((e) => {
    console.error("\n❌ Error. La transacción se revirtió: no se borró nada.\n", e.message.slice(0, 1200));
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
