// Las pantallas de la app.
//
// Es una "SPA" (aplicación de una sola página): el navegador carga index.html una vez,
// y al cambiar la parte de la dirección después de "#" (ej. #/movimientos) este archivo
// dibuja la pantalla que corresponde, pidiéndole los datos al servidor.
import {
  api, pesos, leerPesos, fechaCorta, nombreMes, nombreQuincena, hoy, mesActual, moverMes, NOMBRE_TIPO,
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

function itemMovimiento(m) {
  const signo = m.tipo === 'ingreso' ? '+' : '−';
  return h('a', { href: `#/movimiento/${m.id}`, class: 'item' },
    h('div', { class: 'item-principal' },
      h('strong', {}, m.descripcion || NOMBRE_TIPO[m.tipo]),
      h('small', {}, `${conEmoji(m.bolsillo, m.bolsillo_emoji)} · ${m.medio} · ${fechaCorta(m.fecha)}`)),
    h('span', { class: m.tipo === 'ingreso' ? 'monto positivo' : 'monto' }, `${signo} ${pesos(m.valor)}`),
    m.tipo === 'pago_tarjeta' ? h('span', { class: 'etiqueta-tipo' }, 'Pago tarjeta') : null);
}

// ===========================================================================
// PANTALLAS
// ===========================================================================

async function vistaLogin() {
  document.body.classList.add('sin-sesion');
  const usuario = h('input', { name: 'usuario', autocomplete: 'username', required: true, autofocus: true });
  const contrasena = h('input', { name: 'contrasena', type: 'password', autocomplete: 'current-password', required: true });
  const boton = h('button', { type: 'submit', class: 'boton boton-primario boton-ancho' }, 'Entrar');
  const form = h('form', {
    class: 'tarjeta login',
    onsubmit: (e) => {
      e.preventDefault();
      conCarga(boton, async () => {
        await api('/login', { metodo: 'POST', datos: { usuario: usuario.value, contrasena: contrasena.value } });
        document.body.classList.remove('sin-sesion');
        location.hash = '#/';
      });
    },
  },
  h('h1', {}, 'Mis Gastos'),
  h('p', { class: 'sutil' }, 'Bolsillos y quincenas'),
  campo('Usuario', usuario),
  campo('Contraseña', contrasena),
  boton);
  return form;
}

async function vistaInicio() {
  const d = await api('/inicio');
  const t = d.tarjeta;

  const estadoTarjeta = t.deuda <= 0
    ? h('p', { class: 'estado ok' }, t.deuda < 0 ? `Saldo a favor en la tarjeta: ${pesos(-t.deuda)}` : 'No debes nada en la tarjeta.')
    : t.diferencia >= 0
      ? h('p', { class: 'estado ok' }, `Te alcanza para pagarla. Te sobran ${pesos(t.diferencia)}.`)
      : h('p', { class: 'estado alerta' }, `Te faltan ${pesos(-t.diferencia)} para cubrir la deuda.`);

  return h('div', {},
    titulo('Inicio'),
    d.ultima_quincena ? null : h('div', { class: 'tarjeta bienvenida' },
      h('h2', {}, '¡Bienvenido!'),
      h('p', {}, 'Empieza registrando tu primera quincena: escribe el sueldo y cuánto va a cada bolsillo.'),
      h('a', { href: '#/quincena/nueva', class: 'boton boton-primario' }, 'Registrar quincena')),

    h('section', { class: 'resumen-superior' },
      h('div', { class: 'tarjeta destacada' },
        h('span', { class: 'sutil' }, 'Total en bolsillos'),
        h('span', { class: `cifra-grande ${d.total < 0 ? 'negativo' : ''}` }, pesos(d.total)),
        d.ultima_quincena ? h('small', { class: 'sutil' }, `Última: ${nombreQuincena(d.ultima_quincena.fecha)}`) : null),
      h('div', { class: 'tarjeta' },
        h('span', { class: 'sutil' }, 'Tarjeta de crédito'),
        h('div', { class: 'fila-dato' }, h('span', {}, 'Debes'), h('strong', {}, pesos(Math.max(t.deuda, 0)))),
        h('div', { class: 'fila-dato' }, h('span', {}, 'Apartado'), h('strong', {}, pesos(t.apartado))),
        estadoTarjeta)),

    h('div', { class: 'acciones' },
      h('a', { href: '#/quincena/nueva', class: 'boton' }, 'Nueva quincena'),
      h('a', { href: '#/transferencia/nueva', class: 'boton' }, 'Transferir'),
      h('a', { href: '#/movimiento/nuevo?tipo=pago_tarjeta', class: 'boton' }, 'Pagar tarjeta')),

    h('h2', {}, 'Bolsillos'),
    h('div', { class: 'grilla-bolsillos' },
      d.bolsillos.map((b) => h('a', { href: `#/movimientos?bolsillo=${b.id}&mes=${mesActual()}`, class: `bolsillo ${b.activo ? '' : 'inactivo'}` },
        b.emoji ? h('span', { class: 'emoji-bolsillo', 'aria-hidden': 'true' }, b.emoji) : null,
        h('span', { class: 'nombre' }, b.nombre),
        h('span', { class: claseMonto(b.saldo) }, pesos(b.saldo))))),

    h('div', { class: 'titulo-seccion' }, h('h2', {}, 'Últimos movimientos'), h('a', { href: '#/movimientos' }, 'Ver todos')),
    d.ultimos_movimientos.length
      ? h('div', { class: 'lista tarjeta' }, d.ultimos_movimientos.map(itemMovimiento))
      : h('p', { class: 'sutil' }, 'Todavía no hay movimientos.'));
}

async function vistaMovimiento(params, idEditar) {
  const [bolsillos, { medios }, mov] = await Promise.all([
    api('/bolsillos'), api('/opciones'), idEditar ? api(`/movimientos/${idEditar}`) : null,
  ]);

  const tipoInicial = mov?.tipo || params.get('tipo') || 'gasto';
  const tarjeta = bolsillos.find((b) => b.es_tarjeta);

  const valor = campoPesos({ name: 'valor', required: true, class: 'input-grande', placeholder: '0', value: mov?.valor, autofocus: !mov });
  const bolsillo = h('select', { name: 'bolsillo', required: true });
  const medio = h('select', { name: 'medio', required: true });
  const fecha = h('input', { type: 'date', name: 'fecha', required: true, value: mov?.fecha || hoy() });
  const descripcion = h('input', { name: 'descripcion', maxlength: 200, placeholder: 'Ej: Mercado D1', value: mov?.descripcion || '' });
  const radios = ['gasto', 'ingreso', 'pago_tarjeta'].map((t) => h('input', {
    type: 'radio', name: 'tipo', value: t, checked: t === tipoInicial, onchange: () => actualizar(true),
  }));

  function actualizar(cambioTipo) {
    const tipo = radios.find((r) => r.checked).value;
    const visibles = bolsillos.filter((b) => b.activo || b.id === mov?.bolsillo_id);
    const bolsilloSel = cambioTipo && tipo === 'pago_tarjeta' && tarjeta ? tarjeta.id
      : bolsillo.value || mov?.bolsillo_id || params.get('bolsillo') || '';
    bolsillo.replaceChildren(...opcionesSelect(
      visibles.map((b) => ({ valor: b.id, texto: `${conEmoji(b.nombre, b.emoji)} (${pesos(b.saldo)})` })), bolsilloSel, { vacio: 'Elige un bolsillo' }));
    const mediosValidos = tipo === 'pago_tarjeta' ? medios.filter((m) => m !== 'Tarjeta') : medios;
    const medioSel = mediosValidos.includes(medio.value) ? medio.value
      : (mov?.medio && mediosValidos.includes(mov.medio) ? mov.medio : mediosValidos[0]);
    medio.replaceChildren(...opcionesSelect(mediosValidos.map((m) => ({ valor: m, texto: m })), medioSel));
    ayudaTipo.textContent = {
      gasto: 'Sale plata del bolsillo. Si pagas con Tarjeta, también sube la deuda de la tarjeta.',
      ingreso: 'Entra plata extra al bolsillo (fuera del sueldo).',
      pago_tarjeta: 'Sale plata del bolsillo (normalmente "Tarjeta") y baja la deuda de la tarjeta.',
    }[tipo];
  }
  const ayudaTipo = h('small', { class: 'ayuda' });

  const datos = () => ({
    tipo: radios.find((r) => r.checked).value,
    valor: leerPesos(valor.value),
    bolsillo_id: Number(bolsillo.value),
    medio: medio.value,
    fecha: fecha.value,
    descripcion: descripcion.value,
  });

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
        location.hash = '#/';
      }
    }
  }
  if (otro) otro.addEventListener('click', () => { if (form.reportValidity()) conCarga(otro, () => enviar(true)); });

  const form = h('form', { class: 'tarjeta formulario', onsubmit: (e) => { e.preventDefault(); conCarga(guardar, () => enviar(false)); } },
    h('fieldset', { class: 'segmentado' }, h('legend', {}, 'Tipo'),
      radios.map((r) => h('label', {}, r, h('span', {}, NOMBRE_TIPO[r.value])))),
    ayudaTipo,
    campo('Valor', valor),
    campo('Bolsillo', bolsillo),
    campo('Medio de pago', medio),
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

  // Si llegas desde "Pagar tarjeta", preselecciona el bolsillo Tarjeta
  actualizar(!mov && tipoInicial === 'pago_tarjeta');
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
        h('div', { class: 'lista tarjeta' }, lista.map(itemMovimiento))))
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

async function vistaBolsillos() {
  const bolsillos = await api('/bolsillos');
  const recargar = () => router();

  // --- Formulario para agregar un bolsillo (con su emoji) ---
  let emojiNuevo = null;
  const nuevo = h('input', { required: true, maxlength: 40, placeholder: 'Nombre del bolsillo' });
  const agregar = h('button', { type: 'submit', class: 'boton boton-primario' }, 'Agregar');
  const botonEmojiNuevo = h('button', { type: 'button', class: 'boton-emoji', 'aria-label': 'Elegir emoji del bolsillo nuevo' }, '😀');
  const panelNuevo = h('div', { class: 'panel-emoji', hidden: true });
  panelNuevo.append(selectorEmoji((e) => {
    emojiNuevo = e;
    botonEmojiNuevo.textContent = e || '😀';
    panelNuevo.hidden = true;
  }));
  botonEmojiNuevo.addEventListener('click', () => { panelNuevo.hidden = !panelNuevo.hidden; });

  /** Botón con el emoji del bolsillo; al tocarlo abre el selector debajo. */
  function editorEmoji(b) {
    const panel = h('div', { class: 'panel-emoji', hidden: true });
    panel.append(selectorEmoji((e) => conCarga(boton, async () => {
      await api(`/bolsillos/${b.id}`, { metodo: 'PUT', datos: { emoji: e } });
      aviso(e ? `Emoji de "${b.nombre}" cambiado a ${e}` : `"${b.nombre}" quedó sin emoji.`);
      recargar();
    })));
    const boton = h('button', {
      type: 'button', class: 'boton-emoji', 'aria-label': `Cambiar emoji de ${b.nombre}`,
      onclick: () => { panel.hidden = !panel.hidden; },
    }, b.emoji || '＋');
    return { boton, panel };
  }

  return h('div', {},
    titulo('Bolsillos'),
    h('form', {
      class: 'tarjeta',
      onsubmit: (e) => {
        e.preventDefault();
        conCarga(agregar, async () => {
          await api('/bolsillos', { metodo: 'POST', datos: { nombre: nuevo.value, emoji: emojiNuevo } });
          aviso('Bolsillo agregado.');
          recargar();
        });
      },
    }, h('div', { class: 'fila-form' }, botonEmojiNuevo, nuevo, agregar), panelNuevo),
    h('p', { class: 'sutil' }, 'Toca el emoji para cambiarlo. Ocultar un bolsillo no borra su historial: deja de aparecer en los formularios.'),
    h('div', { class: 'lista tarjeta' }, bolsillos.map((b, i) => {
      const { boton, panel } = editorEmoji(b);
      return h('div', { class: `item ${b.activo ? '' : 'inactivo'}` },
      boton,
      h('div', { class: 'item-principal' },
        h('strong', {}, b.nombre),
        h('small', {}, b.activo ? `Saldo ${pesos(b.saldo)}` : `Oculto · saldo ${pesos(b.saldo)}`)),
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
            await api(`/bolsillos/${b.id}`, { metodo: 'PUT', datos: { nombre } });
            aviso('Bolsillo renombrado.');
            recargar();
          }),
        }, 'Renombrar'),
        h('button', {
          type: 'button', class: 'boton boton-pequeno',
          onclick: (e) => conCarga(e.currentTarget, async () => {
            if (b.activo && b.saldo !== 0 && !confirm(`"${b.nombre}" todavía tiene ${pesos(b.saldo)}. ¿Ocultarlo igual?`)) return;
            await api(`/bolsillos/${b.id}`, { metodo: 'PUT', datos: { activo: !b.activo } });
            recargar();
          }),
        }, b.activo ? 'Ocultar' : 'Mostrar')),
      panel);
    })),
    zonaPeligro());
}

async function vistaResumen(params) {
  const mes = params.get('mes') || mesActual();
  const r = await api(`/resumen?mes=${mes}`);
  const maxMedio = Math.max(1, ...r.por_medio.map((m) => m.total));

  const barra = (valor) => {
    const relleno = h('span', { class: 'relleno' });
    relleno.style.width = `${(valor / maxMedio) * 100}%`;
    return h('span', { class: 'barra' }, relleno);
  };

  return h('div', {},
    titulo('Resumen del mes'),
    selectorMes(mes, (nuevo) => { location.hash = `#/resumen?mes=${nuevo}`; }),
    h('div', { class: 'totales' },
      h('div', {}, h('small', { class: 'sutil' }, 'Sueldo recibido'), h('strong', {}, pesos(r.sueldo))),
      h('div', {}, h('small', { class: 'sutil' }, 'Gastos'), h('strong', {}, pesos(r.total_gastos))),
      h('div', {}, h('small', { class: 'sutil' }, 'Ingresos extra'), h('strong', {}, pesos(r.total_ingresos))),
      h('div', {}, h('small', { class: 'sutil' }, 'Pagos a la tarjeta'), h('strong', {}, pesos(r.total_pagos_tarjeta)))),

    h('h2', {}, 'Por bolsillo'),
    h('div', { class: 'tabla-contenedor tarjeta' },
      h('table', { class: 'tabla' },
        h('thead', {}, h('tr', {},
          h('th', {}, 'Bolsillo'), h('th', {}, 'Repartido'), h('th', {}, 'Gastado'),
          h('th', {}, 'Transf. +/−'), h('th', {}, 'Saldo al cierre'))),
        h('tbody', {}, r.bolsillos.map((b) => h('tr', {},
          h('td', {}, conEmoji(b.nombre, b.emoji)),
          h('td', {}, pesos(b.repartido + b.ingresos)),
          h('td', {}, pesos(b.gastos + b.pagos_tarjeta)),
          h('td', { class: b.transf_entra - b.transf_sale < 0 ? 'negativo' : '' }, pesos(b.transf_entra - b.transf_sale)),
          h('td', { class: b.saldo_fin < 0 ? 'negativo' : '' }, h('strong', {}, pesos(b.saldo_fin)))))))),

    h('h2', {}, 'Gastos por medio de pago'),
    r.por_medio.length
      ? h('div', { class: 'tarjeta barras' }, r.por_medio.map((m) => h('div', { class: 'fila-barra' },
        h('span', {}, m.medio), barra(m.total), h('strong', {}, pesos(m.total)))))
      : h('p', { class: 'vacio' }, 'Sin gastos este mes.'),

    h('h2', {}, 'Tarjeta al cierre del mes'),
    h('div', { class: 'tarjeta' },
      h('div', { class: 'fila-dato' }, h('span', {}, 'Deuda'), h('strong', {}, pesos(r.tarjeta.deuda))),
      h('div', { class: 'fila-dato' }, h('span', {}, 'Apartado en bolsillo Tarjeta'), h('strong', {}, pesos(r.tarjeta.apartado)))));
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
    ['#/resumen', 'Resumen del mes'],
    ['#/transferencia/nueva', 'Transferir entre bolsillos'],
    ['#/transferencias', 'Ver transferencias'],
    ['#/bolsillos', 'Bolsillos'],
    ['#/movimiento/nuevo?tipo=pago_tarjeta', 'Pagar la tarjeta'],
  ];
  return h('div', {},
    titulo('Más'),
    h('div', { class: 'lista tarjeta' }, enlaces.map(([href, texto]) => h('a', { href, class: 'item' }, h('strong', {}, texto), h('span', { class: 'sutil' }, '›')))),
    h('button', { type: 'button', class: 'boton boton-ancho', onclick: salir }, 'Cerrar sesión'),
    zonaPeligro());
}

async function salir() {
  await api('/logout', { metodo: 'POST' }).catch(() => {});
  location.hash = '#/login';
}
document.getElementById('salir-escritorio').addEventListener('click', salir);

// ===========================================================================
// ROUTER: decide qué pantalla mostrar según la dirección (#/...)
// ===========================================================================
const RUTAS = [
  [/^\/login$/, vistaLogin, null],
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
  [/^\/mas$/, vistaMas, 'mas'],
];

let turno = 0;
async function router() {
  const [ruta, query = ''] = (location.hash.slice(1) || '/').split('?');
  const params = new URLSearchParams(query);
  const encontrada = RUTAS.find(([re]) => re.test(ruta));
  if (!encontrada) { location.hash = '#/'; return; }
  const [re, fn, menu] = encontrada;
  if (fn !== vistaLogin) document.body.classList.remove('sin-sesion');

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
