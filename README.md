<div align="center">

# ⚽ Turnero

### Tu turno. Tu hora. Sin llamar.

Reservas online para **canchas de fútbol 5, barberías y peluquerías**,<br>
con una garantía que la mayoría de los turneros no tiene: **dos personas nunca se quedan con el mismo horario**.

[![CI](https://github.com/AlejoGmz11/turnero/actions/workflows/ci.yml/badge.svg)](https://github.com/AlejoGmz11/turnero/actions/workflows/ci.yml)
![Tests](https://img.shields.io/badge/tests-141_en_verde-2ea043)
![E2E](https://img.shields.io/badge/e2e-Playwright-2EAD33?logo=playwright&logoColor=white)
![Node](https://img.shields.io/badge/Node-24-5FA04E?logo=nodedotjs&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
![Angular](https://img.shields.io/badge/Angular-22-DD0031?logo=angular&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-4169E1?logo=postgresql&logoColor=white)
[![License: MIT](https://img.shields.io/badge/licencia-MIT-ffc300)](LICENSE)

<img src="docs/screenshots/home.png" alt="Portada de Turnero: «Tu turno. Tu hora. Sin llamar.» con una cancha en 3D y horarios flotando" width="900">

</div>

---

## English summary

Turnero is an appointment-booking app for small businesses (five-a-side football pitches, barbershops, hair salons).

- **No double booking, enforced by the database.** A PostgreSQL exclusion constraint prevents two active bookings for the same resource from overlapping. A concurrency test fires 20 simultaneous requests at one slot: 1 succeeds, 19 get a deterministic `409`. It runs on every push.
- **Safe retries.** `Idempotency-Key` support, so a double click or a network drop never creates two bookings.
- **Reminders 24 h and 2 h before**, via email and WhatsApp, from a persistent Postgres-backed queue with retries and backoff.
- **Stack:** Node 24, Express 5, PostgreSQL 16 (plain SQL, no ORM), Zod validation, Angular 22 SPA.
- **Business features:** online deposits with Mercado Pago (the slot is held until payment, signed and idempotent webhook), weekly recurring bookings, a waitlist that notifies when a slot frees up, self-service sign-up for new businesses, an owner dashboard with occupancy metrics and a heatmap, light/dark theme and a mobile agenda view.
- **Delivery:** multi-stage Docker builds, a single-image deploy with a Render blueprint, a CSP, and a GitHub Actions pipeline (typecheck, 125 API tests against a real PostgreSQL service, front-end tests, Playwright end-to-end tests, build).
- **Run it:** `docker compose --profile app up --build` (set `JWT_SECRET` in `.env` first). Details in [Cómo correrlo](#cómo-correrlo).

## En 30 segundos

- 🔒 **Cero dobles reservas, demostrado.** Un constraint de exclusión de PostgreSQL garantiza que dos turnos activos de un mismo recurso nunca se pisen. 20 requests simultáneas al mismo horario: **1 gana y 19 reciben `409`**, en un test que corre en cada push.
- ⚡ **Si alguien te gana de mano, te enterás al instante.** La API responde un `409` determinista y la pantalla refresca los horarios libres sin recargar.
- 🔁 **Reintentos seguros.** Con `Idempotency-Key`, un doble clic o un corte de red nunca crea dos turnos.
- 🔔 **Recordatorios 24 h y 2 h antes** por email y WhatsApp, con cola persistente en Postgres, reintentos con backoff y trazabilidad desde el panel.
- 🔗 **El cliente no necesita cuenta.** Reserva en segundos y cancela o reprograma desde un link secreto.
- 💳 **Seña online con Mercado Pago.** El horario queda retenido hasta que llega el pago (webhook firmado e idempotente); si no se paga a tiempo, se libera solo.
- ↻ **Turnos fijos** ("todos los martes a las 21") y **lista de espera**: si alguien cancela, se avisa a quienes esperaban ese día.
- 📊 **Panel con métricas**: ocupación, ingresos, cancelaciones y un mapa de calor de cuándo se reserva. Modo claro/oscuro y vista de agenda para el celular.
- 🛡️ **Listo para exponerse.** Rate limiting compartido entre réplicas, validación estricta con Zod, CSP, multi-tenant aislado por negocio y secretos verificados al arrancar.

## Así se ve

<p align="center">
  <img src="docs/screenshots/carrera.gif" alt="Dos personas eligen el mismo horario a la vez: A confirma y le sale el ticket; B confirma un instante después, recibe el aviso de que se ocupó y el horario desaparece de su grilla" width="960"><br>
  <b>La carrera, en vivo.</b> Dos navegadores, el mismo horario. Gana quien confirma primero; el otro recibe un <code>409</code>, un aviso y la grilla ya actualizada. Lo garantiza la base de datos, no la suerte.
</p>

<table>
  <tr>
    <td width="62%"><img src="docs/screenshots/reserva.png" alt="Reserva en cuatro pasos: servicio, día, profesional y horario, con el ticket amarillo a la derecha"></td>
    <td rowspan="2" width="38%"><img src="docs/screenshots/reserva-mobile.png" alt="La misma reserva en el celular, con el ticket arriba"></td>
  </tr>
  <tr>
    <td><b>Reserva en cuatro pasos.</b> Servicio, día, con quién y horario. El ticket se arma solo y se confirma en un clic. <i>A la derecha: lo mismo en el celular.</i></td>
  </tr>
</table>

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/exito.png" alt="Ticket de turno confirmado con sello «¡Listo!», link de gestión para copiar y botones para descargar .ics o agregar a Google Calendar"></td>
    <td width="50%"><img src="docs/screenshots/modo-claro-sena.png" alt="Reserva en modo claro de un complejo de fútbol con seña online de $5.000 en el ticket"></td>
  </tr>
  <tr>
    <td><b>Turno confirmado.</b> El ticket "sale impreso", con el link de autogestión y botones para sumarlo al calendario (.ics o Google).</td>
    <td><b>Modo claro y seña online.</b> El complejo cobra $5.000 de seña por Mercado Pago; el horario queda retenido mientras se paga.</td>
  </tr>
</table>

<p align="center">
  <img src="docs/screenshots/panel-calendario.png" alt="Calendario del panel: tres canchas en columnas, turnos confirmados en amarillo y pendientes con borde" width="900"><br>
  <b>Panel del dueño.</b> Calendario por cancha o profesional, turnos confirmados y pendientes de seña, franjas cerradas y bloqueos.
</p>

<p align="center">
  <img src="docs/screenshots/metricas.png" alt="Métricas: ocupación, turnos, ingresos, cancelación y reserva online; barras de turnos por día, ocupación por cancha y mapa de calor semana por hora" width="900"><br>
  <b>Métricas.</b> Ocupación real (sin contar bloqueos), ingresos confirmados y por confirmar, turnos por día y un mapa de calor para ver cuándo se llena.
</p>

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/panel-reservas.png" alt="Listado de reservas con filtros por estado y buscador"></td>
    <td width="50%"><img src="docs/screenshots/autogestion.png" alt="Página de autogestión del cliente con su turno confirmado y botones para cambiar horario o cancelar"></td>
  </tr>
  <tr>
    <td><b>Reservas</b> con filtros por estado y búsqueda por nombre, email o celular.</td>
    <td><b>Autogestión del cliente</b> desde el link del recordatorio: cambiar horario o cancelar, respetando la política del negocio.</td>
  </tr>
</table>

---

## Qué resuelve

El problema técnico de fondo es doble: que **dos personas nunca puedan reservar el mismo recurso a la misma hora**
(ni siquiera bajo carrera) y que **los recordatorios salgan a tiempo, una sola vez y de forma trazable**.

- **Cliente** (sin cuenta): elige servicio → día → profesional/cancha → horario, reserva en segundos y gestiona su turno desde un link.
- **Dueño** (con login): calendario por recurso, confirmar/cancelar/reprogramar, turnos fijos semanales, horarios de atención, bloqueos, servicios con seña, métricas, equipo y estado de los recordatorios.
- **Negocio nuevo**: se registra solo en `/registro` y arranca con un servicio, un recurso y horarios típicos de su rubro.

| | |
|---|---|
| Backend | Node 24 · TypeScript · Express 5 · PostgreSQL 16 (`pg` + SQL a mano) · Zod |
| Frontend | Angular 22 · TypeScript · standalone + signals · zoneless · Signal Forms |
| Tests | 125 en el API (unitarios, integración y concurrencia contra Postgres real) + 10 en el front + 6 end-to-end con Playwright |
| Infra | Docker Compose (Postgres, Mailpit, API, web con nginx) · imagen única + blueprint de Render · GitHub Actions |
| Pagos | Mercado Pago Checkout Pro (con checkout simulado para desarrollo y demo) |

```
turnero/
├── docker-compose.yml          db + mailpit; perfil "app" suma api + web
├── .env.example                todas las variables, documentadas
├── apps/
│   ├── api/
│   │   ├── migrations/                  001 esquema + constraint anti doble reserva · 002 turnos fijos · 003 lista de espera · 004 rate limit · 005 señas
│   │   ├── src/
│   │   │   ├── config/ shared/          env validado, errores, tiempo, db, http
│   │   │   ├── db/                      runner de migraciones y seed
│   │   │   └── modules/
│   │   │       ├── auth/                login JWT, middleware
│   │   │       ├── business/            tenant (negocio)
│   │   │       ├── resources/           recursos, servicios, franjas, bloqueos
│   │   │       ├── calendar/            slots (función pura) + disponibilidad + vista de calendario
│   │   │       ├── bookings/            crear / confirmar / cancelar / reprogramar, turnos fijos, API pública y del panel
│   │   │       ├── waitlist/            lista de espera y avisos al liberarse un horario
│   │   │       ├── payments/            seña: Mercado Pago, checkout simulado, webhook y vencimiento
│   │   │       ├── metrics/             ocupación, ingresos y mapa de calor (cálculo puro + consulta)
│   │   │       ├── accounts/            registro de negocios, ajustes y equipo
│   │   │       └── notifications/       agendado, worker, proveedores (mock / SMTP / WhatsApp Cloud)
│   │   └── test/                        unit/ · integration/ · concurrency/
│   └── web/                             Angular: features/{home,booking,admin}, core/, shared/
└── e2e/                                 Playwright: reserva, carrera, panel, registro y celular
```

## Cómo correrlo

Requisitos: Node 22.22.3 o superior (recomendado 24, el de los Dockerfile) y Docker. Angular 22 no soporta versiones anteriores.

```powershell
npm install
copy .env.example .env      # en Linux/macOS: cp .env.example .env (los defaults ya funcionan en local)
npm run db:up               # Postgres en :5433 + Mailpit (http://localhost:8025)
npm run seed                # migra y carga un complejo de fútbol 5 y una barbería
npm run dev:api             # API en http://localhost:3000
npm run dev:web             # SPA en http://localhost:5173 (proxy /api → :3000)
```

Entrá a `http://localhost:5173`. Para el panel: `/admin/login` con `owner@barberia.demo` o `owner@futbol5.demo`
(contraseña `demo1234`, solo datos de demo del seed).

Todo en contenedores: `docker compose --profile app up --build` → web en `http://localhost:8088`. Ese perfil corre la API con
`NODE_ENV=production`, así que antes poné en `.env` un `JWT_SECRET` propio de 32 caracteres o más: con el valor de ejemplo la API no arranca.

```powershell
npm test            # API: necesita la base arriba (npm run db:up); crea turnero_test sola
npm run test:e2e    # Playwright: levanta API (base turnero_e2e propia) + Angular en puertos aparte
npm run typecheck   # API + Angular (con chequeo de plantillas)
npm run build
```

### Demo pública en Render

El repo trae un [`render.yaml`](render.yaml): en [render.com](https://render.com) → **New → Blueprint** → elegir este repo. Crea un servicio web
(la imagen única del [`Dockerfile`](Dockerfile): la API sirve también la SPA) y un Postgres. El `JWT_SECRET` se genera solo, la URL pública se toma de
`RENDER_EXTERNAL_URL` y `DEMO_MODE=true` crea los negocios de ejemplo y repone turnos a futuro cada 6 h. En el plan gratis el servicio se duerme
tras 15 minutos sin visitas (la primera carga tarda unos segundos) y la base gratuita vence a los 30 días.

### Seña con Mercado Pago real

Por defecto la seña usa un **checkout simulado** (`PAYMENT_PROVIDER=mock`) para probar todo sin credenciales. Para cobrar de verdad:
`PAYMENT_PROVIDER=mercadopago`, `MP_ACCESS_TOKEN` (credencial de prueba o producción de tu app en developers.mercadopago.com),
`MP_WEBHOOK_SECRET` (la clave secreta de la sección Webhooks) y `PUBLIC_API_URL` apuntando a esta API.

## Arquitectura

```mermaid
flowchart LR
  SPA[Angular SPA] -->|/api/public/*<br/>sin login| API
  SPA -->|/api/admin/*<br/>JWT| API
  subgraph API[API Express]
    direction TB
    R[routes + Zod<br/>validación en el borde] --> S[services<br/>reglas de negocio]
    S --> DB[(PostgreSQL)]
    W[worker de recordatorios] --> DB
  end
  W --> P{NotificationProvider}
  P --> M[mock / sandbox]
  P --> E[SMTP · Mailpit]
  P --> WA[WhatsApp Cloud API]
```

- **Modular por dominio**, con capas dentro de cada módulo: `routes` (HTTP + Zod) → `service` (reglas + SQL). No hay ORM:
  el valor del proyecto está en el SQL (constraint de exclusión, `FOR UPDATE`, `SKIP LOCKED`) y escribirlo a mano lo deja a la vista.
- **Errores centralizados** (`shared/errors.ts`, `shared/http.ts`): los servicios lanzan `AppError(status, code, message)` y un único
  middleware los traduce a `{ "error": { "code", "message", "details" } }`.
  `400` entrada inválida · `401` sin sesión · `404` no existe · `409` colisión · `422` regla de negocio violada.
- **Multi-tenant**: todo cuelga de `businesses`; las consultas del panel siempre filtran por el negocio del token (hay un test de aislamiento).
- Sin versionado en la URL (`/api/...`): la API es de consumo propio de la SPA del mismo repo.

## Modelo de datos

```mermaid
erDiagram
  businesses ||--o{ users : tiene
  businesses ||--o{ resources : tiene
  businesses ||--o{ services : ofrece
  resources }o--o{ services : "resource_services"
  resources ||--o{ availability_rules : "franjas semanales"
  resources ||--o{ resource_blocks : "bloqueos puntuales"
  resources ||--o{ bookings : recibe
  services ||--o{ bookings : define
  bookings ||--o{ notification_jobs : agenda
```

Decisiones de modelado que importan:

- **UTC en persistencia**: `start_at` / `end_at` son `timestamptz`. La zona del negocio (`businesses.timezone`, IANA) solo se usa para
  interpretar los horarios de atención (`availability_rules` guarda hora **local** de pared, `09:00`–`13:00`, hasta `24:00`) y para mostrar.
- **Intervalos semiabiertos `[inicio, fin)`**: 10:00–11:00 y 11:00–12:00 no chocan.
- **Estado**: `PENDING` → `CONFIRMED` → (`CANCELLED` desde cualquiera). `PENDING` y `CONFIRMED` ocupan el horario; `CANCELLED` lo libera.
- **`manage_token`** (24 bytes aleatorios): el cliente sin cuenta gestiona su turno con ese link.

## El problema central: concurrencia y doble reserva

Un `SELECT` previo en la aplicación **no** alcanza: dos requests pueden leer "libre" a la vez y las dos insertar. La garantía vive en la base:

```sql
CONSTRAINT bookings_no_overlap EXCLUDE USING gist (
  resource_id WITH =,
  tstzrange(start_at, end_at, '[)') WITH &&
) WHERE (status <> 'CANCELLED')
```

Cualquier `INSERT` o `UPDATE` que deje dos turnos activos del mismo recurso solapados falla con `SQLSTATE 23P01`, venga de donde venga
(otra instancia de la API, un script, SQL a mano). La API lo traduce a **`409 SLOT_TAKEN`**, determinista, con el recurso y el horario en `details`.

Sobre eso, el control transaccional (`bookings.service.ts`):

```mermaid
sequenceDiagram
  participant A as Request A
  participant B as Request B
  participant DB as PostgreSQL
  A->>DB: BEGIN · SELECT … FROM resources WHERE id=R FOR UPDATE
  B->>DB: BEGIN · SELECT … FOR UPDATE (espera el lock de A)
  A->>DB: valida franjas, grilla y bloqueos
  A->>DB: INSERT booking (pasa el constraint)
  A->>DB: COMMIT (libera el lock)
  DB-->>B: obtiene el lock
  B->>DB: valida … INSERT booking
  DB-->>B: 23P01 exclusion_violation
  B->>DB: ROLLBACK → API responde 409 SLOT_TAKEN
```

| Capa | Qué resuelve |
|---|---|
| **Constraint de exclusión** (GiST) | La garantía final entre turnos. Funciona aunque todo lo demás falle. |
| **Lock de fila del recurso** (`FOR UPDATE`) | Ordena a quien escribe sobre *el mismo* recurso. Cubre lo que un constraint no puede: validar contra **bloqueos** (otra tabla) sin carrera, y evitar el camino de deadlock de abajo. Recursos distintos no se bloquean entre sí. |
| **Idempotencia** (`Idempotency-Key` + hash del payload) | Un reintento de red devuelve el mismo turno (`200` + `Idempotent-Replay: true`) en vez de duplicar o dar un 409 contra sí mismo. Misma clave con otros datos → `422`. |

**Por qué `FOR UPDATE` y no `SERIALIZABLE`**: con `SERIALIZABLE` habría que reintentar transacciones abortadas por `40001` en cada
escritura. El lock por recurso es más simple, acota la contención a lo que realmente compite (un recurso) y se defiende fácil.
La transacción es corta, así que el costo es mínimo. (`40001` y `40P01` igual se mapean a `409` por defensa en profundidad.)

**Un hallazgo medido, no teórico.** En una primera versión del test, 10 conexiones insertando el mismo rango *sin* el lock de la app tardaron ~9 s y
las perdedoras no recibieron todas `23P01`: algunas recibieron **`40P01` (deadlock detectado)**. Postgres las deja esperarse entre sí dentro del índice y
desempata con su detector de deadlocks (`deadlock_timeout` = 1 s por defecto). Sigue sin corromper nada (gana una sola), pero es lento e impredecible.
Con el lock por recurso de la API ese camino no ocurre (20 requests simultáneas se resuelven en ~1,6 s con 19×`409` limpios). Es el argumento concreto de por qué *ambas* capas.
El test que quedó usa 5 conexiones para que sea rápido y acepta `23P01` o `40P01`.

**Reprogramar** pasa por el mismo constraint (es un `UPDATE`): si el nuevo horario está ocupado, `409` y el turno queda donde estaba.
Orden de locks fijo (recurso → turno) para no generar deadlocks entre reprogramaciones.

### Qué demuestran los tests de concurrencia (`test/concurrency`)

Peticiones HTTP simultáneas contra la API real y Postgres real:

- 20 requests al mismo slot → exactamente **1×201 y 19×409**; la base tiene un solo turno.
- Slots que se pisan parcialmente (09:30/10:00/10:30/11:00) → nunca quedan dos solapados.
- 11 slots distintos del mismo recurso en paralelo → todos prosperan (el lock no rechaza de más).
- Mismo horario en recursos distintos → ambos prosperan. Cancelar y re-reservar en carrera → una sola gana.
- Dos turnos que se reprograman al mismo destino → uno gana, el otro conserva su horario original.
- **Bloqueo vs. reserva** simultáneos (8 rondas) → nunca prosperan los dos.
- 10 reintentos con la misma `Idempotency-Key` → un solo turno (1×201 + 9×200).
- **Sin pasar por la API**: INSERT/UPDATE directos por SQL solapados fallan con `23P01`; `[10-11)` y `[11-12)` coexisten; los cancelados no ocupan.

Tras cada escenario se verifica el invariante global *"ningún par de turnos activos de un recurso se solapa"* con una consulta a la base.

## Disponibilidad y zonas horarias

`calendar/slots.ts → generateSlots()` es una **función pura** (sin base ni reloj implícito): dado el día local, las franjas, la duración del
servicio, el paso de la grilla y lo ocupado, devuelve los slots. Se usa para mostrar disponibilidad **y** para validar que el horario
pedido pertenece a la grilla, así que ambas cosas nunca se contradicen.

- La grilla se ancla al inicio de cada franja y avanza cada `slot_step_minutes` (60 en canchas, 15 en la barbería); el turno debe entrar completo antes del cierre.
- Las horas de pared se arman con el reloj local (no sumando minutos a medianoche), así que **en un día con cambio de horario "09:00" sigue siendo 09:00 local** (hay test con New York).
- Lo ocupado = turnos activos + bloqueos. Anticipación mínima (`min_lead_minutes`) y máxima (`max_advance_days`) configurables por negocio.

## Reglas de negocio (`422`) y colisiones (`409`)

| Código | Cuándo |
|---|---|
| `OUTSIDE_WORKING_HOURS` | Fuera de las franjas, no alineado a la grilla, o no entra antes del cierre |
| `IN_THE_PAST` / `TOO_FAR_IN_ADVANCE` | Anticipación mínima / máxima (el dueño puede cargar "para ya") |
| `RESOURCE_BLOCKED` · `RESOURCE_INACTIVE` | Bloqueo vigente · recurso desactivado |
| `SERVICE_NOT_OFFERED` · `SERVICE_INACTIVE` | El recurso no presta ese servicio · servicio desactivado |
| `CANCELLATION_WINDOW_CLOSED` | El **cliente** quiere cancelar/mover dentro de las últimas *N* h (el dueño puede siempre) |
| `BOOKING_CANCELLED` · `NOTHING_TO_CHANGE` | Operar sobre un turno cancelado · mover al mismo horario |
| `IDEMPOTENCY_KEY_REUSED` | Misma clave con otro payload |
| **409** `SLOT_TAKEN` | Horario ocupado (carrera o no) |
| **409** `BLOCK_OVERLAPS_BOOKINGS` | Bloquear encima de turnos vigentes (primero hay que reprogramarlos) |

`auto_confirm` define el ciclo: la barbería confirma sola (`CONFIRMED` al crear); el complejo de fútbol exige que el dueño confirme (`PENDING`, p. ej. por la seña).

## Recordatorios (24 h y 2 h antes)

- **Cola persistente en la propia base** (`notification_jobs`), agendada **en la misma transacción** que el cambio del turno: nunca quedan desfasados.
  `UNIQUE (booking_id, channel, kind)` la hace idempotente. Un job por canal con dato de contacto: email → `EMAIL`, teléfono → `WHATSAPP`.
- **Estados**: `PENDING` → `SENT` · `FAILED` (reintentable, con espera exponencial 2/4/8… min, tope de intentos configurable) · `SKIPPED`
  (turno cancelado, sin confirmar, ya empezó, ventana pasada, sin contacto; el motivo queda en `skip_reason`).
- **Reprogramar** reagenda a la nueva fecha (incluso un job ya `SENT`); **cancelar** deja los pendientes en `SKIPPED`; **confirmar** reactiva los omitidos por "sin confirmar" si todavía corresponden.
- **Worker** (`notifications/worker.ts`): toma cada job con `FOR UPDATE SKIP LOCKED`, así que **varias instancias no duplican envíos** (hay test).
  Corre dentro de la API (`WORKER_ENABLED=true`) o como proceso aparte (`npm run worker -w @turnero/api`). El panel permite ver el estado, reintentar un `FAILED` y "ejecutar el worker ahora".
- **Proveedores desacoplados** (`NotificationProvider`): `mock` (sandbox: registra el mensaje y no sale a ninguna red; es el default), SMTP (Mailpit en dev, SES/SendGrid en prod) y
  WhatsApp Cloud API de Meta (con plantilla aprobada si `WHATSAPP_TEMPLATE_NAME` está definido). Sumar un canal = una clase + una línea en `registry.ts`.
- El texto usa la **hora local del negocio** y el link de autogestión del turno.

## Seña, turnos fijos y lista de espera

- **Seña online** (`payments/`): si el servicio tiene `deposit_cents > 0`, la reserva del cliente nace `PENDING` con `payment_status = PENDING` y
  **retiene el horario** `PAYMENT_HOLD_MINUTES` (el constraint anti doble reserva ya la cuenta). El checkout se crea **fuera** de la transacción (es una llamada de red).
  El webhook valida la firma `x-signature` (HMAC-SHA256), **vuelve a consultar el pago** a Mercado Pago (nunca confía en el cuerpo) y confirma con un `UPDATE … WHERE payment_status = 'PENDING'`
  más `payment_id UNIQUE`: un webhook repetido no confirma dos veces. El worker libera las señas vencidas (y avisa a la lista de espera). Si el pago llega tarde,
  se recupera el turno si el horario sigue libre; si no, queda registrado para devolverlo.
- **Turnos fijos** (`bookings/series.service.ts`): N semanas a la misma hora local, en **una** transacción con el lock del recurso y un `SAVEPOINT` por semana:
  las ocupadas o bloqueadas se saltean y se informan sin perder las demás. Cada semana es un turno normal (constraint, recordatorios y autogestión de siempre).
- **Lista de espera** (`waitlist/`): en un día lleno el cliente se anota; cuando un turno se cancela, se reprograma o vence una seña, en la **misma transacción**
  se encolan avisos (`WAITLIST_OPENING`) por la cola de notificaciones. Gana quien reserve primero: no hace falta "reservarle" el lugar a nadie.
- **Rate limit compartido** (`shared/rate-limit.ts`): un `INSERT … ON CONFLICT` atómico por request en una tabla `UNLOGGED`, así el tope vale aunque haya varias réplicas
  (hay un test con 50 incrementos simultáneos que no pierde ninguno). Con `RATE_LIMIT_STORE=memory` vuelve a contar por proceso.

## API (resumen)

Público (sin login): `GET /api/public/businesses` · `GET /api/public/:slug` · `GET /api/public/:slug/availability?serviceId&date[&resourceId]` ·
`POST /api/public/:slug/bookings` (header `Idempotency-Key`) · `GET|POST /api/public/manage/:token[/cancel|/reschedule]`

`POST /api/public/:slug/waitlist` · `POST /api/public/manage/:token/pay` · `POST /api/payments/webhook` (Mercado Pago)

Auth: `POST /api/auth/login` · `POST /api/auth/register` · `POST /api/auth/password` · `GET /api/auth/me`

Panel (JWT, `/api/admin/…`): `bookings` (listar con filtros, crear manual, `:id/confirm|cancel|reschedule`) · `calendar?date&days` ·
`bookings/series` (turno fijo) y `series/:id/cancel` · `resources` + `resources/:id/availability` (franjas) · `services` · `blocks` · `metrics?from&days` ·
`business` (ajustes) · `users` (equipo) · `notifications` (listar, `:id/retry`, `run`).

## Frontend (Angular 22)

- **Standalone + `OnPush` + signals**, sin Zone.js (zoneless), control flow `@if/@for`, rutas con `loadComponent` (el bundle inicial pesa ~79 kB comprimido).
- **Lecturas con `httpResource`** (loading / error / reload como signals) y **escrituras con `HttpClient`** en `core/services/api.service.ts`.
- **Signal Forms** (`form()`, `schema()`, `validate()`) para el formulario de reserva, la carga manual y el login; las reglas del cliente se comparten en `customer.schema.ts`.
- **Interceptor funcional** que adjunta el JWT solo a `/api/admin` y cierra sesión ante un 401 **re-lanzando** el error; **guard funcional** que devuelve `UrlTree`.
- **Cómo se resuelve la carrera en pantalla**: la reserva viaja con `Idempotency-Key`; ante un `409` se limpia la selección, se muestra un aviso y se **recargan los horarios al instante**
  (además de un refresco cada 30 s mientras la pantalla está abierta). Si el horario elegido desaparece al refrescar, se avisa.
- **Tema "Cancha Neón"** (`src/styles.css`): paleta de Coolors `#000814 #001d3d #003566 #ffc300 #ffd60a` como variables CSS, tipografías Barlow Condensed + Barlow autoalojadas (`@fontsource`, sin CDN),
  botones y fichas de horario extruidos que se hunden al apretar, y un 3D hecho solo con CSS: la cancha isométrica de la portada (`shared/components/pitch-3d.ts`) y el ticket de reserva inclinado. Respeta `prefers-reduced-motion`.
- Las horas se formatean en la **zona del negocio** con `Intl` (no la del navegador); hay tests de conversión, incluido cambio de horario.
- El calendario del panel es una vista de día con una columna por recurso, franjas de atención, turnos y bloqueos posicionados por hora local; en el celular arranca en **vista de agenda** (lista cronológica).
- **Modo claro/oscuro**: todo color pasa por variables CSS; el tema sigue al sistema y recuerda la elección (`core/services/theme.service.ts`).
- **Animaciones con `animate.enter` / `animate.leave`** de Angular: los horarios entran en cascada y, si otro los reserva, se "caen" de la grilla; el ticket de éxito sale impreso con un sello.
- **Métricas** con gráficos propios en SVG/CSS (sin librerías): una sola medida y un solo tono por gráfico, tooltips y una vista de tabla equivalente.

## Tests

```powershell
npm test                      # API (125): necesita la base arriba
npm test -w @turnero/web      # Angular (10)
npm run test:e2e              # Playwright (6): reserva, carrera, panel, registro y celular
```

| Suite | Qué cubre |
|---|---|
| `unit/slots` | Grilla, duración, solapamientos, adyacencia, varias franjas, anticipación, 24:00, DST |
| `unit/time-and-templates` | Parseo de horas, límites de día, texto de recordatorio en hora local, backoff |
| `integration/bookings` | Crear/validar/422, idempotencia, ciclo de vida, política de cancelación, autogestión, auth, aislamiento entre negocios |
| `integration/availability` | Slots por día, efecto de turnos/bloqueos/cancelaciones, recursos inactivos, duraciones |
| `integration/notifications` | Agendado, reprogramación, SKIPPED, envío, fallos con backoff, reintento manual, dos workers a la vez |
| `concurrency/double-booking` | Todo lo listado arriba |
| `integration/series` · `waitlist` · `payments` | Turnos fijos con semanas ocupadas, avisos de lista de espera, seña: retención, pago idempotente, vencimiento, pago tardío y firma del webhook |
| `integration/accounts` · `metrics` · `rate-limit` | Registro y equipo, métricas con datos reales, topes y contadores atómicos compartidos |
| `e2e/` (Playwright) | Flujos completos en un navegador real, también en el CI |

## Trade-offs y límites conocidos

- **Sin ORM**: más SQL a mano, pero el constraint y los locks quedan explícitos. Los mapeos fila→DTO son manuales.
- **Cola en Postgres** (no Redis/BullMQ): cero infraestructura extra y transaccional con el turno. A escala convendría un estado `PROCESSING` con lease:
  hoy el lock de fila dura lo que dura el envío.
- **`FOR UPDATE` por recurso** serializa las escrituras de *ese* recurso; está bien para un negocio chico (transacciones de milisegundos). Un recurso con miles de reservas por segundo pediría otra estrategia.
- **Registro abierto** con tope de 5 altas por hora por IP; no hay verificación de email ni roles (todo el equipo de un negocio tiene los mismos permisos).
- **Rate limiting**: login (10 intentos / 15 min por IP y por email), reserva pública (10 / hora por IP, 5 / hora por email o teléfono) y registro. No hay captcha.
- **Seña**: los avisos de WhatsApp con plantilla usan la misma plantilla que los recordatorios; para la lista de espera convendría una propia.
- **Los recordatorios llevan el nombre que escribió quien reservó**, así que la API rechaza nombres con links, dominios o arrobas
  para que nadie use el email o el WhatsApp del negocio para mandar spam. Verificar el contacto antes de enviar sería el paso siguiente.
- **WhatsApp**: fuera de la ventana de 24 h Meta exige plantillas aprobadas; el proveedor las soporta, pero hay que gestionarlas en Meta. Probado solo en sandbox/mock.
- El JWT vive en `localStorage` (simple y suficiente para el panel; la alternativa es cookie `HttpOnly` + CSRF).
- Moneda fija en ARS en la UI.

## Decisiones de diseño (preguntas frecuentes)

**"¿Cómo se evita la doble reserva?"** — En la base, no en la app: un constraint de exclusión GiST sobre `(resource_id, tstzrange(start_at, end_at, '[)'))`
para turnos no cancelados. La app suma un lock de fila por recurso para ordenar validaciones que el constraint no ve (bloqueos) y traduce el `23P01` a un 409 determinista.
Los tests lo demuestran: 20 requests simultáneas al mismo slot, una sola gana.

**"¿Por qué no `SERIALIZABLE`?"** — Habría que reintentar abortos `40001` en toda escritura. El lock por recurso es más simple y acota la contención. Además, medido: sin ese lock,
con 10 inserciones simultáneas del mismo rango, Postgres tardó segundos y resolvió parte de la carrera por deadlock (`40P01`): el lock evita ese camino.

**"¿Y si falla la red y el cliente reintenta?"** — `Idempotency-Key` + hash del payload: mismo payload → mismo turno (200); payload distinto → 422. Se resuelve dentro de la transacción y
hay un índice único parcial como red de seguridad para la carrera entre dos recursos.

**"¿Cómo se manejan las zonas horarias?"** — UTC en la base, hora de pared local solo en las franjas de atención, conversión explícita con una zona IANA. Hay tests de días con cambio de horario.

**"¿Cómo se garantiza que un recordatorio no se envíe dos veces ni se pierda?"** — Se agenda en la misma transacción que el turno (no hay estado intermedio), `UNIQUE (booking_id, channel, kind)`,
y el worker toma cada job con `SKIP LOCKED`. Si falla, `FAILED` con backoff y tope de intentos; todo queda trazado y se puede reintentar a mano.

**"¿Qué cambiaría para escalar?"** — Estado `PROCESSING` con lease o una cola dedicada, rate limiting, cache de disponibilidad (invalidada por turno), particionar `bookings` por fecha,
y métricas (tasa de 409, latencia del lock, cola de recordatorios).

## Variables de entorno

Están todas en [`.env.example`](.env.example) con su explicación: servidor y CORS, base de datos, `JWT_SECRET` (obligatorio en producción),
proveedores de notificación (`mock` por defecto), SMTP, WhatsApp Cloud, seña (`PAYMENT_PROVIDER`, Mercado Pago), worker, rate limiting (`RATE_LIMIT_STORE`), proxy (`TRUST_PROXY`),
modo demo (`DEMO_MODE`), SPA servida por la API (`STATIC_DIR`) y base de tests.

## Licencia

[MIT](LICENSE) © 2026 Alejo Gomez
