// Aquí se calculan los saldos. La idea clave de la app:
//
//   NUNCA guardamos un saldo. Solo guardamos lo que pasó (repartos, gastos,
//   ingresos, transferencias) y el saldo se calcula cada vez:
//
//   saldo del bolsillo = repartos + ingresos + transferencias que entran
//                      − gastos − pagos de tarjeta − transferencias que salen
//
// Por eso la plata que sobra en una quincena "pasa sola" a la siguiente.

/**
 * Saldo de cada bolsillo hasta una fecha (incluida). Sin fecha = hasta hoy y más.
 * Devuelve [{ id, nombre, orden, activo, es_tarjeta, entradas, salidas, saldo }]
 */
export function saldosBolsillos(db, hasta = '9999-12-31') {
  return db.prepare(`
    SELECT b.id, b.nombre, b.emoji, b.orden, b.activo, b.es_tarjeta,
      COALESCE((SELECT SUM(r.monto) FROM repartos r JOIN quincenas q ON q.id = r.quincena_id
                WHERE r.bolsillo_id = b.id AND q.fecha <= :hasta), 0)
    + COALESCE((SELECT SUM(m.valor) FROM movimientos m
                WHERE m.bolsillo_id = b.id AND m.tipo = 'ingreso' AND m.fecha <= :hasta), 0)
    + COALESCE((SELECT SUM(t.monto) FROM transferencias t
                WHERE t.destino_id = b.id AND t.fecha <= :hasta), 0) AS entradas,

      COALESCE((SELECT SUM(m.valor) FROM movimientos m
                WHERE m.bolsillo_id = b.id AND m.tipo IN ('gasto', 'pago_tarjeta') AND m.fecha <= :hasta), 0)
    + COALESCE((SELECT SUM(t.monto) FROM transferencias t
                WHERE t.origen_id = b.id AND t.fecha <= :hasta), 0) AS salidas
    FROM bolsillos b
    ORDER BY b.orden, b.nombre
  `).all({ hasta }).map((b) => ({ ...b, saldo: b.entradas - b.salidas }));
}

/**
 * Estado de la tarjeta de crédito:
 *  - deuda: lo gastado con tarjeta − lo pagado. Si es negativa, hay saldo a favor.
 *  - apartado: saldo del bolsillo marcado como tarjeta.
 */
export function estadoTarjeta(db, hasta = '9999-12-31') {
  const { gastado } = db.prepare(`
    SELECT COALESCE(SUM(valor), 0) AS gastado FROM movimientos
    WHERE tipo = 'gasto' AND medio = 'Tarjeta' AND fecha <= ?`).get(hasta);
  const { pagado } = db.prepare(`
    SELECT COALESCE(SUM(valor), 0) AS pagado FROM movimientos
    WHERE tipo = 'pago_tarjeta' AND fecha <= ?`).get(hasta);
  const bolsilloTarjeta = saldosBolsillos(db, hasta).find((b) => b.es_tarjeta);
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
export function resumenMes(db, mes) {
  const { desde, hasta } = rangoMes(mes);
  const p = { desde, hasta };

  const porBolsillo = db.prepare(`
    SELECT b.id, b.nombre, b.emoji, b.activo,
      COALESCE((SELECT SUM(r.monto) FROM repartos r JOIN quincenas q ON q.id = r.quincena_id
                WHERE r.bolsillo_id = b.id AND q.fecha BETWEEN :desde AND :hasta), 0) AS repartido,
      COALESCE((SELECT SUM(valor) FROM movimientos
                WHERE bolsillo_id = b.id AND tipo = 'ingreso' AND fecha BETWEEN :desde AND :hasta), 0) AS ingresos,
      COALESCE((SELECT SUM(valor) FROM movimientos
                WHERE bolsillo_id = b.id AND tipo = 'gasto' AND fecha BETWEEN :desde AND :hasta), 0) AS gastos,
      COALESCE((SELECT SUM(valor) FROM movimientos
                WHERE bolsillo_id = b.id AND tipo = 'pago_tarjeta' AND fecha BETWEEN :desde AND :hasta), 0) AS pagos_tarjeta,
      COALESCE((SELECT SUM(monto) FROM transferencias
                WHERE destino_id = b.id AND fecha BETWEEN :desde AND :hasta), 0) AS transf_entra,
      COALESCE((SELECT SUM(monto) FROM transferencias
                WHERE origen_id = b.id AND fecha BETWEEN :desde AND :hasta), 0) AS transf_sale
    FROM bolsillos b ORDER BY b.orden, b.nombre
  `).all(p);

  const saldosFin = new Map(saldosBolsillos(db, hasta).map((b) => [b.id, b.saldo]));
  const bolsillos = porBolsillo
    .map((b) => ({ ...b, saldo_fin: saldosFin.get(b.id) ?? 0 }))
    // Oculta los bolsillos inactivos que no tuvieron nada ese mes
    .filter((b) => b.activo || b.repartido || b.gastos || b.ingresos || b.transf_entra || b.transf_sale);

  const { sueldo } = db.prepare(`
    SELECT COALESCE(SUM(sueldo), 0) AS sueldo FROM quincenas WHERE fecha BETWEEN ? AND ?`).get(desde, hasta);

  const porMedio = db.prepare(`
    SELECT medio, SUM(valor) AS total FROM movimientos
    WHERE tipo = 'gasto' AND fecha BETWEEN ? AND ?
    GROUP BY medio ORDER BY total DESC`).all(desde, hasta);

  const totalGastos = bolsillos.reduce((s, b) => s + b.gastos, 0);
  const totalIngresos = bolsillos.reduce((s, b) => s + b.ingresos, 0);
  const totalPagosTarjeta = bolsillos.reduce((s, b) => s + b.pagos_tarjeta, 0);

  return {
    mes, desde, hasta, sueldo,
    total_ingresos: totalIngresos,
    total_gastos: totalGastos,
    total_pagos_tarjeta: totalPagosTarjeta,
    bolsillos, por_medio: porMedio,
  };
}
