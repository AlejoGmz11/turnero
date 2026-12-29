-- ════════════════════════════════════════════════════════════════
-- Lista de espera: "avisame si se libera un horario ese día".
-- Cuando un turno se cancela (o se mueve), se avisa a quienes esperaban
-- ese día y ese servicio, por la misma cola de notificaciones que los
-- recordatorios. Gana quien reserve primero: el constraint anti doble
-- reserva sigue siendo el árbitro.
-- ════════════════════════════════════════════════════════════════

CREATE TYPE waitlist_status AS ENUM ('WAITING', 'NOTIFIED', 'CANCELLED');

CREATE TABLE waitlist_entries (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id    uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  service_id     uuid NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  -- NULL = cualquier recurso que preste el servicio.
  resource_id    uuid REFERENCES resources(id) ON DELETE CASCADE,
  -- Día LOCAL del negocio que le interesa.
  date           date NOT NULL,
  customer_name  text NOT NULL,
  customer_email text,
  customer_phone text,
  status         waitlist_status NOT NULL DEFAULT 'WAITING',
  notified_at    timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT waitlist_contact_required CHECK (customer_email IS NOT NULL OR customer_phone IS NOT NULL)
);
CREATE INDEX waitlist_lookup_idx ON waitlist_entries (business_id, service_id, date) WHERE status = 'WAITING';

-- Los avisos de lista de espera viajan en notification_jobs. booking_id apunta al turno que se liberó.
ALTER TYPE notification_kind ADD VALUE 'WAITLIST_OPENING';
ALTER TABLE notification_jobs ADD COLUMN waitlist_entry_id uuid REFERENCES waitlist_entries(id) ON DELETE CASCADE;

-- El "un recordatorio por turno/canal/tipo" sigue valiendo para los recordatorios; los avisos de
-- lista de espera son uno por anotado y canal.
ALTER TABLE notification_jobs DROP CONSTRAINT notification_jobs_booking_id_channel_kind_key;
CREATE UNIQUE INDEX notification_jobs_reminder_uidx ON notification_jobs (booking_id, channel, kind) WHERE waitlist_entry_id IS NULL;
CREATE UNIQUE INDEX notification_jobs_waitlist_uidx ON notification_jobs (waitlist_entry_id, channel) WHERE waitlist_entry_id IS NOT NULL;
