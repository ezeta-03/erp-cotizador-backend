// Límite de intentos en memoria: suficiente con una sola instancia del backend
// (se reinicia con cada despliegue).
function crearLimite({ maximo, ventanaMs }) {
  const registros = new Map(); // clave -> [momentos]

  const vigentes = (clave) => {
    const ahora = Date.now();
    const lista = (registros.get(clave) || []).filter((t) => ahora - t < ventanaMs);
    if (lista.length) registros.set(clave, lista);
    else registros.delete(clave);
    return lista;
  };

  return {
    excedido: (clave) => vigentes(clave).length >= maximo,
    registrar(clave) {
      registros.set(clave, [...vigentes(clave), Date.now()]);
      // Limpieza ocasional para que el mapa no crezca sin fin.
      if (registros.size > 5000) for (const k of [...registros.keys()]) vigentes(k);
    },
    limpiar: (clave) => registros.delete(clave),
  };
}

module.exports = { crearLimite };
