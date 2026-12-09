// La aplicación Express: aquí se definen todas las rutas de la API.
//
// Una "API" es el conjunto de direcciones (rutas) a las que el navegador le pide
// o le envía datos en formato JSON. Ejemplo: GET /api/bolsillos devuelve la lista.
//
// REGLA DE SEGURIDAD: cada consulta lleva "usuario_id = <quien inició sesión>".
// Así nadie puede ver ni tocar los datos de otra persona, aunque adivine un id.
import express from 'express';
import { fileURLToPath } from 'node:url';
import { MEDIOS, TIPOS, crearBolsillosSugeridos } from './db.js';
import { rutasPublicas, rutasCuenta, rutasAdmin, requiereSesion } from './auth.js';
import { saldosBolsillos, estadoTarjeta, resumenMes, rangoMes } from './calculos.js';
import * as v from './validar.js';

const CARPETA_PUBLICA = fileURLToPath(new URL('../public', import.meta.url));

export function crearApp(db) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // en la nube hay un proxy delante (para req.secure y req.ip)
  app.use(express.json({ limit: '100kb' }));

  // Encabezados de seguridad básicos
  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'same-origin',
      'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; frame-ancestors 'none'",
    });
    if (req.secure) res.set('Strict-Transport-Security', 'max-age=31536000');
    next();
  });

  // Archivos de las pantallas (HTML, CSS, JS)
  app.use(express.static(CARPETA_PUBLICA));

  // ---------- Rutas públicas: login, registro, recuperar ----------
  rutasPublicas(app, db);

  // ---------- De aquí en adelante, todo exige sesión ----------
  app.use('/api', requiereSesion(db));
  rutasCuenta(app, db);
  rutasAdmin(app, db);

  app.get('/api/opciones', (req, res) => res.json({ medios: MEDIOS, tipos: TIPOS }));

  // ---------- Inicio ----------
  app.get('/api/inicio', async (req, res) => {
    const uid = req.usuario.id;
    const todos = await saldosBolsillos(db, uid);
    const bolsillos = todos.filter((b) => b.activo || b.saldo !== 0);
    const ultimaQuincena = await db.one('SELECT * FROM quincenas WHERE usuario_id = $1 ORDER BY fecha DESC LIMIT 1', [uid]);
    const ultimos = await db.query(`
      SELECT m.*, b.nombre AS bolsillo, b.emoji AS bolsillo_emoji
      FROM movimientos m JOIN bolsillos b ON b.id = m.bolsillo_id
      WHERE m.usuario_id = $1 ORDER BY m.fecha DESC, m.id DESC LIMIT 5`, [uid]);
    res.json({
      sin_bolsillos: todos.length === 0,
      bolsillos,
      total: bolsillos.reduce((s, b) => s + b.saldo, 0),
      tarjeta: await estadoTarjeta(db, uid),
      ultima_quincena: ultimaQuincena,
      ultimos_movimientos: ultimos,
    });
  });

  // ---------- Bolsillos ----------
  /** Devuelve el bolsillo si existe Y es del usuario; si no, error. */
  const bolsilloPropio = async (req, bid) => {
    const b = await db.one('SELECT * FROM bolsillos WHERE id = $1 AND usuario_id = $2', [v.id(bid, 'bolsillo'), req.usuario.id]);
    if (!b) throw new v.ErrorValidacion('Ese bolsillo no existe.');
    return b;
  };

  app.get('/api/bolsillos', async (req, res) => res.json(await saldosBolsillos(db, req.usuario.id)));

  // Crea los bolsillos sugeridos (solo si el usuario no tiene ninguno)
  app.post('/api/bolsillos/sugeridos', async (req, res) => {
    const creados = await crearBolsillosSugeridos(db, req.usuario.id);
    if (!creados) throw new v.ErrorValidacion('Ya tienes bolsillos. Los sugeridos solo se crean cuando no tienes ninguno.');
    res.status(201).json(await saldosBolsillos(db, req.usuario.id));
  });

  app.post('/api/bolsillos', async (req, res) => {
    const uid = req.usuario.id;
    const nombre = v.texto(req.body.nombre, 'el nombre', { max: 40, requerido: true });
    const emoji = v.emoji(req.body.emoji);
    const esTarjeta = Boolean(req.body.es_tarjeta);
    const nuevo = await db.transaccion(async (tx) => {
      if (esTarjeta) await tx.run('UPDATE bolsillos SET es_tarjeta = false WHERE usuario_id = $1', [uid]);
      const { orden } = await tx.one('SELECT COALESCE(MAX(orden), 0) + 1 AS orden FROM bolsillos WHERE usuario_id = $1', [uid]);
      return tx.one(`INSERT INTO bolsillos (usuario_id, nombre, emoji, orden, es_tarjeta)
                     VALUES ($1, $2, $3, $4, $5) RETURNING *`, [uid, nombre, emoji, orden, esTarjeta]);
    });
    res.status(201).json(nuevo);
  });

  app.put('/api/bolsillos/:id', async (req, res) => {
    const b = await bolsilloPropio(req, req.params.id);
    const nombre = req.body.nombre !== undefined ? v.texto(req.body.nombre, 'el nombre', { max: 40, requerido: true }) : b.nombre;
    const activo = req.body.activo !== undefined ? Boolean(req.body.activo) : b.activo;
    const emoji = req.body.emoji !== undefined ? v.emoji(req.body.emoji) : b.emoji;
    const esTarjeta = req.body.es_tarjeta !== undefined ? Boolean(req.body.es_tarjeta) : b.es_tarjeta;
    const actualizado = await db.transaccion(async (tx) => {
      // Solo puede haber un bolsillo de tarjeta: si marcas este, se desmarca el otro
      if (esTarjeta && !b.es_tarjeta) {
        await tx.run('UPDATE bolsillos SET es_tarjeta = false WHERE usuario_id = $1', [req.usuario.id]);
      }
      return tx.one(`UPDATE bolsillos SET nombre = $1, emoji = $2, activo = $3, es_tarjeta = $4
                     WHERE id = $5 RETURNING *`, [nombre, emoji, activo, esTarjeta, b.id]);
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
    res.json(await db.query(`
      SELECT q.*, COALESCE(SUM(r.monto), 0) AS repartido
      FROM quincenas q LEFT JOIN repartos r ON r.quincena_id = q.id
      WHERE q.usuario_id = $1
      GROUP BY q.id ORDER BY q.fecha DESC`, [req.usuario.id]));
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
    const q = await quincenaCompleta(req.usuario.id, v.id(req.params.id));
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
  async function leerMovimiento(req) {
    const body = req.body;
    const tipo = v.unoDe(body.tipo || 'gasto', TIPOS, 'El tipo');
    const medio = v.unoDe(body.medio, MEDIOS, 'El medio de pago');
    if (tipo === 'pago_tarjeta' && medio === 'Tarjeta') {
      throw new v.ErrorValidacion('La tarjeta se paga desde otra cuenta (Nequi, Débito, Efectivo o Nu).');
    }
    return {
      fecha: v.fecha(body.fecha),
      tipo,
      bolsillo_id: (await bolsilloPropio(req, body.bolsillo_id)).id,
      medio,
      valor: v.pesos(body.valor),
      descripcion: v.texto(body.descripcion, 'La descripción'),
    };
  }

  const movimientoCompleto = (uid, mid) => db.one(`
    SELECT m.*, b.nombre AS bolsillo, b.emoji AS bolsillo_emoji
    FROM movimientos m JOIN bolsillos b ON b.id = m.bolsillo_id
    WHERE m.id = $1 AND m.usuario_id = $2`, [mid, uid]);

  app.get('/api/movimientos', async (req, res) => {
    const filtros = ['m.usuario_id = $1'];
    const params = [req.usuario.id];
    const agregar = (sql, valor) => { params.push(valor); filtros.push(sql.replace('?', `$${params.length}`)); };
    if (req.query.mes) {
      const { desde, hasta } = rangoMes(v.mes(req.query.mes));
      agregar('m.fecha >= ?', desde);
      agregar('m.fecha <= ?', hasta);
    }
    if (req.query.bolsillo) agregar('m.bolsillo_id = ?', v.id(req.query.bolsillo, 'bolsillo'));
    if (req.query.medio) agregar('m.medio = ?', v.unoDe(req.query.medio, MEDIOS, 'El medio'));
    if (req.query.tipo) agregar('m.tipo = ?', v.unoDe(req.query.tipo, TIPOS, 'El tipo'));
    res.json(await db.query(`
      SELECT m.*, b.nombre AS bolsillo, b.emoji AS bolsillo_emoji
      FROM movimientos m JOIN bolsillos b ON b.id = m.bolsillo_id
      WHERE ${filtros.join(' AND ')} ORDER BY m.fecha DESC, m.id DESC LIMIT 1000`, params));
  });

  app.get('/api/movimientos/:id', async (req, res) => {
    const m = await movimientoCompleto(req.usuario.id, v.id(req.params.id));
    if (!m) return res.status(404).json({ error: 'Ese movimiento no existe.' });
    res.json(m);
  });

  app.post('/api/movimientos', async (req, res) => {
    const m = await leerMovimiento(req);
    const r = await db.one(`
      INSERT INTO movimientos (usuario_id, fecha, tipo, bolsillo_id, medio, valor, descripcion)
      VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [req.usuario.id, m.fecha, m.tipo, m.bolsillo_id, m.medio, m.valor, m.descripcion]);
    res.status(201).json(await movimientoCompleto(req.usuario.id, r.id));
  });

  app.put('/api/movimientos/:id', async (req, res) => {
    const mid = v.id(req.params.id);
    const m = await leerMovimiento(req);
    const r = await db.run(`
      UPDATE movimientos SET fecha = $1, tipo = $2, bolsillo_id = $3, medio = $4, valor = $5, descripcion = $6
      WHERE id = $7 AND usuario_id = $8`,
    [m.fecha, m.tipo, m.bolsillo_id, m.medio, m.valor, m.descripcion, mid, req.usuario.id]);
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
    const params = [req.usuario.id];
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
    const hoy = new Date();
    const mesPedido = req.query.mes || `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}`;
    const resumen = await resumenMes(db, req.usuario.id, v.mes(mesPedido));
    resumen.tarjeta = await estadoTarjeta(db, req.usuario.id, resumen.hasta);
    res.json(resumen);
  });

  // ---------- Borrar todos los datos del usuario (para empezar de cero) ----------
  // Borra SUS quincenas, repartos, movimientos y transferencias: sus bolsillos quedan en $0.
  // Se conservan los bolsillos y la cuenta. Exige escribir "BORRAR".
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
  };
  app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
    if (err instanceof v.ErrorValidacion) return res.status(err.status || 400).json({ error: err.message });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Los datos enviados no son JSON válido.' });
    if (err.code === '23505') { // violación de "UNIQUE" en PostgreSQL
      return res.status(409).json({ error: CONFLICTOS[err.constraint] || 'Ese dato ya existe.' });
    }
    console.error(err);
    res.status(500).json({ error: 'Error interno del servidor.' });
  });

  return app;
}
