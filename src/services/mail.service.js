// Correos de acceso a la cuenta: invitación y recuperación de contraseña.
const { enviarBrevo } = require("./correoComprobante.service");

const esc = (v) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// Sin la barra final: "https://dominio.com/" + "/activar" daría "//activar".
const urlFrontend = () => (process.env.FRONTEND_URL || "https://erp-zaazmago.web.app").replace(/\/+$/, "");

const MARCAS = {
  ZAAZMAGO: { nombre: "ZAAZMAGO", logo: "https://zaaz-actividades.web.app/logo_black.svg", color: "#111111" },
  NETWISE: { nombre: "NETWISE", logo: "https://erp-zaazmago.web.app/netwise_logo.png", color: "#7c3aed" },
};

async function enviarCorreoCuenta({ to, name, marca, asunto, intro, boton, enlace, pie }) {
  const m = MARCAS[marca] || MARCAS.ZAAZMAGO;
  await enviarBrevo({
    para: [to],
    remitente: process.env.MAIL_FROM || "academiazenteno@gmail.com",
    remitenteNombre: `Sistema ${m.nombre}`,
    espera: 15000, // quien invita está esperando la respuesta en pantalla
    asunto: `${asunto} — ${m.nombre}`,
    texto: `Hola ${name},\n\n${intro}\n\n${boton}: ${enlace}\n\n${pie}`,
    html: `
      <div style="font-family: Arial, sans-serif; background: #f4f6f9; padding: 24px 0; color: #111;">
        <div style="width: 100%; max-width: 520px; margin: 0 auto; background: #ffffff; border-radius: 20px; overflow: hidden;">
          <div style="padding: 28px 28px 18px; border-bottom: 1px solid #e5e7eb;">
            <div style="text-align: center; margin-bottom: 20px;">
              <img src="${m.logo}" alt="${m.nombre}" style="height: 40px; width: auto;" />
            </div>
            <h2 style="margin: 0 0 10px; font-size: 26px; line-height: 1.2;">Hola, ${esc(name)}</h2>
            <p style="margin: 0; color: #4b5563; font-size: 15px; line-height: 1.7;">${esc(intro)}</p>
          </div>
          <div style="padding: 24px 28px 32px;">
            <a href="${enlace}" style="display: inline-block; margin: 0 0 24px; padding: 12px 28px; background: ${m.color}; color: #fff; text-decoration: none; border-radius: 6px; font-weight: 600; font-size: 15px;">${boton}</a>
            <p style="margin: 0 0 8px; font-size: 13px; color: #6b7280;">O copia y pega este enlace en tu navegador:</p>
            <p style="margin: 0; font-size: 13px; word-break: break-all;"><a href="${enlace}" style="color: #111111;">${enlace}</a></p>
            <p style="margin: 20px 0 0; font-size: 13px; color: #6b7280; line-height: 1.6;">${pie}</p>
          </div>
          <div style="padding: 18px 28px 26px; background: #f9fafb; border-top: 1px solid #e5e7eb;">
            <p style="margin: 0; font-size: 12px; color: #6b7280;">${m.nombre} — Sistema de Cotización</p>
          </div>
        </div>
      </div>`,
  });
}

exports.sendActivationEmail = ({ to, name, token, marca }) =>
  enviarCorreoCuenta({
    to, name, marca,
    asunto: "Activa tu cuenta",
    intro: `Has sido invitado al sistema de cotización de ${(MARCAS[marca] || MARCAS.ZAAZMAGO).nombre}. Crea tu contraseña para activar tu cuenta.`,
    boton: "Activar mi cuenta",
    enlace: `${urlFrontend()}/activar?token=${encodeURIComponent(token)}`,
    pie: "Este enlace es válido por 24 horas.",
  });

exports.enviarRecuperacion = ({ to, name, token, marca }) =>
  enviarCorreoCuenta({
    to, name, marca,
    asunto: "Restablece tu contraseña",
    intro: "Recibimos una solicitud para cambiar la contraseña de tu cuenta. Usa el botón para crear una nueva.",
    boton: "Crear nueva contraseña",
    enlace: `${urlFrontend()}/restablecer?token=${encodeURIComponent(token)}`,
    pie: "Este enlace es válido por 1 hora y solo se puede usar una vez. Si no lo pediste, ignora este correo: tu contraseña no cambiará.",
  });
