// Carga datos de PRUEBA en tu PC para ver la app funcionando.
//   npm run datos-prueba                  → crea el usuario de prueba y sus datos (si no tiene)
//   npm run datos-prueba -- --reemplazar  → borra los datos del usuario de prueba y los recarga
//
// Usuario de prueba (solo existe en tu PC, nunca en la nube):
//   usuario: prueba     contraseña: prueba-gastos-2026
// Es administrador, para que puedas probar la pestaña Admin.
//
// Lee datos-prueba/datos-2026.json (sacado del Excel 2026, aproximado; esa carpeta
// no se sube a git porque son datos personales).
import { readFileSync, existsSync } from 'node:fs';
import { abrirDB, crearBolsillosSugeridos, MEDIO_DEBITO, MEDIO_TARJETA } from '../src/db.js';
import { crearUsuario } from '../src/auth.js';

if (process.env.DATABASE_URL) {
  console.error('✖ Hay una DATABASE_URL configurada (Supabase). Los datos de prueba solo se cargan en tu PC.');
  console.error('  Quita o comenta DATABASE_URL en el archivo .env y vuelve a intentarlo.');
  process.exit(1);
}

const ARCHIVO = 'datos-prueba/datos-2026.json';
const USUARIO = 'prueba';
const CONTRASENA = 'prueba-gastos-2026';

const db = await abrirDB();
try {
  let u = await db.one('SELECT id FROM usuarios WHERE usuario = $1', [USUARIO]);
  if (!u) {
    u = await crearUsuario(db, { usuario: USUARIO, contrasena: CONTRASENA, esAdmin: true });
    console.log(`Usuario de prueba creado: ${USUARIO} / ${CONTRASENA}`);
  }
  await crearBolsillosSugeridos(db, u.id);

  const { n } = await db.one('SELECT COUNT(*) AS n FROM quincenas WHERE usuario_id = $1', [u.id]);
  if (n > 0 && !process.argv.includes('--reemplazar')) {
    console.log('El usuario de prueba ya tiene datos. Para recargarlos usa:  npm run datos-prueba -- --reemplazar');
  } else if (!existsSync(ARCHIVO)) {
    console.log(`No encontré ${ARCHIVO}: el usuario de prueba queda con bolsillos vacíos.`);
  } else {
    const datos = JSON.parse(readFileSync(ARCHIVO, 'utf8'));
    const bolsillos = new Map((await db.query('SELECT id, nombre FROM bolsillos WHERE usuario_id = $1', [u.id])).map((b) => [b.nombre, b.id]));
    // Nombres del Excel → nombres nuevos
    const NOMBRES = { Tarjeta: 'Tarjeta de crédito', 'Nequi/Efectivo': 'Nequi' };
    const buscar = (nombre) => {
      const n = NOMBRES[nombre] || nombre;
      if (!bolsillos.has(n)) throw new Error(`No existe el bolsillo "${n}"`);
      return bolsillos.get(n);
    };
    const tarjeta = await db.one('SELECT id FROM deudas WHERE usuario_id = $1 AND es_tarjeta', [u.id]);
    await db.transaccion(async (tx) => {
      await tx.run('DELETE FROM transferencias WHERE usuario_id = $1', [u.id]);
      await tx.run('DELETE FROM movimientos WHERE usuario_id = $1', [u.id]);
      await tx.run('DELETE FROM quincenas WHERE usuario_id = $1', [u.id]);
      for (const q of datos.quincenas) {
        const { id } = await tx.one('INSERT INTO quincenas (usuario_id, fecha, sueldo, nota) VALUES ($1, $2, $3, $4) RETURNING id',
          [u.id, q.fecha, q.sueldo, 'Dato de prueba']);
        for (const [nombre, monto] of Object.entries(q.repartos)) {
          if (monto > 0) await tx.run('INSERT INTO repartos (quincena_id, bolsillo_id, monto) VALUES ($1, $2, $3)', [id, buscar(nombre), monto]);
        }
      }
      for (const m of datos.movimientos) {
        // Los pagos de tarjeta ahora son "abonos" a la deuda de la tarjeta
        const esPago = m.tipo === 'pago_tarjeta';
        await tx.run(`INSERT INTO movimientos (usuario_id, fecha, tipo, bolsillo_id, medio, valor, descripcion, deuda_id)
                      VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [u.id, m.fecha, esPago ? 'abono' : m.tipo, buscar(m.bolsillo), m.medio === 'Tarjeta' && !esPago ? MEDIO_TARJETA : MEDIO_DEBITO,
          m.valor, m.descripcion, esPago ? tarjeta.id : null]);
      }
    });
    console.log(`Listo: ${datos.quincenas.length} quincenas y ${datos.movimientos.length} movimientos de prueba.`);
  }
} finally {
  await db.cerrar();
}
