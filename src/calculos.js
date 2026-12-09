// Aquí se calculan los saldos. La idea clave de la app:
//
//   NUNCA guardamos un saldo. Solo guardamos lo que pasó (repartos, gastos,
//   ingresos, transferencias) y el saldo se calcula cada vez:
//
//   saldo del bolsillo = repartos + ingresos + transferencias que entran
//                      − gastos − pagos de tarjeta − transferencias que salen
//
// Por eso la plata que sobra en una quincena "pasa sola" a la siguiente.
// Todas las consultas filtran por usuario: cada persona solo ve lo suyo.

/**
 * Saldo de cada bolsillo de un usuario hasta una fecha (incluida).
 * Devuelve [{ id, nombre, emoji, orden, activo, es_tarjeta, entradas, salidas, saldo }]
 */
export async function saldosBolsillos(db, usuarioId, hasta = '9999-12-31') {
  const filas = await db.query(`
    SELECT b.id, b.nombre, b.emoji, b.orden, b.activo, b.es_tarjeta,
      COALESCE((SELECT SUM(r.monto) FROM repartos r JOIN quincenas q ON q.id = r.quincena_id
                WHERE r.bolsillo_id = b.id AND q.fecha <= $2), 0)
    + COALESCE((SELECT SUM(m.valor) FROM movimientos m
                WHERE m.bolsillo_id = b.id AND m.tipo = 'ingreso' AND m.fecha <= $2), 0)
    + COALESCE((SELECT SUM(t.monto) FROM transferencias t
                WHERE t.destino_id = b.id AND t.fecha <= $2), 0) AS entradas,

      COALESCE((SELECT SUM(m.valor) FROM movimientos m
                WHERE m.bolsillo_id = b.id AND m.tipo IN ('gasto', 'pago_tarjeta') AND m.fecha <= $2), 0)
    + COALESCE((SELECT SUM(t.monto) FROM transferencias t
                WHERE t.origen_id = b.id AND t.fecha <= $2), 0) AS salidas
    FROM bolsillos b
    WHERE b.usuario_id = $1
    ORDER BY b.orden, b.nombre`, [usuarioId, hasta]);
  return filas.map((b) => ({ ...b, saldo: b.entradas - b.salidas }));
}

/**
 * Estado de la tarjeta de crédito de un usuario:
 *  - deuda: lo gastado con tarjeta − lo pagado. Si es negativa, hay saldo a favor.
 *  - apartado: saldo del bolsillo marcado como tarjeta.
 */
export async function estadoTarjeta(db, usuarioId, hasta = '9999-12-31') {
  const { gastado, pagado } = await db.one(`
    SELECT
      COALESCE(SUM(valor) FILTER (WHERE tipo = 'gasto' AND medio = 'Tarjeta'), 0) AS gastado,
      COALESCE(SUM(valor) FILTER (WHERE tipo = 'pago_tarjeta'), 0) AS pagado
    FROM movimientos WHERE usuario_id = $1 AND fecha <= $2`, [usuarioId, hasta]);
  const bolsilloTarjeta = (await saldosBolsillos(db, usuarioId, hasta)).find((b) => b.es_tarjeta);
  const apartado = bolsilloTarjeta ? bolsilloTarjeta.saldo : 0;
  const deuda = gastado - pagado;
  return { gastado, pagado, deuda, apartado, diferencia: apartado - deuda };
}

/** Rango de fechas de un mes 'AAAA-MM' → { desde, hasta }. */
export function rangoMes(mes) {
  const [a, m] = mes.split('-').map(Number);
  const ultimoDia = new Date(Date.UTC(a, m, 0)).getUTCDate();
  return { desde: `${mes}-01`, hasta: `${mes}-${String(ultimoDia).padStart(2, '0')}` };
}

/**
 * Resumen de un mes: qué entró y qué salió de cada bolsillo ese mes,
 * más los totales del mes y los gastos por medio de pago.
 */
export async function resumenMes(db, usuarioId, mes) {
  const { desde, hasta } = rangoMes(mes);
  const p = [usuarioId, desde, hasta];

  const porBolsillo = await db.query(`
    SELECT b.id, b.nombre, b.emoji, b.activo,
      COALESCE((SELECT SUM(r.monto) FROM repartos r JOIN quincenas q ON q.id = r.quincena_id
                WHERE r.bolsillo_id = b.id AND q.fecha BETWEEN $2 AND $3), 0) AS repartido,
      COALESCE((SELECT SUM(valor) FROM movimientos
                WHERE bolsillo_id = b.id AND tipo = 'ingreso' AND fecha BETWEEN $2 AND $3), 0) AS ingresos,
      COALESCE((SELECT SUM(valor) FROM movimientos
                WHERE bolsillo_id = b.id AND tipo = 'gasto' AND fecha BETWEEN $2 AND $3), 0) AS gastos,
      COALESCE((SELECT SUM(valor) FROM movimientos
                WHERE bolsillo_id = b.id AND tipo = 'pago_tarjeta' AND fecha BETWEEN $2 AND $3), 0) AS pagos_tarjeta,
      COALESCE((SELECT SUM(monto) FROM transferencias
                WHERE destino_id = b.id AND fecha BETWEEN $2 AND $3), 0) AS transf_entra,
      COALESCE((SELECT SUM(monto) FROM transferencias
                WHERE origen_id = b.id AND fecha BETWEEN $2 AND $3), 0) AS transf_sale
    FROM bolsillos b WHERE b.usuario_id = $1 ORDER BY b.orden, b.nombre`, p);

  const saldosFin = new Map((await saldosBolsillos(db, usuarioId, hasta)).map((b) => [b.id, b.saldo]));
  const bolsillos = porBolsillo
    .map((b) => ({ ...b, saldo_fin: saldosFin.get(b.id) ?? 0 }))
    // Oculta los bolsillos inactivos que no tuvieron nada ese mes
    .filter((b) => b.activo || b.repartido || b.gastos || b.ingresos || b.transf_entra || b.transf_sale);

  const { sueldo } = await db.one(`
    SELECT COALESCE(SUM(sueldo), 0) AS sueldo FROM quincenas
    WHERE usuario_id = $1 AND fecha BETWEEN $2 AND $3`, p);

  const porMedio = await db.query(`
    SELECT medio, SUM(valor) AS total FROM movimientos
    WHERE usuario_id = $1 AND tipo = 'gasto' AND fecha BETWEEN $2 AND $3
    GROUP BY medio ORDER BY total DESC`, p);

  return {
    mes, desde, hasta, sueldo,
    total_ingresos: bolsillos.reduce((s, b) => s + b.ingresos, 0),
    total_gastos: bolsillos.reduce((s, b) => s + b.gastos, 0),
    total_pagos_tarjeta: bolsillos.reduce((s, b) => s + b.pagos_tarjeta, 0),
    bolsillos, por_medio: porMedio,
  };
}
