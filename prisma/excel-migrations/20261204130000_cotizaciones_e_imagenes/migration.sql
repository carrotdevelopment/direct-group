-- Cotizaciones armadas en Estructura de costos → Cotizar: productos de cualquier cliente, con las tasas del cliente
-- (y canal) que se elija. Los renglones se guardan tal como se cotizaron.
CREATE TABLE IF NOT EXISTS "cotizaciones" (
  "id" BIGSERIAL PRIMARY KEY,
  "titulo" TEXT NOT NULL DEFAULT '',
  "destinatario" TEXT NOT NULL DEFAULT '',
  "cliente_tasas" VARCHAR(255) NOT NULL DEFAULT '',
  "canal" VARCHAR(100) NOT NULL DEFAULT '',
  "validez" TEXT NOT NULL DEFAULT '',
  "margen_objetivo" DECIMAL(9, 4),
  "items" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "created_by" VARCHAR(255),
  "updated_by" VARCHAR(255),
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "cotizaciones_updated_at_idx" ON "cotizaciones" ("updated_at" DESC);

-- Tamaño en que cada cliente pide las imágenes de los productos (en píxeles). Al descargarlas para ese cliente,
-- la plataforma las ajusta a esa medida.
CREATE TABLE IF NOT EXISTS "tamanos_imagen_cliente" (
  "cliente" VARCHAR(255) PRIMARY KEY,
  "ancho" INTEGER NOT NULL,
  "alto" INTEGER NOT NULL,
  "updated_by" VARCHAR(255),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now()
);
