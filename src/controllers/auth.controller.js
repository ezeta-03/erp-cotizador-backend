const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const prisma = require("../config/prisma");
// const bcrypt = require("bcryptjs");

exports.login = async (req, res) => {
  try {
    const { email, password } = req.body;
    if (typeof email !== "string" || !email.trim() || typeof password !== "string" || !password) {
      return res.status(400).json({ message: "Ingresa tu email y contraseña" });
    }

    const user = await prisma.usuario.findUnique({
      where: { email },
      include: { cliente: { select: { activo: true } } },
    });

    if (!user) {
      return res.status(401).json({ message: "Usuario no existe" });
    }

    // Sin contraseña: la cuenta nunca completó la activación por correo.
    if (!user.activo || !user.password) {
      return res.status(403).json({
        message: "Tu cuenta aún no ha sido activada",
      });
    }

    if (user.cliente?.activo === false) {
      return res.status(403).json({ message: "Tu acceso está desactivado. Comunícate con tu asesor." });
    }

    const ok = await bcrypt.compare(password, user.password);

    if (!ok) {
      return res.status(401).json({ message: "Contraseña incorrecta" });
    }

    // 👇 incluye nombre, email y role en el payload
    const token = jwt.sign(
      { id: user.id, nombre: user.nombre, role: user.role, email: user.email, marca: user.marca },
      process.env.JWT_SECRET,
      { expiresIn: "8h" }
    );

    // 👇 devuelve también el objeto user
    res.json({
      token,
      user: {
        id: user.id,
        nombre: user.nombre,
        role: user.role,
        email: user.email,
        marca: user.marca,
      },
    });
  } catch (error) {
    console.error("❌ Error en /auth/login:", error);
    res.status(500).json({ message: "Error interno al iniciar sesión" });
  }
};

// Activar cuenta
exports.activarCuenta = async (req, res) => {
  try {
    const { token, password } = req.body;

    if (typeof token !== "string" || !token) {
      return res.status(400).json({ message: "Token inválido" });
    }
    if (typeof password !== "string" || password.length < 6) {
      return res.status(400).json({ message: "La contraseña debe tener al menos 6 caracteres" });
    }

    const user = await prisma.usuario.findUnique({
      where: { activationToken: token },
    });

    if (!user) {
      return res.status(400).json({ message: "Token inválido" });
    }

    if (user.activationExpires < new Date()) {
      return res.status(400).json({
        message: "El link de activación ha expirado",
      });
    }

    await prisma.usuario.update({
      where: { id: user.id },
      data: {
        password: await bcrypt.hash(password, 10),
        activo: true,
        activationToken: null,
        activationExpires: null,
      },
    });

    await prisma.usuarioLog.create({
      data: { usuarioId: user.id, evento: "ACTIVADO", realizadoPorId: null },
    });

    res.json({ message: "Cuenta activada" });
  } catch (error) {
    console.error("❌ Error en /auth/activar:", error);
    res.status(500).json({ message: "Error activando la cuenta" });
  }
};

exports.cambiarPassword = async (req, res) => {
  try {
    const { actual, nueva } = req.body;

    if (typeof actual !== "string" || !actual) {
      return res.status(400).json({ message: "Ingresa tu contraseña actual" });
    }
    if (typeof nueva !== "string" || nueva.length < 6) {
      return res.status(400).json({ message: "La nueva contraseña debe tener al menos 6 caracteres" });
    }

    const user = await prisma.usuario.findUnique({
      where: { id: req.user.id },
    });

    const ok = await bcrypt.compare(actual, user.password);
    if (!ok) {
      return res.status(400).json({ message: "Contraseña actual incorrecta" });
    }

    await prisma.usuario.update({
      where: { id: user.id },
      data: {
        password: await bcrypt.hash(nueva, 10),
      },
    });

    res.json({ message: "Contraseña actualizada" });
  } catch (error) {
    console.error("❌ Error en /auth/cambiar-password:", error);
    res.status(500).json({ message: "Error al cambiar la contraseña" });
  }
};

// Obtener usuario actual
exports.me = async (req, res) => {
  try {
    const user = await prisma.usuario.findUnique({
      where: { id: req.user.id },
      select: {
        id: true,
        nombre: true,
        role: true,
        email: true,
        activo: true,
        marca: true,
      },
    });

    if (!user) {
      return res.status(404).json({ message: "Usuario no encontrado" });
    }

    res.json(user);
  } catch (error) {
    console.error("❌ Error en /auth/me:", error);
    res.status(500).json({ message: "Error obteniendo usuario actual" });
  }
};

