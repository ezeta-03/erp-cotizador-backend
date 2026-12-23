// Redondeo y totales comunes a cotizaciones y comprobantes: si cada uno redondea a su
// manera, la factura sale con un céntimo de diferencia frente a lo que aprobó el cliente.
// Mantener sincronizado con src/utils/importes.js del frontend.
const { IGV_RATE } = require("../config/negocio");

const r2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

// Valor de venta, IGV y total a partir de los importes de línea (ya redondeados).
function totales(importes, conIgv = true) {
  const valorVenta = r2(importes.reduce((a, n) => a + n, 0));
  const igv = conIgv ? r2(valorVenta * IGV_RATE) : 0;
  return { valorVenta, igv, total: r2(valorVenta + igv) };
}

module.exports = { r2, totales };
