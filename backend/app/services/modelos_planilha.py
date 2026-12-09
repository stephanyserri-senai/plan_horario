"""Modelos de planilha para importação (gerados com as listas atuais do banco).

Cada modelo tem: aba "Preencher" (cabeçalhos reconhecidos automaticamente pela
importação, linhas EXEMPLO que a importação ignora, listas de seleção), aba
"Instruções" (o que vai em cada coluna) e aba "Listas" (unidades, áreas, turnos,
tipos de sala).
"""
from __future__ import annotations

import io

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.datavalidation import DataValidation
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Area, TipoAmbiente, Unidade
from app.services import timbrado

FONTE = "Arial"
AZUL = PatternFill("solid", fgColor="1F4E79")
AMARELO = PatternFill("solid", fgColor="FFF2CC")
CINZA = PatternFill("solid", fgColor="EDEDED")
BORDA = Border(*(Side(style="thin", color="BFBFBF"),) * 4)

TIPOS_SALA_PADRAO = ["Sala de aula", "Laboratório de informática", "Laboratório de automação", "Laboratório de elétrica",
                     "Laboratório de comandos elétricos", "Oficina mecânica", "Oficina automotiva", "Laboratório de instrumentação"]

# coluna: (cabeçalho, obrigatório, explicação, lista de seleção ou None, largura, exemplos...)
MODELOS: dict[str, dict] = {
    "estrutura_curricular": {
        "titulo": "Cursos, matrizes e unidades curriculares",
        "resumo": "Uma linha por unidade curricular (UC). Repita os dados do curso em todas as linhas das UCs dele: o curso e a matriz são criados "
                  "ou atualizados automaticamente e as UCs ficam ligadas a eles.",
        "colunas": [
            ("Código do curso", True, "Código único do curso (ex.: ELT-TEC).", None, 16, "EXEMPLO-AIT", "EXEMPLO-INST"),
            ("Nome do curso", True, "Nome completo do curso.", None, 34, "Técnico em Automação Industrial", "Técnico em Instrumentação"),
            ("Área", True, "Área tecnológica do curso (uma das áreas fixas).", "areas", 20, "AUTOMAÇÃO", "INSTRUMENTAÇÃO"),
            ("Modalidade", False, "Modalidade do CURSO: presencial, semipresencial ou EAD (não muda as UCs; a de cada UC fica na coluna Modalidade da UC).",
             "modalidades", 14, "presencial", "presencial"),
            ("Tipo do curso", False, "Ex.: técnico, qualificação, aperfeiçoamento, aprendizagem.", "tipos_curso", 18, "técnico", "técnico"),
            ("Carga horária do curso (h)", False, "Carga horária total do curso.", None, 14, 1200, 1280),
            ("Versão da matriz", False, "Versão do currículo (padrão: 1). Para mudar a carga de UCs já usadas por turmas, crie uma versão nova.", None, 14, "2026.1", "2026.1"),
            ("Público / versão do curso", False, "Mesma sigla, currículos diferentes por público: PAGANTE, SEDU, SESI, EMP, QGR… (vazio = vale para todos).", None, 16, "PAGANTE", "PAGANTE"),
            ("Código da UC", True, "Código da unidade curricular (único dentro da matriz).", None, 14, "PNI", "MSI"),
            ("Nome da UC", True, "Nome da unidade curricular.", None, 34, "Prototipagem de negócios inovadores", "Manutenção de Sistemas de Instrumentação"),
            ("Carga horária da UC (h)", True, "Carga TOTAL da UC (do aluno) = EaD + presencial, em horas. Só a presencial vira aula: cada aula vale 55 min "
             "(50 à noite), cada dia de aula tem 4 aulas e o que falta vira outra aula.", None, 12, 24, 80),
            ("Dias de aula por semana", False, "Quantos dias de aula por semana a UC ocupa (cada dia é um turno inteiro; padrão: 1).", None, 12, 1, 1),
            ("Tipo de sala exigido", False, "Um ou mais, separados por ';'. Se não existir, o tipo é criado.", "tipos_sala", 30, "Sala de aula", ""),
            ("Ordem na matriz", False, "Ordem sugerida da UC no curso (1, 2, 3...).", None, 10, 1, 1),
            ("Pré-requisitos (códigos das UCs)", False, "Códigos de UCs da mesma matriz que precisam terminar antes, separados por ';'.", None, 18, "", ""),
            ("Certificação exigida do instrutor", False, "Ex.: NR-10. O instrutor precisa ter essa certificação para dar a UC.", None, 16, "", ""),
            ("Categoria da UC", False, "TÉCNICA (padrão): só quem marcou a UC no perfil pode dar. TRANSVERSAL: qualquer instrutor pode dar "
             "(ex.: comunicação, segurança do trabalho básica, empreendedorismo).", "categorias_uc", 14, "Transversal", "Técnica"),
            ("Modalidade da UC", False, "presencial, EAD ou semipresencial. Pode ficar vazia: sai das cargas (EaD 0 = presencial; presencial 0 = EAD).",
             "modalidades_uc", 14, "semipresencial", "EAD"),
            ("Carga horária EaD (h)", False, "Horas a distância (0 se não houver). Com a total e uma das parcelas, a outra é calculada.", None, 12, 8, 80),
            ("Carga horária presencial (h)", False, "Horas presenciais (0 em UC totalmente EaD). Só estas viram aulas, salas e agenda do instrutor.",
             None, 12, 16, 0),
            ("Carga horária teórica (h)", False, "Opcional (ex.: SESI Novo Ensino Médio): parte TEÓRICA da presencial — em sala comum.", None, 12, "", ""),
            ("Carga horária prática (h)", False, "Opcional: parte PRÁTICA da presencial — no laboratório/oficina do 'Tipo de sala exigido'. "
             "Teórica + prática = presencial.", None, 12, "", ""),
        ],
    },
    "ambientes": {
        "titulo": "Salas e laboratórios",
        "resumo": "Uma linha por sala, laboratório ou oficina. Salas comuns podem atender TODAS as áreas; laboratórios indicam a(s) área(s) que os usam.",
        "colunas": [
            ("Código da sala", True, "Código único (ex.: BM-S101).", None, 14, "EXEMPLO-S101", "EXEMPLO-LAB-CLP"),
            ("Nome da sala", True, "Nome usado na grade.", None, 28, "Sala 101", "Laboratório de CLP"),
            ("Unidade", True, "BEIRA-MAR ou PORTO.", "unidades", 14, "BEIRA-MAR", "BEIRA-MAR"),
            ("Tipo de ambiente", True, "Se o tipo não existir, ele é criado.", "tipos_sala", 30, "Sala de aula", "Laboratório de automação"),
            ("Laboratório especializado", False, "Sim para laboratórios/oficinas (só recebem UCs que exigem esse tipo).", "sim_nao", 14, "Não", "Sim"),
            ("Áreas", True, "Área(s) que usam o ambiente, separadas por ';', ou TODAS.", "areas_ou_todas", 28, "TODAS", "AUTOMAÇÃO; MECATRÔNICA"),
            ("Capacidade máxima (lugares)", True, "Lugares físicos.", None, 14, 40, 20),
            ("Capacidade recomendada (alunos)", False, "Quantidade ideal de alunos (padrão: igual à máxima).", None, 14, 36, 16),
            ("Prédio/bloco", False, "Localização.", None, 14, "Bloco A", "Bloco B"),
            ("Acessível (PcD)", False, "Sim ou Não.", "sim_nao", 10, "Sim", "Sim"),
            ("Preparação entre aulas (min)", False, "Tempo de arrumação após a aula (laboratórios).", None, 14, 0, 10),
        ],
    },
    "levantamento_instrutores": {
        "titulo": "Levantamento de instrutores e expertise",
        "resumo": "Uma linha por instrutor: áreas, quando pode dar aula e o que sabe ministrar. Envie depois de importar a estrutura curricular, "
                  "pois as UCs informadas precisam existir.",
        "colunas": [
            ("Matrícula ou registro", True, "Identificação institucional única.", None, 14, "EXEMPLO-001", "EXEMPLO-002"),
            ("Nome completo", True, "Nome do instrutor.", None, 28, "Maria Souza", "João Lima"),
            ("E-mail", False, "E-mail institucional.", None, 26, "maria.souza@senai.br", "joao.lima@senai.br"),
            ("Unidade principal", True, "BEIRA-MAR ou PORTO.", "unidades", 14, "BEIRA-MAR", "PORTO"),
            ("Áreas em que atua", True, "A primeira é a principal; outras separadas por ';' (ou TODAS).", "areas_ou_todas", 26, "ENERGIAS; AUTOMAÇÃO", "LOGÍSTICA"),
            ("Modalidade", False, "MENSALISTA (horas garantidas: aula, planejamento ou projeto) ou HORISTA (horas não garantidas). Padrão: mensalista.",
             "modalidades_instrutor", 14, "Mensalista", "Horista"),
            ("Nível", False, "BÁSICO: só aprendizagem industrial básica (AIB) e qualificações. TÉCNICO: todas as modalidades (AIB, AIT, HTC...). "
             "Padrão: técnico.", "niveis_instrutor", 12, "Técnico", "Básico"),
            ("Carga horária contratual (h/semana)", False, "Jornada contratual: 40 h = dois turnos por dia (MV ou VN); 20 h = um turno.", None, 14, 40, 20),
            ("Limite de aulas por semana (h)", False, "Máximo de horas de aula na semana: até 90% da jornada (40 h → 36 h; 20 h → 16 h). Vazio = o máximo.", None, 14, 28, 16),
            ("Máximo de horas por dia", False, "Padrão: carga contratual ÷ 5 (40 h/sem = 8 h/dia). 4 h = 1 turno por dia; 8 h = até 2 turnos.", None, 12, 8, 4),
            ("Turnos de trabalho", False, "De segunda a sexta: M (matutino), V (vespertino) ou N (noturno) para um turno; com 40 h semanais (8 h por dia), MV ou VN.", "jornadas", 14, "MV", "N"),
            ("Dias disponíveis", False, "De segunda a sexta. Ex.: seg a sex; seg;qua;sex.", None, 14, "seg a sex", "seg a qui"),
            ("Sábado (M, V ou MV)", False, "Independe dos turnos de segunda a sexta: M = 09:00–13:00, V = 14:00–18:00, MV = os dois; vazio = não dá aula no sábado.",
             "sabado_turnos", 12, "V", ""),
            ("UCs que ministra (códigos)", False, "Códigos das UCs em que é habilitado, separados por ';'.", None, 22, "FEL; CMD", "LOG01"),
            ("UCs que ministra em partes (códigos)", False, "UCs técnicas que ministra só em parte. UCs transversais não precisam ser informadas: qualquer instrutor pode dar.", None, 20, "", ""),
            ("Certificações (ex.: NR-10)", False, "Separadas por ';'.", None, 18, "NR-10", ""),
            ("Formação e especialidades", False, "Texto livre: formação, experiência, softwares, equipamentos.", None, 36,
             "Eng. elétrica; 8 anos em manutenção industrial", "Tecnólogo em logística; WMS"),
            ("Gestor", False, "Gestor imediato do instrutor.", None, 22, "Nome do gestor", "Nome do gestor"),
            ("Jaleco N. Profissional", False, "Numeração profissional do jaleco (ex.: 40, 42, 44).", None, 12, "42", "46"),
            ("Jaleco PMG", False, "Tamanho do jaleco: PP, P, M, G, GG ou XG.", "tamanhos_pmg", 10, "M", "G"),
            ("Jaleco 1, 2, 3", False, "Número do modelo do jaleco: qualquer número (1, 2, 3, 4…).", None, 10, "2", "5"),
            ("Numeração de blusa", False, "Tamanho da blusa (ex.: P, M, G, GG).", None, 12, "M", "G"),
            ("Numeração de botina", False, "Número da botina (ex.: 38, 40, 42).", None, 12, "38", "42"),
        ],
    },
    "turmas": {
        "titulo": "Turmas",
        "resumo": "Uma linha por turma. As UCs da matriz são ligadas automaticamente à turma.",
        "colunas": [
            ("Código da turma", False, "Código único. Vazio = código provisório PEND-SIGLA-NN (pendente, troque depois).", None, 14, "EXEMPLO-T1", None),
            ("Nome da turma", False, "Nome exibido.", None, 26, "Eletrotécnica 2026/2 M", None),
            ("Código do curso", False, "Curso já cadastrado. Vazio = procurado pelo nome da turma (igual ao nome do curso).", None, 14, "ELT", None),
            ("Versão da matriz", False, "Versão do currículo do curso. Vazio = a versão em uso do curso para o público informado.", None, 12, "2026.1", None),
            ("Público / versão do curso", False, "PAGANTE, SEDU, SESI, EMP, QGR… quando o curso tem currículo por público (vazio = o geral).", None, 14, "SEDU", None),
            ("Unidade", True, "BEIRA-MAR ou PORTO.", "unidades", 14, "BEIRA-MAR", None),
            ("Turno", False, "M, V ou N (matutino, vespertino, noturno); sábado: S (M 09–13) ou SV (V 14–18).", "turnos", 12, "M", None),
            ("Alunos", False, "Quantidade de alunos.", None, 10, 30, None),
            ("Início", False, "Data de início (dd/mm/aaaa). Vazio = o início do semestre (ajuste depois se a turma começou em outra data).", None, 12, "03/08/2026", None),
            ("Término", False, "Data de término (dd/mm/aaaa). Vazio = fim do semestre (pendente, ajuste depois).", None, 12, "18/12/2026", None),
            ("Dias de aula", False, "Ex.: seg a sex.", None, 14, "seg a sex", None),
            ("Área", False, "Padrão: a área do curso.", "areas", 18, "ENERGIAS", None),
            ("Dias EAD (turma 80-20)", False, "Dia(s) de atividades a distância, sem aula presencial. Ex.: sex. Vazio = nenhum.", None, 14, "", None),
        ],
    },
}


def gerar_modelo(db: Session, tipo: str, dados: list[list] | None = None) -> bytes:
    """Modelo de importação. Com `dados`, vira a exportação do cadastro no mesmo formato (edite e reenvie)."""
    cfg = MODELOS[tipo]
    unidades = [u.codigo for u in db.scalars(select(Unidade).where(Unidade.ativo.is_(True)).order_by(Unidade.codigo))]
    areas = [(a.nome, db.get(Unidade, a.unidade_id).codigo) for a in db.scalars(select(Area).where(Area.ativo.is_(True)).order_by(Area.unidade_id, Area.nome))]
    tipos = sorted({*TIPOS_SALA_PADRAO, *(t.nome for t in db.scalars(select(TipoAmbiente).where(TipoAmbiente.ativo.is_(True))) if not t.codigo.startswith("DEMO-"))})
    listas = {
        "unidades": unidades, "areas": [a for a, _ in areas], "areas_ou_todas": ["TODAS"] + [a for a, _ in areas],
        "tipos_sala": tipos, "turnos": ["M", "V", "N", "S", "SV"], "jornadas": ["M", "V", "N", "MV", "VN"], "modalidades_instrutor": ["Mensalista", "Horista"], "niveis_instrutor": ["Técnico", "Básico"], "categorias_uc": ["Técnica", "Transversal"], "modalidades_uc": ["presencial", "EAD", "semipresencial"], "tamanhos_pmg": ["PP", "P", "M", "G", "GG", "XG"], "sabado_turnos": ["M", "V", "MV"], "sim_nao": ["Sim", "Não"],
        "modalidades": ["presencial", "semipresencial", "EAD"],
        "tipos_curso": ["técnico", "qualificação", "aperfeiçoamento", "aprendizagem industrial", "habilitação", "graduação tecnológica"],
    }
    wb = Workbook()
    ws = wb.active
    ws.title = "Preencher"
    cols = cfg["colunas"]
    # linha 1: logo do timbrado (imagem, sem células preenchidas: a importação não a confunde com o cabeçalho)
    timbrado.logo_excel(ws)
    timbrado.rodape_excel(ws)
    n_ex_prev = 0 if dados is not None else max(len([x for x in c[5:] if x is not None]) for c in cols)
    ws["A2"] = f"{'Cadastro atual' if dados is not None else 'Modelo de importação'} — {cfg['titulo']}"
    ws["A2"].font = Font(name=FONTE, bold=True, size=13, color=timbrado.AZUL_SENAI.lstrip("#"))
    ws["A3"] = (cfg["resumo"] + f" Preencha a partir da linha {5 + n_ex_prev} (células amarelas). Colunas com * são obrigatórias. "
                "Linhas que começam com EXEMPLO são ignoradas na importação: apague-as ou deixe-as. Envie em Importar planilha.")
    ws["A3"].font = Font(name=FONTE, size=9, italic=True)
    ws["A3"].alignment = Alignment(wrap_text=True, vertical="top")
    ws.merge_cells(start_row=3, start_column=1, end_row=3, end_column=len(cols))
    ws.row_dimensions[3].height = 48
    lin_cab = 4
    for j, (cab, obrig, _exp, _lista, larg, *_ex) in enumerate(cols, start=1):
        c = ws.cell(row=lin_cab, column=j, value=cab + (" *" if obrig else ""))
        c.font = Font(name=FONTE, bold=True, color="FFFFFF", size=10)
        c.fill = AZUL
        c.alignment = Alignment(wrap_text=True, vertical="center")
        c.border = BORDA
        ws.column_dimensions[get_column_letter(j)].width = larg
    ws.row_dimensions[lin_cab].height = 42
    # exemplos (linha 4 em diante) e área de preenchimento
    n_ex = 0 if dados is not None else max(len([x for x in c[5:] if x is not None]) for c in cols)
    for i, linha in enumerate(dados or [], start=lin_cab + 1):
        for j, v in enumerate(linha, start=1):
            c = ws.cell(row=i, column=j, value=v if v not in (None, "") else None)
            c.font = Font(name=FONTE, size=10)
            c.border = BORDA
    n_ex = len(dados) if dados is not None else n_ex
    for k in range(0 if dados is not None else n_ex):
        for j, col in enumerate(cols, start=1):
            v = col[5 + k] if len(col) > 5 + k else None
            c = ws.cell(row=lin_cab + 1 + k, column=j, value=v)
            c.font = Font(name=FONTE, size=10, italic=True, color="7F7F7F")
            c.fill = CINZA
            c.border = BORDA
    primeira = lin_cab + 1 + n_ex
    for i in range(primeira, primeira + 200):
        for j in range(1, len(cols) + 1):
            c = ws.cell(row=i, column=j)
            c.fill = AMARELO
            c.border = BORDA
            c.font = Font(name=FONTE, size=10)
    ws.freeze_panes = ws.cell(row=lin_cab + 1, column=1)
    # o cabeçalho reconhecido pela importação é a linha 4: logo (linha 1, imagem), título e instruções (1 célula cada) são ignorados
    # Listas
    wl = wb.create_sheet("Listas")
    for j, (nome, valores) in enumerate(listas.items(), start=1):
        wl.cell(row=1, column=j, value=nome).font = Font(name=FONTE, bold=True)
        for i, v in enumerate(valores, start=2):
            wl.cell(row=i, column=j, value=v).font = Font(name=FONTE)
        wl.column_dimensions[get_column_letter(j)].width = 28
    col_lista = {nome: get_column_letter(j) for j, nome in enumerate(listas, start=1)}
    for j, (cab, _o, exp, lista, *_r) in enumerate(cols, start=1):
        if not lista:
            continue
        letra = col_lista[lista]
        livre = lista in ("areas_ou_todas", "tipos_sala", "turnos")  # aceitam vários valores separados por ';'
        dv = DataValidation(type="list", formula1=f"=Listas!${letra}$2:${letra}${len(listas[lista]) + 1}", allow_blank=True,
                            showErrorMessage=not livre, showInputMessage=True, promptTitle=cab[:32], prompt=exp[:250])
        if livre:
            dv.errorStyle = "information"
        ws.add_data_validation(dv)
        dv.add(f"{get_column_letter(j)}{lin_cab + 1}:{get_column_letter(j)}{primeira + 199}")
    # Instruções
    wi = wb.create_sheet("Instruções")
    timbrado.logo_excel(wi)
    timbrado.rodape_excel(wi)
    wi["A2"] = cfg["titulo"]
    wi["A2"].font = Font(name=FONTE, bold=True, size=13, color=timbrado.AZUL_SENAI.lstrip("#"))
    wi["A3"] = cfg["resumo"]
    wi["A3"].font = Font(name=FONTE)
    wi["A3"].alignment = Alignment(wrap_text=True)
    wi.merge_cells("A3:C3")
    wi.row_dimensions[3].height = 45
    for j, t in enumerate(("Coluna", "Obrigatória", "O que preencher"), start=1):
        c = wi.cell(row=5, column=j, value=t)
        c.font = Font(name=FONTE, bold=True, color="FFFFFF")
        c.fill = AZUL
    for i, (cab, obrig, exp, *_r) in enumerate(cols, start=6):
        for j, v in enumerate((cab, "Sim" if obrig else "Não", exp), start=1):
            c = wi.cell(row=i, column=j, value=v)
            c.font = Font(name=FONTE)
            c.alignment = Alignment(wrap_text=True, vertical="top")
    if tipo in ("ambientes", "levantamento_instrutores"):
        r = len(cols) + 7
        wi.cell(row=r, column=1, value="Áreas por unidade").font = Font(name=FONTE, bold=True)
        for k, (a, u) in enumerate(areas, start=r + 1):
            wi.cell(row=k, column=1, value=u).font = Font(name=FONTE)
            wi.cell(row=k, column=3, value=a).font = Font(name=FONTE)
    wi.column_dimensions["A"].width = 36
    wi.column_dimensions["B"].width = 12
    wi.column_dimensions["C"].width = 80
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()
