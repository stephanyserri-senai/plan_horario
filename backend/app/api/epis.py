"""EPIs: lista do curso (cadastro) e controle por turma (comprado/separado, entregue, prazo)."""
from __future__ import annotations

from fastapi import APIRouter, Body, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.db import get_db
from app.core.deps import Contexto, get_contexto
from app.core.errors import NaoEncontrado
from app.models import Curso, EpiCurso, EpiTurma, Turma
from app.services import epis

router = APIRouter(prefix="/api", tags=["EPIs"])


def _curso(db: Session, ctx: Contexto, curso_id: int) -> Curso:
    c = db.get(Curso, curso_id)
    if c is None or (ctx.unidades is not None and c.unidade_id is not None and c.unidade_id not in ctx.unidades):
        raise NaoEncontrado("Curso não encontrado.")
    return c


@router.get("/cursos/{curso_id}/epis")
def epis_do_curso(curso_id: int, db: Session = Depends(get_db), ctx: Contexto = Depends(get_contexto)):
    ctx.exigir("cadastros.ler")
    _curso(db, ctx, curso_id)
    return [epis.ser_curso(e) for e in db.scalars(select(EpiCurso).where(EpiCurso.curso_id == curso_id, EpiCurso.ativo.is_(True)).order_by(EpiCurso.nome))]


@router.post("/cursos/{curso_id}/epis")
def incluir_epi(curso_id: int, dados: dict = Body(...), db: Session = Depends(get_db), ctx: Contexto = Depends(get_contexto)):
    ctx.exigir("cadastros.editar")
    _curso(db, ctx, curso_id)
    e = epis.criar_epi_curso(db, ctx, curso_id, dados)
    db.commit()
    return epis.ser_curso(e)


@router.get("/cursos/{curso_id}/epi-config")
def config_epi(curso_id: int, db: Session = Depends(get_db), ctx: Contexto = Depends(get_contexto)):
    ctx.exigir("cadastros.ler")
    return {"dispensa_epi": _curso(db, ctx, curso_id).dispensa_epi}


@router.put("/cursos/{curso_id}/epi-config")
def definir_config_epi(curso_id: int, dados: dict = Body(...), db: Session = Depends(get_db), ctx: Contexto = Depends(get_contexto)):
    """{"dispensa_epi": true} marca que o curso não precisa de EPI (só com a lista vazia)."""
    ctx.exigir("cadastros.editar")
    _curso(db, ctx, curso_id)
    c = epis.definir_dispensa(db, ctx, curso_id, bool(dados.get("dispensa_epi")))
    db.commit()
    return {"dispensa_epi": c.dispensa_epi}


@router.post("/cursos/{curso_id}/epis/lista")
def incluir_lista(curso_id: int, dados: dict = Body(...), db: Session = Depends(get_db), ctx: Contexto = Depends(get_contexto)):
    """Vários EPIs de uma vez: um por linha ("nome" ou "nome; quantidade por aluno; dias de antecedência")."""
    ctx.exigir("cadastros.editar")
    _curso(db, ctx, curso_id)
    r = epis.importar_lista(db, ctx, curso_id, dados.get("texto") or "", int(dados.get("antecedencia_dias") or 15))
    db.commit()
    return r


@router.get("/epis-cursos")
def cursos_e_listas(db: Session = Depends(get_db), ctx: Contexto = Depends(get_contexto)):
    ctx.exigir("cadastros.ler")
    return epis.resumo_cursos(db, ctx.unidades)


@router.put("/epis-curso/{eid}")
def alterar_epi(eid: int, dados: dict = Body(...), db: Session = Depends(get_db), ctx: Contexto = Depends(get_contexto)):
    ctx.exigir("cadastros.editar")
    e = db.get(EpiCurso, eid)
    if e is None:
        raise NaoEncontrado("EPI não encontrado.")
    _curso(db, ctx, e.curso_id)
    e = epis.alterar_epi_curso(db, ctx, eid, dados)
    db.commit()
    return epis.ser_curso(e)


@router.get("/epis-turmas")
def controle(turma_id: int | None = None, curso_id: int | None = None, situacao: str | None = None,
             db: Session = Depends(get_db), ctx: Contexto = Depends(get_contexto)):
    ctx.exigir("cadastros.ler")
    return epis.listar(db, ctx.unidades, turma_id=turma_id, curso_id=curso_id, situacao_filtro=situacao)


def _turma(db: Session, ctx: Contexto, turma_id) -> Turma:
    t = db.get(Turma, int(turma_id)) if turma_id else None
    if t is None or t.simulacao_id is not None or (ctx.unidades is not None and t.unidade_id not in ctx.unidades):
        raise NaoEncontrado("Turma não encontrada.")
    return t


@router.post("/epis-turmas")
def incluir_na_turma(dados: dict = Body(...), db: Session = Depends(get_db), ctx: Contexto = Depends(get_contexto)):
    """Inclusão manual de um EPI numa turma (além dos que vêm do curso)."""
    ctx.exigir_algum("cadastros.editar", "turmas.acompanhar")
    t = _turma(db, ctx, dados.get("turma_id"))
    e = epis.incluir_avulso(db, ctx, t, dados)
    db.commit()
    return next((i for i in epis.listar(db, ctx.unidades, turma_id=t.id)["itens"] if i["id"] == e.id), None)


@router.delete("/epis-turmas/{eid}")
def excluir_da_turma(eid: int, db: Session = Depends(get_db), ctx: Contexto = Depends(get_contexto)):
    ctx.exigir_algum("cadastros.editar", "turmas.acompanhar")
    e = db.get(EpiTurma, eid)
    if e is None:
        raise NaoEncontrado("EPI da turma não encontrado.")
    _turma(db, ctx, e.turma_id)
    epis.excluir(db, ctx, eid)
    db.commit()
    return {"ok": True}


@router.put("/epis-turmas/{eid}")
def marcar(eid: int, dados: dict = Body(...), db: Session = Depends(get_db), ctx: Contexto = Depends(get_contexto)):
    ctx.exigir_algum("cadastros.editar", "turmas.acompanhar")
    e = db.get(EpiTurma, eid)
    t = db.get(Turma, e.turma_id) if e else None
    if t is None or (ctx.unidades is not None and t.unidade_id not in ctx.unidades):
        raise NaoEncontrado("EPI da turma não encontrado.")
    epis.marcar(db, ctx, eid, dados)
    db.commit()
    return next((i for i in epis.listar(db, ctx.unidades, turma_id=t.id)["itens"] if i["id"] == eid), None)
