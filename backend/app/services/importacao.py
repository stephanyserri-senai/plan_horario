"""Importação de planilhas (XLSX/CSV) em duas etapas: prévia e confirmação.

1. O arquivo é lido, as colunas são mapeadas (sugestão automática por
   sinônimos, ajustável pelo usuário), as referências são resolvidas por
   identificadores confiáveis (códigos/matrículas) e cada linha recebe uma
   ação prevista: criar, atualizar, sem_alteracao ou erro.
2. Na confirmação, tudo é gravado em UMA transação. Aulas passam pela
   validação central; horários de cenários publicados nunca são alterados.

O hash SHA-256 do arquivo identifica reimportações: registros já existentes
são atualizados/ignorados pela chave natural, nunca duplicados.
"""
from __future__ import annotations

import csv
import hashlib
import io
import re
import unicodedata
from datetime import date, datetime, time

from openpyxl import load_workbook
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.errors import ConflitoValidacao, EntradaInvalida, NaoEncontrado
from app.models import (
    Alocacao,
    Ambiente,
    CenarioPlanejamento,
    CompetenciaInstrutor,
    Curso,
    DisponibilidadeInstrutor,
    Importacao,
    Instrutor,
    MatrizCurricular,
    PeriodoHorario,
    TipoAmbiente,
    Turma,
    TurmaUC,
    Turno,
    UCTipoAmbiente,
    Unidade,
    UnidadeCurricular,
)
from app.services import auditoria

DIAS = {"seg": 0, "segunda": 0, "ter": 1, "terca": 1, "qua": 2, "quarta": 2, "qui": 3, "quinta": 3, "sex": 4, "sexta": 4,
        "sab": 5, "sabado": 5, "dom": 6, "domingo": 6}


def norm(s) -> str:
    s = unicodedata.normalize("NFKD", str(s or "")).encode("ascii", "ignore").decode().lower().strip()
    return re.sub(r"[^a-z0-9]+", "_", s).strip("_")


# --------------------------------------------------------------------------- conversões
def _str(v):
    if v is None:
        return None
    s = str(v).strip()
    if isinstance(v, float) and v.is_integer():
        s = str(int(v))
    return s or None


def _int(v):
    if v in (None, ""):
        return None
    return int(float(str(v).replace(",", ".")))


def _float(v):
    if v in (None, ""):
        return None
    return float(str(v).replace(",", "."))


def _date(v):
    if v in (None, ""):
        return None
    if isinstance(v, datetime):
        return v.date()
    if isinstance(v, date):
        return v
    s = str(v).strip()
    for fmt in ("%Y-%m-%d", "%d/%m/%Y", "%d/%m/%y", "%d-%m-%Y"):
        try:
            return datetime.strptime(s, fmt).date()
        except ValueError:
            pass
    raise ValueError(f"data inválida '{s}'")


def _time(v):
    if v in (None, ""):
        return None
    if isinstance(v, time):
        return v
    if isinstance(v, datetime):
        return v.time()
    if isinstance(v, float) and 0 <= v < 1:  # fração de dia do Excel
        m = round(v * 1440)
        return time(m // 60, m % 60)
    s = str(v).strip().lower().replace("h", ":")
    if s.endswith(":"):
        s += "00"
    for fmt in ("%H:%M", "%H:%M:%S"):
        try:
            return datetime.strptime(s, fmt).time()
        except ValueError:
            pass
    raise ValueError(f"horário inválido '{v}'")


def _bool(v):
    if v in (None, ""):
        return None
    return norm(v) in ("1", "sim", "s", "true", "verdadeiro", "x", "yes")


def _dia(v):
    if v in (None, ""):
        return None
    if isinstance(v, (int, float)) or str(v).strip().isdigit():
        n = int(float(v))
        return n - 1 if 1 <= n <= 7 else n  # aceita 1..7 (seg..dom)
    k = norm(v).replace("_feira", "").split("_")[0]
    if k[:3] in DIAS:
        return DIAS[k[:3]]
    raise ValueError(f"dia da semana inválido '{v}'")


def _lista_dias(v):
    """'seg;qua;sex', 'seg a sex', 'seg-sex', '1,2,3'."""
    if v in (None, ""):
        return None
    texto = norm(v).replace("_feira", "")
    m = re.fullmatch(r"([a-z]{3})[a-z]*_(?:a|ate)_([a-z]{3})[a-z]*", texto) or re.fullmatch(r"([a-z]{3})[a-z]*_([a-z]{3})[a-z]*", texto) \
        if re.search(r"_(a|ate)_|^[a-z]{3}[a-z]*_[a-z]{3}[a-z]*$", texto) and not re.search(r"[;,/]", str(v)) else None
    if m:
        d0, d1 = _dia(m.group(1)), _dia(m.group(2))
        return list(range(d0, d1 + 1))
    return [_dia(x) for x in re.split(r"[;,/ ]+", str(v)) if x.strip()]


def _bruto(v):
    """Valor como veio da planilha (as horas são conferidas em services/carga_uc.horas): vazio ≠ zero."""
    if v is None or (isinstance(v, str) and not v.strip()):
        return None
    return v


CONV = {"bruto": _bruto, "str": _str, "int": _int, "float": _float, "date": _date, "time": _time, "bool": _bool, "dia": _dia, "dias": _lista_dias}

# --------------------------------------------------------------------------- especificações
# campo: (tipo, obrigatório, sinônimos)
# gestor imediato e uniforme do instrutor (jaleco em 3 referências, blusa e botina)
CAMPOS_UNIFORME = {
    "gestor_imediato": ("str", False, ["gestor", "gestor_imediato", "gestor_a_imediato"]),
    "jaleco_np": ("str", False, ["jaleco_n_profissional", "jaleco_numeracao_profissional", "jaleco_np"]),
    "jaleco_pmg": ("str", False, ["jaleco_pmg", "jaleco_p_m_g"]),
    "jaleco_num": ("str", False, ["jaleco_1_2_3", "jaleco_123", "jaleco_numero"]),
    "tamanho_blusa": ("str", False, ["numeracao_de_blusa", "numeracao_da_blusa", "blusa", "tamanho_da_blusa"]),
    "numero_botina": ("str", False, ["numeracao_de_botina", "numeracao_da_botina", "botina", "numero_da_botina"]),
}
TAMANHOS_PMG = ("PP", "P", "M", "G", "GG", "XG", "XGG", "EG", "EGG", "G1", "G2", "G3")


def _uniforme(v, d, E):
    """Gestor imediato, jaleco (numeração profissional, P/M/G e 1/2/3), blusa e botina."""
    for k in CAMPOS_UNIFORME:
        x = v.get(k)
        if x in (None, ""):
            continue
        x = str(x).strip()
        if x.endswith(".0"):
            x = x[:-2]
        if k == "jaleco_pmg" and x.upper() not in TAMANHOS_PMG:
            E.append(f"jaleco P/M/G '{x}' inválido: use {', '.join(TAMANHOS_PMG[:6])}…")
            continue
        if k == "jaleco_num" and not x.isdigit():
            E.append(f"jaleco (número do modelo) '{x}' inválido: use um número (ex.: 1, 2, 3, 4…)")
            continue
        d[k] = x.upper()[:10] if k != "gestor_imediato" else x[:120]


SPECS: dict[str, dict] = {
    "unidades": {"chave": ["codigo"], "campos": {
        "codigo": ("str", True, ["cod", "codigo_unidade", "sigla"]), "nome": ("str", True, ["unidade", "nome_unidade"]),
        "endereco": ("str", False, []), "cidade": ("str", False, ["municipio"]), "responsavel": ("str", False, ["gestor"])}},
    "cursos": {"chave": ["codigo"], "campos": {
        "codigo": ("str", True, ["cod_curso", "codigo_curso"]), "nome": ("str", True, ["curso", "nome_curso"]),
        "modalidade": ("str", False, []), "tipo": ("str", False, ["tipo_curso"]), "carga_horaria_total": ("int", False, ["ch", "carga_horaria"]),
        "eixo_tecnologico": ("str", False, ["eixo"]), "unidade_codigo": ("str", False, ["unidade"]), "area": ("str", False, ["area_tecnologica"])}},
    "matrizes": {"chave": ["curso_codigo", "versao"], "campos": {
        "curso_codigo": ("str", True, ["curso"]), "versao": ("str", True, ["versao_matriz", "matriz"]),
        "vigencia_inicio": ("date", False, ["vigencia"])}},
    "ucs": {"chave": ["curso_codigo", "versao", "codigo"], "campos": {
        "curso_codigo": ("str", True, ["curso"]), "versao": ("str", True, ["versao_matriz", "matriz"]),
        "codigo": ("str", True, ["cod_uc", "codigo_uc"]), "nome": ("str", True, ["uc", "unidade_curricular", "nome_uc"]),
        "carga_horaria_total": ("int", True, ["ch", "carga_horaria", "ch_total"]), "ch_teorica": ("int", False, []), "ch_pratica": ("int", False, []),
        "duracao_bloco_periodos": ("int", False, ["periodos_por_encontro", "bloco"]), "encontros_semanais": ("int", False, ["encontros"]),
        "sequencia": ("int", False, ["ordem"]), "tipos_ambiente": ("str", False, ["tipo_ambiente", "ambiente_tipo"]),
        "certificacao_exigida": ("str", False, ["certificacao"]), "divide_grupos": ("bool", False, []), "capacidade_max": ("int", False, [])}},
    "turmas": {"chave": ["codigo"], "campos": {
        "codigo": ("str", False, ["turma", "cod_turma", "codigo_turma", "codigo_da_turma"]), "nome": ("str", False, ["nome_turma", "nome_da_turma"]),
        "curso_codigo": ("str", False, ["curso", "codigo_do_curso"]), "versao": ("str", False, ["versao_matriz", "matriz", "versao_da_matriz"]),
        "oferta": ("str", False, ["publico_versao_do_curso", "publico_versao", "publico", "versao_do_curso", "tipo_de_oferta", "oferta"]),
        "unidade_codigo": ("str", True, ["unidade"]), "turno_codigo": ("str", False, ["turno"]), "qtd_alunos": ("int", False, ["alunos", "quantidade_alunos"]),
        "data_inicio": ("date", False, ["inicio"]), "data_fim": ("date", False, ["fim", "termino"]), "dias_possiveis": ("dias", False, ["dias", "dias_de_aula"]),
        "dias_ead": ("dias", False, ["dias_ead", "dias_ead_turma_80_20", "ead"]), "num_grupos": ("int", False, ["grupos"]), "area": ("str", False, ["area_tecnologica"])}},
    "turma_ucs": {"chave": ["turma_codigo", "uc_codigo"], "campos": {
        "turma_codigo": ("str", True, ["turma"]), "uc_codigo": ("str", True, ["uc", "codigo_uc"]), "situacao": ("str", False, []),
        "data_inicio": ("date", False, ["inicio"]), "data_limite": ("date", False, ["limite", "fim"]), "ch_realizada": ("float", False, ["realizada"])}},
    "instrutores": {"chave": ["matricula"], "campos": {
        "matricula": ("str", True, ["registro", "identificacao", "id_institucional"]), "nome": ("str", True, ["instrutor", "docente", "professor"]),
        "email": ("str", False, ["e_mail"]), "unidade_codigo": ("str", True, ["unidade"]), "carga_horaria_contratual": ("float", False, ["ch_contratual", "jornada"]),
        "limite_ch_letiva": ("float", False, ["ch_letiva", "limite_letivo"]), "areas_competencia": ("str", False, ["areas"]),
        "area": ("str", False, ["area_tecnologica"]), "modalidade": ("str", False, ["vinculo"]),
        "nivel": ("str", False, ["nivel_do_instrutor"]), **CAMPOS_UNIFORME}},
    "competencias": {"chave": ["matricula", "uc_codigo"], "campos": {
        "matricula": ("str", True, ["instrutor"]), "uc_codigo": ("str", True, ["uc"]), "curso_codigo": ("str", False, ["curso"]),
        "versao": ("str", False, ["matriz"]), "nivel": ("str", False, []), "valido_ate": ("date", False, ["validade"])}},
    "ambientes": {"chave": ["codigo"], "campos": {
        "codigo": ("str", True, ["sala", "cod_ambiente", "codigo_da_sala"]), "nome": ("str", True, ["ambiente", "nome_ambiente", "nome_da_sala"]),
        "unidade_codigo": ("str", True, ["unidade"]),
        "tipo_codigo": ("str", True, ["tipo", "tipo_ambiente", "tipo_de_ambiente"]), "capacidade_fisica": ("int", True, ["capacidade", "lugares", "capacidade_maxima_lugares"]),
        "capacidade_operacional": ("int", False, ["capacidade_recomendada", "capacidade_recomendada_alunos"]), "predio": ("str", False, ["bloco", "predio_bloco"]),
        "acessivel": ("bool", False, ["acessibilidade", "acessivel_pcd"]), "especializado": ("bool", False, ["laboratorio_especializado"]),
        "tempo_preparacao_min": ("int", False, ["preparacao_entre_aulas_min"]),
        "area": ("str", False, ["area_tecnologica", "areas", "areas_que_usam"])}},
    # ---- planilhas únicas (cada linha grava também os registros ligados a ela)
    "estrutura_curricular": {"chave": ["curso_codigo", "versao", "oferta", "uc_codigo"], "campos": {
        "curso_codigo": ("str", True, ["codigo_do_curso", "cod_curso"]), "curso_nome": ("str", True, ["nome_do_curso", "curso"]),
        "area": ("str", True, ["area_tecnologica"]), "modalidade": ("str", False, []), "tipo_curso": ("str", False, ["tipo_do_curso", "tipo_de_curso"]),
        "ch_curso": ("int", False, ["carga_horaria_do_curso_h", "carga_horaria_do_curso"]), "versao": ("str", False, ["versao_da_matriz", "matriz"]),
        "oferta": ("str", False, ["publico_versao_do_curso", "publico_versao", "publico", "versao_do_curso", "tipo_de_oferta", "oferta"]),
        "uc_codigo": ("str", True, ["codigo_da_uc", "codigo_da_unidade_curricular", "cod_uc"]),
        "uc_nome": ("str", True, ["nome_da_uc", "unidade_curricular", "nome_da_unidade_curricular"]),
        "carga_horaria_total": ("bruto", True, ["carga_horaria_da_uc_h", "carga_horaria_da_uc", "ch_da_uc", "carga_horaria_total_da_uc_h",
                                                "carga_horaria_total_da_uc"]),
        "uc_modalidade": ("str", False, ["modalidade_da_uc", "modalidade_uc"]),
        "carga_ead": ("bruto", False, ["carga_horaria_ead_h", "carga_horaria_ead", "ch_ead", "carga_ead_h", "horas_ead"]),
        "carga_presencial": ("bruto", False, ["carga_horaria_presencial_h", "carga_horaria_presencial", "ch_presencial", "carga_presencial_h",
                                               "horas_presenciais"]),
        "carga_teorica": ("bruto", False, ["carga_horaria_teorica_h", "carga_horaria_teorica", "ch_teorica", "carga_teorica_h"]),
        "carga_pratica": ("bruto", False, ["carga_horaria_pratica_h", "carga_horaria_pratica", "ch_pratica", "carga_pratica_h"]),
        "encontros_semanais": ("int", False, ["dias_de_aula_por_semana", "encontros_por_semana"]),
        "tipos_ambiente": ("str", False, ["tipo_de_sala_exigido", "tipos_de_ambiente"]), "sequencia": ("int", False, ["ordem_na_matriz"]),
        "prerequisitos": ("str", False, ["pre_requisitos_codigos_das_ucs", "pre_requisitos"]),
        "certificacao_exigida": ("str", False, ["certificacao_exigida_do_instrutor"]),
        "categoria": ("str", False, ["categoria_da_uc", "categoria_da_uc_tecnica_ou_transversal", "uc_transversal"])}},
    "levantamento_instrutores": {"chave": ["matricula"], "campos": {
        "matricula": ("str", True, ["matricula_ou_registro"]), "nome": ("str", True, ["nome_completo", "instrutor"]), "email": ("str", False, ["e_mail"]),
        "unidade": ("str", True, ["unidade_principal"]), "area": ("str", True, ["areas_em_que_atua", "areas"]),
        "modalidade": ("str", False, ["modalidade_do_instrutor", "vinculo"]),
        "nivel": ("str", False, ["nivel_do_instrutor", "nivel_basico_ou_tecnico"]),
        "carga_horaria_contratual": ("float", False, ["carga_horaria_contratual_h_semana", "jornada"]),
        "limite_ch_letiva": ("float", False, ["limite_de_aulas_por_semana_h", "limite_letivo"]),
        "max_horas_dia": ("float", False, ["maximo_de_horas_por_dia"]),
        "turnos": ("str", False, ["turnos_de_trabalho", "turnos_disponiveis"]), "dias": ("dias", False, ["dias_disponiveis"]),
        "sabado": ("str", False, ["sabado_m_v_ou_mv", "turnos_de_sabado", "aula_no_sabado"]),
        "ucs_pleno": ("str", False, ["ucs_que_ministra_codigos", "ucs_que_ministra"]),
        "ucs_parcial": ("str", False, ["ucs_que_ministra_em_partes_codigos", "ucs_em_partes", "ucs_que_ministra_sob_supervisao_codigos", "ucs_sob_supervisao"]),
        "certificacoes": ("str", False, ["certificacoes_ex_nr_10"]), "areas_competencia": ("str", False, ["formacao_e_especialidades", "especialidades"]),
        **CAMPOS_UNIFORME}},
    "disponibilidade_instrutores": {"chave": ["matricula", "dia_semana", "hora_inicio"], "campos": {
        "matricula": ("str", True, ["instrutor"]), "dia_semana": ("dia", True, ["dia"]), "hora_inicio": ("time", True, ["inicio"]),
        "hora_fim": ("time", True, ["fim"])}},
    "aulas": {"chave": ["turma_codigo", "uc_codigo", "data", "dia_semana", "hora_inicio", "grupo"], "campos": {
        "turma_codigo": ("str", True, ["turma"]), "uc_codigo": ("str", True, ["uc", "disciplina", "unidade_curricular"]),
        "matricula": ("str", False, ["instrutor_matricula"]), "instrutor_nome": ("str", False, ["instrutor", "docente", "professor"]),
        "ambiente_codigo": ("str", False, ["ambiente", "sala"]), "data": ("date", False, []), "dia_semana": ("dia", False, ["dia"]),
        "hora_inicio": ("time", True, ["inicio", "horario_inicio"]), "hora_fim": ("time", True, ["fim", "horario_fim", "termino"]),
        "grupo": ("int", False, []), "turno": ("str", False, [])}},
}


def ler_arquivo(nome: str, conteudo: bytes) -> dict[str, list[dict]]:
    """Retorna {nome_planilha: [linhas como dict]}. CSV vira uma planilha."""
    folhas = {}
    if nome.lower().endswith((".xlsx", ".xlsm")):
        wb = load_workbook(io.BytesIO(conteudo), data_only=True, read_only=True)
        for ws in wb.worksheets:
            linhas = list(ws.iter_rows(values_only=True))
            # cabeçalho = primeira linha com ao menos 2 células preenchidas
            idx = next((i for i, l in enumerate(linhas) if sum(1 for c in l if c not in (None, "")) >= 2), None)
            if idx is None:
                continue
            cab = [str(c).strip() if c is not None else f"col{j}" for j, c in enumerate(linhas[idx])]
            dados = [dict(zip(cab, l)) for l in linhas[idx + 1:] if any(c not in (None, "") for c in l)]
            folhas[ws.title] = dados
    elif nome.lower().endswith((".csv", ".txt")):
        texto = conteudo.decode("utf-8-sig", errors="replace")
        try:
            dialeto = csv.Sniffer().sniff(texto[:4096], delimiters=";,\t")
        except csv.Error:
            dialeto = csv.excel
        folhas["csv"] = [dict(r) for r in csv.DictReader(io.StringIO(texto), dialect=dialeto)]
    else:
        raise EntradaInvalida("Formato não suportado. Use .xlsx ou .csv.")
    return folhas


def sugerir_mapeamento(tipo: str, cabecalhos: list[str]) -> dict[str, str | None]:
    """1ª passada: nome normalizado idêntico; 2ª: todos os termos do sinônimo
    contidos no cabeçalho (ex.: 'Nome do instrutor' → nome). O usuário revisa."""
    campos = SPECS[tipo]["campos"]
    mapa = {c: None for c in campos}
    usados = set()
    ncab = {norm(c): c for c in cabecalhos}
    for campo, (_t, _o, sin) in campos.items():
        for cand in [campo, *sin]:
            if norm(cand) in ncab and ncab[norm(cand)] not in usados:
                mapa[campo] = ncab[norm(cand)]
                usados.add(mapa[campo])
                break
    for campo, (_t, _o, sin) in campos.items():
        if mapa[campo]:
            continue
        for cand in [campo, *sin]:
            termos = set(norm(cand).split("_"))
            achado = next((orig for n, orig in ncab.items() if orig not in usados and termos <= set(n.split("_"))), None)
            if achado:
                mapa[campo] = achado
                usados.add(achado)
                break
    return mapa


def detectar_tipo(cabecalhos: list[str]) -> str:
    melhor, pts = None, -1
    for tipo in SPECS:
        m = sugerir_mapeamento(tipo, cabecalhos)
        obrig = [c for c, (_t, o, _s) in SPECS[tipo]["campos"].items() if o]
        if any(m[c] is None for c in obrig):
            continue
        p = sum(1 for v in m.values() if v)
        if p > pts:
            melhor, pts = tipo, p
    if melhor is None:
        raise EntradaInvalida("Não foi possível identificar o tipo da planilha pelos cabeçalhos; selecione o tipo e ajuste o mapeamento.")
    return melhor


# --------------------------------------------------------------------------- resolução
# Turnos são M, V e N (matutino, vespertino, noturno); no sábado, M (09–13, código "S") e V (14–18, código "SV").
ALIAS_TURNO = {"m": "M", "manha": "M", "matutino": "M", "t": "V", "tarde": "V", "v": "V", "vespertino": "V",
               "n": "N", "noite": "N", "noturno": "N", "s": "S", "sabado": "S", "sabado m": "S", "sabado manha": "S",
               "matutino (sabado)": "S", "sv": "SV", "sabado v": "SV", "sabado tarde": "SV", "vespertino (sabado)": "SV"}


def _sem_acento_min(txt) -> str:
    import unicodedata
    t = unicodedata.normalize("NFKD", str(txt or "")).encode("ascii", "ignore").decode().lower()
    return " ".join(t.replace("-", " ").split())


class Resolvedor:
    def __init__(self, db: Session):
        self.db = db
        self.c = {}

    def _get(self, k, fn):
        if k not in self.c:
            self.c[k] = fn()
        return self.c[k]

    def unidade(self, cod):
        def busca():
            alvo = norm(cod)
            return next((u.id for u in self.db.scalars(select(Unidade)) if alvo in (norm(u.codigo), norm(u.nome), norm(u.nome.replace("Unidade ", "")))), None)
        return self._get(("u", cod), busca)

    def ucs_por_codigo(self, cod):
        return self._get(("ucc", cod), lambda: self.db.scalars(select(UnidadeCurricular.id).where(func.lower(UnidadeCurricular.codigo) == cod.lower(),
                                                                                               UnidadeCurricular.ativo.is_(True))).all())

    def area(self, nome_ou_cod):
        def busca():
            from app.models import Area
            alvo = norm(nome_ou_cod)
            return next(((a.id, a.unidade_id) for a in self.db.scalars(select(Area)) if alvo in (norm(a.codigo), norm(a.nome))), None)
        return self._get(("a", nome_ou_cod), busca)

    def curso(self, cod):
        return self._get(("c", cod), lambda: self.db.scalar(select(Curso.id).where(func.lower(Curso.codigo) == cod.lower())))

    def matriz(self, curso_cod, versao, oferta=None):
        """Versão da matriz do curso; com o público/versão (ex.: PAGANTE, SEDU, SESI, EMP, QGR), a daquele público."""
        cid = self.curso(curso_cod) if curso_cod else None
        of = (oferta or "").strip().upper() or None

        def busca():
            ms = self.db.execute(select(MatrizCurricular.id, MatrizCurricular.tipo_oferta).where(
                MatrizCurricular.curso_id == cid, MatrizCurricular.versao == versao)).all()
            if of:
                return next((i for i, t in ms if (t or "").upper() == of), None)
            return next((i for i, t in ms if not t), None) or (ms[0][0] if len(ms) == 1 else None)
        return self._get(("m", cid, versao, of), busca if cid else (lambda: None))

    def turno(self, unidade_id, cod):
        cod = ALIAS_TURNO.get(_sem_acento_min(cod), cod)
        return self._get(("t", unidade_id, cod), lambda: self.db.scalar(select(Turno.id).where(Turno.unidade_id == unidade_id, (func.lower(Turno.codigo) == cod.lower()) | (func.lower(Turno.nome) == cod.lower()))))

    def tipo_amb(self, cod):
        return self._get(("ta", cod), lambda: self.db.scalar(select(TipoAmbiente.id).where((func.lower(TipoAmbiente.codigo) == cod.lower()) | (func.lower(TipoAmbiente.nome) == cod.lower()))))

    def turma(self, cod):
        return self._get(("tu", cod), lambda: self.db.scalars(select(Turma).where(func.lower(Turma.codigo) == cod.lower(), Turma.simulacao_id.is_(None))).first())

    def uc_da_turma(self, turma: Turma, cod):
        return self._get(("uct", turma.id, cod), lambda: self.db.scalar(select(UnidadeCurricular.id).where(UnidadeCurricular.matriz_id == turma.matriz_id, func.lower(UnidadeCurricular.codigo) == cod.lower())))

    def instrutor(self, matricula=None, nome=None):
        if matricula:
            return self._get(("i", matricula), lambda: self.db.scalar(select(Instrutor.id).where(Instrutor.matricula == matricula))), None
        if nome:
            ids = self.db.scalars(select(Instrutor.id).where(func.lower(Instrutor.nome) == nome.strip().lower())).all()
            if len(ids) == 1:
                return ids[0], f"Instrutor identificado pelo nome '{nome}' (sem matrícula): revise a correspondência."
            if len(ids) > 1:
                return None, f"Nome '{nome}' corresponde a {len(ids)} instrutores: informe a matrícula."
        return None, None

    def ambiente(self, cod):
        return self._get(("a", cod), lambda: self.db.scalar(select(Ambiente.id).where(func.lower(Ambiente.codigo) == cod.lower())))


# nome das colunas nas mensagens (como aparecem nos modelos de planilha)
ROTULO_COLUNA = {"codigo": "Código", "curso_codigo": "Código do curso", "versao": "Versão da matriz", "unidade_codigo": "Unidade",
                 "data_inicio": "Início", "data_fim": "Término", "nome": "Nome", "matricula": "Matrícula", "uc_codigo": "Código da UC",
                 "turma_codigo": "Código da turma", "area": "Área"}


def _semestre_para(db: Session, ate: date | None) -> tuple[date, date] | None:
    """Período do semestre (cenário de planejamento) em uso: o que contém hoje, senão o mais recente."""
    from app.models import CenarioPlanejamento
    cs = [c for c in db.scalars(select(CenarioPlanejamento).where(CenarioPlanejamento.periodo_inicio.is_not(None),
                                                                  CenarioPlanejamento.periodo_fim.is_not(None)))]
    if not cs:
        return None
    hoje = date.today()
    c = next((c for c in cs if c.periodo_inicio <= hoje <= c.periodo_fim), None) or max(cs, key=lambda c: c.periodo_inicio)
    return c.periodo_inicio, c.periodo_fim


def _completar_turma(db: Session, r: "Resolvedor", v: dict, E: list, A: list) -> list[str]:
    """Turma com dados faltando entra assim mesmo, com o que faltou marcado como pendente (a preencher depois na tela):
    curso pelo nome da turma, término = fim do semestre, código provisório PEND-SIGLA-NN e código repetido no arquivo com sufixo."""
    import unicodedata
    pend: list[str] = []
    norm = lambda t: " ".join("".join(c for c in unicodedata.normalize("NFD", str(t or "")).lower() if unicodedata.category(c) != "Mn").split())  # noqa: E731
    if not v.get("curso_codigo"):
        nome = norm(v.get("nome"))
        cursos = [c for c in db.scalars(select(Curso).where(Curso.ativo.is_(True))) if nome and norm(c.nome) == nome] if nome else []
        if len(cursos) == 1:
            v["curso_codigo"] = cursos[0].codigo
            A.append(f"código do curso vazio: identificado pelo nome ({cursos[0].codigo})")
        else:
            E.append("Código do curso vazio e o nome da turma não identifica um curso cadastrado: informe o curso")
            return pend
    if not v.get("data_fim"):
        sem = _semestre_para(db, None)
        if sem:
            v["data_fim"] = sem[1]
            pend.append("término a confirmar")
            A.append(f"término não informado: usado o fim do semestre ({sem[1]:%d/%m/%Y}) — PENDENTE, ajuste depois")
        else:
            E.append("Término: obrigatório (coluna vazia) — não há semestre cadastrado para usar")
    vistos = r.__dict__.setdefault("_codigos_turma", set())
    if not v.get("codigo"):
        sigla = (v.get("curso_codigo") or "TURMA").upper()
        k = 1
        while f"PEND-{sigla}-{k:02d}" in vistos or r.turma(f"PEND-{sigla}-{k:02d}") is not None:
            k += 1
        v["codigo"] = f"PEND-{sigla}-{k:02d}"
        pend.append("código provisório")
        A.append(f"código da turma vazio: criada como {v['codigo']} — PENDENTE, troque pelo código definitivo")
    elif v["codigo"].lower() in {c.lower() for c in vistos}:
        base, k = v["codigo"], 2
        while f"{base}-{k}".lower() in {c.lower() for c in vistos}:
            k += 1
        v["codigo"] = f"{base}-{k}"
        pend.append("código repetido na planilha")
        A.append(f"código {base} repetido na planilha: esta linha entrou como {v['codigo']} — PENDENTE, confira")
    vistos.add(v["codigo"])
    return pend


def _converter(tipo: str, linha: dict, mapa: dict) -> tuple[dict, list[str]]:
    vals, erros = {}, []
    for campo, (t, obrig, _s) in SPECS[tipo]["campos"].items():
        col = mapa.get(campo)
        bruto = linha.get(col) if col else None
        try:
            v = CONV[t](bruto)
        except (ValueError, TypeError) as e:
            erros.append(f"{campo}: {e}")
            v = None
        if obrig and v in (None, "") and not any(e.startswith(campo) for e in erros):
            erros.append(f"{ROTULO_COLUNA.get(campo, campo)}: obrigatório (coluna vazia)")
        vals[campo] = v
    return vals, erros


def _area(r, v: dict, d: dict, E: list, A: list, obrigatoria: bool = True, multiplas: bool = False):
    """Coluna 'área': nome ou código de uma das áreas fixas, da mesma unidade do registro.
    Para instrutores e ambientes aceita várias (separadas por ';' ou ',') — a primeira é a principal —
    ou 'TODAS' (atende todas as áreas)."""
    texto = (v.get("area") or "").strip()
    if not texto:
        if obrigatoria:
            A.append("área não informada: defina-a depois em Cadastros (coluna 'area', ex.: AUTOMAÇÃO, LOGÍSTICA)")
        return
    if multiplas and norm(texto) in ("todas", "todas_as_areas", "todas as areas"):
        d["todas_areas"] = True
        return
    nomes = [x.strip() for x in re.split(r"[;,|]+", texto) if x.strip()] if multiplas else [texto]
    ids = []
    for nome in nomes:
        achada = r.area(nome)
        if not achada:
            E.append(f"área '{nome}' não existe (use uma das áreas fixas da unidade)")
            return
        area_id, unidade_area = achada
        if d.get("unidade_id") and d["unidade_id"] != unidade_area:
            E.append(f"a área '{nome}' não pertence à unidade informada")
            return
        d.setdefault("unidade_id", unidade_area)
        ids.append(area_id)
    d["area_id"] = ids[0]
    if multiplas:
        d["_areas"] = ids[1:]


def _lista(v) -> list[str]:
    return [x.strip() for x in re.split(r"[;,|\n]+", str(v or "")) if x.strip()]


def _nome_base_curso(nome: str | None) -> str:
    n = norm(re.sub(r"\([^)]*\)", " ", nome or ""))
    n = re.sub(r"^(curso )?(tecnico|tecnica) (em|de) ", "", n.replace("_", " ").strip())
    return re.sub(r"[^a-z0-9]+", " ", n).strip()


def _curso_existente(db, codigo: str, nome: str | None):
    c = db.scalars(select(Curso).where(func.lower(Curso.codigo) == (codigo or "").lower())).first()
    if c is not None:
        return c
    alvo = _nome_base_curso(nome)
    if not alvo:
        return None
    return next((x for x in db.scalars(select(Curso)) if _nome_base_curso(x.nome) == alvo), None)


def _preparar_estrutura(db, r, v, E, A):
    """Uma linha = uma UC; o curso e a matriz são criados/atualizados junto."""
    versao = v["versao"] or "1"
    curso = {"codigo": v["curso_codigo"], "nome": v["curso_nome"]}
    for k_src, k_dst in (("modalidade", "modalidade"), ("tipo_curso", "tipo"), ("ch_curso", "carga_horaria_total")):
        if v.get(k_src) is not None:
            curso[k_dst] = v[k_src]
    oferta = (v.get("oferta") or "").strip().upper()[:30] or None
    if (getattr(r, "opcoes", None) or {}).get("so_novos"):
        # "pular cursos já cadastrados": curso com a mesma sigla ou o mesmo nome (sem "Técnico em" e sem parênteses) fica de fora
        ja = _curso_existente(db, v["curso_codigo"], v["curso_nome"])
        if ja is not None:
            return {"_ignorar": f"curso já cadastrado: {ja.codigo} — {ja.nome}", "_curso": curso, "_versao": versao, "_oferta": oferta}, None, [], []
    _area(r, v, curso, E, A)
    mid = r.matriz(v["curso_codigo"], versao, oferta)
    ex = db.scalars(select(UnidadeCurricular).where(UnidadeCurricular.matriz_id == mid, func.lower(UnidadeCurricular.codigo) == v["uc_codigo"].lower())).first() if mid else None
    d = {"codigo": v["uc_codigo"], "nome": v["uc_nome"], "encontros_semanais": v["encontros_semanais"] or 1, "duracao_bloco_periodos": 4}
    # carga TOTAL = EaD + presencial (modalidade da UC ≠ modalidade do curso, coluna "Modalidade")
    from app.services import carga_uc
    try:
        cg = carga_uc.resolver(v["carga_horaria_total"], v.get("carga_ead"), v.get("carga_presencial"), v.get("uc_modalidade"))
        if cg.get("pendente"):
            regra = (getattr(r, "opcoes", None) or {}).get("distribuicao")
            if regra:
                cg = carga_uc.distribuir(cg["carga_horaria_total"], regra)
                A.append(f"divisão definida na prévia: EaD {cg['carga_horaria_ead']} h, presencial {cg['carga_horaria_presencial']} h")
            else:
                d["_divisao_pendente"] = True
                E.append("planilha sem a divisão EaD/presencial desta UC: defina a distribuição na prévia antes de importar")
        if not cg.get("pendente"):
            d.update(cg)
        else:
            d["carga_horaria_total"] = cg["carga_horaria_total"]
    except carga_uc.ErroCarga as e:
        E.append(str(e))
    # presencial teórica + prática (ex.: SESI/NEM): prática no laboratório da UC, teórica em sala comum
    if d.get("carga_horaria_presencial") is not None and (v.get("carga_teorica") is not None or v.get("carga_pratica") is not None):
        try:
            t = carga_uc.horas(v.get("carga_teorica"), "carga teórica")
            pr = carga_uc.horas(v.get("carga_pratica"), "carga prática")
            pres = d["carga_horaria_presencial"]
            t = pres - pr if t is None else t
            pr = pres - t if pr is None else pr
            if t < 0 or pr < 0 or t + pr != pres:
                E.append(f"teórica ({t:g} h) + prática ({pr:g} h) deve somar a presencial ({pres:g} h)")
            else:
                d["ch_teorica"], d["ch_pratica"] = int(t), int(pr)
        except carga_uc.ErroCarga as e:
            E.append(str(e))
    for k in ("sequencia", "certificacao_exigida"):
        if v.get(k) is not None:
            d[k] = v[k]
    if v.get("categoria"):  # técnica (padrão) ou transversal (qualquer instrutor pode dar)
        cat = norm(v["categoria"])
        if cat.startswith("transvers") or cat in ("sim", "s"):
            d["categoria"] = "transversal"
        elif cat.startswith("tecnic") or cat in ("nao", "n"):
            d["categoria"] = "tecnica"
        else:
            E.append(f"categoria da UC '{v['categoria']}' inválida: use Técnica ou Transversal")
    if ex is not None and mid and db.scalar(select(func.count()).select_from(Turma).where(Turma.matriz_id == mid)):
        if "carga_horaria_total" in d and int(ex.carga_horaria_total) != int(d["carga_horaria_total"]):
            E.append("a matriz já é usada por turmas: para mudar a carga horária, use uma nova versão da matriz (coluna 'Versão da matriz')")
    if ex is not None:
        d["matriz_id"] = ex.matriz_id
    d["_curso"], d["_versao"], d["_oferta"] = curso, versao, oferta
    d["_tipos_nomes"] = _lista(v["tipos_ambiente"])
    for t in d["_tipos_nomes"]:
        if not r.tipo_amb(t):
            A.append(f"tipo de sala '{t}' ainda não existe: será criado")
    d["_prereq"] = _lista(v["prerequisitos"])
    return d, ex, E, A


def _regra_90(d, E):
    """Aulas em no máximo 90% dos turnos da jornada (40 h → 36 h; 20 h → 16 h); vazio = o máximo. Jornada até 44 h por semana."""
    from app.services.regras_aula import MAX_HORAS_SEMANA, teto_letivo
    if not d.get("carga_horaria_contratual"):
        return
    if d["carga_horaria_contratual"] > MAX_HORAS_SEMANA:
        E.append(f"carga contratual de {d['carga_horaria_contratual']:g} h: ninguém pode trabalhar mais de {MAX_HORAS_SEMANA:g} h por semana")
    teto = teto_letivo(d["carga_horaria_contratual"])
    if not teto:
        return
    if d.get("limite_ch_letiva") is None:
        d["limite_ch_letiva"] = teto
    elif d["limite_ch_letiva"] > teto + 1e-6:
        E.append(f"limite de aulas por semana acima de 90% da jornada: com {d['carga_horaria_contratual']:g} h, no máximo {teto:g} h")


def _modalidade(v, d, E):
    m = (v.get("modalidade") or "").strip().lower()
    if m:
        if m not in ("mensalista", "horista"):
            E.append(f"modalidade '{v['modalidade']}' inválida: use Mensalista ou Horista")
        else:
            d["modalidade"] = m


def _nivel(v, d, E):
    """Nível do instrutor: básico (só AIB e qualificações) ou técnico (todas as modalidades)."""
    import unicodedata
    m = "".join(c for c in unicodedata.normalize("NFD", (v.get("nivel") or "").strip().lower()) if unicodedata.category(c) != "Mn")
    if m:
        if m.startswith("basic"):
            d["nivel"] = "basico"
        elif m.startswith("tecnic"):
            d["nivel"] = "tecnico"
        else:
            E.append(f"nível '{v['nivel']}' inválido: use Básico ou Técnico")


def _preparar_levantamento(db, r, v, E, A):
    """Uma linha = um instrutor com áreas, disponibilidade (turnos × dias), competências e certificações."""
    uid = r.unidade(v["unidade"])
    if not uid:
        E.append(f"unidade '{v['unidade']}' não encontrada (use Beira Mar ou Porto)")
    d = {"matricula": v["matricula"], "nome": v["nome"], "unidade_id": uid}
    for k in ("email", "carga_horaria_contratual", "limite_ch_letiva", "max_horas_dia", "areas_competencia"):
        if v.get(k) is not None:
            d[k] = v[k]
    if d.get("limite_ch_letiva") and d.get("carga_horaria_contratual") and d["limite_ch_letiva"] > d["carga_horaria_contratual"]:
        E.append("limite de aulas por semana maior que a carga contratual")
    _regra_90(d, E)
    _modalidade(v, d, E)
    _nivel(v, d, E)
    _uniforme(v, d, E)
    _area(r, v, d, E, A, multiplas=True)
    disp = []
    from app.services.regras_aula import JORNADAS, horas_dia_pela_carga, normalizar_jornada, validar_jornada
    if d.get("max_horas_dia") is None and d.get("carga_horaria_contratual"):
        d["max_horas_dia"] = horas_dia_pela_carga(d["carga_horaria_contratual"])
    if v["turnos"]:
        # turnos de trabalho: M, V ou N (um turno) ou MV / VN (40 h = dois turnos); aceita também "Manhã; Tarde"
        j = normalizar_jornada(str(v["turnos"]))
        erro = "turnos de trabalho inválidos: use M, V, N, MV ou VN" if j is None else validar_jornada(j, d.get("max_horas_dia") or 8)
        if erro:
            E.append(erro[0].lower() + erro[1:] if erro[0].isupper() else erro)
        else:
            dias = v["dias"] if v["dias"] is not None else [0, 1, 2, 3, 4]
            for cod in JORNADAS[j]:
                tid = r.turno(uid, cod) if uid else None
                turno = db.get(Turno, tid) if tid else None
                if not turno:
                    E.append("a unidade não tem os turnos desta jornada cadastrados")
                    continue
                disp += [[dd, turno.hora_inicio.strftime("%H:%M"), turno.hora_fim.strftime("%H:%M")] for dd in dias if dd < 5]
            if uid and r.turno(uid, "I"):  # turmas PFP: quem é da manhã dá 08–12; quem é da tarde, 13–17
                from app.services.regras_aula import janelas_pfp
                disp += [[dd, a, b] for a, b in janelas_pfp(JORNADAS[j]) for dd in dias if dd < 5]
    else:
        A.append("turnos de trabalho não informados: cadastre depois (M, V, N, MV ou VN)")
    # sábado: independente dos turnos de segunda a sexta — M (09–13), V (14–18) ou MV; sem a coluna, "sáb" nos dias vale como M
    bruto_sab = str(v.get("sabado") or "").strip().upper()
    sab = "" if bruto_sab in ("NÃO", "NAO", "-", "NENHUM") else bruto_sab.replace(" ", "").replace(";", "").replace(",", "").replace("E", "")
    if not bruto_sab and 5 in (v["dias"] or []):
        sab = "M"
    if sab and set(sab) - {"M", "V"}:
        E.append(f"sábado '{v.get('sabado')}' inválido: use M (09–13), V (14–18) ou MV")
    elif uid:
        for letra, cod in (("M", "S"), ("V", "SV")):
            if letra in sab:
                tid = r.turno(uid, cod)
                t = db.get(Turno, tid) if tid else None
                if t is None:
                    E.append("a unidade não tem o turno de sábado " + letra)
                else:
                    disp.append([5, t.hora_inicio.strftime("%H:%M"), t.hora_fim.strftime("%H:%M")])
    comps = []
    for col, nivel in (("ucs_pleno", "pleno"), ("ucs_parcial", "parcial")):
        for cod in _lista(v[col]):
            ids = r.ucs_por_codigo(cod)
            if not ids:
                E.append(f"UC '{cod}' não cadastrada: importe antes a estrutura curricular")
            comps += [[i, nivel] for i in ids]
    if not comps:
        A.append("nenhuma UC informada: o instrutor não será sugerido para aulas até ter competências")
    d["_disp"], d["_comp"], d["_cert"] = disp, comps, _lista(v["certificacoes"])
    ex = db.scalars(select(Instrutor).where(Instrutor.matricula == v["matricula"])).first()
    return d, ex, E, A


def _preparar(db: Session, r: Resolvedor, tipo: str, v: dict) -> tuple[dict | None, object | None, list[str], list[str]]:
    """Retorna (dados para o modelo, registro existente, erros, avisos)."""
    E, A = [], []
    if tipo == "unidades":
        ex = db.scalars(select(Unidade).where(func.lower(Unidade.codigo) == v["codigo"].lower())).first()
        if ex is None:
            E.append("as unidades são fixas da instituição (BEIRA-MAR e PORTO); não é possível incluir outra")
        # só dados complementares; código e nome são fixos
        return {k: v[k] for k in ("endereco", "cidade", "responsavel") if v[k] is not None}, ex, E, A
    if tipo == "cursos":
        d = {k: v[k] for k in ("codigo", "nome", "modalidade", "tipo", "carga_horaria_total", "eixo_tecnologico") if v[k] is not None}
        if v["unidade_codigo"]:
            d["unidade_id"] = r.unidade(v["unidade_codigo"]) or E.append(f"unidade '{v['unidade_codigo']}' não cadastrada")
        _area(r, v, d, E, A)
        return d, db.scalars(select(Curso).where(func.lower(Curso.codigo) == v["codigo"].lower())).first(), E, A
    if tipo == "matrizes":
        cid = r.curso(v["curso_codigo"])
        if not cid:
            return None, None, [f"curso '{v['curso_codigo']}' não cadastrado"], A
        ex = db.scalars(select(MatrizCurricular).where(MatrizCurricular.curso_id == cid, MatrizCurricular.versao == v["versao"])).first()
        return {"curso_id": cid, "versao": v["versao"], "vigencia_inicio": v["vigencia_inicio"]}, ex, E, A
    if tipo == "ucs":
        mid = r.matriz(v["curso_codigo"], v["versao"], v.get("oferta"))
        if not mid:
            return None, None, [f"matriz {v['curso_codigo']} v{v['versao']} não cadastrada"], A
        ex = db.scalars(select(UnidadeCurricular).where(UnidadeCurricular.matriz_id == mid, func.lower(UnidadeCurricular.codigo) == v["codigo"].lower())).first()
        if ex and db.scalar(select(func.count()).select_from(Turma).where(Turma.matriz_id == mid)):
            E.append("a matriz já está em uso por turmas: crie uma nova versão da matriz para alterar UCs")
        d = {k: v[k] for k in ("codigo", "nome", "carga_horaria_total", "ch_teorica", "ch_pratica", "duracao_bloco_periodos", "encontros_semanais",
                               "sequencia", "certificacao_exigida", "divide_grupos", "capacidade_max") if v[k] is not None}
        d["matriz_id"] = mid
        tipos = []
        for t in re.split(r"[;,]+", v["tipos_ambiente"] or ""):
            if t.strip():
                tid = r.tipo_amb(t.strip())
                tipos.append(tid) if tid else E.append(f"tipo de ambiente '{t.strip()}' não cadastrado")
        d["_tipos"] = tipos
        return d, ex, E, A
    if tipo == "turmas":
        pend = _completar_turma(db, r, v, E, A)
        if not v.get("curso_codigo"):
            return None, None, E, A
        if not v.get("versao") and v.get("curso_codigo") and r.curso(v["curso_codigo"]):
            # sem a versão: a vigente do curso para o público (como no formulário); várias sem público definido = erro
            from app.api.cadastros import _matriz_padrao
            pub = (v.get("oferta") or "").strip().upper()
            pub = v["oferta"] = SINONIMOS_PUBLICO.get(_sem_acento_min(pub).upper(), pub) if pub else v.get("oferta")
            pub = (pub or "").upper()
            ms = db.scalars(select(MatrizCurricular).where(MatrizCurricular.curso_id == r.curso(v["curso_codigo"]), MatrizCurricular.ativo.is_(True),
                                                           MatrizCurricular.situacao != "encerrada")).all()
            # a versão do curso pode ter nome de cliente (SEDU, PAGANTE) ou de modalidade (QGR, AIB): primeiro o que veio na coluna
            do_pub = [m for m in ms if (m.tipo_oferta or "").upper() == pub] if pub else []
            if not do_pub and len({(x.tipo_oferta or "") for x in ms}) > 1:
                # sem essa versão: modalidade do código da turma e depois o cliente (o da coluna ou o do nome da turma)
                nome_t = v.get("nome") or ""
                if pub and " — " not in nome_t:
                    nome_t = f"{nome_t} — {pub}"
                do_pub = _versao_pelo_cliente(ms, nome_t, A, v.get("codigo") or "")
            if not do_pub and pub:
                do_pub = [m for m in ms if not m.tipo_oferta]  # versão que vale para todos
            m = (next((x for x in do_pub if x.situacao == "vigente"), None) or (do_pub[0] if do_pub else None)) if do_pub else \
                (_matriz_padrao(db, r.curso(v["curso_codigo"])) if len({(x.tipo_oferta or "") for x in ms}) <= 1 else None)
            if m is not None:
                v["versao"], v["oferta"] = m.versao, m.tipo_oferta
                A.append(f"versão da matriz não informada: usada a {m.versao}{' de ' + m.tipo_oferta if m.tipo_oferta else ''}")
        if not v.get("data_inicio"):
            sem = _semestre_para(db, v.get("data_fim"))
            if sem and (not v.get("data_fim") or sem[0] <= v["data_fim"]):
                v["data_inicio"] = sem[0]
                A.append(f"início não informado: usado o início do semestre ({sem[0]:%d/%m/%Y}); ajuste se a turma começou em outra data")
            else:
                E.append("Início: obrigatório (coluna vazia) — não há semestre cadastrado para usar como início")
        if v.get("curso_codigo") and not r.curso(v["curso_codigo"]):
            E.append(f"curso '{v['curso_codigo']}' não cadastrado: importe antes a estrutura curricular (cursos, versões e UCs)")
        elif not v.get("versao"):
            E.append(f"versão da matriz não informada e o curso {v['curso_codigo']} não tem uma versão em uso"
                     + (f" para o público {v['oferta']}" if v.get("oferta") else " (ou tem mais de um público: informe o público)"))
        mid = r.matriz(v["curso_codigo"], v["versao"], v.get("oferta")) if v.get("versao") else None
        if not mid and v.get("versao") and v.get("oferta"):
            # turma com público (ex.: PAGANTE) num curso cuja versão vale para todos os públicos
            mid = r.matriz(v["curso_codigo"], v["versao"], None)
            ms_v = db.scalars(select(MatrizCurricular).where(MatrizCurricular.id == mid)).all() if mid else []
            mid = mid if ms_v and not ms_v[0].tipo_oferta else None
        uid = r.unidade(v["unidade_codigo"])
        if not mid and v.get("versao"):
            pubs = sorted({(t or "") for t in db.scalars(select(MatrizCurricular.tipo_oferta).where(
                MatrizCurricular.curso_id == r.curso(v["curso_codigo"]), MatrizCurricular.versao == v["versao"]))}) if r.curso(v["curso_codigo"]) else []
            if len(pubs) > 1 and not (v.get("oferta") or "").strip():
                E.append(f"o curso {v['curso_codigo']} v{v['versao']} tem desenhos curriculares por público ({', '.join(p or 'todos' for p in pubs)}): "
                         "informe o público da turma na coluna Público / versão do curso")
            else:
                E.append(f"matriz {v['curso_codigo']} v{v['versao']}{' ' + v['oferta'] if v.get('oferta') else ''} não cadastrada")
        if not uid:
            E.append(f"unidade '{v['unidade_codigo']}' não cadastrada")
        d = {"codigo": v["codigo"], "nome": v["nome"] or v["codigo"], "curso_id": r.curso(v["curso_codigo"]), "matriz_id": mid, "unidade_id": uid,
             "data_inicio": v["data_inicio"], "data_fim": v["data_fim"]}
        for k in ("qtd_alunos", "dias_possiveis", "num_grupos", "dias_ead"):
            if v.get(k) is not None:
                d[k] = v[k]
        if d.get("dias_ead"):  # turma 80-20: o dia EAD não é dia de aula presencial
            from app.services.planejamento import dias_com_ead
            d["dias_possiveis"] = dias_com_ead(d.get("dias_possiveis") or [0, 1, 2, 3, 4], d["dias_ead"])
        if v["turno_codigo"] and uid:
            d["turno_id"] = r.turno(uid, v["turno_codigo"]) or E.append(f"turno '{v['turno_codigo']}' não cadastrado na unidade")
        from app.models import Turno as _Turno
        from app.services.regras_institucionais import TURNO_PFP, TURNO_SABADO, eh_pfp, erro_padrao_dias, erro_turno_pfp, oferta_flexivel
        if eh_pfp(v["codigo"]) and uid:  # turma PFP: turno integral (08–12 e 13–17)
            d["turno_id"] = r.turno(uid, TURNO_PFP) or E.append("a unidade não tem o turno integral das turmas PFP (atualização 0011)")
        tn = db.get(_Turno, d["turno_id"]) if d.get("turno_id") else None
        if (erro_pfp := erro_turno_pfp(eh_pfp(v["codigo"]), tn.codigo if tn else None)):
            E.append(erro_pfp)
        if tn is not None and tn.codigo in (TURNO_SABADO, "SV"):
            d["dias_possiveis"], d["dias_ead"] = [5], []
        erro = erro_padrao_dias(d.get("dias_possiveis") or [0, 1, 2, 3, 4], d.get("dias_ead") or [], tn.codigo if tn else None,
                                oferta_flexivel(db, v["codigo"], d.get("curso_id")))
        if erro:
            E.append(erro)
        if v["data_inicio"] and v["data_fim"] and v["data_fim"] < v["data_inicio"]:
            E.append("Término anterior ao Início")
        if pend:
            d["restricoes"] = "PENDENTE (importação): " + "; ".join(pend) + "."
        curso = db.get(Curso, d["curso_id"]) if d.get("curso_id") else None
        if curso and curso.area_id:
            d["area_id"] = curso.area_id  # a turma fica na área do curso; a coluna Área só confere (não recusa a linha)
            if (v.get("area") or "").strip():
                E2: list = []
                _area(r, v, {"unidade_id": d.get("unidade_id")}, E2, [], obrigatoria=False)
                if E2:
                    A.append(f"coluna Área ('{v['area']}') ignorada: a turma fica na área do curso")
        elif curso is not None:  # curso sem área: vale a coluna Área
            _area(r, v, d, E, A, obrigatoria=True)
        return d, r.turma(v["codigo"]), E, A
    if tipo == "turma_ucs":
        t = r.turma(v["turma_codigo"])
        if not t:
            return None, None, [f"turma '{v['turma_codigo']}' não cadastrada"], A
        uid = r.uc_da_turma(t, v["uc_codigo"])
        if not uid:
            return None, None, [f"UC '{v['uc_codigo']}' não pertence à matriz da turma"], A
        ex = db.scalars(select(TurmaUC).where(TurmaUC.turma_id == t.id, TurmaUC.uc_id == uid)).first()
        d = {"turma_id": t.id, "uc_id": uid}
        for k in ("situacao", "data_inicio", "data_limite", "ch_realizada"):
            if v[k] is not None:
                d[k] = v[k]
        return d, ex, E, A
    if tipo == "instrutores":
        uid = r.unidade(v["unidade_codigo"]) or E.append(f"unidade '{v['unidade_codigo']}' não cadastrada")
        d = {k: v[k] for k in ("matricula", "nome", "email", "carga_horaria_contratual", "limite_ch_letiva", "areas_competencia") if v[k] is not None}
        d["unidade_id"] = uid
        _modalidade(v, d, E)
        _nivel(v, d, E)
        _uniforme(v, d, E)
        _regra_90(d, E)
        _area(r, v, d, E, A, multiplas=True)
        return d, db.scalars(select(Instrutor).where(Instrutor.matricula == v["matricula"])).first(), E, A
    if tipo == "competencias":
        iid, aviso = r.instrutor(v["matricula"])
        if not iid:
            E.append(f"instrutor '{v['matricula']}' não cadastrado")
        q = select(UnidadeCurricular.id).where(func.lower(UnidadeCurricular.codigo) == v["uc_codigo"].lower())
        if v["curso_codigo"] and v["versao"]:
            q = q.where(UnidadeCurricular.matriz_id == r.matriz(v["curso_codigo"], v["versao"], v.get("oferta")))
        ucs = db.scalars(q).all()
        if len(ucs) != 1:
            E.append(f"UC '{v['uc_codigo']}' {'não encontrada' if not ucs else 'ambígua (informe curso e versão da matriz)'}")
            return None, None, E, A
        nivel = norm(v["nivel"] or "pleno")
        nivel = {"sim": "pleno", "em_partes": "parcial", "supervisionado": "parcial", "sob_supervisao": "parcial"}.get(nivel, nivel)
        if nivel not in ("pleno", "parcial"):
            E.append(f"nível '{v['nivel']}' inválido: use Sim ou Em partes")
        ex = db.scalars(select(CompetenciaInstrutor).where(CompetenciaInstrutor.instrutor_id == iid, CompetenciaInstrutor.uc_id == ucs[0])).first() if iid else None
        return {"instrutor_id": iid, "uc_id": ucs[0], "nivel": nivel, "valido_ate": v["valido_ate"]}, ex, E, A
    if tipo == "estrutura_curricular":
        return _preparar_estrutura(db, r, v, E, A)
    if tipo == "levantamento_instrutores":
        return _preparar_levantamento(db, r, v, E, A)
    if tipo == "ambientes":
        uid = r.unidade(v["unidade_codigo"]) or E.append(f"unidade '{v['unidade_codigo']}' não cadastrada")
        tid = r.tipo_amb(v["tipo_codigo"])
        d = {"codigo": v["codigo"], "nome": v["nome"], "unidade_id": uid, "tipo_ambiente_id": tid, "capacidade_fisica": v["capacidade_fisica"],
             "capacidade_operacional": v["capacidade_operacional"] or v["capacidade_fisica"]}
        for k in ("predio", "acessivel", "tempo_preparacao_min"):
            if v.get(k) is not None:
                d[k] = v[k]
        if not tid:
            A.append(f"tipo de ambiente '{v['tipo_codigo']}' ainda não existe: será criado")
            d["_novo_tipo"] = {"nome": v["tipo_codigo"], "especializado": bool(v.get("especializado"))}
        if d["capacidade_operacional"] and d["capacidade_fisica"] and d["capacidade_operacional"] > d["capacidade_fisica"]:
            E.append("capacidade operacional maior que a física")
        _area(r, v, d, E, A, multiplas=True)
        return d, db.scalars(select(Ambiente).where(func.lower(Ambiente.codigo) == v["codigo"].lower())).first(), E, A
    if tipo == "disponibilidade_instrutores":
        iid, _ = r.instrutor(v["matricula"])
        if not iid:
            return None, None, [f"instrutor '{v['matricula']}' não cadastrado"], A
        if v["hora_fim"] and v["hora_inicio"] and v["hora_fim"] <= v["hora_inicio"]:
            E.append("hora_fim deve ser posterior a hora_inicio")
        ex = db.scalars(select(DisponibilidadeInstrutor).where(DisponibilidadeInstrutor.instrutor_id == iid,
                                                               DisponibilidadeInstrutor.dia_semana == v["dia_semana"],
                                                               DisponibilidadeInstrutor.hora_inicio == v["hora_inicio"])).first()
        return {"instrutor_id": iid, "dia_semana": v["dia_semana"], "hora_inicio": v["hora_inicio"], "hora_fim": v["hora_fim"]}, ex, E, A
    if tipo == "aulas":
        t = r.turma(v["turma_codigo"])
        if not t:
            return None, None, [f"turma '{v['turma_codigo']}' não cadastrada"], A
        ucid = r.uc_da_turma(t, v["uc_codigo"])
        tuc = db.scalars(select(TurmaUC).where(TurmaUC.turma_id == t.id, TurmaUC.uc_id == ucid)).first() if ucid else None
        if not tuc:
            E.append(f"UC '{v['uc_codigo']}' não está vinculada à turma {t.codigo}")
        iid, aviso = r.instrutor(v["matricula"], v["instrutor_nome"])
        if aviso:
            (A if iid else E).append(aviso)
        if (v["matricula"] or v["instrutor_nome"]) and not iid and not aviso:
            E.append(f"instrutor '{v['matricula'] or v['instrutor_nome']}' não cadastrado")
        aid = r.ambiente(v["ambiente_codigo"]) if v["ambiente_codigo"] else None
        if v["ambiente_codigo"] and not aid:
            E.append(f"ambiente '{v['ambiente_codigo']}' não cadastrado")
        if v["data"] is None and v["dia_semana"] is None:
            E.append("informe a data ou o dia da semana")
        if v["hora_inicio"] and v["hora_fim"] and v["hora_fim"] <= v["hora_inicio"]:
            E.append("hora_fim deve ser posterior a hora_inicio")
        return {"turma_uc_id": tuc.id if tuc else None, "turma_id": t.id, "unidade_id": t.unidade_id, "instrutor_id": iid, "ambiente_id": aid,
                "data": v["data"], "dia_semana": v["dia_semana"] if v["data"] is None else v["data"].weekday(),
                "hora_inicio": v["hora_inicio"], "hora_fim": v["hora_fim"], "grupo": v["grupo"]}, None, E, A
    raise EntradaInvalida(f"Tipo de importação desconhecido: {tipo}")


def _json(d):
    return auditoria._json({k: v for k, v in (d or {}).items() if not k.startswith("_")})


def _resumo_cargas(itens: list[dict]) -> dict:
    """Totais da prévia da estrutura curricular: horas totais, EaD e presenciais por matriz (curso + versão + público),
    UCs sem divisão definida e inconsistências."""
    por: dict = {}
    pend = incons = 0
    for it in itens:
        if it["acao"] == "ignorado":
            continue
        d, v = it.get("dados") or {}, it.get("valores") or {}
        ext = it.get("extras") or {}
        k = (v.get("curso_codigo"), ext.get("_versao") or v.get("versao") or "1", ext.get("_oferta") or (v.get("oferta") or "").upper() or None)
        x = por.setdefault(k, {"curso": k[0], "versao": k[1], "publico": k[2], "ucs": 0, "total": 0, "ead": 0, "presencial": 0,
                               "pendentes": 0, "com_erro": 0, "criar": 0, "atualizar": 0, "sem_alteracao": 0})
        x["ucs"] += 1
        if it["acao"] in ("criar", "atualizar", "sem_alteracao"):
            x[it["acao"]] += 1
        if any("divisão EaD/presencial" in e for e in it["erros"]):
            x["pendentes"] += 1
            pend += 1
        elif it["acao"] == "erro":
            x["com_erro"] += 1
            incons += 1
        x["total"] += int(d.get("carga_horaria_total") or 0)
        x["ead"] += int(d.get("carga_horaria_ead") or 0)
        x["presencial"] += int(d.get("carga_horaria_presencial") or 0)
    mats = sorted(por.values(), key=lambda x: (x["curso"] or "", x["versao"], x["publico"] or ""))
    return {"matrizes": mats, "total": sum(m["total"] for m in mats), "ead": sum(m["ead"] for m in mats),
            "presencial": sum(m["presencial"] for m in mats), "divisao_pendente": pend, "inconsistencias": incons}


def gerar_previa(db: Session, ctx, nome: str, conteudo: bytes, tipo: str | None = None, planilha: str | None = None,
                 mapeamento: dict | None = None, cenario_id: int | None = None, importacao_id: int | None = None,
                 opcoes: dict | None = None) -> Importacao:
    h = hashlib.sha256(conteudo).hexdigest()
    folhas = ler_arquivo(nome, conteudo)
    if not folhas:
        raise EntradaInvalida("Nenhuma planilha com dados foi encontrada.")
    planilha = planilha if planilha in folhas else next(iter(folhas))
    linhas = folhas[planilha]
    cab = list(linhas[0].keys()) if linhas else []
    tipo = tipo or detectar_tipo(cab)
    if tipo not in SPECS:
        raise EntradaInvalida(f"Tipo '{tipo}' inválido. Opções: {', '.join(SPECS)}")
    mapa = {**sugerir_mapeamento(tipo, cab), **(mapeamento or {})}
    r = Resolvedor(db)
    r.opcoes = opcoes or {}
    # correção na tela: só as linhas indicadas (as que ficaram com erro) e valores digitados por campo,
    # validados com as mesmas regras do arquivo
    somente = {int(x) for x in (r.opcoes.get("somente_linhas") or [])}
    correcoes = {int(k): v for k, v in (r.opcoes.get("correcoes") or {}).items() if isinstance(v, dict)}
    itens, vistos = [], {}
    for n, linha in enumerate(linhas, start=2):
        if somente and n not in somente:
            continue
        if any(str(x or "").strip().upper().startswith("EXEMPLO") for x in list(linha.values())[:2]):
            continue  # linhas de exemplo dos modelos
        mapa_l = mapa
        if n in correcoes:
            linha, mapa_l = dict(linha), dict(mapa)
            for campo, valor in correcoes[n].items():
                if campo in SPECS[tipo]["campos"]:
                    col = mapa_l.get(campo) or f"__correcao__{campo}"
                    mapa_l[campo], linha[col] = col, (valor if valor not in ("",) else None)
        vals, erros = _converter(tipo, linha, mapa_l)
        avisos = []
        dados, existente = None, None
        if not erros:
            dados, existente, e2, avisos = _preparar(db, r, tipo, vals)
            erros += e2
        chave = tuple(str(vals.get(k)).lower() for k in SPECS[tipo]["chave"])
        if all(vals.get(k) in (None, "") for k in SPECS[tipo]["chave"]):
            pass  # sem chave (linha já com erro): não compara com as outras
        elif chave in vistos:
            erros.append(f"registro duplicado no arquivo (mesma chave da linha {vistos[chave]})")
        else:
            vistos[chave] = n
        if dados and dados.get("_ignorar"):
            acao, erros, avisos = "ignorado", [], [dados["_ignorar"]]
        elif erros:
            acao = "erro"
        elif tipo == "aulas":
            acao = "criar"
        elif existente is None:
            acao = "criar"
        else:
            atual = auditoria.snapshot(existente)
            mud = {k: v for k, v in _json(dados).items() if not k.startswith("_") and atual.get(k) != v}
            acao = "atualizar" if mud else "sem_alteracao"
        brutos = {c: _texto_bruto(linha.get(mapa_l.get(c))) for c in SPECS[tipo]["campos"]} if acao == "erro" else None
        itens.append({"linha": n, "acao": acao, "erros": erros, "avisos": avisos, "valores": _json(vals), "dados": _json(dados),
                      "brutos": brutos, "corrigida": n in correcoes,
                      "tipos": (dados or {}).get("_tipos"), "areas_extra": (dados or {}).get("_areas"),
                      "extras": {k: v for k, v in (dados or {}).items() if k.startswith("_") and k not in ("_tipos", "_areas")}, "existente_id": getattr(existente, "id", None) if existente is not None else None})
    anterior = db.scalars(select(Importacao).where(Importacao.arquivo_hash == h, Importacao.status == "confirmada")).first()
    resumo = {a: sum(1 for i in itens if i["acao"] == a) for a in ("criar", "atualizar", "sem_alteracao", "erro", "ignorado")}
    if not resumo["ignorado"]:
        resumo.pop("ignorado")
    sugestoes = _sugestoes(db, tipo) if resumo["erro"] else {}
    previa = {"planilhas": list(folhas), "planilha": planilha, "sugestoes": sugestoes, "cabecalhos": cab, "campos": {k: {"tipo": t, "obrigatorio": o} for k, (t, o, _s) in SPECS[tipo]["campos"].items()},
              "itens": itens, "resumo": resumo, "opcoes": opcoes or {},
              **({"cargas": _resumo_cargas(itens)} if tipo == "estrutura_curricular" else {}),
              "arquivo_ja_processado": {"importacao_id": anterior.id, "em": anterior.confirmado_em.isoformat() if anterior.confirmado_em else None} if anterior else None}
    imp = db.get(Importacao, importacao_id) if importacao_id else None
    if imp is None:
        imp = Importacao(arquivo_nome=nome, arquivo_hash=h, criado_por_id=getattr(ctx, "id", None))
        db.add(imp)
    imp.tipo, imp.mapeamento, imp.previa, imp.status, imp.cenario_id = tipo, mapa, previa, "previa", cenario_id
    imp.conteudo = conteudo
    db.flush()
    return imp


def _texto_bruto(v) -> str:
    """Valor da célula como o usuário digitaria (datas em dd/mm/aaaa)."""
    if v is None:
        return ""
    if isinstance(v, datetime):
        v = v.date()
    if isinstance(v, date):
        return v.strftime("%d/%m/%Y")
    if isinstance(v, float) and v.is_integer():
        return str(int(v))
    return str(v).strip()


def _modalidades() -> set[str]:
    """HTC, AIT, AIB, NEM… — modalidade (tipo de oferta, prefixo do código), não público."""
    from app.api.registro import TIPOS_OFERTA
    return {t["valor"] for t in TIPOS_OFERTA} | {"HTC EAD"}


SINONIMOS_PUBLICO = {"GRATUIDADE REGIMENTAL": "QGR", "GRATUIDADE": "QGR", "EMPRESA": "EMP", "CLIENTE BALCAO": "PAGANTE", "BALCAO": "PAGANTE"}


def preferencias_da_turma(cliente: str, codigo_turma: str = "") -> list[str]:
    """Versões do curso a tentar, em ordem, para uma turma sem a versão/público informados.
    Modalidade = prefixo do código (HTC, AIB, AIT, QGR, EMP…); cliente = quem contrata (empresa X, Vale, PMV, SEDU, SESI,
    balcão pagante). A versão do curso pode ter o nome de uma modalidade (ALOG: QGR e AIB) ou de um cliente (ELT: SEDU e
    PAGANTE): tenta primeiro a modalidade do código e depois o que o cliente indica."""
    pref = (codigo_turma or "").split("-")[0].strip().upper()
    c = _sem_acento_min(cliente).upper()
    if "GRATUIDADE" in c or c == "QGR":
        cli = ["QGR"]
    elif re.search(r"\bSEDU\b", c):
        cli = ["SEDU"]
    elif re.search(r"\bSESI\b", c):
        cli = ["SESI"]
    elif not c or "BALCAO" in c or re.search(r"\bPAGANTE\b", c):
        cli = ["PAGANTE", "QGR"]
    else:  # empresa, prefeitura, mista…: AIB/AIT (aprendizagem) ou EMP (qualificação/aperfeiçoamento para empresa)
        cli = ["EMP", "AIB", "AIT"]
    ordem = ([pref] if pref and pref != "PEND" else []) + cli
    return list(dict.fromkeys(ordem))


def _versao_pelo_cliente(ms: list, nome_turma: str, avisos: list, codigo_turma: str = "", tipo_curso: str | None = None) -> list:
    """Curso com mais de uma versão e a turma sem a versão/público: `preferencias_da_turma` decide."""
    pubs = {(m.tipo_oferta or "").upper() for m in ms}
    if not ms:
        return []
    cliente = nome_turma.split(" — ", 1)[1] if " — " in (nome_turma or "") else ""
    escolha = next((p for p in preferencias_da_turma(cliente, codigo_turma) if p in pubs), None)
    if escolha is None and len(pubs) == 1:
        escolha = next(iter(pubs))
    if escolha is None:
        return []
    pref = (codigo_turma or "").split("-")[0].strip().upper()
    avisos.append(f"versão do curso não informada: usada a {escolha or 'para todos'} "
                  + ("(modalidade do código da turma)" if escolha == pref else f"(cliente: {cliente.strip()})" if cliente.strip() else "(turma de balcão)"))
    return [m for m in ms if (m.tipo_oferta or "").upper() == escolha]


def _sugestoes(db: Session, tipo: str) -> dict:
    """Valores aceitos nos campos mais comuns, para a correção na tela: [valor, rótulo]."""
    campos = SPECS[tipo]["campos"]
    sug: dict[str, list] = {}
    cursos = [[c.codigo, f"{c.codigo} — {c.nome}"] for c in db.scalars(select(Curso).where(Curso.ativo.is_(True)).order_by(Curso.codigo))]
    for k in ("curso_codigo",):
        if k in campos:
            sug[k] = cursos
    if "unidade_codigo" in campos:
        sug["unidade_codigo"] = [[u.codigo, f"{u.codigo} — {u.nome}"] for u in db.scalars(select(Unidade).where(Unidade.ativo.is_(True)).order_by(Unidade.codigo))]
    if "turno_codigo" in campos:
        sug["turno_codigo"] = [["M", "M — matutino"], ["V", "V — vespertino"], ["N", "N — noturno"], ["S", "S — sábado manhã"], ["SV", "SV — sábado tarde"]]
    if "oferta" in campos:
        if "curso_codigo" in campos and tipo != "estrutura_curricular":
            # públicos de cada curso: [público, rótulo, sigla do curso] — a tela mostra só os do curso da linha
            q = (select(MatrizCurricular.tipo_oferta, Curso.codigo).join(Curso, Curso.id == MatrizCurricular.curso_id)
                 .where(MatrizCurricular.ativo.is_(True), MatrizCurricular.tipo_oferta.is_not(None)).distinct())
            sug["oferta"] = sorted([[o.upper(), o.upper(), cod] for o, cod in db.execute(q) if o], key=lambda x: (x[2], x[0]))
        else:
            sug["oferta"] = [[o, o] for o in sorted({(x or "").upper() for x in db.scalars(select(MatrizCurricular.tipo_oferta).distinct()) if x})]
    if "versao" in campos and "curso_codigo" in campos and tipo not in ("matrizes", "ucs", "estrutura_curricular"):
        # versões já cadastradas: [versão, rótulo, sigla do curso] — a tela mostra só as do curso da linha
        q = (select(MatrizCurricular, Curso.codigo).join(Curso, Curso.id == MatrizCurricular.curso_id)
             .where(MatrizCurricular.ativo.is_(True), Curso.ativo.is_(True)).order_by(Curso.codigo, MatrizCurricular.versao))
        # [versão, rótulo, sigla do curso, público da versão] — escolher a versão também preenche o público
        from app.models.cadastros import etiqueta_versao
        sug["versao"] = [[m.versao, etiqueta_versao(cod, m.versao, m.tipo_oferta) + (f" — {m.tipo_oferta}" if m.tipo_oferta else " — todos os públicos") + f" ({m.situacao})", cod,
                          (m.tipo_oferta or "").upper()]
                         for m, cod in db.execute(q)]
    if "area" in campos:
        from app.models import Area
        sug["area"] = [[a.nome, a.nome] for a in db.scalars(select(Area).where(Area.ativo.is_(True)).order_by(Area.nome))]
    return sug


def confirmar(db: Session, ctx, importacao_id: int, ignorar_erros: bool = False, correcoes: dict | None = None) -> dict:
    """Grava a importação em uma transação. Com `ignorar_erros`, linhas com
    erro são descartadas (e relatadas); sem ele, qualquer erro impede a gravação."""
    imp = db.scalars(select(Importacao).where(Importacao.id == importacao_id).with_for_update()).first()
    if imp is None:
        raise NaoEncontrado("Importação não encontrada.")
    if imp.status != "previa":
        raise ConflitoValidacao(f"Importação já está '{imp.status}'.")
    itens = imp.previa["itens"]
    erros = [i for i in itens if i["acao"] == "erro"]
    if erros and not ignorar_erros:
        raise ConflitoValidacao(f"{len(erros)} linha(s) com erro. Corrija o arquivo/mapeamento ou confirme ignorando as linhas com erro.",
                                detalhes={"erros": erros[:100]})
    modelos = {"unidades": Unidade, "cursos": Curso, "matrizes": MatrizCurricular, "ucs": UnidadeCurricular, "turmas": Turma, "turma_ucs": TurmaUC,
               "instrutores": Instrutor, "levantamento_instrutores": Instrutor, "competencias": CompetenciaInstrutor, "ambientes": Ambiente, "disponibilidade_instrutores": DisponibilidadeInstrutor}
    rel = {"criados": 0, "atualizados": 0, "sem_alteracao": 0, "ignorados_por_erro": len(erros), "aulas_bloqueadas": [], "avisos": []}
    if imp.tipo == "aulas":
        rel.update(_confirmar_aulas(db, ctx, imp, [i for i in itens if i["acao"] != "erro"]))
    elif imp.tipo == "estrutura_curricular":
        rel.update(_confirmar_estrutura(db, ctx, imp, itens))
    else:
        Modelo = modelos[imp.tipo]
        conv = {c.key: c for c in Modelo.__table__.columns}
        for it in itens:
            if it["acao"] in ("erro", "sem_alteracao"):
                rel["sem_alteracao"] += it["acao"] == "sem_alteracao"
                continue
            dados = {}
            for k, v in it["dados"].items():
                col = conv.get(k)
                if col is not None and v is not None:
                    pt = col.type.python_type if hasattr(col.type, "python_type") else None
                    try:
                        if pt is date and isinstance(v, str):
                            v = date.fromisoformat(v)
                        elif pt is time and isinstance(v, str):
                            v = time.fromisoformat(v)
                    except NotImplementedError:
                        pass
                dados[k] = v
            ext = it.get("extras") or {}
            if imp.tipo == "ambientes" and ext.get("_novo_tipo"):
                dados["tipo_ambiente_id"] = _tipo_ambiente(db, ext["_novo_tipo"]["nome"], ext["_novo_tipo"]["especializado"])
            if it["acao"] == "criar":
                obj = Modelo(**dados)
                db.add(obj)
                db.flush()
                rel["criados"] += 1
                auditoria.registrar(db, ctx, "importacao.criar", Modelo.__tablename__, getattr(obj, "id", None), depois=dados, origem=f"importacao:{imp.id}")
            else:
                obj = db.get(Modelo, it["existente_id"])
                antes = auditoria.snapshot(obj)
                for k, v in dados.items():
                    setattr(obj, k, v)
                rel["atualizados"] += 1
                auditoria.registrar(db, ctx, "importacao.atualizar", Modelo.__tablename__, getattr(obj, "id", None), antes=antes, depois=dados, origem=f"importacao:{imp.id}")
            if imp.tipo == "ucs" and it.get("tipos") is not None:
                db.flush()
                for tid in it["tipos"]:
                    if not db.get(UCTipoAmbiente, (obj.id, tid)):
                        db.add(UCTipoAmbiente(uc_id=obj.id, tipo_ambiente_id=tid))
            if imp.tipo == "turmas":
                db.flush()
                from app.services.epis import sincronizar_turma
                sincronizar_turma(db, obj)  # EPIs do curso entram na turma importada
            if imp.tipo == "levantamento_instrutores":
                _gravar_levantamento(db, obj, ext)
            if imp.tipo == "turmas" and it["acao"] == "criar":
                # mesmas regras do cadastro pela tela: as UCs da matriz viram ofertas da turma
                for uc in db.scalars(select(UnidadeCurricular).where(UnidadeCurricular.matriz_id == obj.matriz_id, UnidadeCurricular.ativo.is_(True))):
                    db.add(TurmaUC(turma_id=obj.id, uc_id=uc.id, situacao="prevista"))
            if imp.tipo in ("instrutores", "ambientes", "levantamento_instrutores") and it.get("areas_extra"):
                from app.models import AmbienteArea, InstrutorArea
                db.flush()
                M, chave = (AmbienteArea, "ambiente_id") if imp.tipo == "ambientes" else (InstrutorArea, "instrutor_id")
                for aid in it["areas_extra"]:
                    if aid != obj.area_id and not db.get(M, (obj.id, aid)):
                        db.add(M(**{chave: obj.id, "area_id": aid}))
            rel["avisos"] += [f"linha {it['linha']}: {a}" for a in it["avisos"]]
    imp.status = "confirmada"
    imp.confirmado_em = datetime.now()
    imp.conteudo = None  # o arquivo não é mantido após a confirmação (apenas hash, prévia e relatório)
    imp.relatorio = rel
    auditoria.registrar(db, ctx, "importacao.confirmar", "importacoes", imp.id, depois={"arquivo": imp.arquivo_nome, "hash": imp.arquivo_hash, **{k: v for k, v in rel.items() if k != "aulas_bloqueadas"}})
    return rel


def _tipo_ambiente(db, nome: str, especializado: bool | None = None) -> int:
    t = db.scalars(select(TipoAmbiente).where((func.lower(TipoAmbiente.nome) == nome.lower()) | (func.lower(TipoAmbiente.codigo) == nome.lower()))).first()
    if t is None:
        esp = especializado if especializado is not None else ("lab" in norm(nome) or "oficina" in norm(nome))
        t = TipoAmbiente(codigo=norm(nome).upper()[:30], nome=nome, especializado=esp)
        db.add(t)
        db.flush()
    return t.id


def _confirmar_estrutura(db: Session, ctx, imp: Importacao, itens: list[dict]) -> dict:
    """Cria/atualiza cursos, matrizes e UCs (com tipos de sala e pré-requisitos) a partir da planilha única."""
    rel = {"criados": 0, "atualizados": 0, "sem_alteracao": 0, "cursos": 0, "matrizes": 0}
    por_matriz: dict[int, dict[str, int]] = {}
    prereqs = []
    criadas: set[int] = set()
    for it in itens:
        if it["acao"] in ("erro", "ignorado"):
            rel["ignorados_ja_cadastrados"] = rel.get("ignorados_ja_cadastrados", 0) + (it["acao"] == "ignorado")
            continue
        ext = it["extras"]
        c = ext["_curso"]
        curso = db.scalars(select(Curso).where(func.lower(Curso.codigo) == c["codigo"].lower())).first()
        if curso is None:
            curso = Curso(situacao="ativo", ativo=True, **c)
            db.add(curso)
            db.flush()
            rel["cursos"] += 1
            auditoria.registrar(db, ctx, "importacao.criar", "cursos", curso.id, depois=c, origem=f"importacao:{imp.id}")
        else:
            for k, v in c.items():
                if v is not None and getattr(curso, k) != v:
                    setattr(curso, k, v)
        of = ext.get("_oferta")
        mat = db.scalars(select(MatrizCurricular).where(MatrizCurricular.curso_id == curso.id, MatrizCurricular.versao == ext["_versao"],
                                                        (func.upper(MatrizCurricular.tipo_oferta) == of) if of else MatrizCurricular.tipo_oferta.is_(None))).first()
        if mat is None:
            mat = MatrizCurricular(curso_id=curso.id, versao=ext["_versao"], tipo_oferta=of, situacao="vigente", ativo=True)
            db.add(mat)
            db.flush()
            rel["matrizes"] += 1
            criadas.add(mat.id)
        dados = dict(it["dados"])
        dados["matriz_id"] = mat.id
        uc = db.scalars(select(UnidadeCurricular).where(UnidadeCurricular.matriz_id == mat.id, func.lower(UnidadeCurricular.codigo) == dados["codigo"].lower())).first()
        # versão já cadastrada (de antes desta importação): a lista de UCs é fixa — não inclui UC nem muda nome, carga ou modalidade
        if mat.id not in criadas and mat.situacao != "rascunho":
            # corrigir só a divisão EaD/presencial (mesma carga total) é permitido; mudar a total, o nome… exige nova versão
            fixos = [k for k in ("codigo", "nome", "carga_horaria_total", "categoria")
                     if k in dados and uc is not None and getattr(uc, k) != dados[k]]
            if "carga_horaria_total" in fixos:
                fixos += [k for k in ("carga_horaria_ead", "carga_horaria_presencial", "modalidade", "divisao_confirmada") if k in dados]
            if uc is None or fixos:
                rel.setdefault("avisos", []).append(
                    f"linha {it['linha']}: a versão {mat.versao} de {curso.codigo} já está cadastrada (lista de UCs fixa); "
                    + ("a UC não foi incluída" if uc is None else f"{', '.join(fixos)} não foi(ram) alterado(s)") + " — crie uma nova versão.")
                if uc is None:
                    continue
                for k in fixos:
                    dados.pop(k, None)
        if uc is None:
            uc = UnidadeCurricular(**dados)
            db.add(uc)
            db.flush()
            rel["criados"] += 1
            auditoria.registrar(db, ctx, "importacao.criar", "unidades_curriculares", uc.id, depois=dados, origem=f"importacao:{imp.id}")
        elif it["acao"] == "sem_alteracao":
            rel["sem_alteracao"] += 1
        else:
            antes = auditoria.snapshot(uc)
            for k, v in dados.items():
                setattr(uc, k, v)
            rel["atualizados"] += 1
            auditoria.registrar(db, ctx, "importacao.atualizar", "unidades_curriculares", uc.id, antes=antes, depois=dados, origem=f"importacao:{imp.id}")
        for nome in ext.get("_tipos_nomes") or []:
            tid = _tipo_ambiente(db, nome)
            if not db.get(UCTipoAmbiente, (uc.id, tid)):
                db.add(UCTipoAmbiente(uc_id=uc.id, tipo_ambiente_id=tid))
        if (uc.carga_horaria_ead or 0) > 0 and not curso.preve_ead:  # o curso passa a prever UCs com EaD (a modalidade do curso não muda)
            curso.preve_ead = True
            rel.setdefault("avisos", []).append(f"{curso.codigo}: marcado como “prevê UCs EAD” (há UC com carga EaD)")
        por_matriz.setdefault(mat.id, {})[uc.codigo.lower()] = uc.id
        prereqs += [(mat.id, uc.id, cod) for cod in ext.get("_prereq") or []]
    db.flush()
    from app.models import UCPrerequisito
    for mid, uc_id, cod in prereqs:
        pre = por_matriz.get(mid, {}).get(cod.lower()) or db.scalar(select(UnidadeCurricular.id).where(
            UnidadeCurricular.matriz_id == mid, func.lower(UnidadeCurricular.codigo) == cod.lower()))
        if pre and pre != uc_id and not db.get(UCPrerequisito, (uc_id, pre)):
            db.add(UCPrerequisito(uc_id=uc_id, prerequisito_id=pre))
        elif not pre:
            rel.setdefault("avisos", []).append(f"pré-requisito '{cod}' não encontrado na mesma matriz")
    rel.setdefault("avisos", [])
    rel["avisos"] += [f"linha {it['linha']}: {a}" for it in itens if it["acao"] != "erro" for a in it["avisos"]]
    return rel


def _gravar_levantamento(db, instrutor, ext: dict):
    """Disponibilidade (substitui a anterior), competências e certificações do levantamento."""
    from app.models import HabilitacaoInstrutor
    db.flush()
    from app.services.notificacoes import notificar
    notificar(db, instrutor.id, "cadastro", "Seu cadastro foi atualizado",
              "A supervisão importou o levantamento de instrutores: áreas, disponibilidade, UCs e certificações podem ter mudado.", "dados")
    if ext.get("_disp"):
        db.execute(DisponibilidadeInstrutor.__table__.delete().where(DisponibilidadeInstrutor.instrutor_id == instrutor.id))
        for dia, ini, fim in ext["_disp"]:
            db.add(DisponibilidadeInstrutor(instrutor_id=instrutor.id, dia_semana=dia, hora_inicio=time.fromisoformat(ini), hora_fim=time.fromisoformat(fim)))
    for uc_id, nivel in ext.get("_comp") or []:
        c = db.scalars(select(CompetenciaInstrutor).where(CompetenciaInstrutor.instrutor_id == instrutor.id, CompetenciaInstrutor.uc_id == uc_id)).first()
        if c is None:
            db.add(CompetenciaInstrutor(instrutor_id=instrutor.id, uc_id=uc_id, nivel=nivel, ativo=True))
        else:
            c.nivel, c.ativo = nivel, True
    for nome in ext.get("_cert") or []:
        if not db.scalars(select(HabilitacaoInstrutor).where(HabilitacaoInstrutor.instrutor_id == instrutor.id,
                                                             func.lower(HabilitacaoInstrutor.nome) == nome.lower())).first():
            db.add(HabilitacaoInstrutor(instrutor_id=instrutor.id, nome=nome, ativo=True))


def _confirmar_aulas(db: Session, ctx, imp: Importacao, itens: list[dict]) -> dict:
    from app.services.alocacao import DadosAula, criar_aula, criar_recorrente, obter_cenario_editavel
    if not imp.cenario_id:
        raise EntradaInvalida("Selecione o cenário (em elaboração) que receberá as aulas importadas.")
    obter_cenario_editavel(db, imp.cenario_id)  # cenários publicados nunca são sobrescritos
    criados, sem_alt, bloqueadas, avisos = 0, 0, [], []
    for it in itens:
        d = it["dados"]
        hi, hf = time.fromisoformat(d["hora_inicio"]), time.fromisoformat(d["hora_fim"])
        if d["data"]:
            dt = date.fromisoformat(d["data"])
            existe = db.scalar(select(func.count()).select_from(Alocacao).where(
                Alocacao.cenario_id == imp.cenario_id, Alocacao.turma_uc_id == d["turma_uc_id"], Alocacao.data == dt,
                Alocacao.inicio == datetime.combine(dt, hi), Alocacao.status != "cancelada"))
            if existe:
                sem_alt += 1
                continue
            sp = db.begin_nested()
            try:
                criar_aula(db, ctx, imp.cenario_id, DadosAula(turma_uc_id=d["turma_uc_id"], data=dt, hora_inicio=hi, hora_fim=hf, grupo=d["grupo"],
                                                              instrutor_id=d["instrutor_id"], ambiente_id=d["ambiente_id"], origem="importacao",
                                                              observacao=f"importação #{imp.id} linha {it['linha']}"))
                sp.commit()
                criados += 1
            except ConflitoValidacao as e:
                sp.rollback()
                bloqueadas.append({"linha": it["linha"], "motivo": e.mensagem, "ocorrencias": (e.detalhes or {}).get("ocorrencias", [])[:5]})
        else:
            p = db.scalars(select(PeriodoHorario).where(PeriodoHorario.unidade_id == d["unidade_id"], PeriodoHorario.hora_inicio == hi)).first()
            if not p:
                bloqueadas.append({"linha": it["linha"], "motivo": f"Nenhum período da unidade inicia às {hi:%H:%M}."})
                continue
            seq = db.scalars(select(PeriodoHorario).where(PeriodoHorario.turno_id == p.turno_id, PeriodoHorario.ordem >= p.ordem).order_by(PeriodoHorario.ordem)).all()
            n = next((k + 1 for k, q in enumerate(seq) if q.hora_fim >= hf), None)
            if n is None or seq[n - 1].hora_fim != hf:
                bloqueadas.append({"linha": it["linha"], "motivo": f"O término {hf:%H:%M} não coincide com o fim de um período do turno."})
                continue
            turma = db.get(Turma, d["turma_id"])
            ja = db.scalar(select(func.count()).select_from(Alocacao).where(
                Alocacao.cenario_id == imp.cenario_id, Alocacao.turma_uc_id == d["turma_uc_id"], Alocacao.status != "cancelada",
                func.extract("isodow", Alocacao.data) == d["dia_semana"] + 1, func.to_char(Alocacao.inicio, "HH24:MI") == hi.strftime("%H:%M")))
            if ja:
                sem_alt += 1
                continue
            sp = db.begin_nested()
            try:
                _atv, criadas, _p, _o = criar_recorrente(db, ctx, imp.cenario_id, DadosAula(
                    turma_uc_id=d["turma_uc_id"], data=turma.data_inicio, periodo_inicio_id=p.id, num_periodos=n, grupo=d["grupo"],
                    instrutor_id=d["instrutor_id"], ambiente_id=d["ambiente_id"], origem="importacao"), d["dia_semana"], turma.data_inicio, turma.data_fim,
                    origem="importacao")
                sp.commit()
                criados += len(criadas)
            except ConflitoValidacao as e:
                sp.rollback()
                bloqueadas.append({"linha": it["linha"], "motivo": e.mensagem, "detalhes": str(e.detalhes)[:500] if e.detalhes else None})
    return {"criados": criados, "sem_alteracao": sem_alt, "aulas_bloqueadas": bloqueadas, "avisos": avisos}
