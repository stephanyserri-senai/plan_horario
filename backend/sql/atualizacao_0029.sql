-- Atualização 0028 -> 0029: workflow de entrada de turmas, calendário/ações da turma, hora-relógio por curso,
-- parte teórica/prática da aula e os perfis analista administrativo e orientação. Nada é apagado.
-- Cole no SQL Editor do Supabase e clique em Run.
BEGIN;

-- Running upgrade 0028 -> 0029

ALTER TABLE cursos ADD COLUMN contagem_aula VARCHAR(12);

ALTER TABLE alocacoes ADD COLUMN parte VARCHAR(10);

CREATE TABLE agenda_turma (
    id SERIAL NOT NULL, 
    turma_id INTEGER NOT NULL, 
    data DATE NOT NULL, 
    tipo VARCHAR(20) NOT NULL, 
    titulo VARCHAR(200) NOT NULL, 
    descricao TEXT, 
    hora_inicio TIME WITHOUT TIME ZONE, 
    hora_fim TIME WITHOUT TIME ZONE, 
    suspende_aula BOOLEAN DEFAULT false NOT NULL, 
    status VARCHAR(12) DEFAULT 'planejada' NOT NULL, 
    encaminhamentos TEXT, 
    responsavel_id INTEGER, 
    criado_por_id INTEGER, 
    criado_em TIMESTAMP WITHOUT TIME ZONE DEFAULT now() NOT NULL, 
    PRIMARY KEY (id), 
    CONSTRAINT agenda_turma_tipo_check CHECK (tipo in ('sem_aula','aula_extra','conselho_classe','reuniao_pais','avaliacao','visita_tecnica','entrega_epi','evento','outro')), 
    CONSTRAINT agenda_turma_status_check CHECK (status in ('planejada','realizada','cancelada')), 
    FOREIGN KEY(turma_id) REFERENCES turmas (id) ON DELETE CASCADE, 
    FOREIGN KEY(responsavel_id) REFERENCES usuarios (id) ON DELETE SET NULL, 
    FOREIGN KEY(criado_por_id) REFERENCES usuarios (id) ON DELETE SET NULL
);

CREATE INDEX ix_agenda_turma_turma_id ON agenda_turma (turma_id);

CREATE INDEX ix_agenda_turma_data ON agenda_turma (data);

ALTER TABLE public.agenda_turma ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN EXECUTE 'REVOKE ALL ON public.agenda_turma FROM anon'; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN EXECUTE 'REVOKE ALL ON public.agenda_turma FROM authenticated'; END IF;
END $$;

CREATE TABLE entradas_turma (
    id SERIAL NOT NULL, 
    titulo VARCHAR(200) NOT NULL, 
    origem VARCHAR(40), 
    cliente VARCHAR(200), 
    curso_id INTEGER, 
    matriz_id INTEGER, 
    tipo_oferta VARCHAR(10), 
    numero_turma VARCHAR(20), 
    unidade_id INTEGER, 
    turno_id INTEGER, 
    qtd_alunos INTEGER, 
    data_inicio DATE, 
    data_fim DATE, 
    dias_possiveis INTEGER[], 
    prioridade INTEGER DEFAULT '3' NOT NULL, 
    status VARCHAR(25) DEFAULT 'solicitada' NOT NULL, 
    observacoes TEXT, 
    motivo_cancelamento TEXT, 
    historico JSONB, 
    responsavel_id INTEGER, 
    turma_id INTEGER, 
    criado_por_id INTEGER, 
    criado_em TIMESTAMP WITHOUT TIME ZONE DEFAULT now() NOT NULL, 
    atualizado_em TIMESTAMP WITHOUT TIME ZONE DEFAULT now() NOT NULL, 
    PRIMARY KEY (id), 
    CONSTRAINT entradas_turma_status_check CHECK (status in ('solicitada','em_analise','aguardando_confirmacao','confirmada','cancelada')), 
    FOREIGN KEY(curso_id) REFERENCES cursos (id) ON DELETE SET NULL, 
    FOREIGN KEY(matriz_id) REFERENCES matrizes_curriculares (id) ON DELETE SET NULL, 
    FOREIGN KEY(unidade_id) REFERENCES unidades (id), 
    FOREIGN KEY(turno_id) REFERENCES turnos (id), 
    FOREIGN KEY(responsavel_id) REFERENCES usuarios (id) ON DELETE SET NULL, 
    FOREIGN KEY(turma_id) REFERENCES turmas (id) ON DELETE SET NULL, 
    FOREIGN KEY(criado_por_id) REFERENCES usuarios (id) ON DELETE SET NULL
);

ALTER TABLE public.entradas_turma ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN EXECUTE 'REVOKE ALL ON public.entradas_turma FROM anon'; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN EXECUTE 'REVOKE ALL ON public.entradas_turma FROM authenticated'; END IF;
END $$;

ALTER TABLE usuarios DROP CONSTRAINT IF EXISTS usuarios_perfil_check;

ALTER TABLE usuarios ADD CONSTRAINT usuarios_perfil_check CHECK (perfil in ('administrador','planejador','coordenador','instrutor','observador','analista_adm','orientador'));

INSERT INTO permissoes_perfil (perfil, acao) VALUES ('analista_adm', 'cadastros.ler') ON CONFLICT DO NOTHING;

INSERT INTO permissoes_perfil (perfil, acao) VALUES ('analista_adm', 'alocacoes.ler') ON CONFLICT DO NOTHING;

INSERT INTO permissoes_perfil (perfil, acao) VALUES ('analista_adm', 'indicadores.ler') ON CONFLICT DO NOTHING;

INSERT INTO permissoes_perfil (perfil, acao) VALUES ('analista_adm', 'exportacao.executar') ON CONFLICT DO NOTHING;

INSERT INTO permissoes_perfil (perfil, acao) VALUES ('analista_adm', 'entradas.gerenciar') ON CONFLICT DO NOTHING;

INSERT INTO permissoes_perfil (perfil, acao) VALUES ('orientador', 'cadastros.ler') ON CONFLICT DO NOTHING;

INSERT INTO permissoes_perfil (perfil, acao) VALUES ('orientador', 'alocacoes.ler') ON CONFLICT DO NOTHING;

INSERT INTO permissoes_perfil (perfil, acao) VALUES ('orientador', 'indicadores.ler') ON CONFLICT DO NOTHING;

INSERT INTO permissoes_perfil (perfil, acao) VALUES ('orientador', 'exportacao.executar') ON CONFLICT DO NOTHING;

INSERT INTO permissoes_perfil (perfil, acao) VALUES ('orientador', 'turmas.acompanhar') ON CONFLICT DO NOTHING;

INSERT INTO permissoes_perfil (perfil, acao) VALUES ('orientador', 'dados_pessoais.ler') ON CONFLICT DO NOTHING;

INSERT INTO permissoes_perfil (perfil, acao) VALUES ('coordenador', 'entradas.gerenciar') ON CONFLICT DO NOTHING;

INSERT INTO permissoes_perfil (perfil, acao) VALUES ('coordenador', 'turmas.acompanhar') ON CONFLICT DO NOTHING;

INSERT INTO permissoes_perfil (perfil, acao) VALUES ('planejador', 'turmas.acompanhar') ON CONFLICT DO NOTHING;

INSERT INTO permissoes_perfil (perfil, acao) VALUES ('administrador', 'entradas.gerenciar') ON CONFLICT DO NOTHING;

INSERT INTO permissoes_perfil (perfil, acao) VALUES ('administrador', 'turmas.acompanhar') ON CONFLICT DO NOTHING;

UPDATE alembic_version SET version_num='0029' WHERE alembic_version.version_num = '0028';

COMMIT;

