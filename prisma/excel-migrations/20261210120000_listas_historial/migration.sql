-- Historial de listas recibidas por correo: cuántos precios se cargaron de cada una.
-- El archivo ya no se borra al resolver la lista: se guarda 90 días para poder abrirlo desde el historial.
ALTER TABLE "listas_precios_recibidas" ADD COLUMN IF NOT EXISTS "cargados" INTEGER;
CREATE INDEX IF NOT EXISTS "listas_precios_recibidas_resuelta_at_idx" ON "listas_precios_recibidas" ("resuelta_at");
