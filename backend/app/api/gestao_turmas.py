"""Workflow de entrada de turmas (analista administrativo) e acompanhamento das turmas (orientação): calendário da
turma, conselhos de classe e demais ações."""
from __future__ import annotations

from datetime import date

from fastapi import APIRouter, Body, Depends, File, Form, UploadFile
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.db import get_db
from app.core.deps import Contexto, get_contexto
from app.core.errors import EntradaInvalida, NaoEncontrado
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


@router.post("/entradas-turma/simular")
def simular_entrada(d: dict = Body(...), ctx: Contexto = Depends(get_contexto), db: Session = Depends(get_db)):
    """Simula uma entrada (salva ou rascunho ainda não alinhado) sem gravar nada: {campos da entrada…, "cenario_id"?}."""
    from app.services import entradas_turma
    ctx.exigir_algum("entradas.gerenciar", "simulacao.executar")
    cid = d.get("cenario_id")
    return entradas_turma.simular(db, d, int(cid) if cid else None)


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
    t = _turma(db, ctx, tid)
    from app.services.calendario_planilha import resumo_da_turma
    return {**agenda_turma.calendario(db, tid, mes, cenario_id), "calendario": resumo_da_turma(db, t)}


@router.put("/turmas/{tid}/calendario-modo")
def modo_calendario_turma(tid: int, d: dict = Body(...), ctx: Contexto = Depends(get_contexto), db: Session = Depends(get_db)):
    """A turma segue o calendário da escola (turno dela) ou usa um calendário próprio."""
    from app.services import calendario_planilha
    ctx.exigir_algum("turmas.acompanhar", "cadastros.editar")
    _turma(db, ctx, tid)
    t = calendario_planilha.definir_modo(db, ctx, tid, d.get("modo"), d.get("calendario_id"))
    db.commit()
    return calendario_planilha.resumo_da_turma(db, t)


@router.get("/turmas-ofertas")
def turmas_com_ofertas(ctx: Contexto = Depends(get_contexto), db: Session = Depends(get_db)):
    """Lista das turmas na aba Ofertas (turma × UC), com o resumo das UCs de cada uma."""
    from app.services import ucs_realizadas
    ctx.exigir_algum("cadastros.ler", "turmas.acompanhar")
    return ucs_realizadas.resumo_turmas(db, ctx.unidades)


@router.get("/turmas/{tid}/ucs/{uc_id}/instrutores")
def instrutores_da_uc_na_turma(tid: int, uc_id: int, ctx: Contexto = Depends(get_contexto), db: Session = Depends(get_db)):
    """Instrutor preferido da oferta: só quem é da área da turma e marcou que dá a UC (competência sim ou em partes),
    no nível da turma e na unidade. UC transversal: qualquer instrutor da área. Só o nome (sem matrícula)."""
    from app.models import UnidadeCurricular
    from app.services.planejamento import area_da_turma, instrutores_elegiveis, nivel_da_turma
    from app.services.areas import recurso_atende
    ctx.exigir_algum("cadastros.ler", "turmas.acompanhar")
    t = _turma(db, ctx, tid)
    uc = db.get(UnidadeCurricular, uc_id)
    if uc is None:
        raise NaoEncontrado("UC não encontrada.")
    area = area_da_turma(db, t)
    lista = instrutores_elegiveis(db, uc, t.unidade_id, area_id=area, nivel=nivel_da_turma(db, t))
    if area and getattr(uc, "categoria", "tecnica") == "transversal":
        from app.models import Instrutor
        lista = [x for x in lista if recurso_atende(db, db.get(Instrutor, x["id"]), area)]
    return [{"id": x["id"], "nome": x["nome"], "parcial": x.get("nivel") == "parcial"} for x in sorted(lista, key=lambda x: x["nome"])]


@router.get("/turmas/{tid}/ucs-realizadas")
def ucs_realizadas_da_turma(tid: int, ctx: Contexto = Depends(get_contexto), db: Session = Depends(get_db)):
    """UCs da turma com a marca "já realizada em outro módulo" (regra UC_REALIZADA_MODULO)."""
    from app.services import ucs_realizadas
    ctx.exigir_algum("cadastros.ler", "turmas.acompanhar")
    return ucs_realizadas.listar(db, _turma(db, ctx, tid))


@router.put("/turmas/{tid}/ucs-realizadas")
def marcar_ucs_realizadas(tid: int, d: dict = Body(...), ctx: Contexto = Depends(get_contexto), db: Session = Depends(get_db)):
    """{"itens": [{"turma_uc_id", "realizada": bool, "modulo"?}]}: realizada = concluída no módulo, não é programada de novo."""
    from app.services import ucs_realizadas
    ctx.exigir("cadastros.editar")
    r = ucs_realizadas.marcar(db, ctx, _turma(db, ctx, tid), d.get("itens") or [])
    db.commit()
    return r


@router.post("/calendarios/importar")
async def importar_calendario(arquivo: UploadFile = File(...), unidade_id: int | None = Form(None), periodo: str | None = Form(None),
                              turma_id: int | None = Form(None), confirmar: bool = Form(False), nome: str | None = Form(None),
                              ctx: Contexto = Depends(get_contexto), db: Session = Depends(get_db)):
    """Calendário escolar pela planilha (F-OP-037): prévia e, com confirmar, gravação — da unidade (por turno) ou de uma turma."""
    from app.services import calendario_planilha
    if turma_id:
        ctx.exigir_algum("turmas.acompanhar", "cadastros.editar")
    else:
        ctx.exigir("cadastros.editar")
    conteudo = await arquivo.read()
    if len(conteudo) > 10 * 1024 * 1024:
        raise EntradaInvalida("Arquivo grande demais (até 10 MB).")
    r = calendario_planilha.importar(db, ctx, conteudo, arquivo.filename, unidade_id, periodo, turma_id, confirmar, nome)
    if r["gravado"]:
        db.commit()
    else:
        db.rollback()
    return r


@router.get("/calendarios/escola")
def calendarios_escola(ctx: Contexto = Depends(get_contexto), db: Session = Depends(get_db)):
    """Calendários das unidades (por turno) com o total de dias letivos e de marcações."""
    from sqlalchemy import func
    from app.models import Calendario, CalendarioExcecao, Unidade
    ctx.exigir_algum("cadastros.ler", "turmas.acompanhar")
    q = select(Calendario).where(Calendario.ativo.is_(True), Calendario.turma_id.is_(None)).order_by(Calendario.data_inicio.desc())
    if ctx.unidades is not None:
        q = q.where(Calendario.unidade_id.in_(ctx.unidades))
    marc = dict(db.execute(select(CalendarioExcecao.calendario_id, func.count()).group_by(CalendarioExcecao.calendario_id)).all())
    un = {u.id: u.nome for u in db.scalars(select(Unidade))}
    return [{"id": c.id, "nome": c.nome, "unidade_id": c.unidade_id, "unidade": un.get(c.unidade_id), "periodo": c.periodo,
             "data_inicio": c.data_inicio.isoformat(), "data_fim": c.data_fim.isoformat(), "origem": c.origem, "marcacoes": marc.get(c.id, 0)}
            for c in db.scalars(q)]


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
