// Crea un usuario CLIENTE de prueba en la base LOCAL y lo vincula al cliente de prueba (id 2).
// No envía correos. Uso (desde la carpeta erp-cotizador-backend):
//   node scripts/crear-cliente-prueba.js
require("dotenv").config();
const bcrypt = require("bcryptjs");

// Seguridad: solo se ejecuta contra la base local (no contra Supabase).
if (!/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL || "")) {
  console.error("DATABASE_URL no apunta a localhost. Abre la terminal con la base local (ver instrucciones) y vuelve a intentar.");
  process.exit(1);
}
const prisma = require("../src/config/prisma");

const EMAIL = "cliente.prueba@local.test";
const PASSWORD = "Prueba2026!";
const CLIENTE_ID = 2;

(async () => {
  const existente = await prisma.usuario.findUnique({ where: { email: EMAIL } });
  if (existente) {
    console.log(`Ya existe el usuario ${EMAIL} (id ${existente.id}).`);
    return;
  }
  const cliente = await prisma.cliente.findUnique({
    where: { id: CLIENTE_ID },
    select: { id: true, nombreComercial: true },
  });
  if (!cliente) throw new Error(`No existe el cliente con id ${CLIENTE_ID}`);

  const usuario = await prisma.usuario.create({
    data: {
      nombre: cliente.nombreComercial,
      email: EMAIL,
      role: "CLIENTE",
      marca: "ZAAZMAGO",
      activo: true,
      password: await bcrypt.hash(PASSWORD, 10),
    },
  });
  await prisma.cliente.update({ where: { id: cliente.id }, data: { usuarioId: usuario.id } });
  console.log(`Creado ${EMAIL} (usuario ${usuario.id}) vinculado al cliente ${cliente.nombreComercial}.`);
})()
  .catch((e) => {
    console.error("Error:", e.message);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
