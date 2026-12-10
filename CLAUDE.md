# Instrucciones para Claude en este proyecto

## Con quién trabajas
- El dueño está **aprendiendo** a programar (Java y web). Quiere entender, no "vibe coding".
- **Responde siempre en español**, con palabras simples, y explica el porqué de cada cambio.

## Cómo trabajar
- Ante "¿podemos hacer X?" o una función nueva, **no cambies el código de una vez**:
  1. Explica si se puede y cómo funcionaría.
  2. Haz preguntas para afinar los detalles.
  3. Pregunta explícitamente si se implementa. Solo con su "sí" se escribe código.
- **Pregunta antes de hacer commit y push** ("¿Subo este cambio a GitHub?"), salvo que él ya lo haya pedido.
  Un push a `main` se publica solo en Render y aplica las migraciones en Supabase.
- Después de un cambio: corre `npm test` y, si se ve en pantalla, pruébalo en el navegador.

## Reglas de seguridad
- **Nunca subas datos personales a git**: `data/`, `datos-prueba/`, `.env` y los `.xlsx` están en `.gitignore`.
- `DATABASE_URL` y las contraseñas viven solo en Render y en el PC del dueño. Nunca en GitHub ni en el chat.
- Claude **no escribe contraseñas** en páginas ni crea cuentas: eso lo hace el dueño.
- El usuario de prueba `prueba` (de `npm run datos-prueba`) existe **solo en local**, nunca en la nube.
- No toques nada del proyecto **potencia / potenia** (ni carpeta, ni el servicio en Render).
  En Supabase, no toques el proyecto **crochet**.
- **Nunca edites una migración ya publicada** en `src/db.js`: agrega una nueva (la última es la 4).

## Dónde está todo
- Código: este repositorio (`main`). En la nube: https://app-gastos-tw5q.onrender.com (Render, autoDeploy).
- Base de datos: Supabase (proyecto app-gastos) en la nube; PGlite en `data/pg` en local.
- Qué hace cada archivo, las tablas y las decisiones: ver `README.md`.
- Repositorios nuevos del dueño: en su PC van en `Escritorio\Proyectos Con Claude`.

## Detalles técnicos que importan
- CSP solo `'self'`: los estilos dinámicos van por CSSOM (`el.style.setProperty`), no con `style=""`.
- Los saldos no se guardan: se calculan desde los movimientos (`src/calculos.js`).
- Toda consulta filtra por `usuario_id`; leer datos de otra persona solo con `?de=` y hogar compartido (`src/hogares.js`).

## Pendiente
- El dueño debe cambiar la contraseña de la base de Supabase y actualizar `DATABASE_URL` en Render.
- Ideas futuras: gráficos; cuentas con Andy (se puede usar un hogar).
