// Funciones de apoyo para hablar con el servidor y dar formato a los datos.

/**
 * Llama a la API del servidor y devuelve el JSON de la respuesta.
 * Si el servidor responde con error, lanza un Error con el mensaje que mandó.
 */
export async function api(ruta, { metodo = 'GET', datos } = {}) {
  const opciones = { method: metodo, headers: {} };
  if (datos !== undefined) {
    opciones.headers['Content-Type'] = 'application/json';
    opciones.body = JSON.stringify(datos);
  }
  const res = await fetch('/api' + ruta, opciones);
  const json = await res.json().catch(() => ({}));
  const publicas = ['/login', '/registro', '/recuperar', '/cuenta/contrasena'];
  if (res.status === 401 && !publicas.includes(ruta)) {
    location.hash = '#/login';
    throw new Error(json.error || 'Inicia sesión.');
  }
  // Con contraseña temporal, el servidor solo deja cambiarla
  if (res.status === 403 && json.debe_cambiar) {
    location.hash = '#/cambiar-contrasena';
    throw new Error(json.error);
  }
  if (!res.ok) throw new Error(json.error || `Error ${res.status}`);
  return json;
}

const formatoPesos = new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 });
/** 1500000 → "$ 1.500.000" */
export const pesos = (n) => formatoPesos.format(n || 0);

/** Convierte lo que escribe el usuario ("1.500.000", "$ 20 000") a número entero. */
export const leerPesos = (texto) => Number(String(texto || '').replace(/[^\d]/g, '')) || 0;

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto',
  'septiembre', 'octubre', 'noviembre', 'diciembre'];

/** '2026-12-08' → '8 dic 2026' */
export function fechaCorta(iso) {
  const [a, m, d] = iso.split('-').map(Number);
  return `${d} ${MESES[m - 1].slice(0, 3)} ${a}`;
}

/** '2026-12' → 'diciembre 2026' */
export function nombreMes(mes) {
  const [a, m] = mes.split('-').map(Number);
  return `${MESES[m - 1]} ${a}`;
}

/** '2026-12-15' → 'Quincena del 15 · diciembre 2026' */
export function nombreQuincena(fecha) {
  return `Quincena del ${Number(fecha.slice(8))} · ${nombreMes(fecha.slice(0, 7))}`;
}

/** Fecha de hoy en formato AAAA-MM-DD (hora local, no UTC). */
export function hoy() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export const mesActual = () => hoy().slice(0, 7);

/** Suma o resta meses a 'AAAA-MM'. */
export function moverMes(mes, delta) {
  const [a, m] = mes.split('-').map(Number);
  const d = new Date(a, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export const NOMBRE_TIPO = { gasto: 'Gasto', ingreso: 'Ingreso', pago_tarjeta: 'Pago de tarjeta' };
