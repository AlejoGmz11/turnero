-- ════════════════════════════════════════════════════════════════
-- Turnos recurrentes ("todos los martes a las 21"). Una serie es solo
-- el molde: cada semana se materializa como un turno normal en
-- `bookings`, así que el constraint anti doble reserva, los
-- recordatorios y la autogestión funcionan igual que siempre.
-- ════════════════════════════════════════════════════════════════

CREATE TABLE booking_series (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id    uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  resource_id    uuid NOT NULL REFERENCES resources(id),
  service_id     uuid NOT NULL REFERENCES services(id),
  -- Hora de pared local de cada turno y día de la semana (ISO: 1 = lunes).
  weekday        smallint NOT NULL CHECK (weekday BETWEEN 1 AND 7),
  local_time     time NOT NULL,
  weeks          smallint NOT NULL CHECK (weeks BETWEEN 2 AND 52),
  first_start_at timestamptz NOT NULL,
  customer_name  text NOT NULL,
  customer_email text,
  customer_phone text,
  notes          text,
  cancelled_at   timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT booking_series_contact_required CHECK (customer_email IS NOT NULL OR customer_phone IS NOT NULL)
);
CREATE INDEX booking_series_business_idx ON booking_series (business_id);

ALTER TABLE bookings ADD COLUMN series_id uuid REFERENCES booking_series(id) ON DELETE SET NULL;
CREATE INDEX bookings_series_idx ON bookings (series_id) WHERE series_id IS NOT NULL;
