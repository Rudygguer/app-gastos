// Carga datos de PRUEBA para ver la app funcionando.
//   npm run datos-prueba               → solo si la base está vacía
//   npm run datos-prueba -- --reemplazar → borra quincenas, movimientos y transferencias y recarga
//
// Lee datos-prueba/datos-2026.json (sacado del Excel 2026, aproximado; esa carpeta
// no se sube a git porque son datos personales) y crea el usuario de prueba:
//   usuario: prueba     contraseña: prueba-2026
// ¡Ese usuario es solo para probar en tu PC! Para uso real crea el tuyo con npm run crear-usuario.
import { readFileSync, existsSync } from 'node:fs';
import { abrirDB, transaccion } from '../src/db.js';
import { crearUsuario } from '../src/auth.js';

const ARCHIVO = 'datos-prueba/datos-2026.json';
const USUARIO_PRUEBA = 'prueba';
const CONTRASENA_PRUEBA = 'prueba-2026';

const db = abrirDB();
const reemplazar = process.argv.includes('--reemplazar');

const hayDatos = db.prepare('SELECT (SELECT COUNT(*) FROM quincenas) + (SELECT COUNT(*) FROM movimientos) AS n').get().n > 0;
if (hayDatos && !reemplazar) {
  console.error('La base de datos ya tiene datos. Si quieres borrarlos y cargar los de prueba usa:');
  console.error('  npm run datos-prueba -- --reemplazar');
  process.exit(1);
}

if (!db.prepare('SELECT id FROM usuarios WHERE usuario = ?').get(USUARIO_PRUEBA)) {
  crearUsuario(db, USUARIO_PRUEBA, CONTRASENA_PRUEBA);
  console.log(`Usuario de prueba creado: ${USUARIO_PRUEBA} / ${CONTRASENA_PRUEBA}`);
}

if (!existsSync(ARCHIVO)) {
  console.log(`No encontré ${ARCHIVO}: solo se creó el usuario de prueba.`);
  process.exit(0);
}

const datos = JSON.parse(readFileSync(ARCHIVO, 'utf8'));
const idBolsillo = new Map(db.prepare('SELECT id, nombre FROM bolsillos').all().map((b) => [b.nombre, b.id]));
const buscar = (nombre) => {
  if (!idBolsillo.has(nombre)) throw new Error(`No existe el bolsillo "${nombre}"`);
  return idBolsillo.get(nombre);
};

transaccion(db, () => {
  db.exec('DELETE FROM transferencias; DELETE FROM movimientos; DELETE FROM repartos; DELETE FROM quincenas;');
  const insQ = db.prepare('INSERT INTO quincenas (fecha, sueldo, nota) VALUES (?, ?, ?)');
  const insR = db.prepare('INSERT INTO repartos (quincena_id, bolsillo_id, monto) VALUES (?, ?, ?)');
  for (const q of datos.quincenas) {
    const { lastInsertRowid } = insQ.run(q.fecha, q.sueldo, 'Dato de prueba');
    for (const [nombre, monto] of Object.entries(q.repartos)) {
      if (monto > 0) insR.run(lastInsertRowid, buscar(nombre), monto);
    }
  }
  const insM = db.prepare(`INSERT INTO movimientos (fecha, tipo, bolsillo_id, medio, valor, descripcion)
                           VALUES (?, ?, ?, ?, ?, ?)`);
  for (const m of datos.movimientos) {
    insM.run(m.fecha, m.tipo, buscar(m.bolsillo), m.medio, m.valor, m.descripcion);
  }
});

console.log(`Listo: ${datos.quincenas.length} quincenas y ${datos.movimientos.length} movimientos de prueba.`);
