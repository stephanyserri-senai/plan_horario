"""Workflow de entrada de turmas, calendário/ações da turma, hora-relógio por curso, parte teórica/prática da aula e os
perfis analista administrativo e orientação.

Revision ID: 0029
Revises: 0028
Create Date: 2026-12-07

- entradas_turma: demandas de turma acompanhadas até a confirmação (só a turma confirmada entra na programação).
- agenda_turma: calendário próprio da turma (sem aula, aula extra) e ações da orientação (conselho de classe, reunião de
  pais, avaliação, visita técnica, entrega de EPI, evento).
- cursos.contagem_aula: vazio = padrão; "hora_aula" = cada aula vale 1 h (hora-relógio); "relogio" = 55/50 min.
- alocacoes.parte: teórica (sala comum) ou prática (laboratório) nas UCs com as duas cargas (ex.: SESI Novo Ensino Médio).
- Perfis analista_adm e orientador e as ações entradas.gerenciar e turmas.acompanhar. Nada é apagado.
"""
import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0029"
down_revision = "0028"
branch_labels = None
depends_on = None

PERMISSOES = {
    "analista_adm": ["cadastros.ler", "alocacoes.ler", "indicadores.ler", "exportacao.executar", "entradas.gerenciar"],
    "orientador": ["cadastros.ler", "alocacoes.ler", "indicadores.ler", "exportacao.executar", "turmas.acompanhar", "dados_pessoais.ler"],
    "coordenador": ["entradas.gerenciar", "turmas.acompanhar"],
    "planejador": ["turmas.acompanhar"],
    "administrador": ["entradas.gerenciar", "turmas.acompanhar"],
}


def _fechar(tabela):
    op.execute(f"""ALTER TABLE public.{tabela} ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN EXECUTE 'REVOKE ALL ON public.{tabela} FROM anon'; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN EXECUTE 'REVOKE ALL ON public.{tabela} FROM authenticated'; END IF;
END $$""")


def upgrade():
    op.add_column("cursos", sa.Column("contagem_aula", sa.String(12)))
    op.add_column("alocacoes", sa.Column("parte", sa.String(10)))
    op.create_table(
        "agenda_turma",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column("turma_id", sa.Integer, sa.ForeignKey("turmas.id", ondelete="CASCADE"), nullable=False),
        sa.Column("data", sa.Date, nullable=False),
        sa.Column("tipo", sa.String(20), nullable=False),
        sa.Column("titulo", sa.String(200), nullable=False),
        sa.Column("descricao", sa.Text),
        sa.Column("hora_inicio", sa.Time),
        sa.Column("hora_fim", sa.Time),
        sa.Column("suspende_aula", sa.Boolean, nullable=False, server_default=sa.text("false")),
        sa.Column("status", sa.String(12), nullable=False, server_default="planejada"),
        sa.Column("encaminhamentos", sa.Text),
        sa.Column("responsavel_id", sa.Integer, sa.ForeignKey("usuarios.id", ondelete="SET NULL")),
        sa.Column("criado_por_id", sa.Integer, sa.ForeignKey("usuarios.id", ondelete="SET NULL")),
        sa.Column("criado_em", sa.DateTime, nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint("tipo in ('sem_aula','aula_extra','conselho_classe','reuniao_pais','avaliacao','visita_tecnica',"
                           "'entrega_epi','evento','outro')", name="agenda_turma_tipo_check"),
        sa.CheckConstraint("status in ('planejada','realizada','cancelada')", name="agenda_turma_status_check"),
    )
    op.create_index("ix_agenda_turma_turma_id", "agenda_turma", ["turma_id"])
    op.create_index("ix_agenda_turma_data", "agenda_turma", ["data"])
    _fechar("agenda_turma")
    op.create_table(
        "entradas_turma",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column("titulo", sa.String(200), nullable=False),
        sa.Column("origem", sa.String(40)),
        sa.Column("cliente", sa.String(200)),
        sa.Column("curso_id", sa.Integer, sa.ForeignKey("cursos.id", ondelete="SET NULL")),
        sa.Column("matriz_id", sa.Integer, sa.ForeignKey("matrizes_curriculares.id", ondelete="SET NULL")),
        sa.Column("tipo_oferta", sa.String(10)),
        sa.Column("numero_turma", sa.String(20)),
        sa.Column("unidade_id", sa.Integer, sa.ForeignKey("unidades.id")),
        sa.Column("turno_id", sa.Integer, sa.ForeignKey("turnos.id")),
        sa.Column("qtd_alunos", sa.Integer),
        sa.Column("data_inicio", sa.Date),
        sa.Column("data_fim", sa.Date),
        sa.Column("dias_possiveis", postgresql.ARRAY(sa.Integer)),
        sa.Column("prioridade", sa.Integer, nullable=False, server_default="3"),
        sa.Column("status", sa.String(25), nullable=False, server_default="solicitada"),
        sa.Column("observacoes", sa.Text),
        sa.Column("motivo_cancelamento", sa.Text),
        sa.Column("historico", postgresql.JSONB),
        sa.Column("responsavel_id", sa.Integer, sa.ForeignKey("usuarios.id", ondelete="SET NULL")),
        sa.Column("turma_id", sa.Integer, sa.ForeignKey("turmas.id", ondelete="SET NULL")),
        sa.Column("criado_por_id", sa.Integer, sa.ForeignKey("usuarios.id", ondelete="SET NULL")),
        sa.Column("criado_em", sa.DateTime, nullable=False, server_default=sa.func.now()),
        sa.Column("atualizado_em", sa.DateTime, nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint("status in ('solicitada','em_analise','aguardando_confirmacao','confirmada','cancelada')",
                           name="entradas_turma_status_check"),
    )
    _fechar("entradas_turma")
    op.execute("ALTER TABLE usuarios DROP CONSTRAINT IF EXISTS usuarios_perfil_check")
    op.create_check_constraint("usuarios_perfil_check", "usuarios",
                               "perfil in ('administrador','planejador','coordenador','instrutor','observador','analista_adm','orientador')")
    for perfil, acoes in PERMISSOES.items():
        for a in acoes:
            op.execute(f"INSERT INTO permissoes_perfil (perfil, acao) VALUES ('{perfil}', '{a}') ON CONFLICT DO NOTHING")


def downgrade():
    op.execute("DELETE FROM permissoes_perfil WHERE perfil IN ('analista_adm','orientador') OR acao IN ('entradas.gerenciar','turmas.acompanhar')")
    op.execute("ALTER TABLE usuarios DROP CONSTRAINT IF EXISTS usuarios_perfil_check")
    op.create_check_constraint("usuarios_perfil_check", "usuarios",
                               "perfil in ('administrador','planejador','coordenador','instrutor','observador')")
    op.drop_table("entradas_turma")
    op.drop_index("ix_agenda_turma_data", table_name="agenda_turma")
    op.drop_index("ix_agenda_turma_turma_id", table_name="agenda_turma")
    op.drop_table("agenda_turma")
    op.drop_column("alocacoes", "parte")
    op.drop_column("cursos", "contagem_aula")
