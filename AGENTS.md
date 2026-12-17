# AGENTS.md — Crescendo

Guía para cualquier agente de código (Claude Code, Codex, Cursor, etc.). `CLAUDE.md` es un enlace simbólico a este archivo: edita solo `AGENTS.md`.

Idioma del proyecto: **español** (código en inglés; docs, commits, UI y respuestas al usuario en español).

## Qué es

Plataforma personal para seguir un portafolio de inversión enfocado en **dividendos**, multimoneda (CLP, USD, EUR). Las cuentas son Itaú (CLP), Interactive Brokers (USD), Zesty (USD) y Revolut (EUR). Hoy la usa un solo usuario con **datos financieros reales**, pero está preparada para multiusuario y para exponerse a internet.

Uso y operación: `README.md`.

## Fuentes de verdad (leer antes de cambiar algo)

| Archivo | Contenido |
|---|---|
| `docs/arquitectura.md` | Stack, reglas de negocio decididas, Clean Architecture, seguridad y operación del stack local |
| `docs/fase-N.md`, `docs/tarea-*.md` | Diseño y estado de cada fase o tarea (0–7, UI, respaldos) |
| `contracts/openapi.yaml` | Contrato de la API entre back y front (versión en `info.version`). Todo cambio de API empieza aquí |

## Mapa

```
back/       API + worker. TypeScript ejecutado directo por Node 22.22.2 (type stripping, sin build), node:http, TypeORM EntitySchema
  src/domain/          entidades y value objects puros (Money, posiciones, dividendos, FX, splits…)
  src/application/     casos de uso + puertos
  src/infrastructure/  TypeORM, migraciones, proveedores de FX (mindicador.cl) y precios (Yahoo), scrypt, config
  src/interfaces/      http, cli (create-user, import-bundle, sync-fx, sync-prices) y worker
  src/composition.ts   composition root
  test/                unit/, integration/ (Postgres real), architecture.test.ts
front/      React + Vite + Tailwind + shadcn/ui sobre Base UI, Recharts, Vitest
  src/api/schema.gen.ts  generado desde el contrato (npm run gen:api), no editar a mano
  src/components/ui/     componentes shadcn copiados al repo
backup/     servicio de respaldos cifrados (pg_dump → gzip → age → rama huérfana `backups`)
tools/excel-import/  importador de la planilla histórica (fuera del producto)
data/, secrets/, .env   datos personales y secretos: en .gitignore, nunca mostrar su contenido ni versionarlos
```

## Comandos

```sh
# Back (requiere db-test en 127.0.0.1:55432)
docker compose --profile test up -d db-test
cd back && npm test && npm run typecheck

# Front
cd front && npm test && npm run typecheck && npm run build
npm run gen:api      # tras cambiar contracts/openapi.yaml
```

## Reglas no negociables

- **TDD.** Clean Architecture con la regla de dependencias `domain` → `application` → `infrastructure` / `interfaces`, verificada por `back/test/architecture.test.ts`. `typeorm` y `pg` solo se importan en `infrastructure/`.
- **Type stripping:** sin enums, namespaces, parameter properties ni decoradores.
- **Dinero:** `NUMERIC` en la base de datos, `Money` en el dominio, strings decimales en la API. Nunca `float`. **El front nunca calcula montos.**
- **Esquema:** solo cambia con migraciones TypeORM versionadas. `synchronize: false` siempre.
- **Dependencias mínimas:** toda dependencia fuera de la tabla de `docs/arquitectura.md` se justifica y la aprueba el usuario.
- **Seguridad:** sesión por cookie HttpOnly/SameSite=Strict, CSRF por `Origin` + `Content-Type`, secretos solo en `.env`. Las contraseñas se leen por stdin, nunca por argumento.
- Toda tabla de negocio lleva `user_id`.

## Stack local compartido (Docker Compose)

El dueño tiene su `.env` real y sus datos reales en el volumen `db-data`. Puede haber varias sesiones de agentes operando el mismo stack a la vez.

- **Nunca:**
  - `docker compose down -v`.
  - `--env-file .env.example`.
  - Recrear `db`.
  - Modificar el usuario del dueño ni sus datos, ni usarlos para pruebas. Leerlos sólo cuando el usuario lo pida.
- **Reconstruir siempre con `--no-deps`:** `docker compose up -d --build --no-deps <api|worker|web>`. El worker no tiene `build`: usa la imagen que construye `api`, así que se reconstruyen juntos (`--no-deps api worker`).
- **Antes de detener o reiniciar servicios compartidos** (`db`, `db-test`, `api`, `web`), avisa a la sesión que los está usando.
- **Usuarios de prueba:** solo `*@example.com`. Crear usuarios requiere aprobación del usuario.

## Flujo de trabajo

- El trabajo se organiza en **fases** aprobadas por el usuario: diseño en `docs/fase-N.md`, contrato con versión nueva, implementación back/front, revisión y commit.
- Puede haber sesiones con roles separados:
  - **Orquestador** (`crescendo-platform`): diseña, delega, revisa y es el único que modifica el contrato.
  - **`crescendo-back`** y **`crescendo-front`**: implementan.
- **Commits** en español con el formato `Fase N: <resumen> (contrato vX.Y.Z)` o `UIn: <resumen>`. Solo cuando el usuario lo pida.
- **Push:** lo hace el usuario a mano.
