-- Pedidos de llamado: quien llamó al agente y pidió hablar con una persona sin poder identificarse como socio.
-- Uno por llamada: si en la misma llamada corrige el nombre o el teléfono, se actualiza el mismo.
CREATE TABLE IF NOT EXISTS "pedidos_llamado" (
  "id" BIGSERIAL PRIMARY KEY,
  "call_id" VARCHAR(100) NOT NULL UNIQUE,
  "nombre" VARCHAR(200) NOT NULL,
  "telefono" VARCHAR(13) NOT NULL,
  "descripcion" TEXT NOT NULL,
  "estado" VARCHAR(20) NOT NULL DEFAULT 'ABIERTO',
  "nota" TEXT,
  "updated_by" VARCHAR(255),
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "pedidos_llamado_estado_idx" ON "pedidos_llamado" ("estado", "created_at");
