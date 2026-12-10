// Cuentas de usuario: inicio de sesión, registro con invitación, recuperación
// de contraseña y administración.
//
// - Las contraseñas se guardan cifradas con scrypt (módulo crypto de Node).
//   Nunca se guarda la contraseña real: solo un "hash" del que no se puede volver atrás.
// - Al iniciar sesión se crea un token aleatorio. El navegador lo recibe en una cookie
//   "httpOnly" (JavaScript no la puede leer) y en la base de datos se guarda cifrado.
// - Sin correo, "olvidé mi contraseña" funciona con un CÓDIGO DE RECUPERACIÓN que cada
//   persona recibe al registrarse, o con una contraseña temporal que da quien administra.
import { randomBytes, randomInt, scryptSync, timingSafeEqual, createHash } from 'node:crypto';
import * as v from './validar.js';

const DURACION_SESION_DIAS = 30;
const DIAS_INVITACION = 7;
const COOKIE = 'sesion';
const MIN_CONTRASENA = 12;

// ---------- Cifrado ----------
export function cifrar(texto, sal = randomBytes(16).toString('hex')) {
  return { hash: scryptSync(texto, sal, 64).toString('hex'), sal };
}

export function verificar(texto, hash, sal) {
  if (!hash || !sal) return false;
  const calculado = scryptSync(texto, sal, 64);
  const guardado = Buffer.from(hash, 'hex');
  // timingSafeEqual compara sin dar pistas por el tiempo que tarda
  return calculado.length === guardado.length && timingSafeEqual(calculado, guardado);
}

const sha256 = (t) => createHash('sha256').update(t).digest('hex');

// Letras y números fáciles de leer (sin 0/O ni 1/I/L, que se confunden)
const ALFABETO = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export function bloque(n) {
  let s = '';
  for (let i = 0; i < n; i++) s += ALFABETO[randomInt(ALFABETO.length)];
  return s;
}
/** Código de recuperación: 'K7QM-2XPA-9RTD-HC4N' */
const nuevoCodigoRecuperacion = () => [bloque(4), bloque(4), bloque(4), bloque(4)].join('-');
/** Código de invitación: 'GASTOS-7F3K-92QX' */
const nuevoCodigoInvitacion = () => `GASTOS-${bloque(4)}-${bloque(4)}`;
/** Contraseña temporal que da quien administra: 'temp-ABCD-EFGH-JKMN' */
const nuevaTemporal = () => `temp-${bloque(4)}-${bloque(4)}-${bloque(4)}`;

/** Normaliza lo que escribe la persona: sin espacios y en mayúsculas. */
const limpiarCodigo = (c) => String(c || '').trim().toUpperCase().replace(/\s+/g, '');

// ---------- Validaciones ----------
export function validarUsuario(usuario) {
  const u = String(usuario || '').trim();
  if (!/^[a-zA-Z0-9._-]{3,30}$/.test(u)) {
    throw new v.ErrorValidacion('El usuario debe tener de 3 a 30 letras o números (sin espacios ni tildes; se permiten . _ -).');
  }
  return u;
}

export function validarContrasena(contrasena) {
  const c = String(contrasena || '');
  if (c.length < MIN_CONTRASENA) {
    throw new v.ErrorValidacion(`La contraseña debe tener al menos ${MIN_CONTRASENA} caracteres. Tip: usa una frase como "mercado-gatos-quincena-azul".`);
  }
  if (c.length > 200) throw new v.ErrorValidacion('La contraseña es demasiado larga.');
  return c;
}

// ---------- Crear usuario ----------
/**
 * Crea un usuario y devuelve { id, usuario, codigoRecuperacion }.
 * El código de recuperación solo se puede ver en este momento: después queda cifrado.
 */
export async function crearUsuario(db, { usuario, contrasena, esAdmin = false, invitadoPor = null }) {
  const u = validarUsuario(usuario);
  const { hash, sal } = cifrar(validarContrasena(contrasena));
  const codigoRecuperacion = nuevoCodigoRecuperacion();
  const rec = cifrar(codigoRecuperacion);
  const fila = await db.one(`
    INSERT INTO usuarios (usuario, hash, sal, es_admin, invitado_por, recuperacion_hash, recuperacion_sal)
    VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id, usuario`,
  [u, hash, sal, esAdmin, invitadoPor, rec.hash, rec.sal]);
  return { ...fila, codigoRecuperacion };
}

/** Cambia la contraseña de un usuario y cierra todas sus otras sesiones. */
export async function ponerContrasena(db, usuarioId, contrasena, { temporal = false, salvoToken = null } = {}) {
  const { hash, sal } = cifrar(validarContrasena(contrasena));
  await db.run('UPDATE usuarios SET hash = $1, sal = $2, debe_cambiar = $3 WHERE id = $4', [hash, sal, temporal, usuarioId]);
  await db.run('DELETE FROM sesiones WHERE usuario_id = $1 AND token_hash IS DISTINCT FROM $2', [usuarioId, salvoToken]);
}

async function nuevoCodigoParaUsuario(db, usuarioId) {
  const codigo = nuevoCodigoRecuperacion();
  const { hash, sal } = cifrar(codigo);
  await db.run('UPDATE usuarios SET recuperacion_hash = $1, recuperacion_sal = $2 WHERE id = $3', [hash, sal, usuarioId]);
  return codigo;
}

// ---------- Cookies y sesiones ----------
function leerCookies(req) {
  const cookies = {};
  for (const parte of (req.headers.cookie || '').split(';')) {
    const i = parte.indexOf('=');
    if (i > 0) cookies[parte.slice(0, i).trim()] = decodeURIComponent(parte.slice(i + 1).trim());
  }
  return cookies;
}

async function abrirSesion(db, req, res, usuarioId) {
  const token = randomBytes(32).toString('hex');
  const expira = new Date(Date.now() + DURACION_SESION_DIAS * 86400000);
  await db.run('DELETE FROM sesiones WHERE expira < now()');
  await db.run('INSERT INTO sesiones (token_hash, usuario_id, expira) VALUES ($1, $2, $3)', [sha256(token), usuarioId, expira]);
  await db.run('UPDATE usuarios SET ultimo_ingreso = now() WHERE id = $1', [usuarioId]);
  res.cookie(COOKIE, token, {
    httpOnly: true,        // JavaScript del navegador no puede leerla
    sameSite: 'strict',    // no se envía desde otros sitios (protege contra CSRF)
    secure: req.secure,    // en la nube (https) solo viaja cifrada
    maxAge: DURACION_SESION_DIAS * 86400000,
  });
}

// Límite de intentos: máximo 10 fallos cada 15 minutos por IP y por acción.
const intentos = new Map();
function limitar(req, accion) {
  const clave = `${accion}:${req.ip}`;
  const ahora = Date.now();
  const lista = (intentos.get(clave) || []).filter((t) => ahora - t < 15 * 60 * 1000);
  intentos.set(clave, lista);
  if (lista.length >= 10) {
    const e = new v.ErrorValidacion('Demasiados intentos. Espera 15 minutos y vuelve a intentar.');
    e.status = 429;
    throw e;
  }
  return () => lista.push(ahora); // llamar cuando el intento falla
}

const datosYo = (u) => ({
  id: u.id, usuario: u.usuario, es_admin: u.es_admin, debe_cambiar: u.debe_cambiar,
  color_principal: u.color_principal, color_botones: u.color_botones, fondo: u.fondo, color_auto: u.color_auto, fondo_ajuste: u.fondo_ajuste,
});

// ===========================================================================
// RUTAS PÚBLICAS (sin sesión)
// ===========================================================================
export function rutasPublicas(app, db) {
  app.post('/api/login', async (req, res) => {
    const fallo = limitar(req, 'login');
    const { usuario, contrasena } = req.body || {};
    const u = await db.one('SELECT * FROM usuarios WHERE lower(usuario) = lower($1)', [String(usuario || '').trim()]);
    if (!u || !verificar(String(contrasena || ''), u.hash, u.sal)) {
      fallo();
      return res.status(401).json({ error: 'Usuario o contraseña incorrectos.' });
    }
    if (!u.activo) return res.status(403).json({ error: 'Esta cuenta está desactivada. Habla con quien administra la app.' });
    await abrirSesion(db, req, res, u.id);
    res.json(datosYo(u));
  });

  app.post('/api/logout', async (req, res) => {
    const token = leerCookies(req)[COOKIE];
    if (token) await db.run('DELETE FROM sesiones WHERE token_hash = $1', [sha256(token)]);
    res.clearCookie(COOKIE);
    res.json({ ok: true });
  });

  // Registro con código de invitación
  app.post('/api/registro', async (req, res) => {
    const fallo = limitar(req, 'registro');
    const codigo = limpiarCodigo(req.body?.codigo);
    const usuario = validarUsuario(req.body?.usuario);
    const contrasena = validarContrasena(req.body?.contrasena);

    const nuevo = await db.transaccion(async (tx) => {
      // FOR UPDATE: bloquea la invitación mientras la usamos, para que no se use dos veces
      const inv = await tx.one('SELECT * FROM invitaciones WHERE codigo = $1 FOR UPDATE', [codigo]);
      if (!inv || inv.anulada || inv.usado_por || new Date(inv.vence) < new Date()) {
        fallo();
        throw new v.ErrorValidacion('Ese código de invitación no es válido, ya se usó o ya venció.');
      }
      const existe = await tx.one('SELECT 1 FROM usuarios WHERE lower(usuario) = lower($1)', [usuario]);
      if (existe) throw new v.ErrorValidacion('Ese usuario ya existe. Elige otro.');
      const creado = await crearUsuario(tx, { usuario, contrasena, invitadoPor: inv.creado_por });
      await tx.run('UPDATE invitaciones SET usado_por = $1, usado_en = now() WHERE id = $2', [creado.id, inv.id]);
      return creado;
    });

    await abrirSesion(db, req, res, nuevo.id);
    res.status(201).json({ usuario: nuevo.usuario, codigo_recuperacion: nuevo.codigoRecuperacion });
  });

  // Olvidé mi contraseña: usuario + código de recuperación → contraseña nueva
  app.post('/api/recuperar', async (req, res) => {
    const fallo = limitar(req, 'recuperar');
    const { usuario, codigo_recuperacion: codigo } = req.body || {};
    const nueva = validarContrasena(req.body?.nueva);
    const u = await db.one('SELECT * FROM usuarios WHERE lower(usuario) = lower($1)', [String(usuario || '').trim()]);
    if (!u || !verificar(limpiarCodigo(codigo), u.recuperacion_hash, u.recuperacion_sal)) {
      fallo();
      return res.status(401).json({ error: 'El usuario o el código de recuperación no coinciden.' });
    }
    if (!u.activo) return res.status(403).json({ error: 'Esta cuenta está desactivada. Habla con quien administra la app.' });
    await ponerContrasena(db, u.id, nueva);
    // El código usado ya no sirve: se entrega uno nuevo
    const codigoNuevo = await nuevoCodigoParaUsuario(db, u.id);
    await abrirSesion(db, req, res, u.id);
    res.json({ usuario: u.usuario, codigo_recuperacion: codigoNuevo });
  });

  // Para que Render sepa que la app está viva
  app.get('/api/salud', (req, res) => res.json({ ok: true }));
}

// ===========================================================================
// MIDDLEWARES
// ===========================================================================
/** Deja pasar solo si hay una sesión válida y la cuenta está activa. */
export function requiereSesion(db) {
  return async (req, res, next) => {
    const token = leerCookies(req)[COOKIE];
    const fila = token && await db.one(`
      SELECT u.*, s.token_hash FROM sesiones s JOIN usuarios u ON u.id = s.usuario_id
      WHERE s.token_hash = $1 AND s.expira > now() AND u.activo`, [sha256(token)]);
    if (!fila) return res.status(401).json({ error: 'Inicia sesión para continuar.' });
    req.usuario = datosYo(fila);
    req.tokenHash = fila.token_hash;
    // Con una contraseña temporal, solo puede cambiarla (o salir) hasta que la cambie
    const permitidas = ['/api/yo', '/api/cuenta/contrasena'];
    if (fila.debe_cambiar && !permitidas.includes(req.originalUrl.split('?')[0])) {
      return res.status(403).json({ error: 'Primero cambia tu contraseña temporal.', debe_cambiar: true });
    }
    next();
  };
}

export function requiereAdmin(req, res, next) {
  if (!req.usuario?.es_admin) return res.status(403).json({ error: 'Solo quien administra la app puede hacer esto.' });
  next();
}

// ===========================================================================
// RUTAS DE LA CUENTA (con sesión)
// ===========================================================================
export function rutasCuenta(app, db) {
  app.get('/api/yo', (req, res) => res.json(req.usuario));

  app.post('/api/cuenta/contrasena', async (req, res) => {
    const fallo = limitar(req, 'contrasena');
    const u = await db.one('SELECT * FROM usuarios WHERE id = $1', [req.usuario.id]);
    if (!verificar(String(req.body?.actual || ''), u.hash, u.sal)) {
      fallo();
      throw new v.ErrorValidacion('La contraseña actual no es correcta.');
    }
    const nueva = validarContrasena(req.body?.nueva);
    if (nueva === req.body?.actual) throw new v.ErrorValidacion('La contraseña nueva debe ser distinta de la actual.');
    await ponerContrasena(db, u.id, nueva, { salvoToken: req.tokenHash });
    res.json({ ok: true });
  });

  // Genera un código de recuperación nuevo (el anterior deja de servir)
  app.post('/api/cuenta/recuperacion', async (req, res) => {
    const fallo = limitar(req, 'contrasena');
    const u = await db.one('SELECT * FROM usuarios WHERE id = $1', [req.usuario.id]);
    if (!verificar(String(req.body?.contrasena || ''), u.hash, u.sal)) {
      fallo();
      throw new v.ErrorValidacion('La contraseña no es correcta.');
    }
    res.json({ codigo_recuperacion: await nuevoCodigoParaUsuario(db, u.id) });
  });

  // ---------- Invitaciones: cualquier usuario puede invitar ----------
  app.get('/api/invitaciones', async (req, res) => {
    res.json(await db.query(`
      SELECT i.id, i.codigo, i.creado, i.vence, i.anulada, i.usado_en, u.usuario AS usado_por
      FROM invitaciones i LEFT JOIN usuarios u ON u.id = i.usado_por
      WHERE i.creado_por = $1 ORDER BY i.creado DESC LIMIT 50`, [req.usuario.id]));
  });

  app.post('/api/invitaciones', async (req, res) => {
    const { n } = await db.one(`
      SELECT COUNT(*) AS n FROM invitaciones
      WHERE creado_por = $1 AND usado_por IS NULL AND NOT anulada AND vence > now()`, [req.usuario.id]);
    if (n >= 5) throw new v.ErrorValidacion('Ya tienes 5 invitaciones sin usar. Anula alguna antes de crear otra.');
    const vence = new Date(Date.now() + DIAS_INVITACION * 86400000);
    const inv = await db.one(`
      INSERT INTO invitaciones (codigo, creado_por, vence) VALUES ($1, $2, $3)
      RETURNING id, codigo, creado, vence, anulada`, [nuevoCodigoInvitacion(), req.usuario.id, vence]);
    res.status(201).json(inv);
  });

  app.post('/api/invitaciones/:id/anular', async (req, res) => {
    const r = await db.run(`
      UPDATE invitaciones SET anulada = true
      WHERE id = $1 AND usado_por IS NULL AND (creado_por = $2 OR $3::boolean)`,
    [v.id(req.params.id), req.usuario.id, req.usuario.es_admin]);
    if (!r.rowCount) return res.status(404).json({ error: 'No encontré esa invitación (o ya se usó).' });
    res.json({ ok: true });
  });
}

// ===========================================================================
// RUTAS DE ADMINISTRACIÓN (solo es_admin)
// Quien administra maneja CUENTAS, pero no puede ver la plata de nadie.
// ===========================================================================
export function rutasAdmin(app, db) {
  app.get('/api/admin/usuarios', requiereAdmin, async (req, res) => {
    res.json(await db.query(`
      SELECT u.id, u.usuario, u.es_admin, u.activo, u.debe_cambiar, u.creado, u.ultimo_ingreso,
             inv.usuario AS invitado_por
      FROM usuarios u LEFT JOIN usuarios inv ON inv.id = u.invitado_por
      ORDER BY u.creado`));
  });

  // Da una contraseña temporal; la persona debe cambiarla al entrar
  app.post('/api/admin/usuarios/:id/restablecer', requiereAdmin, async (req, res) => {
    const uid = v.id(req.params.id);
    const u = await db.one('SELECT id, usuario FROM usuarios WHERE id = $1', [uid]);
    if (!u) return res.status(404).json({ error: 'Ese usuario no existe.' });
    if (uid === req.usuario.id) throw new v.ErrorValidacion('Para tu propia cuenta usa "Cambiar contraseña" en Mi cuenta.');
    const temporal = nuevaTemporal();
    await ponerContrasena(db, uid, temporal, { temporal: true });
    res.json({ usuario: u.usuario, temporal });
  });

  app.put('/api/admin/usuarios/:id', requiereAdmin, async (req, res) => {
    const uid = v.id(req.params.id);
    if (uid === req.usuario.id) throw new v.ErrorValidacion('No puedes desactivar tu propia cuenta.');
    const activo = Boolean(req.body?.activo);
    const r = await db.run('UPDATE usuarios SET activo = $1 WHERE id = $2', [activo, uid]);
    if (!r.rowCount) return res.status(404).json({ error: 'Ese usuario no existe.' });
    if (!activo) await db.run('DELETE FROM sesiones WHERE usuario_id = $1', [uid]);
    res.json({ ok: true });
  });

  app.get('/api/admin/invitaciones', requiereAdmin, async (req, res) => {
    res.json(await db.query(`
      SELECT i.id, i.codigo, i.creado, i.vence, i.anulada, i.usado_en,
             c.usuario AS creado_por, u.usuario AS usado_por
      FROM invitaciones i
      JOIN usuarios c ON c.id = i.creado_por
      LEFT JOIN usuarios u ON u.id = i.usado_por
      ORDER BY i.creado DESC LIMIT 200`));
  });
}
