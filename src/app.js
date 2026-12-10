// La aplicación Express: aquí se definen todas las rutas de la API.
//
// Una "API" es el conjunto de direcciones (rutas) a las que el navegador le pide
// o le envía datos en formato JSON. Ejemplo: GET /api/bolsillos devuelve la lista.
//
// REGLA DE SEGURIDAD: cada consulta lleva "usuario_id = <quien inició sesión>".
// Así nadie puede ver ni tocar los datos de otra persona, aunque adivine un id.
// La única excepción son las rutas de LECTURA con ?de=<id>, que solo funcionan
// si esa persona está en tu hogar y te comparte sus datos (ver hogares.js).
import express from 'express';
import { fileURLToPath } from 'node:url';
import {
  MEDIOS, TIPOS, MEDIO_DEBITO, MEDIO_TARJETA, MEDIO_DEUDOR, FONDOS_GALERIA,
  crearBolsillosSugeridos, asegurarDeudaTarjeta,
} from './db.js';
import { rutasPublicas, rutasCuenta, rutasAdmin, requiereSesion } from './auth.js';
import { saldosBolsillos, estadoDeudas, estadoTarjeta, tresCifras, resumenMes, rangoMes } from './calculos.js';
import { rutasHogar, quienLeo } from './hogares.js';
import { rutasPersonalizar, validarFondo, RUTA_SUBIR_IMAGEN } from './personalizar.js';
import * as v from './validar.js';

const CARPETA_PUBLICA = fileURLToPath(new URL('../public', import.meta.url));

export function crearApp(db) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // en la nube hay un proxy delante (para req.secure y req.ip)

  // Los datos llegan en JSON (máximo 100 KB), salvo al subir una imagen, que tiene su propio límite
  const json = express.json({ limit: '100kb' });
  app.use((req, res, next) => (req.path === RUTA_SUBIR_IMAGEN && req.method === 'POST' ? next() : json(req, res, next)));

  // Encabezados de seguridad básicos
  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'same-origin',
      'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self'; script-src 'self'; frame-ancestors 'none'",
    });
    if (req.secure) res.set('Strict-Transport-Security', 'max-age=31536000');
    next();
  });

  // Archivos de las pantallas (HTML, CSS, JS, fondos de la galería)
  app.use(express.static(CARPETA_PUBLICA));

  // ---------- Rutas públicas: login, registro, recuperar ----------
  rutasPublicas(app, db);

  // ---------- De aquí en adelante, todo exige sesión ----------
  app.use('/api', requiereSesion(db));
  rutasCuenta(app, db);
  rutasAdmin(app, db);
  rutasHogar(app, db);
  rutasPersonalizar(app, db);

  app.get('/api/opciones', (req, res) => res.json({ medios: MEDIOS, tipos: TIPOS, fondos: FONDOS_GALERIA }));

  // ---------- Ayudas: revisan que lo que llega sea TUYO ----------
  const propio = (tabla, nombre) => async (req, valorId) => {
    const fila = await db.one(`SELECT * FROM ${tabla} WHERE id = $1 AND usuario_id = $2`, [v.id(valorId, nombre), req.usuario.id]);
    if (!fila) throw new v.ErrorValidacion(`${nombre} no existe.`);
    return fila;
  };
  const bolsilloPropio = propio('bolsillos', 'Ese bolsillo');
  const conceptoPropio = propio('conceptos', 'Ese concepto');
  const deudaPropia = propio('deudas', 'Esa deuda');

  // ---------- Inicio ----------
  app.get('/api/inicio', async (req, res) => {
    const lector = await quienLeo(db, req, 'resumen');
    const uid = lector.uid;
    const todos = await saldosBolsillos(db, uid);
    const bolsillos = todos.filter((b) => b.activo || b.saldo !== 0);
    const cifras = tresCifras(todos);
    if (!lector.propio && lector.comparte === 'resumen') {
      return res.json({ solo_resumen: true, bolsillos, cifras });
    }
    const deudas = await estadoDeudas(db, uid, undefined, todos);
    const ultimaQuincena = await db.one('SELECT * FROM quincenas WHERE usuario_id = $1 ORDER BY fecha DESC LIMIT 1', [uid]);
    const ultimos = await db.query(`${SELECT_MOV} WHERE m.usuario_id = $1 ORDER BY m.fecha DESC, m.id DESC LIMIT 5`, [uid]);
    res.json({
      sin_bolsillos: todos.length === 0,
      bolsillos,
      cifras,
      tarjeta: estadoTarjeta(deudas),
      deudas: deudas.filter((d) => d.activo && !d.es_tarjeta),
      ultima_quincena: ultimaQuincena,
      ultimos_movimientos: ultimos,
    });
  });

  // ---------- Bolsillos ----------
  app.get('/api/bolsillos', async (req, res) => {
    const lector = await quienLeo(db, req, 'resumen');
    res.json(await saldosBolsillos(db, lector.uid));
  });

  // Crea los bolsillos sugeridos (solo si el usuario no tiene ninguno)
  app.post('/api/bolsillos/sugeridos', async (req, res) => {
    const creados = await crearBolsillosSugeridos(db, req.usuario.id);
    if (!creados) throw new v.ErrorValidacion('Ya tienes bolsillos. Los sugeridos solo se crean cuando no tienes ninguno.');
    res.status(201).json(await saldosBolsillos(db, req.usuario.id));
  });

  /** Lee los campos de un bolsillo; los que no llegan se toman de "actual". */
  async function leerBolsillo(req, actual = {}) {
    const b = req.body || {};
    const tiene = (k) => b[k] !== undefined;
    const esTarjeta = tiene('es_tarjeta') ? Boolean(b.es_tarjeta) : Boolean(actual.es_tarjeta);
    return {
      nombre: tiene('nombre') || !actual.id ? v.texto(b.nombre, 'el nombre', { max: 40, requerido: true }) : actual.nombre,
      emoji: tiene('emoji') ? v.emoji(b.emoji) : actual.emoji ?? null,
      activo: tiene('activo') ? Boolean(b.activo) : actual.activo ?? true,
      es_tarjeta: esTarjeta,
      // La tarjeta siempre es un bolsillo de deuda
      tipo: esTarjeta ? 'deuda' : tiene('tipo') ? v.unoDe(b.tipo, ['normal', 'deuda'], 'El tipo') : actual.tipo || 'normal',
      se_entrega: tiene('se_entrega') ? Boolean(b.se_entrega) : Boolean(actual.se_entrega),
      color: tiene('color') ? v.color(b.color) : actual.color ?? null,
      fondo: tiene('fondo') ? await validarFondo(db, req.usuario.id, b.fondo) : actual.fondo ?? null,
    };
  }

  app.post('/api/bolsillos', async (req, res) => {
    const uid = req.usuario.id;
    const b = await leerBolsillo(req);
    const nuevo = await db.transaccion(async (tx) => {
      if (b.es_tarjeta) await tx.run('UPDATE bolsillos SET es_tarjeta = false WHERE usuario_id = $1', [uid]);
      const { orden } = await tx.one('SELECT COALESCE(MAX(orden), 0) + 1 AS orden FROM bolsillos WHERE usuario_id = $1', [uid]);
      const fila = await tx.one(`
        INSERT INTO bolsillos (usuario_id, nombre, emoji, orden, activo, es_tarjeta, tipo, se_entrega, color, fondo)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *`,
      [uid, b.nombre, b.emoji, orden, b.activo, b.es_tarjeta, b.tipo, b.se_entrega, b.color, b.fondo]);
      if (b.es_tarjeta) await asegurarDeudaTarjeta(tx, uid, fila.id);
      return fila;
    });
    res.status(201).json(nuevo);
  });

  app.put('/api/bolsillos/:id', async (req, res) => {
    const actual = await bolsilloPropio(req, req.params.id);
    const b = await leerBolsillo(req, actual);
    if (actual.es_tarjeta && !b.es_tarjeta) {
      throw new v.ErrorValidacion('Para cambiar el bolsillo de la tarjeta, marca otro bolsillo como tarjeta.');
    }
    const actualizado = await db.transaccion(async (tx) => {
      // Solo puede haber un bolsillo de tarjeta: si marcas este, se desmarca el otro
      if (b.es_tarjeta && !actual.es_tarjeta) {
        await tx.run('UPDATE bolsillos SET es_tarjeta = false WHERE usuario_id = $1', [req.usuario.id]);
      }
      const fila = await tx.one(`
        UPDATE bolsillos SET nombre = $1, emoji = $2, activo = $3, es_tarjeta = $4, tipo = $5, se_entrega = $6, color = $7, fondo = $8
        WHERE id = $9 RETURNING *`,
      [b.nombre, b.emoji, b.activo, b.es_tarjeta, b.tipo, b.se_entrega, b.color, b.fondo, actual.id]);
      if (b.es_tarjeta && !actual.es_tarjeta) await asegurarDeudaTarjeta(tx, req.usuario.id, actual.id);
      return fila;
    });
    res.json(actualizado);
  });

  // Sube o baja un bolsillo en la lista (intercambia su orden con el vecino)
  app.post('/api/bolsillos/:id/mover', async (req, res) => {
    const b = await bolsilloPropio(req, req.params.id);
    const dir = v.unoDe(req.body.direccion, ['arriba', 'abajo'], 'La dirección');
    const lista = await db.query('SELECT id FROM bolsillos WHERE usuario_id = $1 ORDER BY orden, nombre', [req.usuario.id]);
    const i = lista.findIndex((x) => x.id === b.id);
    const j = dir === 'arriba' ? i - 1 : i + 1;
    if (j >= 0 && j < lista.length) {
      [lista[i], lista[j]] = [lista[j], lista[i]];
      await db.transaccion(async (tx) => {
        for (let k = 0; k < lista.length; k++) {
          await tx.run('UPDATE bolsillos SET orden = $1 WHERE id = $2', [k + 1, lista[k].id]);
        }
      });
    }
    res.json({ ok: true });
  });

  // ---------- Conceptos (Mercado → Apartamento, HBO → Gastos fijos...) ----------
  app.get('/api/conceptos', async (req, res) => {
    res.json(await db.query(`
      SELECT c.*, b.nombre AS bolsillo, b.emoji AS bolsillo_emoji
      FROM conceptos c JOIN bolsillos b ON b.id = c.bolsillo_id
      WHERE c.usuario_id = $1 ORDER BY b.orden, c.orden, c.nombre`, [req.usuario.id]));
  });

  app.post('/api/conceptos', async (req, res) => {
    const uid = req.usuario.id;
    const bolsillo = await bolsilloPropio(req, req.body.bolsillo_id);
    const { orden } = await db.one('SELECT COALESCE(MAX(orden), 0) + 1 AS orden FROM conceptos WHERE usuario_id = $1', [uid]);
    res.status(201).json(await db.one(`
      INSERT INTO conceptos (usuario_id, nombre, emoji, bolsillo_id, orden) VALUES ($1, $2, $3, $4, $5) RETURNING *`,
    [uid, v.texto(req.body.nombre, 'el nombre', { max: 40, requerido: true }), v.emoji(req.body.emoji), bolsillo.id, orden]));
  });

  app.put('/api/conceptos/:id', async (req, res) => {
    const c = await conceptoPropio(req, req.params.id);
    const b = req.body || {};
    res.json(await db.one(`
      UPDATE conceptos SET nombre = $1, emoji = $2, bolsillo_id = $3, activo = $4 WHERE id = $5 RETURNING *`, [
      b.nombre !== undefined ? v.texto(b.nombre, 'el nombre', { max: 40, requerido: true }) : c.nombre,
      b.emoji !== undefined ? v.emoji(b.emoji) : c.emoji,
      b.bolsillo_id !== undefined ? (await bolsilloPropio(req, b.bolsillo_id)).id : c.bolsillo_id,
      b.activo !== undefined ? Boolean(b.activo) : c.activo,
      c.id,
    ]));
  });

  // Borrar un concepto no borra sus gastos: solo quedan "sin concepto"
  app.delete('/api/conceptos/:id', async (req, res) => {
    const c = await conceptoPropio(req, req.params.id);
    await db.run('DELETE FROM conceptos WHERE id = $1', [c.id]);
    res.json({ ok: true });
  });

  // ---------- Deudas (lo que debes y lo que te deben) ----------
  app.get('/api/deudas', async (req, res) => {
    const lector = await quienLeo(db, req, 'todo');
    res.json(await estadoDeudas(db, lector.uid));
  });

  app.get('/api/deudas/:id', async (req, res) => {
    const lector = await quienLeo(db, req, 'todo');
    const d = (await estadoDeudas(db, lector.uid)).find((x) => x.id === v.id(req.params.id));
    if (!d) return res.status(404).json({ error: 'Esa deuda no existe.' });
    const condicion = d.es_tarjeta
      ? `(m.deuda_id = $2 OR (m.tipo = 'gasto' AND m.medio = '${MEDIO_TARJETA}'))`
      : 'm.deuda_id = $2';
    d.movimientos = await db.query(`${SELECT_MOV} WHERE m.usuario_id = $1 AND ${condicion}
      ORDER BY m.fecha DESC, m.id DESC LIMIT 300`, [lector.uid, d.id]);
    res.json(d);
  });

  app.post('/api/deudas', async (req, res) => {
    const uid = req.usuario.id;
    const b = req.body || {};
    const nombre = v.texto(b.nombre, 'el nombre', { max: 40, requerido: true });
    const emoji = v.emoji(b.emoji);
    const direccion = v.unoDe(b.direccion, ['debo', 'me_deben'], 'La dirección');
    const monto = v.pesos(b.monto_inicial ?? 0, 'monto inicial', { positivo: false });
    const nueva = await db.transaccion(async (tx) => {
      // Para lo que debes, por defecto se crea un bolsillo de deuda donde apartar la plata
      let bolsilloId = null;
      if (direccion === 'debo' && b.bolsillo === 'nuevo') {
        const { orden } = await tx.one('SELECT COALESCE(MAX(orden), 0) + 1 AS orden FROM bolsillos WHERE usuario_id = $1', [uid]);
        bolsilloId = (await tx.one(`
          INSERT INTO bolsillos (usuario_id, nombre, emoji, orden, tipo) VALUES ($1, $2, $3, $4, 'deuda') RETURNING id`,
        [uid, `Deuda ${nombre}`.slice(0, 40), emoji, orden])).id;
      } else if (direccion === 'debo' && b.bolsillo) {
        bolsilloId = (await bolsilloPropio(req, b.bolsillo)).id;
      }
      return tx.one(`
        INSERT INTO deudas (usuario_id, nombre, emoji, direccion, monto_inicial, bolsillo_id)
        VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`, [uid, nombre, emoji, direccion, monto, bolsilloId]);
    });
    res.status(201).json(nueva);
  });

  app.put('/api/deudas/:id', async (req, res) => {
    const d = await deudaPropia(req, req.params.id);
    const b = req.body || {};
    let bolsilloId = d.bolsillo_id;
    if (b.bolsillo_id !== undefined && !d.es_tarjeta) {
      bolsilloId = b.bolsillo_id ? (await bolsilloPropio(req, b.bolsillo_id)).id : null;
    }
    res.json(await db.one(`
      UPDATE deudas SET nombre = $1, emoji = $2, monto_inicial = $3, bolsillo_id = $4, activo = $5 WHERE id = $6 RETURNING *`, [
      b.nombre !== undefined ? v.texto(b.nombre, 'el nombre', { max: 40, requerido: true }) : d.nombre,
      b.emoji !== undefined ? v.emoji(b.emoji) : d.emoji,
      b.monto_inicial !== undefined ? v.pesos(b.monto_inicial, 'monto inicial', { positivo: false }) : d.monto_inicial,
      bolsilloId,
      b.activo !== undefined ? Boolean(b.activo) : d.activo,
      d.id,
    ]));
  });

  app.delete('/api/deudas/:id', async (req, res) => {
    const d = await deudaPropia(req, req.params.id);
    if (d.es_tarjeta) throw new v.ErrorValidacion('La deuda de la tarjeta no se borra.');
    const { n } = await db.one('SELECT COUNT(*) AS n FROM movimientos WHERE deuda_id = $1', [d.id]);
    if (n > 0) throw new v.ErrorValidacion('Esta deuda tiene movimientos. Puedes ocultarla en vez de borrarla.');
    await db.run('DELETE FROM deudas WHERE id = $1', [d.id]);
    res.json({ ok: true });
  });

  // ---------- Quincenas ----------
  async function leerQuincena(req) {
    const body = req.body;
    const fecha = v.fecha(body.fecha);
    if (!['01', '15'].includes(fecha.slice(8))) {
      throw new v.ErrorValidacion('La quincena debe ser el día 1 o el día 15 del mes.');
    }
    const sueldo = v.pesos(body.sueldo, 'sueldo', { positivo: false });
    const nota = v.texto(body.nota, 'La nota');
    if (!Array.isArray(body.repartos)) throw new v.ErrorValidacion('Faltan los repartos.');
    const vistos = new Set();
    const repartos = [];
    for (const r of body.repartos) {
      const monto = v.pesos(r.monto ?? 0, 'monto', { positivo: false });
      const b = await bolsilloPropio(req, r.bolsillo_id);
      if (vistos.has(b.id)) throw new v.ErrorValidacion('Hay un bolsillo repetido en el reparto.');
      vistos.add(b.id);
      if (monto > 0) repartos.push({ bolsillo_id: b.id, monto });
    }
    const total = repartos.reduce((s, r) => s + r.monto, 0);
    if (total !== sueldo) {
      const dif = sueldo - total;
      throw new v.ErrorValidacion(dif > 0
        ? `Faltan $${dif.toLocaleString('es-CO')} por repartir. El reparto debe cuadrar con el sueldo.`
        : `Repartiste $${(-dif).toLocaleString('es-CO')} de más. El reparto debe cuadrar con el sueldo.`);
    }
    return { fecha, sueldo, nota, repartos };
  }

  async function guardarRepartos(tx, quincenaId, repartos) {
    await tx.run('DELETE FROM repartos WHERE quincena_id = $1', [quincenaId]);
    for (const r of repartos) {
      await tx.run('INSERT INTO repartos (quincena_id, bolsillo_id, monto) VALUES ($1, $2, $3)', [quincenaId, r.bolsillo_id, r.monto]);
    }
  }

  async function quincenaCompleta(uid, qid) {
    const q = await db.one('SELECT * FROM quincenas WHERE id = $1 AND usuario_id = $2', [qid, uid]);
    if (!q) return null;
    q.repartos = await db.query(`
      SELECT r.bolsillo_id, r.monto, b.nombre, b.emoji FROM repartos r JOIN bolsillos b ON b.id = r.bolsillo_id
      WHERE r.quincena_id = $1 ORDER BY b.orden`, [qid]);
    return q;
  }

  app.get('/api/quincenas', async (req, res) => {
    const lector = await quienLeo(db, req, 'todo');
    res.json(await db.query(`
      SELECT q.*, COALESCE(SUM(r.monto), 0) AS repartido
      FROM quincenas q LEFT JOIN repartos r ON r.quincena_id = q.id
      WHERE q.usuario_id = $1
      GROUP BY q.id ORDER BY q.fecha DESC`, [lector.uid]));
  });

  // Sugiere la próxima quincena y muestra lo que repartiste la vez anterior
  app.get('/api/quincenas/siguiente', async (req, res) => {
    const uid = req.usuario.id;
    const ultima = await db.one('SELECT * FROM quincenas WHERE usuario_id = $1 ORDER BY fecha DESC LIMIT 1', [uid]);
    let fecha;
    if (!ultima) {
      const hoy = new Date();
      fecha = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}-${hoy.getDate() >= 15 ? '15' : '01'}`;
    } else if (ultima.fecha.endsWith('-01')) {
      fecha = ultima.fecha.slice(0, 8) + '15';
    } else {
      const [a, m] = ultima.fecha.split('-').map(Number);
      fecha = m === 12 ? `${a + 1}-01-01` : `${a}-${String(m + 1).padStart(2, '0')}-01`;
    }
    res.json({ fecha, anterior: ultima ? await quincenaCompleta(uid, ultima.id) : null });
  });

  app.get('/api/quincenas/:id', async (req, res) => {
    const lector = await quienLeo(db, req, 'todo');
    const q = await quincenaCompleta(lector.uid, v.id(req.params.id));
    if (!q) return res.status(404).json({ error: 'Esa quincena no existe.' });
    res.json(q);
  });

  app.post('/api/quincenas', async (req, res) => {
    const q = await leerQuincena(req);
    const uid = req.usuario.id;
    const id = await db.transaccion(async (tx) => {
      const r = await tx.one('INSERT INTO quincenas (usuario_id, fecha, sueldo, nota) VALUES ($1, $2, $3, $4) RETURNING id',
        [uid, q.fecha, q.sueldo, q.nota]);
      await guardarRepartos(tx, r.id, q.repartos);
      return r.id;
    });
    res.status(201).json(await quincenaCompleta(uid, id));
  });

  app.put('/api/quincenas/:id', async (req, res) => {
    const uid = req.usuario.id;
    const qid = v.id(req.params.id);
    if (!await db.one('SELECT id FROM quincenas WHERE id = $1 AND usuario_id = $2', [qid, uid])) {
      return res.status(404).json({ error: 'Esa quincena no existe.' });
    }
    const q = await leerQuincena(req);
    await db.transaccion(async (tx) => {
      await tx.run('UPDATE quincenas SET fecha = $1, sueldo = $2, nota = $3 WHERE id = $4', [q.fecha, q.sueldo, q.nota, qid]);
      await guardarRepartos(tx, qid, q.repartos);
    });
    res.json(await quincenaCompleta(uid, qid));
  });

  app.delete('/api/quincenas/:id', async (req, res) => {
    const r = await db.run('DELETE FROM quincenas WHERE id = $1 AND usuario_id = $2', [v.id(req.params.id), req.usuario.id]);
    if (!r.rowCount) return res.status(404).json({ error: 'Esa quincena no existe.' });
    res.json({ ok: true });
  });

  // ---------- Movimientos ----------
  /**
   * Lee y revisa un movimiento. Reglas:
   *  - gasto: concepto y/o bolsillo; medio Débito / Efectivo, Tarjeta de crédito
   *           o "Lo pagó alguien que me debe" (entonces hay que decir quién)
   *  - ingreso: entra a un bolsillo
   *  - abono: a una deuda que TÚ tienes; sale de un bolsillo (por defecto el de esa deuda)
   *  - prestamo / devolucion: con una persona que TE debe
   */
  async function leerMovimiento(req) {
    const body = req.body || {};
    const tipo = v.unoDe(body.tipo || 'gasto', TIPOS, 'El tipo');
    let medio = MEDIO_DEBITO;
    let conceptoId = null;
    let deudaId = null;
    let bolsilloId = null;
    const bolsilloElegido = async () => (body.bolsillo_id ? (await bolsilloPropio(req, body.bolsillo_id)).id : null);

    if (tipo === 'gasto') {
      const concepto = body.concepto_id ? await conceptoPropio(req, body.concepto_id) : null;
      conceptoId = concepto?.id ?? null;
      bolsilloId = (await bolsilloElegido()) || concepto?.bolsillo_id;
      if (!bolsilloId) throw new v.ErrorValidacion('Elige un concepto o un bolsillo.');
      medio = v.unoDe(body.medio, MEDIOS, 'El medio de pago');
      if (medio === MEDIO_TARJETA && !await db.one('SELECT 1 FROM bolsillos WHERE usuario_id = $1 AND es_tarjeta', [req.usuario.id])) {
        throw new v.ErrorValidacion('Primero marca un bolsillo como "tarjeta de crédito" en Bolsillos.');
      }
      if (medio === MEDIO_DEUDOR) {
        if (!body.deuda_id) throw new v.ErrorValidacion('Elige quién lo pagó.');
        const d = await deudaPropia(req, body.deuda_id);
        if (d.direccion !== 'me_deben') throw new v.ErrorValidacion('Elige a una persona que te debe.');
        deudaId = d.id;
      }
    } else if (tipo === 'ingreso') {
      bolsilloId = await bolsilloElegido();
      if (!bolsilloId) throw new v.ErrorValidacion('Elige el bolsillo donde entra la plata.');
    } else {
      if (!body.deuda_id) throw new v.ErrorValidacion(tipo === 'abono' ? 'Elige la deuda que vas a abonar.' : 'Elige la persona.');
      const d = await deudaPropia(req, body.deuda_id);
      if (tipo === 'abono' && d.direccion !== 'debo') throw new v.ErrorValidacion('Solo puedes abonar a una deuda que tú tienes.');
      if (tipo !== 'abono' && d.direccion !== 'me_deben') {
        throw new v.ErrorValidacion('Los préstamos y las devoluciones son con personas que te deben.');
      }
      deudaId = d.id;
      bolsilloId = (await bolsilloElegido()) || (tipo === 'abono' ? d.bolsillo_id : null);
      if (!bolsilloId) throw new v.ErrorValidacion('Elige el bolsillo.');
    }

    return {
      fecha: v.fecha(body.fecha),
      tipo,
      bolsillo_id: bolsilloId,
      medio,
      valor: v.pesos(body.valor),
      descripcion: v.texto(body.descripcion, 'La descripción'),
      concepto_id: conceptoId,
      deuda_id: deudaId,
    };
  }

  const SELECT_MOV = `
    SELECT m.*, b.nombre AS bolsillo, b.emoji AS bolsillo_emoji,
           c.nombre AS concepto, c.emoji AS concepto_emoji, d.nombre AS deuda, d.emoji AS deuda_emoji
    FROM movimientos m JOIN bolsillos b ON b.id = m.bolsillo_id
    LEFT JOIN conceptos c ON c.id = m.concepto_id LEFT JOIN deudas d ON d.id = m.deuda_id`;

  const movimientoCompleto = (uid, mid) => db.one(`${SELECT_MOV} WHERE m.id = $1 AND m.usuario_id = $2`, [mid, uid]);

  app.get('/api/movimientos', async (req, res) => {
    const lector = await quienLeo(db, req, 'todo');
    const filtros = ['m.usuario_id = $1'];
    const params = [lector.uid];
    const agregar = (sql, valor) => { params.push(valor); filtros.push(sql.replace('?', `$${params.length}`)); };
    if (req.query.mes) {
      const { desde, hasta } = rangoMes(v.mes(req.query.mes));
      agregar('m.fecha >= ?', desde);
      agregar('m.fecha <= ?', hasta);
    }
    if (req.query.bolsillo) agregar('m.bolsillo_id = ?', v.id(req.query.bolsillo, 'bolsillo'));
    if (req.query.concepto) agregar('m.concepto_id = ?', v.id(req.query.concepto, 'concepto'));
    if (req.query.deuda) agregar('m.deuda_id = ?', v.id(req.query.deuda, 'deuda'));
    if (req.query.medio) agregar('m.medio = ?', v.unoDe(req.query.medio, MEDIOS, 'El medio'));
    if (req.query.tipo) agregar('m.tipo = ?', v.unoDe(req.query.tipo, TIPOS, 'El tipo'));
    res.json(await db.query(`${SELECT_MOV} WHERE ${filtros.join(' AND ')} ORDER BY m.fecha DESC, m.id DESC LIMIT 1000`, params));
  });

  app.get('/api/movimientos/:id', async (req, res) => {
    const m = await movimientoCompleto(req.usuario.id, v.id(req.params.id));
    if (!m) return res.status(404).json({ error: 'Ese movimiento no existe.' });
    res.json(m);
  });

  app.post('/api/movimientos', async (req, res) => {
    const m = await leerMovimiento(req);
    const r = await db.one(`
      INSERT INTO movimientos (usuario_id, fecha, tipo, bolsillo_id, medio, valor, descripcion, concepto_id, deuda_id)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
    [req.usuario.id, m.fecha, m.tipo, m.bolsillo_id, m.medio, m.valor, m.descripcion, m.concepto_id, m.deuda_id]);
    res.status(201).json(await movimientoCompleto(req.usuario.id, r.id));
  });

  app.put('/api/movimientos/:id', async (req, res) => {
    const mid = v.id(req.params.id);
    const m = await leerMovimiento(req);
    const r = await db.run(`
      UPDATE movimientos SET fecha = $1, tipo = $2, bolsillo_id = $3, medio = $4, valor = $5, descripcion = $6,
        concepto_id = $7, deuda_id = $8
      WHERE id = $9 AND usuario_id = $10`,
    [m.fecha, m.tipo, m.bolsillo_id, m.medio, m.valor, m.descripcion, m.concepto_id, m.deuda_id, mid, req.usuario.id]);
    if (!r.rowCount) return res.status(404).json({ error: 'Ese movimiento no existe.' });
    res.json(await movimientoCompleto(req.usuario.id, mid));
  });

  app.delete('/api/movimientos/:id', async (req, res) => {
    const r = await db.run('DELETE FROM movimientos WHERE id = $1 AND usuario_id = $2', [v.id(req.params.id), req.usuario.id]);
    if (!r.rowCount) return res.status(404).json({ error: 'Ese movimiento no existe.' });
    res.json({ ok: true });
  });

  // ---------- Transferencias entre bolsillos ----------
  const SELECT_TRANSF = `
    SELECT t.*, o.nombre AS origen, o.emoji AS origen_emoji, d.nombre AS destino, d.emoji AS destino_emoji
    FROM transferencias t
    JOIN bolsillos o ON o.id = t.origen_id JOIN bolsillos d ON d.id = t.destino_id`;

  app.get('/api/transferencias', async (req, res) => {
    const lector = await quienLeo(db, req, 'todo');
    const params = [lector.uid];
    let extra = '';
    if (req.query.mes) {
      const { desde, hasta } = rangoMes(v.mes(req.query.mes));
      params.push(desde, hasta);
      extra = 'AND t.fecha BETWEEN $2 AND $3';
    }
    res.json(await db.query(`${SELECT_TRANSF} WHERE t.usuario_id = $1 ${extra} ORDER BY t.fecha DESC, t.id DESC`, params));
  });

  app.post('/api/transferencias', async (req, res) => {
    const origen = (await bolsilloPropio(req, req.body.origen_id)).id;
    const destino = (await bolsilloPropio(req, req.body.destino_id)).id;
    if (origen === destino) throw new v.ErrorValidacion('El bolsillo de origen y el de destino deben ser distintos.');
    const r = await db.one(`
      INSERT INTO transferencias (usuario_id, fecha, origen_id, destino_id, monto, descripcion)
      VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [req.usuario.id, v.fecha(req.body.fecha), origen, destino, v.pesos(req.body.monto, 'monto'), v.texto(req.body.descripcion, 'La descripción')]);
    res.status(201).json(await db.one(`${SELECT_TRANSF} WHERE t.id = $1`, [r.id]));
  });

  app.delete('/api/transferencias/:id', async (req, res) => {
    const r = await db.run('DELETE FROM transferencias WHERE id = $1 AND usuario_id = $2', [v.id(req.params.id), req.usuario.id]);
    if (!r.rowCount) return res.status(404).json({ error: 'Esa transferencia no existe.' });
    res.json({ ok: true });
  });

  // ---------- Resumen del mes ----------
  app.get('/api/resumen', async (req, res) => {
    const lector = await quienLeo(db, req, 'todo');
    const hoy = new Date();
    const mesPedido = req.query.mes || `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}`;
    const resumen = await resumenMes(db, lector.uid, v.mes(mesPedido));
    const deudas = await estadoDeudas(db, lector.uid, resumen.hasta);
    resumen.tarjeta = estadoTarjeta(deudas);
    resumen.deudas = deudas.filter((d) => !d.es_tarjeta && (d.activo || d.pendiente));
    res.json(resumen);
  });

  // ---------- Borrar todos los datos del usuario (para empezar de cero) ----------
  // Borra SUS quincenas, repartos, movimientos y transferencias: sus bolsillos quedan en $0.
  // Se conservan los bolsillos, conceptos, deudas y la cuenta. Exige escribir "BORRAR".
  app.post('/api/reiniciar', async (req, res) => {
    if (req.body?.confirmacion !== 'BORRAR') {
      throw new v.ErrorValidacion('Para borrar todo escribe BORRAR en mayúsculas.');
    }
    const uid = req.usuario.id;
    const borrados = await db.transaccion(async (tx) => {
      const contar = async (tabla) => (await tx.one(`SELECT COUNT(*) AS n FROM ${tabla} WHERE usuario_id = $1`, [uid])).n;
      const resumen = { quincenas: await contar('quincenas'), movimientos: await contar('movimientos'), transferencias: await contar('transferencias') };
      await tx.run('DELETE FROM transferencias WHERE usuario_id = $1', [uid]);
      await tx.run('DELETE FROM movimientos WHERE usuario_id = $1', [uid]);
      await tx.run('DELETE FROM quincenas WHERE usuario_id = $1', [uid]); // los repartos se borran en cascada
      return resumen;
    });
    res.json({ ok: true, borrados });
  });

  // Ruta de la API que no existe
  app.use('/api', (req, res) => res.status(404).json({ error: 'Ruta no encontrada.' }));

  // Manejo de errores: convierte cualquier error en una respuesta JSON clara
  const CONFLICTOS = {
    bolsillos_nombre_unico: 'Ya existe un bolsillo con ese nombre.',
    quincenas_fecha_unica: 'Ya registraste una quincena con esa fecha.',
    usuarios_usuario_unico: 'Ese usuario ya existe. Elige otro.',
    conceptos_nombre_unico: 'Ya existe un concepto con ese nombre.',
    deudas_nombre_unico: 'Ya existe una deuda con ese nombre.',
  };
  app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
    if (err instanceof v.ErrorValidacion) return res.status(err.status || 400).json({ error: err.message });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Los datos enviados no son JSON válido.' });
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Lo que enviaste es demasiado grande.' });
    if (err.code === '23505') { // violación de "UNIQUE" en PostgreSQL
      return res.status(409).json({ error: CONFLICTOS[err.constraint] || 'Ese dato ya existe.' });
    }
    if (err.code === '23503') { // algo que se quiere borrar todavía se usa en otro lado
      return res.status(409).json({ error: 'No se puede: todavía hay movimientos que lo usan.' });
    }
    console.error(err);
    res.status(500).json({ error: 'Error interno del servidor.' });
  });

  return app;
}
