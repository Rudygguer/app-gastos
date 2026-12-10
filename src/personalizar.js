// Personalización: colores e imágenes de fondo de cada usuario.
//
// Las imágenes que suben las personas se guardan en la base de datos (Supabase),
// ya achicadas por el navegador para que pesen poco. Los fondos de la "galería"
// son archivos de la app (public/fondos/).
//
// Un fondo se guarda como texto:  'galeria:oceano'  o  'imagen:12'
import express from 'express';
import { FONDOS_GALERIA } from './db.js';
import { mismoHogar } from './hogares.js';
import * as v from './validar.js';

const MAX_BYTES = 700 * 1024;   // ~700 KB por imagen (el navegador las deja en ~150 KB)
const MAX_IMAGENES = 30;        // por usuario

/** Revisa que un fondo sea de la galería o una imagen tuya. */
export async function validarFondo(db, usuarioId, valor) {
  if (valor === undefined || valor === null || valor === '') return null;
  const t = String(valor);
  if (t.startsWith('galeria:') && FONDOS_GALERIA.includes(t.slice(8))) return t;
  const m = /^imagen:(\d+)$/.exec(t);
  if (m && await db.one('SELECT 1 FROM imagenes WHERE id = $1 AND usuario_id = $2', [Number(m[1]), usuarioId])) return t;
  throw new v.ErrorValidacion('Ese fondo no existe.');
}

/** ¿Los bytes son de verdad una imagen JPG, PNG o WEBP? (no basta con lo que diga el navegador) */
function tipoReal(buf) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

export const RUTA_SUBIR_IMAGEN = '/api/imagenes';

export function rutasPersonalizar(app, db) {
  app.get('/api/preferencias', async (req, res) => {
    res.json(await db.one('SELECT color_principal, color_botones, fondo, color_auto, fondo_ajuste FROM usuarios WHERE id = $1', [req.usuario.id]));
  });

  // color_auto: si es true, el navegador saca el color principal de la imagen de fondo
  // (lo calcula el navegador porque es quien tiene la imagen dibujada) y lo envía aquí.
  app.put('/api/preferencias', async (req, res) => {
    const b = req.body || {};
    const actual = await db.one('SELECT color_auto, fondo_ajuste FROM usuarios WHERE id = $1', [req.usuario.id]);
    const fila = await db.one(`
      UPDATE usuarios SET color_principal = $1, color_botones = $2, fondo = $3, color_auto = $4, fondo_ajuste = $5 WHERE id = $6
      RETURNING color_principal, color_botones, fondo, color_auto, fondo_ajuste`,
    [v.color(b.color_principal), v.color(b.color_botones), await validarFondo(db, req.usuario.id, b.fondo),
      b.color_auto === undefined ? actual.color_auto : Boolean(b.color_auto),
      b.fondo_ajuste === undefined ? actual.fondo_ajuste : v.unoDe(b.fondo_ajuste, ['llenar', 'completa'], 'El ajuste del fondo'),
      req.usuario.id]);
    res.json(fila);
  });

  // ---------- Imágenes ----------
  app.get('/api/imagenes', async (req, res) => {
    res.json(await db.query('SELECT id, creado FROM imagenes WHERE usuario_id = $1 ORDER BY id DESC', [req.usuario.id]));
  });

  // Este es el único lugar que acepta datos grandes (una imagen en base64)
  app.post(RUTA_SUBIR_IMAGEN, express.json({ limit: '1mb' }), async (req, res) => {
    const datos = Buffer.from(String(req.body?.datos || ''), 'base64');
    if (!datos.length) throw new v.ErrorValidacion('No llegó ninguna imagen.');
    if (datos.length > MAX_BYTES) throw new v.ErrorValidacion('La imagen es muy pesada (máximo 700 KB).');
    const tipo = tipoReal(datos);
    if (!tipo) throw new v.ErrorValidacion('Solo se aceptan imágenes JPG, PNG o WEBP.');
    const { n } = await db.one('SELECT COUNT(*) AS n FROM imagenes WHERE usuario_id = $1', [req.usuario.id]);
    if (n >= MAX_IMAGENES) throw new v.ErrorValidacion(`Ya tienes ${MAX_IMAGENES} imágenes. Borra alguna antes de subir otra.`);
    const fila = await db.one('INSERT INTO imagenes (usuario_id, tipo, datos) VALUES ($1, $2, $3) RETURNING id',
      [req.usuario.id, tipo, datos]);
    res.status(201).json({ id: fila.id, fondo: `imagen:${fila.id}` });
  });

  // Ver una imagen: la tuya, o la de alguien de tu hogar
  app.get('/api/imagenes/:id', async (req, res) => {
    const img = await db.one('SELECT usuario_id, tipo, datos FROM imagenes WHERE id = $1', [v.id(req.params.id)]);
    if (!img || !await mismoHogar(db, req.usuario.id, img.usuario_id)) {
      return res.status(404).json({ error: 'Esa imagen no existe.' });
    }
    res.set({ 'Content-Type': img.tipo, 'Cache-Control': 'private, max-age=31536000, immutable' });
    res.send(Buffer.from(img.datos));
  });

  app.delete('/api/imagenes/:id', async (req, res) => {
    const iid = v.id(req.params.id);
    const fondo = `imagen:${iid}`;
    const borrada = await db.transaccion(async (tx) => {
      const r = await tx.run('DELETE FROM imagenes WHERE id = $1 AND usuario_id = $2', [iid, req.usuario.id]);
      if (!r.rowCount) return false;
      // Quita esa imagen de donde se estuviera usando
      await tx.run('UPDATE usuarios SET fondo = NULL WHERE id = $1 AND fondo = $2', [req.usuario.id, fondo]);
      await tx.run('UPDATE bolsillos SET fondo = NULL WHERE usuario_id = $1 AND fondo = $2', [req.usuario.id, fondo]);
      return true;
    });
    if (!borrada) return res.status(404).json({ error: 'Esa imagen no existe.' });
    res.json({ ok: true });
  });
}
