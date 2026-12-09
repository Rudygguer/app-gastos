# App Gastos

App web personal para llevar el presupuesto por **bolsillos** y **quincenas** (pagos del 1 y del 15).
Reemplaza el Excel `Gastos 2026.xlsx`. Funciona en el celular y en el PC.
Tiene **varias cuentas separadas**: cada persona ve solo sus datos.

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

Abre **http://localhost:3000** y entra con el usuario de prueba: `prueba` / `prueba-gastos-2026`
(solo existe en tu PC y es administrador, para probar la pestaña Admin).

| Comando | Qué hace |
|---|---|
| `npm run dev` | Arranca el servidor y lo reinicia solo cuando cambias un archivo |
| `npm start` | Arranca el servidor normal |
| `npm run admin -- crear` | Crea la cuenta de administración (pide usuario y contraseña) |
| `npm run admin -- restablecer` | Último recurso: pone contraseña nueva a cualquier usuario |
| `npm run datos-prueba` | Crea el usuario de prueba con datos aproximados del Excel 2026 (solo en tu PC) |
| `npm run datos-prueba -- --reemplazar` | Borra los datos del usuario de prueba y los vuelve a cargar |
| `npm test` | Corre las pruebas automáticas |

Los scripts usan la base local, o **Supabase** si el archivo `.env` tiene `DATABASE_URL` (ver `.env.example`).

## En la nube

- **Base de datos:** Supabase (PostgreSQL, plan gratis), proyecto `app-gastos`.
- **Servidor:** Render (plan gratis), configurado en `render.yaml`. Cada cambio subido a GitHub se publica solo.
- La conexión (`DATABASE_URL`, con la contraseña de la base) solo está en Render y en tu `.env`. **Nunca en GitHub.**
- En el plan gratis de Render el servidor se duerme tras 15 minutos sin uso: la primera visita tarda ~1 minuto.

## Cuentas

- **Registro con invitación:** en *Mi cuenta* cualquier persona crea un código (sirve una vez, vence en 7 días).
  Quien lo recibe se registra y empieza con su cuenta vacía.
- **Olvidé mi contraseña:** al registrarse cada persona recibe un **código de recuperación** (se muestra una sola vez).
  Con él crea una contraseña nueva y recibe un código nuevo.
- **Admin:** ve usuarios e invitaciones (nunca la plata de nadie), da contraseñas temporales
  (la persona debe cambiarla al entrar) y activa o desactiva cuentas.
- Contraseñas de mínimo 12 caracteres, cifradas con scrypt. Máximo 10 intentos fallidos cada 15 minutos.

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
  db.js           conexión a PostgreSQL (Supabase o PGlite local) y migraciones
  calculos.js     cálculo de saldos, tarjeta y resumen del mes
  auth.js         cuentas: login, registro, recuperación, admin (scrypt, cookie httpOnly)
  validar.js      revisión de los datos que llegan
public/
  index.html      la página
  estilos.css     diseño (primero celular, luego PC)
  js/api.js       llamadas al servidor y formato de pesos y fechas
  js/app.js       las pantallas
scripts/          administración y datos de prueba
test/             pruebas automáticas
data/             la base de datos (no se sube a git)
datos-prueba/     datos sacados del Excel (no se suben a git)
```

## Tablas

| Tabla | Guarda |
|---|---|
| `bolsillos` | de qué usuario es, nombre, emoji, orden, si está activo y si es el de la tarjeta |
| `quincenas` | fecha (día 1 o 15) y sueldo |
| `repartos` | cuánto de cada quincena va a cada bolsillo (debe cuadrar con el sueldo) |
| `movimientos` | gastos, ingresos extra y pagos de tarjeta |
| `transferencias` | plata movida entre bolsillos |
| `usuarios`, `sesiones`, `invitaciones` | cuentas |
| `migraciones` | qué cambios de estructura ya se aplicaron |

Todas las tablas de datos tienen `usuario_id` y cada consulta filtra por quien inició sesión.

## Decisiones (diciembre 2026)

| Tema | Decisión |
|---|---|
| Usuarios | Varias cuentas separadas, registro con invitación, sin correo |
| Dispositivos | Celular y PC → web responsive |
| Lenguaje | JavaScript (Node.js + Express, HTML/CSS/JS sin frameworks) |
| Base de datos | PostgreSQL: Supabase en la nube, PGlite en el PC |
| Bolsillos | 8 iniciales; se pueden agregar, renombrar, ordenar y ocultar |
| Reparto del sueldo | Cada quincena se escribe a mano; debe cuadrar en 0 |
| Saldo sobrante | Pasa a la siguiente quincena del mismo bolsillo |
| Medio de pago | Tarjeta, Efectivo, Nequi, Nu, Débito |
| Transferencias | Entre bolsillos, sin contar como gasto |
| Datos del Excel 2026 | Solo como datos de prueba (aproximados) |
| Entorno | Render (gratis) + Supabase (gratis) |

## Pendiente (después del MVP)

- Préstamos a la familia y abonos
- Cuentas con Andy
- Gráficos
- Hogares (ver sin editar los datos de otra persona)
- Personalización (colores e imágenes de fondo)
