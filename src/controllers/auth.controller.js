const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const prisma = require("../config/prisma");
const { enviarRecuperacion } = require("../services/mail.service");
const { crearLimite } = require("../utils/limiteIntentos");

const QUINCE_MIN = 15 * 60 * 1000;
const UNA_HORA = 60 * 60 * 1000;
// El límite por IP es amplio: toda una oficina puede salir por la misma.
const fallosCuenta = crearLimite({ maximo: 10, ventanaMs: QUINCE_MIN });
const fallosIp = crearLimite({ maximo: 100, ventanaMs: QUINCE_MIN });
const recuperacionCuenta = crearLimite({ maximo: 3, ventanaMs: UNA_HORA });
const recuperacionIp = crearLimite({ maximo: 30, ventanaMs: UNA_HORA });

// No distingue entre correo inexistente, contraseña errada y cuenta sin activar.
const CREDENCIALES_INCORRECTAS =
  "Correo o contraseña incorrectos. Si es tu primera vez, activa tu cuenta desde el correo de invitación.";
const ENLACE_INVALIDO = "El enlace no es válido o ya venció. Solicita uno nuevo.";
// Hash cualquiera para comparar cuando no hay usuario: así la respuesta tarda lo mismo.
const HASH_SIN_USUARIO = bcrypt.hashSync("sin-usuario", 10);

// El enlace de recuperación se firma con la contraseña actual (su hash): al
// cambiarla deja de servir, por eso se usa una sola vez y no se guarda en la base.
const claveRecuperacion = (user) => `${process.env.JWT_SECRET}:recuperar:${user.password}`;
const puedeEntrar = (user) => Boolean(user?.activo && user.password && user.cliente?.activo !== false);

exports.login = async (req, res) => {
  try {
    const { email, password } = req.body;
    if (typeof email !== "string" || !email.trim() || typeof password !== "string" || !password) {
      return res.status(400).json({ message: "Ingresa tu email y contraseña" });
    }

    const claveCuenta = `${req.ip}|${email.trim().toLowerCase()}`;
    if (fallosCuenta.excedido(claveCuenta) || fallosIp.excedido(req.ip)) {
      return res.status(429).json({ message: "Demasiados intentos. Espera 15 minutos o recupera tu contraseña." });
    }

    const user = await prisma.usuario.findUnique({
      where: { email },
      include: { cliente: { select: { activo: true } } },
    });

    const coincide = await bcrypt.compare(password, user?.password || HASH_SIN_USUARIO);
    if (!user?.password || !coincide) {
      fallosCuenta.registrar(claveCuenta);
      fallosIp.registrar(req.ip);
      return res.status(401).json({ message: CREDENCIALES_INCORRECTAS });
    }

    // El estado de la cuenta solo se informa a quien acertó la contraseña.
    if (!puedeEntrar(user)) {
      return res.status(403).json({ message: "Tu acceso está desactivado. Comunícate con tu asesor o administrador." });
    }
    fallosCuenta.limpiar(claveCuenta);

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

// Olvidé mi contraseña: envía un enlace. Responde siempre lo mismo, exista o no
// la cuenta, y antes de enviar el correo, para no revelar quién está registrado.
exports.solicitarRecuperacion = async (req, res) => {
  try {
    const email = typeof req.body.email === "string" ? req.body.email.trim() : "";
    if (!email) return res.status(400).json({ message: "Ingresa tu correo" });
    if (recuperacionIp.excedido(req.ip)) {
      return res.status(429).json({ message: "Demasiadas solicitudes. Intenta de nuevo en una hora." });
    }
    recuperacionIp.registrar(req.ip);

    const clave = email.toLowerCase();
    const user = await prisma.usuario.findFirst({
      where: { email: { in: [...new Set([email, clave])] } },
      include: { cliente: { select: { activo: true } } },
    });

    res.json({ message: "Si el correo tiene una cuenta activa, te enviamos un enlace para crear una nueva contraseña." });

    if (!puedeEntrar(user) || recuperacionCuenta.excedido(clave)) return;
    recuperacionCuenta.registrar(clave);
    const token = jwt.sign({ id: user.id }, claveRecuperacion(user), { expiresIn: "1h" });
    enviarRecuperacion({ to: user.email, name: user.nombre, token, marca: user.marca }).catch((error) =>
      console.error("❌ Error enviando correo de recuperación:", error.message)
    );
  } catch (error) {
    console.error("❌ Error en /auth/recuperar:", error);
    if (!res.headersSent) res.status(500).json({ message: "No se pudo procesar la solicitud" });
  }
};

exports.restablecerPassword = async (req, res) => {
  try {
    const { token, password } = req.body;
    if (typeof password !== "string" || password.length < 6) {
      return res.status(400).json({ message: "La contraseña debe tener al menos 6 caracteres" });
    }

    const id = typeof token === "string" ? jwt.decode(token)?.id : null;
    const user = Number.isInteger(id)
      ? await prisma.usuario.findUnique({ where: { id }, include: { cliente: { select: { activo: true } } } })
      : null;
    if (!puedeEntrar(user)) return res.status(400).json({ message: ENLACE_INVALIDO });
    try {
      jwt.verify(token, claveRecuperacion(user), { algorithms: ["HS256"] });
    } catch {
      return res.status(400).json({ message: ENLACE_INVALIDO });
    }

    await prisma.usuario.update({
      where: { id: user.id },
      data: { password: await bcrypt.hash(password, 10) },
    });
    fallosCuenta.limpiar(`${req.ip}|${user.email.toLowerCase()}`);

    res.json({ message: "Contraseña actualizada" });
  } catch (error) {
    console.error("❌ Error en /auth/restablecer:", error);
    res.status(500).json({ message: "Error al cambiar la contraseña" });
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

