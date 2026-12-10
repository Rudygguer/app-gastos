// Hogares: personas que viven juntas pueden VER (nunca editar) las cuentas de las otras.
//
// - Cualquier usuario crea un hogar y comparte su código para que otros se unan.
// - Cada persona está en un solo hogar y decide qué comparte:
//     'todo'    → bolsillos, movimientos, quincenas, deudas y resumen
//     'resumen' → solo los saldos de los bolsillos y las tres cifras
// - Para ver lo de otra persona, el navegador pide las rutas de lectura con ?de=<id>.
//   El servidor revisa en CADA petición que estén en el mismo hogar y qué comparte.
//   Las rutas que guardan o borran nunca usan ?de: siempre trabajan con tus datos.
import { bloque } from './auth.js';
import * as v from './validar.js';

const nuevoCodigoHogar = () => `HOGAR-${bloque(4)}-${bloque(4)}`;

/**
 * ¿De quién son los datos que se van a LEER?
 *   nivel 'resumen' → basta con que la otra persona comparta su resumen
 *   nivel 'todo'    → la otra persona debe compartir todo
 * Devuelve { uid, propio, comparte }.
 */
export async function quienLeo(db, req, nivel = 'todo') {
  const de = req.query.de;
  if (de === undefined || de === '' || Number(de) === req.usuario.id) {
    return { uid: req.usuario.id, propio: true, comparte: 'todo' };
  }
  const otro = v.id(de, 'La persona');
  const fila = await db.one(`
    SELECT o.comparte FROM hogar_miembros yo
    JOIN hogar_miembros o ON o.hogar_id = yo.hogar_id
    WHERE yo.usuario_id = $1 AND o.usuario_id = $2`, [req.usuario.id, otro]);
  if (!fila) throw v.prohibido('No compartes un hogar con esa persona.');
  if (nivel === 'todo' && fila.comparte !== 'todo') throw v.prohibido('Esa persona solo comparte su resumen.');
  return { uid: otro, propio: false, comparte: fila.comparte };
}

/** ¿Estas dos personas están en el mismo hogar? */
export async function mismoHogar(db, a, b) {
  if (a === b) return true;
  return Boolean(await db.one(`
    SELECT 1 FROM hogar_miembros x JOIN hogar_miembros y ON y.hogar_id = x.hogar_id
    WHERE x.usuario_id = $1 AND y.usuario_id = $2`, [a, b]));
}

export function rutasHogar(app, db) {
  // Mi hogar (o null) con sus miembros
  app.get('/api/hogar', async (req, res) => {
    const yo = await db.one(`
      SELECT h.id, h.nombre, h.codigo, m.comparte FROM hogar_miembros m JOIN hogares h ON h.id = m.hogar_id
      WHERE m.usuario_id = $1`, [req.usuario.id]);
    if (!yo) return res.json(null);
    const miembros = await db.query(`
      SELECT u.id, u.usuario, m.comparte, m.unido FROM hogar_miembros m JOIN usuarios u ON u.id = m.usuario_id
      WHERE m.hogar_id = $1 AND u.activo ORDER BY m.unido`, [yo.id]);
    res.json({ ...yo, miembros: miembros.map((m) => ({ ...m, soy_yo: m.id === req.usuario.id })) });
  });

  app.post('/api/hogar', async (req, res) => {
    const nombre = v.texto(req.body?.nombre, 'el nombre del hogar', { max: 40, requerido: true });
    if (await db.one('SELECT 1 FROM hogar_miembros WHERE usuario_id = $1', [req.usuario.id])) {
      throw new v.ErrorValidacion('Ya estás en un hogar. Sal de él para crear otro.');
    }
    await db.transaccion(async (tx) => {
      const h = await tx.one('INSERT INTO hogares (nombre, codigo, creado_por) VALUES ($1, $2, $3) RETURNING id',
        [nombre, nuevoCodigoHogar(), req.usuario.id]);
      await tx.run('INSERT INTO hogar_miembros (usuario_id, hogar_id) VALUES ($1, $2)', [req.usuario.id, h.id]);
    });
    res.status(201).json({ ok: true });
  });

  app.post('/api/hogar/unirse', async (req, res) => {
    const codigo = String(req.body?.codigo || '').trim().toUpperCase().replace(/\s+/g, '');
    if (await db.one('SELECT 1 FROM hogar_miembros WHERE usuario_id = $1', [req.usuario.id])) {
      throw new v.ErrorValidacion('Ya estás en un hogar. Sal de él para unirte a otro.');
    }
    const h = await db.one('SELECT id, nombre FROM hogares WHERE codigo = $1', [codigo]);
    if (!h) throw new v.ErrorValidacion('Ese código de hogar no existe. Revísalo con quien te lo dio.');
    await db.run('INSERT INTO hogar_miembros (usuario_id, hogar_id) VALUES ($1, $2)', [req.usuario.id, h.id]);
    res.json({ nombre: h.nombre });
  });

  // Qué compartes tú con tu hogar
  app.put('/api/hogar/comparto', async (req, res) => {
    const comparte = v.unoDe(req.body?.comparte, ['todo', 'resumen'], 'Lo que compartes');
    const r = await db.run('UPDATE hogar_miembros SET comparte = $1 WHERE usuario_id = $2', [comparte, req.usuario.id]);
    if (!r.rowCount) throw new v.ErrorValidacion('No estás en un hogar.');
    res.json({ ok: true });
  });

  // Código nuevo (el anterior deja de servir), por si se compartió con quien no debía
  app.post('/api/hogar/codigo', async (req, res) => {
    const r = await db.one(`
      UPDATE hogares SET codigo = $1 WHERE id = (SELECT hogar_id FROM hogar_miembros WHERE usuario_id = $2)
      RETURNING codigo`, [nuevoCodigoHogar(), req.usuario.id]);
    if (!r) throw new v.ErrorValidacion('No estás en un hogar.');
    res.json(r);
  });

  app.post('/api/hogar/salir', async (req, res) => {
    await db.transaccion(async (tx) => {
      const m = await tx.one('DELETE FROM hogar_miembros WHERE usuario_id = $1 RETURNING hogar_id', [req.usuario.id]);
      if (!m) throw new v.ErrorValidacion('No estás en un hogar.');
      // Si el hogar queda vacío, se borra
      await tx.run('DELETE FROM hogares h WHERE id = $1 AND NOT EXISTS (SELECT 1 FROM hogar_miembros WHERE hogar_id = h.id)', [m.hogar_id]);
    });
    res.json({ ok: true });
  });
}
