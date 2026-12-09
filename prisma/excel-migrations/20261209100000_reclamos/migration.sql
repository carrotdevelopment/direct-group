-- Reclamos de socios de Credicoop: los que carga el call center y los que registra el agente telefónico.
-- Reemplazan los Excel de reclamos. El reclamo guarda una copia de los datos del canje al registrarse (canje),
-- así no cambia si el egreso se corrige después.
CREATE TABLE IF NOT EXISTS "reclamos" (
  "id" BIGSERIAL PRIMARY KEY,
  "tipo" VARCHAR(30) NOT NULL,
  "destino" VARCHAR(20) NOT NULL,
  "estado" VARCHAR(20) NOT NULL DEFAULT 'NUEVO',
  "origen" VARCHAR(20) NOT NULL,
  "dni" VARCHAR(8) NOT NULL,
  "apellido_nombre" VARCHAR(200) NOT NULL,
  "id_redencion" VARCHAR(40),
  "canje" JSONB,
  "descripcion" TEXT NOT NULL,
  "telefono" VARCHAR(13),
  "mail" VARCHAR(200),
  "direccion_nueva" VARCHAR(300),
  "puntos_al_reclamar" BIGINT,
  "respuesta_para_socio" TEXT,
  "nota_interna" TEXT,
  "tomado_por" VARCHAR(120),
  "rellama" VARCHAR(120),
  "reclamo_anterior_id" BIGINT REFERENCES "reclamos" ("id"),
  "call_id" VARCHAR(100),
  -- Clave de idempotencia de quien lo registró (el agente manda call_id + operación): un reintento devuelve
  -- el mismo reclamo en lugar de crear otro.
  "clave" VARCHAR(200) UNIQUE,
  "created_by" VARCHAR(255) NOT NULL,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "respondido_at" TIMESTAMPTZ,
  "cerrado_at" TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS "reclamos_dni_idx" ON "reclamos" ("dni", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "reclamos_bandeja_idx" ON "reclamos" ("destino", "estado", "created_at");
CREATE INDEX IF NOT EXISTS "reclamos_id_redencion_idx" ON "reclamos" ("id_redencion");

-- Cada vez que el socio volvió a reclamar lo mismo con el reclamo abierto.
CREATE TABLE IF NOT EXISTS "reclamos_reiteraciones" (
  "id" BIGSERIAL PRIMARY KEY,
  "reclamo_id" BIGINT NOT NULL REFERENCES "reclamos" ("id"),
  "origen" VARCHAR(20) NOT NULL,
  "descripcion" TEXT NOT NULL,
  "telefono" VARCHAR(13),
  "puntos" BIGINT,
  "call_id" VARCHAR(100),
  "clave" VARCHAR(200) UNIQUE,
  "created_by" VARCHAR(255) NOT NULL,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "reclamos_reiteraciones_reclamo_idx" ON "reclamos_reiteraciones" ("reclamo_id", "created_at");

-- Historial de la ficha: quién cambió qué y cuándo. Es solo registro.
CREATE TABLE IF NOT EXISTS "reclamos_eventos" (
  "id" BIGSERIAL PRIMARY KEY,
  "reclamo_id" BIGINT NOT NULL REFERENCES "reclamos" ("id"),
  "accion" VARCHAR(30) NOT NULL,
  "detalle" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "usuario" VARCHAR(255) NOT NULL,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "reclamos_eventos_reclamo_idx" ON "reclamos_eventos" ("reclamo_id", "created_at");

-- Buscar el canje de Credicoop por IdRedencion sin recorrer todos los egresos.
CREATE INDEX IF NOT EXISTS "egresos_raw_backup_credicoop_redencion_idx"
  ON "egresos_raw_backup" (("datos_originales"->>'IdRedencion'))
  WHERE "cliente" = 'Credicoop';
