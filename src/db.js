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
//  - tipo 'normal': plata para gastos (cuenta en "Plata disponible")
//  - tipo 'deuda':  plata apartada que no puedes gastar porque la debes (cuenta en "Plata en bolsillo")
//  - se_entrega:    lo que se reparte sale del banco de una vez (Nequi, Transporte)
export const BOLSILLOS_SUGERIDOS = [
  { nombre: 'Apartamento', emoji: '🏠' },
  { nombre: 'Mamá', emoji: '👩' },
  { nombre: 'Transporte', emoji: '🚌', se_entrega: true },
  { nombre: 'Gastos fijos', emoji: '📅' },
  { nombre: 'Nequi', emoji: '💵', se_entrega: true },
  { nombre: 'Emergencia', emoji: '🚨' },
  { nombre: 'Únicos', emoji: '🛍️' },
  { nombre: 'Caja', emoji: '🗃️' },
  { nombre: 'Tarjeta de crédito', emoji: '💳', tipo: 'deuda', es_tarjeta: true },
];

// Conceptos sugeridos: al anotar un gasto eliges el concepto y la app sabe de qué bolsillo sale.
export const CONCEPTOS_SUGERIDOS = {
  Apartamento: [['Mercado', '🛒'], ['D1', '🏪'], ['Feria', '🧺'], ['Carnes', '🥩'], ['Luz', '💡'], ['Agua', '💧'],
    ['Gas', '🔥'], ['Internet', '📶'], ['Arriendo', '🏠'], ['Aseo del hogar', '🧽'], ['Gatos', '🐱']],
  'Gastos fijos': [['Natación', '🏊'], ['Práctica libre', '🤽'], ['HBO', '📺'], ['Mi celular', '📱'], ['Celular mamá', '☎️'],
    ['Proton', '🔒'], ['Gym', '🏋️'], ['Bicicleta', '🚲'], ['Otros', '➕']],
  Transporte: [['Transporte', '🚌']],
  'Únicos': [['Ropa', '👕'], ['Regalos', '🎁'], ['Reparaciones', '🔧'], ['Tecnología', '💻']],
  Emergencia: [['Salud / farmacia', '💊'], ['Médico', '🏥'], ['Imprevistos', '⚠️']],
};

// Medios de pago:
//  - Débito / Efectivo:  la plata sale del bolsillo y del banco
//  - Tarjeta de crédito: la plata pasa del bolsillo al bolsillo de la tarjeta y sube la deuda de la tarjeta
//  - Lo pagó alguien que me debe: el gasto se anota, pero no sale plata del banco; baja lo que esa persona te debe
export const MEDIO_DEBITO = 'Débito / Efectivo';
export const MEDIO_TARJETA = 'Tarjeta de crédito';
export const MEDIO_DEUDOR = 'Lo pagó alguien que me debe';
export const MEDIOS = [MEDIO_DEBITO, MEDIO_TARJETA, MEDIO_DEUDOR];

// Tipos de movimiento:
//  - gasto:      sale plata de un bolsillo (según el medio de pago)
//  - ingreso:    entra plata extra a un bolsillo (fuera del sueldo)
//  - abono:      pagas una deuda que tienes (la tarjeta o, por ejemplo, a tu mamá): sale del bolsillo y baja la deuda
//  - prestamo:   le prestas plata a alguien: sale del bolsillo y sube lo que te debe
//  - devolucion: alguien te devuelve plata: entra al bolsillo y baja lo que te debe
export const TIPOS = ['gasto', 'ingreso', 'abono', 'prestamo', 'devolucion'];

// Fondos de la galería (archivos en public/fondos/)
export const FONDOS_GALERIA = ['atardecer', 'oceano', 'bosque', 'lavanda', 'durazno', 'noche', 'puntos', 'ondas'];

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
  {
    version: 2,
    nombre: 'Deudas, conceptos, hogares y personalización',
    sql: `
      -- Bolsillos: tipo (normal o deuda), si se entrega al repartir, color y fondo
      ALTER TABLE bolsillos
        ADD COLUMN tipo TEXT NOT NULL DEFAULT 'normal' CHECK (tipo IN ('normal', 'deuda')),
        ADD COLUMN se_entrega BOOLEAN NOT NULL DEFAULT false,
        ADD COLUMN color TEXT,
        ADD COLUMN fondo TEXT;
      UPDATE bolsillos SET tipo = 'deuda' WHERE es_tarjeta;
      -- Nombres acordados
      UPDATE bolsillos b SET nombre = 'Tarjeta de crédito' WHERE nombre = 'Tarjeta'
        AND NOT EXISTS (SELECT 1 FROM bolsillos o WHERE o.usuario_id = b.usuario_id AND o.nombre = 'Tarjeta de crédito');
      UPDATE bolsillos b SET nombre = 'Nequi' WHERE nombre = 'Nequi/Efectivo'
        AND NOT EXISTS (SELECT 1 FROM bolsillos o WHERE o.usuario_id = b.usuario_id AND o.nombre = 'Nequi');
      UPDATE bolsillos SET se_entrega = true WHERE nombre IN ('Nequi', 'Transporte');

      -- Personalización de cada usuario
      ALTER TABLE usuarios
        ADD COLUMN color_principal TEXT,
        ADD COLUMN color_botones TEXT,
        ADD COLUMN fondo TEXT;

      -- Deudas: lo que debes (la tarjeta, a tu mamá) y lo que te deben (Andrés, tu hermano)
      CREATE TABLE deudas (
        id            INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        usuario_id    INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        nombre        TEXT NOT NULL,
        emoji         TEXT,
        direccion     TEXT NOT NULL CHECK (direccion IN ('debo', 'me_deben')),
        es_tarjeta    BOOLEAN NOT NULL DEFAULT false,
        monto_inicial BIGINT NOT NULL DEFAULT 0 CHECK (monto_inicial >= 0),
        bolsillo_id   INTEGER REFERENCES bolsillos(id) ON DELETE SET NULL,  -- donde apartas la plata
        activo        BOOLEAN NOT NULL DEFAULT true,
        creado        TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT deudas_nombre_unico UNIQUE (usuario_id, nombre)
      );
      CREATE UNIQUE INDEX deudas_una_tarjeta ON deudas (usuario_id) WHERE es_tarjeta;
      INSERT INTO deudas (usuario_id, nombre, emoji, direccion, es_tarjeta, bolsillo_id)
        SELECT usuario_id, 'Tarjeta de crédito', '💳', 'debo', true, id FROM bolsillos WHERE es_tarjeta;

      -- Conceptos: "Mercado" sale de Apartamento, "HBO" de Gastos fijos...
      CREATE TABLE conceptos (
        id          INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        usuario_id  INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        nombre      TEXT NOT NULL,
        emoji       TEXT,
        bolsillo_id INTEGER NOT NULL REFERENCES bolsillos(id) ON DELETE CASCADE,
        orden       INTEGER NOT NULL DEFAULT 0,
        activo      BOOLEAN NOT NULL DEFAULT true,
        CONSTRAINT conceptos_nombre_unico UNIQUE (usuario_id, nombre)
      );

      -- Movimientos: concepto, deuda y los tipos nuevos
      ALTER TABLE movimientos
        ADD COLUMN concepto_id INTEGER REFERENCES conceptos(id) ON DELETE SET NULL,
        ADD COLUMN deuda_id INTEGER REFERENCES deudas(id) ON DELETE RESTRICT;
      ALTER TABLE movimientos DROP CONSTRAINT movimientos_tipo_check;
      UPDATE movimientos SET medio = CASE WHEN medio = 'Tarjeta' THEN 'Tarjeta de crédito' ELSE 'Débito / Efectivo' END;
      UPDATE movimientos m SET tipo = 'abono', medio = 'Débito / Efectivo', deuda_id = d.id
        FROM deudas d WHERE m.tipo = 'pago_tarjeta' AND d.usuario_id = m.usuario_id AND d.es_tarjeta;
      UPDATE movimientos SET tipo = 'gasto' WHERE tipo = 'pago_tarjeta';
      ALTER TABLE movimientos ADD CONSTRAINT movimientos_tipo_check
        CHECK (tipo IN ('gasto', 'ingreso', 'abono', 'prestamo', 'devolucion'));

      -- Hogares: ver (sin editar) las cuentas de las personas con quienes vives
      CREATE TABLE hogares (
        id         INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        nombre     TEXT NOT NULL,
        codigo     TEXT NOT NULL UNIQUE,
        creado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
        creado     TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE TABLE hogar_miembros (
        usuario_id INTEGER PRIMARY KEY REFERENCES usuarios(id) ON DELETE CASCADE,  -- un hogar por persona
        hogar_id   INTEGER NOT NULL REFERENCES hogares(id) ON DELETE CASCADE,
        comparte   TEXT NOT NULL DEFAULT 'resumen' CHECK (comparte IN ('todo', 'resumen')),
        unido      TIMESTAMPTZ NOT NULL DEFAULT now()
      );

      -- Imágenes subidas (fondos). Se guardan achicadas, dentro de la base de datos.
      CREATE TABLE imagenes (
        id         INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        tipo       TEXT NOT NULL,
        datos      BYTEA NOT NULL,
        creado     TIMESTAMPTZ NOT NULL DEFAULT now()
      );

      CREATE INDEX idx_deudas_usuario ON deudas (usuario_id);
      CREATE INDEX idx_deudas_bolsillo ON deudas (bolsillo_id);
      CREATE INDEX idx_conceptos_usuario ON conceptos (usuario_id);
      CREATE INDEX idx_conceptos_bolsillo ON conceptos (bolsillo_id);
      CREATE INDEX idx_mov_concepto ON movimientos (concepto_id);
      CREATE INDEX idx_mov_deuda ON movimientos (deuda_id);
      CREATE INDEX idx_hogares_creado_por ON hogares (creado_por);
      CREATE INDEX idx_miembros_hogar ON hogar_miembros (hogar_id);
      CREATE INDEX idx_imagenes_usuario ON imagenes (usuario_id);

      ALTER TABLE deudas ENABLE ROW LEVEL SECURITY;
      ALTER TABLE conceptos ENABLE ROW LEVEL SECURITY;
      ALTER TABLE hogares ENABLE ROW LEVEL SECURITY;
      ALTER TABLE hogar_miembros ENABLE ROW LEVEL SECURITY;
      ALTER TABLE imagenes ENABLE ROW LEVEL SECURITY;
    `,
    // Después del SQL: a quien ya tenía bolsillos le agrega la Caja y los conceptos sugeridos
    async datos(tx) {
      const usuarios = await tx.query('SELECT DISTINCT usuario_id AS id FROM bolsillos');
      for (const { id } of usuarios) {
        await tx.run(`INSERT INTO bolsillos (usuario_id, nombre, emoji, orden)
          SELECT $1, 'Caja', '🗃️', COALESCE(MAX(orden), 0) + 1 FROM bolsillos WHERE usuario_id = $1
          ON CONFLICT ON CONSTRAINT bolsillos_nombre_unico DO NOTHING`, [id]);
        await crearConceptosSugeridos(tx, id);
      }
    },
  },
  {
    version: 3,
    nombre: 'Color automático según la imagen de fondo',
    // Como en Windows: si está activo, el color principal sale de la imagen de fondo de la app
    sql: `ALTER TABLE usuarios ADD COLUMN color_auto BOOLEAN NOT NULL DEFAULT true;`,
  },
  {
    version: 4,
    nombre: 'Ajuste de la imagen de fondo',
    // 'llenar': cubre toda la pantalla (puede recortar las orillas); 'completa': se ve entera
    sql: `ALTER TABLE usuarios ADD COLUMN fondo_ajuste TEXT NOT NULL DEFAULT 'llenar'
           CONSTRAINT usuarios_fondo_ajuste_check CHECK (fondo_ajuste IN ('llenar', 'completa'));`,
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
      if (m.datos) await m.datos(tx);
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

/**
 * Crea los bolsillos sugeridos (y sus conceptos y la deuda de la tarjeta)
 * para un usuario que todavía no tiene ningún bolsillo.
 */
export async function crearBolsillosSugeridos(db, usuarioId) {
  const { n } = await db.one('SELECT COUNT(*) AS n FROM bolsillos WHERE usuario_id = $1', [usuarioId]);
  if (n > 0) return false;
  await db.transaccion(async (tx) => {
    let orden = 1;
    for (const b of BOLSILLOS_SUGERIDOS) {
      const { id } = await tx.one(`
        INSERT INTO bolsillos (usuario_id, nombre, emoji, orden, tipo, se_entrega, es_tarjeta)
        VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [usuarioId, b.nombre, b.emoji, orden++, b.tipo || 'normal', Boolean(b.se_entrega), Boolean(b.es_tarjeta)]);
      if (b.es_tarjeta) await asegurarDeudaTarjeta(tx, usuarioId, id);
    }
    await crearConceptosSugeridos(tx, usuarioId);
  });
  return true;
}

/** Agrega los conceptos sugeridos de los bolsillos que existan (si el usuario no tiene conceptos). */
export async function crearConceptosSugeridos(db, usuarioId) {
  const { n } = await db.one('SELECT COUNT(*) AS n FROM conceptos WHERE usuario_id = $1', [usuarioId]);
  if (n > 0) return;
  const bolsillos = await db.query('SELECT id, nombre FROM bolsillos WHERE usuario_id = $1', [usuarioId]);
  let orden = 1;
  for (const b of bolsillos) {
    for (const [nombre, emoji] of CONCEPTOS_SUGERIDOS[b.nombre] || []) {
      await db.run(`INSERT INTO conceptos (usuario_id, nombre, emoji, bolsillo_id, orden) VALUES ($1, $2, $3, $4, $5)
        ON CONFLICT ON CONSTRAINT conceptos_nombre_unico DO NOTHING`, [usuarioId, nombre, emoji, b.id, orden++]);
    }
  }
}

/** La tarjeta de crédito es una deuda: se crea (o se conecta) con su bolsillo. */
export async function asegurarDeudaTarjeta(db, usuarioId, bolsilloId) {
  const d = await db.one('SELECT id FROM deudas WHERE usuario_id = $1 AND es_tarjeta', [usuarioId]);
  if (d) {
    await db.run('UPDATE deudas SET bolsillo_id = $1, activo = true WHERE id = $2', [bolsilloId, d.id]);
    return d.id;
  }
  const nueva = await db.one(`
    INSERT INTO deudas (usuario_id, nombre, emoji, direccion, es_tarjeta, bolsillo_id)
    VALUES ($1, 'Tarjeta de crédito', '💳', 'debo', true, $2)
    ON CONFLICT ON CONSTRAINT deudas_nombre_unico DO UPDATE SET es_tarjeta = true, bolsillo_id = $2
    RETURNING id`, [usuarioId, bolsilloId]);
  return nueva.id;
}
