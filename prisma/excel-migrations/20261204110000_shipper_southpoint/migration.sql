-- Southpoint: el depósito de Santander, que no es de Urbano. Se carga como shipper para poder hacer pasajes de
-- Santander, y queda marcado para que esos pasajes no salgan en las planillas que se le mandan a Urbano.
ALTER TABLE "urbano_shippers" ADD COLUMN IF NOT EXISTS "es_urbano" BOOLEAN NOT NULL DEFAULT true;

INSERT INTO "urbano_shippers" ("codigo", "nombre", "clientes", "activo", "es_urbano", "updated_at")
VALUES ('SOUTHPOINT', 'SOUTHPOINT (Santander)', ARRAY['Santander'], true, false, now())
ON CONFLICT ("codigo") DO UPDATE SET "es_urbano" = false;
