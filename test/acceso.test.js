// Pruebas del acceso (login, activación, clientes desactivados) sin base de
// datos: se reemplaza el cliente de Prisma por uno simulado. Ejecutar: npm test
process.env.JWT_SECRET = "prueba";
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
    update: async () => usuario,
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
  assert.equal((await post("/auth/activar", { password: "abcdef" })).status, 400);
  usuario = new Error("base caída");
  assert.equal((await post("/auth/activar", { token: "x", password: "abcdef" })).status, 500);
});

test("activar con token vigente funciona; vencido, no", async () => {
  usuario = activo({ activationExpires: new Date(Date.now() + 1e6) });
  assert.equal((await post("/auth/activar", { token: "x", password: "abcdef" })).status, 200);
  usuario = activo({ activationExpires: new Date(Date.now() - 1e6) });
  assert.equal((await post("/auth/activar", { token: "x", password: "abcdef" })).status, 400);
});

test("cambiar contraseña valida los datos", async () => {
  usuario = activo();
  const t = token("CLIENTE");
  assert.equal((await post("/auth/cambiar-password", {}, t)).status, 400);
  assert.equal((await post("/auth/cambiar-password", { actual: "secreta1", nueva: "abc" }, t)).status, 400);
  assert.equal((await post("/auth/cambiar-password", { actual: "secreta1", nueva: "abcdef" }, t)).status, 200);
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
  assert.equal(await entrar(), 403);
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
