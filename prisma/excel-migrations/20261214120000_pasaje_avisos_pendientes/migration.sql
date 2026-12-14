-- Avisos por correo de pasajes aprobados o cargados de a uno: se juntan acá y salen en un solo correo cuando
-- quien los hizo deja de aprobar o cargar por unos minutos.
CREATE TABLE IF NOT EXISTS "pasaje_avisos_pendientes" (
  "id" BIGSERIAL PRIMARY KEY,
  "tipo" VARCHAR(20) NOT NULL,
  "pasaje_id" UUID NOT NULL,
  "actor" VARCHAR(255) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "pasaje_avisos_pendientes_tipo_actor_idx" ON "pasaje_avisos_pendientes" ("tipo", "actor");
