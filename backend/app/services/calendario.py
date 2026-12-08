"""Regras de calendário: dias letivos, exceções, períodos e janelas de tempo."""
from __future__ import annotations

from datetime import date, datetime, time, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.memo import memo
from app.models import Calendario, CalendarioExcecao, PeriodoHorario, Turma, Turno


def combinar(d: date, t: time) -> datetime:
    return datetime.combine(d, t)


def minutos(t: time) -> int:
    return t.hour * 60 + t.minute


def sobrepoe(a_ini, a_fim, b_ini, b_fim) -> bool:
    """Intervalos semiabertos [ini, fim): compara instantes reais (inclui
    sobreposição parcial; encostar o fim de um no início do outro não conflita)."""
    return a_ini < b_fim and b_ini < a_fim


def segunda_da_semana(d: date) -> date:
    return d - timedelta(days=d.weekday())


SEM_AULA = ("feriado", "recesso", "sem_aula")  # exceções em que não há aula


def periodo_do_turno(codigo_turno: str | None) -> str:
    """Calendário escolar por turno da unidade: noturno (N) ou diurno (M, V, sábado, PFP)."""
    return "noturno" if (codigo_turno or "").upper() == "N" else "diurno"


class Calendarios:
    """Cache de calendários e exceções por sessão de banco.

    A turma SEGUE A ESCOLA (calendario_modo "escola", padrão): vale o calendário da unidade no turno dela (diurno ou
    noturno; um calendário sem turno vale para todos) que cobre a data. Com calendario_modo "proprio" vale o
    calendario_id da turma (calendário próprio importado para ela ou outro escolhido)."""

    def __init__(self, db: Session):
        self.db = db
        self._cal: dict[int, Calendario] = {}
        self._exc: dict = {}
        self._cal_unidade: dict[int, list[Calendario]] = {}
        self._periodo_turma: dict[int, str] = {}

    def _da_unidade(self, unidade_id: int) -> list[Calendario]:
        if unidade_id not in self._cal_unidade:
            self._cal_unidade[unidade_id] = memo(self.db, ("calendarios_unidade", unidade_id), lambda: calendarios_da_unidade(self.db, unidade_id))
        return self._cal_unidade[unidade_id]

    def _periodo(self, turma: Turma) -> str:
        if turma.turno_id not in self._periodo_turma:
            t = self.db.get(Turno, turma.turno_id) if turma.turno_id else None
            self._periodo_turma[turma.turno_id] = periodo_do_turno(t.codigo if t else None)
        return self._periodo_turma[turma.turno_id]

    def calendario_da_turma(self, turma: Turma, d: date | None = None) -> Calendario | None:
        if (getattr(turma, "calendario_modo", None) or "escola") == "proprio" and turma.calendario_id:
            if turma.calendario_id not in self._cal:
                self._cal[turma.calendario_id] = self.db.get(Calendario, turma.calendario_id)
            return self._cal[turma.calendario_id]
        return escolher(self._da_unidade(turma.unidade_id), self._periodo(turma), d or turma.data_inicio)

    def excecoes(self, cal_id: int) -> dict[date, list[CalendarioExcecao]]:
        if cal_id not in self._exc:
            def ler():
                idx: dict[date, list] = {}
                for e in self.db.scalars(
                    select(CalendarioExcecao).where(CalendarioExcecao.calendario_id == cal_id, CalendarioExcecao.ativo.is_(True))
                ):
                    idx.setdefault(e.data, []).append(e)
                return idx
            self._exc[cal_id] = memo(self.db, ("excecoes_calendario", cal_id), ler)  # vale entre instâncias na mesma requisição
        return self._exc[cal_id]

    def dia_letivo_unidade(self, unidade_id: int, d: date, periodo: str = "diurno") -> tuple[bool, str | None]:
        cal = escolher(self._da_unidade(unidade_id), periodo, d)
        if cal is None:
            return d.weekday() < 5, None if d.weekday() < 5 else "fim de semana"
        return self._letivo_no_calendario(cal, d, list(range(7)))

    def _letivo_no_calendario(self, cal: Calendario, d: date, dias_turma) -> tuple[bool, str | None]:
        if d < cal.data_inicio or d > cal.data_fim:
            return False, f"fora do calendário '{cal.nome}' ({cal.data_inicio:%d/%m/%Y}–{cal.data_fim:%d/%m/%Y})"
        excs = self.excecoes(cal.id).get(d, [])
        for e in excs:
            if e.tipo in SEM_AULA:
                rot = {"sem_aula": "sem aula"}.get(e.tipo, e.tipo)
                return False, " — ".join(x for x in (f"{rot} ({e.codigo})" if e.codigo else rot, e.descricao) if x)
        if any(e.tipo == "dia_letivo_extra" for e in excs):
            return True, None
        if d.weekday() not in (cal.dias_letivos or []):
            return False, "dia da semana não letivo no calendário"
        return True, None

    def aulas_extras(self, turma_id: int) -> set[date]:
        """Dias de aula extra (reposição) do calendário próprio da turma."""
        if "extras_todas" not in self._exc:  # todas as turmas numa consulta só (antes: uma por turma)
            from collections import defaultdict
            from app.models import AgendaTurma
            todas = defaultdict(set)
            for tid, d in self.db.execute(select(AgendaTurma.turma_id, AgendaTurma.data).where(
                    AgendaTurma.tipo == "aula_extra", AgendaTurma.status != "cancelada")):
                todas[tid].add(d)
            self._exc["extras_todas"] = todas
        return self._exc["extras_todas"].get(turma_id, set())

    def dia_letivo(self, turma: Turma, d: date) -> tuple[bool, str | None]:
        """Retorna (é letivo, motivo quando não é). Aula extra no calendário da turma torna o dia letivo para ela;
        dia sem aula da turma vira bloqueio da turma (agenda_turma), conferido pela validação central."""
        if turma.id and d in self.aulas_extras(turma.id):
            return True, None
        cal = self.calendario_da_turma(turma, d)
        if cal is None:
            # Sem calendário cadastrado: considera apenas os dias da semana da turma.
            return True, None
        return self._letivo_no_calendario(cal, d, turma.dias_possiveis)


def calendarios_da_unidade(db: Session, unidade_id: int) -> list[Calendario]:
    """Calendários da escola (não os próprios de turma), do mais recente ao mais antigo."""
    return list(db.scalars(select(Calendario).where(Calendario.unidade_id == unidade_id, Calendario.ativo.is_(True),
                                                    Calendario.turma_id.is_(None)).order_by(Calendario.data_inicio.desc())))


def escolher(cals: list[Calendario], periodo: str | None, d: date | None) -> Calendario | None:
    """O calendário do turno (diurno/noturno) que cobre a data; sem um do turno, o que vale para todos os turnos;
    sem data coberta, o mais recente."""
    if not cals:
        return None
    candidatos = [c for c in cals if c.periodo == periodo] + [c for c in cals if not c.periodo]
    if not candidatos:
        candidatos = list(cals)
    if d is not None:
        for c in candidatos:
            if c.data_inicio <= d <= c.data_fim:
                return c
    return candidatos[0]


def calendario_unidade(db: Session, unidade_id: int, periodo: str | None = None, d: date | None = None) -> Calendario | None:
    return escolher(calendarios_da_unidade(db, unidade_id), periodo, d)


def periodos_por_turno(db: Session, unidade_id: int) -> dict[int, list[PeriodoHorario]]:
    res: dict[int, list[PeriodoHorario]] = {}
    for p in db.scalars(
        select(PeriodoHorario)
        .where(PeriodoHorario.unidade_id == unidade_id, PeriodoHorario.ativo.is_(True))
        .order_by(PeriodoHorario.turno_id, PeriodoHorario.ordem)
    ):
        res.setdefault(p.turno_id, []).append(p)
    return res


def bloco_de_periodos(db: Session, periodo_inicio_id: int, num_periodos: int, dia_semana: int | None = None) -> list[PeriodoHorario]:
    """Períodos consecutivos (mesmo turno) a partir do período inicial."""
    p0 = db.get(PeriodoHorario, periodo_inicio_id)
    if p0 is None:
        raise ValueError("Período inicial inexistente.")
    seq = db.scalars(
        select(PeriodoHorario)
        .where(PeriodoHorario.turno_id == p0.turno_id, PeriodoHorario.ordem >= p0.ordem, PeriodoHorario.ativo.is_(True))
        .order_by(PeriodoHorario.ordem)
    ).all()
    if dia_semana is not None:
        seq = [p for p in seq if dia_semana in (p.dias_semana or [])]
    bloco = seq[:num_periodos]
    if len(bloco) < num_periodos or bloco[0].id != p0.id:
        raise ValueError("Não há períodos consecutivos suficientes no turno para a duração solicitada.")
    return bloco


def minutos_do_bloco(bloco: list[PeriodoHorario]) -> int:
    """Minutos de aula efetiva (soma dos períodos; intervalos não contam)."""
    return sum(minutos(p.hora_fim) - minutos(p.hora_inicio) for p in bloco)


def turno_de(db: Session, turno_id: int | None) -> Turno | None:
    return db.get(Turno, turno_id) if turno_id else None
