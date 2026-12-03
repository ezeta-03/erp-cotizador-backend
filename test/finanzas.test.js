// Pruebas de la lógica de finanzas que no necesita base de datos:
// plazo de detracción (5.º día hábil) y estado del cobro de un comprobante.
// Ejecutar: npm test
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { plazoDetraccion } = require("../src/services/antiguedad.service");
const { resumenCobro } = require("../src/services/cobros.service");

// Factura de S/ 1,180 con detracción del 12% (S/ 141.60): el neto del cliente es S/ 1,038.40.
const factura = (extra = {}) => ({
  tipo: "FACTURA", estado: "ACEPTADO", total: 1180, moneda: "PEN",
  detraccionMonto: 141.6, detraccionPorcentaje: 12, formaPago: "CONTADO", ...extra,
});
const cobro = (c, pagos, notas = []) => resumenCobro(c, pagos, notas);

test("plazo de detracción: 5.º día hábil del mes siguiente", () => {
  // 2026-11-17 → noviembre; diciembre 2026 empieza martes:
  // 1 (mar), 2, 3, 4, 7 (lun) → 5.º día hábil = 7 de diciembre.
  assert.equal(plazoDetraccion("2026-11-17"), "2026-12-07");
  // enero 2026 → febrero empieza domingo: 2, 3, 4, 5, 6 → 6 de febrero.
  assert.equal(plazoDetraccion("2026-01-15"), "2026-02-06");
});

test("sin pagos: pendiente, con neto y detracción por cobrar", () => {
  const r = cobro(factura(), []);
  assert.equal(r.estado, "PENDIENTE");
  assert.equal(r.netoCliente, 1038.4);
  assert.equal(r.saldo, 1038.4);
  assert.equal(r.saldoDetraccion, 141.6);
});

test("cobro del 100% incluida la detracción: pagado y sin detracción por cobrar", () => {
  const r = cobro(factura(), [{ tipo: "COBRO", monto: 1180 }]);
  assert.equal(r.estado, "PAGADO");
  assert.equal(r.saldo, 0);
  assert.equal(r.saldoDetraccion, 0);
});

test("cobro del neto: parcial hasta que el cliente deposite la detracción", () => {
  const parcial = cobro(factura(), [{ tipo: "COBRO", monto: 1038.4 }]);
  assert.equal(parcial.estado, "PARCIAL");
  assert.equal(parcial.saldoDetraccion, 141.6);

  const completo = cobro(factura(), [
    { tipo: "COBRO", monto: 1038.4 },
    { tipo: "DETRACCION", monto: 141.6 },
  ]);
  assert.equal(completo.estado, "PAGADO");
  assert.equal(completo.saldoDetraccion, 0);
});

test("nota de crédito de anulación total: anulado", () => {
  const r = cobro(factura(), [], [{ tipo: "NOTA_CREDITO", motivoCodigo: "01", total: 1180 }]);
  assert.equal(r.estado, "ANULADO");
});

test("crédito con cuota vencida sin cobrar: vencido", () => {
  const r = cobro(
    factura({ formaPago: "CREDITO", cuotas: [{ monto: 1038.4, fechaVencimiento: "2020-01-01" }] }),
    []
  );
  assert.equal(r.estado, "VENCIDO");
  assert.equal(r.proximoVencimiento, "2020-01-01");
});

test("notas de venta y comprobantes no aceptados no generan cobro", () => {
  assert.equal(cobro(factura({ tipo: "NOTA_CREDITO" }), []), null);
  assert.equal(cobro(factura({ estado: "RECHAZADO" }), []), null);
});

// Clasificación de cotizaciones por línea de negocio (dashboards Outdoor, BTL y Netwise).
const { lineaDe } = require("../src/services/lineasDashboard.service");

test("línea de negocio: Netwise por marca, Outdoor por panel, BTL el resto", () => {
  assert.equal(lineaDe({ marca: "NETWISE", items: [{ panelId: 3 }] }), "NETWISE");
  assert.equal(lineaDe({ marca: "ZAAZMAGO", items: [{ productoId: 1 }, { panelId: 3 }] }), "OUTDOOR");
  assert.equal(lineaDe({ marca: "ZAAZMAGO", items: [{ productoId: 1 }] }), "BTL");
});

// Facturado neto por cotización: las notas de crédito restan y las de débito suman.
const { facturadoNeto } = require("../src/services/lineasDashboard.service");

test("facturado neto: resta notas de crédito y suma notas de débito", () => {
  const mapa = facturadoNeto([
    { cotizacionId: 9, tipo: "FACTURA", total: 2537, moneda: "PEN" },
    { cotizacionId: 9, tipo: "NOTA_CREDITO", total: 295, moneda: "PEN" },
    { cotizacionId: 8, tipo: "FACTURA", total: 100, moneda: "USD", tipoCambio: 3.5 },
    { cotizacionId: 8, tipo: "NOTA_DEBITO", total: 47.2, moneda: "PEN" },
  ]);
  assert.equal(mapa.get(9), 2242);
  assert.equal(mapa.get(8), 397.2);
});

// Secciones del dashboard general según el rol.
const { seccionesPara } = require("../src/services/dashboardErp.service");

test("dashboard general: cada rol ve sus áreas; Netwise solo admin o marca Netwise", () => {
  assert.deepEqual(seccionesPara("ADMIN", "ZAAZMAGO").lineas, ["OUTDOOR", "BTL", "NETWISE"]);
  assert.equal(seccionesPara("ADMIN", "ZAAZMAGO").finanzas, true);
  assert.deepEqual(seccionesPara("VENTAS", "ZAAZMAGO").lineas, ["OUTDOOR", "BTL"]);
  assert.deepEqual(seccionesPara("VENTAS", "NETWISE").lineas, ["OUTDOOR", "BTL", "NETWISE"]);
  assert.equal(seccionesPara("VENTAS", "ZAAZMAGO").finanzas, false);
  assert.equal(seccionesPara("CONTABLE", "ZAAZMAGO").ventas, false);
  assert.equal(seccionesPara("CONTABLE", "ZAAZMAGO").finanzas, true);
});

// RRHH: tardanzas, días laborables y validación del archivo del reloj.
const rrhh = require("../src/services/rrhh.service");
const cfg = { horaEntrada: "08:00", toleranciaMinutos: 10, diasLaborables: "1,2,3,4,5" };

test("tardanza: minutos después de la tolerancia, cero dentro de ella", () => {
  assert.equal(rrhh.tardanzaMinutos("08:05", cfg), 0);
  assert.equal(rrhh.tardanzaMinutos("08:10", cfg), 0);
  assert.equal(rrhh.tardanzaMinutos("08:25", cfg), 15);
  assert.equal(rrhh.tardanzaMinutos("09:00", cfg), 50);
});

test("días laborables: lunes a viernes de noviembre 2026 hasta el 17", () => {
  // 2026-11-01 es domingo; laborables hasta el 17: 2,3,4,5,6,9,10,11,12,13,16,17 = 12 días.
  assert.equal(rrhh.diasLaborables("2026-11", "2026-11-17", cfg).length, 12);
});

test("validación del reloj: DNI, fecha y horas", () => {
  const { validas, errores } = rrhh.validarFilasReloj([
    { dni: "12345678", fecha: "2026-11-02", entrada: "08:03", salida: "17:05" },
    { dni: "12A45678", fecha: "2026-11-02", entrada: "08:00" },
    { dni: "12345678", fecha: "02/11/2026", entrada: "08:00" },
    { dni: "12345678", fecha: "2026-11-02", entrada: "25:00" },
  ]);
  assert.equal(validas.length, 1);
  assert.equal(errores.length, 3);
  // Un DNI corto (por ejemplo "123") se completa con ceros: Excel suele quitarlos.
  assert.equal(rrhh.validarFilasReloj([{ dni: "123", fecha: "2026-11-02", entrada: "08:00" }]).validas[0].dni, "00000123");
  assert.equal(errores[0].motivo, "DNI inválido");
});

// Planilla mensual: descuentos por faltas y tardanzas, comisión y neto.
const planilla = require("../src/services/planilla.service");

test("planilla: faltas, tardanza, comisión y neto", () => {
  // Sueldo 3000: día = 100; minuto = 3000/30/8/60 = 0.20833…
  const l = planilla.calcularLinea({
    sueldoBase: 3000, asignacion: 200, diasFalta: 2, tardanzaMinutos: 30, comision: 150, otrosDescuentos: 50,
  });
  assert.equal(l.faltasDescuento, 200);
  assert.equal(l.tardanzaDescuento, 6.25);
  assert.equal(l.neto, 3000 + 200 + 150 - 200 - 6.25 - 50);
});

test("planilla: el neto nunca es negativo y la comisión es sobre lo cobrado", () => {
  const l = planilla.calcularLinea({ sueldoBase: 1000, diasFalta: 30, otrosDescuentos: 500 });
  assert.equal(l.neto, 0);
  assert.equal(planilla.comisionDe(10000, 3), 300);
  assert.equal(planilla.ultimoDia("2026-02"), "2026-02-28");
});

// ── Detracciones: reglas revisadas en diciembre de 2026 ──────────────────────
const { plazoDetraccionPrestador } = require("../src/services/antiguedad.service");
const { maximoDetraccion, saldoDeDetraccion } = require("../src/services/cobros.service");

test("plazo propio de detracción: 5.º día hábil siguiente al cobro", () => {
  // Cobro el martes 2026-12-01: 2, 3, 4, 7 y 8 de diciembre.
  assert.equal(plazoDetraccionPrestador("2026-12-01"), "2026-12-08");
  // Cobro el viernes: cuenta desde el lunes.
  assert.equal(plazoDetraccionPrestador("2026-12-04"), "2026-12-11");
  // Cambio de año.
  assert.equal(plazoDetraccionPrestador("2026-12-30"), "2027-01-06");
});

test("detracción depositada sin céntimos: queda pagada y el neto se ajusta", () => {
  // S/ 141.60 depositados como S/ 142: el cliente paga S/ 1,038.00.
  const r = cobro(factura(), [{ tipo: "DETRACCION", monto: 142 }, { tipo: "COBRO", monto: 1038 }]);
  assert.equal(r.saldoDetraccion, 0);
  assert.equal(r.estado, "PAGADO");
  assert.equal(maximoDetraccion(141.6, 0), 142);
  assert.equal(maximoDetraccion(141.4, 0), 141.4);
  assert.equal(saldoDeDetraccion(141.4, 141), 0);
  assert.equal(saldoDeDetraccion(141.4, 100), 41.4);
});

test("cliente paga el 100 % en dos partes: la detracción la depositamos nosotros", () => {
  const parcial = cobro(factura(), [{ tipo: "COBRO", monto: 500 }]);
  assert.equal(parcial.pagoTotal, false);
  assert.equal(parcial.faltaTotal, 680);
  const total = cobro(factura(), [{ tipo: "COBRO", monto: 500 }, { tipo: "COBRO", monto: 680 }]);
  assert.equal(total.pagoTotal, true);
  assert.equal(total.estado, "PAGADO");
});

test("pago del 100 % descontando una nota de crédito parcial", () => {
  const r = cobro(factura(), [{ tipo: "COBRO", monto: 1062 }], [{ tipo: "NOTA_CREDITO", motivoCodigo: "04", total: 118 }]);
  assert.equal(r.pagoTotal, true);
  assert.equal(r.estado, "PAGADO");
});

test("sin detracción no hay pago total que depositar", () => {
  const r = cobro(factura({ detraccionMonto: null, detraccionPorcentaje: null }), [{ tipo: "COBRO", monto: 1180 }]);
  assert.equal(r.pagoTotal, false);
  assert.equal(r.faltaTotal, null);
  assert.equal(r.estado, "PAGADO");
});

// ── SUNAT: lectura de la respuesta del PSE y XML ─────────────────────────────
const { interpretarEnvio } = require("../src/services/smartpse.client");
const { estadoDeEnvio } = require("../src/services/facturacion.service");
const { zipUnArchivo } = require("../src/utils/zip");
const cdr = (codigo, nota = "") => Buffer.from(`<r><cbc:Note>${nota}</cbc:Note><cbc:ResponseCode>${codigo}</cbc:ResponseCode></r>`);
const b64 = (b) => b.toString("base64");

test("respuesta de SUNAT: manda el código del CDR", () => {
  assert.equal(interpretarEnvio({ rechazado: false, cdr: b64(cdr("0")) }).aceptado, true);
  const obs = interpretarEnvio({ rechazado: false, mensaje: "Aceptado", cdr: b64(cdr("0", "4252 - El dato no es válido")) });
  assert.equal(obs.aceptado, true);
  assert.match(obs.mensaje, /4252/);
  const rech = interpretarEnvio({ rechazado: false, cdr: b64(cdr("3244")) });
  assert.equal(rech.aceptado, false);
  assert.equal(rech.rechazado, true);
  // CDR dentro de un ZIP.
  assert.equal(interpretarEnvio({ rechazado: false, cdr: b64(zipUnArchivo("R.xml", cdr("0"))) }).aceptado, true);
});

test("sin CDR: el código sale del mensaje y no del año de una fecha", () => {
  assert.equal(interpretarEnvio({ rechazado: true, mensaje: "0111 No tiene el perfil" }).codigo, "0111");
  assert.equal(interpretarEnvio({ rechazado: true, mensaje: "Rechazado el 01/12/2026: 1033 registrado" }).codigo, "1033");
  assert.equal(interpretarEnvio({ rechazado: true, mensaje: "Servicio caído 2026-12-01" }).codigo, null);
});

test("1033 solo se acepta si ya se había intentado enviar el mismo XML", () => {
  const r = { aceptado: false, rechazado: true, codigo: "1033" };
  assert.equal(estadoDeEnvio(r, true), "ACEPTADO");
  assert.equal(estadoDeEnvio(r, false), "RECHAZADO");
  assert.equal(estadoDeEnvio({ aceptado: false, rechazado: false, codigo: null }, false), "ERROR");
});

const { generarXml } = require("../src/services/sunat/ubl");
test("XML: textos sin saltos de línea y cantidades sin restos de coma flotante", () => {
  const xml = generarXml({
    tipo: "BOLETA", serie: "B001", correlativo: 1, fechaEmision: "2026-12-01T15:00:00Z", moneda: "PEN",
    clienteTipoDoc: "0", clienteNumDoc: "-", clienteNombre: "A & B", valorVenta: 3, igv: 0.54, total: 3.54,
    items: [{ orden: 1, descripcion: "Panel\n\tA <1>", unidad: "NIU", cantidad: 0.1 + 0.2, valorUnitario: 10, valorVenta: 3, igv: 0.54, afectacionIgv: "10" }],
  }, { ruc: "20123456789", razonSocial: "X", nombreComercial: "X", direccion: {} });
  assert.match(xml, /<cbc:Description>Panel A &lt;1&gt;<\/cbc:Description>/);
  assert.match(xml, />0\.3<\/cbc:InvoicedQuantity>/);
  assert.match(xml, /A &amp; B/);
});

test("detracción: se redondea al sol hacia arriba, sin subir los montos exactos", () => {
  const { redondearDetraccion } = require("../src/services/cobros.service");
  assert.equal(redondearDetraccion(1180 * 12 / 100), 142); // 141.60 → 142
  assert.equal(redondearDetraccion(141.01), 142);
  assert.equal(redondearDetraccion(1000 * 12 / 100), 120); // 120.00 exacto
  assert.equal(redondearDetraccion(0.1 * 3 * 400), 120); // 120.00000000000001 por coma flotante
});
