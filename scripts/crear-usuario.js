// Crea un usuario para iniciar sesión en la app.
//   npm run crear-usuario
// Pide el usuario y la contraseña en la terminal (la contraseña no se muestra al escribir).
import { createInterface } from 'node:readline';
import { abrirDB } from '../src/db.js';
import { crearUsuario } from '../src/auth.js';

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

const db = abrirDB();
const usuario = await preguntar('Usuario: ');
const contrasena = await preguntar('Contraseña (mínimo 8 caracteres): ', true);
const repetir = await preguntar('Repite la contraseña: ', true);

if (contrasena !== repetir) {
  console.error('Las contraseñas no coinciden. No se creó el usuario.');
  process.exit(1);
}
try {
  crearUsuario(db, usuario, contrasena);
  console.log(`Usuario "${usuario}" creado. Ya puedes iniciar sesión.`);
} catch (e) {
  console.error('No se pudo crear el usuario:', e.message.includes('UNIQUE') ? 'ese usuario ya existe.' : e.message);
  process.exit(1);
}
