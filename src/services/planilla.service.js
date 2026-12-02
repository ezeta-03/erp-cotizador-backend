// Cálculo de la planilla mensual (puro, sin base de datos).
// Sueldo diario = sueldo base ÷ 30. Minuto = sueldo ÷ 30 ÷ 8 ÷ 60.
// neto = sueldo + asignación + comisión − faltas − tardanza − otros descuentos (nunca negativo).
const { r2 } = require("./cobros.service");

// Descuentos y neto de una línea. Todos los montos en soles.
function calcularLinea(l) {
  const sueldo = Number(l.sueldoBase) || 0;
  const asignacion = Number(l.asignacion) || 0;
  const faltasDescuento = r2((Number(l.diasFalta) || 0) * (sueldo / 30));
  const tardanzaDescuento = r2((Number(l.tardanzaMinutos) || 0) * (sueldo / 30 / 8 / 60));
  const comision = r2(Number(l.comision) || 0);
  const otrosDescuentos = r2(Number(l.otrosDescuentos) || 0);
  const neto = r2(Math.max(sueldo + asignacion + comision - faltasDescuento - tardanzaDescuento - otrosDescuentos, 0));
  return { sueldoBase: r2(sueldo), asignacion: r2(asignacion), faltasDescuento, tardanzaDescuento, comision, otrosDescuentos, neto };
}

// Comisión: porcentaje sobre lo cobrado en soles.
function comisionDe(cobradoSoles, porcentaje) {
  return r2((Number(cobradoSoles) || 0) * (Number(porcentaje) || 0) / 100);
}

// Último día (aaaa-mm-dd) del periodo aaaa-mm.
function ultimoDia(periodo) {
  const [a, m] = periodo.split("-").map(Number);
  return `${periodo}-${String(new Date(a, m, 0).getDate()).padStart(2, "0")}`;
}

module.exports = { calcularLinea, comisionDe, ultimoDia };
