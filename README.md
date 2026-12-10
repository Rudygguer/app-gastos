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
saldo = repartos + ingresos + devoluciones + transferencias que entran
      + compras con tarjeta (solo en el bolsillo de la tarjeta)
      − gastos − abonos − préstamos − transferencias que salen
```

Por eso lo que sobra en una quincena pasa solo a la siguiente.

**Medios de pago:** *Débito / Efectivo* (sale del bolsillo), *Tarjeta de crédito* (la plata pasa del
bolsillo al bolsillo de la tarjeta y sube la deuda) y *Lo pagó alguien que me debe* (no sale plata:
baja lo que esa persona te debe).

**Deudas:** lo que debes (la tarjeta, mamá) se paga con *abonos*; lo que te deben sube con *préstamos*
y baja con *devoluciones*. Cada deuda puede tener un bolsillo donde se aparta la plata.

**Tres cifras** (sin contar los bolsillos que *se entregan al repartir*, como Nequi y Transporte):
Plata disponible (bolsillos para gastos) + Plata en bolsillo (bolsillos de deuda) = Plata real en cuenta,
que se compara con el banco en *Cuadrar con el banco*.

**Hogares:** varias personas pueden VER (nunca editar) las cuentas de las otras. Cada una elige si
comparte todo o solo el resumen. El servidor lo revisa en cada petición (`src/hogares.js`).

**Personalización:** cada persona elige su color principal, color de botones e imagen de fondo, y el
color e imagen de cada bolsillo. Las fotos se achican en el navegador y se guardan en la base de datos.

## Estructura

```
src/
  servidor.js     arranca el servidor
  app.js          rutas de la API (/api/...)
  db.js           conexión a PostgreSQL (Supabase o PGlite local) y migraciones
  calculos.js     cálculo de saldos, tres cifras, deudas y resumen del mes
  hogares.js      hogares: ver (sin editar) las cuentas de otra persona
  personalizar.js colores, fondos e imágenes
  auth.js         cuentas: login, registro, recuperación, admin (scrypt, cookie httpOnly)
  validar.js      revisión de los datos que llegan
public/
  index.html      la página
  fondos/         imágenes de la galería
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
| `bolsillos` | nombre, emoji, orden, tipo (gastos o deuda), si se entrega, si es el de la tarjeta, color y fondo |
| `conceptos` | en qué se gasta (Mercado, Luz, HBO…) y a qué bolsillo va |
| `deudas` | lo que debes y lo que te deben, con su monto inicial y su bolsillo |
| `quincenas` | fecha (día 1 o 15) y sueldo |
| `repartos` | cuánto de cada quincena va a cada bolsillo (debe cuadrar con el sueldo) |
| `movimientos` | gastos, ingresos, abonos, préstamos y devoluciones |
| `transferencias` | plata movida entre bolsillos |
| `usuarios`, `sesiones`, `invitaciones` | cuentas (y colores de cada persona) |
| `hogares`, `hogar_miembros` | quién comparte sus cuentas con quién |
| `imagenes` | fotos subidas para fondos |
| `migraciones` | qué cambios de estructura ya se aplicaron |

Todas las tablas de datos tienen `usuario_id` y cada consulta filtra por quien inició sesión.

## Decisiones (diciembre 2026)

| Tema | Decisión |
|---|---|
| Usuarios | Varias cuentas separadas, registro con invitación, sin correo |
| Dispositivos | Celular y PC → web responsive |
| Lenguaje | JavaScript (Node.js + Express, HTML/CSS/JS sin frameworks) |
| Base de datos | PostgreSQL: Supabase en la nube, PGlite en el PC |
| Bolsillos | 9 iniciales (con Caja y Tarjeta de crédito); se pueden agregar, renombrar, ordenar y ocultar |
| Reparto del sueldo | Cada quincena se escribe a mano; debe cuadrar en 0 |
| Saldo sobrante | Pasa a la siguiente quincena del mismo bolsillo |
| Medio de pago | Débito / Efectivo, Tarjeta de crédito, Lo pagó alguien que me debe |
| Transferencias | Entre bolsillos, sin contar como gasto |
| Datos del Excel 2026 | Solo como datos de prueba (aproximados) |
| Entorno | Render (gratis) + Supabase (gratis) |

## Pendiente

- Gráficos
- Cuentas con Andy (se puede usar un hogar)
