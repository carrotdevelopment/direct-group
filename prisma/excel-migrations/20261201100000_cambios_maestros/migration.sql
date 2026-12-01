-- Quién crea, cambia o borra productos y códigos cliente. Guardar en esas pantallas reescribe toda la tabla,
-- así que el cambio de cada fila se deduce comparando antes y después, y queda acá con el usuario.
-- entidad: producto o codigo_cliente. accion: alta, cambio o baja. campos: los que cambiaron.
CREATE TABLE IF NOT EXISTS "cambios_maestros" (
  "id" BIGSERIAL PRIMARY KEY,
  "entidad" VARCHAR(30) NOT NULL,
  "clave" VARCHAR(255) NOT NULL,
  "accion" VARCHAR(10) NOT NULL,
  "campos" TEXT[] NOT NULL DEFAULT '{}',
  "antes" JSONB,
  "despues" JSONB,
  "usuario_id" VARCHAR(255),
  "usuario" VARCHAR(255) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "cambios_maestros_entidad_fecha_idx" ON "cambios_maestros" ("entidad", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "cambios_maestros_clave_idx" ON "cambios_maestros" ("entidad", lower("clave"));
