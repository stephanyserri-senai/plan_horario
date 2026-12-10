"""UCs já realizadas em outro módulo da turma (regra UC_REALIZADA_MODULO).

Turma que começou antes do sistema (ou que passou de módulo) já cursou parte da matriz: essas UCs ficam marcadas como
realizadas — situação "concluida" e `turma_uc.modulo_realizado` = módulo em que foram dadas — e saem do planejamento
(gerador, validação, riscos e "Precisa de atenção" ignoram oferta concluída; a carga conta como cumprida).

- Manual: `marcar` (tela da turma, "UCs já realizadas").
- Automático: `marcar_dadas_antes` na virada do módulo (`modulos.avancar`): a UC cuja carga presencial foi toda dada
  antes do novo semestre (aulas não canceladas do horário publicado — o do semestre que termina — + CH já realizada) é marcada com o módulo que terminou.
"""
from __future__ import annotations

from datetime import date

from sqlalchemy import case, func, select
from sqlalchemy.orm import Session

from app.core.errors import EntradaInvalida, NaoEncontrado
from app.models import Alocacao, CenarioPlanejamento, Turma, TurmaUC, UnidadeCurricular
from app.services import auditoria
from app.services.carga_uc import ch_presencial


def listar(db: Session, turma: Turma) -> dict:
    linhas = db.execute(select(TurmaUC, UnidadeCurricular).join(UnidadeCurricular, UnidadeCurricular.id == TurmaUC.uc_id)
                        .where(TurmaUC.turma_id == turma.id, TurmaUC.ativo.is_(True))
                        .order_by(UnidadeCurricular.codigo)).all()
    futuras = _aulas_futuras(db, [t.id for t, _ in linhas])
    return {
        "turma_id": turma.id, "turma": turma.codigo, "modulos": turma.modulos, "modulo_atual": turma.modulo_atual,
        "ucs": [{"turma_uc_id": t.id, "codigo": u.codigo, "nome": u.nome, "carga_h": ch_presencial(u), "situacao": t.situacao,
                 "realizada": t.situacao == "concluida", "modulo_realizado": t.modulo_realizado, "aulas_futuras": futuras.get(t.id, 0)}
                for t, u in linhas],
    }


def _aulas_futuras(db: Session, tuc_ids: list[int]) -> dict[int, int]:
    """Aulas programadas daqui em diante (em semestres não arquivados) — ficam na grade até alguém tirá-las."""
    if not tuc_ids:
        return {}
    return dict(db.execute(
        select(Alocacao.turma_uc_id, func.count()).join(CenarioPlanejamento, CenarioPlanejamento.id == Alocacao.cenario_id)
        .where(Alocacao.turma_uc_id.in_(tuc_ids), Alocacao.status == "programada", Alocacao.data >= date.today(),
               CenarioPlanejamento.estado != "arquivado", CenarioPlanejamento.tipo != "simulacao")
        .group_by(Alocacao.turma_uc_id)).all())


def marcar(db: Session, ctx, turma: Turma, itens: list[dict]) -> dict:
    """itens: [{turma_uc_id, realizada: bool, modulo?: int}]. Marcar = concluída no módulo indicado (padrão: o anterior ao atual);
    desmarcar = volta a "ofertada" e entra de novo no planejamento."""
    tucs = {t.id: t for t in db.scalars(select(TurmaUC).where(TurmaUC.turma_id == turma.id))}
    mudou = 0
    for it in itens or []:
        t = tucs.get(int(it.get("turma_uc_id") or 0))
        if t is None:
            raise NaoEncontrado("UC não pertence a esta turma.")
        antes = {"situacao": t.situacao, "modulo_realizado": t.modulo_realizado}
        if it.get("realizada"):
            modulo = it.get("modulo")
            modulo = int(modulo) if modulo not in (None, "") else (max((turma.modulo_atual or 1) - 1, 1) if turma.modulos else None)
            if modulo is not None and (modulo < 1 or (turma.modulos and modulo > turma.modulos)):
                raise EntradaInvalida(f"Módulo {modulo} não existe nesta turma (1 a {turma.modulos or 1}).")
            t.situacao, t.modulo_realizado = "concluida", modulo
        else:
            if t.situacao != "concluida":
                continue
            t.situacao, t.modulo_realizado = "ofertada", None
        if antes != {"situacao": t.situacao, "modulo_realizado": t.modulo_realizado}:
            mudou += 1
            auditoria.registrar(db, ctx, "turma_uc.realizada_em_modulo", "turma_uc", t.id, antes=antes,
                                depois={"situacao": t.situacao, "modulo_realizado": t.modulo_realizado})
    db.flush()
    r = listar(db, turma)
    r["alteradas"] = mudou
    return r


def marcar_dadas_antes(db: Session, ctx, turma: Turma, inicio: date, modulo: int | None) -> list[str]:
    """Na virada do módulo: marca como realizadas (no módulo que terminou) as UCs cuja carga presencial foi toda dada antes
    de `inicio`. Conta as aulas não canceladas dos horários publicados e a CH já realizada registrada na oferta."""
    tucs = db.execute(select(TurmaUC, UnidadeCurricular).join(UnidadeCurricular, UnidadeCurricular.id == TurmaUC.uc_id)
                      .where(TurmaUC.turma_id == turma.id, TurmaUC.ativo.is_(True),
                             TurmaUC.situacao.notin_(["concluida", "cancelada"]))).all()
    if not tucs:
        return []
    minutos = dict(db.execute(
        select(Alocacao.turma_uc_id, func.sum(Alocacao.minutos_aula)).join(CenarioPlanejamento, CenarioPlanejamento.id == Alocacao.cenario_id)
        .where(Alocacao.turma_uc_id.in_([t.id for t, _ in tucs]), Alocacao.status != "cancelada", Alocacao.data < inicio,
               CenarioPlanejamento.estado == "publicado", CenarioPlanejamento.tipo == "planejamento")
        .group_by(Alocacao.turma_uc_id)).all())
    feitas = []
    for t, uc in tucs:
        carga = ch_presencial(uc)
        dada = (minutos.get(t.id) or 0) / 60 + float(t.ch_realizada or 0)
        if carga > 0 and dada >= carga - 0.01:
            auditoria.registrar(db, ctx, "turma_uc.realizada_em_modulo", "turma_uc", t.id,
                                antes={"situacao": t.situacao, "modulo_realizado": t.modulo_realizado},
                                depois={"situacao": "concluida", "modulo_realizado": modulo, "automatico": True})
            t.situacao, t.modulo_realizado = "concluida", modulo
            feitas.append(uc.codigo)
    db.flush()
    return feitas


def resumo_turmas(db: Session, unidades=None) -> list[dict]:
    """Aba Ofertas: as turmas com quantas UCs têm, quantas já concluídas (e quantas em outro módulo) — uma consulta só."""
    conta = lambda cond: func.coalesce(func.sum(case((cond, 1), else_=0)), 0)  # noqa: E731
    q = (select(Turma.id, Turma.codigo, Turma.nome, Turma.modulos, Turma.modulo_atual, Turma.data_inicio, Turma.data_fim,
                func.count(TurmaUC.id), conta(TurmaUC.situacao == "concluida"), conta(TurmaUC.modulo_realizado.isnot(None)),
                conta(TurmaUC.situacao == "cancelada"))
         .outerjoin(TurmaUC, (TurmaUC.turma_id == Turma.id) & TurmaUC.ativo.is_(True))
         .where(Turma.ativo.is_(True), Turma.simulacao_id.is_(None), Turma.situacao != "cancelada")
         .group_by(Turma.id).order_by(Turma.codigo))
    if unidades is not None:
        q = q.where(Turma.unidade_id.in_(unidades))
    return [{"id": i, "codigo": c, "nome": n, "modulos": mods, "modulo_atual": mat, "data_inicio": di.isoformat() if di else None,
             "data_fim": df.isoformat() if df else None, "ucs": int(tot), "concluidas": int(conc), "em_outro_modulo": int(outro),
             "canceladas": int(canc), "a_cursar": int(tot) - int(conc) - int(canc)}
            for i, c, n, mods, mat, di, df, tot, conc, outro, canc in db.execute(q)]
