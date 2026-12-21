// Reglas de contraseña segura. El frontend repite las mismas en
// src/utils/passwordSegura.js para guiar mientras se escribe.
const REQUISITOS = [
  { texto: "al menos 8 caracteres", cumple: (p) => p.length >= 8 },
  { texto: "una minúscula", cumple: (p) => /[a-zñáéíóúü]/.test(p) },
  { texto: "una mayúscula", cumple: (p) => /[A-ZÑÁÉÍÓÚÜ]/.test(p) },
  { texto: "un número", cumple: (p) => /\d/.test(p) },
  { texto: "un símbolo", cumple: (p) => /[^A-Za-z0-9ñÑáéíóúüÁÉÍÓÚÜ\s]/.test(p) },
];

// Devuelve el mensaje de error, o null si la contraseña es válida.
function errorPassword(password) {
  if (typeof password !== "string") return "Ingresa una contraseña";
  if (password.length > 128) return "La contraseña no puede superar 128 caracteres";
  const faltan = REQUISITOS.filter((r) => !r.cumple(password)).map((r) => r.texto);
  if (!faltan.length) return null;
  return `La contraseña debe tener ${faltan.join(", ")}`;
}

module.exports = { errorPassword };
