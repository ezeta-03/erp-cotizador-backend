// HTML → PDF A4 con Puppeteer.
const puppeteer = require("puppeteer");

const ESPERA_CIERRE_MS = 3000;

// A veces Chrome no responde al cierre: se espera poco y se termina su proceso, para no
// dejar la descarga colgada ni acumular Chrome abiertos en el servidor.
async function cerrar(browser) {
  let reloj;
  const cerrado = await Promise.race([
    browser.close().then(() => true, () => false),
    new Promise((ok) => { reloj = setTimeout(() => ok(false), ESPERA_CIERRE_MS); }),
  ]);
  clearTimeout(reloj);
  if (!cerrado) browser.process()?.kill("SIGKILL");
}

// opciones: se suman a las de page.pdf() (p. ej. pie de página con numeración).
async function htmlAPdf(html, opciones = {}) {
  let browser = null;
  try {
    browser = await puppeteer.launch({
      headless: true,
      // --disable-dev-shm-usage: /dev/shm suele venir muy chico en hosting con
      // poca RAM (Render free tier) y Chrome se cae si no usa /tmp.
      // --disable-gpu: sin él, en algunos equipos Chrome se queda colgado al cerrar.
      args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage", "--disable-gpu"],
      timeout: 120000,
      protocolTimeout: 60000, // un paso que no responde termina en error, no en una espera sin fin
    });
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: "load" });
    // page.pdf() devuelve un Uint8Array: se envuelve en Buffer para que Express lo mande como binario.
    return Buffer.from(await page.pdf({ format: "A4", printBackground: true, ...opciones }));
  } finally {
    if (browser) await cerrar(browser);
  }
}

module.exports = { htmlAPdf };
