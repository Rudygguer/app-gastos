// Conexión a la base de datos (PostgreSQL) y creación de las tablas.
//
// Hay dos formas de conectarse, y el resto del código no nota la diferencia:
//  - En la nube: si existe la variable DATABASE_URL, se conecta a Supabase con "pg".
//  - En tu PC:   si no existe, usa PGlite, un PostgreSQL que corre dentro de Node
//                y guarda todo en la carpeta data/pg (no necesita internet).
//
// Todas las funciones son "async": hablar con una base de datos por internet
// tarda un poquito, así que hay que esperar (await) la respuesta.
import { mkdirSync } from 'node:fs';
import pg from 'pg';
import { PGlite } from '@electric-sql/pglite';

// Bolsillos sugeridos: un usuario nuevo empieza vacío y puede crearlos con un botón.
export const BOLSILLOS_SUGERIDOS = [
  { nombre: 'Apartamento', emoji: '🏠', es_tarjeta: false },
  { nombre: 'Mamá', emoji: '👩', es_tarjeta: false },
  { nombre: 'Transporte', emoji: '🚌', es_tarjeta: false },
  { nombre: 'Gastos fijos', emoji: '📅', es_tarjeta: false },
  { nombre: 'Nequi/Efectivo', emoji: '💵', es_tarjeta: false },
  { nombre: 'Emergencia', emoji: '🚨', es_tarjeta: false },
  { nombre: 'Únicos', emoji: '🛍️', es_tarjeta: false },
  { nombre: 'Tarjeta', emoji: '💳', es_tarjeta: true },
];

export const MEDIOS = ['Tarjeta', 'Efectivo', 'Nequi', 'Nu', 'Débito'];

// Tipos de movimiento:
//  - gasto:        sale plata del bolsillo (si el medio es Tarjeta, también sube la deuda)
//  - ingreso:      entra plata extra al bolsillo (fuera del sueldo)
//  - pago_tarjeta: sale plata del bolsillo Tarjeta y baja la deuda de la tarjeta
export const TIPOS = ['gasto', 'ingreso', 'pago_tarjeta'];

// ---------------------------------------------------------------------------
// MIGRACIONES: cada cambio a la estructura de la base de datos es una "versión".
// Al arrancar, la app aplica en orden las versiones que todavía no se han aplicado
// y las anota en la tabla "migraciones". Así la base de datos de la nube y la de tu
// PC siempre quedan con la misma estructura, sin perder datos.
// Regla: NUNCA se edita una migración ya publicada; se agrega una nueva al final.
// ---------------------------------------------------------------------------
const MIGRACIONES = [
  {
    version: 1,
    nombre: 'Estructura inicial con varios usuarios',
    sql: `
      CREATE TABLE usuarios (
        id                 INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        usuario            TEXT NOT NULL,
        hash               TEXT NOT NULL,          -- contraseña cifrada (nunca en texto plano)
        sal                TEXT NOT NULL,
        es_admin           BOOLEAN NOT NULL DEFAULT false,
        activo             BOOLEAN NOT NULL DEFAULT true,
        debe_cambiar       BOOLEAN NOT NULL DEFAULT false, -- true tras una contraseña temporal
        recuperacion_hash  TEXT,                   -- código de recuperación cifrado
        recuperacion_sal   TEXT,
        invitado_por       INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        creado             TIMESTAMPTZ NOT NULL DEFAULT now(),
        ultimo_ingreso     TIMESTAMPTZ
      );
      -- El usuario no distingue mayúsculas: "Rudy" y "rudy" son el mismo
      CREATE UNIQUE INDEX usuarios_usuario_unico ON usuarios (lower(usuario));

      CREATE TABLE sesiones (
        token_hash  TEXT PRIMARY KEY,              -- se guarda cifrado, no el token real
        usuario_id  INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        expira      TIMESTAMPTZ NOT NULL
      );

      CREATE TABLE invitaciones (
        id          INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        codigo      TEXT NOT NULL UNIQUE,
        creado_por  INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        creado      TIMESTAMPTZ NOT NULL DEFAULT now(),
        vence       TIMESTAMPTZ NOT NULL,
        usado_por   INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        usado_en    TIMESTAMPTZ,
        anulada     BOOLEAN NOT NULL DEFAULT false
      );

      CREATE TABLE bolsillos (
        id          INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        usuario_id  INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        nombre      TEXT NOT NULL,
        emoji       TEXT,
        orden       INTEGER NOT NULL DEFAULT 0,
        activo      BOOLEAN NOT NULL DEFAULT true,   -- false = oculto (se conserva su historial)
        es_tarjeta  BOOLEAN NOT NULL DEFAULT false,  -- donde se aparta la plata de la tarjeta
        CONSTRAINT bolsillos_nombre_unico UNIQUE (usuario_id, nombre)
      );
      -- Cada usuario puede tener solo un bolsillo de tarjeta
      CREATE UNIQUE INDEX bolsillos_una_tarjeta ON bolsillos (usuario_id) WHERE es_tarjeta;

      -- Una quincena = un pago de sueldo (día 1 o día 15 de cada mes).
      CREATE TABLE quincenas (
        id          INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        usuario_id  INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        fecha       TEXT NOT NULL CHECK (fecha ~ '^\\d{4}-\\d{2}-(01|15)$'),
        sueldo      BIGINT NOT NULL CHECK (sueldo >= 0),
        nota        TEXT,
        CONSTRAINT quincenas_fecha_unica UNIQUE (usuario_id, fecha)
      );

      -- Cuánto del sueldo de una quincena va a cada bolsillo.
      CREATE TABLE repartos (
        id          INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        quincena_id INTEGER NOT NULL REFERENCES quincenas(id) ON DELETE CASCADE,
        bolsillo_id INTEGER NOT NULL REFERENCES bolsillos(id),
        monto       BIGINT NOT NULL CHECK (monto >= 0),
        UNIQUE (quincena_id, bolsillo_id)
      );

      CREATE TABLE movimientos (
        id          INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        usuario_id  INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        fecha       TEXT NOT NULL CHECK (fecha ~ '^\\d{4}-\\d{2}-\\d{2}$'),
        tipo        TEXT NOT NULL CHECK (tipo IN ('gasto', 'ingreso', 'pago_tarjeta')),
        bolsillo_id INTEGER NOT NULL REFERENCES bolsillos(id),
        medio       TEXT NOT NULL,
        valor       BIGINT NOT NULL CHECK (valor > 0),
        descripcion TEXT,
        creado      TIMESTAMPTZ NOT NULL DEFAULT now()
      );

      CREATE TABLE transferencias (
        id          INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        usuario_id  INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        fecha       TEXT NOT NULL CHECK (fecha ~ '^\\d{4}-\\d{2}-\\d{2}$'),
        origen_id   INTEGER NOT NULL REFERENCES bolsillos(id),
        destino_id  INTEGER NOT NULL REFERENCES bolsillos(id),
        monto       BIGINT NOT NULL CHECK (monto > 0),
        descripcion TEXT,
        CHECK (origen_id <> destino_id)
      );

      CREATE INDEX idx_bolsillos_usuario ON bolsillos (usuario_id);
      CREATE INDEX idx_quincenas_usuario ON quincenas (usuario_id, fecha);
      CREATE INDEX idx_repartos_bolsillo ON repartos (bolsillo_id);
      CREATE INDEX idx_mov_usuario_fecha ON movimientos (usuario_id, fecha);
      CREATE INDEX idx_mov_bolsillo ON movimientos (bolsillo_id);
      CREATE INDEX idx_transf_usuario ON transferencias (usuario_id, fecha);
      CREATE INDEX idx_transf_origen ON transferencias (origen_id);
      CREATE INDEX idx_transf_destino ON transferencias (destino_id);
      CREATE INDEX idx_sesiones_usuario ON sesiones (usuario_id);
      CREATE INDEX idx_inv_creado_por ON invitaciones (creado_por);
      CREATE INDEX idx_inv_usado_por ON invitaciones (usado_por);
      CREATE INDEX idx_usuarios_invitado ON usuarios (invitado_por);

      -- SEGURIDAD (Supabase): Supabase publica una API automática para las tablas.
      -- Activar RLS sin crear ninguna política cierra esa puerta: nadie puede leer
      -- ni escribir por la API. Solo nuestro servidor, que se conecta como dueño de
      -- la base de datos, puede usar las tablas.
      ALTER TABLE usuarios ENABLE ROW LEVEL SECURITY;
      ALTER TABLE sesiones ENABLE ROW LEVEL SECURITY;
      ALTER TABLE invitaciones ENABLE ROW LEVEL SECURITY;
      ALTER TABLE bolsillos ENABLE ROW LEVEL SECURITY;
      ALTER TABLE quincenas ENABLE ROW LEVEL SECURITY;
      ALTER TABLE repartos ENABLE ROW LEVEL SECURITY;
      ALTER TABLE movimientos ENABLE ROW LEVEL SECURITY;
      ALTER TABLE transferencias ENABLE ROW LEVEL SECURITY;
    `,
  },
];

// ---------------------------------------------------------------------------
// Adaptador: la misma "forma" para pg (nube) y PGlite (PC).
//   await db.query(sql, [parámetros])  → lista de filas
//   await db.one(sql, [parámetros])    → la primera fila, o null
//   await db.run(sql, [parámetros])    → { rows, rowCount }
//   await db.exec(sql)                 → varias sentencias seguidas, sin parámetros
//   await db.transaccion(async (tx) => { ... })  → o se guarda todo, o nada
// Los parámetros se escriben $1, $2... en el SQL (nunca se pega texto del usuario
// directo en el SQL: así se evita la "inyección SQL").
// ---------------------------------------------------------------------------
function envolver(ejecutar, ejecutarVarias) {
  const run = async (sql, params = []) => {
    const r = await ejecutar(sql, params);
    return { rows: r.rows, rowCount: r.rowCount ?? r.affectedRows ?? 0 };
  };
  return {
    run,
    query: async (sql, params) => (await run(sql, params)).rows,
    one: async (sql, params) => (await run(sql, params)).rows[0] ?? null,
    exec: ejecutarVarias,
  };
}

// PostgreSQL devuelve los números grandes (BIGINT, SUM, COUNT) como texto para no
// perder precisión. Nuestros montos son pesos enteros, así que los pasamos a Number.
const INT8 = 20;
const NUMERIC = 1700;

async function abrirPg(url) {
  pg.types.setTypeParser(INT8, Number);
  pg.types.setTypeParser(NUMERIC, Number);
  const pool = new pg.Pool({
    connectionString: url,
    max: 5,
    // Supabase exige conexión cifrada (SSL)
    ssl: url.includes('localhost') ? false : { rejectUnauthorized: false },
  });
  const db = envolver((sql, p) => pool.query(sql, p), async (sql) => { await pool.query(sql); });
  db.transaccion = async (fn) => {
    const cliente = await pool.connect();
    try {
      await cliente.query('BEGIN');
      const tx = envolver((sql, p) => cliente.query(sql, p), async (sql) => { await cliente.query(sql); });
      const resultado = await fn(tx);
      await cliente.query('COMMIT');
      return resultado;
    } catch (e) {
      await cliente.query('ROLLBACK');
      throw e;
    } finally {
      cliente.release();
    }
  };
  db.cerrar = () => pool.end();
  db.tipo = 'supabase';
  return db;
}

async function abrirPglite(carpeta) {
  if (carpeta !== 'memoria') mkdirSync(carpeta, { recursive: true });
  const lite = await PGlite.create(carpeta === 'memoria' ? undefined : carpeta, {
    parsers: { [INT8]: Number, [NUMERIC]: Number },
  });
  const db = envolver((sql, p) => lite.query(sql, p), async (sql) => { await lite.exec(sql); });
  db.transaccion = (fn) => lite.transaction((t) => fn(
    envolver((sql, p) => t.query(sql, p), async (sql) => { await t.exec(sql); }),
  ));
  db.cerrar = () => lite.close();
  db.tipo = 'local';
  return db;
}

async function migrar(db) {
  await db.exec(`CREATE TABLE IF NOT EXISTS migraciones (
    version INTEGER PRIMARY KEY, nombre TEXT NOT NULL, aplicada TIMESTAMPTZ NOT NULL DEFAULT now())`);
  await db.exec('ALTER TABLE migraciones ENABLE ROW LEVEL SECURITY');
  const hechas = new Set((await db.query('SELECT version FROM migraciones')).map((m) => m.version));
  for (const m of MIGRACIONES) {
    if (hechas.has(m.version)) continue;
    await db.transaccion(async (tx) => {
      await tx.exec(m.sql);
      await tx.run('INSERT INTO migraciones (version, nombre) VALUES ($1, $2)', [m.version, m.nombre]);
    });
    console.log(`Migración ${m.version} aplicada: ${m.nombre}`);
  }
}

/**
 * Abre la base de datos y aplica las migraciones pendientes.
 *   abrirDB()                    → nube si hay DATABASE_URL, si no PGlite en data/pg
 *   abrirDB({ memoria: true })   → base temporal en memoria (para las pruebas)
 */
export async function abrirDB({ url = process.env.DATABASE_URL, carpeta = process.env.DB_DIR || 'data/pg', memoria = false } = {}) {
  const db = memoria ? await abrirPglite('memoria') : url ? await abrirPg(url) : await abrirPglite(carpeta);
  await migrar(db);
  return db;
}

/** Crea los bolsillos sugeridos para un usuario que todavía no tiene ninguno. */
export async function crearBolsillosSugeridos(db, usuarioId) {
  const { n } = await db.one('SELECT COUNT(*) AS n FROM bolsillos WHERE usuario_id = $1', [usuarioId]);
  if (n > 0) return false;
  await db.transaccion(async (tx) => {
    let orden = 1;
    for (const b of BOLSILLOS_SUGERIDOS) {
      await tx.run(
        'INSERT INTO bolsillos (usuario_id, nombre, emoji, orden, es_tarjeta) VALUES ($1, $2, $3, $4, $5)',
        [usuarioId, b.nombre, b.emoji, orden++, b.es_tarjeta],
      );
    }
  });
  return true;
}
