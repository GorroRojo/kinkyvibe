-- Migration number: 0097 	 2026-12-18T00:00:00.000Z
-- Preguntas generales «Usar en los eventos nuevos» (docs/personas-eventos.md): una general marcada
-- se elige sola, para todos los tipos de entrada, en cada evento que se crea (panel, carga rápida
-- de la agenda y conector, Duplicar e importación de la planilla; `addDefaultGeneral` en
-- src/lib/server/tickets/signupFields.js). Solo cuenta en las generales (`event_slug` NULL).
ALTER TABLE signup_fields ADD COLUMN on_new_events INTEGER NOT NULL DEFAULT 0 CHECK (on_new_events IN (0, 1));
