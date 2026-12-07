"""Calendário escolar importado da planilha (F-OP-037), por turno da unidade, e calendário próprio da turma.

Revision ID: 0030
Revises: 0029
Create Date: 2026-12-07

- calendarios.periodo: diurno | noturno | vazio (vale para todos os turnos); calendarios.turma_id: calendário próprio
  de uma turma; calendarios.origem: arquivo de onde veio.
- calendario_excecoes.codigo: sigla da planilha (FN, Re, CC, ITS...); novos tipos sem_aula (dia marcado com * na
  legenda: não há aula) e evento (dia letivo com marcação, ex.: início/término de semestre).
- turmas.calendario_modo: escola (segue o calendário da unidade no turno da turma) | proprio (usa turmas.calendario_id).
  Turma que já apontava para calendário de outra unidade fica como "proprio"; as demais seguem a escola. Nada é apagado.
"""
import sqlalchemy as sa
from alembic import op

revision = "0030"
down_revision = "0029"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("calendarios", sa.Column("periodo", sa.String(10)))
    op.add_column("calendarios", sa.Column("turma_id", sa.Integer, sa.ForeignKey("turmas.id")))
    op.add_column("calendarios", sa.Column("origem", sa.String(200)))
    op.create_index("ix_calendarios_turma_id", "calendarios", ["turma_id"])
    op.create_check_constraint("calendarios_periodo_check", "calendarios", "periodo is null or periodo in ('diurno','noturno')")
    op.add_column("calendario_excecoes", sa.Column("codigo", sa.String(10)))
    op.drop_constraint("calendario_excecoes_tipo_check", "calendario_excecoes", type_="check")
    op.create_check_constraint("calendario_excecoes_tipo_check", "calendario_excecoes",
                               "tipo in ('feriado','recesso','dia_letivo_extra','horario_especial','sem_aula','evento')")
    op.add_column("turmas", sa.Column("calendario_modo", sa.String(10), nullable=False, server_default="escola"))
    op.create_check_constraint("turmas_calendario_modo_check", "turmas", "calendario_modo in ('escola','proprio')")
    op.execute("""UPDATE turmas t SET calendario_modo = 'proprio' FROM calendarios c
                  WHERE t.calendario_id = c.id AND c.unidade_id IS DISTINCT FROM t.unidade_id""")


def downgrade():
    op.drop_constraint("turmas_calendario_modo_check", "turmas", type_="check")
    op.drop_column("turmas", "calendario_modo")
    op.drop_constraint("calendario_excecoes_tipo_check", "calendario_excecoes", type_="check")
    op.execute("UPDATE calendario_excecoes SET tipo = 'recesso' WHERE tipo = 'sem_aula'")
    op.execute("DELETE FROM calendario_excecoes WHERE tipo = 'evento'")
    op.create_check_constraint("calendario_excecoes_tipo_check", "calendario_excecoes",
                               "tipo in ('feriado','recesso','dia_letivo_extra','horario_especial')")
    op.drop_column("calendario_excecoes", "codigo")
    op.drop_constraint("calendarios_periodo_check", "calendarios", type_="check")
    op.drop_index("ix_calendarios_turma_id", "calendarios")
    op.drop_column("calendarios", "origem")
    op.drop_column("calendarios", "turma_id")
    op.drop_column("calendarios", "periodo")
