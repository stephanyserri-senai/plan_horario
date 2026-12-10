"""UC já realizada em outro módulo da turma.

Revision ID: 0031
Revises: 0030
Create Date: 2026-12-10

- turma_uc.modulo_realizado: módulo em que a UC já foi dada (turma que começou antes ou passou de módulo). Com ela, a
  oferta fica "concluida" e não é programada de novo. Coluna nova, nada é apagado.
"""
import sqlalchemy as sa
from alembic import op

revision = "0031"
down_revision = "0030"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("turma_uc", sa.Column("modulo_realizado", sa.SmallInteger))


def downgrade():
    op.drop_column("turma_uc", "modulo_realizado")
