// La aplicación Express: aquí se definen todas las rutas de la API.
//
// Una "API" es el conjunto de direcciones (rutas) a las que el navegador le pide
// o le envía datos en formato JSON. Ejemplo: GET /api/bolsillos devuelve la lista.
import express from 'express';
import { fileURLToPath } from 'node:url';
import { MEDIOS, TIPOS, transaccion } from './db.js';
import { rutasAuth, requiereSesion } from './auth.js';
import { saldosBolsillos, estadoTarjeta, resumenMes, rangoMes } from './calculos.js';
import * as v from './validar.js';

const CARPETA_PUBLICA = fileURLToPath(new URL('../public', import.meta.url));

export function crearApp(db) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // en la nube suele haber un proxy delante (para req.secure)
  app.use(express.json({ limit: '100kb' }));

  // Encabezados de seguridad básicos
  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'same-origin',
      'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; frame-ancestors 'none'",
    });
    next();
  });

  // Archivos de las pantallas (HTML, CSS, JS)
  app.use(express.static(CARPETA_PUBLICA));

  // ---------- Rutas públicas ----------
  rutasAuth(app, db);

  // ---------- De aquí en adelante, todo exige sesión ----------
  app.use('/api', requiereSesion(db));

  app.get('/api/yo', (req, res) => res.json(req.usuario));
  app.get('/api/opciones', (req, res) => res.json({ medios: MEDIOS, tipos: TIPOS }));

  // ---------- Inicio ----------
  app.get('/api/inicio', (req, res) => {
    const bolsillos = saldosBolsillos(db).filter((b) => b.activo || b.saldo !== 0);
    const ultimaQuincena = db.prepare('SELECT * FROM quincenas ORDER BY fecha DESC LIMIT 1').get() || null;
    const ultimos = db.prepare(`
      SELECT m.*, b.nombre AS bolsillo, b.emoji AS bolsillo_emoji FROM movimientos m JOIN bolsillos b ON b.id = m.bolsillo_id
      ORDER BY m.fecha DESC, m.id DESC LIMIT 5`).all();
    res.json({
      bolsillos,
      total: bolsillos.reduce((s, b) => s + b.saldo, 0),
      tarjeta: estadoTarjeta(db),
      ultima_quincena: ultimaQuincena,
      ultimos_movimientos: ultimos,
    });
  });

  // ---------- Bolsillos ----------
  const bolsilloExiste = (bid) => {
    const b = db.prepare('SELECT * FROM bolsillos WHERE id = ?').get(v.id(bid, 'bolsillo'));
    if (!b) throw new v.ErrorValidacion('Ese bolsillo no existe.');
    return b;
  };

  app.get('/api/bolsillos', (req, res) => res.json(saldosBolsillos(db)));

  app.post('/api/bolsillos', (req, res) => {
    const nombre = v.texto(req.body.nombre, 'el nombre', { max: 40, requerido: true });
    const emoji = v.emoji(req.body.emoji);
    const { orden } = db.prepare('SELECT COALESCE(MAX(orden), 0) + 1 AS orden FROM bolsillos').get();
    const r = db.prepare('INSERT INTO bolsillos (nombre, emoji, orden) VALUES (?, ?, ?)').run(nombre, emoji, orden);
    res.status(201).json(db.prepare('SELECT * FROM bolsillos WHERE id = ?').get(r.lastInsertRowid));
  });

  app.put('/api/bolsillos/:id', (req, res) => {
    const b = bolsilloExiste(req.params.id);
    const nombre = req.body.nombre !== undefined ? v.texto(req.body.nombre, 'el nombre', { max: 40, requerido: true }) : b.nombre;
    const activo = req.body.activo !== undefined ? (req.body.activo ? 1 : 0) : b.activo;
    const emoji = req.body.emoji !== undefined ? v.emoji(req.body.emoji) : b.emoji;
    db.prepare('UPDATE bolsillos SET nombre = ?, emoji = ?, activo = ? WHERE id = ?').run(nombre, emoji, activo, b.id);
    res.json(db.prepare('SELECT * FROM bolsillos WHERE id = ?').get(b.id));
  });

  // Sube o baja un bolsillo en la lista (intercambia su orden con el vecino)
  app.post('/api/bolsillos/:id/mover', (req, res) => {
    const b = bolsilloExiste(req.params.id);
    const dir = v.unoDe(req.body.direccion, ['arriba', 'abajo'], 'La dirección');
    const lista = db.prepare('SELECT id, orden FROM bolsillos ORDER BY orden, nombre').all();
    const i = lista.findIndex((x) => x.id === b.id);
    const j = dir === 'arriba' ? i - 1 : i + 1;
    if (j >= 0 && j < lista.length) {
      [lista[i], lista[j]] = [lista[j], lista[i]];
      transaccion(db, () => {
        const upd = db.prepare('UPDATE bolsillos SET orden = ? WHERE id = ?');
        lista.forEach((x, k) => upd.run(k + 1, x.id));
      });
    }
    res.json({ ok: true });
  });

  // ---------- Quincenas ----------
  function leerQuincena(body) {
    const fecha = v.fecha(body.fecha);
    if (!['01', '15'].includes(fecha.slice(8))) {
      throw new v.ErrorValidacion('La quincena debe ser el día 1 o el día 15 del mes.');
    }
    const sueldo = v.pesos(body.sueldo, 'sueldo', { positivo: false });
    const nota = v.texto(body.nota, 'La nota');
    if (!Array.isArray(body.repartos)) throw new v.ErrorValidacion('Faltan los repartos.');
    const vistos = new Set();
    const repartos = body.repartos
      .map((r) => ({ bolsillo_id: bolsilloExiste(r.bolsillo_id).id, monto: v.pesos(r.monto ?? 0, 'monto', { positivo: false }) }))
      .filter((r) => {
        if (vistos.has(r.bolsillo_id)) throw new v.ErrorValidacion('Hay un bolsillo repetido en el reparto.');
        vistos.add(r.bolsillo_id);
        return r.monto > 0;
      });
    const total = repartos.reduce((s, r) => s + r.monto, 0);
    if (total !== sueldo) {
      const dif = sueldo - total;
      throw new v.ErrorValidacion(dif > 0
        ? `Faltan $${dif.toLocaleString('es-CO')} por repartir. El reparto debe cuadrar con el sueldo.`
        : `Repartiste $${(-dif).toLocaleString('es-CO')} de más. El reparto debe cuadrar con el sueldo.`);
    }
    return { fecha, sueldo, nota, repartos };
  }

  function guardarRepartos(quincenaId, repartos) {
    db.prepare('DELETE FROM repartos WHERE quincena_id = ?').run(quincenaId);
    const ins = db.prepare('INSERT INTO repartos (quincena_id, bolsillo_id, monto) VALUES (?, ?, ?)');
    for (const r of repartos) ins.run(quincenaId, r.bolsillo_id, r.monto);
  }

  function quincenaCompleta(qid) {
    const q = db.prepare('SELECT * FROM quincenas WHERE id = ?').get(qid);
    if (!q) return null;
    q.repartos = db.prepare(`
      SELECT r.bolsillo_id, r.monto, b.nombre, b.emoji FROM repartos r JOIN bolsillos b ON b.id = r.bolsillo_id
      WHERE r.quincena_id = ? ORDER BY b.orden`).all(qid);
    return q;
  }

  app.get('/api/quincenas', (req, res) => {
    res.json(db.prepare(`
      SELECT q.*, COALESCE(SUM(r.monto), 0) AS repartido
      FROM quincenas q LEFT JOIN repartos r ON r.quincena_id = q.id
      GROUP BY q.id ORDER BY q.fecha DESC`).all());
  });

  // Sugiere la próxima quincena y muestra lo que repartiste la vez anterior
  app.get('/api/quincenas/siguiente', (req, res) => {
    const ultima = db.prepare('SELECT * FROM quincenas ORDER BY fecha DESC LIMIT 1').get();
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
    res.json({ fecha, anterior: ultima ? quincenaCompleta(ultima.id) : null });
  });

  app.get('/api/quincenas/:id', (req, res) => {
    const q = quincenaCompleta(v.id(req.params.id));
    if (!q) return res.status(404).json({ error: 'Esa quincena no existe.' });
    res.json(q);
  });

  app.post('/api/quincenas', (req, res) => {
    const q = leerQuincena(req.body);
    const id = transaccion(db, () => {
      const r = db.prepare('INSERT INTO quincenas (fecha, sueldo, nota) VALUES (?, ?, ?)').run(q.fecha, q.sueldo, q.nota);
      guardarRepartos(r.lastInsertRowid, q.repartos);
      return r.lastInsertRowid;
    });
    res.status(201).json(quincenaCompleta(id));
  });

  app.put('/api/quincenas/:id', (req, res) => {
    const qid = v.id(req.params.id);
    if (!db.prepare('SELECT id FROM quincenas WHERE id = ?').get(qid)) {
      return res.status(404).json({ error: 'Esa quincena no existe.' });
    }
    const q = leerQuincena(req.body);
    transaccion(db, () => {
      db.prepare('UPDATE quincenas SET fecha = ?, sueldo = ?, nota = ? WHERE id = ?').run(q.fecha, q.sueldo, q.nota, qid);
      guardarRepartos(qid, q.repartos);
    });
    res.json(quincenaCompleta(qid));
  });

  app.delete('/api/quincenas/:id', (req, res) => {
    const r = db.prepare('DELETE FROM quincenas WHERE id = ?').run(v.id(req.params.id));
    if (!r.changes) return res.status(404).json({ error: 'Esa quincena no existe.' });
    res.json({ ok: true });
  });

  // ---------- Movimientos ----------
  function leerMovimiento(body) {
    const tipo = v.unoDe(body.tipo || 'gasto', TIPOS, 'El tipo');
    const medio = v.unoDe(body.medio, MEDIOS, 'El medio de pago');
    if (tipo === 'pago_tarjeta' && medio === 'Tarjeta') {
      throw new v.ErrorValidacion('La tarjeta se paga desde otra cuenta (Nequi, Débito, Efectivo o Nu).');
    }
    return {
      fecha: v.fecha(body.fecha),
      tipo,
      bolsillo_id: bolsilloExiste(body.bolsillo_id).id,
      medio,
      valor: v.pesos(body.valor),
      descripcion: v.texto(body.descripcion, 'La descripción'),
    };
  }

  const movimientoCompleto = (mid) => db.prepare(`
    SELECT m.*, b.nombre AS bolsillo, b.emoji AS bolsillo_emoji FROM movimientos m JOIN bolsillos b ON b.id = m.bolsillo_id
    WHERE m.id = ?`).get(mid);

  app.get('/api/movimientos', (req, res) => {
    const filtros = [];
    const params = [];
    if (req.query.mes) {
      const { desde, hasta } = rangoMes(v.mes(req.query.mes));
      filtros.push('m.fecha BETWEEN ? AND ?');
      params.push(desde, hasta);
    }
    if (req.query.bolsillo) { filtros.push('m.bolsillo_id = ?'); params.push(v.id(req.query.bolsillo, 'bolsillo')); }
    if (req.query.medio) { filtros.push('m.medio = ?'); params.push(v.unoDe(req.query.medio, MEDIOS, 'El medio')); }
    if (req.query.tipo) { filtros.push('m.tipo = ?'); params.push(v.unoDe(req.query.tipo, TIPOS, 'El tipo')); }
    const where = filtros.length ? 'WHERE ' + filtros.join(' AND ') : '';
    res.json(db.prepare(`
      SELECT m.*, b.nombre AS bolsillo, b.emoji AS bolsillo_emoji FROM movimientos m JOIN bolsillos b ON b.id = m.bolsillo_id
      ${where} ORDER BY m.fecha DESC, m.id DESC LIMIT 1000`).all(...params));
  });

  app.get('/api/movimientos/:id', (req, res) => {
    const m = movimientoCompleto(v.id(req.params.id));
    if (!m) return res.status(404).json({ error: 'Ese movimiento no existe.' });
    res.json(m);
  });

  app.post('/api/movimientos', (req, res) => {
    const m = leerMovimiento(req.body);
    const r = db.prepare(`
      INSERT INTO movimientos (fecha, tipo, bolsillo_id, medio, valor, descripcion)
      VALUES (:fecha, :tipo, :bolsillo_id, :medio, :valor, :descripcion)`).run(m);
    res.status(201).json(movimientoCompleto(r.lastInsertRowid));
  });

  app.put('/api/movimientos/:id', (req, res) => {
    const mid = v.id(req.params.id);
    const m = leerMovimiento(req.body);
    const r = db.prepare(`
      UPDATE movimientos SET fecha = :fecha, tipo = :tipo, bolsillo_id = :bolsillo_id,
        medio = :medio, valor = :valor, descripcion = :descripcion WHERE id = :id`).run({ ...m, id: mid });
    if (!r.changes) return res.status(404).json({ error: 'Ese movimiento no existe.' });
    res.json(movimientoCompleto(mid));
  });

  app.delete('/api/movimientos/:id', (req, res) => {
    const r = db.prepare('DELETE FROM movimientos WHERE id = ?').run(v.id(req.params.id));
    if (!r.changes) return res.status(404).json({ error: 'Ese movimiento no existe.' });
    res.json({ ok: true });
  });

  // ---------- Transferencias entre bolsillos ----------
  const transferenciaCompleta = (tid) => db.prepare(`
    SELECT t.*, o.nombre AS origen, o.emoji AS origen_emoji, d.nombre AS destino, d.emoji AS destino_emoji FROM transferencias t
    JOIN bolsillos o ON o.id = t.origen_id JOIN bolsillos d ON d.id = t.destino_id
    WHERE t.id = ?`).get(tid);

  app.get('/api/transferencias', (req, res) => {
    let where = '';
    const params = [];
    if (req.query.mes) {
      const { desde, hasta } = rangoMes(v.mes(req.query.mes));
      where = 'WHERE t.fecha BETWEEN ? AND ?';
      params.push(desde, hasta);
    }
    res.json(db.prepare(`
      SELECT t.*, o.nombre AS origen, o.emoji AS origen_emoji, d.nombre AS destino, d.emoji AS destino_emoji FROM transferencias t
      JOIN bolsillos o ON o.id = t.origen_id JOIN bolsillos d ON d.id = t.destino_id
      ${where} ORDER BY t.fecha DESC, t.id DESC`).all(...params));
  });

  app.post('/api/transferencias', (req, res) => {
    const origen = bolsilloExiste(req.body.origen_id).id;
    const destino = bolsilloExiste(req.body.destino_id).id;
    if (origen === destino) throw new v.ErrorValidacion('El bolsillo de origen y el de destino deben ser distintos.');
    const t = {
      fecha: v.fecha(req.body.fecha),
      origen_id: origen,
      destino_id: destino,
      monto: v.pesos(req.body.monto, 'monto'),
      descripcion: v.texto(req.body.descripcion, 'La descripción'),
    };
    const r = db.prepare(`
      INSERT INTO transferencias (fecha, origen_id, destino_id, monto, descripcion)
      VALUES (:fecha, :origen_id, :destino_id, :monto, :descripcion)`).run(t);
    res.status(201).json(transferenciaCompleta(r.lastInsertRowid));
  });

  app.delete('/api/transferencias/:id', (req, res) => {
    const r = db.prepare('DELETE FROM transferencias WHERE id = ?').run(v.id(req.params.id));
    if (!r.changes) return res.status(404).json({ error: 'Esa transferencia no existe.' });
    res.json({ ok: true });
  });

  // ---------- Resumen del mes ----------
  app.get('/api/resumen', (req, res) => {
    const hoy = new Date();
    const mesPedido = req.query.mes || `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}`;
    const resumen = resumenMes(db, v.mes(mesPedido));
    resumen.tarjeta = estadoTarjeta(db, resumen.hasta);
    res.json(resumen);
  });

  // ---------- Borrar todos los datos (para empezar de cero) ----------
  // Borra quincenas, repartos, movimientos y transferencias: todos los bolsillos quedan en $0.
  // Se conservan los bolsillos (nombres y orden) y los usuarios.
  // Exige escribir "BORRAR" para que no se haga por accidente.
  app.post('/api/reiniciar', (req, res) => {
    if (req.body?.confirmacion !== 'BORRAR') {
      throw new v.ErrorValidacion('Para borrar todo escribe BORRAR en mayúsculas.');
    }
    const borrados = transaccion(db, () => {
      const contar = (tabla) => db.prepare(`SELECT COUNT(*) AS n FROM ${tabla}`).get().n;
      const resumen = { quincenas: contar('quincenas'), movimientos: contar('movimientos'), transferencias: contar('transferencias') };
      db.exec('DELETE FROM transferencias; DELETE FROM movimientos; DELETE FROM repartos; DELETE FROM quincenas;');
      return resumen;
    });
    res.json({ ok: true, borrados });
  });

  // Ruta de la API que no existe
  app.use('/api', (req, res) => res.status(404).json({ error: 'Ruta no encontrada.' }));

  // Manejo de errores: convierte cualquier error en una respuesta JSON clara
  app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
    if (err instanceof v.ErrorValidacion) return res.status(400).json({ error: err.message });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Los datos enviados no son JSON válido.' });
    if (String(err.message).includes('UNIQUE constraint failed: bolsillos.nombre')) {
      return res.status(409).json({ error: 'Ya existe un bolsillo con ese nombre.' });
    }
    if (String(err.message).includes('UNIQUE constraint failed: quincenas.fecha')) {
      return res.status(409).json({ error: 'Ya registraste una quincena con esa fecha.' });
    }
    console.error(err);
    res.status(500).json({ error: 'Error interno del servidor.' });
  });

  return app;
}
