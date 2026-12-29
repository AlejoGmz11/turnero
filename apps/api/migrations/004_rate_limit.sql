-- Contadores del rate limiting compartidos entre réplicas de la API (ventana fija por clave).
-- UNLOGGED: no van al WAL (son descartables y se escriben en cada request limitada); si Postgres
-- se cae, se vacían, que para un contador de intentos es aceptable.
CREATE UNLOGGED TABLE rate_limit_counters (
  key      text PRIMARY KEY,
  count    int NOT NULL,
  reset_at timestamptz NOT NULL
);
CREATE INDEX rate_limit_counters_reset_idx ON rate_limit_counters (reset_at);
