# App Gastos

App web personal para llevar el presupuesto por **bolsillos** y **quincenas** (pagos del 1 y del 15).
Reemplaza el Excel `Gastos 2026.xlsx`. Funciona en el celular y en el PC.

## Cómo arrancarla (en tu PC)

Necesitas Node.js 22.13 o más nuevo (tienes el 24).

```powershell
npm install
```

```powershell
npm run datos-prueba
```

```powershell
npm run dev
```

Abre **http://localhost:3000** y entra con el usuario de prueba: `prueba` / `prueba-2026`.

| Comando | Qué hace |
|---|---|
| `npm run dev` | Arranca el servidor y lo reinicia solo cuando cambias un archivo |
| `npm start` | Arranca el servidor normal |
| `npm run crear-usuario` | Crea tu usuario real (pide usuario y contraseña) |
| `npm run datos-prueba` | Carga datos aproximados del Excel 2026 (solo si la base está vacía) |
| `npm run datos-prueba -- --reemplazar` | Borra quincenas y movimientos y vuelve a cargar los de prueba |
| `npm test` | Corre las pruebas automáticas |

**Para usarla de verdad:** borra la carpeta `data/`, arranca con `npm run dev` y crea tu usuario con `npm run crear-usuario`.

### Usarla desde el celular en tu casa

Si el celular está en el mismo Wi-Fi que el PC, abre `http://IP-DE-TU-PC:3000` en el celular
(la IP la ves con `ipconfig` → "Dirección IPv4"). Windows puede pedir permiso en el firewall.

## Cómo funciona

**Los saldos no se guardan, se calculan.** Solo se guarda lo que pasó, y el saldo de cada bolsillo es:

```
saldo = repartos + ingresos + transferencias que entran
      − gastos − pagos de tarjeta − transferencias que salen
```

Por eso lo que sobra en una quincena pasa solo a la siguiente.

**Tarjeta de crédito:** un gasto con medio *Tarjeta* sale de su bolsillo y sube la deuda de la tarjeta.
El bolsillo *Tarjeta* es la plata apartada para pagarla. Un movimiento *Pago de tarjeta* sale de ese
bolsillo y baja la deuda. La pantalla de inicio compara deuda contra lo apartado.

## Estructura

```
src/
  servidor.js     arranca el servidor
  app.js          rutas de la API (/api/...)
  db.js           base de datos SQLite y tablas
  calculos.js     cálculo de saldos, tarjeta y resumen del mes
  auth.js         inicio de sesión (contraseñas cifradas con scrypt, cookie httpOnly)
  validar.js      revisión de los datos que llegan
public/
  index.html      la página
  estilos.css     diseño (primero celular, luego PC)
  js/api.js       llamadas al servidor y formato de pesos y fechas
  js/app.js       las pantallas
scripts/          crear usuario y cargar datos de prueba
test/             pruebas automáticas
data/             la base de datos (no se sube a git)
datos-prueba/     datos sacados del Excel (no se suben a git)
```

## Tablas

| Tabla | Guarda |
|---|---|
| `bolsillos` | nombre, orden, si está activo y si es el de la tarjeta |
| `quincenas` | fecha (día 1 o 15) y sueldo |
| `repartos` | cuánto de cada quincena va a cada bolsillo (debe cuadrar con el sueldo) |
| `movimientos` | gastos, ingresos extra y pagos de tarjeta |
| `transferencias` | plata movida entre bolsillos |
| `usuarios`, `sesiones` | inicio de sesión |

## Decisiones (diciembre 2026)

| Tema | Decisión |
|---|---|
| Usuarios | Principalmente yo (con inicio de sesión) |
| Dispositivos | Celular y PC → web responsive |
| Lenguaje | JavaScript (Node.js + Express, HTML/CSS/JS sin frameworks) |
| Base de datos | SQLite (incluido en Node) |
| Bolsillos | 8 iniciales; se pueden agregar, renombrar, ordenar y ocultar |
| Reparto del sueldo | Cada quincena se escribe a mano; debe cuadrar en 0 |
| Saldo sobrante | Pasa a la siguiente quincena del mismo bolsillo |
| Medio de pago | Tarjeta, Efectivo, Nequi, Nu, Débito |
| Transferencias | Entre bolsillos, sin contar como gasto |
| Datos del Excel 2026 | Solo como datos de prueba (aproximados) |
| Entorno | Primero localhost; después la nube |

## Pendiente (después del MVP)

- Préstamos a la familia y abonos
- Cuentas con Andy
- Gráficos
- Publicar en un hosting gratuito (revisar condiciones vigentes antes de elegir)
