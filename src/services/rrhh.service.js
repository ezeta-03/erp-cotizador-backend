// Cálculos de asistencia de RRHH (sin base de datos: fáciles de probar).
// Reglas, todas editables en ConfiguracionRRHH:
//   - Tardanza: minutos que la entrada pasa de (horaEntrada + tolerancia).
//   - Falta: día laborable (diasLaborables) hasta hoy sin marcación de entrada.

const minutos = (hhmm) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || "").trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
};

const HHMM = (min) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

// Minutos de tardanza de una entrada (HH:MM) según la configuración.
function tardanzaMinutos(entrada, config) {
  const e = minutos(entrada);
  const inicio = minutos(config.horaEntrada);
  if (e === null || inicio === null) return 0;
  const limite = inicio + Number(config.toleranciaMinutos || 0);
  return e > limite ? e - limite : 0;
}

// Fechas laborables (aaaa-mm-dd) del mes "aaaa-mm" hasta "hasta" (inclusive).
function diasLaborables(mes, hasta, config) {
  const laborables = new Set(String(config.diasLaborables || "").split(",").map(Number));
  const [a, m] = mes.split("-").map(Number);
  const fin = Math.min(new Date(a, m, 0).getDate(), Number(hasta.slice(8, 10)) || 31);
  const dias = [];
  for (let d = 1; d <= fin; d++) {
    const fecha = new Date(a, m - 1, d);
    if (laborables.has(fecha.getDay())) dias.push(`${mes}-${String(d).padStart(2, "0")}`);
  }
  return dias;
}

// Valida y normaliza filas importadas del reloj: [{ dni, fecha, entrada, salida }].
// Devuelve { validas: [...], errores: [{ fila, motivo }] }.
function validarFilasReloj(filas) {
  const validas = [];
  const errores = [];
  filas.forEach((f, i) => {
    const fila = i + 2; // encabezado en la fila 1
    const raw = String(f.dni ?? "").trim();
    // Solo dígitos; Excel suele quitar los ceros iniciales, así que se completan a 8.
    const dni = /^\d{1,8}$/.test(raw) ? raw.padStart(8, "0") : "";
    const fecha = String(f.fecha || "").slice(0, 10);
    const entrada = f.entrada ? String(f.entrada).slice(0, 5) : null;
    const salida = f.salida ? String(f.salida).slice(0, 5) : null;
    if (!/^\d{8}$/.test(dni)) return errores.push({ fila, motivo: "DNI inválido" });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return errores.push({ fila, motivo: "Fecha inválida (use aaaa-mm-dd)" });
    if (entrada && minutos(entrada) === null) return errores.push({ fila, motivo: "Hora de entrada inválida" });
    if (salida && minutos(salida) === null) return errores.push({ fila, motivo: "Hora de salida inválida" });
    validas.push({ dni, fecha, entrada, salida });
  });
  return { validas, errores };
}

module.exports = { minutos, HHMM, tardanzaMinutos, diasLaborables, validarFilasReloj };
