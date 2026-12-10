// Validaciones de los datos que llegan del navegador.
// Nunca hay que confiar en lo que envía el cliente: el servidor revisa todo.

export class ErrorValidacion extends Error {
  constructor(mensaje) {
    super(mensaje);
    this.status = 400;
  }
}

export function fecha(valor, campo = 'fecha') {
  if (typeof valor !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(valor)) {
    throw new ErrorValidacion(`La ${campo} debe tener el formato AAAA-MM-DD.`);
  }
  const d = new Date(valor + 'T00:00:00Z');
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== valor) {
    throw new ErrorValidacion(`La ${campo} no es una fecha válida.`);
  }
  return valor;
}

export function mes(valor) {
  if (typeof valor !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(valor)) {
    throw new ErrorValidacion('El mes debe tener el formato AAAA-MM.');
  }
  return valor;
}

/** Pesos enteros. positivo = true exige > 0; si no, acepta 0. */
export function pesos(valor, campo = 'valor', { positivo = true } = {}) {
  const n = Number(valor);
  if (!Number.isInteger(n) || n < 0 || (positivo && n === 0) || n > 1e12) {
    throw new ErrorValidacion(`El ${campo} debe ser un número entero de pesos${positivo ? ' mayor que 0' : ''}.`);
  }
  return n;
}

export function texto(valor, campo, { max = 200, requerido = false } = {}) {
  if (valor === undefined || valor === null || String(valor).trim() === '') {
    if (requerido) throw new ErrorValidacion(`Falta ${campo}.`);
    return null;
  }
  const t = String(valor).trim();
  if (t.length > max) throw new ErrorValidacion(`${campo} puede tener máximo ${max} caracteres.`);
  return t;
}

/**
 * Un emoji (o nada). Acepta emojis compuestos como 👩‍👧 o 🛍️, pero no letras ni números,
 * para que no se pueda escribir texto en ese campo.
 */
export function emoji(valor) {
  if (valor === undefined || valor === null || String(valor).trim() === '') return null;
  const e = String(valor).trim();
  if (e.length > 16 || !/\p{Extended_Pictographic}/u.test(e) || /[\p{L}\p{N}\s]/u.test(e)) {
    throw new ErrorValidacion('Elige un solo emoji.');
  }
  return e;
}

export function unoDe(valor, opciones, campo) {
  if (!opciones.includes(valor)) {
    throw new ErrorValidacion(`${campo} debe ser uno de: ${opciones.join(', ')}.`);
  }
  return valor;
}

export function id(valor, campo = 'id') {
  const n = Number(valor);
  if (!Number.isInteger(n) || n <= 0) throw new ErrorValidacion(`${campo} no es válido.`);
  return n;
}

/** Un color en formato #RRGGBB (o nada). */
export function color(valor) {
  if (valor === undefined || valor === null || valor === '') return null;
  if (typeof valor !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(valor)) {
    throw new ErrorValidacion('El color debe tener el formato #RRGGBB.');
  }
  return valor.toLowerCase();
}

/** Error 403: no tienes permiso para esto. */
export function prohibido(mensaje) {
  const e = new ErrorValidacion(mensaje);
  e.status = 403;
  return e;
}
