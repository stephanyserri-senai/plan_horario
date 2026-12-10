"""Matriz de oferta: situação de cada turma×UC no cenário (cargas horárias,
encontros necessários, instrutores elegíveis e ambientes compatíveis)."""
from __future__ import annotations

import math
from collections import defaultdict
from datetime import date

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import (
    Alocacao,
    Ambiente,
    Curso,
    CompetenciaInstrutor,
    HabilitacaoInstrutor,
    Instrutor,
    InstrutorUnidade,
    PeriodoHorario,
    Recurso,
    RecursoAmbiente,
    TipoAmbiente,
    Turma,
    TurmaUC,
    UCPrerequisito,
    UCRecurso,
    UnidadeCurricular,
)
from app.core.memo import memo
from app.services.areas import recurso_atende
from app.services.carga_uc import ch_presencial
from app.services.calendario import minutos


def minutos_por_periodo(db: Session, unidade_id: int, turno_id: int | None = None, curso_id: int | None = None) -> float:
    """Carga horária (minutos) que uma aula/período vale: 60 em hora-aula; senão, a duração média das aulas do turno
    (55 min de dia, 50 à noite) ou, sem turno, da unidade."""
    return memo(db, ("minutos_por_periodo", unidade_id, turno_id, curso_id), lambda: _minutos_por_periodo(db, unidade_id, turno_id, curso_id))


def _minutos_por_periodo(db: Session, unidade_id: int, turno_id: int | None, curso_id: int | None) -> float:
    from app.services.regras_aula import hora_aula, regras_do_curso
    if hora_aula(regras_do_curso(db, curso_id)):
        return 60.0
    q = select(PeriodoHorario).where(PeriodoHorario.unidade_id == unidade_id, PeriodoHorario.ativo.is_(True), PeriodoHorario.excepcional.is_(False))
    ps = db.scalars(q.where(PeriodoHorario.turno_id == turno_id)).all() if turno_id else []
    ps = ps or db.scalars(q).all()
    if not ps:
        return 50.0
    return sum(minutos(p.hora_fim) - minutos(p.hora_inicio) for p in ps) / len(ps)


def aulas_do_turno_inteiro(db: Session, turma: Turma) -> int:
    """Aulas do encontro quando vale o turno inteiro (0 se a regra está desligada ou a turma não tem turno)."""
    from app.services.regras_aula import blocos, periodos_do_turno, regras_aula
    if regras_aula(db).get("turno_inteiro") and turma.turno_id:
        # o turno inteiro é o bloco contínuo de aulas (na PFP, a manhã 08–12 ou a tarde 13–17)
        return max((len(b) for d in (turma.dias_possiveis or [0]) for b in blocos(periodos_do_turno(db, turma.turno_id, d))), default=0)
    return 0


def periodos_por_encontro(db: Session, turma: Turma, uc: UnidadeCurricular) -> int:
    """Aulas por encontro: o turno inteiro quando a regra está ativa; senão, a duração do bloco da UC."""
    return aulas_do_turno_inteiro(db, turma) or uc.duracao_bloco_periodos


def area_da_turma(db: Session, turma) -> int | None:
    """Área da turma (ou, se não informada, a do curso)."""
    if getattr(turma, "area_id", None):
        return turma.area_id
    curso = db.get(Curso, turma.curso_id) if getattr(turma, "curso_id", None) else None
    return curso.area_id if curso else None


# Nível do instrutor: o BÁSICO só dá aula em aprendizagem industrial básica (AIB) e qualificações;
# o TÉCNICO, em todas as modalidades. O tipo de oferta vem do prefixo do código da turma (HTC-ELT-12);
# sem prefixo conhecido, vale o tipo do curso.
OFERTAS_BASICAS = {"AIB", "QUA"}
OFERTAS_TECNICAS = {"HTC", "AIT", "ESP", "NEM", "HTI"}
NIVEIS_INSTRUTOR = {"basico": "Básico (AIB e qualificações)", "tecnico": "Técnico (todas as modalidades)"}


def _sem_acento(s: str) -> str:
    import unicodedata
    return "".join(c for c in unicodedata.normalize("NFD", s or "") if unicodedata.category(c) != "Mn").lower()


def nivel_da_turma(db: Session, turma) -> str:
    """Nível de instrutor que a turma exige: "basico" (aceita básico e técnico) ou "tecnico" (só técnico)."""
    if turma is None:
        return "basico"
    pref = (getattr(turma, "codigo", "") or "").split("-")[0].strip().upper()
    if pref in OFERTAS_BASICAS:
        return "basico"
    if pref in OFERTAS_TECNICAS:
        return "tecnico"
    curso = db.get(Curso, turma.curso_id) if getattr(turma, "curso_id", None) else None
    tipo = _sem_acento(curso.tipo if curso else "")
    return "basico" if ("qualifica" in tipo or "basic" in tipo) else "tecnico"


def dias_com_ead(dias_possiveis, dias_ead, ead_antes=None) -> list[int]:
    """Dias de aula presencial: os dias EAD (turma 80-20) saem dos dias de aula; um dia que deixa de ser EAD volta a ser de aula."""
    ead = set(dias_ead or [])
    dias = set(dias_possiveis or []) | (set(ead_antes or []) - ead)
    return sorted(dias - ead)


def unidades_do_instrutor(db: Session, inst) -> set[int]:
    """Unidade principal e as outras em que o instrutor atua (guardado durante a requisição)."""
    extras = memo(db, ("unidades_instrutor", inst.id),
                  lambda: db.scalars(select(InstrutorUnidade.unidade_id).where(InstrutorUnidade.instrutor_id == inst.id)).all())
    return {inst.unidade_id, *extras}


def nivel_atende(nivel_instrutor: str | None, nivel_turma: str | None) -> bool:
    return not (nivel_turma == "tecnico" and (nivel_instrutor or "tecnico") == "basico")


def _tem_certificacao(db: Session, instrutor_id: int, uc: UnidadeCurricular, na_data: date) -> bool:
    if not uc.certificacao_exigida:
        return True
    return memo(db, ("certificacao", instrutor_id, uc.certificacao_exigida.strip().lower(), na_data), lambda: bool(db.scalar(select(func.count()).select_from(HabilitacaoInstrutor).where(
        HabilitacaoInstrutor.instrutor_id == instrutor_id, HabilitacaoInstrutor.ativo.is_(True),
        func.lower(HabilitacaoInstrutor.nome) == uc.certificacao_exigida.strip().lower(),
        (HabilitacaoInstrutor.valido_ate.is_(None)) | (HabilitacaoInstrutor.valido_ate >= na_data)))))


def instrutores_elegiveis(db: Session, uc: UnidadeCurricular, unidade_id: int, na_data: date | None = None, area_id: int | None = None,
                          nivel: str | None = None) -> list[dict]:
    """Elegibilidade pela matriz de competências (nunca por seleção manual), pelo nível exigido pela turma
    (instrutor básico não entra em turma técnica) e, se informada, pela área da turma (instrutor sem área definida é aceito).
    UC TRANSVERSAL: qualquer instrutor ativo da unidade pode dar (sem competência, área ou nível); só a certificação exigida vale."""
    na_data = na_data or date.today()
    # cópia: quem chama pode alterar a lista/os itens sem mexer no que ficou guardado
    return [dict(x) for x in memo(db, ("elegiveis", uc.id, unidade_id, na_data, area_id, nivel), lambda: _instrutores_elegiveis(db, uc, unidade_id, na_data, area_id, nivel))]


def _instrutores_elegiveis(db: Session, uc: UnidadeCurricular, unidade_id: int, na_data: date, area_id: int | None, nivel: str | None) -> list[dict]:
    if getattr(uc, "categoria", "tecnica") == "transversal":
        res = []
        for inst in db.scalars(select(Instrutor).where(Instrutor.ativo.is_(True), Instrutor.situacao == "ativo").order_by(Instrutor.nome)):
            unidades = unidades_do_instrutor(db, inst)
            if unidade_id not in unidades or not _tem_certificacao(db, inst.id, uc, na_data):
                continue
            res.append({"id": inst.id, "nome": inst.nome, "matricula": inst.matricula, "nivel": "pleno", "area_id": inst.area_id,
                        "nivel_instrutor": inst.nivel, "modalidade": inst.modalidade, "transversal": True})
        return mensalistas_primeiro(res)
    q = (
        select(Instrutor, CompetenciaInstrutor)
        .join(CompetenciaInstrutor, CompetenciaInstrutor.instrutor_id == Instrutor.id)
        .where(CompetenciaInstrutor.uc_id == uc.id, CompetenciaInstrutor.ativo.is_(True),
               CompetenciaInstrutor.nivel.in_(["pleno", "parcial"]),
               Instrutor.ativo.is_(True), Instrutor.situacao == "ativo")
    )
    res = []
    for inst, comp in db.execute(q):
        if comp.valido_ate and comp.valido_ate < na_data:
            continue
        if area_id and not recurso_atende(db, inst, area_id):
            continue
        if not nivel_atende(inst.nivel, nivel):
            continue
        unidades = unidades_do_instrutor(db, inst)
        if unidade_id not in unidades:
            continue
        if not _tem_certificacao(db, inst.id, uc, na_data):
            continue
        res.append({"id": inst.id, "nome": inst.nome, "matricula": inst.matricula, "nivel": comp.nivel, "area_id": inst.area_id,
                    "nivel_instrutor": inst.nivel, "modalidade": inst.modalidade})
    return mensalistas_primeiro(res)


def mensalistas_primeiro(lista: list[dict]) -> list[dict]:
    """Ordem de escolha dos instrutores: mensalistas primeiro (têm a jornada garantida e devem ser ocupados antes);
    o horista completa o que faltar. Dentro de cada grupo, quem domina a UC (sim) antes de quem a domina em partes."""
    return sorted(lista, key=lambda x: (x.get("modalidade") == "horista", x.get("nivel") == "parcial", x["nome"]))


def ambientes_compativeis(db: Session, uc: UnidadeCurricular, turma: Turma, grupo_dividido: bool = False,
                          so_convencionais: bool = False) -> list[dict]:
    """Compatibilidade técnica (tipo + equipamentos fixos ou acervo móvel),
    capacidade física e acessibilidade. Não basta ter vagas. `so_convencionais`: parte teórica de UC com carga prática —
    qualquer sala comum (não especializada), sem os equipamentos da prática."""
    tipos = {t.id for t in uc.tipos_ambiente} if not so_convencionais else set()
    tamanho = turma.qtd_alunos if not grupo_dividido else math.ceil(turma.qtd_alunos / max(turma.num_grupos, 1))
    reqs = memo(db, ("uc_recursos", uc.id), lambda: db.scalars(select(UCRecurso).where(UCRecurso.uc_id == uc.id)).all()) if not so_convencionais else []
    def _moveis():
        m = defaultdict(int)
        for r in db.scalars(select(Recurso).where(Recurso.unidade_id == turma.unidade_id, Recurso.movel.is_(True),
                                                  Recurso.ativo.is_(True), Recurso.situacao == "disponivel")):
            m[r.tipo] += r.quantidade_total
        return m
    moveis = memo(db, ("recursos_moveis", turma.unidade_id), _moveis)
    res = []
    area_turma = area_da_turma(db, turma)
    especializados = memo(db, ("tipos_especializados",),
                          lambda: {t.id for t in db.scalars(select(TipoAmbiente).where(TipoAmbiente.especializado.is_(True)))})
    ambs = memo(db, ("ambientes_operacionais", turma.unidade_id), lambda: db.scalars(select(Ambiente).where(
        Ambiente.unidade_id == turma.unidade_id, Ambiente.ativo.is_(True), Ambiente.situacao == "operacional")).all())
    for amb in ambs:
        if amb.tipo_ambiente_id in especializados and not recurso_atende(db, amb, area_turma):
            continue  # laboratório especializado que não atende a área da turma
        if so_convencionais and amb.tipo_ambiente_id in especializados:
            continue  # parte teórica: sala comum
        if tipos and amb.tipo_ambiente_id not in tipos:
            continue
        if tamanho > amb.capacidade_fisica:
            continue
        if turma.necessidades_acessibilidade and not amb.acessivel:
            continue
        def _fixos(amb_id=amb.id):
            f = defaultdict(int)
            for tipo, q in db.execute(select(Recurso.tipo, RecursoAmbiente.quantidade).join(RecursoAmbiente, RecursoAmbiente.recurso_id == Recurso.id)
                                      .where(RecursoAmbiente.ambiente_id == amb_id, Recurso.ativo.is_(True))):
                f[tipo] += q
            return f
        fixos = memo(db, ("recursos_fixos", amb.id), _fixos)
        faltantes = {r.recurso_tipo: r.quantidade - fixos.get(r.recurso_tipo, 0) for r in reqs if fixos.get(r.recurso_tipo, 0) < r.quantidade}
        if any(moveis.get(t, 0) < q for t, q in faltantes.items()):
            continue
        res.append({
            "id": amb.id, "codigo": amb.codigo, "nome": amb.nome, "capacidade_fisica": amb.capacidade_fisica,
            "capacidade_operacional": amb.capacidade_operacional, "requer_recursos_moveis": faltantes,
            "acima_operacional": tamanho > amb.capacidade_operacional,
        })
    return res


def preparar_carga(db: Session, cenario_id: int | None, tucs: list) -> dict:
    """Carrega de uma vez o que situacao_carga_horaria precisa para uma lista de turma × UC (aulas, pré-requisitos e recursos):
    passe o resultado como `cache` em cada chamada. Telas com muitas turmas faziam ~20 consultas por turma × UC (erro 504)."""
    tuc_ids = [t.id for t in tucs]
    uc_ids = list({t.uc_id for t in tucs})
    cache: dict = {"aloc": defaultdict(list), "prereq": defaultdict(list), "rec": defaultdict(list)}
    # turmas e UCs carregadas de uma vez e seguradas aqui: com elas vivas, db.get(Turma/UC) não volta ao banco
    cache["_vivos"] = (db.scalars(select(Turma).where(Turma.id.in_({t.turma_id for t in tucs} or {-1}))).all(),
                       db.scalars(select(UnidadeCurricular).where(UnidadeCurricular.id.in_(uc_ids or [-1]))).all())
    if cenario_id and tuc_ids:
        for tid, st, m, g in db.execute(select(Alocacao.turma_uc_id, Alocacao.status, Alocacao.minutos_aula, Alocacao.grupo).where(
                Alocacao.cenario_id == cenario_id, Alocacao.status != "cancelada", Alocacao.turma_uc_id.in_(tuc_ids))):
            cache["aloc"][tid].append((st, m, g))
    if uc_ids:
        for uc_id, cod in db.execute(select(UCPrerequisito.uc_id, UnidadeCurricular.codigo)
                                     .join(UnidadeCurricular, UnidadeCurricular.id == UCPrerequisito.prerequisito_id)
                                     .where(UCPrerequisito.uc_id.in_(uc_ids))):
            cache["prereq"][uc_id].append(cod)
        for r in db.scalars(select(UCRecurso).where(UCRecurso.uc_id.in_(uc_ids))):
            cache["rec"][r.uc_id].append({"tipo": r.recurso_tipo, "quantidade": r.quantidade})
    return cache


def situacao_carga_horaria(db: Session, cenario_id: int | None, tuc: TurmaUC, cache: dict | None = None) -> dict:
    """cache (opcional, listas grandes como o cronograma e o Início): aulas, pré-requisitos e recursos já carregados de uma vez
    ({"aloc": {tuc_id: [(status, minutos, grupo)]}, "prereq": {uc_id: [códigos]}, "rec": {uc_id: [...]}}) e memória das contas
    por turno/turma; sem ele, cada turma × UC consultava o banco ~20 vezes (o Início estourava o tempo da Vercel: erro 504)."""
    contas = cache.setdefault("_memo", {}) if cache is not None else {}
    turma = db.get(Turma, tuc.turma_id)
    uc = db.get(UnidadeCurricular, tuc.uc_id)
    realizada_min = float(tuc.ch_realizada or 0) * 60
    programada_min = 0.0
    grupos_div = uc.divide_grupos and turma.num_grupos > 1
    if cenario_id:
        linhas = cache["aloc"].get(tuc.id, []) if cache is not None and "aloc" in cache else db.execute(
            select(Alocacao.status, Alocacao.minutos_aula, Alocacao.grupo).where(
                Alocacao.cenario_id == cenario_id, Alocacao.turma_uc_id == tuc.id, Alocacao.status != "cancelada")).all()
        # Com divisão em grupos, a carga é controlada por grupo; reporta o grupo menos atendido.
        if grupos_div:
            por_grupo = {g: [0.0, 0.0] for g in range(1, turma.num_grupos + 1)}
            for st, m, g in linhas:
                alvo = por_grupo.keys() if g is None else [g]
                for gg in alvo:
                    if gg in por_grupo:
                        por_grupo[gg][0 if st == "realizada" else 1] += m
            pior = min(por_grupo.values(), key=lambda v: v[0] + v[1])
            realizada_min += pior[0]
            programada_min = pior[1]
        else:
            for st, m, _g in linhas:
                if st == "realizada":
                    realizada_min += m
                else:
                    programada_min += m
    total_h = ch_presencial(uc)  # o que vira aula: só a carga presencial
    restante_h = max(total_h - (realizada_min + programada_min) / 60, 0)
    if tuc.situacao == "concluida":  # já realizada (inclusive em outro módulo, UC_REALIZADA_MODULO): nada a programar
        restante_h = 0.0
    k_mpp = ("mpp", turma.unidade_id, turma.turno_id, turma.curso_id)
    if k_mpp not in contas:
        contas[k_mpp] = minutos_por_periodo(db, turma.unidade_id, turma.turno_id, turma.curso_id)
    mpp = contas[k_mpp]
    k_ti = ("turno_inteiro", turma.turno_id, tuple(turma.dias_possiveis or [0]))  # depende só do turno e dos dias
    if k_ti not in contas:
        contas[k_ti] = aulas_do_turno_inteiro(db, turma)
    ppe = contas[k_ti] or uc.duracao_bloco_periodos
    horas_encontro = ppe * mpp / 60
    encontros_necessarios = math.ceil(restante_h / horas_encontro - 1e-9) if horas_encontro else 0
    prereqs = cache["prereq"].get(uc.id, []) if cache is not None and "prereq" in cache else db.scalars(
        select(UnidadeCurricular.codigo).join(UCPrerequisito, UCPrerequisito.prerequisito_id == UnidadeCurricular.id)
        .where(UCPrerequisito.uc_id == uc.id)).all()
    if tuc.situacao in ("concluida", "cancelada"):
        estado = tuc.situacao
    elif restante_h <= 0.01:
        estado = "programada_integralmente"
    elif programada_min > 0 or realizada_min > 0:
        estado = "em_execucao" if realizada_min > 0 else "parcialmente_programada"
    else:
        estado = "pendente_alocacao"
    return {
        "turma_uc_id": tuc.id, "turma_id": turma.id, "turma_codigo": turma.codigo, "uc_id": uc.id,
        "uc_codigo": uc.codigo, "uc_nome": uc.nome, "situacao_cadastro": tuc.situacao, "estado_planejamento": estado,
        "total_h": total_h, "realizada_h": round(realizada_min / 60, 2), "programada_h": round(programada_min / 60, 2),
        "restante_h": round(restante_h, 2), "horas_por_encontro": round(horas_encontro, 2),
        "periodos_por_encontro": ppe,
        "periodos_sugeridos": min(ppe, max(1, math.ceil(restante_h * 60 / mpp - 1e-9))) if restante_h > 0 else ppe,
        "encontros_necessarios": encontros_necessarios, "encontros_semanais": uc.encontros_semanais, "duracao_bloco_periodos": uc.duracao_bloco_periodos,
        "data_inicio": (tuc.data_inicio or turma.data_inicio).isoformat(),
        "data_limite": (tuc.data_limite or turma.data_fim).isoformat(),
        "prerequisitos": prereqs, "divide_grupos": grupos_div, "num_grupos": turma.num_grupos,
        "recursos_necessarios": cache["rec"].get(uc.id, []) if cache is not None and "rec" in cache else
        [{"tipo": r.recurso_tipo, "quantidade": r.quantidade} for r in db.scalars(select(UCRecurso).where(UCRecurso.uc_id == uc.id))],
    }


def matriz_oferta(db: Session, cenario_id: int | None, turma_ids: list[int] | None = None, detalhar: bool = True) -> list[dict]:
    q = select(TurmaUC).join(Turma).where(TurmaUC.ativo.is_(True), Turma.ativo.is_(True))
    if turma_ids is not None:
        q = q.where(TurmaUC.turma_id.in_(turma_ids))
    res = []
    tucs = db.scalars(q.order_by(TurmaUC.turma_id, TurmaUC.id)).all()
    cache = preparar_carga(db, cenario_id, tucs)
    for tuc in tucs:
        info = situacao_carga_horaria(db, cenario_id, tuc, cache)
        if detalhar:
            uc = db.get(UnidadeCurricular, tuc.uc_id)
            turma = db.get(Turma, tuc.turma_id)
            info["instrutores_elegiveis"] = instrutores_elegiveis(db, uc, turma.unidade_id, area_id=area_da_turma(db, turma), nivel=nivel_da_turma(db, turma))
            info["ambientes_compativeis"] = ambientes_compativeis(db, uc, turma, info["divide_grupos"])
        res.append(info)
    return res
