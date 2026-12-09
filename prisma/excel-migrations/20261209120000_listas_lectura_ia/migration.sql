-- Listas recibidas por correo leídas con Claude (proveedores sin formato fijo, PDF o Excel):
-- qué documento es y lo que se leyó, para no volver a pagar la lectura en cada vista previa.
ALTER TABLE "listas_precios_recibidas" ADD COLUMN IF NOT EXISTS "tipo" VARCHAR(30);
ALTER TABLE "listas_precios_recibidas" ADD COLUMN IF NOT EXISTS "lectura" JSONB;
