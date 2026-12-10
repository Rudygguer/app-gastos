// Aquí se calculan los saldos. La idea clave de la app:
//
//   NUNCA guardamos un saldo. Solo guardamos lo que pasó (repartos, gastos,
//   abonos, préstamos, transferencias...) y el saldo se calcula cada vez.
//
// Todo se resume en una lista de "flujos": cada flujo es plata que entra (+) o
// sale (−) de un bolsillo en una fecha. El saldo de un bolsillo es la suma de sus flujos.
//
//   reparto de quincena ............ + al bolsillo
//   ingreso / devolución ........... + al bolsillo
//   gasto con Débito / Efectivo .... − del bolsillo
//   gasto con Tarjeta de crédito ... − del bolsillo y + al bolsillo de la tarjeta (la plata "pasa")
//   gasto que pagó alguien que me debe: no mueve plata (solo baja lo que esa persona te debe)
//   abono a una deuda / préstamo ... − del bolsillo
//   transferencia .................. − del origen y + al destino
//
// Todas las consultas filtran por usuario: cada persona solo ve lo suyo.
import { MEDIO_TARJETA, MEDIO_DEUDOR } from './db.js';

// Los medios son constantes del programa (no texto del usuario), por eso van escritos en el SQL.
const FLUJOS = `
  tarjeta AS (SELECT id FROM bolsillos WHERE usuario_id = $1 AND es_tarjeta LIMIT 1),
  flujos AS (
    SELECT r.bolsillo_id, q.fecha, r.monto, 'reparto' AS clase
      FROM repartos r JOIN quincenas q ON q.id = r.quincena_id WHERE q.usuario_id = $1
    UNION ALL SELECT bolsillo_id, fecha, valor, 'entrada' FROM movimientos
      WHERE usuario_id = $1 AND tipo IN ('ingreso', 'devolucion')
    UNION ALL SELECT bolsillo_id, fecha, -valor, 'gasto' FROM movimientos
      WHERE usuario_id = $1 AND tipo = 'gasto' AND medio <> '${MEDIO_DEUDOR}'
    UNION ALL SELECT (SELECT id FROM tarjeta), fecha, valor, 'tarjeta' FROM movimientos
      WHERE usuario_id = $1 AND tipo = 'gasto' AND medio = '${MEDIO_TARJETA}'
    UNION ALL SELECT bolsillo_id, fecha, -valor, 'pago' FROM movimientos
      WHERE usuario_id = $1 AND tipo IN ('abono', 'prestamo')
    UNION ALL SELECT destino_id, fecha, monto, 'transf_entra' FROM transferencias WHERE usuario_id = $1
    UNION ALL SELECT origen_id, fecha, -monto, 'transf_sale' FROM transferencias WHERE usuario_id = $1
  )`;

/**
 * Saldo de cada bolsillo de un usuario hasta una fecha (incluida).
 * Devuelve [{ id, nombre, emoji, orden, activo, tipo, se_entrega, es_tarjeta, color, fondo, saldo }]
 */
export async function saldosBolsillos(db, usuarioId, hasta = '9999-12-31') {
  return db.query(`
    WITH ${FLUJOS}
    SELECT b.id, b.nombre, b.emoji, b.orden, b.activo, b.tipo, b.se_entrega, b.es_tarjeta, b.color, b.fondo,
           COALESCE(SUM(f.monto), 0) AS saldo
    FROM bolsillos b LEFT JOIN flujos f ON f.bolsillo_id = b.id AND f.fecha <= $2
    WHERE b.usuario_id = $1
    GROUP BY b.id ORDER BY b.orden, b.nombre`, [usuarioId, hasta]);
}

/**
 * Las tres cifras de tu Excel:
 *  - Plata disponible: lo que hay en los bolsillos normales (para gastos obligatorios)
 *  - Plata en bolsillo: lo apartado en bolsillos de deuda (no se puede gastar: se debe)
 *  - Plata real en cuenta: la suma; es lo que debería decir tu banco
 * Los bolsillos que "se entregan al repartir" (Nequi, Transporte) no cuentan:
 * esa plata ya salió del banco.
 */
export function tresCifras(bolsillos) {
  const enBanco = bolsillos.filter((b) => !b.se_entrega);
  const disponible = enBanco.filter((b) => b.tipo === 'normal').reduce((s, b) => s + b.saldo, 0);
  const enBolsillo = enBanco.filter((b) => b.tipo === 'deuda').reduce((s, b) => s + b.saldo, 0);
  return { disponible, en_bolsillo: enBolsillo, real: disponible + enBolsillo };
}

/**
 * Estado de las deudas de un usuario.
 *  - debo (incluida la tarjeta): pendiente = inicial + compras con tarjeta − abonos
 *  - me_deben:                   pendiente = inicial + préstamos − devoluciones − gastos que pagó esa persona
 *  - apartado: saldo del bolsillo donde guardas la plata para esa deuda
 */
export async function estadoDeudas(db, usuarioId, hasta = '9999-12-31', saldos = null) {
  const deudas = await db.query(`
    SELECT d.id, d.nombre, d.emoji, d.direccion, d.es_tarjeta, d.monto_inicial, d.bolsillo_id, d.activo,
      COALESCE(SUM(m.valor) FILTER (WHERE m.tipo = 'abono'), 0) AS abonado,
      COALESCE(SUM(m.valor) FILTER (WHERE m.tipo = 'prestamo'), 0) AS prestado,
      COALESCE(SUM(m.valor) FILTER (WHERE m.tipo = 'devolucion' OR (m.tipo = 'gasto' AND m.medio = '${MEDIO_DEUDOR}')), 0) AS devuelto
    FROM deudas d LEFT JOIN movimientos m ON m.deuda_id = d.id AND m.fecha <= $2
    WHERE d.usuario_id = $1
    GROUP BY d.id ORDER BY d.es_tarjeta DESC, d.direccion, d.nombre`, [usuarioId, hasta]);
  const { gastado } = await db.one(`
    SELECT COALESCE(SUM(valor), 0) AS gastado FROM movimientos
    WHERE usuario_id = $1 AND tipo = 'gasto' AND medio = '${MEDIO_TARJETA}' AND fecha <= $2`, [usuarioId, hasta]);
  const porBolsillo = new Map((saldos || await saldosBolsillos(db, usuarioId, hasta)).map((b) => [b.id, b]));

  return deudas.map((d) => {
    const compras = d.es_tarjeta ? gastado : 0;
    const total = d.direccion === 'debo' ? d.monto_inicial + compras : d.monto_inicial + d.prestado;
    const pagado = d.direccion === 'debo' ? d.abonado : d.devuelto;
    const bolsillo = porBolsillo.get(d.bolsillo_id);
    return {
      ...d,
      compras,
      total,
      pagado,
      pendiente: total - pagado,
      apartado: bolsillo ? bolsillo.saldo : null,
      bolsillo: bolsillo ? bolsillo.nombre : null,
      bolsillo_emoji: bolsillo ? bolsillo.emoji : null,
    };
  });
}

/** Tarjeta de crédito: cuánto debes, cuánto tienes apartado y si te alcanza. */
export function estadoTarjeta(deudas) {
  const t = deudas.find((d) => d.es_tarjeta);
  if (!t) return null;
  const apartado = t.apartado ?? 0;
  return { id: t.id, deuda: t.pendiente, apartado, diferencia: apartado - t.pendiente };
}

/** Rango de fechas de un mes 'AAAA-MM' → { desde, hasta }. */
export function rangoMes(mes) {
  const [a, m] = mes.split('-').map(Number);
  const ultimoDia = new Date(Date.UTC(a, m, 0)).getUTCDate();
  return { desde: `${mes}-01`, hasta: `${mes}-${String(ultimoDia).padStart(2, '0')}` };
}

/**
 * Resumen de un mes: qué entró y qué salió de cada bolsillo ese mes,
 * más los totales del mes, los gastos por medio de pago y por concepto.
 */
export async function resumenMes(db, usuarioId, mes) {
  const { desde, hasta } = rangoMes(mes);
  const p = [usuarioId, desde, hasta];
  const suma = (clase, signo = 1) => `COALESCE(SUM(${signo === -1 ? '-' : ''}f.monto) FILTER (WHERE f.clase = '${clase}'), 0)`;

  const porBolsillo = await db.query(`
    WITH ${FLUJOS}
    SELECT b.id, b.nombre, b.emoji, b.activo, b.tipo, b.se_entrega,
      ${suma('reparto')} AS repartido,
      ${suma('entrada')} AS entradas,
      ${suma('gasto', -1)} AS gastos,
      ${suma('tarjeta')} AS tarjeta_entra,
      ${suma('pago', -1)} AS pagos,
      ${suma('transf_entra')} AS transf_entra,
      ${suma('transf_sale', -1)} AS transf_sale
    FROM bolsillos b LEFT JOIN flujos f ON f.bolsillo_id = b.id AND f.fecha BETWEEN $2 AND $3
    WHERE b.usuario_id = $1
    GROUP BY b.id ORDER BY b.orden, b.nombre`, p);

  const saldosFin = await saldosBolsillos(db, usuarioId, hasta);
  const finPorId = new Map(saldosFin.map((b) => [b.id, b.saldo]));
  const bolsillos = porBolsillo
    .map((b) => ({ ...b, saldo_fin: finPorId.get(b.id) ?? 0 }))
    // Oculta los bolsillos inactivos que no tuvieron nada ese mes
    .filter((b) => b.activo || b.repartido || b.gastos || b.entradas || b.pagos || b.transf_entra || b.transf_sale || b.tarjeta_entra);

  const { sueldo } = await db.one(`
    SELECT COALESCE(SUM(sueldo), 0) AS sueldo FROM quincenas
    WHERE usuario_id = $1 AND fecha BETWEEN $2 AND $3`, p);

  const totales = await db.one(`
    SELECT
      COALESCE(SUM(valor) FILTER (WHERE tipo = 'gasto'), 0) AS gastos,
      COALESCE(SUM(valor) FILTER (WHERE tipo = 'ingreso'), 0) AS ingresos,
      COALESCE(SUM(valor) FILTER (WHERE tipo = 'abono'), 0) AS abonos,
      COALESCE(SUM(valor) FILTER (WHERE tipo = 'prestamo'), 0) AS prestamos,
      COALESCE(SUM(valor) FILTER (WHERE tipo = 'devolucion'), 0) AS devoluciones
    FROM movimientos WHERE usuario_id = $1 AND fecha BETWEEN $2 AND $3`, p);

  const porMedio = await db.query(`
    SELECT medio, SUM(valor) AS total FROM movimientos
    WHERE usuario_id = $1 AND tipo = 'gasto' AND fecha BETWEEN $2 AND $3
    GROUP BY medio ORDER BY total DESC`, p);

  const porConcepto = await db.query(`
    SELECT COALESCE(c.nombre, 'Sin concepto') AS concepto, c.emoji, SUM(m.valor) AS total
    FROM movimientos m LEFT JOIN conceptos c ON c.id = m.concepto_id
    WHERE m.usuario_id = $1 AND m.tipo = 'gasto' AND m.fecha BETWEEN $2 AND $3
    GROUP BY c.nombre, c.emoji ORDER BY total DESC`, p);

  return {
    mes, desde, hasta, sueldo,
    total_gastos: totales.gastos,
    total_ingresos: totales.ingresos,
    total_abonos: totales.abonos,
    total_prestamos: totales.prestamos,
    total_devoluciones: totales.devoluciones,
    cifras: tresCifras(saldosFin),
    bolsillos, por_medio: porMedio, por_concepto: porConcepto,
  };
}
