-- Atualização 0029 -> 0030: calendário escolar importado da planilha (F-OP-037) por turno da unidade (diurno/noturno),
-- siglas da planilha nas exceções e calendário próprio da turma (seguir a escola ou individual). Nada é apagado.
-- Cole no SQL Editor do Supabase e clique em Run.
BEGIN;

-- Running upgrade 0029 -> 0030

ALTER TABLE calendarios ADD COLUMN periodo VARCHAR(10);

ALTER TABLE calendarios ADD COLUMN turma_id INTEGER;

ALTER TABLE calendarios ADD FOREIGN KEY(turma_id) REFERENCES turmas (id);

ALTER TABLE calendarios ADD COLUMN origem VARCHAR(200);

CREATE INDEX ix_calendarios_turma_id ON calendarios (turma_id);

ALTER TABLE calendarios ADD CONSTRAINT calendarios_periodo_check CHECK (periodo is null or periodo in ('diurno','noturno'));

ALTER TABLE calendario_excecoes ADD COLUMN codigo VARCHAR(10);

ALTER TABLE calendario_excecoes DROP CONSTRAINT calendario_excecoes_tipo_check;

ALTER TABLE calendario_excecoes ADD CONSTRAINT calendario_excecoes_tipo_check CHECK (tipo in ('feriado','recesso','dia_letivo_extra','horario_especial','sem_aula','evento'));

ALTER TABLE turmas ADD COLUMN calendario_modo VARCHAR(10) DEFAULT 'escola' NOT NULL;

ALTER TABLE turmas ADD CONSTRAINT turmas_calendario_modo_check CHECK (calendario_modo in ('escola','proprio'));

UPDATE turmas t SET calendario_modo = 'proprio' FROM calendarios c
                  WHERE t.calendario_id = c.id AND c.unidade_id IS DISTINCT FROM t.unidade_id;

UPDATE alembic_version SET version_num='0030' WHERE alembic_version.version_num = '0029';

COMMIT;

