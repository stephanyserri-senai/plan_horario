"""Relatório executivo do semestre — Planejamento e Controle da Produção (PCP) da escola.

Junta, para o semestre (cenário) e o escopo de unidades, tudo o que foi programado e o que aconteceu:
- ENTRADAS × SAÍDAS de turmas (começaram, terminaram, seguem para o próximo semestre, canceladas; mês a mês, com alunos);
- o FUNIL de demandas do workflow (solicitada → confirmada / cancelada com motivo; previsões em aberto);
- a PRODUÇÃO em horas-aula (programado, executado até a data de referência, a executar, cancelado; mês a mês);
- o CUMPRIMENTO da carga das UCs com prazo no semestre e o que NÃO foi feito, com a causa provável e o que fazer;
- o CONTROLE da operação (substituições, suspensões, solicitações, impressões, agendamentos, diárias, ações das turmas);
- a CAPACIDADE (ocupação de instrutores e ambientes) e um quadro por curso.
Só leitura. As contas usam consultas em lote (Vercel: 60 s).
"""
from __future__ import annotations

from collections import Counter, defaultdict
from datetime import date, datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.errors import NaoEncontrado
from app.models import (
    AgendaTurma,
    AgendamentoAmbiente,
    Alocacao,
    CenarioPlanejamento,
    CompetenciaInstrutor,
    Curso,
    EntradaTurma,
    SolicitacaoDiaria,
    SolicitacaoImpressao,
    SolicitacaoInstrutor,
    Turma,
    TurmaUC,
    UnidadeCurricular,
)

MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"]
CAUSAS = {
    "sem_instrutor": ("Sem instrutor habilitado", "Habilitar um instrutor (competências/PDI) ou contratar."),
    "prazo_vencido": ("Prazo venceu sem completar a carga", "Reposição aos sábados (modular) ou passar ao próximo semestre."),
    "canceladas": ("Aulas canceladas não repostas", "Remarcar as aulas canceladas (Riscos → sugestões)."),
    "nao_programada": ("Não programada (falta gerar o horário)", "Gerar horários para a turma em Gerar horários."),
    "parcial": ("Programada só em parte (faltou horário, sala ou instrutor)", "Ver Riscos e gargalos: ampliar disponibilidade ou trocar sala."),
}


def _mes(d: date) -> str:
    return f"{d.year}-{d.month:02d}"


def _rot_mes(k: str) -> str:
    a, m = k.split("-")
    return f"{MESES[int(m) - 1]}/{a[2:]}"


def _meses(d0: date, d1: date) -> list[str]:
    out, y, m = [], d0.year, d0.month
    while (y, m) <= (d1.year, d1.month):
        out.append(f"{y}-{m:02d}")
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)
    return out


def _h(minutos: float) -> float:
    return round(minutos / 60, 1)


def _pct(a: float, b: float) -> float | None:
    return round(100 * a / b, 1) if b else None


def _contar(linhas, campo="status") -> dict:
    return dict(Counter(getattr(x, campo) for x in linhas))


def executivo(db: Session, cenario_id: int, unidades=None, unidade_id: int | None = None, hoje: date | None = None,
              inicio: date | None = None, fim: date | None = None, com_capacidade: bool = True) -> dict:
    from app.services import indicadores
    from app.services.planejamento import preparar_carga, situacao_carga_horaria
    cen = db.get(CenarioPlanejamento, cenario_id)
    if cen is None:
        raise NaoEncontrado("Semestre (cenário) não encontrado.")
    d0, d1 = indicadores.periodo_padrao(db, cen)
    d0, d1 = inicio or d0, fim or d1
    hoje = hoje or date.today()
    ref = min(max(hoje, d0), d1)  # data de referência dentro do semestre
    escopo = (lambda u: (unidades is None or u in unidades) and (unidade_id is None or u == unidade_id))

    cursos = {c.id: c for c in db.scalars(select(Curso))}
    todas = [t for t in db.scalars(select(Turma).where(Turma.simulacao_id.is_(None))) if escopo(t.unidade_id)]
    turmas = {t.id: t for t in todas}
    no_sem = [t for t in todas if t.data_inicio and t.data_fim and t.data_inicio <= d1 and t.data_fim >= d0]
    canc = [t for t in no_sem if t.situacao == "cancelada" or not t.ativo]
    vivas = [t for t in no_sem if t not in canc]
    entraram = [t for t in vivas if d0 <= t.data_inicio <= d1]
    sairam = [t for t in vivas if d0 <= t.data_fim <= d1]
    continuam = [t for t in vivas if t.data_fim > d1]
    concluidas = [t for t in sairam if t.data_fim <= hoje]

    def sig(t):
        c = cursos.get(t.curso_id)
        return c.codigo if c else "—"

    def linha_turma(t):
        return {"Turma": t.codigo, "Curso": sig(t), "Início": t.data_inicio.isoformat(), "Término": t.data_fim.isoformat(),
                "Alunos": t.qtd_alunos or 0, "Situação": t.situacao}

    meses = _meses(d0, d1)
    mensal = {m: {"mes": m, "rotulo": _rot_mes(m), "entradas": 0, "saidas": 0, "alunos_entrada": 0, "alunos_saida": 0,
                  "programado_h": 0.0, "executado_h": 0.0, "cancelado_h": 0.0} for m in meses}
    for t in entraram:
        x = mensal.get(_mes(t.data_inicio))
        if x:
            x["entradas"] += 1
            x["alunos_entrada"] += t.qtd_alunos or 0
    for t in sairam:
        x = mensal.get(_mes(t.data_fim))
        if x:
            x["saidas"] += 1
            x["alunos_saida"] += t.qtd_alunos or 0

    # ------------------------------------------------------------------ produção (aulas do semestre)
    alocs = db.execute(select(Alocacao.id, Alocacao.turma_id, Alocacao.turma_uc_id, Alocacao.data, Alocacao.minutos_aula, Alocacao.status,
                              Alocacao.observacao, Alocacao.instrutor_titular_id, Alocacao.instrutor_id)
                       .where(Alocacao.cenario_id == cenario_id, Alocacao.data >= d0, Alocacao.data <= d1)).all()
    alocs = [a for a in alocs if a.turma_id in turmas]
    prog = exe = canc_min = futuro = reg = 0.0
    n_aulas = n_canc = n_subst = 0
    motivos_canc: Counter = Counter()
    canc_por_tuc: Counter = Counter()
    por_curso = defaultdict(lambda: {"turmas": set(), "programado": 0.0, "executado": 0.0, "cancelado": 0.0, "falta": 0.0})
    for a in alocs:
        x = mensal.get(_mes(a.data))
        pc = por_curso[sig(turmas[a.turma_id])]
        pc["turmas"].add(a.turma_id)
        if a.status == "cancelada":
            canc_min += a.minutos_aula
            n_canc += 1
            canc_por_tuc[a.turma_uc_id] += a.minutos_aula
            motivos_canc[(a.observacao or "Sem motivo registrado").strip()[:90]] += a.minutos_aula
            pc["cancelado"] += a.minutos_aula
            if x:
                x["cancelado_h"] += a.minutos_aula / 60
            continue
        n_aulas += 1
        prog += a.minutos_aula
        pc["programado"] += a.minutos_aula
        if x:
            x["programado_h"] += a.minutos_aula / 60
        if a.instrutor_titular_id and a.instrutor_titular_id != a.instrutor_id:
            n_subst += 1
        if a.status == "realizada" or a.data < hoje:
            exe += a.minutos_aula
            reg += a.minutos_aula if a.status == "realizada" else 0
            pc["executado"] += a.minutos_aula
            if x:
                x["executado_h"] += a.minutos_aula / 60
        else:
            futuro += a.minutos_aula
    for x in mensal.values():
        for k in ("programado_h", "executado_h", "cancelado_h"):
            x[k] = round(x[k], 1)

    # ------------------------------------------------------------------ cumprimento da carga (UCs com prazo no semestre)
    tucs = [tu for tu in db.scalars(select(TurmaUC).where(TurmaUC.turma_id.in_([t.id for t in vivas]))) if tu.situacao != "cancelada"] if vivas else []
    tucs = [tu for tu in tucs if d0 <= (tu.data_limite or turmas[tu.turma_id].data_fim) <= d1]
    cache = preparar_carga(db, cenario_id, tucs) if tucs else {}
    ucs = {u.id: u for u in db.scalars(select(UnidadeCurricular).where(UnidadeCurricular.id.in_({tu.uc_id for tu in tucs})))} if tucs else {}
    habil_ids = set(db.scalars(select(CompetenciaInstrutor.uc_id)))
    cod_habil = {u.codigo for u in db.scalars(select(UnidadeCurricular).where(UnidadeCurricular.id.in_(habil_ids)))} if habil_ids else set()
    total_h = coberta_h = falta_h = 0.0
    pendentes, causas = [], Counter()
    for tu in tucs:
        s = situacao_carga_horaria(db, cenario_id, tu, cache)
        t, uc = turmas[tu.turma_id], ucs.get(tu.uc_id)
        total_h += s["total_h"]
        coberta_h += min(s["total_h"], s["realizada_h"] + s["programada_h"])
        prazo = date.fromisoformat(s["data_limite"])
        if s["restante_h"] > 0.01 and tu.situacao != "concluida":
            falta_h += s["restante_h"]
            por_curso[sig(t)]["falta"] += s["restante_h"] * 60
            if uc is not None and uc.id not in habil_ids and uc.codigo not in cod_habil:
                c = "sem_instrutor"
            elif prazo < hoje:
                c = "prazo_vencido"
            elif canc_por_tuc.get(tu.id):
                c = "canceladas"
            elif s["realizada_h"] + s["programada_h"] <= 0.01:
                c = "nao_programada"
            else:
                c = "parcial"
            causas[c] += 1
            pendentes.append({"Turma": t.codigo, "Curso": sig(t), "UC": f"{s['uc_codigo']} — {s['uc_nome']}", "Prazo": s["data_limite"],
                              "Carga (h)": s["total_h"], "Coberta (h)": round(s["realizada_h"] + s["programada_h"], 1),
                              "Falta (h)": s["restante_h"], "Causa": CAUSAS[c][0], "O que fazer": CAUSAS[c][1], "_causa": c})
    pendentes.sort(key=lambda p: (p["Prazo"], -p["Falta (h)"]))

    # ------------------------------------------------------------------ funil do workflow de entradas
    def no_periodo_ent(e):
        ref_d = e.data_inicio or (e.criado_em.date() if e.criado_em else None)
        return ref_d is not None and d0 <= ref_d <= d1 and (e.unidade_id is None or escopo(e.unidade_id))
    ents = [e for e in db.scalars(select(EntradaTurma)) if no_periodo_ent(e)]
    st_ent = Counter(e.status for e in ents)
    dias_conf = []
    for e in ents:
        if e.status == "confirmada":
            h = [x for x in (e.historico or []) if x.get("para") == "confirmada"]
            if h and e.criado_em:
                try:
                    dias_conf.append((datetime.fromisoformat(h[-1]["em"]) - e.criado_em).days)
                except (ValueError, TypeError):
                    pass
    canceladas_ent = [{"Demanda": e.titulo, "Cliente": e.cliente or e.origem or "", "Motivo": e.motivo_cancelamento or "—"}
                      for e in ents if e.status == "cancelada"]
    abertas = [{"Demanda": e.titulo, "Etapa": e.status, "Curso": cursos[e.curso_id].codigo if e.curso_id in cursos else "",
                "Início previsto": e.data_inicio.isoformat() if e.data_inicio else "", "Alunos": e.qtd_alunos or 0}
               for e in ents if e.status not in ("confirmada", "cancelada")]
    decididas = st_ent["confirmada"] + st_ent["cancelada"]

    # ------------------------------------------------------------------ controle da operação
    def entre(col_data):
        return (col_data >= d0, col_data <= d1)
    sol = [s for s in db.scalars(select(SolicitacaoInstrutor).where(*entre(SolicitacaoInstrutor.data_inicio)))]
    imp = list(db.scalars(select(SolicitacaoImpressao).where(*entre(SolicitacaoImpressao.data_uso))))
    agd = list(db.scalars(select(AgendamentoAmbiente).where(*entre(AgendamentoAmbiente.data))))
    dia = list(db.scalars(select(SolicitacaoDiaria).where(*entre(SolicitacaoDiaria.data_inicio))))
    acoes = [a for a in db.scalars(select(AgendaTurma).where(*entre(AgendaTurma.data))) if a.turma_id in turmas]
    susp = [a for a in acoes if a.suspende_aula and a.status != "cancelada"]
    controle = {
        "substituicoes": n_subst,
        "aulas_canceladas": n_canc,
        "suspensoes_de_aula": len(susp),
        "solicitacoes_instrutores": _contar(sol),
        "solicitacoes_por_tipo": dict(Counter(s.tipo for s in sol)),
        "impressoes": _contar(imp),
        "agendamentos": _contar(agd),
        "diarias": _contar(dia),
        "acoes_turmas": _contar(acoes),
        "acoes_por_tipo": dict(Counter(a.tipo for a in acoes)),
    }
    recusas = ([{"Origem": "Solicitação do instrutor", "Tipo": s.tipo, "Motivo": s.resposta or "—"} for s in sol if s.status == "recusada"]
               + [{"Origem": "Impressão", "Tipo": "impressão", "Motivo": i.resposta or "—"} for i in imp if i.status == "recusada"]
               + [{"Origem": "Agendamento de ambiente", "Tipo": g.finalidade or "agendamento", "Motivo": g.resposta or "—"} for g in agd if g.status == "recusado"]
               + [{"Origem": "Diária", "Tipo": d.titulo or "diária", "Motivo": d.resposta or "—"} for d in dia if d.status in ("recusada", "cancelada")]
               + [{"Origem": "Ação da turma", "Tipo": a.tipo, "Motivo": a.encaminhamentos or a.descricao or "—"} for a in acoes if a.status == "cancelada"])

    # ------------------------------------------------------------------ capacidade
    capacidade = None
    if com_capacidade:
        try:
            amb = indicadores.ocupacao_ambientes(db, cenario_id, d0, d1, unidade_id=unidade_id, unidades_permitidas=unidades)
            ins = indicadores.ocupacao_instrutores(db, cenario_id, d0, d1, unidade_id=unidade_id, unidades_permitidas=unidades)
            capacidade = {"ocupacao_ambientes_pct": amb["resumo"].get("taxa_ocupacao_pct"),
                          "ocupacao_instrutores_pct": ins["resumo"].get("ocupacao_media_pct"),
                          "instrutores_criticos": ins["resumo"].get("criticos"),
                          "por_turno": [{"Turno": x["turno"], "Ocupação (%)": x["taxa_ocupacao_pct"]} for x in amb.get("por_turno", [])]}
        except Exception:  # capacidade é complemento: o relatório sai mesmo se a conta falhar
            capacidade = None

    cursos_linhas = sorted(({"Curso": k, "Turmas": len(v["turmas"]), "Programado (h)": _h(v["programado"]), "Executado (h)": _h(v["executado"]),
                             "Cancelado (h)": _h(v["cancelado"]), "Falta programar (h)": _h(v["falta"]),
                             "Execução (%)": _pct(v["executado"], v["programado"])} for k, v in por_curso.items()),
                           key=lambda x: -x["Programado (h)"])

    # ------------------------------------------------------------------ destaques (leitura executiva)
    dest = []
    saldo = len(entraram) - len(sairam)
    dest.append(f"{len(entraram)} turma(s) começaram e {len(sairam)} terminam no semestre (saldo {saldo:+d}); "
                f"{len(continuam)} seguem para o próximo semestre.")
    if prog:
        dest.append(f"{_h(prog)} h de aula programadas: {_pct(exe, prog)}% executadas até {ref.strftime('%d/%m/%Y')}, {_h(futuro)} h a executar.")
    if total_h:
        dest.append(f"Das UCs com prazo no semestre, {_pct(coberta_h, total_h)}% da carga está coberta; faltam {round(falta_h, 1)} h "
                    f"em {len(pendentes)} UC(s).")
    if causas:
        c, n = causas.most_common(1)[0]
        dest.append(f"Principal causa do que não foi feito: {CAUSAS[c][0].lower()} ({n} UC(s)).")
    if canc_min:
        m, v = motivos_canc.most_common(1)[0]
        dest.append(f"{_h(canc_min)} h de aula canceladas ({n_canc} aulas); motivo mais comum: {m}.")
    if ents:
        dest.append(f"Workflow: {len(ents)} demanda(s) no período — {st_ent['confirmada']} confirmada(s), {st_ent['cancelada']} cancelada(s), "
                    f"{len(abertas)} em aberto" + (f"; conversão de {_pct(st_ent['confirmada'], decididas)}%." if decididas else "."))
    if canc:
        dest.append(f"{len(canc)} turma(s) do semestre cancelada(s).")

    return {
        "cenario": {"id": cen.id, "nome": cen.nome, "estado": cen.estado},
        "periodo": {"inicio": d0.isoformat(), "fim": d1.isoformat(), "referencia": ref.isoformat(),
                    "decorrido_pct": _pct((ref - d0).days, (d1 - d0).days or 1)},
        "destaques": dest,
        "turmas": {"em_curso": len(vivas), "entraram": len(entraram), "sairam": len(sairam), "concluidas": len(concluidas),
                   "a_concluir": len(sairam) - len(concluidas), "continuam": len(continuam), "canceladas": len(canc), "saldo": saldo,
                   "alunos_entraram": sum(t.qtd_alunos or 0 for t in entraram), "alunos_sairam": sum(t.qtd_alunos or 0 for t in sairam),
                   "alunos_em_curso": sum(t.qtd_alunos or 0 for t in vivas),
                   "lista_entraram": [linha_turma(t) for t in sorted(entraram, key=lambda t: t.data_inicio)],
                   "lista_sairam": [linha_turma(t) for t in sorted(sairam, key=lambda t: t.data_fim)],
                   "lista_continuam": [linha_turma(t) for t in sorted(continuam, key=lambda t: t.data_fim)],
                   "lista_canceladas": [linha_turma(t) for t in canc]},
        "mensal": list(mensal.values()),
        "producao": {"aulas": n_aulas, "programado_h": _h(prog), "executado_h": _h(exe), "registrado_h": _h(reg), "a_executar_h": _h(futuro),
                     "cancelado_h": _h(canc_min), "execucao_pct": _pct(exe, prog),
                     "motivos_cancelamento": [{"Motivo": m, "Horas": _h(v)} for m, v in motivos_canc.most_common()]},
        "carga": {"ucs": len(tucs), "total_h": round(total_h, 1), "coberta_h": round(coberta_h, 1), "falta_h": round(falta_h, 1),
                  "cumprimento_pct": _pct(coberta_h, total_h), "ucs_pendentes": len(pendentes),
                  "causas": [{"causa": c, "Causa": CAUSAS[c][0], "UCs": n, "O que fazer": CAUSAS[c][1]} for c, n in causas.most_common()]},
        "nao_feito": pendentes,
        "workflow": {"demandas": len(ents), "por_etapa": dict(st_ent), "conversao_pct": _pct(st_ent["confirmada"], decididas),
                     "dias_ate_confirmar": round(sum(dias_conf) / len(dias_conf), 1) if dias_conf else None,
                     "alunos_previstos": sum(int(a["Alunos"] or 0) for a in abertas), "canceladas": canceladas_ent, "em_aberto": abertas},
        "controle": controle,
        "recusas": recusas,
        "capacidade": capacidade,
        "por_curso": cursos_linhas,
    }


def abas_planilha(r: dict) -> dict[str, list[dict]]:
    """Abas do Excel do relatório executivo (o PDF sai da mesma planilha)."""
    t, p, c, w, ctl = r["turmas"], r["producao"], r["carga"], r["workflow"], r["controle"]
    resumo = [{"Indicador": "Período", "Valor": f"{r['periodo']['inicio']} a {r['periodo']['fim']} (referência {r['periodo']['referencia']})"}]
    resumo += [{"Indicador": "Destaque", "Valor": d} for d in r["destaques"]]
    pares = [("Turmas em curso no semestre", t["em_curso"]), ("Turmas que entraram", t["entraram"]), ("Turmas que saíram (terminam)", t["sairam"]),
             ("  já concluídas", t["concluidas"]), ("Turmas que seguem para o próximo semestre", t["continuam"]), ("Turmas canceladas", t["canceladas"]),
             ("Alunos que entraram", t["alunos_entraram"]), ("Alunos que saíram", t["alunos_sairam"]),
             ("Horas programadas", p["programado_h"]), ("Horas executadas", p["executado_h"]), ("Execução (%)", p["execucao_pct"]),
             ("Horas a executar", p["a_executar_h"]), ("Horas canceladas", p["cancelado_h"]),
             ("Carga das UCs com prazo no semestre (h)", c["total_h"]), ("Carga coberta (%)", c["cumprimento_pct"]),
             ("Carga que falta (h)", c["falta_h"]), ("UCs pendentes", c["ucs_pendentes"]),
             ("Demandas no workflow", w["demandas"]), ("Conversão das demandas (%)", w["conversao_pct"]),
             ("Dias médios até confirmar", w["dias_ate_confirmar"]), ("Substituições", ctl["substituicoes"]), ("Suspensões de aula", ctl["suspensoes_de_aula"])]
    if r.get("capacidade"):
        pares += [("Ocupação dos ambientes (%)", r["capacidade"]["ocupacao_ambientes_pct"]),
                  ("Ocupação média dos instrutores (%)", r["capacidade"]["ocupacao_instrutores_pct"])]
    resumo += [{"Indicador": k, "Valor": "" if v is None else v} for k, v in pares]
    mensal = [{"Mês": m["rotulo"], "Turmas que entraram": m["entradas"], "Turmas que saíram": m["saidas"], "Alunos (entrada)": m["alunos_entrada"],
               "Alunos (saída)": m["alunos_saida"], "Programado (h)": m["programado_h"], "Executado (h)": m["executado_h"],
               "Cancelado (h)": m["cancelado_h"]} for m in r["mensal"]]
    turmas = ([{"Movimento": "Entrou", **x} for x in t["lista_entraram"]] + [{"Movimento": "Saiu", **x} for x in t["lista_sairam"]]
              + [{"Movimento": "Segue", **x} for x in t["lista_continuam"]] + [{"Movimento": "Cancelada", **x} for x in t["lista_canceladas"]])
    nao = [{k: v for k, v in x.items() if not k.startswith("_")} for x in r["nao_feito"]]
    causas = [{k: v for k, v in x.items() if k != "causa"} for x in c["causas"]]
    ctl_linhas = [{"Item": "Substituições de instrutor", "Situação": "", "Quantidade": ctl["substituicoes"]},
                  {"Item": "Aulas canceladas", "Situação": "", "Quantidade": ctl["aulas_canceladas"]},
                  {"Item": "Suspensões de aula (agenda da turma)", "Situação": "", "Quantidade": ctl["suspensoes_de_aula"]}]
    for nome, chave in (("Solicitações dos instrutores", "solicitacoes_instrutores"), ("Pedidos de impressão", "impressoes"),
                        ("Agendamentos de ambiente", "agendamentos"), ("Diárias", "diarias"), ("Ações das turmas", "acoes_turmas")):
        ctl_linhas += [{"Item": nome, "Situação": s, "Quantidade": n} for s, n in ctl[chave].items()]
    abas = {"Resumo executivo": resumo, "Mês a mês": mensal, "Entradas e saídas": turmas, "Não feito e por quê": nao,
            "Causas": causas, "Cancelamentos": p["motivos_cancelamento"], "Workflow (em aberto)": w["em_aberto"],
            "Workflow (canceladas)": w["canceladas"], "Recusas e cancelamentos": r["recusas"], "Controle da operação": ctl_linhas,
            "Por curso": r["por_curso"]}
    return {k: v for k, v in abas.items() if v}
