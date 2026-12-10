"""Registro das entidades de cadastro e seus metadados (usados pela API
genérica e pelo frontend para montar tabelas e formulários)."""
from __future__ import annotations

from sqlalchemy import ARRAY, Boolean, Date, DateTime, Float, Integer, Numeric, String, Text, Time

from app.models import (
    Ambiente, Area, Bloqueio, Calendario, CalendarioExcecao, CompetenciaInstrutor, Curso, DeslocamentoUnidade, DisponibilidadeAmbiente,
    DisponibilidadeInstrutor, HabilitacaoInstrutor, HorarioFuncionamento, Instrutor, InstrutorUnidade, MatrizCurricular, PeriodoHorario,
    Recurso, RecursoAmbiente, Setor, TipoAmbiente, Turma, TurmaUC, Turno, UCPrerequisito, UCRecurso, Unidade, UnidadeCurricular,
)

DIAS_OPCOES = [{"valor": i, "rotulo": d} for i, d in enumerate(["Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado", "Domingo"])]

ENTIDADES: dict[str, dict] = {
    # Unidades e áreas são FIXAS (criadas pela migração 0003): não se inclui, exclui nem renomeia pela aplicação.
    "unidades": {"model": Unidade, "rotulo": "Unidades", "grupo": "Instituição", "label": "{nome}", "busca": ["codigo", "nome", "cidade"],
                 "unidade_col": "id", "opcoes": {"situacao": ["ativa", "inativa"]}, "fixa": True,
                 "travados": ["codigo", "nome", "situacao", "ativo"]},
    "areas": {"model": Area, "rotulo": "Áreas", "grupo": "Instituição", "label": "{nome}", "busca": ["codigo", "nome"], "unidade_col": "unidade_id",
              "fixa": True, "travados": ["codigo", "nome", "unidade_id", "ativo"]},
    "setores": {"model": Setor, "rotulo": "Setores", "grupo": "Instituição", "label": "{nome}", "busca": ["nome", "responsavel"], "unidade_col": "unidade_id"},
    "deslocamentos": {"model": DeslocamentoUnidade, "rotulo": "Deslocamentos entre unidades", "grupo": "Instituição", "label": "{origem_id}→{destino_id}", "busca": []},
    "turnos": {"model": Turno, "rotulo": "Turnos", "grupo": "Calendário", "label": "{nome} – {_unidade}", "busca": ["codigo", "nome"], "unidade_col": "unidade_id"},
    "periodos": {"model": PeriodoHorario, "rotulo": "Períodos / blocos de aula", "grupo": "Calendário", "label": "{ordem}º {hora_inicio}–{hora_fim}",
                 "busca": [], "unidade_col": "unidade_id", "dias": ["dias_semana"]},
    "calendarios": {"model": Calendario, "rotulo": "Calendários acadêmicos", "grupo": "Calendário", "label": "{nome}", "busca": ["nome"],
                    "unidade_col": "unidade_id", "dias": ["dias_letivos"], "opcoes": {"periodo": ["diurno", "noturno"]}},
    "calendario_excecoes": {"model": CalendarioExcecao, "rotulo": "Feriados e exceções", "grupo": "Calendário", "label": "{data} {tipo}",
                            "busca": ["descricao", "tipo", "codigo"], "opcoes": {"tipo": ["feriado", "recesso", "sem_aula", "evento", "dia_letivo_extra", "horario_especial"]}},
    "horarios_funcionamento": {"model": HorarioFuncionamento, "rotulo": "Horários de funcionamento", "grupo": "Calendário", "label": "{dia_semana}",
                               "busca": [], "unidade_col": "unidade_id", "dia": ["dia_semana"]},
    "bloqueios": {"model": Bloqueio, "rotulo": "Bloqueios e indisponibilidades", "grupo": "Calendário", "label": "{alvo_tipo} {alvo_id}",
                  "busca": ["motivo", "tipo"], "opcoes": {"alvo_tipo": ["instrutor", "ambiente", "turma", "unidade", "recurso"],
                                                          "tipo": ["indisponibilidade", "planejamento", "projeto", "manutencao", "atividade_administrativa", "atividade_pedagogica", "evento", "afastamento"]}},
    "cursos": {"model": Curso, "rotulo": "Cursos", "grupo": "Acadêmico", "label": "{codigo} – {nome}", "busca": ["codigo", "nome", "eixo_tecnologico"],
               "unidade_col": "unidade_id", "obrigatorios": ["area_id"], "opcoes": {"contagem_aula": ["relogio", "hora_aula"]}},
    "matrizes": {"model": MatrizCurricular, "rotulo": "Matrizes curriculares", "grupo": "Acadêmico", "label": "{versao}", "busca": ["versao"],
                 "opcoes": {"situacao": ["rascunho", "vigente", "encerrada"]}},
    "ucs": {"model": UnidadeCurricular, "rotulo": "Unidades curriculares", "grupo": "Acadêmico", "label": "{codigo} – {nome}",
            "busca": ["codigo", "nome", "competencias"], "extras": {"tipos_ambiente_ids": {"tipo": "multiref", "ref": "tipos_ambiente", "rotulo": "Tipos de ambiente aceitos"}},
            "opcoes": {"categoria": ["tecnica", "transversal"], "modalidade": ["presencial", "ead", "semipresencial"]}},
    "uc_prerequisitos": {"model": UCPrerequisito, "rotulo": "Pré-requisitos de UCs", "grupo": "Acadêmico", "label": "{uc_id}", "busca": [], "pk": ["uc_id", "prerequisito_id"]},
    "uc_recursos": {"model": UCRecurso, "rotulo": "Equipamentos exigidos por UC", "grupo": "Acadêmico", "label": "{recurso_tipo}", "busca": ["recurso_tipo"],
                    "pk": ["uc_id", "recurso_tipo"]},
    "tipos_ambiente": {"model": TipoAmbiente, "rotulo": "Tipos de ambiente", "grupo": "Ambientes", "label": "{nome}", "busca": ["codigo", "nome"]},
    "ambientes": {"model": Ambiente, "rotulo": "Ambientes", "grupo": "Ambientes", "label": "{codigo} – {nome}", "busca": ["codigo", "nome", "predio", "localizacao"],
                  "unidade_col": "unidade_id", "obrigatorios": ["area_id"], "extras": {"areas_ids": {"tipo": "multiref", "ref": "areas", "rotulo": "Outras áreas em que também atua"}}, "opcoes": {"situacao": ["operacional", "manutencao", "interditado"]}},
    "disponibilidade_ambientes": {"model": DisponibilidadeAmbiente, "rotulo": "Disponibilidade de ambientes", "grupo": "Ambientes", "label": "{dia_semana}",
                                  "busca": [], "dia": ["dia_semana"]},
    "recursos": {"model": Recurso, "rotulo": "Recursos e equipamentos", "grupo": "Ambientes", "label": "{codigo} – {nome}", "busca": ["codigo", "nome", "tipo"],
                 "unidade_col": "unidade_id", "opcoes": {"situacao": ["disponivel", "manutencao", "indisponivel"]}},
    "recursos_ambientes": {"model": RecursoAmbiente, "rotulo": "Equipamentos instalados em ambientes", "grupo": "Ambientes", "label": "{recurso_id}", "busca": []},
    "turmas": {"model": Turma, "rotulo": "Turmas", "grupo": "Acadêmico", "label": "{codigo} – {nome}", "busca": ["codigo", "nome", "restricoes"], "unidade_col": "unidade_id", "obrigatorios": ["area_id"],
               "dias": ["dias_possiveis", "dias_ead"], "ocultar": ["simulacao_id"],
               "extras": {"_numero": {"tipo": "string", "rotulo": "Número da turma"},
                          "_tipo_oferta": {"tipo": "oferta", "rotulo": "Modalidade (tipo de oferta)"}},
               "opcoes": {"situacao": ["planejada", "em_andamento", "concluida", "cancelada"], "calendario_modo": ["escola", "proprio"]}},
    "turma_ucs": {"model": TurmaUC, "rotulo": "Ofertas (turma × UC)", "grupo": "Acadêmico", "label": "{turma_id}/{uc_id}", "busca": [],
                  "opcoes": {"situacao": ["prevista", "ofertada", "em_execucao", "concluida", "pendente", "cancelada"]}},
    "instrutores": {"model": Instrutor, "rotulo": "Instrutores", "grupo": "Instrutores", "label": "{nome} ({matricula})", "busca": ["nome", "matricula", "areas_competencia"],
                    "unidade_col": "unidade_id", "obrigatorios": ["area_id"], "extras": {"areas_ids": {"tipo": "multiref", "ref": "areas", "rotulo": "Outras áreas em que também atua"},
                               "ucs_competencia": {"tipo": "competencias", "rotulo": "UCs que ministra"},
                               "jornada": {"tipo": "jornada", "rotulo": "Turnos de trabalho"}}, "pessoais": ["email"], "opcoes": {"situacao": ["ativo", "afastado", "ferias", "desligado"],
                                                                                                 "modalidade": ["mensalista", "horista"], "nivel": ["tecnico", "basico"],
                                                                                                 "jaleco_pmg": ["PP", "P", "M", "G", "GG", "XG"]}},
    "instrutor_unidades": {"model": InstrutorUnidade, "rotulo": "Unidades de atuação", "grupo": "Instrutores", "label": "{unidade_id}", "busca": [],
                           "pk": ["instrutor_id", "unidade_id"]},
    "competencias": {"model": CompetenciaInstrutor, "rotulo": "Matriz de competências", "grupo": "Instrutores", "label": "{instrutor_id}/{uc_id}",
                     "busca": ["condicoes"], "opcoes": {"nivel": ["pleno", "parcial"]}},
    "habilitacoes": {"model": HabilitacaoInstrutor, "rotulo": "Habilitações e certificações", "grupo": "Instrutores", "label": "{nome}", "busca": ["nome"]},
    "disponibilidade_instrutores": {"model": DisponibilidadeInstrutor, "rotulo": "Disponibilidade de instrutores", "grupo": "Instrutores",
                                    "label": "{dia_semana}", "busca": [], "dia": ["dia_semana"]},
}

# Tipos de oferta usados no código da turma (tipo + sigla do curso + número, ex.: HTC-ELT-12).
TIPOS_OFERTA = [
    {"valor": "HTC", "rotulo": "HTC – Habilitação técnica"},
    {"valor": "AIT", "rotulo": "AIT – Aprendizagem industrial técnica"},
    {"valor": "AIB", "rotulo": "AIB – Aprendizagem industrial básica (com empresa)"},
    {"valor": "QGR", "rotulo": "QGR – Gratuidade Regimental"},
    {"valor": "EMP", "rotulo": "EMP – Qualificação/aperfeiçoamento para empresa"},
    {"valor": "QUA", "rotulo": "QUA – Qualificação profissional"},
    {"valor": "PFP", "rotulo": "PFP – Manhã e tarde (08–12 e 13–17)"},
    {"valor": "HTI", "rotulo": "HTI – Habilitação técnica integrada ao Novo Ensino Médio"},
    {"valor": "NEM", "rotulo": "NEM – SESI Novo Ensino Médio (itinerário V: formação técnica e profissional)"},
    {"valor": "APE", "rotulo": "APE – Aperfeiçoamento"},
    {"valor": "ESP", "rotulo": "ESP – Especialização técnica"},
]

# Tipos de oferta que cabem em cada tipo de curso (cursos.tipo, texto livre: casado por palavras-chave, sem acento, NA ORDEM abaixo —
# "aprendizagem industrial técnica" é aprendizagem, não habilitação técnica). Aprendizagem pode ser técnica (AIT) ou básica (AIB);
# curso técnico → HTC, AIT (aprendizagem técnica, em geral com a versão de PPC da empresa) ou HTI; qualificação → QUA, QGR, EMP, PFP;
# aperfeiçoamento → APE, EMP; especialização → ESP. Tipo de curso desconhecido → todos. ÚNICA fonte desta regra (frontend usa `opcoes`).
OFERTAS_POR_TIPO_CURSO = [(("aprendiz", "tecnic"), ["AIT"]), (("aprendiz", "basic"), ["AIB"]), (("aprendiz",), ["AIB", "AIT"]),
                          (("especializa",), ["ESP"]), (("tecnic",), ["HTC", "AIT", "HTI"]), (("aperfei",), ["APE", "EMP"]),
                          (("qualifica",), ["QUA", "QGR", "EMP", "PFP"]), (("basic",), ["QUA", "QGR", "EMP", "PFP"])]
# Público da versão do PPC que já indica a modalidade. EMP (versão da empresa) num curso técnico = aprendizagem técnica (AIT).
# (EMP só vira AIT em curso técnico; em aprendizagem genérica pode ser AIB ou AIT → quem cadastra escolhe.)
# SEDU é sempre HTC; HTI (técnico integrado ao Novo Ensino Médio) é o SESI.
OFERTA_DO_PUBLICO = {"AIT": ["AIT"], "AIB": ["AIB"], "QGR": ["QGR"], "SESI": ["HTI"], "NEM": ["HTI"], "HTI": ["HTI"], "SEDU": ["HTC"],
                     "PAGANTE": ["HTC", "QUA"]}


def _sem_acento(t: str | None) -> str:
    import unicodedata
    return "".join(c for c in unicodedata.normalize("NFD", (t or "").lower()) if unicodedata.category(c) != "Mn")


def ofertas_do_curso(tipo_curso: str | None) -> list[str] | None:
    """Tipos de oferta permitidos para o tipo de curso; None = sem restrição (tipo vazio ou desconhecido)."""
    t = _sem_acento(tipo_curso)
    for chaves, ofertas in OFERTAS_POR_TIPO_CURSO:
        if all(k in t for k in chaves):
            return ofertas
    return None


def oferta_sugerida(tipo_curso: str | None, publico: str | None) -> str | None:
    """Oferta que se preenche sozinha para a versão escolhida, só quando não há dúvida: a primeira indicada pelo público que o
    curso aceita (EMP em curso técnico → AIT), ou a única que o curso aceita. Senão None: quem cadastra escolhe."""
    permitidas = ofertas_do_curso(tipo_curso)
    if permitidas is None:
        return None  # tipo de curso desconhecido: não adivinha
    pub = (publico or "").strip().upper()
    indicadas = OFERTA_DO_PUBLICO.get(pub, [])
    if pub == "EMP":  # versão do PPC da empresa
        indicadas = ["AIT"] if "HTC" in permitidas else ["EMP"]
    for o in indicadas:
        if o in permitidas:
            return o
    return permitidas[0] if permitidas and len(permitidas) == 1 else None


# Nome da versão do curso (mesma sigla, currículos diferentes): pode ser o CLIENTE (SEDU, PAGANTE = balcão pagante, SESI…)
# ou a MODALIDADE (QGR, AIB, AIT, EMP… — prefixo do código da turma, TIPOS_OFERTA). Sugestões; vale qualquer outro nome.
PUBLICOS_VERSAO = [
    {"valor": "PAGANTE", "rotulo": "PAGANTE – cliente balcão pagante"},
    {"valor": "SEDU", "rotulo": "SEDU – parceria com a Secretaria de Educação"},
    {"valor": "SESI", "rotulo": "SESI – parceria SESI (Novo Ensino Médio)"},
    {"valor": "QGR", "rotulo": "QGR – Gratuidade Regimental"},
    {"valor": "AIB", "rotulo": "AIB – aprendizagem básica (com empresa)"},
    {"valor": "AIT", "rotulo": "AIT – aprendizagem técnica (com empresa)"},
    {"valor": "EMP", "rotulo": "EMP – qualificação/aperfeiçoamento para empresa"},
]

# Formulários enxutos: o que aparece de cara, o que fica em "Mais opções" e (implícito) o que é
# preenchido automaticamente a partir de outro cadastro (não aparece). Entidades sem entrada
# mostram todos os campos.
FORMULARIOS: dict[str, dict] = {
    "cursos": {"principais": ["codigo", "nome", "area_id", "modalidade", "tipo", "carga_horaria_total", "preve_ead", "contagem_aula"],
               "avancados": ["situacao", "turnos_possiveis"],
               "rotulos": {"codigo": "Sigla do curso (ex.: ELT)", "area_id": "Área", "tipo": "Tipo de curso", "preve_ead": "O curso prevê UCs EAD?",
                           "contagem_aula": "Contagem das aulas"},
               "ajuda": {"contagem_aula": "Vazio = padrão da instituição (minutos reais: 55 min de dia, 50 à noite). hora_aula = hora-relógio: "
                                          "cada aula vale 1 h na carga horária. relogio = minutos reais mesmo se o padrão mudar.",
                         "preve_ead": "Marque se a matriz tem UCs a distância: só assim a UC pode ser marcada como EAD (fica fora da grade).",
                         "codigo": "Usada no código das turmas: tipo de oferta + sigla + número = HTC-ELT-12.",
                         "area_id": "A unidade é a da área."}},
    "matrizes": {"principais": ["curso_id", "versao", "tipo_oferta", "vigencia_inicio", "situacao"], "avancados": ["matriz_origem_id"],
                 "rotulos": {"tipo_oferta": "Público / versão do curso (ex.: PAGANTE, SEDU, SESI, EMP, QGR)"},
                 "ajuda": {"tipo_oferta": "O curso tem uma sigla só (ex.: ELT); cada público com currículo próprio — PAGANTE, SEDU, SESI, EMP, QGR… — é uma "
                                          "versão. Vazio = vale para todos."}},
    "ucs": {"principais": ["matriz_id", "codigo", "nome", "carga_horaria_total", "carga_horaria_ead", "carga_horaria_presencial", "ch_teorica", "ch_pratica",
                           "modalidade", "categoria", "encontros_semanais", "tipos_ambiente_ids", "sequencia", "certificacao_exigida"],
            "avancados": ["modulo", "capacidade_min", "capacidade_max", "divide_grupos", "prioridade", "competencias", "restricoes_pedagogicas"],
            "rotulos": {"encontros_semanais": "Dias de aula por semana", "sequencia": "Ordem na matriz", "certificacao_exigida": "Certificação exigida do instrutor",
                        "categoria": "Categoria da UC", "modalidade": "Modalidade da UC",
                        "carga_horaria_total": "Carga horária TOTAL (h)", "carga_horaria_ead": "Carga horária EaD (h)",
                        "carga_horaria_presencial": "Carga horária presencial (h)", "ch_teorica": "Presencial teórica (h) — sala comum",
                        "ch_pratica": "Presencial prática (h) — laboratório/oficina"},
            "ajuda": {"carga_horaria_total": "Carga do aluno, em horas: EaD + presencial. Só a PRESENCIAL vira aula (55 min de dia, 50 à noite; "
                                               "cada dia de aula ocupa o turno inteiro, 4 aulas; o que falta vira outra aula).",
                      "carga_horaria_ead": "Horas a distância (0 se não houver). Não ocupam sala nem a agenda do instrutor; tutoria ou encontro "
                                           "remoto vai na agenda do instrutor como atividade própria (EAD).",
                      "carga_horaria_presencial": "Horas presenciais: viram aulas, salas e agenda. Total = EaD + presencial (preencha uma, a outra é calculada).",
                      "ch_pratica": "Opcional (ex.: SESI Novo Ensino Médio, itinerário V): teórica + prática = presencial. A prática vai para o "
                                    "laboratório/oficina exigido pela UC; a teórica, para qualquer sala comum.",
                      "modalidade": "Presencial, EAD (presencial = 0) ou semipresencial — sai das cargas; difere da modalidade do curso. "
                                    "EaD só em curso que prevê EAD.",
                      "categoria": "Transversal: qualquer instrutor pode dar (não precisa marcar no perfil). Técnica: só os instrutores que "
                                   "marcaram a UC no próprio perfil (sim ou em partes)."}},
    "ambientes": {"principais": ["codigo", "nome", "unidade_id", "tipo_ambiente_id", "todas_areas", "area_id", "areas_ids", "capacidade_fisica", "predio", "acessivel", "situacao"],
                  "avancados": ["capacidade_operacional", "localizacao", "tempo_preparacao_min", "maquinas", "requisitos_seguranca"],
                  "rotulos": {"capacidade_fisica": "Lugares", "capacidade_operacional": "Alunos recomendados (padrão: igual aos lugares)",
                              "tipo_ambiente_id": "Tipo de sala"}},
    "turmas": {"principais": ["curso_id", "matriz_id", "_numero", "_tipo_oferta", "turno_id", "qtd_alunos", "modulos", "modulo_atual", "data_inicio", "data_fim",
                              "dias_possiveis", "dias_ead"],
               "avancados": ["nome", "num_grupos", "prioridade", "necessidades_acessibilidade", "restricoes", "situacao", "calendario_modo", "calendario_id"],
               "rotulos": {"calendario_modo": "Calendário (escola = segue a unidade no turno da turma; proprio = o calendário escolhido)",
                           "calendario_id": "Calendário próprio da turma", "dias_possiveis": "Dias de aula", "dias_ead": "Dias EAD (turma 80-20)", "matriz_id": "Versão do curso (PAGANTE, SEDU, SESI, EMP, QGR…)",
                           "nome": "Nome (padrão: gerado a partir do curso)", "modulos": "Turma modular? Quantos módulos",
                           "modulo_atual": "Módulo em curso"},
               "ajuda": {"matriz_id": "Mesma sigla, versões por público: escolha a da turma (ex.: SEDU). Vazio = a vigente do tipo de oferta, senão a geral.",
                         "dias_ead": "Nas turmas 80-20, marque a sexta (ou o dia de atividades a distância): o dia sai dos dias de aula "
                                     "presencial e aparece na grade com a etiqueta EAD.",
                         "_numero": "Só o número: o código fica tipo de oferta + sigla do curso + número (ex.: HTC-ELT-12).",
                         "modulos": "Vazio = não modular (código HTC-ELT-12). Modular: um módulo por semestre e o código leva o módulo "
                                    "(HTC-ELT-2-12 = 2º módulo), subindo a cada semestre até o último.",
                         "modulo_atual": "Normalmente 1 (turma começando). Use outro número só para cadastrar uma turma que já está em andamento.",
                         "data_inicio": "Vem com o início do semestre; ajuste se a turma tiver outro prazo.",
                         "data_fim": "Vem com o fim do semestre; ajuste conforme o prazo da turma."}},
    "instrutores": {"principais": ["matricula", "nome", "email", "unidade_id", "todas_areas", "area_id", "areas_ids", "nivel", "modalidade",
                                   "carga_horaria_contratual", "max_horas_dia", "limite_ch_letiva", "jornada", "situacao", "ucs_competencia",
                                   "gestor_imediato", "jaleco_np", "jaleco_pmg", "jaleco_num", "tamanho_blusa", "numero_botina"],
                    "avancados": ["intervalo_minimo_h", "areas_competencia", "restricoes_deslocamento"],
                    "rotulos": {"areas_competencia": "Formação e especialidades", "max_horas_dia": "Horas de aula por dia", "nivel": "Nível do instrutor",
                                "gestor_imediato": "Gestor imediato", "jaleco_np": "Jaleco – numeração profissional", "jaleco_pmg": "Jaleco – P/M/G",
                                "jaleco_num": "Jaleco – número do modelo (1, 2, 3, 4…)", "tamanho_blusa": "Numeração de blusa", "numero_botina": "Numeração de botina"},
                    "ajuda": {"limite_ch_letiva": "Até 90% da jornada com aula (40 h → 36 h = 9 de 10 turnos; 20 h → 16 h = 4 de 5). "
                                                  "O turno restante fica para planejamento. Vazio = o máximo.",
                              "max_horas_dia": "Calculada pela carga contratual (40 h/sem = 8 h/dia). Até 4 h = 1 turno por dia; 8 h = 2 turnos (MV ou VN).",
                              "unidade_id": "Só quando atende todas as áreas; senão é a unidade da área principal.",
                              "carga_horaria_contratual": "Define as horas por dia: carga ÷ 5 dias.",
                              "nivel": "Básico: só aprendizagem industrial básica (AIB) e qualificações. Técnico: todas as modalidades "
                                       "(AIB, AIT, HTC...). O gerador de horários e a validação não põem instrutor básico em turma técnica.",
                              "modalidade": "Mensalista: 40 h ou 20 h garantidas (aula, planejamento ou projeto). Horista: horas não garantidas; "
                                            "turno sem aula pode ser dispensa. Os turnos PL/PJ são marcados na grade (visão por instrutor)."}},
}

# tabela -> chave da entidade (para referências)
TABELA_ENTIDADE = {cfg["model"].__tablename__: k for k, cfg in ENTIDADES.items()}
TABELA_ENTIDADE["unidades_curriculares"] = "ucs"
TABELA_ENTIDADE["matrizes_curriculares"] = "matrizes"
TABELA_ENTIDADE["turma_uc"] = "turma_ucs"
SOMENTE_LEITURA = {"id", "criado_em", "atualizado_em", "atualizado_pelo_instrutor_em"}

ROTULOS = {
    "id": "ID", "codigo": "Código", "nome": "Nome", "situacao": "Situação", "ativo": "Ativo", "endereco": "Endereço", "responsavel": "Responsável",
    "regras_operacionais": "Regras operacionais", "descricao": "Descrição", "hora_inicio": "Início", "hora_fim": "Fim", "dia_semana": "Dia da semana",
    "dias_semana": "Dias da semana", "dias_letivos": "Dias letivos", "dias_possiveis": "Dias possíveis", "excepcional": "Horário excepcional",
    "data_inicio": "Data de início", "data_fim": "Data de término", "data_limite": "Data-limite", "carga_horaria_total": "Carga horária total (h)",
    "ch_teorica": "CH teórica (h)", "ch_pratica": "CH prática (h)", "ch_semanal_desejada": "CH semanal desejada (h)", "ch_realizada": "CH já realizada (h)", "modulo_realizado": "Já realizada no módulo",
    "duracao_bloco_periodos": "Períodos por encontro", "encontros_semanais": "Encontros semanais", "sequencia": "Sequência", "competencias": "Competências",
    "certificacao_exigida": "Certificação exigida", "capacidade_min": "Capacidade mínima", "capacidade_max": "Capacidade máxima",
    "divide_grupos": "Divide em grupos", "aulas_consecutivas": "Aulas consecutivas", "restricoes_pedagogicas": "Restrições pedagógicas",
    "prioridade": "Prioridade (1 = mais alta)", "capacidade_fisica": "Capacidade física", "capacidade_operacional": "Capacidade operacional",
    "maquinas": "Máquinas instaladas", "requisitos_seguranca": "Requisitos de segurança", "acessivel": "Acessível", "tempo_preparacao_min": "Preparação entre aulas (min)",
    "predio": "Prédio", "localizacao": "Localização", "quantidade_total": "Quantidade total", "movel": "Móvel (compartilhado)", "requer_reserva": "Requer reserva",
    "qtd_alunos": "Alunos", "capacidade_prevista": "Capacidade prevista", "num_grupos": "Nº de grupos", "necessidades_acessibilidade": "Requer acessibilidade",
    "restricoes": "Restrições", "matricula": "Matrícula", "email": "E-mail", "areas_competencia": "Áreas de competência",
    "carga_horaria_contratual": "Carga contratual (h/sem)", "limite_ch_letiva": "Limite letivo (h/sem)", "max_horas_dia": "Máx. horas/dia",
    "intervalo_minimo_h": "Descanso entre jornadas (h)", "restricoes_deslocamento": "Restrições de deslocamento", "nivel": "Nível de habilitação",
    "condicoes": "Condições", "valido_ate": "Válido até", "alvo_tipo": "Tipo de alvo", "alvo_id": "ID do alvo", "inicio": "Início", "fim": "Fim",
    "motivo": "Motivo", "tipo": "Tipo", "data": "Data", "versao": "Versão", "vigencia_inicio": "Início da vigência", "modalidade": "Modalidade",
    "eixo_tecnologico": "Eixo tecnológico", "turnos_possiveis": "Turnos possíveis", "minutos": "Minutos", "ordem": "Ordem", "especializado": "Especializado",
    "todas_areas": "Atende todas as áreas", "atualizado_pelo_instrutor_em": "Atualizado pelo instrutor em", "recurso_tipo": "Tipo de recurso", "quantidade": "Quantidade", "cidade": "Cidade", "modulo": "Módulo",
}
REFS = {"curso_id": "Curso", "matriz_id": "Matriz", "unidade_id": "Unidade", "calendario_id": "Calendário", "turno_id": "Turno", "turma_id": "Turma",
        "uc_id": "Unidade curricular", "instrutor_id": "Instrutor", "ambiente_id": "Ambiente", "recurso_id": "Recurso", "tipo_ambiente_id": "Tipo de ambiente",
        "prerequisito_id": "Pré-requisito", "origem_id": "Unidade de origem", "destino_id": "Unidade de destino", "matriz_origem_id": "Matriz de origem",
        "instrutor_preferido_id": "Instrutor preferido", "turno_preferencial_id": "Turno preferencial", "area_id": "Área principal"}


def tipo_coluna(col) -> str:
    t = col.type
    if isinstance(t, Boolean):
        return "bool"
    if isinstance(t, (Integer,)):
        return "int"
    if isinstance(t, (Numeric, Float)):
        return "number"
    if isinstance(t, DateTime):
        return "datetime"
    if isinstance(t, Date):
        return "date"
    if isinstance(t, Time):
        return "time"
    if isinstance(t, ARRAY):
        return "int_array"
    if isinstance(t, Text):
        return "text"
    if isinstance(t, String):
        return "string"
    return "json"


def campos(chave: str) -> list[dict]:
    """Campos com a seção do formulário: principal, avancado ou auto (preenchido a partir de outro cadastro)."""
    res = _campos(chave)
    form = FORMULARIOS.get(chave)
    if not form:
        for f in res:
            f["secao"] = "principal"
        return res
    ordem = {n: i for i, n in enumerate(form["principais"] + form.get("avancados", []))}
    for f in res:
        f["secao"] = "principal" if f["nome"] in form["principais"] else "avancado" if f["nome"] in form.get("avancados", []) else "auto"
        if f["nome"] in form.get("rotulos", {}):
            f["rotulo"] = form["rotulos"][f["nome"]]
        if f["nome"] in form.get("ajuda", {}):
            f["ajuda"] = form["ajuda"][f["nome"]]
        if f["tipo"] == "oferta":
            f["opcoes"] = TIPOS_OFERTA
        if chave == "matrizes" and f["nome"] == "tipo_oferta":  # público/versão: sugestões, aceita qualquer nome
            f["tipo"], f["opcoes"] = "oferta", PUBLICOS_VERSAO
    return sorted(res, key=lambda f: ordem.get(f["nome"], 999))


def _campos(chave: str) -> list[dict]:
    cfg = ENTIDADES[chave]
    res = []
    for col in cfg["model"].__table__.columns:
        if col.key in cfg.get("ocultar", []):
            continue
        f = {"nome": col.key, "tipo": tipo_coluna(col), "obrigatorio": (not col.nullable and col.default is None and col.server_default is None
             and col.key not in SOMENTE_LEITURA and not (col.primary_key and col.key == "id")) or col.key in cfg.get("obrigatorios", []),
             "somente_leitura": col.key in SOMENTE_LEITURA or col.key in cfg.get("travados", []),
             "rotulo": ROTULOS.get(col.key) or REFS.get(col.key) or col.key.replace("_", " ").capitalize()}
        fks = list(col.foreign_keys)
        if fks:
            f["tipo"] = "ref"
            f["ref"] = TABELA_ENTIDADE.get(fks[0].column.table.name)
        if col.key in cfg.get("opcoes", {}):
            f["tipo"] = "enum"
            f["opcoes"] = cfg["opcoes"][col.key]
        if col.key in cfg.get("dias", []):
            f["tipo"] = "dias"
            f["opcoes"] = DIAS_OPCOES
        if col.key in cfg.get("dia", []):
            f["tipo"] = "dia"
            f["opcoes"] = DIAS_OPCOES
        if col.key in cfg.get("pessoais", []):
            f["pessoal"] = True
        res.append(f)
    for nome, extra in cfg.get("extras", {}).items():
        res.append({"nome": nome, **extra, "obrigatorio": False, "somente_leitura": False})
    return res
