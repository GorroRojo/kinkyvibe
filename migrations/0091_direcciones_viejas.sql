-- Migration number: 0091 	 2026-12-09T00:19:58.509Z
-- Renumerada de 0088 a 0091: 0088 es del PR #710 (ya aplicada), 0089 está en main y 0090 es del PR #776.
-- Direcciones viejas (ítem `url-cambiar`, decisión P6.4: el slug de un objeto se puede cambiar).
--
-- Cuando el panel le cambia la dirección (`objects.slug`) a un material, un perfil o un evento,
-- la vieja queda acá apuntando al objeto, y su página pública contesta con un 301 a la dirección
-- de hoy (src/lib/server/objects/slugChange.js). Apunta al id, no a la dirección nueva: si se
-- cambia dos veces, las dos viejas llevan a la de hoy, sin cadenas.
--
-- - `type` + `old_slug`: el tipo del objeto y la dirección que tenía (única por tipo, como
--   `objects (type, slug)`); si después un objeto toma esa dirección, se borra la fila.
-- - `object_id`: a qué objeto lleva. Si el objeto se borra para siempre, la fila se va con él.
CREATE TABLE IF NOT EXISTS slug_redirects (
	type TEXT NOT NULL,
	old_slug TEXT NOT NULL CHECK (length(old_slug) BETWEEN 1 AND 100),
	object_id INTEGER NOT NULL REFERENCES objects (id) ON DELETE CASCADE,
	created_at INTEGER NOT NULL, -- ms desde epoch
	created_by TEXT NOT NULL,
	PRIMARY KEY (type, old_slug)
);

-- Para borrar en cascada (y buscar las de un objeto) sin recorrer la tabla.
CREATE INDEX IF NOT EXISTS slug_redirects_object ON slug_redirects (object_id);
