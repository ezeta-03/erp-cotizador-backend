// Pruebas del acceso (login, activación, clientes desactivados) sin base de
// datos: se reemplaza el cliente de Prisma por uno simulado. Ejecutar: npm test
process.env.JWT_SECRET = "prueba";
process.env.FRONTEND_URL = "https://erp.test/";
process.env.BREVO_API_KEY = "x";
process.env.BREVO_URL = "http://brevo.test/";
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { Prisma } = require("@prisma/client");

let usuario = null; // lo que devuelve usuario.findUnique
let consulta = null; // último argumento recibido por cotizacion.*
const cotizacion = { id: 1, estado: "PENDIENTE", cliente: { usuarioId: 7 }, items: [] };
const prismaFalso = {
  usuario: {
    findUnique: async () => { if (usuario instanceof Error) throw usuario; return usuario; },
    findFirst: async () => usuario,
    update: async ({ data }) => { Object.assign(usuario, data); return usuario; },
  },
  usuarioLog: { create: async () => ({}) },
  cotizacion: {
    findUnique: async (a) => { consulta = a; return cotizacion; },
    findFirst: async (a) => { consulta = a; return cotizacion; },
    findMany: async (a) => { consulta = a; return [cotizacion]; },
  },
};
const rutaPrisma = require.resolve("../src/config/prisma");
require.cache[rutaPrisma] = { id: rutaPrisma, filename: rutaPrisma, loaded: true, exports: prismaFalso };

const app = require("../src/App");
let servidor, base;
const correos = []; // correos "enviados": se intercepta la llamada a Brevo
const fetchReal = global.fetch;
global.fetch = async (url, op) => {
  if (url !== process.env.BREVO_URL) return fetchReal(url, op);
  correos.push(JSON.parse(op.body));
  return { ok: true };
};
before(async () => {
  await new Promise((ok) => { servidor = app.listen(0, "127.0.0.1", ok); });
  base = `http://127.0.0.1:${servidor.address().port}/api`;
});
after(() => servidor.close());

const token = (role) => jwt.sign({ id: 7, role }, "prueba");
const post = (ruta, body, t) =>
  fetch(base + ruta, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(t && { Authorization: `Bearer ${t}` }) },
    body: JSON.stringify(body),
  });
const get = (ruta, t) => fetch(base + ruta, { headers: { Authorization: `Bearer ${t}` } });
const activo = (extra = {}) => ({ id: 7, nombre: "Martín", activo: true, marca: "ZAAZMAGO", role: "CLIENTE", password: bcrypt.hashSync("secreta1", 4), cliente: { id: 3, activo: true }, ...extra });

test("activar sin token o con la base caída responde error y no tumba el servidor", async () => {
  assert.equal((await post("/auth/activar", { password: "Segura#2026" })).status, 400);
  usuario = new Error("base caída");
  assert.equal((await post("/auth/activar", { token: "x", password: "abcdef12" })).status, 400);
  assert.equal((await post("/auth/activar", { token: "x", password: "Segura#2026" })).status, 500);
});

test("activar con token vigente funciona; vencido, no", async () => {
  usuario = activo({ activationExpires: new Date(Date.now() + 1e6) });
  assert.equal((await post("/auth/activar", { token: "x", password: "Segura#2026" })).status, 200);
  usuario = activo({ activationExpires: new Date(Date.now() - 1e6) });
  assert.equal((await post("/auth/activar", { token: "x", password: "Segura#2026" })).status, 400);
});

test("cambiar contraseña valida los datos", async () => {
  usuario = activo();
  const t = token("CLIENTE");
  assert.equal((await post("/auth/cambiar-password", {}, t)).status, 400);
  assert.equal((await post("/auth/cambiar-password", { actual: "secreta1", nueva: "abc" }, t)).status, 400);
  assert.equal((await post("/auth/cambiar-password", { actual: "secreta1", nueva: "Abcdefg1" }, t)).status, 400);
  assert.equal((await post("/auth/cambiar-password", { actual: "secreta1", nueva: "Abcdef#1" }, t)).status, 200);
});

test("login: entra el cliente activo y el usuario interno, no el desactivado ni quien no activó", async () => {
  const entrar = async () => (await post("/auth/login", { email: "a@b.com", password: "secreta1" })).status;
  usuario = activo();
  assert.equal(await entrar(), 200);
  usuario = activo({ role: "VENTAS", cliente: null });
  assert.equal(await entrar(), 200);
  usuario = activo({ cliente: { activo: false } });
  assert.equal(await entrar(), 403);
  usuario = activo({ password: null });
  assert.equal(await entrar(), 401);
});

test("login: no revela si el correo existe y bloquea tras 10 fallos", async () => {
  const fallar = async (email, password = "mala") => {
    const r = await post("/auth/login", { email, password });
    return { status: r.status, message: (await r.json()).message };
  };
  usuario = null;
  const inexistente = await fallar("nadie@b.com");
  usuario = activo();
  assert.deepEqual(await fallar("otro@b.com"), inexistente);
  for (let i = 0; i < 10; i++) assert.equal((await fallar("bloqueo@b.com")).status, 401);
  assert.equal((await fallar("bloqueo@b.com", "secreta1")).status, 429);
});

test("recuperar: el enlace cambia la contraseña una sola vez", async () => {
  usuario = activo({ email: "r@b.com" });
  correos.length = 0;
  const r = await post("/auth/recuperar", { email: "r@b.com" });
  assert.equal(r.status, 200);
  await new Promise((ok) => setTimeout(ok, 50));
  assert.equal(correos.length, 1);
  const enlace = correos[0].textContent.match(/https:\S+/)[0];
  assert.ok(enlace.startsWith("https://erp.test/restablecer?token="), enlace);
  const t = new URL(enlace).searchParams.get("token");

  // El enlace no sirve como sesión, ni una sesión como enlace.
  assert.equal((await get("/auth/me", t)).status, 401);
  assert.equal((await post("/auth/restablecer", { token: token("CLIENTE"), password: "Nueva#123" })).status, 400);

  assert.equal((await post("/auth/restablecer", { token: t, password: "abc" })).status, 400);
  assert.equal((await post("/auth/restablecer", { token: t, password: "Nueva#123" })).status, 200);
  assert.ok(bcrypt.compareSync("Nueva#123", usuario.password));
  assert.equal((await post("/auth/restablecer", { token: t, password: "Otra#1234" })).status, 400);
  assert.equal((await post("/auth/restablecer", { password: "Otra#1234" })).status, 400);
});

test("recuperar: misma respuesta sin cuenta o desactivada, sin enviar correo; máximo 3 por hora", async () => {
  const pedir = async (email) => {
    const r = await post("/auth/recuperar", { email });
    return { status: r.status, cuerpo: await r.json() };
  };
  correos.length = 0;
  usuario = null;
  const sinCuenta = await pedir("nadie@b.com");
  usuario = activo({ email: "d@b.com", cliente: { activo: false } });
  assert.deepEqual(await pedir("d@b.com"), sinCuenta);
  usuario = activo({ email: "d@b.com", activo: false });
  assert.deepEqual(await pedir("d@b.com"), sinCuenta);
  await new Promise((ok) => setTimeout(ok, 50));
  assert.equal(correos.length, 0);

  usuario = activo({ email: "t@b.com" });
  for (let i = 0; i < 5; i++) assert.deepEqual(await pedir("t@b.com"), sinCuenta);
  await new Promise((ok) => setTimeout(ok, 50));
  assert.equal(correos.length, 3);
});

test("desactivar al cliente corta su sesión abierta", async () => {
  usuario = activo();
  assert.equal((await get("/auth/me", token("CLIENTE"))).status, 200);
  usuario = activo({ cliente: { activo: false } });
  assert.equal((await get("/auth/me", token("CLIENTE"))).status, 401);
});

// Recorre el include/select: comprueba que cada campo exista en el esquema y
// devuelve los campos que se enviarían.
function camposEnviados(modelo, args, ruta = "") {
  const def = Prisma.dmmf.datamodel.models.find((m) => m.name === modelo);
  const pedidos = Object.entries(args.select || args.include || {});
  const escalares = args.select ? [] : def.fields.filter((f) => f.kind !== "object").map((f) => `${ruta}${f.name}`);
  return pedidos.reduce((lista, [nombre, v]) => {
    const campo = def.fields.find((f) => f.name === nombre);
    assert.ok(campo, `${modelo}.${nombre} no existe en el esquema`);
    if (campo.kind !== "object") return [...lista, `${ruta}${nombre}`];
    return [...lista, ...camposEnviados(campo.type, v === true ? {} : v, `${ruta}${nombre}.`)];
  }, escalares);
}

test("el cliente no recibe costos, márgenes ni precios de catálogo", async () => {
  usuario = activo();
  for (const ruta of ["/cotizaciones/mia", "/cotizaciones/mis-cotizaciones", "/cotizaciones/1"]) {
    assert.equal((await get(ruta, token("CLIENTE"))).status, 200);
    const campos = camposEnviados("Cotizacion", { include: consulta.include });
    assert.ok(campos.includes("items.producto.unidad"));
    assert.deepEqual(campos.filter((c) => /costo|margen|precio_final|precioMes|panel\.propiedad|servicioNetwise\.precio/i.test(c)), [], ruta);
  }
  // El personal interno sigue recibiendo el producto completo.
  usuario = activo({ role: "ADMIN", cliente: null });
  await get("/cotizaciones/1", token("ADMIN"));
  assert.ok(camposEnviados("Cotizacion", { include: consulta.include }).includes("items.producto.margen"));
});

test("contraseña segura: 8+ con minúscula, mayúscula, número y símbolo", () => {
  const { errorPassword } = require("../src/utils/passwordSegura");
  assert.equal(errorPassword("Segura#2026"), null);
  assert.equal(errorPassword("Ñandú#2026"), null);
  assert.match(errorPassword("abcdef12"), /mayúscula, un símbolo/);
  assert.match(errorPassword("Ab#1"), /8 caracteres/);
  assert.ok(errorPassword(undefined));
});
