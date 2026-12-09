// Inicio de sesión.
//
// - Las contraseñas se guardan cifradas con scrypt (viene en Node, módulo crypto).
//   Nunca se guarda la contraseña real: solo un "hash" del que no se puede volver atrás.
// - Al iniciar sesión se crea un token aleatorio que se guarda en la tabla "sesiones"
//   y se envía al navegador en una cookie "httpOnly" (JavaScript no la puede leer).
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

const DURACION_SESION_DIAS = 30;
const COOKIE = 'sesion';

export function cifrarContrasena(contrasena, sal = randomBytes(16).toString('hex')) {
  const hash = scryptSync(contrasena, sal, 64).toString('hex');
  return { hash, sal };
}

export function verificarContrasena(contrasena, hash, sal) {
  const calculado = scryptSync(contrasena, sal, 64);
  const guardado = Buffer.from(hash, 'hex');
  // timingSafeEqual compara sin dar pistas por el tiempo que tarda
  return calculado.length === guardado.length && timingSafeEqual(calculado, guardado);
}

export function crearUsuario(db, usuario, contrasena) {
  if (!usuario || !/^[a-zA-Z0-9._-]{3,30}$/.test(usuario)) {
    throw new Error('El usuario debe tener 3 a 30 letras, números, punto, guion o guion bajo.');
  }
  if (!contrasena || contrasena.length < 8) {
    throw new Error('La contraseña debe tener al menos 8 caracteres.');
  }
  const { hash, sal } = cifrarContrasena(contrasena);
  return db.prepare('INSERT INTO usuarios (usuario, hash, sal) VALUES (?, ?, ?)').run(usuario, hash, sal);
}

/** Lee las cookies del encabezado de la petición: "a=1; b=2" → { a: '1', b: '2' } */
function leerCookies(req) {
  const cookies = {};
  for (const parte of (req.headers.cookie || '').split(';')) {
    const i = parte.indexOf('=');
    if (i > 0) cookies[parte.slice(0, i).trim()] = decodeURIComponent(parte.slice(i + 1).trim());
  }
  return cookies;
}

// Límite simple de intentos de login: máximo 10 fallos cada 15 minutos por IP.
const intentos = new Map();
function demasiadosIntentos(ip) {
  const ahora = Date.now();
  const lista = (intentos.get(ip) || []).filter((t) => ahora - t < 15 * 60 * 1000);
  intentos.set(ip, lista);
  return lista.length >= 10;
}

export function rutasAuth(app, db) {
  app.post('/api/login', (req, res) => {
    if (demasiadosIntentos(req.ip)) {
      return res.status(429).json({ error: 'Demasiados intentos. Espera unos minutos.' });
    }
    const { usuario, contrasena } = req.body || {};
    const u = db.prepare('SELECT * FROM usuarios WHERE usuario = ?').get(String(usuario || ''));
    if (!u || !verificarContrasena(String(contrasena || ''), u.hash, u.sal)) {
      intentos.get(req.ip).push(Date.now());
      return res.status(401).json({ error: 'Usuario o contraseña incorrectos.' });
    }
    const token = randomBytes(32).toString('hex');
    const expira = new Date(Date.now() + DURACION_SESION_DIAS * 86400000).toISOString();
    db.prepare('DELETE FROM sesiones WHERE expira < ?').run(new Date().toISOString());
    db.prepare('INSERT INTO sesiones (token, usuario_id, expira) VALUES (?, ?, ?)').run(token, u.id, expira);
    res.cookie(COOKIE, token, {
      httpOnly: true,        // JavaScript del navegador no puede leerla
      sameSite: 'strict',    // no se envía desde otros sitios (protege contra CSRF)
      secure: req.secure,    // en la nube (https) solo viaja cifrada
      maxAge: DURACION_SESION_DIAS * 86400000,
    });
    res.json({ usuario: u.usuario });
  });

  app.post('/api/logout', (req, res) => {
    const token = leerCookies(req)[COOKIE];
    if (token) db.prepare('DELETE FROM sesiones WHERE token = ?').run(token);
    res.clearCookie(COOKIE);
    res.json({ ok: true });
  });
}

/** Middleware: deja pasar solo si hay una sesión válida. */
export function requiereSesion(db) {
  return (req, res, next) => {
    const token = leerCookies(req)[COOKIE];
    const sesion = token && db.prepare(`
      SELECT s.expira, u.id, u.usuario FROM sesiones s JOIN usuarios u ON u.id = s.usuario_id
      WHERE s.token = ?`).get(token);
    if (!sesion || sesion.expira < new Date().toISOString()) {
      return res.status(401).json({ error: 'Inicia sesión para continuar.' });
    }
    req.usuario = { id: sesion.id, usuario: sesion.usuario };
    next();
  };
}
