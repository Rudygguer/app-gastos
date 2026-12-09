// Punto de entrada: abre la base de datos y pone el servidor a escuchar.
//   npm start      → arranca normal
//   npm run dev    → arranca y se reinicia solo cuando cambias un archivo
import { abrirDB } from './db.js';
import { crearApp } from './app.js';

const db = abrirDB();
const PORT = Number(process.env.PORT) || 3000;

const { n } = db.prepare('SELECT COUNT(*) AS n FROM usuarios').get();
if (n === 0) {
  console.log('⚠  Todavía no hay usuarios. Crea uno con:  npm run crear-usuario');
}

crearApp(db).listen(PORT, () => {
  console.log(`App de gastos lista en http://localhost:${PORT}`);
});
