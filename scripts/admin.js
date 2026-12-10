// Herramientas de administración desde la terminal.
//
//   npm run admin -- crear         → crea la cuenta de administración (la primera)
//   npm run admin -- restablecer   → ÚLTIMO RECURSO: pone una contraseña nueva a cualquier
//                                    usuario (por ejemplo, si quien administra pierde la suya
//                                    y también su código de recuperación)
//
// Trabaja con la base de datos local, o con Supabase si el archivo .env tiene DATABASE_URL.
// Por eso solo puede usarlo quien tenga la clave de Supabase.
import { createInterface } from 'node:readline';
import { abrirDB } from '../src/db.js';
import { crearUsuario, ponerContrasena, validarContrasena } from '../src/auth.js';

function preguntar(texto, oculto = false) {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (oculto) {
      // Reemplaza lo que se escribe por nada, para que la contraseña no aparezca en pantalla
      rl._writeToOutput = (s) => { if (s.includes(texto)) rl.output.write(texto); };
    }
    rl.question(texto, (respuesta) => {
      rl.close();
      if (oculto) process.stdout.write('\n');
      resolve(respuesta.trim());
    });
  });
}

// Pide la contraseña dos veces; si algo sale mal, deja intentarlo de nuevo (hasta 3 veces).
async function pedirContrasena() {
  for (let intento = 1; intento <= 3; intento++) {
    const c = await preguntar('Contraseña (mínimo 12 caracteres, no se ve al escribir): ', true);
    try {
      validarContrasena(c);
    } catch (e) {
      console.log(`  ✖ ${e.message} (escribiste ${c.length} caracteres)\n`);
      continue;
    }
    console.log(`  (escribiste ${c.length} caracteres)`);
    const repetida = await preguntar('Repite la contraseña: ', true);
    if (c === repetida) return c;
    console.log(`  ✖ No coinciden: la primera tenía ${c.length} caracteres y la segunda ${repetida.length}. Intenta otra vez.\n`);
  }
  throw new Error('Demasiados intentos. Vuelve a correr el script.');
}

const comando = process.argv[2];
const db = await abrirDB();
console.log(db.tipo === 'supabase' ? '→ Conectado a Supabase (nube)' : '→ Base de datos local (data/pg)');

try {
  if (comando === 'crear') {
    const usuario = await preguntar('Usuario para la cuenta de administración: ');
    const contrasena = await pedirContrasena();
    const u = await crearUsuario(db, { usuario, contrasena, esAdmin: true });
    console.log(`\n✔ Cuenta de administración "${u.usuario}" creada.`);
    console.log('\n  TU CÓDIGO DE RECUPERACIÓN (guárdalo: foto, papel, gestor de contraseñas):');
    console.log(`\n      ${u.codigoRecuperacion}\n`);
    console.log('  Sirve para crear una contraseña nueva si olvidas la tuya. No se vuelve a mostrar.');
  } else if (comando === 'restablecer') {
    const usuario = await preguntar('Usuario al que le quieres poner contraseña nueva: ');
    const u = await db.one('SELECT id, usuario FROM usuarios WHERE lower(usuario) = lower($1)', [usuario]);
    if (!u) throw new Error('Ese usuario no existe.');
    await ponerContrasena(db, u.id, await pedirContrasena());
    console.log(`\n✔ Contraseña de "${u.usuario}" cambiada. Se cerraron sus sesiones abiertas.`);
  } else {
    console.log('Uso:\n  npm run admin -- crear\n  npm run admin -- restablecer');
    process.exitCode = 1;
  }
} catch (e) {
  console.error('\n✖ No se pudo:', e.code === '23505' ? 'ese usuario ya existe.' : e.message);
  process.exitCode = 1;
} finally {
  await db.cerrar();
}
