// Conexión a la base de datos y creación de las tablas.
//
// Usamos el SQLite que ya viene incluido en Node (node:sqlite), así no hay que
// instalar nada extra. Toda la base de datos vive en un solo archivo.
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

// Los 8 bolsillos con los que arranca la app (los mismos del Excel).
// "es_tarjeta = 1" marca el bolsillo donde se aparta la plata para pagar la tarjeta.
export const BOLSILLOS_INICIALES = [
  { nombre: 'Apartamento', es_tarjeta: 0 },
  { nombre: 'Mamá', es_tarjeta: 0 },
  { nombre: 'Transporte', es_tarjeta: 0 },
  { nombre: 'Gastos fijos', es_tarjeta: 0 },
  { nombre: 'Nequi/Efectivo', es_tarjeta: 0 },
  { nombre: 'Emergencia', es_tarjeta: 0 },
  { nombre: 'Únicos', es_tarjeta: 0 },
  { nombre: 'Tarjeta', es_tarjeta: 1 },
];

export const MEDIOS = ['Tarjeta', 'Efectivo', 'Nequi', 'Nu', 'Débito'];

// Tipos de movimiento:
//  - gasto:        sale plata del bolsillo (si el medio es Tarjeta, también sube la deuda)
//  - ingreso:      entra plata extra al bolsillo (fuera del sueldo)
//  - pago_tarjeta: sale plata del bolsillo Tarjeta y baja la deuda de la tarjeta
export const TIPOS = ['gasto', 'ingreso', 'pago_tarjeta'];

const ESQUEMA = `
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS usuarios (
    id          INTEGER PRIMARY KEY,
    usuario     TEXT NOT NULL UNIQUE,
    hash        TEXT NOT NULL,           -- contraseña cifrada (nunca en texto plano)
    sal         TEXT NOT NULL,
    creado      TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS sesiones (
    token       TEXT PRIMARY KEY,
    usuario_id  INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    expira      TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS bolsillos (
    id          INTEGER PRIMARY KEY,
    nombre      TEXT NOT NULL UNIQUE,
    orden       INTEGER NOT NULL DEFAULT 0,
    activo      INTEGER NOT NULL DEFAULT 1,  -- 0 = oculto (se conserva su historial)
    es_tarjeta  INTEGER NOT NULL DEFAULT 0
  );

  -- Una quincena = un pago de sueldo (día 1 o día 15 de cada mes).
  CREATE TABLE IF NOT EXISTS quincenas (
    id          INTEGER PRIMARY KEY,
    fecha       TEXT NOT NULL UNIQUE,        -- 'AAAA-MM-01' o 'AAAA-MM-15'
    sueldo      INTEGER NOT NULL CHECK (sueldo >= 0),
    nota        TEXT
  );

  -- Cuánto del sueldo de una quincena va a cada bolsillo.
  CREATE TABLE IF NOT EXISTS repartos (
    id          INTEGER PRIMARY KEY,
    quincena_id INTEGER NOT NULL REFERENCES quincenas(id) ON DELETE CASCADE,
    bolsillo_id INTEGER NOT NULL REFERENCES bolsillos(id),
    monto       INTEGER NOT NULL CHECK (monto >= 0),
    UNIQUE (quincena_id, bolsillo_id)
  );

  CREATE TABLE IF NOT EXISTS movimientos (
    id          INTEGER PRIMARY KEY,
    fecha       TEXT NOT NULL,
    tipo        TEXT NOT NULL CHECK (tipo IN ('gasto', 'ingreso', 'pago_tarjeta')),
    bolsillo_id INTEGER NOT NULL REFERENCES bolsillos(id),
    medio       TEXT NOT NULL,
    valor       INTEGER NOT NULL CHECK (valor > 0),
    descripcion TEXT,
    creado      TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS transferencias (
    id          INTEGER PRIMARY KEY,
    fecha       TEXT NOT NULL,
    origen_id   INTEGER NOT NULL REFERENCES bolsillos(id),
    destino_id  INTEGER NOT NULL REFERENCES bolsillos(id),
    monto       INTEGER NOT NULL CHECK (monto > 0),
    descripcion TEXT,
    CHECK (origen_id <> destino_id)
  );

  CREATE INDEX IF NOT EXISTS idx_mov_fecha ON movimientos(fecha);
  CREATE INDEX IF NOT EXISTS idx_mov_bolsillo ON movimientos(bolsillo_id);
`;

/** Abre (o crea) la base de datos y deja las tablas listas. */
export function abrirDB(archivo = process.env.DB_FILE || 'data/gastos.db') {
  if (archivo !== ':memory:') mkdirSync(dirname(archivo), { recursive: true });
  const db = new DatabaseSync(archivo);
  db.exec(ESQUEMA);

  // Si no hay bolsillos todavía, crea los iniciales.
  const { n } = db.prepare('SELECT COUNT(*) AS n FROM bolsillos').get();
  if (n === 0) {
    const insertar = db.prepare('INSERT INTO bolsillos (nombre, orden, es_tarjeta) VALUES (?, ?, ?)');
    BOLSILLOS_INICIALES.forEach((b, i) => insertar.run(b.nombre, i + 1, b.es_tarjeta));
  }
  return db;
}

/** Ejecuta una función dentro de una transacción: o se guarda todo, o nada. */
export function transaccion(db, fn) {
  db.exec('BEGIN');
  try {
    const resultado = fn();
    db.exec('COMMIT');
    return resultado;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
