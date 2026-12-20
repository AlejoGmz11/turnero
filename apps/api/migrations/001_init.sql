-- ════════════════════════════════════════════════════════════════
-- Esquema inicial del turnero.
-- Convenciones: todo instante se guarda en UTC (timestamptz); la zona
-- horaria del negocio se usa solo para interpretar horarios de atención
-- y para mostrar fechas.
-- ════════════════════════════════════════════════════════════════

-- btree_gist permite mezclar igualdad (resource_id WITH =) con solapamiento
-- de rangos (&&) en un mismo índice GiST: es la base del constraint anti doble reserva.
CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TYPE booking_status AS ENUM ('PENDING', 'CONFIRMED', 'CANCELLED');
CREATE TYPE booking_source AS ENUM ('CUSTOMER', 'OWNER');
CREATE TYPE notification_channel AS ENUM ('EMAIL', 'WHATSAPP');
CREATE TYPE notification_kind AS ENUM ('REMINDER_24H', 'REMINDER_2H');
CREATE TYPE notification_status AS ENUM ('PENDING', 'SENT', 'FAILED', 'SKIPPED');

-- ── Negocios (multi-tenant: todo cuelga de businesses) ─────────
CREATE TABLE businesses (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug               text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name               text NOT NULL,
  kind               text NOT NULL,                       -- 'futbol5', 'barberia', 'peluqueria'…
  timezone           text NOT NULL DEFAULT 'America/Argentina/Cordoba',
  slot_step_minutes  int  NOT NULL DEFAULT 30  CHECK (slot_step_minutes BETWEEN 5 AND 240),
  auto_confirm       boolean NOT NULL DEFAULT false,      -- true: la reserva nace CONFIRMED
  min_lead_minutes   int  NOT NULL DEFAULT 30  CHECK (min_lead_minutes >= 0),
  max_advance_days   int  NOT NULL DEFAULT 60  CHECK (max_advance_days BETWEEN 1 AND 365),
  cancel_limit_hours int  NOT NULL DEFAULT 2   CHECK (cancel_limit_hours >= 0),
  created_at         timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id   uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  email         text NOT NULL,
  password_hash text NOT NULL,
  name          text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_uidx ON users (lower(email));

-- ── Recursos y servicios ───────────────────────────────────────
-- Un recurso es lo que se reserva: una cancha, una silla / profesional.
CREATE TABLE resources (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  name        text NOT NULL,
  description text,
  active      boolean NOT NULL DEFAULT true,
  position    int NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX resources_business_idx ON resources (business_id);

-- Un servicio define la duración (y el precio) de lo que se reserva.
CREATE TABLE services (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id      uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  name             text NOT NULL,
  duration_minutes int  NOT NULL CHECK (duration_minutes BETWEEN 5 AND 480),
  price_cents      int  NOT NULL DEFAULT 0 CHECK (price_cents >= 0),
  active           boolean NOT NULL DEFAULT true,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX services_business_idx ON services (business_id);

-- Qué recurso puede prestar qué servicio.
CREATE TABLE resource_services (
  resource_id uuid NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
  service_id  uuid NOT NULL REFERENCES services(id)  ON DELETE CASCADE,
  PRIMARY KEY (resource_id, service_id)
);

-- ── Disponibilidad ─────────────────────────────────────────────
-- Franjas de atención recurrentes, en hora LOCAL del negocio.
-- weekday sigue ISO-8601: 1 = lunes … 7 = domingo. end_time puede ser 24:00.
CREATE TABLE availability_rules (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  resource_id uuid NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
  weekday     smallint NOT NULL CHECK (weekday BETWEEN 1 AND 7),
  start_time  time NOT NULL,
  end_time    time NOT NULL,
  CONSTRAINT availability_rules_valid CHECK (end_time > start_time)
);
CREATE INDEX availability_rules_resource_idx ON availability_rules (resource_id, weekday);

-- Bloqueos puntuales (feriado, mantenimiento, el barbero se enferma…), en instantes UTC.
CREATE TABLE resource_blocks (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  resource_id uuid NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
  start_at    timestamptz NOT NULL,
  end_at      timestamptz NOT NULL,
  reason      text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT resource_blocks_valid CHECK (end_at > start_at)
);
CREATE INDEX resource_blocks_resource_idx ON resource_blocks (resource_id, start_at);

-- ── Reservas ───────────────────────────────────────────────────
CREATE TABLE bookings (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id    uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  resource_id    uuid NOT NULL REFERENCES resources(id),
  service_id     uuid NOT NULL REFERENCES services(id),
  -- Intervalo semiabierto [start_at, end_at): un turno 10:00–11:00 y otro 11:00–12:00 NO chocan.
  start_at       timestamptz NOT NULL,
  end_at         timestamptz NOT NULL,
  status         booking_status NOT NULL DEFAULT 'PENDING',
  source         booking_source NOT NULL DEFAULT 'CUSTOMER',
  customer_name  text NOT NULL,
  customer_email text,
  customer_phone text,
  notes          text,
  -- Token secreto para que el cliente (sin cuenta) gestione su turno desde un link.
  manage_token    text NOT NULL UNIQUE,
  -- Idempotencia: misma clave + mismo payload ⇒ misma reserva (reintentos de red).
  idempotency_key text,
  request_hash    text,
  cancelled_at    timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT bookings_period_valid CHECK (end_at > start_at),
  CONSTRAINT bookings_contact_required CHECK (customer_email IS NOT NULL OR customer_phone IS NOT NULL),

  -- ★ LA GARANTÍA ANTI DOBLE RESERVA ★
  -- Dos reservas activas del mismo recurso no pueden solaparse. La valida el motor
  -- de la base de datos sobre un índice GiST, así que vale aunque falle la app,
  -- haya N instancias de la API o alguien inserte con SQL a mano.
  -- Las reservas CANCELLED quedan fuera del constraint: liberan el horario.
  CONSTRAINT bookings_no_overlap EXCLUDE USING gist (
    resource_id WITH =,
    tstzrange(start_at, end_at, '[)') WITH &&
  ) WHERE (status <> 'CANCELLED')
);
CREATE INDEX bookings_business_start_idx ON bookings (business_id, start_at);
CREATE UNIQUE INDEX bookings_idempotency_uidx
  ON bookings (business_id, idempotency_key) WHERE idempotency_key IS NOT NULL;

-- ── Recordatorios (cola persistente en la propia base) ─────────
CREATE TABLE notification_jobs (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id          uuid NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  channel             notification_channel NOT NULL,
  kind                notification_kind NOT NULL,
  scheduled_for       timestamptz NOT NULL,   -- cuándo corresponde enviarlo
  next_attempt_at     timestamptz NOT NULL,   -- cuándo lo toma el worker (backoff en reintentos)
  status              notification_status NOT NULL DEFAULT 'PENDING',
  attempts            int NOT NULL DEFAULT 0,
  last_error          text,
  skip_reason         text,
  provider_message_id text,
  sent_at             timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  -- Un solo recordatorio por reserva/canal/tipo: hace idempotente el agendado.
  UNIQUE (booking_id, channel, kind)
);
CREATE INDEX notification_jobs_due_idx ON notification_jobs (next_attempt_at)
  WHERE status IN ('PENDING', 'FAILED');
