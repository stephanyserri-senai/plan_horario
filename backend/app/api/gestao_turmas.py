"""Workflow de entrada de turmas (analista administrativo) e acompanhamento das turmas (orientação): calendário da
turma, conselhos de classe e demais ações."""
from __future__ import annotations

from datetime import date

from fastapi import APIRouter, Body, Depends
from sqlalchemy.orm import Session

from app.core.db import get_db
from app.core.deps import Contexto, get_contexto
from app.core.errors import NaoEncontrado
from app.models import AgendaTurma, Turma

router = APIRouter(prefix="/api")


# ----------------------------------------------------------------------------- workflow de entrada de turmas
@router.get("/entradas-turma")
def listar_entradas(ctx: Contexto = Depends(get_contexto), db: Session = Depends(get_db)):
    from app.services import entradas_turma
    ctx.exigir_algum("entradas.gerenciar", "cadastros.ler")
    return entradas_turma.listar(db, ctx.unidades)


@router.post("/entradas-turma")
def criar_entrada(d: dict = Body(...), ctx: Contexto = Depends(get_contexto), db: Session = Depends(get_db)):
    from app.services import entradas_turma
    ctx.exigir("entradas.gerenciar")
    e = entradas_turma.criar(db, ctx, d)
    db.commit()
    return entradas_turma.serializar(db, e)


@router.put("/entradas-turma/{eid}")
def alterar_entrada(eid: int, d: dict = Body(...), ctx: Contexto = Depends(get_contexto), db: Session = Depends(get_db)):
    from app.services import entradas_turma
    ctx.exigir("entradas.gerenciar")
    e = entradas_turma.alterar(db, ctx, eid, d)
    db.commit()
    return entradas_turma.serializar(db, e)


@router.post("/entradas-turma/{eid}/etapa")
def mover_entrada(eid: int, d: dict = Body(...), ctx: Contexto = Depends(get_contexto), db: Session = Depends(get_db)):
    """{"para": "em_analise" | "aguardando_confirmacao" | "confirmada" | "cancelada" | "solicitada", "nota"?}.
    Confirmar cria a turma e a põe no ciclo de programação."""
    from app.services import entradas_turma
    ctx.exigir("entradas.gerenciar")
    e = entradas_turma.mover(db, ctx, eid, d.get("para") or "", d.get("nota"))
    db.commit()
    return entradas_turma.serializar(db, e)


# ----------------------------------------------------------------------------- calendário da turma e ações da orientação
def _turma(db, ctx, tid) -> Turma:
    t = db.get(Turma, tid)
    if t is None:
        raise NaoEncontrado("Turma não encontrada.")
    ctx.exigir_unidade(t.unidade_id)
    return t


@router.get("/turmas/{tid}/calendario")
def calendario_turma(tid: int, mes: str | None = None, cenario_id: int | None = None, ctx: Contexto = Depends(get_contexto),
                     db: Session = Depends(get_db)):
    from app.services import agenda_turma
    ctx.exigir_algum("cadastros.ler", "turmas.acompanhar")
    _turma(db, ctx, tid)
    return agenda_turma.calendario(db, tid, mes, cenario_id)


@router.post("/turmas/{tid}/agenda")
def criar_agenda(tid: int, d: dict = Body(...), ctx: Contexto = Depends(get_contexto), db: Session = Depends(get_db)):
    from app.services import agenda_turma
    ctx.exigir_algum("turmas.acompanhar", "cadastros.editar")
    _turma(db, ctx, tid)
    a = agenda_turma.criar(db, ctx, tid, d)
    db.commit()
    return agenda_turma.serializar(a)


@router.put("/agenda-turma/{aid}")
def alterar_agenda(aid: int, d: dict = Body(...), ctx: Contexto = Depends(get_contexto), db: Session = Depends(get_db)):
    from app.services import agenda_turma
    ctx.exigir_algum("turmas.acompanhar", "cadastros.editar")
    a = db.get(AgendaTurma, aid)
    if a is None:
        raise NaoEncontrado("Registro não encontrado.")
    _turma(db, ctx, a.turma_id)
    a = agenda_turma.alterar(db, ctx, aid, d)
    db.commit()
    return agenda_turma.serializar(a)


@router.delete("/agenda-turma/{aid}")
def apagar_agenda(aid: int, ctx: Contexto = Depends(get_contexto), db: Session = Depends(get_db)):
    from app.services import agenda_turma
    ctx.exigir_algum("turmas.acompanhar", "cadastros.editar")
    a = db.get(AgendaTurma, aid)
    if a is None:
        raise NaoEncontrado("Registro não encontrado.")
    _turma(db, ctx, a.turma_id)
    agenda_turma.apagar(db, ctx, aid)
    db.commit()
    return {"ok": True}


@router.get("/orientacao/acoes")
def acoes_orientacao(de: date | None = None, ate: date | None = None, tipo: str | None = None, ctx: Contexto = Depends(get_contexto),
                     db: Session = Depends(get_db)):
    from app.services import agenda_turma
    ctx.exigir_algum("turmas.acompanhar", "cadastros.ler")
    return {"itens": agenda_turma.acoes(db, ctx.unidades, de, ate, tipo),
            "tipos": [{"valor": k, "rotulo": v} for k, v in agenda_turma.TIPOS.items()]}
