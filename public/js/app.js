// Las pantallas de la app.
//
// Es una "SPA" (aplicación de una sola página): el navegador carga index.html una vez,
// y al cambiar la parte de la dirección después de "#" (ej. #/movimientos) este archivo
// dibuja la pantalla que corresponde, pidiéndole los datos al servidor.
import {
  api, pesos, leerPesos, fechaCorta, nombreMes, nombreQuincena, hoy, mesActual, moverMes, NOMBRE_TIPO,
  MEDIO_DEBITO, MEDIO_TARJETA, MEDIO_DEUDOR, urlFondo, achicarImagen, colorDeImagen,
} from './api.js';

const vista = document.getElementById('vista');

// ---------------------------------------------------------------------------
// h(): crea elementos HTML de forma segura (el texto nunca se interpreta como HTML).
//   h('p', { class: 'nota' }, 'Hola')  →  <p class="nota">Hola</p>
// ---------------------------------------------------------------------------
function h(etiqueta, atributos = {}, ...hijos) {
  const el = document.createElement(etiqueta);
  for (const [clave, valor] of Object.entries(atributos || {})) {
    if (valor === null || valor === undefined || valor === false) continue;
    if (clave.startsWith('on')) el.addEventListener(clave.slice(2), valor);
    else if (clave === 'class') el.className = valor;
    else if (clave === 'value') el.value = valor;
    else el.setAttribute(clave, valor === true ? '' : valor);
  }
  for (const hijo of hijos.flat(Infinity)) {
    if (hijo === null || hijo === undefined || hijo === false) continue;
    el.append(hijo instanceof Node ? hijo : document.createTextNode(String(hijo)));
  }
  return el;
}

function aviso(mensaje, tipo = 'ok') {
  const caja = document.getElementById('aviso');
  caja.textContent = mensaje;
  caja.className = `aviso visible ${tipo}`;
  clearTimeout(aviso.t);
  aviso.t = setTimeout(() => { caja.className = 'aviso'; }, 3500);
}

const claseMonto = (n) => (n < 0 ? 'monto negativo' : 'monto');

/** "🏠 Apartamento" si el bolsillo tiene emoji, o solo "Apartamento". */
const conEmoji = (nombre, emoji) => (emoji ? `${emoji} ${nombre}` : nombre);

// Emojis sugeridos para los bolsillos (en Windows también puedes abrir el
// selector del sistema con la tecla Windows + punto).
const EMOJIS = [
  '🏠', '🏡', '🛒', '🍔', '🍽️', '☕', '🥦', '🚌', '🚗', '⛽', '🛵', '🚲',
  '✈️', '🏖️', '💡', '💧', '🔥', '📶', '📱', '💻', '🎮', '🎬', '🎵', '📚',
  '🎓', '💊', '🏥', '🏋️', '⚽', '🐱', '🐶', '👶', '👩', '👨', '❤️', '🎁',
  '🛍️', '👕', '💇', '💳', '💵', '💰', '🏦', '🐷', '📅', '🚨', '🔧', '🎉',
];

/**
 * Cuadrícula para elegir un emoji. alElegir(emoji) recibe el emoji elegido,
 * o null si el usuario toca "Sin emoji".
 */
function selectorEmoji(alElegir) {
  const otro = h('input', { class: 'emoji-otro', maxlength: 16, placeholder: 'Otro: Win + .', 'aria-label': 'Escribe otro emoji' });
  return h('div', { class: 'selector-emoji' },
    h('div', { class: 'grilla-emoji' }, EMOJIS.map((e) => h('button', {
      type: 'button', class: 'emoji-opcion', 'aria-label': `Elegir ${e}`, onclick: () => alElegir(e),
    }, e))),
    h('div', { class: 'fila-form' },
      otro,
      h('button', { type: 'button', class: 'boton boton-pequeno', onclick: () => otro.value.trim() && alElegir(otro.value.trim()) }, 'Usar'),
      h('button', { type: 'button', class: 'boton boton-pequeno', onclick: () => alElegir(null) }, 'Sin emoji')));
}

function titulo(texto, ...extra) {
  return h('div', { class: 'titulo-vista' }, h('h1', {}, texto), ...extra);
}

/** Selector de mes:  ‹ diciembre 2026 › */
function selectorMes(mes, alCambiar) {
  return h('div', { class: 'selector-mes' },
    h('button', { type: 'button', class: 'boton-icono', 'aria-label': 'Mes anterior', onclick: () => alCambiar(moverMes(mes, -1)) }, '‹'),
    h('strong', {}, nombreMes(mes)),
    h('button', { type: 'button', class: 'boton-icono', 'aria-label': 'Mes siguiente', onclick: () => alCambiar(moverMes(mes, 1)) }, '›'));
}

/** Campo de pesos: muestra 1.500.000 mientras escribes. */
function campoPesos(atributos = {}) {
  const input = h('input', { type: 'text', inputmode: 'numeric', autocomplete: 'off', ...atributos });
  const formatear = () => {
    const n = leerPesos(input.value);
    input.value = n ? n.toLocaleString('es-CO') : '';
  };
  input.addEventListener('input', formatear);
  if (atributos.value) formatear();
  return input;
}

function campo(etiqueta, control, ayuda) {
  return h('label', { class: 'campo' }, h('span', { class: 'etiqueta' }, etiqueta), control,
    ayuda ? h('small', { class: 'ayuda' }, ayuda) : null);
}

function opcionesSelect(lista, seleccionado, { vacio } = {}) {
  return [
    vacio ? h('option', { value: '' }, vacio) : null,
    ...lista.map((o) => h('option', { value: o.valor, selected: String(o.valor) === String(seleccionado) }, o.texto)),
  ];
}

/** Botón que se desactiva mientras guarda, para no enviar dos veces. */
async function conCarga(boton, fn) {
  boton.disabled = true;
  try { await fn(); } catch (e) { aviso(e.message, 'error'); } finally { boton.disabled = false; }
}

// ===========================================================================
// PANTALLAS
// ===========================================================================

// ---------------------------------------------------------------------------
// Cuenta: quién inició sesión (se pide una vez al servidor y se guarda aquí)
// ---------------------------------------------------------------------------
let yo = null;
function ponerYo(datos) {
  yo = datos;
  document.body.classList.toggle('es-admin', Boolean(yo?.es_admin));
  aplicarTema(yo);
}

const MIN_CONTRASENA = 12;
const campoContrasena = (extra = {}) => h('input', {
  type: 'password', required: true, minlength: MIN_CONTRASENA, autocomplete: 'new-password', ...extra,
});
const AYUDA_CONTRASENA = `Mínimo ${MIN_CONTRASENA} caracteres. Tip: una frase fácil de recordar, como "mercado-gatos-quincena-azul".`;

/** Revisa que las dos contraseñas coincidan antes de enviarlas. */
function coinciden(a, b) {
  if (a.value !== b.value) throw new Error('Las dos contraseñas no coinciden.');
}

/**
 * Muestra el código de recuperación UNA sola vez, con un botón para copiarlo.
 * Solo deja continuar cuando la persona marca que ya lo guardó.
 */
function pantallaCodigoRecuperacion(codigo, { titulo: t = 'Guarda tu código de recuperación', destino = '#/' } = {}) {
  const casilla = h('input', { type: 'checkbox' });
  const seguir = h('button', { type: 'button', class: 'boton boton-primario boton-ancho', disabled: true,
    onclick: () => { location.hash = destino; } }, 'Continuar');
  casilla.addEventListener('change', () => { seguir.disabled = !casilla.checked; });
  return h('div', { class: 'tarjeta login' },
    h('h1', {}, t),
    h('p', {}, 'Si algún día olvidas tu contraseña, con este código creas una nueva. ',
      h('strong', {}, 'No se vuelve a mostrar'), ': guárdalo con una foto, en papel o en tu gestor de contraseñas.'),
    h('div', { class: 'codigo-grande' }, codigo),
    h('button', { type: 'button', class: 'boton', onclick: () => navigator.clipboard?.writeText(codigo).then(() => aviso('Código copiado.')) }, 'Copiar código'),
    h('label', { class: 'casilla' }, casilla, ' Ya guardé mi código de recuperación'),
    seguir);
}

async function vistaLogin() {
  ponerYo(null);
  const usuario = h('input', { name: 'usuario', autocomplete: 'username', required: true, autofocus: true });
  const contrasena = h('input', { name: 'contrasena', type: 'password', autocomplete: 'current-password', required: true });
  const boton = h('button', { type: 'submit', class: 'boton boton-primario boton-ancho' }, 'Entrar');
  const form = h('form', {
    class: 'tarjeta login',
    onsubmit: (e) => {
      e.preventDefault();
      conCarga(boton, async () => {
        ponerYo(await api('/login', { metodo: 'POST', datos: { usuario: usuario.value, contrasena: contrasena.value } }));
        location.hash = yo.debe_cambiar ? '#/cambiar-contrasena' : '#/';
      });
    },
  },
  h('h1', {}, 'Mis Gastos'),
  h('p', { class: 'sutil' }, 'Bolsillos y quincenas'),
  campo('Usuario', usuario),
  campo('Contraseña', contrasena),
  boton,
  h('div', { class: 'enlaces-login' },
    h('a', { href: '#/recuperar' }, 'Olvidé mi contraseña'),
    h('a', { href: '#/registro' }, 'Tengo un código de invitación')));
  return form;
}

async function vistaRegistro(params) {
  const codigo = h('input', { required: true, autocomplete: 'off', placeholder: 'GASTOS-XXXX-XXXX', value: params.get('codigo') || '' });
  const usuario = h('input', { required: true, autocomplete: 'username', minlength: 3, maxlength: 30, pattern: '[a-zA-Z0-9._\\-]{3,30}' });
  const contrasena = campoContrasena();
  const repetir = campoContrasena();
  const boton = h('button', { type: 'submit', class: 'boton boton-primario boton-ancho' }, 'Crear mi cuenta');
  const contenedor = h('div', {});
  contenedor.append(h('form', {
    class: 'tarjeta login',
    onsubmit: (e) => {
      e.preventDefault();
      conCarga(boton, async () => {
        coinciden(contrasena, repetir);
        const r = await api('/registro', { metodo: 'POST', datos: { codigo: codigo.value, usuario: usuario.value, contrasena: contrasena.value } });
        ponerYo(null); // se vuelve a pedir /yo al continuar
        contenedor.replaceChildren(pantallaCodigoRecuperacion(r.codigo_recuperacion, { titulo: `¡Bienvenido/a, ${r.usuario}!` }));
      });
    },
  },
  h('h1', {}, 'Crear cuenta'),
  h('p', { class: 'sutil' }, 'Necesitas un código de invitación de alguien que ya use la app.'),
  campo('Código de invitación', codigo),
  campo('Usuario', usuario, '3 a 30 letras o números, sin espacios. Lo usarás para entrar.'),
  campo('Contraseña', contrasena, AYUDA_CONTRASENA),
  campo('Repite la contraseña', repetir),
  boton,
  h('div', { class: 'enlaces-login' }, h('a', { href: '#/login' }, 'Ya tengo cuenta: entrar'))));
  return contenedor;
}

async function vistaRecuperar() {
  const usuario = h('input', { required: true, autocomplete: 'username' });
  const codigo = h('input', { required: true, autocomplete: 'off', placeholder: 'XXXX-XXXX-XXXX-XXXX' });
  const nueva = campoContrasena();
  const repetir = campoContrasena();
  const boton = h('button', { type: 'submit', class: 'boton boton-primario boton-ancho' }, 'Cambiar contraseña');
  const contenedor = h('div', {});
  contenedor.append(h('form', {
    class: 'tarjeta login',
    onsubmit: (e) => {
      e.preventDefault();
      conCarga(boton, async () => {
        coinciden(nueva, repetir);
        const r = await api('/recuperar', { metodo: 'POST', datos: { usuario: usuario.value, codigo_recuperacion: codigo.value, nueva: nueva.value } });
        contenedor.replaceChildren(pantallaCodigoRecuperacion(r.codigo_recuperacion, { titulo: 'Contraseña cambiada. Este es tu código NUEVO' }));
      });
    },
  },
  h('h1', {}, 'Olvidé mi contraseña'),
  h('p', { class: 'sutil' }, 'Usa el código de recuperación que guardaste al crear tu cuenta. ',
    'Si no lo tienes, pídele a quien administra la app una contraseña temporal.'),
  campo('Usuario', usuario),
  campo('Código de recuperación', codigo),
  campo('Contraseña nueva', nueva, AYUDA_CONTRASENA),
  campo('Repite la contraseña nueva', repetir),
  boton,
  h('div', { class: 'enlaces-login' }, h('a', { href: '#/login' }, 'Volver a entrar'))));
  return contenedor;
}

async function vistaCambiarContrasena() {
  const obligado = Boolean(yo?.debe_cambiar);
  const actual = h('input', { type: 'password', required: true, autocomplete: 'current-password' });
  const nueva = campoContrasena();
  const repetir = campoContrasena();
  const boton = h('button', { type: 'submit', class: 'boton boton-primario' }, 'Cambiar contraseña');
  return h('div', {},
    titulo('Cambiar contraseña'),
    obligado ? h('p', { class: 'estado alerta' }, 'Entraste con una contraseña temporal. Crea tu contraseña propia para continuar.') : null,
    h('form', {
      class: 'tarjeta formulario',
      onsubmit: (e) => {
        e.preventDefault();
        conCarga(boton, async () => {
          coinciden(nueva, repetir);
          await api('/cuenta/contrasena', { metodo: 'POST', datos: { actual: actual.value, nueva: nueva.value } });
          ponerYo({ ...yo, debe_cambiar: false });
          aviso('Contraseña cambiada. Se cerró tu sesión en los otros dispositivos.');
          location.hash = obligado ? '#/' : '#/cuenta';
        });
      },
    },
    campo(obligado ? 'Contraseña temporal' : 'Contraseña actual', actual),
    campo('Contraseña nueva', nueva, AYUDA_CONTRASENA),
    campo('Repite la contraseña nueva', repetir),
    h('div', { class: 'acciones' }, boton)));
}

const fechaHora = (iso) => (iso ? new Date(iso).toLocaleString('es-CO', { dateStyle: 'medium', timeStyle: 'short' }) : '—');

function estadoInvitacion(i) {
  if (i.usado_por) return `Usada por ${i.usado_por}`;
  if (i.anulada) return 'Anulada';
  if (new Date(i.vence) < new Date()) return 'Vencida';
  return `Vence ${fechaHora(i.vence)}`;
}
const invitacionDisponible = (i) => !i.usado_por && !i.anulada && new Date(i.vence) > new Date();
const enlaceInvitacion = (codigo) => `${location.origin}/#/registro?codigo=${encodeURIComponent(codigo)}`;

async function vistaCuenta() {
  const invitaciones = await api('/invitaciones');

  // --- Nuevo código de recuperación (pide la contraseña para confirmar) ---
  const contrasenaRec = h('input', { type: 'password', required: true, autocomplete: 'current-password', placeholder: 'Tu contraseña' });
  const botonRec = h('button', { type: 'submit', class: 'boton' }, 'Generar código nuevo');
  const formRec = h('form', {
    class: 'fila-form',
    onsubmit: (e) => {
      e.preventDefault();
      conCarga(botonRec, async () => {
        const r = await api('/cuenta/recuperacion', { metodo: 'POST', datos: { contrasena: contrasenaRec.value } });
        vista.replaceChildren(pantallaCodigoRecuperacion(r.codigo_recuperacion, { titulo: 'Tu código de recuperación NUEVO', destino: '#/cuenta' }));
      });
    },
  }, contrasenaRec, botonRec);

  // --- Invitar a alguien ---
  const invitar = h('button', {
    type: 'button', class: 'boton boton-primario',
    onclick: (e) => conCarga(e.currentTarget, async () => {
      const inv = await api('/invitaciones', { metodo: 'POST' });
      await navigator.clipboard?.writeText(enlaceInvitacion(inv.codigo)).catch(() => {});
      aviso('Invitación creada y enlace copiado. Envíaselo a la persona.');
      router();
    }),
  }, '+ Crear invitación');

  return h('div', {},
    titulo('Mi cuenta'),
    h('section', { class: 'tarjeta' },
      h('div', { class: 'fila-dato' }, h('span', {}, 'Usuario'), h('strong', {}, yo.usuario)),
      yo.es_admin ? h('div', { class: 'fila-dato' }, h('span', {}, 'Rol'), h('strong', {}, '🛡️ Administración')) : null,
      h('div', { class: 'acciones' },
        h('a', { href: '#/cambiar-contrasena', class: 'boton' }, 'Cambiar contraseña'),
        h('button', { type: 'button', class: 'boton', onclick: salir }, 'Cerrar sesión'))),

    h('h2', {}, 'Código de recuperación'),
    h('section', { class: 'tarjeta' },
      h('p', { class: 'sutil' }, 'Sirve para crear una contraseña nueva si olvidas la tuya. Si lo perdiste, genera uno nuevo: el anterior deja de servir.'),
      formRec),

    h('div', { class: 'titulo-seccion' }, h('h2', {}, 'Invitar a alguien'), invitar),
    h('p', { class: 'sutil' }, 'Crea un código para que otra persona se registre. Cada código sirve una sola vez y vence en 7 días. ',
      'Esa persona tendrá su propia cuenta, vacía: no verá tus datos.'),
    invitaciones.length
      ? h('div', { class: 'lista tarjeta' }, invitaciones.map((i) => h('div', { class: `item ${invitacionDisponible(i) ? '' : 'inactivo'}` },
        h('div', { class: 'item-principal' }, h('strong', { class: 'codigo' }, i.codigo), h('small', {}, estadoInvitacion(i))),
        invitacionDisponible(i) ? h('div', { class: 'botones-item' },
          h('button', { type: 'button', class: 'boton boton-pequeno',
            onclick: () => navigator.clipboard?.writeText(enlaceInvitacion(i.codigo)).then(() => aviso('Enlace copiado.')) }, 'Copiar enlace'),
          h('button', { type: 'button', class: 'boton boton-pequeno boton-peligro',
            onclick: (e) => conCarga(e.currentTarget, async () => {
              if (!confirm(`¿Anular la invitación ${i.codigo}?`)) return;
              await api(`/invitaciones/${i.id}/anular`, { metodo: 'POST' });
              router();
            }) }, 'Anular')) : null)))
      : h('p', { class: 'vacio' }, 'Todavía no has creado invitaciones.'));
}

async function vistaAdmin() {
  if (!yo?.es_admin) throw new Error('Esta sección es solo para quien administra la app.');
  const [usuarios, invitaciones] = await Promise.all([api('/admin/usuarios'), api('/admin/invitaciones')]);

  return h('div', {},
    titulo('🛡️ Admin'),
    h('p', { class: 'sutil' }, 'Aquí manejas las cuentas. Por privacidad no ves la plata de nadie.'),

    h('h2', {}, `Usuarios (${usuarios.length})`),
    h('div', { class: 'lista tarjeta' }, usuarios.map((u) => h('div', { class: `item ${u.activo ? '' : 'inactivo'}` },
      h('div', { class: 'item-principal' },
        h('strong', {}, u.usuario, u.es_admin ? ' 🛡️' : '', u.activo ? '' : ' (desactivada)'),
        h('small', {}, [
          u.invitado_por ? `Invitado/a por ${u.invitado_por}` : 'Cuenta inicial',
          `Registro: ${fechaHora(u.creado)}`,
          `Último ingreso: ${fechaHora(u.ultimo_ingreso)}`,
          u.debe_cambiar ? 'Tiene contraseña temporal' : null,
        ].filter(Boolean).join(' · '))),
      u.id === yo.id ? null : h('div', { class: 'botones-item' },
        h('button', {
          type: 'button', class: 'boton boton-pequeno',
          onclick: (e) => conCarga(e.currentTarget, async () => {
            if (!confirm(`¿Darle una contraseña temporal a ${u.usuario}? Su contraseña actual dejará de servir.`)) return;
            const r = await api(`/admin/usuarios/${u.id}/restablecer`, { metodo: 'POST' });
            prompt(`Contraseña temporal de ${r.usuario}. Cópiala y envíasela: al entrar tendrá que cambiarla.`, r.temporal);
            router();
          }),
        }, 'Contraseña temporal'),
        h('button', {
          type: 'button', class: `boton boton-pequeno ${u.activo ? 'boton-peligro' : ''}`,
          onclick: (e) => conCarga(e.currentTarget, async () => {
            if (u.activo && !confirm(`¿Desactivar la cuenta de ${u.usuario}? No podrá entrar hasta que la actives otra vez. Sus datos no se borran.`)) return;
            await api(`/admin/usuarios/${u.id}`, { metodo: 'PUT', datos: { activo: !u.activo } });
            router();
          }),
        }, u.activo ? 'Desactivar' : 'Activar'))))),

    h('h2', {}, 'Invitaciones'),
    invitaciones.length
      ? h('div', { class: 'lista tarjeta' }, invitaciones.map((i) => h('div', { class: `item ${invitacionDisponible(i) ? '' : 'inactivo'}` },
        h('div', { class: 'item-principal' },
          h('strong', { class: 'codigo' }, i.codigo),
          h('small', {}, `Creada por ${i.creado_por} · ${estadoInvitacion(i)}`)),
        invitacionDisponible(i) ? h('button', {
          type: 'button', class: 'boton boton-pequeno boton-peligro',
          onclick: (e) => conCarga(e.currentTarget, async () => {
            if (!confirm(`¿Anular la invitación ${i.codigo}?`)) return;
            await api(`/invitaciones/${i.id}/anular`, { metodo: 'POST' });
            router();
          }),
        }, 'Anular') : null)))
      : h('p', { class: 'vacio' }, 'Nadie ha creado invitaciones todavía.'));
}

const ENTRA = ['ingreso', 'devolucion'];

function itemMovimiento(m, { soloLectura = false } = {}) {
  const entra = ENTRA.includes(m.tipo);
  const principal = m.descripcion
    || (m.concepto ? conEmoji(m.concepto, m.concepto_emoji) : null)
    || (m.deuda && m.tipo !== 'gasto' ? `${NOMBRE_TIPO[m.tipo]} · ${m.deuda}` : NOMBRE_TIPO[m.tipo]);
  const detalle = [
    conEmoji(m.bolsillo, m.bolsillo_emoji),
    m.tipo === 'gasto' ? (m.medio === MEDIO_DEUDOR ? `lo pagó ${m.deuda}` : m.medio) : NOMBRE_TIPO[m.tipo],
    m.descripcion && m.concepto ? m.concepto : null,
    fechaCorta(m.fecha),
  ].filter(Boolean).join(' · ');
  return h(soloLectura ? 'div' : 'a', { href: soloLectura ? null : `#/movimiento/${m.id}`, class: 'item' },
    h('div', { class: 'item-principal' }, h('strong', {}, principal), h('small', {}, detalle)),
    h('span', { class: entra ? 'monto positivo' : 'monto' }, `${entra ? '+' : '−'} ${pesos(m.valor)}`),
    m.tipo === 'gasto' && m.medio === MEDIO_TARJETA ? h('span', { class: 'etiqueta-tipo' }, '💳') : null);
}

/** La "tarjetica" de un bolsillo, con su color y su imagen de fondo. */
function fichaBolsillo(b, href = null) {
  const fondo = urlFondo(b.fondo);
  const el = h(href ? 'a' : 'div', {
    href,
    class: ['bolsillo', b.activo ? '' : 'inactivo', b.color ? 'con-color' : '', fondo ? 'con-imagen' : ''].join(' '),
  },
  b.emoji ? h('span', { class: 'emoji-bolsillo', 'aria-hidden': 'true' }, b.emoji) : null,
  h('span', { class: 'nombre' }, b.nombre),
  h('span', { class: claseMonto(b.saldo) }, pesos(b.saldo)),
  b.tipo === 'deuda' ? h('small', { class: 'chip' }, 'Para deuda') : b.se_entrega ? h('small', { class: 'chip' }, 'Se entrega') : null);
  if (b.color) el.style.setProperty('--color-bolsillo', b.color);
  // Capa oscura encima de la imagen para que el nombre y el saldo se lean bien
  if (fondo) el.style.backgroundImage = `linear-gradient(rgba(0,0,0,.30), rgba(0,0,0,.60)), url("${fondo}")`;
  return el;
}

/** Las tres cifras de tu Excel y el botón para cuadrar con el banco. */
function bloqueCifras(c, { cuadrar = true } = {}) {
  const fila = (texto, valor, ayuda, clase = '') => h('div', { class: `cifra ${clase}` },
    h('div', {}, h('span', {}, texto), h('small', { class: 'sutil' }, ayuda)),
    h('strong', { class: valor < 0 ? 'negativo' : '' }, pesos(valor)));
  const resultado = h('p', { class: 'estado', hidden: true });
  const banco = campoPesos({ required: true, placeholder: 'Lo que dice tu banco', 'aria-label': 'Saldo de tu banco' });
  const form = h('form', {
    class: 'fila-form',
    onsubmit: (e) => {
      e.preventDefault();
      const dif = leerPesos(banco.value) - c.real;
      resultado.hidden = false;
      resultado.className = `estado ${dif === 0 ? 'ok' : 'alerta'}`;
      resultado.textContent = dif === 0 ? '✓ ¡Cuadra perfecto con tu banco!'
        : dif < 0 ? `Te faltan ${pesos(-dif)}: el banco tiene menos que la app. ¿Falta anotar algún gasto?`
          : `Te sobran ${pesos(dif)}: el banco tiene más que la app. ¿Olvidaste anotar un ingreso o una devolución?`;
    },
  }, banco, h('button', { type: 'submit', class: 'boton' }, 'Cuadrar'));
  return h('section', { class: 'tarjeta cifras' },
    fila('Plata disponible', c.disponible, 'Bolsillos para gastos obligatorios'),
    fila('Plata en bolsillo', c.en_bolsillo, 'Apartada para deudas: no se gasta'),
    fila('Plata real en cuenta', c.real, 'Debería ser lo que dice tu banco', 'total'),
    cuadrar ? h('details', { class: 'cuadrar' }, h('summary', {}, 'Cuadrar con el banco'), form, resultado) : null);
}

function tarjetaCredito(t) {
  const estado = t.deuda <= 0
    ? h('p', { class: 'estado ok' }, t.deuda < 0 ? `Saldo a favor en la tarjeta: ${pesos(-t.deuda)}` : 'No debes nada en la tarjeta.')
    : t.diferencia >= 0
      ? h('p', { class: 'estado ok' }, `Te alcanza para pagarla. Te sobran ${pesos(t.diferencia)}.`)
      : h('p', { class: 'estado alerta' }, `Te faltan ${pesos(-t.diferencia)} para cubrir la deuda.`);
  return h('div', { class: 'tarjeta' },
    h('span', { class: 'sutil' }, '💳 Tarjeta de crédito'),
    h('div', { class: 'fila-dato' }, h('span', {}, 'Debes'), h('strong', {}, pesos(Math.max(t.deuda, 0)))),
    h('div', { class: 'fila-dato' }, h('span', {}, 'Apartado'), h('strong', {}, pesos(t.apartado))),
    estado);
}

function barraProgreso(fraccion) {
  const relleno = h('span', { class: 'relleno' });
  relleno.style.width = `${Math.max(0, Math.min(1, fraccion)) * 100}%`;
  return h('span', { class: 'barra' }, relleno);
}

/** Una deuda en una lista: cuánto falta, cuánto se ha pagado y una barra de progreso. */
function itemDeuda(d, { soloLectura = false } = {}) {
  const debo = d.direccion === 'debo';
  const detalle = debo
    ? [`Total ${pesos(d.total)}`, `abonado ${pesos(d.pagado)}`, d.apartado !== null ? `apartado ${pesos(d.apartado)}` : null]
    : [`Total ${pesos(d.total)}`, `devuelto ${pesos(d.pagado)}`];
  return h(soloLectura ? 'div' : 'a', { href: soloLectura ? null : `#/deuda/${d.id}`, class: `item ${d.activo ? '' : 'inactivo'}` },
    h('div', { class: 'item-principal' },
      h('strong', {}, conEmoji(d.nombre, d.emoji), h('span', { class: 'sutil' }, debo ? ' · le debo' : ' · me debe')),
      h('small', {}, detalle.filter(Boolean).join(' · ')),
      d.total > 0 ? barraProgreso(d.pagado / d.total) : null),
    h('span', { class: d.pendiente > 0 && debo ? 'monto negativo' : 'monto' }, pesos(d.pendiente)));
}

async function vistaInicio() {
  const d = await api('/inicio');

  if (d.sin_bolsillos) {
    return h('div', {},
      titulo('Inicio'),
      h('div', { class: 'tarjeta bienvenida' },
        h('h2', {}, `¡Hola, ${yo?.usuario || ''}! 👋`),
        h('p', {}, 'Tu cuenta está vacía. Primero crea tus bolsillos: los "sobres" donde repartes cada quincena.'),
        h('p', { class: 'sutil' }, 'Sugeridos: 🏠 Apartamento, 👩 Mamá, 🚌 Transporte, 📅 Gastos fijos, 💵 Nequi, 🚨 Emergencia, ',
          '🛍️ Únicos, 🗃️ Caja y 💳 Tarjeta de crédito, con sus conceptos (Mercado, Luz, HBO…). ',
          'Después puedes renombrarlos, ocultarlos o agregar más.'),
        h('div', { class: 'acciones' },
          h('button', {
            type: 'button', class: 'boton boton-primario',
            onclick: (e) => conCarga(e.currentTarget, async () => {
              await api('/bolsillos/sugeridos', { metodo: 'POST' });
              aviso('Bolsillos creados.');
              router();
            }),
          }, 'Usar bolsillos sugeridos'),
          h('a', { href: '#/bolsillos', class: 'boton' }, 'Crearlos yo'))));
  }

  const t = d.tarjeta;
  return h('div', {},
    titulo('Inicio'),
    d.ultima_quincena ? null : h('div', { class: 'tarjeta bienvenida' },
      h('h2', {}, '¡Bienvenido/a!'),
      h('p', {}, 'Empieza registrando tu primera quincena: escribe el sueldo y cuánto va a cada bolsillo.'),
      h('a', { href: '#/quincena/nueva', class: 'boton boton-primario' }, 'Registrar quincena')),

    h('section', { class: 'resumen-superior' },
      bloqueCifras(d.cifras),
      t ? tarjetaCredito(t) : null),

    h('div', { class: 'acciones' },
      h('a', { href: '#/quincena/nueva', class: 'boton' }, 'Nueva quincena'),
      h('a', { href: '#/transferencia/nueva', class: 'boton' }, 'Transferir'),
      t ? h('a', { href: `#/movimiento/nuevo?tipo=abono&deuda=${t.id}`, class: 'boton' }, 'Pagar tarjeta') : null,
      h('a', { href: '#/deudas', class: 'boton' }, 'Deudas')),

    d.deudas.length ? [
      h('div', { class: 'titulo-seccion' }, h('h2', {}, 'Deudas'), h('a', { href: '#/deudas' }, 'Ver todas')),
      h('div', { class: 'lista tarjeta' }, d.deudas.map((x) => itemDeuda(x))),
    ] : null,

    h('h2', {}, 'Bolsillos'),
    h('div', { class: 'grilla-bolsillos' },
      d.bolsillos.map((b) => fichaBolsillo(b, `#/movimientos?bolsillo=${b.id}&mes=${mesActual()}`))),

    h('div', { class: 'titulo-seccion' }, h('h2', {}, 'Últimos movimientos'), h('a', { href: '#/movimientos' }, 'Ver todos')),
    d.ultimos_movimientos.length
      ? h('div', { class: 'lista tarjeta' }, d.ultimos_movimientos.map((m) => itemMovimiento(m)))
      : h('p', { class: 'sutil' }, 'Todavía no hay movimientos.'));
}

const AYUDA_TIPO = {
  gasto: 'Elige el concepto (o el bolsillo) y cómo pagaste.',
  ingreso: 'Entra plata extra a un bolsillo (fuera del sueldo).',
  abono: 'Pagas una deuda que tienes (la tarjeta o, por ejemplo, a tu mamá): sale del bolsillo y baja la deuda.',
  prestamo: 'Le prestas plata a alguien: sale del bolsillo y sube lo que te debe.',
  devolucion: 'Alguien te devuelve plata: entra al bolsillo (por ejemplo, a la Caja) y baja lo que te debe.',
};
const AYUDA_MEDIO = {
  [MEDIO_DEBITO]: 'La plata sale del bolsillo.',
  [MEDIO_TARJETA]: 'La plata pasa de este bolsillo al bolsillo de la tarjeta, y sube lo que debes en la tarjeta.',
  [MEDIO_DEUDOR]: 'No sale plata de tu banco: el gasto se descuenta de lo que esa persona te debe.',
};

async function vistaMovimiento(params, idEditar) {
  const [bolsillos, conceptos, deudas, mov] = await Promise.all([
    api('/bolsillos'), api('/conceptos'), api('/deudas'), idEditar ? api(`/movimientos/${idEditar}`) : null,
  ]);
  const tipoInicial = mov?.tipo || params.get('tipo') || 'gasto';
  const medioInicial = mov?.medio || (params.get('medio') === 'deudor' ? MEDIO_DEUDOR : MEDIO_DEBITO);
  const deudaInicial = mov?.deuda_id || params.get('deuda') || '';

  const valor = campoPesos({ name: 'valor', required: true, class: 'input-grande', placeholder: '0', value: mov?.valor, autofocus: !mov });
  const concepto = h('select', { name: 'concepto' });
  const bolsillo = h('select', { name: 'bolsillo', required: true });
  const medio = h('select', { name: 'medio' }, opcionesSelect([MEDIO_DEBITO, MEDIO_TARJETA, MEDIO_DEUDOR].map((m) => ({ valor: m, texto: m })), medioInicial));
  const deuda = h('select', { name: 'deuda' });
  const fecha = h('input', { type: 'date', name: 'fecha', required: true, value: mov?.fecha || hoy() });
  const descripcion = h('input', { name: 'descripcion', maxlength: 200, placeholder: 'Opcional', value: mov?.descripcion || '' });
  const radios = Object.keys(NOMBRE_TIPO).map((t) => h('input', {
    type: 'radio', name: 'tipo', value: t, checked: t === tipoInicial, onchange: () => actualizar(),
  }));
  const tipoActual = () => radios.find((r) => r.checked).value;

  // Conceptos agrupados por bolsillo
  const activos = conceptos.filter((c) => c.activo || c.id === mov?.concepto_id);
  const grupos = new Map();
  for (const c of activos) {
    const clave = conEmoji(c.bolsillo, c.bolsillo_emoji);
    if (!grupos.has(clave)) grupos.set(clave, []);
    grupos.get(clave).push(c);
  }
  concepto.append(h('option', { value: '' }, 'Sin concepto (elijo el bolsillo)'),
    ...[...grupos].map(([nombre, lista]) => h('optgroup', { label: nombre },
      lista.map((c) => h('option', { value: c.id, selected: c.id === mov?.concepto_id || String(c.id) === params.get('concepto') }, conEmoji(c.nombre, c.emoji))))));

  const visibles = bolsillos.filter((b) => b.activo || b.id === mov?.bolsillo_id);
  bolsillo.append(...opcionesSelect(
    visibles.map((b) => ({ valor: b.id, texto: `${conEmoji(b.nombre, b.emoji)} (${pesos(b.saldo)})` })),
    mov?.bolsillo_id || params.get('bolsillo') || '', { vacio: 'Elige un bolsillo' }));

  const cConcepto = campo('Concepto', concepto, 'El concepto elige solo el bolsillo. Puedes crear los tuyos en Más → Conceptos.');
  const cMedio = campo('¿Cómo pagaste?', medio);
  const ayudaMedio = cMedio.querySelector('.ayuda') || cMedio.appendChild(h('small', { class: 'ayuda' }));
  const cDeuda = campo('Deuda', deuda);
  const ayudaDeuda = cDeuda.appendChild(h('small', { class: 'ayuda' }));
  const ayudaTipo = h('small', { class: 'ayuda' });

  /** ¿Este tipo de movimiento necesita elegir una deuda o persona? ¿Cuáles? */
  function deudasPara(tipo) {
    if (tipo === 'abono') return deudas.filter((d) => d.direccion === 'debo' && (d.activo || d.id === Number(deudaInicial)));
    if (tipo === 'prestamo' || tipo === 'devolucion' || (tipo === 'gasto' && medio.value === MEDIO_DEUDOR)) {
      return deudas.filter((d) => d.direccion === 'me_deben' && (d.activo || d.id === Number(deudaInicial)));
    }
    return null;
  }

  function actualizar() {
    const tipo = tipoActual();
    cConcepto.hidden = tipo !== 'gasto';
    cMedio.hidden = tipo !== 'gasto';
    ayudaMedio.textContent = AYUDA_MEDIO[medio.value];
    ayudaTipo.textContent = AYUDA_TIPO[tipo];
    const lista = deudasPara(tipo);
    cDeuda.hidden = !lista;
    deuda.required = Boolean(lista);
    if (lista) {
      cDeuda.querySelector('.etiqueta').textContent = tipo === 'abono' ? 'Deuda que pagas' : tipo === 'gasto' ? '¿Quién lo pagó?' : 'Persona';
      const sel = deuda.value || deudaInicial;
      deuda.replaceChildren(...opcionesSelect(lista.map((d) => ({ valor: d.id, texto: `${conEmoji(d.nombre, d.emoji)} (${pesos(d.pendiente)})` })),
        sel, { vacio: 'Elige…' }));
      ayudaDeuda.textContent = lista.length ? '' : 'Todavía no hay a quién elegir: créalo en Deudas.';
      // Para abonar, por defecto sale del bolsillo de esa deuda
      if (tipo === 'abono' && !mov) {
        const d = deudas.find((x) => String(x.id) === String(deuda.value));
        if (d?.bolsillo_id) bolsillo.value = d.bolsillo_id;
      }
    }
  }
  concepto.addEventListener('change', () => {
    const c = conceptos.find((x) => String(x.id) === concepto.value);
    if (c) bolsillo.value = c.bolsillo_id;
  });
  medio.addEventListener('change', actualizar);
  deuda.addEventListener('change', () => {
    const d = deudas.find((x) => String(x.id) === deuda.value);
    if (tipoActual() === 'abono' && d?.bolsillo_id) bolsillo.value = d.bolsillo_id;
  });

  const datos = () => {
    const tipo = tipoActual();
    return {
      tipo,
      valor: leerPesos(valor.value),
      bolsillo_id: Number(bolsillo.value) || null,
      concepto_id: tipo === 'gasto' ? Number(concepto.value) || null : null,
      medio: tipo === 'gasto' ? medio.value : undefined,
      deuda_id: deudasPara(tipo) ? Number(deuda.value) || null : null,
      fecha: fecha.value,
      descripcion: descripcion.value,
    };
  };

  const guardar = h('button', { type: 'submit', class: 'boton boton-primario' }, mov ? 'Guardar cambios' : 'Guardar');
  const otro = mov ? null : h('button', { type: 'button', class: 'boton' }, 'Guardar y agregar otro');

  async function enviar(seguir) {
    if (mov) {
      await api(`/movimientos/${mov.id}`, { metodo: 'PUT', datos: datos() });
      aviso('Movimiento actualizado.');
      history.back();
    } else {
      await api('/movimientos', { metodo: 'POST', datos: datos() });
      aviso('Movimiento guardado.');
      if (seguir) {
        valor.value = '';
        descripcion.value = '';
        valor.focus();
      } else {
        history.length > 1 ? history.back() : (location.hash = '#/');
      }
    }
  }
  if (otro) otro.addEventListener('click', () => { if (form.reportValidity()) conCarga(otro, () => enviar(true)); });

  const form = h('form', { class: 'tarjeta formulario', onsubmit: (e) => { e.preventDefault(); conCarga(guardar, () => enviar(false)); } },
    h('fieldset', { class: 'segmentado' }, h('legend', {}, 'Tipo'),
      radios.map((r) => h('label', {}, r, h('span', {}, NOMBRE_TIPO[r.value])))),
    ayudaTipo,
    campo('Valor', valor),
    cConcepto,
    cMedio,
    cDeuda,
    campo('Bolsillo', bolsillo),
    campo('Fecha', fecha),
    campo('Descripción', descripcion),
    h('div', { class: 'acciones' }, guardar, otro,
      mov ? h('button', {
        type: 'button', class: 'boton boton-peligro',
        onclick: (e) => conCarga(e.currentTarget, async () => {
          if (!confirm('¿Borrar este movimiento? No se puede deshacer.')) return;
          await api(`/movimientos/${mov.id}`, { metodo: 'DELETE' });
          aviso('Movimiento borrado.');
          history.back();
        }),
      }, 'Borrar') : null));

  actualizar();
  return h('div', {}, titulo(mov ? 'Editar movimiento' : 'Nuevo movimiento'), form);
}

async function vistaMovimientos(params) {
  const mes = params.get('mes') || mesActual();
  const filtros = { bolsillo: params.get('bolsillo') || '', medio: params.get('medio') || '', tipo: params.get('tipo') || '' };
  const query = new URLSearchParams({ mes, ...Object.fromEntries(Object.entries(filtros).filter(([, x]) => x)) });
  const [movs, bolsillos, { medios, tipos }] = await Promise.all([
    api(`/movimientos?${query}`), api('/bolsillos'), api('/opciones'),
  ]);

  const ir = (cambios) => {
    const p = new URLSearchParams({ mes, ...filtros, ...cambios });
    for (const [k, x] of [...p]) if (!x) p.delete(k);
    location.hash = `#/movimientos?${p}`;
  };
  const filtro = (nombre, lista, vacio) => h('select', { 'aria-label': vacio, onchange: (e) => ir({ [nombre]: e.target.value }) },
    opcionesSelect(lista, filtros[nombre], { vacio }));

  const gastos = movs.filter((m) => m.tipo === 'gasto').reduce((s, m) => s + m.valor, 0);
  const ingresos = movs.filter((m) => m.tipo === 'ingreso').reduce((s, m) => s + m.valor, 0);

  // Agrupa los movimientos por fecha
  const grupos = new Map();
  for (const m of movs) {
    if (!grupos.has(m.fecha)) grupos.set(m.fecha, []);
    grupos.get(m.fecha).push(m);
  }

  return h('div', {},
    titulo('Movimientos', h('a', { href: '#/movimiento/nuevo', class: 'boton boton-primario solo-escritorio' }, '+ Nuevo')),
    selectorMes(mes, (nuevo) => ir({ mes: nuevo })),
    h('div', { class: 'filtros' },
      filtro('bolsillo', bolsillos.map((b) => ({ valor: b.id, texto: conEmoji(b.nombre, b.emoji) })), 'Todos los bolsillos'),
      filtro('medio', medios.map((m) => ({ valor: m, texto: m })), 'Todos los medios'),
      filtro('tipo', tipos.map((t) => ({ valor: t, texto: NOMBRE_TIPO[t] })), 'Todos los tipos')),
    h('div', { class: 'totales' },
      h('div', {}, h('small', { class: 'sutil' }, 'Gastos'), h('strong', {}, pesos(gastos))),
      h('div', {}, h('small', { class: 'sutil' }, 'Ingresos extra'), h('strong', {}, pesos(ingresos))),
      h('div', {}, h('small', { class: 'sutil' }, 'Movimientos'), h('strong', {}, String(movs.length)))),
    movs.length
      ? [...grupos].map(([fecha, lista]) => h('section', {},
        h('h3', { class: 'fecha-grupo' }, fechaCorta(fecha)),
        h('div', { class: 'lista tarjeta' }, lista.map((m) => itemMovimiento(m)))))
      : h('p', { class: 'vacio' }, 'No hay movimientos con estos filtros.'));
}

async function vistaQuincenas() {
  const lista = await api('/quincenas');
  return h('div', {},
    titulo('Quincenas', h('a', { href: '#/quincena/nueva', class: 'boton boton-primario' }, '+ Nueva')),
    lista.length
      ? h('div', { class: 'lista tarjeta' }, lista.map((q) => h('a', { href: `#/quincena/${q.id}`, class: 'item' },
        h('div', { class: 'item-principal' },
          h('strong', {}, nombreQuincena(q.fecha)),
          q.nota ? h('small', {}, q.nota) : null),
        h('span', { class: 'monto' }, pesos(q.sueldo)))))
      : h('p', { class: 'vacio' }, 'Todavía no registras quincenas.'));
}

async function vistaQuincena(params, idEditar) {
  const [bolsillos, siguiente] = await Promise.all([api('/bolsillos'), api('/quincenas/siguiente')]);
  const q = idEditar ? await api(`/quincenas/${idEditar}`) : null;
  const anterior = q ? null : siguiente.anterior;
  const fechaInicial = q?.fecha || siguiente.fecha;

  const mesInput = h('input', { type: 'month', required: true, value: fechaInicial.slice(0, 7) });
  const diaSelect = h('select', {}, opcionesSelect([{ valor: '01', texto: 'Día 1' }, { valor: '15', texto: 'Día 15' }], fechaInicial.slice(8)));
  const sueldo = campoPesos({ required: true, class: 'input-grande', placeholder: '0', value: q?.sueldo, autofocus: !q });
  const nota = h('input', { maxlength: 200, value: q?.nota || '', placeholder: 'Opcional' });

  const montoDe = (lista, bid) => lista?.repartos.find((r) => r.bolsillo_id === bid)?.monto || 0;
  const visibles = bolsillos.filter((b) => b.activo || montoDe(q, b.id));
  const filas = visibles.map((b) => ({
    b,
    input: campoPesos({
      'aria-label': `Monto para ${b.nombre}`,
      value: montoDe(q, b.id) || '',
      placeholder: anterior ? `Antes: ${montoDe(anterior, b.id).toLocaleString('es-CO')}` : '0',
    }),
  }));

  const barra = h('div', { class: 'barra-reparto' });
  const guardar = h('button', { type: 'submit', class: 'boton boton-primario' }, q ? 'Guardar cambios' : 'Guardar quincena');

  function recalcular() {
    const total = filas.reduce((s, f) => s + leerPesos(f.input.value), 0);
    const dif = leerPesos(sueldo.value) - total;
    barra.className = `barra-reparto ${dif === 0 ? 'cuadra' : 'no-cuadra'}`;
    barra.replaceChildren(
      h('span', {}, dif === 0 ? '✓ El reparto cuadra' : dif > 0 ? 'Sin repartir' : 'Repartiste de más'),
      h('strong', {}, pesos(Math.abs(dif))));
    guardar.disabled = dif !== 0 || !leerPesos(sueldo.value);
  }
  sueldo.addEventListener('input', recalcular);
  filas.forEach((f) => f.input.addEventListener('input', recalcular));

  const copiar = anterior ? h('button', {
    type: 'button', class: 'boton boton-pequeno',
    onclick: () => {
      filas.forEach((f) => {
        const m = montoDe(anterior, f.b.id);
        f.input.value = m ? m.toLocaleString('es-CO') : '';
      });
      recalcular();
    },
  }, 'Copiar montos de la quincena anterior') : null;

  const form = h('form', {
    class: 'tarjeta formulario',
    onsubmit: (e) => {
      e.preventDefault();
      conCarga(guardar, async () => {
        const datos = {
          fecha: `${mesInput.value}-${diaSelect.value}`,
          sueldo: leerPesos(sueldo.value),
          nota: nota.value,
          repartos: filas.map((f) => ({ bolsillo_id: f.b.id, monto: leerPesos(f.input.value) })),
        };
        if (q) await api(`/quincenas/${q.id}`, { metodo: 'PUT', datos });
        else await api('/quincenas', { metodo: 'POST', datos });
        aviso(q ? 'Quincena actualizada.' : 'Quincena guardada. ¡Bolsillos actualizados!');
        location.hash = q ? '#/quincenas' : '#/';
      });
    },
  },
  h('div', { class: 'dos-columnas' }, campo('Mes', mesInput), campo('Pago del', diaSelect)),
  campo('Sueldo recibido', sueldo),
  h('div', { class: 'titulo-seccion' }, h('h2', {}, 'Reparto en bolsillos'), copiar),
  h('div', { class: 'reparto' }, filas.map((f) => h('label', { class: 'fila-reparto' },
    h('span', {}, conEmoji(f.b.nombre, f.b.emoji), h('small', { class: 'sutil' }, ` saldo ${pesos(f.b.saldo)}`)), f.input))),
  campo('Nota', nota),
  barra,
  h('div', { class: 'acciones' }, guardar,
    q ? h('button', {
      type: 'button', class: 'boton boton-peligro',
      onclick: (e) => conCarga(e.currentTarget, async () => {
        if (!confirm('¿Borrar esta quincena y su reparto? No se puede deshacer.')) return;
        await api(`/quincenas/${q.id}`, { metodo: 'DELETE' });
        aviso('Quincena borrada.');
        location.hash = '#/quincenas';
      }),
    }, 'Borrar') : null));

  recalcular();
  return h('div', {}, titulo(q ? 'Editar quincena' : 'Nueva quincena'), form);
}

async function vistaTransferencias(params) {
  const mes = params.get('mes') || mesActual();
  const lista = await api(`/transferencias?mes=${mes}`);
  return h('div', {},
    titulo('Transferencias', h('a', { href: '#/transferencia/nueva', class: 'boton boton-primario' }, '+ Nueva')),
    selectorMes(mes, (nuevo) => { location.hash = `#/transferencias?mes=${nuevo}`; }),
    lista.length
      ? h('div', { class: 'lista tarjeta' }, lista.map((t) => h('div', { class: 'item' },
        h('div', { class: 'item-principal' },
          h('strong', {}, `${conEmoji(t.origen, t.origen_emoji)} → ${conEmoji(t.destino, t.destino_emoji)}`),
          h('small', {}, [fechaCorta(t.fecha), t.descripcion].filter(Boolean).join(' · '))),
        h('span', { class: 'monto' }, pesos(t.monto)),
        h('button', {
          type: 'button', class: 'boton-icono peligro', 'aria-label': 'Borrar transferencia',
          onclick: (e) => conCarga(e.currentTarget, async () => {
            if (!confirm('¿Borrar esta transferencia?')) return;
            await api(`/transferencias/${t.id}`, { metodo: 'DELETE' });
            aviso('Transferencia borrada.');
            router();
          }),
        }, '✕'))))
      : h('p', { class: 'vacio' }, 'No hay transferencias este mes.'));
}

async function vistaNuevaTransferencia() {
  const bolsillos = (await api('/bolsillos')).filter((b) => b.activo);
  const lista = bolsillos.map((b) => ({ valor: b.id, texto: `${conEmoji(b.nombre, b.emoji)} (${pesos(b.saldo)})` }));
  const origen = h('select', { required: true }, opcionesSelect(lista, '', { vacio: 'Desde…' }));
  const destino = h('select', { required: true }, opcionesSelect(lista, '', { vacio: 'Hacia…' }));
  const monto = campoPesos({ required: true, class: 'input-grande', placeholder: '0' });
  const fecha = h('input', { type: 'date', required: true, value: hoy() });
  const descripcion = h('input', { maxlength: 200, placeholder: 'Ej: Cubrir arriendo' });
  const guardar = h('button', { type: 'submit', class: 'boton boton-primario' }, 'Transferir');

  return h('div', {},
    titulo('Transferir entre bolsillos'),
    h('form', {
      class: 'tarjeta formulario',
      onsubmit: (e) => {
        e.preventDefault();
        conCarga(guardar, async () => {
          await api('/transferencias', {
            metodo: 'POST',
            datos: {
              origen_id: Number(origen.value), destino_id: Number(destino.value),
              monto: leerPesos(monto.value), fecha: fecha.value, descripcion: descripcion.value,
            },
          });
          aviso('Transferencia hecha.');
          location.hash = '#/';
        });
      },
    },
    h('p', { class: 'sutil' }, 'Mueve plata de un bolsillo a otro. No cuenta como gasto.'),
    campo('Desde el bolsillo', origen),
    campo('Hacia el bolsillo', destino),
    campo('Monto', monto),
    campo('Fecha', fecha),
    campo('Descripción', descripcion),
    h('div', { class: 'acciones' }, guardar)));
}

// ---------------------------------------------------------------------------
// Colores y fondos (Parte 4)
// ---------------------------------------------------------------------------
const PALETA = [
  ['#1f4e79', 'Azul'], ['#2563eb', 'Azul claro'], ['#0f766e', 'Verde azulado'], ['#16a34a', 'Verde'],
  ['#65a30d', 'Lima'], ['#ca8a04', 'Mostaza'], ['#ea580c', 'Naranja'], ['#dc2626', 'Rojo'],
  ['#db2777', 'Rosado'], ['#9333ea', 'Morado'], ['#6b7280', 'Gris'], ['#374151', 'Carbón'],
];
const NOMBRE_FONDO = {
  atardecer: 'Atardecer', oceano: 'Océano', bosque: 'Bosque', lavanda: 'Lavanda',
  durazno: 'Durazno', noche: 'Noche', puntos: 'Puntos', ondas: 'Ondas',
};

/** Muestra de color (un circulito). El color se pone con CSSOM porque la CSP no deja usar style="". */
function muestraColor(color, extra = {}) {
  const el = h('button', { type: 'button', class: 'muestra-color', ...extra });
  el.style.setProperty('--muestra', color);
  return el;
}

/** 12 colores + "otro color" + "por defecto". alElegir(color | null) */
function selectorColor(actual, alElegir, { textoDefecto = 'Por defecto' } = {}) {
  const otro = h('input', { type: 'color', value: actual || '#1f4e79', 'aria-label': 'Otro color' });
  otro.addEventListener('change', () => alElegir(otro.value));
  return h('div', { class: 'selector-color' },
    PALETA.map(([c, nombre]) => muestraColor(c, {
      title: nombre, 'aria-label': nombre, 'aria-pressed': String(c === actual), onclick: () => alElegir(c),
    })),
    h('label', { class: 'otro-color', title: 'Otro color' }, otro, h('span', {}, 'Otro color')),
    h('button', { type: 'button', class: 'boton boton-pequeno', onclick: () => alElegir(null) }, textoDefecto));
}

/** Miniaturas de la galería + tus imágenes + "subir una". alElegir('galeria:x' | 'imagen:n' | null) */
function selectorFondo(actual, imagenes, alElegir) {
  const miniatura = (valor, texto) => {
    const b = h('button', {
      type: 'button', class: 'miniatura', 'aria-label': texto, title: texto, 'aria-pressed': String(valor === actual), onclick: () => alElegir(valor),
    }, h('span', {}, texto));
    b.style.backgroundImage = `url("${urlFondo(valor)}")`;
    return b;
  };
  const archivo = h('input', { type: 'file', accept: 'image/*', hidden: true });
  const subir = h('button', { type: 'button', class: 'miniatura subir', onclick: () => archivo.click() }, h('span', {}, '＋ Subir foto'));
  archivo.addEventListener('change', () => conCarga(subir, async () => {
    const f = archivo.files[0];
    if (!f) return;
    const datos = await achicarImagen(f);
    const r = await api('/imagenes', { metodo: 'POST', datos: { datos } });
    imagenes.unshift({ id: r.id }); // para que aparezca en la lista sin recargar
    aviso('Imagen subida.');
    await alElegir(r.fondo);
  }));
  return h('div', { class: 'selector-fondo' },
    h('button', { type: 'button', class: 'miniatura ninguno', 'aria-pressed': String(!actual), onclick: () => alElegir(null) }, h('span', {}, 'Sin fondo')),
    Object.entries(NOMBRE_FONDO).map(([k, texto]) => miniatura(`galeria:${k}`, texto)),
    imagenes.map((img) => miniatura(`imagen:${img.id}`, 'Tu foto')),
    subir, archivo);
}

/** Pone los colores y el fondo de la persona en toda la app. */
function aplicarTema(p) {
  const raiz = document.documentElement.style;
  if (p?.color_principal) raiz.setProperty('--azul', p.color_principal); else raiz.removeProperty('--azul');
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', p?.color_principal || '#1f4e79');
  if (p?.color_botones) raiz.setProperty('--boton', p.color_botones); else raiz.removeProperty('--boton');
  const fondo = urlFondo(p?.fondo);
  // La imagen va en una capa fija del tamaño de la pantalla (ver body.con-fondo::before en el CSS)
  document.body.classList.toggle('con-fondo', Boolean(fondo));
  document.body.classList.toggle('fondo-completa', p?.fondo_ajuste === 'completa');
  if (fondo) document.body.style.setProperty('--fondo-app', `url("${fondo}")`);
  else document.body.style.removeProperty('--fondo-app');
  // Los fondos "puntos" y "ondas" son patrones pequeños que se repiten
  document.body.classList.toggle('fondo-patron', /galeria:(puntos|ondas)/.test(p?.fondo || ''));
}

async function vistaPersonalizar() {
  const imagenes = await api('/imagenes');
  /**
   * Guarda las preferencias. Con "color automático" (como en Windows), cada vez que
   * cambia la imagen de fondo se saca su color principal y se usa en la app.
   */
  const guardar = async (cambio) => {
    const datos = {
      color_principal: yo.color_principal, color_botones: yo.color_botones, fondo: yo.fondo, color_auto: yo.color_auto,
      fondo_ajuste: yo.fondo_ajuste, ...cambio,
    };
    let mensaje = 'Guardado.';
    if (datos.color_auto && ('fondo' in cambio || cambio.color_auto)) {
      datos.color_principal = datos.fondo ? await colorDeImagen(urlFondo(datos.fondo)).catch(() => datos.color_principal) : null;
      mensaje = datos.fondo ? '🎨 El color de la app se ajustó a la imagen.' : 'Guardado.';
    }
    const p = await api('/preferencias', { metodo: 'PUT', datos });
    Object.assign(yo, p);
    aplicarTema(yo);
    aviso(mensaje);
    router();
  };
  // Cómo se ajusta la imagen a la pantalla
  const ajustes = [['llenar', 'Llenar la pantalla'], ['completa', 'Ver la imagen completa']].map(([valor, texto]) => {
    const r = h('input', { type: 'radio', name: 'ajuste', value: valor, checked: (yo.fondo_ajuste || 'llenar') === valor });
    r.addEventListener('change', () => conCarga(r, () => guardar({ fondo_ajuste: valor })));
    return h('label', {}, r, h('span', {}, texto));
  });
  const auto = h('input', { type: 'checkbox', checked: yo.color_auto });
  auto.addEventListener('change', () => conCarga(auto, () => guardar({ color_auto: auto.checked })));
  return h('div', {},
    titulo('Personalizar'),
    h('p', { class: 'sutil' }, 'Esto solo cambia cómo ves TÚ la app. Cada persona tiene sus propios colores. ',
      'El color y la imagen de cada bolsillo se cambian en Bolsillos.'),
    h('section', { class: 'tarjeta' }, h('h2', {}, 'Imagen de fondo de la app'),
      selectorFondo(yo.fondo, imagenes, (f) => guardar({ fondo: f })),
      yo.fondo ? h('fieldset', { class: 'segmentado ajuste-fondo' }, h('legend', {}, '¿Cómo se ajusta a la pantalla?'), ajustes) : null,
      yo.fondo ? h('small', { class: 'ayuda' }, '"Llenar" cubre toda la pantalla y puede recortar las orillas. ',
        '"Completa" muestra toda la imagen y rellena los lados con una versión borrosa de ella.') : null),
    h('section', { class: 'tarjeta' }, h('h2', {}, 'Color principal'),
      h('p', { class: 'sutil' }, 'La barra de arriba, los enlaces y lo que está seleccionado.'),
      h('label', { class: 'casilla' }, auto, h('span', {}, 'Color automático según la imagen de fondo'),
        h('small', { class: 'ayuda' }, 'Como en Windows: al cambiar la imagen, el color de la app se ajusta a ella. Si eliges un color a mano, esto se desactiva.')),
      selectorColor(yo.color_principal, (c) => guardar({ color_principal: c, color_auto: false }))),
    h('section', { class: 'tarjeta' }, h('h2', {}, 'Color de los botones'),
      h('p', {}, h('button', { type: 'button', class: 'boton boton-primario' }, 'Así se ve un botón')),
      selectorColor(yo.color_botones, (c) => guardar({ color_botones: c }), { textoDefecto: 'Igual al principal' })),
    imagenes.length ? h('section', { class: 'tarjeta' }, h('h2', {}, `Tus fotos (${imagenes.length} de 30)`),
      h('p', { class: 'sutil' }, 'Si borras una foto, se quita de donde la estés usando.'),
      h('div', { class: 'selector-fondo' }, imagenes.map((img) => {
        const b = h('button', {
          type: 'button', class: 'miniatura', 'aria-label': 'Borrar esta foto',
          onclick: (e) => conCarga(e.currentTarget, async () => {
            if (!confirm('¿Borrar esta foto? No se puede deshacer.')) return;
            await api(`/imagenes/${img.id}`, { metodo: 'DELETE' });
            if (yo.fondo === `imagen:${img.id}`) { yo.fondo = null; aplicarTema(yo); }
            aviso('Foto borrada.');
            router();
          }),
        }, h('span', {}, '🗑 Borrar'));
        b.style.backgroundImage = `url("/api/imagenes/${img.id}")`;
        return b;
      }))) : null);
}

// ---------------------------------------------------------------------------
// Bolsillos
// ---------------------------------------------------------------------------
async function vistaBolsillos() {
  const [bolsillos, imagenes] = await Promise.all([api('/bolsillos'), api('/imagenes')]);
  const recargar = () => router();
  const cambiar = async (b, datos, mensaje) => {
    await api(`/bolsillos/${b.id}`, { metodo: 'PUT', datos });
    if (mensaje) aviso(mensaje);
    recargar();
  };

  // --- Formulario para agregar un bolsillo (con su emoji) ---
  let emojiNuevo = null;
  const nuevo = h('input', { required: true, maxlength: 40, placeholder: 'Nombre del bolsillo' });
  const tipoNuevo = h('select', { 'aria-label': 'Tipo de bolsillo' },
    h('option', { value: 'normal' }, 'Para gastos'), h('option', { value: 'deuda' }, 'Para una deuda'));
  const agregar = h('button', { type: 'submit', class: 'boton boton-primario' }, 'Agregar');
  const botonEmojiNuevo = h('button', { type: 'button', class: 'boton-emoji', 'aria-label': 'Elegir emoji del bolsillo nuevo' }, '😀');
  const panelNuevo = h('div', { class: 'panel-emoji', hidden: true });
  panelNuevo.append(selectorEmoji((e) => {
    emojiNuevo = e;
    botonEmojiNuevo.textContent = e || '😀';
    panelNuevo.hidden = true;
  }));
  botonEmojiNuevo.addEventListener('click', () => { panelNuevo.hidden = !panelNuevo.hidden; });

  /**
   * Panel para cambiar emoji, tipo, "se entrega", color e imagen de un bolsillo.
   * Los cambios quedan en un "borrador" y la vista previa se actualiza al momento;
   * solo se guardan al tocar Aceptar. Cancelar deja todo como estaba.
   */
  function editor(b) {
    const panel = h('div', { class: 'panel-editor', hidden: true });
    const original = { emoji: b.emoji, tipo: b.tipo, se_entrega: b.se_entrega, color: b.color, fondo: b.fondo };
    let borrador = { ...original };
    let nota = null;

    const cambiarBorrador = (cambio, mensaje = null) => {
      borrador = { ...borrador, ...cambio };
      nota = mensaje;
      dibujar();
    };

    async function elegirFondo(f) {
      cambiarBorrador({ fondo: f });
      if (!f) return;
      try {
        const c = await colorDeImagen(urlFondo(f));
        if (c && borrador.fondo === f) cambiarBorrador({ color: c }, '🎨 Te propongo este color, sacado de la imagen. Puedes cambiarlo.');
      } catch { /* si no se puede leer la imagen, no se propone color */ }
    }

    function dibujar() {
      const se = h('input', { type: 'checkbox', checked: borrador.se_entrega, disabled: borrador.tipo === 'deuda' });
      se.addEventListener('change', () => cambiarBorrador({ se_entrega: se.checked }));
      const tipo = h('select', { disabled: b.es_tarjeta },
        opcionesSelect([
          { valor: 'normal', texto: 'Para gastos (cuenta en Plata disponible)' },
          { valor: 'deuda', texto: 'Para una deuda (cuenta en Plata en bolsillo)' },
        ], borrador.tipo));
      tipo.addEventListener('change', () => cambiarBorrador({ tipo: tipo.value, se_entrega: tipo.value === 'deuda' ? false : borrador.se_entrega }));
      const aceptar = h('button', {
        type: 'button', class: 'boton boton-primario',
        onclick: () => conCarga(aceptar, async () => {
          const cambios = Object.fromEntries(Object.entries(borrador).filter(([k, x]) => x !== original[k]));
          if (!Object.keys(cambios).length) { panel.hidden = true; return; }
          await cambiar(b, cambios, `"${b.nombre}" guardado.`);
        }),
      }, 'Aceptar');
      panel.replaceChildren(...[
        h('h3', {}, 'Emoji'), selectorEmoji((e) => cambiarBorrador({ emoji: e })),
        campo('Tipo', tipo, b.es_tarjeta ? 'El bolsillo de la tarjeta siempre es para deuda.' : null),
        h('label', { class: 'casilla' }, se, h('span', {}, 'Se entrega al repartir'),
          h('small', { class: 'ayuda' }, 'Márcalo si esa plata sale de tu cuenta apenas la repartes (ej. Nequi, Transporte). Así no se suma en las tres cifras.')),
        h('h3', {}, 'Imagen de fondo'), selectorFondo(borrador.fondo, imagenes, elegirFondo),
        h('h3', {}, 'Color'),
        nota ? h('p', { class: 'estado ok' }, nota) : null,
        selectorColor(borrador.color, (c) => cambiarBorrador({ color: c }), { textoDefecto: 'Sin color' }),
        h('h3', {}, 'Así se ve'), h('div', { class: 'grilla-bolsillos vista-previa' }, fichaBolsillo({ ...b, ...borrador })),
        h('div', { class: 'acciones barra-aceptar' },
          aceptar,
          h('button', {
            type: 'button', class: 'boton',
            onclick: () => { borrador = { ...original }; nota = null; panel.hidden = true; dibujar(); },
          }, 'Cancelar')),
      ].filter(Boolean)); // replaceChildren escribiría "null" como texto
    }

    dibujar();
    const boton = h('button', {
      type: 'button', class: 'boton-emoji', 'aria-label': `Personalizar ${b.nombre}`,
      onclick: () => { panel.hidden = !panel.hidden; },
    }, b.emoji || '＋');
    return { boton, panel };
  }

  const etiquetas = (b) => [
    b.es_tarjeta ? 'Tarjeta de crédito' : b.tipo === 'deuda' ? 'Para deuda' : null,
    b.se_entrega ? 'Se entrega' : null,
    b.activo ? `Saldo ${pesos(b.saldo)}` : `Oculto · saldo ${pesos(b.saldo)}`,
  ].filter(Boolean).join(' · ');

  return h('div', {},
    titulo('Bolsillos'),
    h('form', {
      class: 'tarjeta',
      onsubmit: (e) => {
        e.preventDefault();
        conCarga(agregar, async () => {
          await api('/bolsillos', { metodo: 'POST', datos: { nombre: nuevo.value, emoji: emojiNuevo, tipo: tipoNuevo.value } });
          aviso('Bolsillo agregado.');
          recargar();
        });
      },
    }, h('div', { class: 'fila-form' }, botonEmojiNuevo, nuevo, tipoNuevo, agregar), panelNuevo),
    h('p', { class: 'sutil' }, 'Toca el emoji de un bolsillo para cambiar su emoji, su tipo, su color o su imagen. ',
      'Ocultar un bolsillo no borra su historial: deja de aparecer en los formularios.'),
    h('div', { class: 'lista tarjeta' }, bolsillos.map((b, i) => {
      const { boton, panel } = editor(b);
      return h('div', { class: `item item-con-panel ${b.activo ? '' : 'inactivo'}` },
        h('div', { class: 'fila-item' },
          boton,
          h('div', { class: 'item-principal' }, h('strong', {}, b.nombre), h('small', {}, etiquetas(b))),
          h('div', { class: 'botones-item' },
            h('button', {
              type: 'button', class: 'boton-icono', 'aria-label': `Subir ${b.nombre}`, disabled: i === 0,
              onclick: (e) => conCarga(e.currentTarget, async () => { await api(`/bolsillos/${b.id}/mover`, { metodo: 'POST', datos: { direccion: 'arriba' } }); recargar(); }),
            }, '↑'),
            h('button', {
              type: 'button', class: 'boton-icono', 'aria-label': `Bajar ${b.nombre}`, disabled: i === bolsillos.length - 1,
              onclick: (e) => conCarga(e.currentTarget, async () => { await api(`/bolsillos/${b.id}/mover`, { metodo: 'POST', datos: { direccion: 'abajo' } }); recargar(); }),
            }, '↓'),
            h('button', {
              type: 'button', class: 'boton boton-pequeno',
              onclick: (e) => conCarga(e.currentTarget, async () => {
                const nombre = prompt('Nuevo nombre del bolsillo:', b.nombre);
                if (!nombre || nombre === b.nombre) return;
                await cambiar(b, { nombre }, 'Bolsillo renombrado.');
              }),
            }, 'Renombrar'),
            h('button', {
              type: 'button', class: 'boton boton-pequeno',
              onclick: (e) => conCarga(e.currentTarget, async () => {
                if (b.activo && b.saldo !== 0 && !confirm(`"${b.nombre}" todavía tiene ${pesos(b.saldo)}. ¿Ocultarlo igual?`)) return;
                await cambiar(b, { activo: !b.activo });
              }),
            }, b.activo ? 'Ocultar' : 'Mostrar'),
            b.es_tarjeta ? null : h('button', {
              type: 'button', class: 'boton boton-pequeno',
              onclick: (e) => conCarga(e.currentTarget, async () => {
                if (!confirm(`¿Usar "${b.nombre}" como el bolsillo donde apartas la plata para pagar la tarjeta de crédito?`)) return;
                await cambiar(b, { es_tarjeta: true }, `"${b.nombre}" es ahora el bolsillo de la tarjeta.`);
              }),
            }, 'Es la tarjeta'))),
        panel);
    })),
    zonaPeligro());
}

// ---------------------------------------------------------------------------
// Conceptos
// ---------------------------------------------------------------------------
async function vistaConceptos() {
  const [conceptos, bolsillos] = await Promise.all([api('/conceptos'), api('/bolsillos')]);
  const opcionesBolsillo = bolsillos.filter((b) => b.activo).map((b) => ({ valor: b.id, texto: conEmoji(b.nombre, b.emoji) }));
  const nombre = h('input', { required: true, maxlength: 40, placeholder: 'Ej: Peluquería' });
  const emoji = h('input', { maxlength: 16, placeholder: '💇', class: 'input-emoji', 'aria-label': 'Emoji (opcional)' });
  const bolsillo = h('select', { required: true, 'aria-label': 'Bolsillo' }, opcionesSelect(opcionesBolsillo, '', { vacio: 'Bolsillo…' }));
  const agregar = h('button', { type: 'submit', class: 'boton boton-primario' }, 'Agregar');

  const grupos = new Map();
  for (const c of conceptos) {
    const clave = conEmoji(c.bolsillo, c.bolsillo_emoji);
    if (!grupos.has(clave)) grupos.set(clave, []);
    grupos.get(clave).push(c);
  }

  const fila = (c) => {
    const sel = h('select', { 'aria-label': `Bolsillo de ${c.nombre}` }, opcionesSelect(
      bolsillos.filter((b) => b.activo || b.id === c.bolsillo_id).map((b) => ({ valor: b.id, texto: conEmoji(b.nombre, b.emoji) })), c.bolsillo_id));
    sel.addEventListener('change', () => conCarga(sel, async () => {
      await api(`/conceptos/${c.id}`, { metodo: 'PUT', datos: { bolsillo_id: Number(sel.value) } });
      aviso(`"${c.nombre}" ahora va a otro bolsillo.`);
      router();
    }));
    return h('div', { class: `item ${c.activo ? '' : 'inactivo'}` },
      h('div', { class: 'item-principal' }, h('strong', {}, conEmoji(c.nombre, c.emoji)), c.activo ? null : h('small', {}, 'Oculto')),
      h('div', { class: 'botones-item' },
        sel,
        h('button', {
          type: 'button', class: 'boton boton-pequeno',
          onclick: (e) => conCarga(e.currentTarget, async () => {
            const n = prompt('Nuevo nombre del concepto:', c.nombre);
            if (!n) return;
            const em = prompt('Emoji (déjalo vacío para quitarlo):', c.emoji || '');
            if (em === null) return;
            await api(`/conceptos/${c.id}`, { metodo: 'PUT', datos: { nombre: n, emoji: em.trim() || null } });
            router();
          }),
        }, 'Editar'),
        h('button', {
          type: 'button', class: 'boton boton-pequeno',
          onclick: (e) => conCarga(e.currentTarget, async () => {
            await api(`/conceptos/${c.id}`, { metodo: 'PUT', datos: { activo: !c.activo } });
            router();
          }),
        }, c.activo ? 'Ocultar' : 'Mostrar'),
        h('button', {
          type: 'button', class: 'boton boton-pequeno boton-peligro',
          onclick: (e) => conCarga(e.currentTarget, async () => {
            if (!confirm(`¿Borrar "${c.nombre}"? Sus gastos no se borran: quedan "sin concepto".`)) return;
            await api(`/conceptos/${c.id}`, { metodo: 'DELETE' });
            router();
          }),
        }, 'Borrar')));
  };

  return h('div', {},
    titulo('Conceptos'),
    h('p', { class: 'sutil' }, 'Un concepto es "en qué gastaste" (Mercado, Luz, HBO…). Cada concepto va a un bolsillo: ',
      'cuando anotas un gasto y eliges el concepto, el bolsillo se elige solo.'),
    h('form', {
      class: 'tarjeta',
      onsubmit: (e) => {
        e.preventDefault();
        conCarga(agregar, async () => {
          await api('/conceptos', { metodo: 'POST', datos: { nombre: nombre.value, emoji: emoji.value.trim() || null, bolsillo_id: Number(bolsillo.value) } });
          aviso('Concepto agregado.');
          router();
        });
      },
    }, h('div', { class: 'fila-form' }, emoji, nombre, bolsillo, agregar)),
    conceptos.length
      ? [...grupos].map(([nombreGrupo, lista]) => h('section', {}, h('h2', {}, nombreGrupo), h('div', { class: 'lista tarjeta' }, lista.map(fila))))
      : h('p', { class: 'vacio' }, 'Todavía no tienes conceptos.'));
}

// ---------------------------------------------------------------------------
// Deudas: lo que debes (tarjeta, mamá) y lo que te deben (hermano, Andrés)
// ---------------------------------------------------------------------------
async function vistaDeudas() {
  const deudas = await api('/deudas');
  const debo = deudas.filter((d) => d.direccion === 'debo');
  const meDeben = deudas.filter((d) => d.direccion === 'me_deben');
  const suma = (lista) => lista.reduce((s, d) => s + Math.max(d.pendiente, 0), 0);

  const nombre = h('input', { required: true, maxlength: 40, placeholder: 'Ej: Mamá, Hermano' });
  const emoji = h('input', { maxlength: 16, placeholder: '👩', class: 'input-emoji', 'aria-label': 'Emoji (opcional)' });
  const monto = campoPesos({ placeholder: '0' });
  const radios = [['debo', 'Yo le debo'], ['me_deben', 'Me debe a mí']].map(([valor, texto], i) =>
    h('input', { type: 'radio', name: 'direccion', value: valor, checked: i === 0, onchange: () => actualizar(), 'data-texto': texto }));
  const conBolsillo = h('input', { type: 'checkbox', checked: true });
  const cBolsillo = h('label', { class: 'casilla' }, conBolsillo, h('span', {}, 'Crear un bolsillo para ir apartando la plata'),
    h('small', { class: 'ayuda' }, 'Así la plata para esta deuda queda en "Plata en bolsillo" y no la gastas sin querer.'));
  const direccion = () => radios.find((r) => r.checked).value;
  const actualizar = () => { cBolsillo.hidden = direccion() !== 'debo'; };
  const crear = h('button', { type: 'submit', class: 'boton boton-primario' }, 'Crear');

  const formulario = h('details', { class: 'tarjeta' },
    h('summary', {}, '＋ Nueva deuda o persona que te debe'),
    h('form', {
      class: 'formulario',
      onsubmit: (e) => {
        e.preventDefault();
        conCarga(crear, async () => {
          const d = await api('/deudas', {
            metodo: 'POST',
            datos: {
              nombre: nombre.value, emoji: emoji.value.trim() || null, direccion: direccion(),
              monto_inicial: leerPesos(monto.value), bolsillo: direccion() === 'debo' && conBolsillo.checked ? 'nuevo' : null,
            },
          });
          aviso('Creada.');
          location.hash = `#/deuda/${d.id}`;
        });
      },
    },
    h('fieldset', { class: 'segmentado' }, h('legend', {}, '¿Quién debe?'),
      radios.map((r) => h('label', {}, r, h('span', {}, r.dataset.texto)))),
    h('div', { class: 'fila-form' }, emoji, nombre),
    campo('¿Cuánto se debe hoy?', monto, 'Lo que se debía antes de empezar a usar la app. Puede ser 0 si apenas vas a prestar.'),
    cBolsillo,
    h('div', { class: 'acciones' }, crear)));
  actualizar();

  return h('div', {},
    titulo('Deudas'),
    h('div', { class: 'totales' },
      h('div', {}, h('small', { class: 'sutil' }, 'Debo en total'), h('strong', { class: 'negativo' }, pesos(suma(debo)))),
      h('div', {}, h('small', { class: 'sutil' }, 'Me deben en total'), h('strong', {}, pesos(suma(meDeben))))),
    formulario,
    h('h2', {}, 'Lo que debo'),
    debo.length ? h('div', { class: 'lista tarjeta' }, debo.map((d) => itemDeuda(d))) : h('p', { class: 'sutil' }, 'No tienes deudas registradas.'),
    h('h2', {}, 'Lo que me deben'),
    meDeben.length ? h('div', { class: 'lista tarjeta' }, meDeben.map((d) => itemDeuda(d))) : h('p', { class: 'sutil' }, 'Nadie te debe (registrado).'));
}

async function vistaDeuda(params, id) {
  const d = await api(`/deudas/${id}`);
  const debo = d.direccion === 'debo';
  const dato = (texto, valor, clase = '') => h('div', { class: 'fila-dato' }, h('span', {}, texto), h('strong', { class: clase }, pesos(valor)));
  const nuevo = (tipo, texto, extra = '') => h('a', { href: `#/movimiento/nuevo?tipo=${tipo}&deuda=${d.id}${extra}`, class: 'boton' }, texto);

  const editar = h('button', {
    type: 'button', class: 'boton boton-pequeno',
    onclick: (e) => conCarga(e.currentTarget, async () => {
      const nombre = prompt('Nombre:', d.nombre);
      if (nombre === null) return;
      const inicial = prompt('¿Cuánto se debía al empezar? (solo números)', String(d.monto_inicial));
      if (inicial === null) return;
      await api(`/deudas/${d.id}`, { metodo: 'PUT', datos: { nombre: nombre || d.nombre, monto_inicial: leerPesos(inicial) } });
      aviso('Guardado.');
      router();
    }),
  }, 'Editar');

  return h('div', {},
    titulo(conEmoji(d.nombre, d.emoji)),
    h('p', { class: 'sutil' }, d.es_tarjeta ? 'Tu tarjeta de crédito. Cada gasto con tarjeta sube la deuda; cada pago (abono) la baja.'
      : debo ? 'Plata que tú debes.' : 'Plata que te deben a ti.'),
    h('section', { class: 'tarjeta' },
      h('div', { class: 'fila-dato grande' }, h('span', {}, debo ? 'Te falta pagar' : 'Te falta recibir'),
        h('strong', { class: debo && d.pendiente > 0 ? 'negativo' : '' }, pesos(d.pendiente))),
      d.total > 0 ? barraProgreso(d.pagado / d.total) : null,
      dato(d.es_tarjeta ? 'Compras con tarjeta' : 'Deuda total', d.total),
      d.es_tarjeta ? null : dato('Se debía al empezar', d.monto_inicial),
      !debo && d.prestado ? dato('Préstamos', d.prestado) : null,
      dato(debo ? 'Abonado' : 'Te han pagado', d.pagado),
      !debo && d.compras ? dato('…en gastos que pagó por ti', d.compras) : null,
      debo && d.apartado !== null ? dato(`Apartado en ${conEmoji(d.bolsillo, d.bolsillo_emoji)}`, d.apartado) : null,
      debo && d.apartado !== null && d.pendiente > 0
        ? h('p', { class: `estado ${d.apartado >= d.pendiente ? 'ok' : 'alerta'}` }, d.apartado >= d.pendiente
          ? 'Ya tienes apartado lo suficiente para pagarla toda.'
          : `Te faltan ${pesos(d.pendiente - d.apartado)} por apartar.`) : null),
    h('div', { class: 'acciones' },
      debo ? nuevo('abono', 'Abonar') : [
        nuevo('prestamo', 'Le presté'), nuevo('devolucion', 'Me devolvió'), nuevo('gasto', 'Pagó un gasto mío', '&medio=deudor'),
      ],
      d.bolsillo_id ? h('a', { href: '#/transferencia/nueva', class: 'boton' }, 'Apartar plata') : null),
    h('h2', {}, 'Movimientos'),
    d.movimientos.length
      ? h('div', { class: 'lista tarjeta' }, d.movimientos.map((m) => itemMovimiento(m)))
      : h('p', { class: 'sutil' }, 'Todavía no hay movimientos.'),
    d.es_tarjeta ? null : h('section', { class: 'tarjeta' }, h('h2', {}, 'Opciones'),
      h('div', { class: 'acciones' },
        editar,
        h('button', {
          type: 'button', class: 'boton boton-pequeno',
          onclick: (e) => conCarga(e.currentTarget, async () => {
            await api(`/deudas/${d.id}`, { metodo: 'PUT', datos: { activo: !d.activo } });
            router();
          }),
        }, d.activo ? 'Ocultar' : 'Mostrar'),
        h('button', {
          type: 'button', class: 'boton boton-pequeno boton-peligro',
          onclick: (e) => conCarga(e.currentTarget, async () => {
            if (!confirm(`¿Borrar "${d.nombre}"? Solo se puede si no tiene movimientos.`)) return;
            await api(`/deudas/${d.id}`, { metodo: 'DELETE' });
            aviso('Borrada.');
            location.hash = '#/deudas';
          }),
        }, 'Borrar'))));
}

// ---------------------------------------------------------------------------
// Hogar (Parte 2)
// ---------------------------------------------------------------------------
const EXPLICACION_HOGAR = [
  'Un hogar sirve para que las personas que viven juntas puedan VER las cuentas de las otras.',
  'Nadie puede cambiar nada de otra persona: solo mirar.',
  'Tú decides qué compartes: "solo el resumen" (saldos de los bolsillos y las tres cifras) o "todo" (también movimientos, quincenas y deudas).',
  'Puedes salirte cuando quieras, y desde ese momento dejan de ver tus cuentas.',
  'El administrador de la app no ve las finanzas de nadie.',
];

async function vistaHogar() {
  const hogar = await api('/hogar');
  const explicacion = h('section', { class: 'tarjeta bienvenida' }, h('h2', {}, '¿Qué es un hogar?'),
    h('ul', {}, EXPLICACION_HOGAR.map((t) => h('li', {}, t))));

  if (!hogar) {
    const nombre = h('input', { required: true, maxlength: 40, placeholder: 'Ej: Casa Palomo' });
    const codigo = h('input', { required: true, maxlength: 20, placeholder: 'HOGAR-XXXX-XXXX', autocomplete: 'off' });
    const bCrear = h('button', { type: 'submit', class: 'boton boton-primario' }, 'Crear hogar');
    const bUnirse = h('button', { type: 'submit', class: 'boton boton-primario' }, 'Unirme');
    return h('div', {},
      titulo('Hogar'),
      explicacion,
      h('form', {
        class: 'tarjeta formulario',
        onsubmit: (e) => {
          e.preventDefault();
          conCarga(bCrear, async () => { await api('/hogar', { metodo: 'POST', datos: { nombre: nombre.value } }); aviso('Hogar creado.'); router(); });
        },
      }, h('h2', {}, 'Crear un hogar'), campo('Nombre', nombre), h('div', { class: 'acciones' }, bCrear)),
      h('form', {
        class: 'tarjeta formulario',
        onsubmit: (e) => {
          e.preventDefault();
          conCarga(bUnirse, async () => {
            const r = await api('/hogar/unirse', { metodo: 'POST', datos: { codigo: codigo.value } });
            aviso(`Te uniste a "${r.nombre}".`);
            router();
          });
        },
      }, h('h2', {}, 'Unirme a un hogar'), campo('Código que te dieron', codigo), h('div', { class: 'acciones' }, bUnirse)));
  }

  const comparto = h('select', {}, opcionesSelect([
    { valor: 'resumen', texto: 'Solo el resumen (saldos y tres cifras)' },
    { valor: 'todo', texto: 'Todo (también movimientos, quincenas y deudas)' },
  ], hogar.comparte));
  comparto.addEventListener('change', () => conCarga(comparto, async () => {
    await api('/hogar/comparto', { metodo: 'PUT', datos: { comparte: comparto.value } });
    aviso('Guardado.');
    router();
  }));

  return h('div', {},
    titulo(`🏡 ${hogar.nombre}`),
    h('section', { class: 'tarjeta' },
      h('h2', {}, 'Invitar a alguien'),
      h('p', {}, 'Comparte este código. La otra persona entra en Más → Hogar → "Unirme".'),
      h('p', { class: 'codigo' }, hogar.codigo),
      h('div', { class: 'acciones' },
        h('button', { type: 'button', class: 'boton boton-pequeno', onclick: () => navigator.clipboard?.writeText(hogar.codigo).then(() => aviso('Código copiado.')) }, 'Copiar'),
        h('button', {
          type: 'button', class: 'boton boton-pequeno',
          onclick: (e) => conCarga(e.currentTarget, async () => {
            if (!confirm('¿Cambiar el código? El anterior deja de servir (quienes ya están en el hogar siguen).')) return;
            await api('/hogar/codigo', { metodo: 'POST' });
            router();
          }),
        }, 'Cambiar código'))),
    h('section', { class: 'tarjeta' }, h('h2', {}, 'Lo que yo comparto'), comparto),
    h('h2', {}, 'Personas'),
    h('div', { class: 'lista tarjeta' }, hogar.miembros.map((m) => h(m.soy_yo ? 'div' : 'a', { href: m.soy_yo ? null : `#/hogar/ver/${m.id}`, class: 'item' },
      h('div', { class: 'item-principal' },
        h('strong', {}, m.usuario, m.soy_yo ? ' (tú)' : ''),
        h('small', {}, m.comparte === 'todo' ? 'Comparte todo' : 'Comparte solo el resumen')),
      m.soy_yo ? null : h('span', { class: 'sutil' }, 'Ver ›')))),
    explicacion,
    h('button', {
      type: 'button', class: 'boton boton-peligro boton-ancho',
      onclick: (e) => conCarga(e.currentTarget, async () => {
        if (!confirm(`¿Salir de "${hogar.nombre}"? Dejarán de ver tus cuentas y tú las de ellos.`)) return;
        await api('/hogar/salir', { metodo: 'POST' });
        aviso('Saliste del hogar.');
        router();
      }),
    }, 'Salir del hogar'));
}

/** Las cuentas de otra persona del hogar, solo para mirar. */
async function vistaVerHogar(params, id) {
  const hogar = await api('/hogar');
  const persona = hogar?.miembros.find((m) => String(m.id) === id);
  if (!persona) throw new Error('Esa persona no está en tu hogar.');
  const mes = params.get('mes') || mesActual();
  const d = await api(`/inicio?de=${id}`);
  const movs = d.solo_resumen ? null : await api(`/movimientos?de=${id}&mes=${mes}`);
  return h('div', {},
    titulo(`Cuentas de ${persona.usuario}`),
    h('p', { class: 'estado ok' }, '👀 Solo puedes mirar: no puedes cambiar nada de otra persona.'),
    bloqueCifras(d.cifras, { cuadrar: false }),
    d.tarjeta ? tarjetaCredito(d.tarjeta) : null,
    h('h2', {}, 'Bolsillos'),
    h('div', { class: 'grilla-bolsillos' }, d.bolsillos.map((b) => fichaBolsillo(b))),
    d.solo_resumen ? h('p', { class: 'sutil' }, `${persona.usuario} comparte solo su resumen.`) : [
      d.deudas.length ? [h('h2', {}, 'Deudas'), h('div', { class: 'lista tarjeta' }, d.deudas.map((x) => itemDeuda(x, { soloLectura: true })))] : null,
      h('h2', {}, 'Movimientos'),
      selectorMes(mes, (nuevo) => { location.hash = `#/hogar/ver/${id}?mes=${nuevo}`; }),
      movs.length
        ? h('div', { class: 'lista tarjeta' }, movs.map((m) => itemMovimiento(m, { soloLectura: true })))
        : h('p', { class: 'vacio' }, 'No hay movimientos este mes.'),
    ]);
}

// ---------------------------------------------------------------------------
// Resumen del mes
// ---------------------------------------------------------------------------
async function vistaResumen(params) {
  const mes = params.get('mes') || mesActual();
  const r = await api(`/resumen?mes=${mes}`);

  const barras = (lista, etiqueta) => {
    const max = Math.max(1, ...lista.map((x) => x.total));
    return h('div', { class: 'tarjeta barras' }, lista.map((x) => h('div', { class: 'fila-barra' },
      h('span', {}, etiqueta(x)), barraProgreso(x.total / max), h('strong', {}, pesos(x.total)))));
  };

  return h('div', {},
    titulo('Resumen del mes'),
    selectorMes(mes, (nuevo) => { location.hash = `#/resumen?mes=${nuevo}`; }),
    h('div', { class: 'totales' },
      h('div', {}, h('small', { class: 'sutil' }, 'Sueldo recibido'), h('strong', {}, pesos(r.sueldo))),
      h('div', {}, h('small', { class: 'sutil' }, 'Gastos'), h('strong', {}, pesos(r.total_gastos))),
      h('div', {}, h('small', { class: 'sutil' }, 'Ingresos extra'), h('strong', {}, pesos(r.total_ingresos))),
      h('div', {}, h('small', { class: 'sutil' }, 'Abonos a deudas'), h('strong', {}, pesos(r.total_abonos))),
      r.total_prestamos ? h('div', {}, h('small', { class: 'sutil' }, 'Préstamos'), h('strong', {}, pesos(r.total_prestamos))) : null,
      r.total_devoluciones ? h('div', {}, h('small', { class: 'sutil' }, 'Me devolvieron'), h('strong', {}, pesos(r.total_devoluciones))) : null),

    h('h2', {}, 'Al cierre del mes'),
    bloqueCifras(r.cifras, { cuadrar: false }),

    h('h2', {}, 'Gastos por concepto'),
    r.por_concepto.length ? barras(r.por_concepto, (x) => conEmoji(x.concepto, x.emoji)) : h('p', { class: 'vacio' }, 'Sin gastos este mes.'),

    h('h2', {}, 'Por bolsillo'),
    h('div', { class: 'tabla-contenedor tarjeta' },
      h('table', { class: 'tabla' },
        h('thead', {}, h('tr', {},
          h('th', {}, 'Bolsillo'), h('th', {}, 'Entró'), h('th', {}, 'Salió'),
          h('th', {}, 'Transf. +/−'), h('th', {}, 'Saldo al cierre'))),
        h('tbody', {}, r.bolsillos.map((b) => h('tr', {},
          h('td', {}, conEmoji(b.nombre, b.emoji)),
          h('td', {}, pesos(b.repartido + b.entradas + b.tarjeta_entra)),
          h('td', {}, pesos(b.gastos + b.pagos)),
          h('td', { class: b.transf_entra - b.transf_sale < 0 ? 'negativo' : '' }, pesos(b.transf_entra - b.transf_sale)),
          h('td', { class: b.saldo_fin < 0 ? 'negativo' : '' }, h('strong', {}, pesos(b.saldo_fin)))))))),

    h('h2', {}, 'Gastos por medio de pago'),
    r.por_medio.length ? barras(r.por_medio, (x) => x.medio) : h('p', { class: 'vacio' }, 'Sin gastos este mes.'),

    r.tarjeta ? [h('h2', {}, 'Tarjeta al cierre del mes'), tarjetaCredito(r.tarjeta)] : null,
    r.deudas.length ? [h('h2', {}, 'Deudas al cierre del mes'), h('div', { class: 'lista tarjeta' }, r.deudas.map((d) => itemDeuda(d)))] : null);
}

/** Bloque "Zona de peligro" con el botón para borrar todos los datos. */
function zonaPeligro() {
  return h('section', { class: 'tarjeta zona-peligro' },
    h('h2', {}, 'Empezar de cero'),
    h('p', {}, 'Borra todas las quincenas, movimientos y transferencias. Todos los bolsillos quedan en $ 0. ',
      'Se conservan los bolsillos y tu usuario. No se puede deshacer.'),
    h('button', {
      type: 'button', class: 'boton boton-peligro',
      onclick: (e) => conCarga(e.currentTarget, async () => {
        const escrito = prompt('Esto borra TODOS los datos y no se puede deshacer.\n\nEscribe BORRAR para confirmar:');
        if (escrito === null) return;
        if (escrito.trim() !== 'BORRAR') { aviso('No se borró nada: tenías que escribir BORRAR.', 'error'); return; }
        const { borrados } = await api('/reiniciar', { metodo: 'POST', datos: { confirmacion: 'BORRAR' } });
        aviso(`Listo: se borraron ${borrados.quincenas} quincenas, ${borrados.movimientos} movimientos y ${borrados.transferencias} transferencias.`);
        location.hash = '#/';
      }),
    }, 'Borrar todos los datos'));
}

async function vistaMas() {
  const enlaces = [
    ['#/resumen', '📊 Resumen del mes'],
    ['#/deudas', '🤝 Deudas'],
    ['#/transferencia/nueva', '↔️ Transferir entre bolsillos'],
    ['#/transferencias', 'Ver transferencias'],
    ['#/bolsillos', '👛 Bolsillos'],
    ['#/conceptos', '🏷️ Conceptos'],
    ['#/hogar', '🏡 Hogar'],
    ['#/personalizar', '🎨 Personalizar'],
    ['#/cuenta', '👤 Mi cuenta e invitaciones'],
    ...(yo?.es_admin ? [['#/admin', '🛡️ Admin']] : []),
  ];
  return h('div', {},
    titulo('Más'),
    h('div', { class: 'lista tarjeta' }, enlaces.map(([href, texto]) => h('a', { href, class: 'item' }, h('strong', {}, texto), h('span', { class: 'sutil' }, '›')))),
    h('button', { type: 'button', class: 'boton boton-ancho', onclick: salir }, 'Cerrar sesión'));
}

async function salir() {
  await api('/logout', { metodo: 'POST' }).catch(() => {});
  ponerYo(null);
  location.hash = '#/login';
}
document.getElementById('salir-escritorio').addEventListener('click', salir);

// ===========================================================================
// ROUTER: decide qué pantalla mostrar según la dirección (#/...)
// ===========================================================================
const RUTAS = [
  [/^\/login$/, vistaLogin, null],
  [/^\/registro$/, vistaRegistro, null],
  [/^\/recuperar$/, vistaRecuperar, null],
  [/^\/cambiar-contrasena$/, vistaCambiarContrasena, 'cuenta'],
  [/^\/cuenta$/, vistaCuenta, 'cuenta'],
  [/^\/admin$/, vistaAdmin, 'admin'],
  [/^\/$/, vistaInicio, 'inicio'],
  [/^\/movimientos$/, vistaMovimientos, 'movimientos'],
  [/^\/movimiento\/nuevo$/, (p) => vistaMovimiento(p), null],
  [/^\/movimiento\/(\d+)$/, (p, id) => vistaMovimiento(p, id), 'movimientos'],
  [/^\/quincenas$/, vistaQuincenas, 'quincenas'],
  [/^\/quincena\/nueva$/, (p) => vistaQuincena(p), 'quincenas'],
  [/^\/quincena\/(\d+)$/, (p, id) => vistaQuincena(p, id), 'quincenas'],
  [/^\/transferencias$/, vistaTransferencias, 'transferencias'],
  [/^\/transferencia\/nueva$/, vistaNuevaTransferencia, 'transferencias'],
  [/^\/bolsillos$/, vistaBolsillos, 'bolsillos'],
  [/^\/resumen$/, vistaResumen, 'resumen'],
  [/^\/deudas$/, vistaDeudas, 'deudas'],
  [/^\/deuda\/(\d+)$/, vistaDeuda, 'deudas'],
  [/^\/conceptos$/, vistaConceptos, 'mas'],
  [/^\/hogar$/, vistaHogar, 'mas'],
  [/^\/hogar\/ver\/(\d+)$/, vistaVerHogar, 'mas'],
  [/^\/personalizar$/, vistaPersonalizar, 'mas'],
  [/^\/mas$/, vistaMas, 'mas'],
];

let turno = 0;
async function router() {
  const [ruta, query = ''] = (location.hash.slice(1) || '/').split('?');
  const params = new URLSearchParams(query);
  const encontrada = RUTAS.find(([re]) => re.test(ruta));
  if (!encontrada) { location.hash = '#/'; return; }
  const [re, fn, menu] = encontrada;
  const publica = [vistaLogin, vistaRegistro, vistaRecuperar].includes(fn);
  document.body.classList.toggle('sin-sesion', publica);
  // Averigua quién inició sesión (una vez); si no hay sesión, api() lleva al login
  if (!publica && !yo) {
    try { ponerYo(await api('/yo')); } catch { return; }
  }
  if (yo?.debe_cambiar && fn !== vistaCambiarContrasena) { location.hash = '#/cambiar-contrasena'; return; }

  // Marca la pestaña activa del menú
  document.querySelectorAll('[data-ruta]').forEach((a) => a.classList.toggle('activo', a.dataset.ruta === menu));

  const miTurno = ++turno; // si el usuario cambia de pantalla rápido, ignora la respuesta vieja
  vista.replaceChildren(h('p', { class: 'cargando' }, 'Cargando…'));
  try {
    const contenido = await fn(params, ...(ruta.match(re).slice(1)));
    if (miTurno !== turno) return;
    vista.replaceChildren(contenido);
    window.scrollTo(0, 0);
    const foco = vista.querySelector('[autofocus]');
    if (foco && matchMedia('(min-width: 768px)').matches) foco.focus();
  } catch (e) {
    if (miTurno !== turno) return;
    vista.replaceChildren(h('div', { class: 'tarjeta error' }, h('p', {}, e.message), h('a', { href: '#/', class: 'boton' }, 'Volver al inicio')));
  }
}

window.addEventListener('hashchange', router);
router();
