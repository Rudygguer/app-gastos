// Pruebas automáticas de la API.  Se corren con:  npm test
//
// Cada archivo de prueba arranca la app con una base de datos PostgreSQL en memoria
// (PGlite: no toca tus datos ni Supabase), hace peticiones como lo haría el navegador
// y revisa que todo dé lo esperado.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { abrirDB } from '../src/db.js';
import { crearApp } from '../src/app.js';
import { crearUsuario } from '../src/auth.js';
import { MEDIO_DEBITO, MEDIO_TARJETA, MEDIO_DEUDOR } from '../src/db.js';

let servidor;
let base;
let db;

/** Un "navegador" de prueba: guarda su propia cookie de sesión. */
function cliente() {
  let cookie = '';
  const pedir = async (ruta, { metodo = 'GET', datos } = {}) => {
    const res = await fetch(base + ruta, {
      method: metodo,
      headers: { 'Content-Type': 'application/json', cookie },
      body: datos === undefined ? undefined : JSON.stringify(datos),
    });
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';')[0];
    return { status: res.status, json: await res.json() };
  };
  pedir.cookie = () => cookie;
  pedir.ponerCookie = (c) => { cookie = c; };
  return pedir;
}

const admin = cliente();
const ana = cliente();     // usuaria invitada por admin
let codigoRecuperacionAna;

const idDe = async (c, nombre) => (await c('/api/bolsillos')).json.find((b) => b.nombre === nombre).id;
const saldoDe = async (c, nombre) => (await c('/api/bolsillos')).json.find((b) => b.nombre === nombre).saldo;

before(async () => {
  db = await abrirDB({ memoria: true });
  await crearUsuario(db, { usuario: 'jefa', contrasena: 'clave-segura-de-admin', esAdmin: true });
  servidor = crearApp(db).listen(0);
  await new Promise((r) => servidor.once('listening', r));
  base = `http://localhost:${servidor.address().port}`;
});
after(async () => {
  servidor.close();
  await db.cerrar();
});

// ===================== Sesión =====================
test('sin sesión no se puede ver nada', async () => {
  assert.equal((await cliente()('/api/inicio')).status, 401);
});

test('contraseña incorrecta no entra', async () => {
  const r = await admin('/api/login', { metodo: 'POST', datos: { usuario: 'jefa', contrasena: 'mala' } });
  assert.equal(r.status, 401);
});

test('login correcto (el usuario no distingue mayúsculas)', async () => {
  const r = await admin('/api/login', { metodo: 'POST', datos: { usuario: 'JEFA', contrasena: 'clave-segura-de-admin' } });
  assert.equal(r.status, 200);
  assert.equal(r.json.es_admin, true);
  assert.ok(admin.cookie().startsWith('sesion='));
});

test('un usuario nuevo empieza sin bolsillos y puede crear los sugeridos', async () => {
  assert.equal((await admin('/api/inicio')).json.sin_bolsillos, true);
  const r = await admin('/api/bolsillos/sugeridos', { metodo: 'POST' });
  assert.equal(r.status, 201);
  assert.equal(r.json.length, 9);
  assert.deepEqual(r.json.filter((b) => b.se_entrega).map((b) => b.nombre).sort(), ['Nequi', 'Transporte']);
  assert.equal(r.json.find((b) => b.es_tarjeta).tipo, 'deuda');
  assert.equal(r.json.filter((b) => b.es_tarjeta).length, 1);
  assert.equal((await admin('/api/bolsillos/sugeridos', { metodo: 'POST' })).status, 400);
});

// ===================== Quincenas, movimientos, saldos =====================
test('una quincena que no cuadra se rechaza', async () => {
  const r = await admin('/api/quincenas', {
    metodo: 'POST',
    datos: { fecha: '2026-01-01', sueldo: 1000, repartos: [{ bolsillo_id: await idDe(admin, 'Apartamento'), monto: 900 }] },
  });
  assert.equal(r.status, 400);
  assert.match(r.json.error, /Faltan \$100/);
});

test('la quincena solo puede ser día 1 o 15', async () => {
  const r = await admin('/api/quincenas', { metodo: 'POST', datos: { fecha: '2026-01-10', sueldo: 0, repartos: [] } });
  assert.equal(r.status, 400);
});

test('quincena que cuadra reparte la plata en los bolsillos', async () => {
  const r = await admin('/api/quincenas', {
    metodo: 'POST',
    datos: {
      fecha: '2026-01-01',
      sueldo: 1_000_000,
      repartos: [
        { bolsillo_id: await idDe(admin, 'Apartamento'), monto: 400_000 },
        { bolsillo_id: await idDe(admin, 'Gastos fijos'), monto: 200_000 },
        { bolsillo_id: await idDe(admin, 'Emergencia'), monto: 100_000 },
        { bolsillo_id: await idDe(admin, 'Tarjeta de crédito'), monto: 300_000 },
      ],
    },
  });
  assert.equal(r.status, 201);
  assert.equal(await saldoDe(admin, 'Apartamento'), 400_000);
  assert.equal(await saldoDe(admin, 'Tarjeta de crédito'), 300_000);
});

test('no se puede repetir la fecha de una quincena', async () => {
  const r = await admin('/api/quincenas', { metodo: 'POST', datos: { fecha: '2026-01-01', sueldo: 0, repartos: [] } });
  assert.equal(r.status, 409);
});

test('un gasto con tarjeta pasa la plata al bolsillo de la tarjeta y sube la deuda', async () => {
  const r = await admin('/api/movimientos', {
    metodo: 'POST',
    datos: { fecha: '2026-01-05', tipo: 'gasto', bolsillo_id: await idDe(admin, 'Gastos fijos'), medio: MEDIO_TARJETA, valor: 50_000, descripcion: 'HBO' },
  });
  assert.equal(r.status, 201);
  assert.equal(r.json.bolsillo_emoji, '📅');
  assert.equal(await saldoDe(admin, 'Gastos fijos'), 150_000);
  const inicio = (await admin('/api/inicio')).json;
  assert.equal(inicio.tarjeta.deuda, 50_000);
  assert.equal(inicio.tarjeta.apartado, 350_000, 'la plata pasó al bolsillo de la tarjeta');
  assert.equal(inicio.cifras.real, 1_000_000, 'la plata real no cambia: sigue en el banco');
});

test('un gasto en efectivo no toca la deuda de la tarjeta', async () => {
  await admin('/api/movimientos', {
    metodo: 'POST',
    datos: { fecha: '2026-01-06', tipo: 'gasto', bolsillo_id: await idDe(admin, 'Apartamento'), medio: MEDIO_DEBITO, valor: 30_000 },
  });
  assert.equal(await saldoDe(admin, 'Apartamento'), 370_000);
  assert.equal((await admin('/api/inicio')).json.tarjeta.deuda, 50_000);
});

test('pagar la tarjeta (abono) baja la deuda y el bolsillo de la tarjeta', async () => {
  const tarjetaId = (await admin('/api/inicio')).json.tarjeta.id;
  const r = await admin('/api/movimientos', {
    metodo: 'POST', datos: { fecha: '2026-01-15', tipo: 'abono', deuda_id: tarjetaId, valor: 50_000 },
  });
  assert.equal(r.status, 201);
  assert.equal(r.json.bolsillo, 'Tarjeta de crédito', 'sale por defecto del bolsillo de la tarjeta');
  const t = (await admin('/api/inicio')).json.tarjeta;
  assert.equal(t.deuda, 0);
  assert.equal(t.apartado, 300_000);
});

test('un abono sin deuda se rechaza', async () => {
  const r = await admin('/api/movimientos', { metodo: 'POST', datos: { fecha: '2026-01-15', tipo: 'abono', valor: 1 } });
  assert.equal(r.status, 400);
});

test('transferir mueve plata entre bolsillos sin cambiar el total', async () => {
  const totalAntes = (await admin('/api/inicio')).json.cifras.real;
  const r = await admin('/api/transferencias', {
    metodo: 'POST',
    datos: { fecha: '2026-01-20', origen_id: await idDe(admin, 'Emergencia'), destino_id: await idDe(admin, 'Apartamento'), monto: 40_000 },
  });
  assert.equal(r.status, 201);
  assert.equal(await saldoDe(admin, 'Emergencia'), 60_000);
  assert.equal(await saldoDe(admin, 'Apartamento'), 410_000);
  assert.equal((await admin('/api/inicio')).json.cifras.real, totalAntes);
});

test('lo que sobra pasa a la siguiente quincena (saldo acumulado)', async () => {
  await admin('/api/quincenas', {
    metodo: 'POST',
    datos: { fecha: '2026-01-15', sueldo: 100_000, repartos: [{ bolsillo_id: await idDe(admin, 'Apartamento'), monto: 100_000 }] },
  });
  assert.equal(await saldoDe(admin, 'Apartamento'), 510_000);
});

test('valores inválidos se rechazan', async () => {
  const bid = await idDe(admin, 'Apartamento');
  for (const datos of [
    { fecha: '2026-02-30', tipo: 'gasto', bolsillo_id: bid, medio: MEDIO_DEBITO, valor: 10 },
    { fecha: '2026-02-01', tipo: 'gasto', bolsillo_id: bid, medio: MEDIO_DEBITO, valor: -5 },
    { fecha: '2026-02-01', tipo: 'gasto', bolsillo_id: bid, medio: 'Bitcoin', valor: 10 },
    { fecha: '2026-02-01', tipo: 'gasto', bolsillo_id: 9999, medio: MEDIO_DEBITO, valor: 10 },
    { fecha: '2026-02-01', tipo: 'gasto', bolsillo_id: bid, medio: MEDIO_DEUDOR, valor: 10 },
  ]) {
    const r = await admin('/api/movimientos', { metodo: 'POST', datos });
    assert.equal(r.status, 400, JSON.stringify(datos));
  }
});

test('resumen del mes suma lo de ese mes', async () => {
  const r = (await admin('/api/resumen?mes=2026-01')).json;
  assert.equal(r.sueldo, 1_100_000);
  assert.equal(r.total_gastos, 80_000);
  assert.equal(r.total_abonos, 50_000);
  const apto = r.bolsillos.find((b) => b.nombre === 'Apartamento');
  assert.equal(apto.repartido, 500_000);
  assert.equal(apto.transf_entra, 40_000);
  assert.equal(apto.saldo_fin, 510_000);
});

test('bolsillos: agregar, renombrar, ocultar, emoji y marcar como tarjeta', async () => {
  const nuevo = await admin('/api/bolsillos', { metodo: 'POST', datos: { nombre: 'Viajes', emoji: '✈️' } });
  assert.equal(nuevo.status, 201);
  assert.equal(nuevo.json.emoji, '✈️');
  assert.equal((await admin('/api/bolsillos', { metodo: 'POST', datos: { nombre: 'Viajes' } })).status, 409);
  const ren = await admin(`/api/bolsillos/${nuevo.json.id}`, { metodo: 'PUT', datos: { nombre: 'Vacaciones', activo: false, emoji: '👩‍👧' } });
  assert.equal(ren.json.nombre, 'Vacaciones');
  assert.equal(ren.json.activo, false);
  assert.equal(ren.json.emoji, '👩‍👧');
  assert.equal((await admin(`/api/bolsillos/${nuevo.json.id}`, { metodo: 'PUT', datos: { emoji: 'hola' } })).status, 400);
  // Marcar otro bolsillo como tarjeta desmarca el anterior
  await admin(`/api/bolsillos/${nuevo.json.id}`, { metodo: 'PUT', datos: { es_tarjeta: true } });
  const tarjetas = (await admin('/api/bolsillos')).json.filter((b) => b.es_tarjeta);
  assert.deepEqual(tarjetas.map((b) => b.nombre), ['Vacaciones']);
  await admin(`/api/bolsillos/${await idDe(admin, 'Tarjeta de crédito')}`, { metodo: 'PUT', datos: { es_tarjeta: true } });
});

// ===================== Invitaciones y registro =====================
let codigoInvitacion;

test('cualquier usuario puede crear una invitación', async () => {
  const r = await admin('/api/invitaciones', { metodo: 'POST' });
  assert.equal(r.status, 201);
  assert.match(r.json.codigo, /^GASTOS-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
  codigoInvitacion = r.json.codigo;
});

test('registrarse sin un código válido no funciona', async () => {
  const r = await ana('/api/registro', { metodo: 'POST', datos: { codigo: 'GASTOS-FALS-OOOO', usuario: 'ana', contrasena: 'una-clave-bien-larga' } });
  assert.equal(r.status, 400);
});

test('la contraseña debe tener al menos 12 caracteres', async () => {
  const r = await ana('/api/registro', { metodo: 'POST', datos: { codigo: codigoInvitacion, usuario: 'ana', contrasena: 'corta' } });
  assert.equal(r.status, 400);
  assert.match(r.json.error, /12 caracteres/);
});

test('registro con invitación: entra, recibe código de recuperación y empieza vacía', async () => {
  const r = await ana('/api/registro', {
    metodo: 'POST',
    datos: { codigo: codigoInvitacion.toLowerCase(), usuario: 'ana', contrasena: 'una-clave-bien-larga' },
  });
  assert.equal(r.status, 201);
  assert.match(r.json.codigo_recuperacion, /^[A-Z0-9]{4}(-[A-Z0-9]{4}){3}$/);
  codigoRecuperacionAna = r.json.codigo_recuperacion;
  const inicio = (await ana('/api/inicio')).json;
  assert.equal(inicio.sin_bolsillos, true);
  assert.equal(inicio.cifras.real, 0);
});

test('una invitación no se puede usar dos veces', async () => {
  const r = await cliente()('/api/registro', { metodo: 'POST', datos: { codigo: codigoInvitacion, usuario: 'otra', contrasena: 'una-clave-bien-larga' } });
  assert.equal(r.status, 400);
});

// ===================== Aislamiento entre usuarios =====================
test('cada usuario ve solo lo suyo y no puede tocar lo de otro', async () => {
  await ana('/api/bolsillos', { metodo: 'POST', datos: { nombre: 'Apartamento' } }); // mismo nombre: permitido
  assert.equal((await ana('/api/bolsillos')).json.length, 1);
  assert.equal((await ana('/api/movimientos')).json.length, 0);
  assert.equal((await ana('/api/quincenas')).json.length, 0);

  const bolsilloAdmin = await idDe(admin, 'Apartamento');
  const movAdmin = (await admin('/api/movimientos')).json[0].id;
  // Ana no puede usar, ver, editar ni borrar cosas de admin
  assert.equal((await ana('/api/movimientos', { metodo: 'POST', datos: { fecha: '2026-02-01', tipo: 'gasto', bolsillo_id: bolsilloAdmin, medio: MEDIO_DEBITO, valor: 1 } })).status, 400);
  assert.equal((await ana(`/api/movimientos/${movAdmin}`)).status, 404);
  assert.equal((await ana(`/api/movimientos/${movAdmin}`, { metodo: 'DELETE' })).status, 404);
  assert.equal((await ana(`/api/bolsillos/${bolsilloAdmin}`, { metodo: 'PUT', datos: { nombre: 'hackeado' } })).status, 400);
  assert.equal(await saldoDe(admin, 'Apartamento'), 510_000);
});

test('borrar todo solo borra los datos de quien lo pide', async () => {
  assert.equal((await ana('/api/reiniciar', { metodo: 'POST', datos: { confirmacion: 'borrar' } })).status, 400);
  const r = await ana('/api/reiniciar', { metodo: 'POST', datos: { confirmacion: 'BORRAR' } });
  assert.equal(r.status, 200);
  assert.ok((await admin('/api/quincenas')).json.length > 0, 'los datos de admin siguen ahí');
});

// ===================== Contraseñas y recuperación =====================
test('cambiar la contraseña exige la actual', async () => {
  assert.equal((await ana('/api/cuenta/contrasena', { metodo: 'POST', datos: { actual: 'equivocada-xxxx', nueva: 'otra-clave-bien-larga' } })).status, 400);
  const r = await ana('/api/cuenta/contrasena', { metodo: 'POST', datos: { actual: 'una-clave-bien-larga', nueva: 'otra-clave-bien-larga' } });
  assert.equal(r.status, 200);
  assert.equal((await ana('/api/inicio')).status, 200, 'la sesión actual sigue abierta');
});

test('olvidé mi contraseña: con el código de recuperación se crea una nueva', async () => {
  const navegador = cliente();
  assert.equal((await navegador('/api/recuperar', { metodo: 'POST', datos: { usuario: 'ana', codigo_recuperacion: 'AAAA-BBBB-CCCC-DDDD', nueva: 'tercera-clave-larga' } })).status, 401);
  const r = await navegador('/api/recuperar', { metodo: 'POST', datos: { usuario: 'ana', codigo_recuperacion: codigoRecuperacionAna.toLowerCase(), nueva: 'tercera-clave-larga' } });
  assert.equal(r.status, 200);
  assert.notEqual(r.json.codigo_recuperacion, codigoRecuperacionAna, 'recibe un código nuevo');
  // El código viejo ya no sirve
  assert.equal((await cliente()('/api/recuperar', { metodo: 'POST', datos: { usuario: 'ana', codigo_recuperacion: codigoRecuperacionAna, nueva: 'cuarta-clave-larga' } })).status, 401);
  // La sesión vieja de Ana se cerró al cambiar la contraseña
  assert.equal((await ana('/api/inicio')).status, 401);
  assert.equal((await ana('/api/login', { metodo: 'POST', datos: { usuario: 'ana', contrasena: 'tercera-clave-larga' } })).status, 200);
});

// ===================== Admin =====================
test('un usuario normal no puede entrar a Admin', async () => {
  assert.equal((await ana('/api/admin/usuarios')).status, 403);
  assert.equal((await ana('/api/admin/invitaciones')).status, 403);
});

test('admin ve usuarios e invitaciones, pero no datos de dinero', async () => {
  const usuarios = (await admin('/api/admin/usuarios')).json;
  assert.deepEqual(usuarios.map((u) => u.usuario), ['jefa', 'ana']);
  assert.equal(usuarios[1].invitado_por, 'jefa');
  assert.ok(!('hash' in usuarios[0]) && !('saldo' in usuarios[0]));
  const invs = (await admin('/api/admin/invitaciones')).json;
  assert.equal(invs[0].usado_por, 'ana');
});

test('admin restablece una contraseña: la persona debe cambiarla antes de seguir', async () => {
  const anaId = (await admin('/api/admin/usuarios')).json.find((u) => u.usuario === 'ana').id;
  const { temporal } = (await admin(`/api/admin/usuarios/${anaId}/restablecer`, { metodo: 'POST' })).json;
  assert.match(temporal, /^temp-/);
  assert.equal((await ana('/api/login', { metodo: 'POST', datos: { usuario: 'ana', contrasena: temporal } })).json.debe_cambiar, true);
  const bloqueado = await ana('/api/inicio');
  assert.equal(bloqueado.status, 403);
  assert.equal(bloqueado.json.debe_cambiar, true);
  await ana('/api/cuenta/contrasena', { metodo: 'POST', datos: { actual: temporal, nueva: 'mi-clave-definitiva' } });
  assert.equal((await ana('/api/inicio')).status, 200);
});

test('admin puede desactivar una cuenta y esa persona ya no entra', async () => {
  const anaId = (await admin('/api/admin/usuarios')).json.find((u) => u.usuario === 'ana').id;
  await admin(`/api/admin/usuarios/${anaId}`, { metodo: 'PUT', datos: { activo: false } });
  assert.equal((await ana('/api/inicio')).status, 401);
  assert.equal((await ana('/api/login', { metodo: 'POST', datos: { usuario: 'ana', contrasena: 'mi-clave-definitiva' } })).status, 403);
  await admin(`/api/admin/usuarios/${anaId}`, { metodo: 'PUT', datos: { activo: true } });
  assert.equal((await ana('/api/login', { metodo: 'POST', datos: { usuario: 'ana', contrasena: 'mi-clave-definitiva' } })).status, 200);
});

test('una invitación sin usar se puede anular', async () => {
  const inv = (await ana('/api/invitaciones', { metodo: 'POST' })).json;
  assert.equal((await ana(`/api/invitaciones/${inv.id}/anular`, { metodo: 'POST' })).status, 200);
  const r = await cliente()('/api/registro', { metodo: 'POST', datos: { codigo: inv.codigo, usuario: 'pedro', contrasena: 'una-clave-bien-larga' } });
  assert.equal(r.status, 400);
});

test('cerrar sesión invalida la cookie', async () => {
  const vieja = admin.cookie();
  await admin('/api/logout', { metodo: 'POST' });
  admin.ponerCookie(vieja);
  assert.equal((await admin('/api/inicio')).status, 401);
});

// ===================== Parte 3: tres cifras, conceptos, deudas =====================
const nuevoUsuario = async (nombre) => {
  await crearUsuario(db, { usuario: nombre, contrasena: 'clave-de-prueba-larga' });
  const c = cliente();
  await c('/api/login', { metodo: 'POST', datos: { usuario: nombre, contrasena: 'clave-de-prueba-larga' } });
  await c('/api/bolsillos/sugeridos', { metodo: 'POST' });
  return c;
};
const gasto = (c, datos) => c('/api/movimientos', { metodo: 'POST', datos: { fecha: '2026-03-05', tipo: 'gasto', ...datos } });

let rudy;
test('tres cifras: disponible, en bolsillo y real; lo que "se entrega" no cuenta', async () => {
  rudy = await nuevoUsuario('rudy-prueba');
  const r = await rudy('/api/quincenas', {
    metodo: 'POST',
    datos: {
      fecha: '2026-03-01', sueldo: 1_000_000,
      repartos: [
        { bolsillo_id: await idDe(rudy, 'Apartamento'), monto: 600_000 },
        { bolsillo_id: await idDe(rudy, 'Nequi'), monto: 100_000 },
        { bolsillo_id: await idDe(rudy, 'Tarjeta de crédito'), monto: 300_000 },
      ],
    },
  });
  assert.equal(r.status, 201);
  const { cifras } = (await rudy('/api/inicio')).json;
  assert.deepEqual(cifras, { disponible: 600_000, en_bolsillo: 300_000, real: 900_000 });
});

test('un concepto elige solo el bolsillo del gasto', async () => {
  const conceptos = (await rudy('/api/conceptos')).json;
  const mercado = conceptos.find((c) => c.nombre === 'Mercado');
  assert.equal(mercado.bolsillo, 'Apartamento');
  const r = await gasto(rudy, { concepto_id: mercado.id, medio: MEDIO_DEBITO, valor: 100_000 });
  assert.equal(r.status, 201);
  assert.equal(r.json.bolsillo, 'Apartamento');
  assert.equal(r.json.concepto, 'Mercado');
  assert.equal(await saldoDe(rudy, 'Apartamento'), 500_000);
  // Concepto propio
  const nuevo = await rudy('/api/conceptos', { metodo: 'POST', datos: { nombre: 'Peluquería', emoji: '💇', bolsillo_id: await idDe(rudy, 'Únicos') } });
  assert.equal(nuevo.status, 201);
  assert.equal((await rudy('/api/conceptos', { metodo: 'POST', datos: { nombre: 'Mercado', bolsillo_id: await idDe(rudy, 'Únicos') } })).status, 409);
});

test('deuda que tengo (mamá): se crea con su bolsillo y los abonos la bajan', async () => {
  const r = await rudy('/api/deudas', { metodo: 'POST', datos: { nombre: 'Mamá', emoji: '👩', direccion: 'debo', monto_inicial: 5_500_000, bolsillo: 'nuevo' } });
  assert.equal(r.status, 201);
  const bolsillo = (await rudy('/api/bolsillos')).json.find((b) => b.id === r.json.bolsillo_id);
  assert.equal(bolsillo.nombre, 'Deuda Mamá');
  assert.equal(bolsillo.tipo, 'deuda');
  await rudy('/api/transferencias', { metodo: 'POST', datos: { fecha: '2026-03-06', origen_id: await idDe(rudy, 'Apartamento'), destino_id: bolsillo.id, monto: 200_000 } });
  const abono = await rudy('/api/movimientos', { metodo: 'POST', datos: { fecha: '2026-03-07', tipo: 'abono', deuda_id: r.json.id, valor: 150_000 } });
  assert.equal(abono.status, 201);
  const d = (await rudy(`/api/deudas/${r.json.id}`)).json;
  assert.equal(d.pendiente, 5_350_000);
  assert.equal(d.apartado, 50_000);
  assert.equal(d.movimientos.length, 1);
});

test('me deben: préstamo, devolución y gasto que pagó esa persona', async () => {
  const andres = (await rudy('/api/deudas', { metodo: 'POST', datos: { nombre: 'Andrés', direccion: 'me_deben' } })).json;
  const real0 = (await rudy('/api/inicio')).json.cifras.real;
  // Le presto 100.000 de Apartamento: sale del banco
  await rudy('/api/movimientos', { metodo: 'POST', datos: { fecha: '2026-03-08', tipo: 'prestamo', deuda_id: andres.id, bolsillo_id: await idDe(rudy, 'Apartamento'), valor: 100_000 } });
  assert.equal((await rudy('/api/inicio')).json.cifras.real, real0 - 100_000);
  // Él paga un mercado de 60.000 con su tarjeta: el gasto se anota, pero no sale plata del banco
  const mercado = (await rudy('/api/conceptos')).json.find((c) => c.nombre === 'Mercado');
  const r = await gasto(rudy, { concepto_id: mercado.id, medio: MEDIO_DEUDOR, deuda_id: andres.id, valor: 60_000 });
  assert.equal(r.status, 201);
  assert.equal((await rudy('/api/inicio')).json.cifras.real, real0 - 100_000);
  // Me devuelve 40.000 en plata, a la Caja
  await rudy('/api/movimientos', { metodo: 'POST', datos: { fecha: '2026-03-09', tipo: 'devolucion', deuda_id: andres.id, bolsillo_id: await idDe(rudy, 'Caja'), valor: 40_000 } });
  const d = (await rudy('/api/deudas')).json.find((x) => x.id === andres.id);
  assert.equal(d.pendiente, 0);
  assert.equal(await saldoDe(rudy, 'Caja'), 40_000);
  // No se puede "abonar" a alguien que me debe
  assert.equal((await rudy('/api/movimientos', { metodo: 'POST', datos: { fecha: '2026-03-09', tipo: 'abono', deuda_id: andres.id, bolsillo_id: await idDe(rudy, 'Caja'), valor: 1 } })).status, 400);
});

test('una deuda con movimientos no se borra; una sin movimientos sí', async () => {
  const deudas = (await rudy('/api/deudas')).json;
  assert.equal((await rudy(`/api/deudas/${deudas.find((d) => d.nombre === 'Andrés').id}`, { metodo: 'DELETE' })).status, 400);
  const hermano = (await rudy('/api/deudas', { metodo: 'POST', datos: { nombre: 'Hermano', direccion: 'me_deben', monto_inicial: 200_000 } })).json;
  assert.equal((await rudy(`/api/deudas/${hermano.id}`, { metodo: 'DELETE' })).status, 200);
});

// ===================== Parte 2: hogares =====================
let esposo;
let codigoHogar;
test('crear hogar, unirse con el código y ver solo el resumen del otro', async () => {
  esposo = await nuevoUsuario('esposo-prueba');
  assert.equal((await rudy('/api/hogar', { metodo: 'POST', datos: { nombre: 'Casa' } })).status, 201);
  codigoHogar = (await rudy('/api/hogar')).json.codigo;
  assert.match(codigoHogar, /^HOGAR-/);
  // Antes de unirse, no puede ver nada
  const rudyId = (await rudy('/api/yo')).json.id;
  assert.equal((await esposo(`/api/inicio?de=${rudyId}`)).status, 403);
  assert.equal((await esposo('/api/hogar/unirse', { metodo: 'POST', datos: { codigo: codigoHogar.toLowerCase() } })).status, 200);
  // Por defecto se comparte solo el resumen
  const inicio = (await esposo(`/api/inicio?de=${rudyId}`)).json;
  assert.equal(inicio.solo_resumen, true);
  assert.ok(inicio.cifras && inicio.bolsillos.length > 0);
  assert.equal(inicio.ultimos_movimientos, undefined);
  assert.equal((await esposo(`/api/movimientos?de=${rudyId}`)).status, 403);
});

test('si comparte todo, el otro ve sus movimientos, pero nunca puede editar', async () => {
  const rudyId = (await rudy('/api/yo')).json.id;
  await rudy('/api/hogar/comparto', { metodo: 'PUT', datos: { comparte: 'todo' } });
  const movs = await esposo(`/api/movimientos?de=${rudyId}`);
  assert.equal(movs.status, 200);
  assert.ok(movs.json.length > 0);
  assert.equal((await esposo(`/api/deudas?de=${rudyId}`)).status, 200);
  // Intentar borrar o editar algo de Rudy (aunque use ?de) no funciona
  const mid = movs.json[0].id;
  assert.equal((await esposo(`/api/movimientos/${mid}?de=${rudyId}`, { metodo: 'DELETE' })).status, 404);
  assert.equal((await esposo(`/api/bolsillos/${await idDe(rudy, 'Apartamento')}?de=${rudyId}`, { metodo: 'PUT', datos: { nombre: 'x' } })).status, 400);
  // Alguien fuera del hogar no ve nada
  assert.equal((await admin(`/api/inicio?de=${rudyId}`)).status, 401); // admin cerró sesión antes
});

test('al salir del hogar dejan de verse', async () => {
  const rudyId = (await rudy('/api/yo')).json.id;
  assert.equal((await esposo('/api/hogar/salir', { metodo: 'POST' })).status, 200);
  assert.equal((await esposo(`/api/inicio?de=${rudyId}`)).status, 403);
  assert.equal((await esposo('/api/hogar')).json, null);
});

// ===================== Parte 4: personalización =====================
// Una imagen PNG de 1x1 píxel
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

test('colores y fondo de la app se guardan por usuario', async () => {
  const r = await rudy('/api/preferencias', { metodo: 'PUT', datos: { color_principal: '#7B2D8E', color_botones: '#0f766e', fondo: 'galeria:oceano' } });
  assert.equal(r.status, 200);
  assert.equal(r.json.color_principal, '#7b2d8e');
  assert.equal((await rudy('/api/yo')).json.fondo, 'galeria:oceano');
  assert.equal((await esposo('/api/yo')).json.fondo, null, 'no afecta a otros usuarios');
  assert.equal((await rudy('/api/preferencias', { metodo: 'PUT', datos: { color_principal: 'rojo' } })).status, 400);
  assert.equal((await rudy('/api/preferencias', { metodo: 'PUT', datos: { fondo: 'galeria:no-existe' } })).status, 400);
});

test('subir una imagen, usarla de fondo de un bolsillo y protegerla', async () => {
  const sub = await rudy('/api/imagenes', { metodo: 'POST', datos: { datos: PNG } });
  assert.equal(sub.status, 201);
  const bid = await idDe(rudy, 'Apartamento');
  const put = await rudy(`/api/bolsillos/${bid}`, { metodo: 'PUT', datos: { fondo: sub.json.fondo, color: '#1b7a3d' } });
  assert.equal(put.json.fondo, sub.json.fondo);
  // La dueña la ve; alguien fuera de su hogar no
  const ver = await fetch(`${base}/api/imagenes/${sub.json.id}`, { headers: { cookie: rudy.cookie() } });
  assert.equal(ver.status, 200);
  assert.equal(ver.headers.get('content-type'), 'image/png');
  assert.equal((await fetch(`${base}/api/imagenes/${sub.json.id}`, { headers: { cookie: esposo.cookie() } })).status, 404);
  // Nadie puede usar como fondo una imagen ajena
  assert.equal((await esposo(`/api/bolsillos/${await idDe(esposo, 'Apartamento')}`, { metodo: 'PUT', datos: { fondo: sub.json.fondo } })).status, 400);
  // Un archivo que no es imagen se rechaza
  assert.equal((await rudy('/api/imagenes', { metodo: 'POST', datos: { datos: Buffer.from('<script>').toString('base64') } })).status, 400);
  // Al borrar la imagen, el bolsillo queda sin fondo
  await rudy(`/api/imagenes/${sub.json.id}`, { metodo: 'DELETE' });
  assert.equal((await rudy('/api/bolsillos')).json.find((b) => b.id === bid).fondo, null);
});

test('color automático: viene activo y se guarda por usuario', async () => {
  assert.equal((await esposo('/api/yo')).json.color_auto, true);
  const r = await rudy('/api/preferencias', { metodo: 'PUT', datos: { color_principal: '#123456', color_auto: false } });
  assert.equal(r.json.color_auto, false);
  // Si no se envía, se conserva
  assert.equal((await rudy('/api/preferencias', { metodo: 'PUT', datos: { fondo: 'galeria:bosque' } })).json.color_auto, false);
  assert.equal((await esposo('/api/yo')).json.color_auto, true, 'no afecta a otros usuarios');
});

test('ajuste de la imagen de fondo: llenar por defecto, se puede cambiar a completa', async () => {
  assert.equal((await esposo('/api/yo')).json.fondo_ajuste, 'llenar');
  assert.equal((await rudy('/api/preferencias', { metodo: 'PUT', datos: { fondo_ajuste: 'completa' } })).json.fondo_ajuste, 'completa');
  assert.equal((await rudy('/api/preferencias', { metodo: 'PUT', datos: { fondo_ajuste: 'estirar' } })).status, 400);
  assert.equal((await rudy('/api/preferencias', { metodo: 'PUT', datos: {} })).json.fondo_ajuste, 'completa', 'si no se envía, se conserva');
});
