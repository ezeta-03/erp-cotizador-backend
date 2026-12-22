const prisma = require("../config/prisma");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const { sendActivationEmail } = require("../services/mail.service");
const { leerCondicion } = require("../utils/condicionPago");
// const db = require("../models"); // ajusta según tu ORM/estructura

// El documento es único: dice qué cliente ya lo tiene, para que lo busquen en la lista.
async function responderDocumentoRepetido(req, res) {
  const { documento } = req.body;
  const otro = await prisma.cliente.findUnique({ where: { documento } }).catch(() => null);
  const quien = otro ? `: ${otro.nombreComercial}${otro.activo ? "" : " (desactivado)"}` : "";
  res.status(409).json({ message: `Ya existe un cliente con el documento ${documento}${quien}` });
}

// Crear cliente
exports.crear = async (req, res) => {
  try {
    console.log("📦 BODY RECIBIDO:", req.body);
    const condicion = leerCondicion(req.body);

    const cliente = await prisma.cliente.create({
      data: {
        nombreComercial: req.body.nombreComercial,
        documento: req.body.documento,
        nombreContacto: req.body.nombreContacto,
        telefono: req.body.telefono,
        email: req.body.email,
        direccion: req.body.direccion,
        ...condicion,
      },
    });

    res.json(cliente);
  } catch (error) {
    if (error.status === 400) return res.status(400).json({ message: error.message });
    if (error.code === "P2002") return responderDocumentoRepetido(req, res);
    console.error("❌ Prisma error:", error);
    res.status(500).json({
      message: "Error al crear cliente",
      error: error.message,
    });
  }
};

// Listar clientes
exports.listar = async (req, res) => {
  try {
    const clientes = await prisma.cliente.findMany({
      orderBy: { id: "desc" },
      include: {
        usuario: { select: { id: true, activo: true } },
      },
    });
    res.json(clientes);
  } catch (error) {
    res.status(500).json({ message: "Error al listar clientes" });
  }
};

// Actualizar cliente
// Actualizar cliente
exports.actualizar = async (req, res) => {
  try {
    const { id } = req.params;
    const clienteId = Number(id);

    if (isNaN(clienteId)) {
      return res.status(400).json({ message: "ID inválido" });
    }

    // Verificar que el cliente exista
    const existe = await prisma.cliente.findUnique({
      where: { id: clienteId },
    });
    if (!existe) {
      return res.status(404).json({ message: "Cliente no encontrado" });
    }

    // Solo actualizar campos permitidos
    const {
      nombreComercial,
      documento,
      telefono,
      nombreContacto,
      email,
      direccion,
    } = req.body;
    const condicion = leerCondicion(req.body);

    const cliente = await prisma.cliente.update({
      where: { id: clienteId },
      data: {
        ...(nombreComercial !== undefined && { nombreComercial }),
        ...(documento !== undefined && { documento }),
        ...(nombreContacto !== undefined && { nombreContacto }),
        ...(telefono !== undefined && { telefono }),
        ...(email !== undefined && { email }),
        ...(direccion !== undefined && { direccion }),
        ...condicion,
      },
    });

    // Mantener el nombre del usuario vinculado sincronizado con nombreComercial
    if (nombreComercial !== undefined && existe.usuarioId) {
      await prisma.usuario.update({
        where: { id: existe.usuarioId },
        data: { nombre: nombreComercial },
      });
    }

    res.json(cliente);
  } catch (error) {
    if (error.status === 400) return res.status(400).json({ message: error.message });
    if (error.code === "P2002") return responderDocumentoRepetido(req, res);
    console.error("❌ Prisma error:", error);
    res.status(500).json({
      message: "Error al actualizar cliente",
      error: error.message,
    });
  }
};

// Desactivar cliente (soft-delete — nunca elimina)
exports.eliminar = async (req, res) => {
  try {
    const { id } = req.params;
    await prisma.cliente.update({
      where: { id: Number(id) },
      data: { activo: false },
    });
    res.json({ message: "Cliente desactivado" });
  } catch (error) {
    res.status(500).json({ message: "Error al desactivar cliente" });
  }
};

// Cambiar estado activo del cliente
exports.cambiarEstado = async (req, res) => {
  try {
    const { id } = req.params;
    const { activo } = req.body;
    if (typeof activo !== "boolean") {
      return res.status(400).json({ message: "El campo activo debe ser booleano" });
    }
    const cliente = await prisma.cliente.update({
      where: { id: Number(id) },
      data: { activo },
    });
    res.json(cliente);
  } catch (error) {
    res.status(500).json({ message: "Error al cambiar estado del cliente" });
  }
};

//Invitar cliente
exports.invitarCliente = async (req, res) => {
  try {
    const clienteId = Number(req.params.id);
    const { email } = req.body;

    // Verificar cliente
    const cliente = await prisma.cliente.findUnique({
      where: { id: clienteId },
    });
    if (!cliente) {
      return res.status(400).json({ message: "Cliente inválido" });
    }
    if (!cliente.activo) {
      return res.status(400).json({ message: "El cliente está desactivado. Actívalo antes de invitarlo." });
    }

    // Si este cliente ya está vinculado a otra cuenta, no la reemplazamos
    // silenciosamente al reinvitar con un correo distinto (dejaría huérfana
    // la cuenta anterior, que seguiría activa pero sin cliente asociado).
    if (cliente.usuarioId) {
      const usuarioActual = await prisma.usuario.findUnique({ where: { id: cliente.usuarioId } });
      if (usuarioActual && usuarioActual.email !== email) {
        return res.status(400).json({
          message: `Este cliente ya está vinculado a la cuenta ${usuarioActual.email}. Desactívala primero si quieres reemplazarla.`,
        });
      }
    }

    // Verificar usuario existente
    const usuarioExistente = await prisma.usuario.findUnique({
      where: { email },
    });

    const token = crypto.randomUUID();
    const expires = new Date();
    expires.setHours(expires.getHours() + 24);

    let usuarioFinal;

    if (usuarioExistente) {
      if (usuarioExistente.activo) {
        return res
          .status(400)
          .json({ message: "El usuario ya tiene una cuenta activa" });
      }

      // No reciclar cuentas inactivas de otro rol (ex-empleados, etc.)
      if (usuarioExistente.role !== "CLIENTE") {
        return res.status(400).json({
          message: `Ese correo ya pertenece a una cuenta de rol ${usuarioExistente.role}. Usa otro correo para invitar a este cliente.`,
        });
      }

      // Si ese correo ya está pendiente de activación para OTRO cliente, no lo reutilizamos
      const otroCliente = await prisma.cliente.findUnique({ where: { usuarioId: usuarioExistente.id } });
      if (otroCliente && otroCliente.id !== clienteId) {
        return res.status(400).json({
          message: "Ese correo ya está pendiente de activación para otro cliente.",
        });
      }

      // Reinvitar usuario inactivo
      usuarioFinal = await prisma.usuario.update({
        where: { id: usuarioExistente.id },
        data: {
          activationToken: token,
          activationExpires: expires,
        },
      });
    } else {
      // Crear nuevo usuario
      usuarioFinal = await prisma.usuario.create({
        data: {
          nombre: cliente.nombreComercial,
          email,
          role: "CLIENTE",
          activo: false,
          activationToken: token,
          activationExpires: expires,
        },
      });
    }

    // Vincular cliente con usuario (llena usuarioId en Cliente)
    await prisma.cliente.update({
      where: { id: cliente.id },
      data: {
        usuario: { connect: { id: usuarioFinal.id } },
      },
    });

    const correoEnviado = await sendActivationEmail({ to: email, name: cliente.nombreComercial, token, marca: usuarioFinal.marca })
      .then(() => true)
      .catch((mailErr) => {
        console.error("❌ Error enviando invitación al cliente:", mailErr.message);
        return false;
      });
    if (!correoEnviado) {
      return res.status(502).json({ message: "La invitación quedó registrada, pero el correo no se pudo enviar. Intenta reinvitar en unos minutos." });
    }

    res.json({ message: "Invitación enviada correctamente" });
  } catch (error) {
    console.error("❌ ERROR INVITAR CLIENTE:", error);
    res
      .status(500)
      .json({ message: "Error invitando cliente", error: error.message });
  }
};

// ===============================
// 📊 Actividad de clientes (análisis)
// ===============================
exports.actividadClientes = async (req, res) => {
  try {
    const { cliente, producto, desde, hasta } = req.query;

    const where = {};

    // 🔍 Filtro por nombre de cliente
    if (cliente) {
      where.cliente = {
        nombreComercial: {
          contains: cliente,
        },
      };
    }

    // 📅 Filtro por fechas
    if (desde || hasta) {
      where.createdAt = {};
      if (desde) where.createdAt.gte = new Date(desde);
      if (hasta) where.createdAt.lte = new Date(hasta);
    }

    // 🧱 Query principal
    const cotizaciones = await prisma.cotizacion.findMany({
      where,
      include: {
        cliente: true,
        items: {
          include: {
            producto: true,
          },
        },
      },
      orderBy: {
        createdAt: "desc",
      },
    });

    const filtradas = producto
      ? cotizaciones.filter((c) =>
          c.items.some((i) => {
            const nombre = i.producto.nombre || i.producto.material || "";
            return nombre.toLowerCase().includes(producto.toLowerCase());
          })
        )
      : cotizaciones;

    res.json(filtradas);
  } catch (error) {
    console.error("❌ ERROR ACTIVIDAD CLIENTES:", error);
    res.status(500).json({
      message: "Error obteniendo actividad de clientes",
    });
  }
};

exports.getActividadClientes = async (req, res) => {
  try {
    const user = req.user;
    const { cliente, producto, desde, hasta } = req.query;
    const where = {};
    if (user.role === "VENTAS") {
      where.usuarioId = user.id;
    }
    if (cliente) {
      where.cliente = { nombreComercial: { contains: cliente } };
    }
    if (producto) {
      where.items = {
        some: {
          producto: {
            OR: [
              { nombre: { contains: producto } },
              { material: { contains: producto } },
            ],
          },
        },
      };
    }
    if (desde || hasta) {
      where.createdAt = {};
      if (desde) where.createdAt.gte = new Date(desde);
      if (hasta) where.createdAt.lte = new Date(hasta);
    }
    const actividad = await prisma.cotizacion.findMany({
      where,
      include: {
        cliente: true,
        usuario: { select: { id: true, nombre: true } },
        items: { include: { producto: true } },
      },
      orderBy: { createdAt: "desc" },
    });
    res.json(actividad);
  } catch (error) {
    console.error("❌ Error obteniendo actividad de clientes:", error);
    res.status(500).json({
      message: "Error obteniendo actividad de clientes",
      error: error.message,
    });
  }
};

exports.actividadesClientes = async (req, res) => {
  try {
    const clienteId = parseInt(req.params.id, 10);
    const where = { clienteId };
    if (req.user.role === "VENTAS") {
      where.usuarioId = req.user.id;
    }
    const cotizaciones = await prisma.cotizacion.findMany({
      where,
      include: {
        cliente: { select: { nombreComercial: true } },
        usuario: { select: { nombre: true } },
        items: { include: { producto: { select: { nombre: true, material: true } } } },
      },
      orderBy: { createdAt: "desc" },
    });
    res.json(cotizaciones);
  } catch (error) {
    console.error("❌ Error cargando actividad del cliente:", error);
    res.status(500).json({ message: "Error cargando actividad del cliente" });
  }
};
