-- Historial del stock informado: cada vez que alguien lo cambia, cuánto había, cuánto quedó, cómo lo escribió
-- ("+6", "73-15") y quién. Es solo registro: el valor vigente sigue en stock_informado. codigo_cliente en minúsculas.
CREATE TABLE IF NOT EXISTS "stock_informado_movimientos" (
  "id" BIGSERIAL PRIMARY KEY,
  "cliente" VARCHAR(100) NOT NULL,
  "codigo_cliente" VARCHAR(100) NOT NULL,
  "anterior" NUMERIC(18, 4),
  "nuevo" NUMERIC(18, 4),
  "detalle" VARCHAR(100),
  "usuario" VARCHAR(255) NOT NULL,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "stock_informado_movimientos_codigo_idx"
  ON "stock_informado_movimientos" ("cliente", "codigo_cliente", "created_at" DESC);
