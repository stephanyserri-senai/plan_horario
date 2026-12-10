-- Atualização 0030 -> 0031: UC já realizada em outro módulo da turma (turma_uc.modulo_realizado). Só acrescenta a coluna.
-- Cole no SQL Editor do Supabase e clique em Run.
BEGIN;

-- Running upgrade 0030 -> 0031

ALTER TABLE turma_uc ADD COLUMN modulo_realizado SMALLINT;

UPDATE alembic_version SET version_num='0031' WHERE alembic_version.version_num = '0030';

COMMIT;

