// Pruebas automáticas de la API.  Se corren con:  npm test
//
// Cada prueba arranca la app con una base de datos en memoria (no toca tus datos),
// hace peticiones como lo haría el navegador y revisa que los saldos den lo esperado.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { abrirDB } from '../src/db.js';
import { crearApp } from '../src/app.js';
import { crearUsuario } from '../src/auth.js';

let servidor;
let base;
let cookie = '';
let db;

async function pedir(ruta, { metodo = 'GET', datos } = {}) {
  const res = await fetch(base + ruta, {
    method: metodo,
    headers: { 'Content-Type': 'application/json', cookie },
    body: datos === undefined ? undefined : JSON.stringify(datos),
  });
  const setCookie = res.headers.get('set-cookie');
  if (setCookie) cookie = setCookie.split(';')[0];
  return { status: res.status, json: await res.json() };
}

const idDe = async (nombre) => (await pedir('/api/bolsillos')).json.find((b) => b.nombre === nombre).id;
const saldoDe = async (nombre) => (await pedir('/api/bolsillos')).json.find((b) => b.nombre === nombre).saldo;

before(async () => {
  db = abrirDB(':memory:');
  crearUsuario(db, 'tester', 'clave-segura-123');
  servidor = crearApp(db).listen(0);
  await new Promise((r) => servidor.once('listening', r));
  base = `http://localhost:${servidor.address().port}`;
});
after(() => servidor.close());

test('sin sesión no se puede ver nada', async () => {
  const r = await pedir('/api/inicio');
  assert.equal(r.status, 401);
});

test('contraseña incorrecta no entra', async () => {
  const r = await pedir('/api/login', { metodo: 'POST', datos: { usuario: 'tester', contrasena: 'mala' } });
  assert.equal(r.status, 401);
});

test('login correcto', async () => {
  const r = await pedir('/api/login', { metodo: 'POST', datos: { usuario: 'tester', contrasena: 'clave-segura-123' } });
  assert.equal(r.status, 200);
  assert.ok(cookie.startsWith('sesion='));
});

test('vienen los 8 bolsillos iniciales', async () => {
  const r = await pedir('/api/bolsillos');
  assert.equal(r.json.length, 8);
  assert.equal(r.json.filter((b) => b.es_tarjeta).length, 1);
});

test('una quincena que no cuadra se rechaza', async () => {
  const r = await pedir('/api/quincenas', {
    metodo: 'POST',
    datos: { fecha: '2026-01-01', sueldo: 1000, repartos: [{ bolsillo_id: await idDe('Apartamento'), monto: 900 }] },
  });
  assert.equal(r.status, 400);
  assert.match(r.json.error, /Faltan \$100/);
});

test('la quincena solo puede ser día 1 o 15', async () => {
  const r = await pedir('/api/quincenas', { metodo: 'POST', datos: { fecha: '2026-01-10', sueldo: 0, repartos: [] } });
  assert.equal(r.status, 400);
});

test('quincena que cuadra reparte la plata en los bolsillos', async () => {
  const r = await pedir('/api/quincenas', {
    metodo: 'POST',
    datos: {
      fecha: '2026-01-01',
      sueldo: 1_000_000,
      repartos: [
        { bolsillo_id: await idDe('Apartamento'), monto: 400_000 },
        { bolsillo_id: await idDe('Gastos fijos'), monto: 200_000 },
        { bolsillo_id: await idDe('Emergencia'), monto: 100_000 },
        { bolsillo_id: await idDe('Tarjeta'), monto: 300_000 },
      ],
    },
  });
  assert.equal(r.status, 201);
  assert.equal(await saldoDe('Apartamento'), 400_000);
  assert.equal(await saldoDe('Tarjeta'), 300_000);
});

test('no se puede repetir la fecha de una quincena', async () => {
  const r = await pedir('/api/quincenas', { metodo: 'POST', datos: { fecha: '2026-01-01', sueldo: 0, repartos: [] } });
  assert.equal(r.status, 409);
});

test('un gasto con tarjeta baja el bolsillo y sube la deuda', async () => {
  const r = await pedir('/api/movimientos', {
    metodo: 'POST',
    datos: { fecha: '2026-01-05', tipo: 'gasto', bolsillo_id: await idDe('Gastos fijos'), medio: 'Tarjeta', valor: 50_000, descripcion: 'HBO' },
  });
  assert.equal(r.status, 201);
  assert.equal(await saldoDe('Gastos fijos'), 150_000);
  const inicio = (await pedir('/api/inicio')).json;
  assert.equal(inicio.tarjeta.deuda, 50_000);
  assert.equal(inicio.tarjeta.apartado, 300_000);
});

test('un gasto en efectivo no toca la deuda de la tarjeta', async () => {
  await pedir('/api/movimientos', {
    metodo: 'POST',
    datos: { fecha: '2026-01-06', tipo: 'gasto', bolsillo_id: await idDe('Apartamento'), medio: 'Efectivo', valor: 30_000 },
  });
  assert.equal(await saldoDe('Apartamento'), 370_000);
  assert.equal((await pedir('/api/inicio')).json.tarjeta.deuda, 50_000);
});

test('pagar la tarjeta baja la deuda y el bolsillo Tarjeta', async () => {
  const r = await pedir('/api/movimientos', {
    metodo: 'POST',
    datos: { fecha: '2026-01-15', tipo: 'pago_tarjeta', bolsillo_id: await idDe('Tarjeta'), medio: 'Débito', valor: 50_000 },
  });
  assert.equal(r.status, 201);
  const t = (await pedir('/api/inicio')).json.tarjeta;
  assert.equal(t.deuda, 0);
  assert.equal(t.apartado, 250_000);
});

test('no se puede pagar la tarjeta con la misma tarjeta', async () => {
  const r = await pedir('/api/movimientos', {
    metodo: 'POST',
    datos: { fecha: '2026-01-15', tipo: 'pago_tarjeta', bolsillo_id: await idDe('Tarjeta'), medio: 'Tarjeta', valor: 1 },
  });
  assert.equal(r.status, 400);
});

test('transferir mueve plata entre bolsillos sin cambiar el total', async () => {
  const totalAntes = (await pedir('/api/inicio')).json.total;
  const r = await pedir('/api/transferencias', {
    metodo: 'POST',
    datos: { fecha: '2026-01-20', origen_id: await idDe('Emergencia'), destino_id: await idDe('Apartamento'), monto: 40_000 },
  });
  assert.equal(r.status, 201);
  assert.equal(await saldoDe('Emergencia'), 60_000);
  assert.equal(await saldoDe('Apartamento'), 410_000);
  assert.equal((await pedir('/api/inicio')).json.total, totalAntes);
});

test('lo que sobra pasa a la siguiente quincena (saldo acumulado)', async () => {
  await pedir('/api/quincenas', {
    metodo: 'POST',
    datos: { fecha: '2026-01-15', sueldo: 100_000, repartos: [{ bolsillo_id: await idDe('Apartamento'), monto: 100_000 }] },
  });
  assert.equal(await saldoDe('Apartamento'), 510_000);
});

test('valores inválidos se rechazan', async () => {
  const bid = await idDe('Apartamento');
  for (const datos of [
    { fecha: '2026-02-30', tipo: 'gasto', bolsillo_id: bid, medio: 'Efectivo', valor: 10 },
    { fecha: '2026-02-01', tipo: 'gasto', bolsillo_id: bid, medio: 'Efectivo', valor: -5 },
    { fecha: '2026-02-01', tipo: 'gasto', bolsillo_id: bid, medio: 'Bitcoin', valor: 10 },
    { fecha: '2026-02-01', tipo: 'gasto', bolsillo_id: 9999, medio: 'Efectivo', valor: 10 },
  ]) {
    const r = await pedir('/api/movimientos', { metodo: 'POST', datos });
    assert.equal(r.status, 400, JSON.stringify(datos));
  }
});

test('resumen del mes suma lo de ese mes', async () => {
  const r = (await pedir('/api/resumen?mes=2026-01')).json;
  assert.equal(r.sueldo, 1_100_000);
  assert.equal(r.total_gastos, 80_000);
  assert.equal(r.total_pagos_tarjeta, 50_000);
  const apto = r.bolsillos.find((b) => b.nombre === 'Apartamento');
  assert.equal(apto.repartido, 500_000);
  assert.equal(apto.transf_entra, 40_000);
  assert.equal(apto.saldo_fin, 510_000);
});

test('se pueden agregar, renombrar y ocultar bolsillos', async () => {
  const nuevo = await pedir('/api/bolsillos', { metodo: 'POST', datos: { nombre: 'Viajes' } });
  assert.equal(nuevo.status, 201);
  const repetido = await pedir('/api/bolsillos', { metodo: 'POST', datos: { nombre: 'Viajes' } });
  assert.equal(repetido.status, 409);
  const ren = await pedir(`/api/bolsillos/${nuevo.json.id}`, { metodo: 'PUT', datos: { nombre: 'Vacaciones', activo: false } });
  assert.equal(ren.json.nombre, 'Vacaciones');
  assert.equal(ren.json.activo, 0);
});

test('los bolsillos iniciales traen emoji y se puede cambiar o quitar', async () => {
  const bolsillos = (await pedir('/api/bolsillos')).json;
  assert.equal(bolsillos.find((b) => b.nombre === 'Tarjeta').emoji, '💳');
  const id = bolsillos.find((b) => b.nombre === 'Apartamento').id;
  assert.equal((await pedir(`/api/bolsillos/${id}`, { metodo: 'PUT', datos: { emoji: '🏡' } })).json.emoji, '🏡');
  assert.equal((await pedir(`/api/bolsillos/${id}`, { metodo: 'PUT', datos: { emoji: '👩‍👧' } })).json.emoji, '👩‍👧');
  assert.equal((await pedir(`/api/bolsillos/${id}`, { metodo: 'PUT', datos: { emoji: null } })).json.emoji, null);
  assert.equal((await pedir(`/api/bolsillos/${id}`, { metodo: 'PUT', datos: { emoji: 'hola' } })).status, 400);
  const nuevo = await pedir('/api/bolsillos', { metodo: 'POST', datos: { nombre: 'Mascotas', emoji: '🐱' } });
  assert.equal(nuevo.json.emoji, '🐱');
});

test('los movimientos traen el emoji de su bolsillo', async () => {
  const movs = (await pedir('/api/movimientos')).json;
  assert.ok(movs.length > 0);
  assert.ok('bolsillo_emoji' in movs[0]);
});

test('una base de datos vieja sin emojis recibe los emojis por defecto', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const { mkdtempSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const archivo = join(mkdtempSync(join(tmpdir(), 'gastos-')), 'vieja.db');
  const vieja = new DatabaseSync(archivo);
  vieja.exec(`CREATE TABLE bolsillos (id INTEGER PRIMARY KEY, nombre TEXT NOT NULL UNIQUE,
    orden INTEGER NOT NULL DEFAULT 0, activo INTEGER NOT NULL DEFAULT 1, es_tarjeta INTEGER NOT NULL DEFAULT 0);
    INSERT INTO bolsillos (nombre, orden) VALUES ('Apartamento', 1), ('Mi bolsillo raro', 2);`);
  vieja.close();
  const migrada = abrirDB(archivo);
  const filas = migrada.prepare('SELECT nombre, emoji FROM bolsillos ORDER BY orden').all();
  assert.equal(filas[0].emoji, '🏠');
  assert.equal(filas[1].emoji, null);
  migrada.close();
});

test('borrar todo exige escribir BORRAR', async () => {
  const r = await pedir('/api/reiniciar', { metodo: 'POST', datos: { confirmacion: 'borrar' } });
  assert.equal(r.status, 400);
  assert.ok((await pedir('/api/quincenas')).json.length > 0);
});

test('borrar todo deja los bolsillos en cero pero los conserva', async () => {
  const antes = (await pedir('/api/bolsillos')).json.length;
  const r = await pedir('/api/reiniciar', { metodo: 'POST', datos: { confirmacion: 'BORRAR' } });
  assert.equal(r.status, 200);
  assert.ok(r.json.borrados.quincenas > 0);
  const bolsillos = (await pedir('/api/bolsillos')).json;
  assert.equal(bolsillos.length, antes);
  assert.ok(bolsillos.every((b) => b.saldo === 0));
  const inicio = (await pedir('/api/inicio')).json;
  assert.equal(inicio.total, 0);
  assert.equal(inicio.tarjeta.deuda, 0);
  assert.equal((await pedir('/api/movimientos')).json.length, 0);
});

test('cerrar sesión invalida la cookie', async () => {
  const viejo = cookie;
  await pedir('/api/logout', { metodo: 'POST' });
  cookie = viejo;
  assert.equal((await pedir('/api/inicio')).status, 401);
});
