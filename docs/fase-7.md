# Fase 7 — Dividendo anual calculado

> Estado: **aprobado por el usuario (2026-12-02).** Contrato **v0.8.0** publicado (convención v0.8 en `info.description`; `Instrument` + `effectiveAnnualDividendPerShare`, `annualDividendSource`, `annualDividendNeedsManual`; `Position.annualDividendPerShare` = vigente).
> **Completada y revisada (2026-12-02).** Desplegada y verificada por el usuario en la UI. Con datos reales: totales sin cambios (todas las posiciones abiertas tienen manual) y alertan BITO, ENELGXCH, MCD y MSFT. El aviso es un distintivo "Ingresar a mano" con `HelpTip`. Hallazgo: en varios instrumentos chilenos el calculado supera al manual por pagos de diciembre de 2025 importados como `OTHER` (posibles adicionales sin clasificar).

**Objetivo:** calcular el dividendo anual por acción de cada instrumento con el promedio de lo cobrado en los últimos 3 años. Si no se puede calcular, avisar para que se ingrese a mano.

Lectura obligatoria:
- `docs/arquitectura.md`;
- `docs/fase-5.md` (DPA por pago y ventana TTM);
- `docs/fase-6.md` (normalización por splits);
- `contracts/openapi.yaml` **v0.8.0**.

## 1. Decisiones del usuario (2026-12-02)

| Tema | Decisión |
|---|---|
| Alcance | Instrumentos de Chile y del resto (hoy EE.UU.). |
| Período | Hasta **3 ventanas de 12 meses** hacia atrás desde hoy. Sólo cuentan las que se tuvieron **completas** en cartera. Si hay menos de 3, se usan las que haya. |
| Año de cada dividendo | La **fecha de pago** decide en qué ventana cae. |
| Tipos en Chile (`XSGO`) | `PROVISIONAL` y `FINAL`. `OTHER` cuenta **sólo si se pagó en 2025**: son los importados sin clasificar. `ADDITIONAL` no cuenta. |
| Tipos fuera de Chile | `REGULAR` y `OTHER`. `SPECIAL` no cuenta. |
| Estado | Cuenta todo lo que tenga **fecha de pago hasta hoy**, esté `PAID` o `ANNOUNCED`. Los anunciados con fecha futura no cuentan. |
| Ventana completa sin pagos | Cuenta como **0**. |
| Manual vs calculado | **Manda el manual.** Si se borra el manual, se usa el calculado. |
| Alerta | Se muestra **siempre que no se pueda calcular**, aunque haya valor manual. Sólo aplica a **posiciones abiertas**. |
| Dónde se ve | **Configuración → Instrumentos.** Se muestra sólo el valor que se usa, con su etiqueta: "Manual" o "Calculado". |

## 2. Reglas de cálculo

Las fechas usan el mismo `today` y la misma función `oneYearBefore` que el TTM de `/dividends/per-share`.

| Qué | Regla |
|---|---|
| Ventanas | W1 = `(today − 12m, today]`, W2 = `(today − 24m, today − 12m]`, W3 = `(today − 36m, today − 24m]`. |
| Ventana completa | La cantidad del usuario en el instrumento, sumando todas sus cuentas, es **> 0 todos los días** de la ventana, desde el día siguiente al inicio hasta el fin. Un split no la interrumpe. |
| Pagos elegibles | Se filtran por tipo y fecha (§1) **antes** de agrupar por fecha de pago. `perSharePayments` agrupa por fecha y toma el `kind` del primero, así que un `ADDITIONAL` pagado el mismo día que un `FINAL` se mezclaría si se filtra después. |
| DPA de cada pago | El de `perSharePayments` (Fase 5): el informado, o `bruto / cantidad` a la fecha ex o de pago. Se normaliza a las acciones actuales por los splits (Fase 6). Va en la moneda del instrumento y es **bruto**, igual que el manual. |
| Total de una ventana | Σ DPA de los pagos elegibles con `paymentDate` dentro de la ventana. Si no hay pagos, 0. |
| **Dividendo anual calculado** | Promedio de los totales de las ventanas completas: Σ totales / n, con 10 decimales. Si no hay ninguna ventana completa, es `null` (no se puede calcular). |
| Valor vigente | `manual ?? calculado ?? null`. |
| Alerta `needsManual` | Hay posición abierta hoy y el calculado es `null`. Con tenencia continua, esto equivale a "menos de 12 meses en cartera". |
| Por usuario | El cálculo usa los dividendos y la tenencia **de cada usuario**. El catálogo es global, pero el calculado y la alerta se calculan por usuario autenticado. El manual sigue siendo global. |

**Consumidores del valor vigente:** hoy todos leen `instrument.annualDividendPerShare` en `portfolio.ts` (línea ~422). Desde ahí salen el ingreso esperado, el yield on cost, el yield actual, el ingreso esperado del Resumen, la asignación y el snowball. Basta con reemplazar ese valor por el vigente en ese único punto.

**Splits:** al crear o borrar un split se sigue ajustando sólo el manual (Fase 6). El calculado ya sale en acciones actuales.

## 3. Efecto con los datos actuales (estimación, back lo confirma)

- 31 de 35 instrumentos tienen valor manual, incluidas **todas** las posiciones abiertas. Como manda el manual, **ningún número cambia** al desplegar.
- Saldría la alerta en 4 posiciones abiertas con menos de 12 meses en cartera: **BITO, MSFT, MCD y ENELGXCH**.
- Las otras 27 posiciones abiertas tienen al menos una ventana completa, si la tenencia fue continua. Al borrar su manual, pasarían a usar el calculado.

## 4. API (v0.8.0)

| Dónde | Cambio |
|---|---|
| `Instrument` (`GET /instruments`, `GET /instruments/{id}` y respuestas de `POST`/`PATCH`) | Agrega 3 campos de sólo lectura, calculados para el usuario autenticado. **`annualDividendPerShare` sigue siendo el manual** y es lo que se edita con `PATCH`; `null` lo borra. |
| ↳ `effectiveAnnualDividendPerShare` | Decimal o null. |
| ↳ `annualDividendSource` | `MANUAL`, `CALCULATED` o null. |
| ↳ `annualDividendNeedsManual` | boolean. |
| `Position.annualDividendPerShare` | Pasa a ser el **valor vigente**. Se actualiza su descripción y la de `expectedAnnualIncomeGross`, `yieldOnCost`, `currentYield` y `expectedAnnualGross`. |

No se agregan endpoints ni migraciones: todo es cálculo.

## 5. Tareas

### B7 — Crescendo Back

**Alcance:**
- Dominio puro `annualDividendFromHistory`, con estas entradas:
  - dividendos del usuario en el instrumento;
  - `quantityAt` o los eventos de tenencia;
  - splits;
  - `marketCode`;
  - `today`.

  Devuelve `{ perShare | null, windows: n }`. Reutiliza `perSharePayments` y `oneYearBefore`.
- Caso de uso: valor vigente y alerta por instrumento para el usuario.
- Usarlo en el `Instrument` presentado y en `portfolio.ts` (valor vigente).

**Pruebas (TDD):**
- Ventanas:
  - con 3 ventanas completas, el resultado es el promedio de las 3;
  - con 14 meses en cartera, usa sólo W1;
  - con 11 meses, es null y alerta;
  - si se vendió todo y se recompró hace 8 meses, W1 está incompleta: se usa W2 si está completa y, si no, null.
- Tipos:
  - en Chile cuentan provisorio y definitivo;
  - `ADDITIONAL` no cuenta, aunque se pague el mismo día que un `FINAL`;
  - `OTHER` de 2025 cuenta y `OTHER` de 2026 no;
  - en EE.UU. cuentan `REGULAR` y `OTHER`, y `SPECIAL` no.
- Estado y montos:
  - un `ANNOUNCED` con fecha pasada cuenta y uno con fecha futura no;
  - una ventana completa sin pagos cuenta como 0;
  - un split dentro de la ventana normaliza el DPA y no rompe la continuidad.
- Valor vigente:
  - si hay manual, `annualDividendSource = MANUAL` y aun así hay alerta cuando no se puede calcular;
  - con `PATCH annualDividendPerShare: null`, pasa a `CALCULATED`;
  - una posición cerrada nunca alerta.
- Integración:
  - `GET /instruments` con dos usuarios: cada uno ve su calculado y su alerta;
  - `GET /positions` usa el valor vigente.

**Criterios:**
- Sin dependencias nuevas.
- `architecture.test.ts` en verde.
- Con los datos reales, los totales de Posiciones y Resumen **no cambian**: todas las posiciones tienen manual.
- Informar qué posiciones alertan con los datos reales.

### F7 — Crescendo Front

En **Configuración → Instrumentos**:

1. La columna del dividendo anual muestra el **valor vigente** con una etiqueta "Manual" o "Calculado". Si no hay valor, muestra "—".
2. Una fila con `annualDividendNeedsManual` muestra un aviso: icono más texto accesible, por ejemplo "Menos de 12 meses en cartera: ingresa el dividendo anual a mano".
3. En el formulario de edición, el campo manual se puede **dejar vacío** para usar el calculado. Agregar una ayuda: "Vacío = se calcula con el promedio de los últimos 3 años cobrados".
4. Tipos regenerados con `npm run gen:api`.

**Pruebas:**
- etiqueta Manual y Calculado;
- aviso con `needsManual`, con y sin manual;
- borrar el manual envía `null`.

**Criterios:**
- `test`, `typecheck` y `build` en verde.
- Accesible por teclado.
- Sin dependencias nuevas.

## 6. Fuera de alcance

- Reclasificar los `OTHER` de 2025 como provisorio o definitivo.
- Mostrar el calculado junto al manual (decisión del usuario: sólo el que se usa).
- Alertas en Posiciones o en Resumen.
- Dividendo anual neto de retención: el valor sigue siendo bruto, como el manual.
