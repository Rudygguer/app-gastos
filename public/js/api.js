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

export const NOMBRE_TIPO = {
  gasto: 'Gasto', ingreso: 'Ingreso', abono: 'Abono a deuda', prestamo: 'Préstamo', devolucion: 'Me devolvieron',
};

export const MEDIO_DEBITO = 'Débito / Efectivo';
export const MEDIO_TARJETA = 'Tarjeta de crédito';
export const MEDIO_DEUDOR = 'Lo pagó alguien que me debe';

/** 'galeria:oceano' → '/fondos/oceano.svg'   'imagen:12' → '/api/imagenes/12' */
export function urlFondo(fondo) {
  if (!fondo) return null;
  if (fondo.startsWith('galeria:')) return `/fondos/${fondo.slice(8)}.svg`;
  if (fondo.startsWith('imagen:')) return `/api/imagenes/${fondo.slice(7)}`;
  return null;
}

/**
 * Achica una foto en el navegador antes de subirla (así pesa ~150 KB en vez de varios MB)
 * y la devuelve en base64, lista para enviar al servidor.
 */
export async function achicarImagen(archivo, maxLado = 1600) {
  if (!archivo.type.startsWith('image/')) throw new Error('Ese archivo no es una imagen.');
  const url = URL.createObjectURL(archivo);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const escala = Math.min(1, maxLado / Math.max(img.naturalWidth, img.naturalHeight));
    const lienzo = document.createElement('canvas');
    lienzo.width = Math.round(img.naturalWidth * escala);
    lienzo.height = Math.round(img.naturalHeight * escala);
    lienzo.getContext('2d').drawImage(img, 0, 0, lienzo.width, lienzo.height);
    let calidad = 0.82;
    let datos = lienzo.toDataURL('image/jpeg', calidad);
    while (datos.length > 600_000 && calidad > 0.4) { // que no pase de ~450 KB
      calidad -= 0.12;
      datos = lienzo.toDataURL('image/jpeg', calidad);
    }
    return datos.split(',')[1];
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Saca el color principal de una imagen, para proponerlo como color del bolsillo.
 * Achica la imagen a 32x32, agrupa los píxeles por colores parecidos y se queda con
 * el grupo más grande (ignorando casi-blancos y casi-negros). Si sale muy claro, lo
 * oscurece un poco para que el texto blanco se lea encima.
 */
export async function colorDeImagen(url) {
  const img = new Image();
  img.src = url;
  await img.decode();
  const lienzo = document.createElement('canvas');
  lienzo.width = 32;
  lienzo.height = 32;
  const ctx = lienzo.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, 32, 32);
  const px = ctx.getImageData(0, 0, 32, 32).data;
  const grupos = new Map();
  for (let i = 0; i < px.length; i += 4) {
    const [r, g, b, a] = [px[i], px[i + 1], px[i + 2], px[i + 3]];
    if (a < 128) continue;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const peso = max > 240 && min > 225 ? 0.1 : max < 25 ? 0.2 : 1; // casi blanco o casi negro cuentan poco
    const clave = `${r >> 6}-${g >> 6}-${b >> 6}`;
    const x = grupos.get(clave) || { n: 0, r: 0, g: 0, b: 0 };
    x.n += peso; x.r += r * peso; x.g += g * peso; x.b += b * peso;
    grupos.set(clave, x);
  }
  const mayor = [...grupos.values()].sort((a, b) => b.n - a.n)[0];
  if (!mayor) return null;
  let [r, g, b] = [mayor.r / mayor.n, mayor.g / mayor.n, mayor.b / mayor.n];
  const luz = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  if (luz > 0.6) {
    const f = 0.6 / luz;
    [r, g, b] = [r * f, g * f, b * f];
  }
  return `#${[r, g, b].map((c) => Math.round(c).toString(16).padStart(2, '0')).join('')}`;
}
