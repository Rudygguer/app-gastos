# App Gastos

App web personal para llevar el presupuesto por **bolsillos** y **quincenas** (pagos del 1 y del 15).
Reemplaza el Excel `Gastos 2026.xlsx`.

## Decisiones (diciembre 2026)

| Tema | Decisión |
|---|---|
| Usuarios | Principalmente yo (con inicio de sesión) |
| Dispositivos | Celular y PC → web responsive |
| Lenguaje | JavaScript |
| Bolsillos | Vienen 8 bolsillos fijos y se pueden agregar más |
| Reparto del sueldo | Cada quincena escribo a mano cuánto va a cada bolsillo |
| Saldo sobrante | Pasa a la siguiente quincena del mismo bolsillo |
| Medio de pago | Cada movimiento indica tarjeta, efectivo, Nequi o Nu |
| Datos del Excel 2026 | Solo como datos de prueba |
| Entorno | Primero localhost; después la nube (hosting gratuito) |

## Bolsillos iniciales

Apartamento · Mamá · Transporte · Gastos fijos · Nequi/Efectivo · Emergencia · Únicos · Tarjeta

## Versión mínima (MVP)

1. Iniciar sesión
2. Registrar una quincena: sueldo + reparto en bolsillos
3. Registrar movimientos (fecha, valor, bolsillo, medio de pago, descripción)
4. Ver el saldo de cada bolsillo
5. Resumen por mes

Después: préstamos a la familia, deudas con Andy, gráficos.
