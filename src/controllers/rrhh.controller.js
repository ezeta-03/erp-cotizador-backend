const prisma = require("../config/prisma");
const { r2, hoyLima } = require("../services/cobros.service");
const { tardanzaMinutos, diasLaborables, minutos, validarFilasReloj } = require("../services/rrhh.service");

const CONFIG_POR_DEFECTO = { horaEntrada: "08:00", horaSalida: "17:00", toleranciaMinutos: 10, diasLaborables: "1,2,3,4,5" };
const fail = (res, status, message) => res.status(status).json({ message });

async function obtenerConfig() {
  return prisma.configuracionRRHH.upsert({ where: { id: 1 }, update: {}, create: { id: 1, ...CONFIG_POR_DEFECTO } });
}

// GET /api/rrhh/configuracion
exports.getConfiguracion = async (req, res) => {
  try {
    res.json(await obtenerConfig());
  } catch (error) {
    console.error("Error leyendo configuración de RRHH:", error);
    fail(res, 500, "No se pudo leer la configuración");
  }
};

// PUT /api/rrhh/configuracion (solo ADMIN)
exports.putConfiguracion = async (req, res) => {
  try {
    const b = req.body || {};
    const datos = {};
    if (b.horaEntrada !== undefined) {
      if (minutos(b.horaEntrada) === null) return fail(res, 400, "La hora de entrada debe tener formato HH:MM");
      datos.horaEntrada = String(b.horaEntrada).trim();
    }
    if (b.horaSalida !== undefined) {
      if (minutos(b.horaSalida) === null) return fail(res, 400, "La hora de salida debe tener formato HH:MM");
      datos.horaSalida = String(b.horaSalida).trim();
    }
    if (b.toleranciaMinutos !== undefined) {
      const t = Number(b.toleranciaMinutos);
      if (!Number.isInteger(t) || t < 0 || t > 120) return fail(res, 400, "La tolerancia debe ser un entero entre 0 y 120 minutos");
      datos.toleranciaMinutos = t;
    }
    if (b.diasLaborables !== undefined) {
      const lista = Array.isArray(b.diasLaborables) ? b.diasLaborables : String(b.diasLaborables).split(",");
      const dias = [...new Set(lista.map((d) => Number(String(d).trim())))];
      if (dias.length === 0 || dias.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) {
        return fail(res, 400, "Los días laborables deben ser números del 0 (domingo) al 6 (sábado)");
      }
      datos.diasLaborables = dias.sort().join(",");
    }
    const config = await prisma.configuracionRRHH.upsert({
      where: { id: 1 }, update: datos, create: { id: 1, ...CONFIG_POR_DEFECTO, ...datos },
    });
    res.json(config);
  } catch (error) {
    console.error("Error guardando configuración de RRHH:", error);
    fail(res, 500, "No se pudo guardar la configuración");
  }
};

const selectEmpleado = {
  id: true, dni: true, nombres: true, cargo: true, sueldoBase: true, asignacion: true, fechaIngreso: true,
  activo: true, comisionPorcentaje: true, usuarioId: true,
};

// GET /api/rrhh/empleados
exports.listarEmpleados = async (req, res) => {
  try {
    const empleados = await prisma.empleado.findMany({ select: selectEmpleado, orderBy: [{ activo: "desc" }, { nombres: "asc" }] });
    res.json(empleados);
  } catch (error) {
    console.error("Error listando empleados:", error);
    fail(res, 500, "No se pudieron cargar los empleados");
  }
};

// Valida y arma los datos de un empleado. parcial=true: solo los campos enviados.
function datosEmpleado(b, parcial = false) {
  const d = {};
  if (!parcial || b.dni !== undefined) {
    const dni = String(b.dni || "").replace(/\D/g, "");
    if (!/^\d{8}$/.test(dni)) throw new Error("El DNI debe tener 8 dígitos");
    d.dni = dni;
  }
  if (!parcial || b.nombres !== undefined) {
    const nombres = String(b.nombres || "").trim();
    if (!nombres) throw new Error("Falta el nombre del empleado");
    d.nombres = nombres.slice(0, 200);
  }
  if (!parcial || b.cargo !== undefined) d.cargo = b.cargo ? String(b.cargo).trim().slice(0, 120) : null;
  if (!parcial || b.sueldoBase !== undefined) {
    const v = r2(Number(b.sueldoBase));
    if (!(v >= 0)) throw new Error("El sueldo base no es válido");
    d.sueldoBase = v;
  }
  if (!parcial || b.asignacion !== undefined) {
    const v = r2(Number(b.asignacion ?? 0));
    if (!(v >= 0)) throw new Error("La asignación no es válida");
    d.asignacion = v;
  }
  if (!parcial || b.fechaIngreso !== undefined) {
    const f = String(b.fechaIngreso || "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f)) throw new Error("Indica la fecha de ingreso");
    d.fechaIngreso = f;
  }
  if (!parcial || b.comisionPorcentaje !== undefined) {
    const v = Number(b.comisionPorcentaje ?? 0);
    if (!(v >= 0 && v <= 100)) throw new Error("La comisión debe estar entre 0 y 100 %");
    d.comisionPorcentaje = v;
  }
  if (!parcial || b.activo !== undefined) d.activo = b.activo !== false;
  if (!parcial || b.usuarioId !== undefined) d.usuarioId = b.usuarioId ? Number(b.usuarioId) : null;
  return d;
}

// POST /api/rrhh/empleados (solo ADMIN)
exports.crearEmpleado = async (req, res) => {
  try {
    const empleado = await prisma.empleado.create({ data: datosEmpleado(req.body || {}), select: selectEmpleado });
    res.status(201).json(empleado);
  } catch (error) {
    if (error.code === "P2002") return fail(res, 409, "Ya existe un empleado con ese DNI o ese usuario");
    if (error.message && !error.code) return fail(res, 400, error.message);
    console.error("Error creando empleado:", error);
    fail(res, 500, "No se pudo crear el empleado");
  }
};

// PUT /api/rrhh/empleados/:id (solo ADMIN)
exports.actualizarEmpleado = async (req, res) => {
  try {
    const empleado = await prisma.empleado.update({
      where: { id: Number(req.params.id) },
      data: datosEmpleado(req.body || {}, true),
      select: selectEmpleado,
    });
    res.json(empleado);
  } catch (error) {
    if (error.code === "P2002") return fail(res, 409, "Ya existe un empleado con ese DNI o ese usuario");
    if (error.code === "P2025") return fail(res, 404, "Empleado no encontrado");
    if (error.message && !error.code) return fail(res, 400, error.message);
    console.error("Error actualizando empleado:", error);
    fail(res, 500, "No se pudo actualizar el empleado");
  }
};

// POST /api/rrhh/asistencia/importar { filas: [{ dni, fecha, entrada, salida }] }
// Las marcaciones de un mismo día reemplazan a la anterior (la última carga gana).
exports.importarAsistencia = async (req, res) => {
  try {
    const filas = Array.isArray(req.body?.filas) ? req.body.filas : null;
    if (!filas || filas.length === 0) return fail(res, 400, "El archivo no tiene filas");
    if (filas.length > 5000) return fail(res, 400, "Importa como máximo 5000 filas a la vez");

    const { validas, errores } = validarFilasReloj(filas);
    const empleados = await prisma.empleado.findMany({ select: { id: true, dni: true } });
    const porDni = new Map(empleados.map((e) => [e.dni, e.id]));
    const noEncontrados = new Set();
    let importadas = 0;

    for (const f of validas) {
      const empleadoId = porDni.get(f.dni);
      if (!empleadoId) { noEncontrados.add(f.dni); continue; }
      await prisma.asistenciaDia.upsert({
        where: { empleadoId_fecha: { empleadoId, fecha: f.fecha } },
        update: { entrada: f.entrada, salida: f.salida },
        create: { empleadoId, fecha: f.fecha, entrada: f.entrada, salida: f.salida },
      });
      importadas += 1;
    }
    res.json({ importadas, noEncontrados: [...noEncontrados], errores });
  } catch (error) {
    console.error("Error importando asistencia:", error);
    fail(res, 500, "No se pudo importar la asistencia");
  }
};

// Convierte una celda de hora (texto HH:MM o fracción de día de Excel) a HH:MM.
function horaDeCelda(v) {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "number") {
    const min = Math.round((v % 1) * 24 * 60);
    return `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
  }
  const m = /^(\d{1,2}):(\d{2})/.exec(String(v).trim());
  return m ? `${m[1].padStart(2, "0")}:${m[2]}` : String(v).trim();
}

// Convierte una celda de fecha (serial de Excel, Date o texto) a aaaa-mm-dd.
function fechaDeCelda(v) {
  if (typeof v === "number") {
    // Serial de Excel: día entero. La parte decimal (la hora) puede traer un desfase de zona horaria, así que se redondea al día.
    const d = new Date((Math.round(v) - 25569) * 86400 * 1000);
    return d.toISOString().slice(0, 10);
  }
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  const s = String(v || "").trim();
  const dmy = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if (dmy) return `${dmy[3]}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}`;
  return s.slice(0, 10);
}

// POST /api/rrhh/asistencia/importar (multipart "archivo": .xlsx, .xls o .csv del reloj)
// Columnas (la fila 1 es el encabezado): DNI, Fecha, Entrada, Salida. Los nombres se reconocen sin importar mayúsculas.
exports.importarArchivo = async (req, res) => {
  try {
    if (!req.file) return fail(res, 400, "Adjunta el archivo del reloj (.xlsx, .xls o .csv)");
    const XLSX = require("xlsx");
    const libro = XLSX.read(req.file.buffer, { type: "buffer", cellDates: false });
    const hoja = libro.Sheets[libro.SheetNames[0]];
    const filasRaw = XLSX.utils.sheet_to_json(hoja, { defval: null, raw: true });
    const norm = (k) => String(k).trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
    const filas = filasRaw.map((r) => {
      const get = (...nombres) => {
        const clave = Object.keys(r).find((k) => nombres.includes(norm(k)));
        return clave ? r[clave] : null;
      };
      return {
        dni: get("dni", "documento"),
        fecha: fechaDeCelda(get("fecha")),
        entrada: horaDeCelda(get("entrada", "hora entrada", "ingreso")),
        salida: horaDeCelda(get("salida", "hora salida")),
      };
    });
    if (filas.length === 0) return fail(res, 400, "El archivo no tiene filas");
    if (filas.length > 5000) return fail(res, 400, "Importa como máximo 5000 filas a la vez");
    req.body = { filas };
    return exports.importarAsistencia(req, res);
  } catch (error) {
    console.error("Error leyendo el archivo del reloj:", error);
    fail(res, 400, "No se pudo leer el archivo. Usa .xlsx, .xls o .csv con columnas DNI, Fecha, Entrada y Salida.");
  }
};

// GET /api/rrhh/asistencia?mes=aaaa-mm → resumen por empleado: días, faltas y tardanzas.
exports.resumenAsistencia = async (req, res) => {
  try {
    const hoy = hoyLima();
    const mes = /^\d{4}-\d{2}$/.test(req.query.mes || "") ? req.query.mes : hoy.slice(0, 7);
    const config = await obtenerConfig();
    const laborables = diasLaborables(mes, mes === hoy.slice(0, 7) ? hoy : `${mes}-31`, config);
    const empleados = await prisma.empleado.findMany({
      where: { activo: true },
      select: {
        id: true, dni: true, nombres: true, cargo: true,
        asistencias: { where: { fecha: { startsWith: mes } }, select: { fecha: true, entrada: true, salida: true } },
      },
      orderBy: { nombres: "asc" },
    });
    const filas = empleados.map((e) => {
      const marcados = e.asistencias.filter((a) => a.entrada);
      const fechasMarcadas = new Set(marcados.map((a) => a.fecha));
      const faltas = laborables.filter((f) => !fechasMarcadas.has(f)).length;
      const tardanza = marcados.reduce((acc, a) => acc + tardanzaMinutos(a.entrada, config), 0);
      return {
        empleadoId: e.id, dni: e.dni, nombres: e.nombres, cargo: e.cargo,
        diasLaborables: laborables.length, asistencias: marcados.length, faltas, tardanzaMinutos: tardanza,
      };
    });
    res.json({ mes, config, filas });
  } catch (error) {
    console.error("Error calculando asistencia:", error);
    fail(res, 500, "No se pudo calcular la asistencia");
  }
};
