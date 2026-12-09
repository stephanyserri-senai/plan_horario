"""Calendário da turma e ações da orientação.

Cada turma tem o seu calendário: o da unidade (feriados, recessos) MAIS as entradas próprias — dia sem aula, aula extra
(reposição em dia que não seria letivo), conselho de classe, reunião de pais, avaliação, visita técnica, entrega de EPI,
evento. Entrada que `suspende_aula` vira um bloqueio da turma no dia (ou só no horário informado): o gerador e a validação
central não põem aula ali. `aula_extra` torna o dia letivo para a turma. A orientação registra o resultado das ações
(realizada, encaminhamentos — ex.: decisões do conselho de classe).
"""
from __future__ import annotations

from datetime import date, datetime, time, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.errors import EntradaInvalida, NaoEncontrado
from app.models import AgendaTurma, Alocacao, Bloqueio, CalendarioExcecao, Turma
from app.services import auditoria

TIPOS = {"sem_aula": "Sem aula", "aula_extra": "Aula extra / reposição", "conselho_classe": "Conselho de classe",
         "reuniao_pais": "Reunião de pais/responsáveis", "avaliacao": "Avaliação", "visita_tecnica": "Visita técnica",
         "entrega_epi": "Entrega de EPI", "evento": "Evento", "outro": "Outro"}
STATUS = {"planejada": "Planejada", "realizada": "Realizada", "cancelada": "Cancelada"}
MARCA = "[agenda da turma #{}]"


def _hora(v):
    if v in (None, ""):
        return None
    try:
        return v if isinstance(v, time) else time.fromisoformat(str(v)[:5])
    except ValueError:
        raise EntradaInvalida("Horário inválido: use HH:MM.")


def serializar(a: AgendaTurma) -> dict:
    return {"id": a.id, "turma_id": a.turma_id, "data": a.data.isoformat(), "tipo": a.tipo, "tipo_rotulo": TIPOS.get(a.tipo, a.tipo),
            "titulo": a.titulo, "descricao": a.descricao, "hora_inicio": a.hora_inicio.strftime("%H:%M") if a.hora_inicio else None,
            "hora_fim": a.hora_fim.strftime("%H:%M") if a.hora_fim else None, "suspende_aula": a.suspende_aula, "status": a.status,
            "status_rotulo": STATUS.get(a.status, a.status), "encaminhamentos": a.encaminhamentos}


def _sincronizar_bloqueio(db: Session, a: AgendaTurma):
    """Entrada que suspende aula = bloqueio da turma (dia inteiro ou só o horário); cancelada/sem suspensão = sem bloqueio."""
    marca = MARCA.format(a.id)
    for b in db.scalars(select(Bloqueio).where(Bloqueio.alvo_tipo == "turma", Bloqueio.alvo_id == a.turma_id, Bloqueio.motivo.like(f"{marca}%"))):
        db.delete(b)
    if a.suspende_aula and a.status != "cancelada":
        ini = datetime.combine(a.data, a.hora_inicio or time(0, 0))
        fim = datetime.combine(a.data, a.hora_fim) if a.hora_fim else datetime.combine(a.data + timedelta(days=1), time(0, 0))
        db.add(Bloqueio(alvo_tipo="turma", alvo_id=a.turma_id, inicio=ini, fim=fim, tipo="agenda_turma",
                        motivo=f"{marca} {TIPOS.get(a.tipo, a.tipo)}: {a.titulo}"[:300], ativo=True))


def _preencher(a: AgendaTurma, d: dict):
    tipo = d.get("tipo", a.tipo)
    if tipo not in TIPOS:
        raise EntradaInvalida("Tipo inválido.")
    try:
        a.data = date.fromisoformat(str(d.get("data", a.data))[:10])
    except (TypeError, ValueError):
        raise EntradaInvalida("Informe a data.")
    a.tipo = tipo
    a.titulo = ((d.get("titulo") if "titulo" in d else a.titulo) or TIPOS[tipo]).strip()[:200]
    for k in ("descricao", "encaminhamentos"):
        if k in d:
            setattr(a, k, (d.get(k) or "").strip() or None)
    if "hora_inicio" in d or "hora_fim" in d:
        a.hora_inicio, a.hora_fim = _hora(d.get("hora_inicio")), _hora(d.get("hora_fim"))
        if bool(a.hora_inicio) != bool(a.hora_fim) or (a.hora_inicio and a.hora_fim <= a.hora_inicio):
            raise EntradaInvalida("Informe início e fim (fim depois do início) ou deixe o dia inteiro.")
    if "suspende_aula" in d:
        a.suspende_aula = bool(d["suspende_aula"])
    elif a.suspende_aula is None:
        a.suspende_aula = tipo == "sem_aula"
    if tipo == "sem_aula":
        a.suspende_aula = True
    if tipo == "aula_extra":
        a.suspende_aula = False
    if "status" in d:
        if d["status"] not in STATUS:
            raise EntradaInvalida("Situação inválida.")
        a.status = d["status"]


def criar(db: Session, ctx, turma_id: int, d: dict) -> AgendaTurma:
    turma = db.get(Turma, turma_id)
    if turma is None:
        raise NaoEncontrado("Turma não encontrada.")
    a = AgendaTurma(turma_id=turma.id, status="planejada", suspende_aula=None, criado_por_id=getattr(ctx, "id", None),
                    responsavel_id=d.get("responsavel_id") or getattr(ctx, "id", None))
    _preencher(a, d)
    db.add(a)
    db.flush()
    _sincronizar_bloqueio(db, a)
    auditoria.registrar(db, ctx, "agenda_turma.criar", "agenda_turma", a.id, depois=auditoria.snapshot(a))
    return a


def alterar(db: Session, ctx, aid: int, d: dict) -> AgendaTurma:
    a = db.get(AgendaTurma, aid)
    if a is None:
        raise NaoEncontrado("Registro não encontrado.")
    antes = auditoria.snapshot(a)
    _preencher(a, d)
    db.flush()
    _sincronizar_bloqueio(db, a)
    auditoria.registrar(db, ctx, "agenda_turma.alterar", "agenda_turma", a.id, antes=antes, depois=auditoria.snapshot(a))
    return a


def apagar(db: Session, ctx, aid: int):
    a = db.get(AgendaTurma, aid)
    if a is None:
        raise NaoEncontrado("Registro não encontrado.")
    a.status = "cancelada"
    _sincronizar_bloqueio(db, a)
    antes = auditoria.snapshot(a)
    db.delete(a)
    auditoria.registrar(db, ctx, "agenda_turma.apagar", "agenda_turma", aid, antes=antes)


def calendario(db: Session, turma_id: int, mes: str | None = None, cenario_id: int | None = None) -> dict:
    """Mês da turma: dias letivos ou não (calendário da unidade + entradas da turma), as entradas e as aulas por dia."""
    from app.services.calendario import Calendarios
    turma = db.get(Turma, turma_id)
    if turma is None:
        raise NaoEncontrado("Turma não encontrada.")
    hoje = date.today()
    try:
        ini = date.fromisoformat(f"{mes}-01") if mes else date(hoje.year, hoje.month, 1)
    except ValueError:
        raise EntradaInvalida("Mês inválido (AAAA-MM).")
    fim = (ini.replace(day=28) + timedelta(days=4)).replace(day=1) - timedelta(days=1)
    entradas = db.scalars(select(AgendaTurma).where(AgendaTurma.turma_id == turma.id, AgendaTurma.data >= ini, AgendaTurma.data <= fim)
                          .order_by(AgendaTurma.data, AgendaTurma.hora_inicio)).all()
    aulas = {}
    if cenario_id:
        for a in db.scalars(select(Alocacao).where(Alocacao.cenario_id == cenario_id, Alocacao.turma_id == turma.id, Alocacao.status != "cancelada",
                                                   Alocacao.data >= ini, Alocacao.data <= fim)):
            x = aulas.setdefault(a.data.isoformat(), {"aulas": 0, "minutos": 0})
            x["aulas"] += 1
            x["minutos"] += a.minutos_aula
    cal = Calendarios(db)
    calendario_t = cal.calendario_da_turma(turma, ini)
    excecoes = {}
    if calendario_t:
        for e in db.scalars(select(CalendarioExcecao).where(CalendarioExcecao.calendario_id == calendario_t.id, CalendarioExcecao.ativo.is_(True),
                                                            CalendarioExcecao.data >= ini, CalendarioExcecao.data <= fim)):
            excecoes.setdefault(e.data.isoformat(), []).append({"tipo": e.tipo, "codigo": e.codigo, "descricao": e.descricao})
    dias = []
    d = ini
    while d <= fim:
        letivo, motivo = cal.dia_letivo(turma, d)
        na_turma = turma.data_inicio <= d <= turma.data_fim
        dias.append({"data": d.isoformat(), "dia_semana": d.weekday(), "letivo": letivo and na_turma,
                     "dia_da_turma": d.weekday() in (turma.dias_possiveis or []), "ead": d.weekday() in (turma.dias_ead or []),
                     "motivo": motivo if not letivo else (None if na_turma else "fora do período da turma"),
                     "excecoes": excecoes.get(d.isoformat(), []), **aulas.get(d.isoformat(), {"aulas": 0, "minutos": 0})})
        d += timedelta(days=1)
    return {"turma": {"id": turma.id, "codigo": turma.codigo, "nome": turma.nome, "data_inicio": turma.data_inicio.isoformat(),
                      "data_fim": turma.data_fim.isoformat()},
            "mes": ini.isoformat()[:7], "dias": dias, "entradas": [serializar(a) for a in entradas],
            "tipos": [{"valor": k, "rotulo": v} for k, v in TIPOS.items()]}


def acoes(db: Session, unidades=None, de: date | None = None, ate: date | None = None, tipo: str | None = None) -> list[dict]:
    """Ações da orientação de todas as turmas (painel da orientação)."""
    q = select(AgendaTurma, Turma.codigo, Turma.unidade_id, Turma.nome).join(Turma, Turma.id == AgendaTurma.turma_id).where(Turma.simulacao_id.is_(None))
    if de:
        q = q.where(AgendaTurma.data >= de)
    if ate:
        q = q.where(AgendaTurma.data <= ate)
    if tipo:
        q = q.where(AgendaTurma.tipo == tipo)
    res = []
    for a, cod, un, nome in db.execute(q.order_by(AgendaTurma.data, Turma.codigo)):
        if unidades is not None and un not in unidades:
            continue
        res.append({**serializar(a), "turma": cod, "turma_nome": nome})
    return res
