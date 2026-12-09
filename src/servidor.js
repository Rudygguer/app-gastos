// Punto de entrada: abre la base de datos y pone el servidor a escuchar.
//   npm start      → arranca normal (así corre en Render)
//   npm run dev    → arranca y se reinicia solo cuando cambias un archivo
import { abrirDB } from './db.js';
import { crearApp } from './app.js';

const db = await abrirDB();
const PORT = Number(process.env.PORT) || 3000;

console.log(db.tipo === 'supabase' ? 'Base de datos: Supabase (nube)' : 'Base de datos: local (data/pg)');
const { n } = await db.one('SELECT COUNT(*) AS n FROM usuarios');
if (n === 0) {
  console.log('⚠  Todavía no hay usuarios. Crea la cuenta de administración con:  npm run admin -- crear');
}

crearApp(db).listen(PORT, () => {
  console.log(`App de gastos lista en http://localhost:${PORT}`);
});
