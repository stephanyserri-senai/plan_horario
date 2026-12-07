"""Calendário escolar importado da planilha da unidade (F-OP-037 "Calendário Escolar", .xlsm/.xlsx).

A planilha traz os meses em blocos (título "Fev/2027 - 15 dias", linha D S T Q Q S S e até 6 semanas). Cada dia é a
data (dia comum) ou uma SIGLA da legenda (FN feriado nacional, Re recesso, CC conselho de classe, ITS início/término de
semestre...). Siglas marcadas com * na legenda = não há aula. O mesmo arquivo vale para a unidade num turno
(cabeçalho "TURNO: Diurno/Noturno") ou, na turma que não segue a escola, só para ela (calendário próprio).

Regras (CALENDARIO_ESCOLAR):
- dia útil (seg–sex) com data = letivo; sábado só com SL (sábado letivo) — turmas do turno de sábado seguem a semana do
  calendário; domingos são ignorados.
- feriados (FN, FE, FM) e recesso/férias (Re, Fer) e demais siglas com * (C, CC, CT, JP, MSEP, CA, RP) = sem aula;
  RF (recuperação final) e PPE (prática na empresa) também não têm aula regular (a própria planilha não os conta);
- ITS, EP, ER, DUC, CTM, INT = dia letivo com marcação (evento).
- O período do calendário vai do 1º ao último mês com alguma marcação (meses de anos futuros ainda em branco ficam de fora).
- A prévia confere os dias letivos de cada mês com o "N dias" da planilha. Reimportar substitui as marcações do mesmo
  calendário (mesma unidade, turno e ano, ou a mesma turma).
"""
from __future__ import annotations

import calendar as _cal
import io
import re
import unicodedata
from datetime import date, datetime, timedelta

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.core.errors import EntradaInvalida, NaoEncontrado
from app.models import Calendario, CalendarioExcecao, Turma, Unidade
from app.services import auditoria

MESES = {"jan": 1, "fev": 2, "mar": 3, "abr": 4, "mai": 5, "jun": 6, "jul": 7, "ago": 8, "set": 9, "out": 10, "nov": 11, "dez": 12}
TITULO = re.compile(r"^\s*(jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)\w*/(\d{4})\s*-\s*(\d+)\s*dias?(?:\s*/\s*(\d+)\s*dias?)?", re.I)

# sigla -> (tipo, descrição padrão). A descrição da legenda do próprio arquivo prevalece.
LEGENDA = {
    "FN": ("feriado", "Feriado Nacional"), "FE": ("feriado", "Feriado Estadual"), "FM": ("feriado", "Feriado Municipal"),
    "RE": ("recesso", "Recesso"), "FER": ("recesso", "Férias"),
    "C": ("sem_aula", "Compensação"), "CC": ("sem_aula", "Conselho de Classe"), "CT": ("sem_aula", "Conselho Técnico"),
    "JP": ("sem_aula", "Jornada Pedagógica"), "MSEP": ("sem_aula", "Capacitação na MSEP"), "CA": ("sem_aula", "Capacitação"),
    "RP": ("sem_aula", "Reunião Pedagógica"), "RF": ("sem_aula", "Recuperação Final"), "PPE": ("sem_aula", "Prática Profissional na Empresa"),
    "ITS": ("evento", "Início e Término de Semestre"), "EP": ("evento", "Eventos e Palestras"), "ER": ("evento", "Entrega de Resultado"),
    "DUC": ("evento", "Solicitação de Dispensa de UC"), "CTM": ("evento", "Central de Tutoria e Monitoria - Aulas EaD"),
    "INT": ("evento", "Integração Empresa x Aprendiz"), "SL": ("dia_letivo_extra", "Sábado Letivo"),
}
NAO_LETIVO = ("feriado", "recesso", "sem_aula")


def _norm(s) -> str:
    return "".join(c for c in unicodedata.normalize("NFD", str(s or "")) if unicodedata.category(c) != "Mn").lower().strip()


def _texto(v) -> str:
    return re.sub(r"\s+", " ", str(v)).strip() if v is not None else ""


def _rotulo(ws, rotulo: str) -> str | None:
    """Valor à direita de um rótulo do cabeçalho (ex.: "UNIDADE DE ENSINO:")."""
    for row in ws.iter_rows(min_row=1, max_row=12):
        for c in row:
            if c.value and _norm(c.value).startswith(_norm(rotulo)):
                for x in range(c.column + 1, min(c.column + 25, ws.max_column + 1)):
                    v = ws.cell(c.row, x).value
                    if v not in (None, ""):
                        return _texto(v)
    return None


def _legenda_do_arquivo(ws) -> dict[str, tuple[str, bool]]:
    """Sigla -> (descrição, sem aula?) lida da legenda da planilha (descrição terminada em * = não há aula)."""
    res = {}
    for row in ws.iter_rows():
        for c in row:
            v = c.value
            if not isinstance(v, str) or not re.fullmatch(r"[A-Za-zÇç]{1,5}", v.strip()):
                continue
            desc = ws.cell(c.row, c.column + 1).value
            if isinstance(desc, str) and len(desc.strip()) > 3 and not TITULO.match(desc):
                d = desc.strip()
                res[v.strip().upper()] = (d.rstrip("* ").strip(), d.endswith("*"))
    return res


def ler(conteudo: bytes) -> dict:
    """Lê a planilha e devolve cabeçalho, meses (com a conferência dos dias letivos) e as marcações por dia."""
    from openpyxl import load_workbook
    try:
        wb = load_workbook(io.BytesIO(conteudo), data_only=True)
    except Exception:
        raise EntradaInvalida("Não consegui abrir a planilha (envie o .xlsm/.xlsx do calendário escolar).")
    ws = None
    for w in wb.worksheets:
        if any(isinstance(c.value, str) and TITULO.match(c.value) for row in w.iter_rows(max_row=40) for c in row):
            ws = w
            break
    if ws is None:
        raise EntradaInvalida("A planilha não tem os blocos de mês do calendário (ex.: \"Fev/2027 - 15 dias\").")
    legenda_arq = _legenda_do_arquivo(ws)
    meses, marcas, avisos = [], {}, []
    for row in ws.iter_rows():
        for c in row:
            m = TITULO.match(c.value) if isinstance(c.value, str) else None
            if not m:
                continue
            ano, mes = int(m.group(2)), MESES[m.group(1).lower()[:3]]
            informado = int(m.group(3)) + (int(m.group(4)) if m.group(4) else 0)
            desloc = (date(ano, mes, 1).weekday() + 1) % 7  # coluna do dia 1 (0 = domingo)
            ultimo = _cal.monthrange(ano, mes)[1]
            siglas_mes = {}
            for w in range(6):
                for k in range(7):
                    v = ws.cell(c.row + 2 + w, c.column + k).value
                    dia = w * 7 + k - desloc + 1
                    if v in (None, "") or not 1 <= dia <= ultimo:
                        continue
                    d = date(ano, mes, dia)
                    if isinstance(v, datetime):
                        if v.year > 1950 and v.date() != d:
                            avisos.append(f"{d:%d/%m/%Y}: a célula mostra {v:%d/%m/%Y} (usei a posição no calendário).")
                        continue
                    sig = _texto(v)
                    if not re.fullmatch(r"[A-Za-zÇç]{1,5}", sig):
                        continue
                    siglas_mes[d] = sig
            marcas.update(siglas_mes)
            meses.append({"ano": ano, "mes": mes, "informado": informado, "marcado": bool(siglas_mes)})
    if not meses:
        raise EntradaInvalida("Nenhum mês reconhecido na planilha.")
    meses.sort(key=lambda x: (x["ano"], x["mes"]))
    # período: do 1º ao último mês com marcação (meses futuros ainda em branco ficam de fora)
    com = [x for x in meses if x["marcado"]] or meses
    ini = date(com[0]["ano"], com[0]["mes"], 1)
    fim = date(com[-1]["ano"], com[-1]["mes"], _cal.monthrange(com[-1]["ano"], com[-1]["mes"])[1])
    fora = [f"{x['mes']:02d}/{x['ano']}" for x in meses if not (ini <= date(x["ano"], x["mes"], 1) <= fim)]
    excecoes = []
    desconhecidas = set()
    for d, sig in sorted(marcas.items()):
        if not ini <= d <= fim or d.weekday() == 6:
            continue
        tipo, desc = LEGENDA.get(sig.upper(), (None, None))
        da_leg = legenda_arq.get(sig.upper())
        if tipo is None:
            if da_leg is None:
                desconhecidas.add(sig)
            tipo = "sem_aula" if (da_leg and da_leg[1]) else "evento"
        if da_leg:
            desc = da_leg[0]
        if d.weekday() == 5 and tipo not in ("dia_letivo_extra",) and tipo not in NAO_LETIVO:
            continue  # marcação informativa em sábado não letivo
        excecoes.append({"data": d.isoformat(), "codigo": sig, "tipo": tipo, "descricao": desc or sig})
    tipo_dia = {e["data"]: e["tipo"] for e in excecoes}
    for x in meses:
        if not (ini <= date(x["ano"], x["mes"], 1) <= fim):
            x["calculado"] = None
            continue
        n = 0
        for dia in range(1, _cal.monthrange(x["ano"], x["mes"])[1] + 1):
            d = date(x["ano"], x["mes"], dia)
            t = tipo_dia.get(d.isoformat())
            if t in NAO_LETIVO:
                continue
            if d.weekday() < 5 or t == "dia_letivo_extra":
                n += 1
        x["calculado"] = n
        x["confere"] = n == x["informado"]
    if desconhecidas:
        avisos.append("Siglas fora da legenda (tratadas como dia letivo com marcação): " + ", ".join(sorted(desconhecidas)) + ".")
    turno_txt = _rotulo(ws, "TURNO:")
    return {"unidade_texto": _rotulo(ws, "UNIDADE DE ENSINO:"), "turno_texto": turno_txt, "curso_texto": _rotulo(ws, "CURSO:"),
            "periodo": periodo_do_texto(turno_txt), "data_inicio": ini.isoformat(), "data_fim": fim.isoformat(),
            "meses": meses, "fora_do_periodo": fora, "excecoes": excecoes, "avisos": avisos,
            "letivos": sum(x["calculado"] or 0 for x in meses), "nao_conferem": [f"{x['mes']:02d}/{x['ano']}" for x in meses if x.get("confere") is False]}


def periodo_do_texto(t: str | None) -> str | None:
    n = _norm(t)
    if "noturn" in n or n == "n":
        return "noturno"
    if any(x in n for x in ("diurn", "matutin", "vespertin", "integral", "manha", "tarde")):
        return "diurno"
    return None


def _casar_unidade(db: Session, texto: str | None, unidades_ok) -> list[Unidade]:
    """Unidades cujo nome (ou código) aparece no texto da planilha — ex.: "... - SENAI Vitória" casa com "Vitória"."""
    alvo = _norm(texto)
    if not alvo:
        return []
    achadas = []
    for u in db.scalars(select(Unidade).where(Unidade.ativo.is_(True))):
        if unidades_ok is not None and u.id not in unidades_ok:
            continue
        nomes = [x for x in (_norm(u.nome), _norm(u.codigo)) if x and len(x) >= 3]
        pontos = max((len(n) for n in nomes if n in alvo or alvo in n), default=0)
        if not pontos:  # palavras significativas do nome da unidade contidas no texto
            pal = [p for p in re.findall(r"\w{4,}", _norm(u.nome)) if p not in ("senai", "centro", "unidade", "educacao", "tecnologia")]
            if pal and all(p in alvo for p in pal):
                pontos = sum(len(p) for p in pal)
        if pontos:
            achadas.append((pontos, u))
    achadas.sort(key=lambda x: -x[0])
    return [u for p, u in achadas if p == achadas[0][0]] if achadas else []


def _existente(db: Session, unidade_id: int | None, periodo: str | None, turma_id: int | None, ini: date, fim: date) -> Calendario | None:
    q = select(Calendario).where(Calendario.ativo.is_(True))
    if turma_id:
        q = q.where(Calendario.turma_id == turma_id)
    else:
        q = q.where(Calendario.unidade_id == unidade_id, Calendario.turma_id.is_(None),
                    Calendario.periodo == periodo if periodo else Calendario.periodo.is_(None),
                    Calendario.data_inicio <= fim, Calendario.data_fim >= ini)
    return db.scalars(q.order_by(Calendario.data_inicio.desc())).first()


def importar(db: Session, ctx, conteudo: bytes, arquivo: str | None = None, unidade_id: int | None = None, periodo: str | None = None,
             turma_id: int | None = None, confirmar: bool = False, nome: str | None = None) -> dict:
    """Prévia (confirmar=False) ou gravação do calendário. Para a unidade (por turno) ou só para uma turma."""
    lido = ler(conteudo)
    ini, fim = date.fromisoformat(lido["data_inicio"]), date.fromisoformat(lido["data_fim"])
    turma = None
    if turma_id:
        turma = db.get(Turma, int(turma_id))
        if turma is None:
            raise NaoEncontrado("Turma não encontrada.")
        ctx.exigir_unidade(turma.unidade_id)
        unidade_id, periodo = turma.unidade_id, None
    candidatas = []
    if not unidade_id:
        candidatas = _casar_unidade(db, lido["unidade_texto"], ctx.unidades)
        if len(candidatas) == 1:
            unidade_id = candidatas[0].id
    if unidade_id:
        ctx.exigir_unidade(int(unidade_id))
    if not turma:
        periodo = periodo or lido["periodo"]
        if periodo not in (None, "", "diurno", "noturno"):
            raise EntradaInvalida("Turno do calendário: diurno ou noturno (vazio = todos os turnos).")
        periodo = periodo or None
    u = db.get(Unidade, int(unidade_id)) if unidade_id else None
    existente = _existente(db, u.id if u else None, periodo, turma.id if turma else None, ini, fim) if (u or turma) else None
    nome = (nome or "").strip() or (f"Calendário {turma.codigo} {ini.year}" if turma else
                                    f"Calendário {ini.year}{'/' + str(fim.year) if fim.year != ini.year else ''} — "
                                    f"{(periodo or 'todos os turnos').capitalize()}{' — ' + u.nome if u else ''}")
    previa = {**lido, "unidade_id": u.id if u else None, "unidade": u.nome if u else None,
              "candidatas": [{"id": x.id, "nome": x.nome} for x in candidatas], "periodo": periodo,
              "turma": {"id": turma.id, "codigo": turma.codigo} if turma else None, "nome": nome,
              "substitui": {"id": existente.id, "nome": existente.nome,
                            "marcacoes": len(db.scalars(select(CalendarioExcecao.id).where(CalendarioExcecao.calendario_id == existente.id)).all())}
              if existente else None}
    if not confirmar:
        return {"previa": previa, "gravado": False}
    if not u:
        raise EntradaInvalida("Escolha a unidade do calendário (não identifiquei pelo nome da planilha).")
    cal = existente
    antes = auditoria.snapshot(cal) if cal else None
    if cal is None:
        cal = Calendario(unidade_id=u.id, ativo=True, dias_letivos=[0, 1, 2, 3, 4, 5])
        db.add(cal)
    cal.nome, cal.data_inicio, cal.data_fim, cal.periodo = nome[:200], ini, fim, periodo
    cal.turma_id = turma.id if turma else None
    cal.origem = (arquivo or "planilha")[:200]
    db.flush()
    # reimportar substitui as marcações deste calendário (as de outros calendários não são tocadas)
    db.execute(delete(CalendarioExcecao).where(CalendarioExcecao.calendario_id == cal.id))
    for e in lido["excecoes"]:
        db.add(CalendarioExcecao(calendario_id=cal.id, data=date.fromisoformat(e["data"]), tipo=e["tipo"], codigo=e["codigo"],
                                 descricao=(e["descricao"] or "")[:300], ativo=True))
    if turma:
        turma.calendario_id, turma.calendario_modo = cal.id, "proprio"
    db.flush()
    auditoria.registrar(db, ctx, "calendario.importar", "calendarios", cal.id, antes=antes,
                        depois={**auditoria.snapshot(cal), "marcacoes": len(lido["excecoes"])})
    return {"previa": previa, "gravado": True, "calendario_id": cal.id}


def resumo_da_turma(db: Session, turma: Turma) -> dict:
    """Qual calendário vale para a turma e as opções (seguir a escola ou o próprio)."""
    from app.models import Turno
    from app.services.calendario import Calendarios, periodo_do_turno
    tu = db.get(Turno, turma.turno_id) if turma.turno_id else None
    per = periodo_do_turno(tu.codigo if tu else None)
    cal = Calendarios(db).calendario_da_turma(turma)
    proprio = db.get(Calendario, turma.calendario_id) if turma.calendario_id else None
    return {"modo": turma.calendario_modo or "escola", "periodo": per,
            "vigente": {"id": cal.id, "nome": cal.nome, "data_inicio": cal.data_inicio.isoformat(), "data_fim": cal.data_fim.isoformat(),
                        "origem": cal.origem} if cal else None,
            "proprio": {"id": proprio.id, "nome": proprio.nome} if proprio else None}


def definir_modo(db: Session, ctx, turma_id: int, modo: str, calendario_id: int | None = None) -> Turma:
    t = db.get(Turma, turma_id)
    if t is None:
        raise NaoEncontrado("Turma não encontrada.")
    ctx.exigir_unidade(t.unidade_id)
    if modo not in ("escola", "proprio"):
        raise EntradaInvalida("Modo do calendário: escola ou proprio.")
    antes = {"calendario_modo": t.calendario_modo, "calendario_id": t.calendario_id}
    if modo == "proprio":
        cid = calendario_id or t.calendario_id
        c = db.get(Calendario, int(cid)) if cid else None
        if c is None:
            raise EntradaInvalida("Para o calendário próprio, importe a planilha da turma ou escolha um calendário.")
        t.calendario_id = c.id
    t.calendario_modo = modo
    db.flush()
    auditoria.registrar(db, ctx, "turma.calendario", "turmas", t.id, antes=antes,
                        depois={"calendario_modo": t.calendario_modo, "calendario_id": t.calendario_id})
    return t
