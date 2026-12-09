"""Workflow de entrada de turmas (aba "Workflow de entradas" de Relatórios).

Uma demanda de turma (empresa, SEDU, edital, comercial…) é registrada e acompanhada pelo analista administrativo:
solicitada → em análise → aguardando confirmação → CONFIRMADA (vira turma e entra no ciclo de programação) — ou
cancelada, com motivo. Antes da confirmação nada vai para o gerador de horários. Para ficar "aguardando confirmação" a
entrada precisa de curso (e versão, quando o curso tem mais de um público), unidade, turno, alunos, início e término.
"""
from __future__ import annotations

from datetime import date, datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.errors import ConflitoValidacao, EntradaInvalida, NaoEncontrado
from app.models import Curso, EntradaTurma, MatrizCurricular, Turma, Turno, Unidade
from app.services import auditoria

ETAPAS = [("solicitada", "Solicitada"), ("em_analise", "Em análise"), ("aguardando_confirmacao", "Aguardando confirmação"),
          ("confirmada", "Confirmada (em programação)"), ("cancelada", "Cancelada")]
ROTULO = dict(ETAPAS)
SEGUINTE = {"solicitada": ["em_analise", "cancelada"], "em_analise": ["aguardando_confirmacao", "solicitada", "cancelada"],
            "aguardando_confirmacao": ["confirmada", "em_analise", "cancelada"], "confirmada": [], "cancelada": ["solicitada"]}
ORIGENS = ["Empresa", "SEDU", "Edital / programa", "Comercial (pagante)", "SESI", "Interna", "Outra"]
CAMPOS = ("titulo", "origem", "cliente", "curso_id", "matriz_id", "tipo_oferta", "numero_turma", "unidade_id", "turno_id", "qtd_alunos",
          "data_inicio", "data_fim", "dias_possiveis", "prioridade", "observacoes", "responsavel_id")


def pendencias(db: Session, e: EntradaTurma) -> list[str]:
    """O que falta para confirmar a turma (checklist)."""
    falta = []
    if not e.curso_id:
        falta.append("curso")
    else:
        publicos = {(m.tipo_oferta or "") for m in db.scalars(select(MatrizCurricular).where(
            MatrizCurricular.curso_id == e.curso_id, MatrizCurricular.ativo.is_(True), MatrizCurricular.situacao != "encerrada"))}
        if not publicos:
            falta.append("versão da matriz do curso (o curso não tem versão em uso)")
        elif len(publicos) > 1 and "" not in publicos and not e.matriz_id:
            falta.append("versão / público do curso")
        from app.api.registro import ofertas_do_curso
        c = db.get(Curso, e.curso_id)
        permitidas = ofertas_do_curso(c.tipo if c else None)
        if not e.tipo_oferta:
            falta.append("tipo de oferta")
        elif permitidas and e.tipo_oferta not in permitidas:
            falta.append(f"tipo de oferta compatível com o curso ({', '.join(permitidas)})")
    for campo, rot in (("unidade_id", "unidade"), ("turno_id", "turno"), ("qtd_alunos", "quantidade de alunos"),
                       ("data_inicio", "início"), ("data_fim", "término"), ("numero_turma", "número da turma")):
        if not getattr(e, campo):
            falta.append(rot)
    if e.data_inicio and e.data_fim and e.data_fim < e.data_inicio:
        falta.append("término depois do início")
    return falta


def serializar(db: Session, e: EntradaTurma) -> dict:
    c = db.get(Curso, e.curso_id) if e.curso_id else None
    m = db.get(MatrizCurricular, e.matriz_id) if e.matriz_id else None
    u = db.get(Unidade, e.unidade_id) if e.unidade_id else None
    t = db.get(Turno, e.turno_id) if e.turno_id else None
    tu = db.get(Turma, e.turma_id) if e.turma_id else None
    pend = pendencias(db, e)
    return {"id": e.id, "titulo": e.titulo, "origem": e.origem, "cliente": e.cliente, "curso_id": e.curso_id,
            "curso": f"{c.codigo} — {c.nome}" if c else None, "matriz_id": e.matriz_id,
            "versao": f"{m.tipo_oferta or 'todos'} · v{m.versao}" if m else None, "tipo_oferta": e.tipo_oferta,
            "numero_turma": e.numero_turma, "unidade_id": e.unidade_id, "unidade": u.nome if u else None, "turno_id": e.turno_id,
            "turno": t.nome if t else None, "qtd_alunos": e.qtd_alunos, "data_inicio": e.data_inicio.isoformat() if e.data_inicio else None,
            "data_fim": e.data_fim.isoformat() if e.data_fim else None, "dias_possiveis": e.dias_possiveis or [0, 1, 2, 3, 4],
            "prioridade": e.prioridade, "status": e.status, "status_rotulo": ROTULO.get(e.status, e.status),
            "proximos": SEGUINTE.get(e.status, []), "observacoes": e.observacoes, "motivo_cancelamento": e.motivo_cancelamento,
            "historico": e.historico or [], "turma_id": e.turma_id, "turma": tu.codigo if tu else None,
            "pendencias": pend, "pode_confirmar": not pend and e.status == "aguardando_confirmacao",
            "criado_em": e.criado_em.isoformat() if e.criado_em else None, "atualizado_em": e.atualizado_em.isoformat() if e.atualizado_em else None}


def _preencher(e: EntradaTurma, d: dict):
    for k in CAMPOS:
        if k not in d:
            continue
        v = d[k]
        if v == "":
            v = None
        if k in ("data_inicio", "data_fim") and v is not None:
            try:
                v = date.fromisoformat(str(v)[:10])
            except ValueError:
                raise EntradaInvalida("Data inválida.")
        if k in ("curso_id", "matriz_id", "unidade_id", "turno_id", "qtd_alunos", "prioridade", "responsavel_id") and v is not None:
            v = int(v)
        if k == "tipo_oferta" and v:
            v = str(v).strip().upper()[:10]
        if k == "dias_possiveis" and v is not None:
            v = sorted({int(x) for x in v})
        setattr(e, k, v)
    if not (e.titulo or "").strip():
        raise EntradaInvalida("Dê um título à demanda (ex.: Eletricista para a empresa X, SEDU 2027).")


def _historico(e: EntradaTurma, ctx, de, para, nota=None):
    h = list(e.historico or [])
    h.append({"em": datetime.now().isoformat(timespec="minutes"), "por": getattr(getattr(ctx, "usuario", None), "nome", None),
              "de": de, "para": para, "nota": nota})
    e.historico = h


def criar(db: Session, ctx, d: dict) -> EntradaTurma:
    e = EntradaTurma(status="solicitada", criado_por_id=getattr(ctx, "id", None), prioridade=3)
    _preencher(e, d)
    _historico(e, ctx, None, "solicitada", "demanda registrada")
    db.add(e)
    db.flush()
    auditoria.registrar(db, ctx, "entrada_turma.criar", "entradas_turma", e.id, depois=auditoria.snapshot(e))
    return e


def _obter(db, eid) -> EntradaTurma:
    e = db.get(EntradaTurma, eid)
    if e is None:
        raise NaoEncontrado("Entrada não encontrada.")
    return e


def alterar(db: Session, ctx, eid: int, d: dict) -> EntradaTurma:
    e = _obter(db, eid)
    if e.status in ("confirmada",):
        raise ConflitoValidacao("A turma já foi confirmada: altere-a no cadastro de turmas.")
    antes = auditoria.snapshot(e)
    _preencher(e, d)
    db.flush()
    auditoria.registrar(db, ctx, "entrada_turma.alterar", "entradas_turma", e.id, antes=antes, depois=auditoria.snapshot(e))
    return e


def mover(db: Session, ctx, eid: int, para: str, nota: str | None = None) -> EntradaTurma:
    """Muda a etapa. CONFIRMAR cria a turma (com as UCs da versão) e a põe no ciclo de programação."""
    e = _obter(db, eid)
    if para not in SEGUINTE.get(e.status, []):
        raise ConflitoValidacao(f"De '{ROTULO[e.status]}' não dá para ir para '{ROTULO.get(para, para)}'.")
    nota = (nota or "").strip() or None
    if para == "cancelada" and not nota:
        raise EntradaInvalida("Diga o motivo do cancelamento.")
    if para in ("aguardando_confirmacao", "confirmada"):
        pend = pendencias(db, e)
        if pend:
            raise ConflitoValidacao("Falta definir: " + ", ".join(pend) + ".")
    de = e.status
    if para == "confirmada":
        e.turma_id = _criar_turma(db, ctx, e)
    e.status = para
    if para == "cancelada":
        e.motivo_cancelamento = nota
    _historico(e, ctx, de, para, nota)
    db.flush()
    auditoria.registrar(db, ctx, f"entrada_turma.{para}", "entradas_turma", e.id, depois={"de": de, "para": para, "nota": nota})
    return e


def _criar_turma(db: Session, ctx, e: EntradaTurma) -> int:
    from app.api.cadastros import criar as criar_cadastro
    dados = {"curso_id": e.curso_id, "matriz_id": e.matriz_id, "_tipo_oferta": e.tipo_oferta, "_numero": e.numero_turma,
             "unidade_id": e.unidade_id, "turno_id": e.turno_id, "qtd_alunos": e.qtd_alunos, "data_inicio": e.data_inicio.isoformat(),
             "data_fim": e.data_fim.isoformat(), "dias_possiveis": e.dias_possiveis or [0, 1, 2, 3, 4], "prioridade": e.prioridade,
             "situacao": "planejada"}
    import copy
    ctx_t = copy.copy(ctx)  # quem conduz o workflow cria a turma confirmada, mesmo sem editar cadastros
    ctx_t.acoes = set(ctx.acoes) | {"cadastros.editar"}
    r = criar_cadastro("turmas", {k: v for k, v in dados.items() if v is not None}, db=db, ctx=ctx_t)
    return int(r["id"])


def listar(db: Session, unidades=None) -> dict:
    itens = [serializar(db, e) for e in db.scalars(select(EntradaTurma).order_by(EntradaTurma.prioridade, EntradaTurma.data_inicio.nulls_last(),
                                                                                 EntradaTurma.id))
             if unidades is None or e.unidade_id is None or e.unidade_id in unidades]
    return {"etapas": [{"valor": k, "rotulo": v, "total": sum(1 for i in itens if i["status"] == k)} for k, v in ETAPAS],
            "itens": itens, "origens": ORIGENS, "tipos_oferta": _tipos_oferta()}


def _tipos_oferta():
    from app.api.registro import TIPOS_OFERTA
    return TIPOS_OFERTA


def simular(db: Session, d: dict, cenario_id: int | None = None) -> dict:
    """Simula a entrada (salva ou só um rascunho, ainda não alinhada): soma a demanda da turma à capacidade do cenário
    (verificação rápida do simulador, sem gravar nada) e diz se cabe, com instrutores e ambientes por UC.
    O que não foi definido ainda recebe um valor provisório, informado em `supostos`."""
    from app.api.cadastros import _matriz_padrao
    from app.models import CenarioPlanejamento
    from app.services import simulador
    e = EntradaTurma()
    _preencher(e, {**d, "titulo": d.get("titulo") or "Simulação"})
    if not e.curso_id:
        raise EntradaInvalida("Escolha o curso para simular.")
    if not e.unidade_id:
        raise EntradaInvalida("Escolha a unidade para simular.")
    supostos = []
    m = db.get(MatrizCurricular, e.matriz_id) if e.matriz_id else _matriz_padrao(db, e.curso_id, e.tipo_oferta)
    if m is None:
        raise EntradaInvalida("O curso não tem versão da matriz para simular.")
    if not e.matriz_id:
        supostos.append(f"versão {m.tipo_oferta or 'todos os públicos'} · v{m.versao} (a padrão do curso)")
    d0 = e.data_inicio
    if not d0:
        d0 = date.today()
        supostos.append(f"início em {d0.strftime('%d/%m/%Y')}")
    d1 = e.data_fim
    if not d1 or d1 < d0:
        from datetime import timedelta
        d1 = d0 + timedelta(days=180)
        supostos.append(f"término em {d1.strftime('%d/%m/%Y')} (6 meses)")
    alunos = e.qtd_alunos or 30
    if not e.qtd_alunos:
        supostos.append("30 alunos")
    if not e.turno_id:
        supostos.append("qualquer turno")
    if cenario_id is None or db.get(CenarioPlanejamento, cenario_id) is None:
        cens = db.scalars(select(CenarioPlanejamento).where(CenarioPlanejamento.tipo == "planejamento")
                          .order_by(CenarioPlanejamento.id.desc())).all()

        def nota(c):  # o semestre que contém o início, de preferência publicado
            cobre = bool(c.periodo_inicio and c.periodo_fim and c.periodo_inicio <= d0 <= c.periodo_fim)
            return (cobre, c.estado == "publicado", c.id)
        cen = max(cens, key=nota, default=None)
        if cen is None:
            raise EntradaInvalida("Não há cenário de planejamento para comparar.")
        cenario_id = cen.id
    p = {"curso_id": e.curso_id, "matriz_id": m.id, "unidade_id": e.unidade_id, "turno_id": e.turno_id, "quantidade_turmas": 1,
         "alunos_por_turma": alunos, "data_inicio": d0.isoformat(), "data_fim": d1.isoformat(), "num_grupos": 1, "ucs_sequenciais": True,
         "dias_semana": e.dias_possiveis or [0, 1, 2, 3, 4]}
    r = simulador.simular_agregada(db, p, cenario_id)
    sem = [c["uc"] for c in r["compatibilidade_por_uc"] if not c["instrutores_habilitados"]]
    sem_amb = [c["uc"] for c in r["compatibilidade_por_uc"] if not c["ambientes_compativeis"]]
    return {**r, "cenario_id": cenario_id, "parametros": p, "supostos": supostos, "versao": f"{m.tipo_oferta or 'todos'} · v{m.versao}",
            "ucs_sem_instrutor": sem, "ucs_sem_ambiente": sem_amb}
