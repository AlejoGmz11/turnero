-- ════════════════════════════════════════════════════════════════
-- Seña online (Mercado Pago). Un servicio puede pedir seña: la reserva
-- nace PENDIENTE, retiene el horario unos minutos y se confirma sola
-- cuando llega el pago aprobado (webhook). Si no se paga a tiempo, se
-- cancela y el horario vuelve a estar libre (y avisa a la lista de espera).
-- ════════════════════════════════════════════════════════════════

ALTER TABLE services ADD COLUMN deposit_cents int NOT NULL DEFAULT 0 CHECK (deposit_cents >= 0);

CREATE TYPE payment_status AS ENUM ('NOT_REQUIRED', 'PENDING', 'PAID', 'EXPIRED');

ALTER TABLE bookings
  ADD COLUMN deposit_cents     int NOT NULL DEFAULT 0,
  ADD COLUMN payment_status    payment_status NOT NULL DEFAULT 'NOT_REQUIRED',
  -- Hasta cuándo se retiene el horario esperando el pago.
  ADD COLUMN payment_due_at    timestamptz,
  ADD COLUMN payment_ref       text,          -- id de la preferencia / checkout del proveedor
  ADD COLUMN payment_url       text,          -- adonde mandar al cliente a pagar
  ADD COLUMN payment_id        text UNIQUE,   -- id del pago aprobado (idempotencia del webhook)
  ADD COLUMN paid_at           timestamptz;

-- El barrido de reservas impagas vencidas busca solo por acá.
CREATE INDEX bookings_payment_due_idx ON bookings (payment_due_at) WHERE payment_status = 'PENDING';
