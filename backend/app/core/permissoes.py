"""Catálogo de ações e perfis padrão. Os vínculos perfil→ação ficam na tabela
`permissoes_perfil` e podem ser alterados pelo administrador."""

ACOES = {
    "cadastros.ler": "Consultar cadastros",
    "cadastros.editar": "Incluir/alterar/inativar cadastros",
    "alocacoes.ler": "Consultar grade horária",
    "alocacoes.editar": "Alocar e alterar aulas",
    "cenarios.criar": "Criar cenários e propostas",
    "cenarios.editar": "Alterar cenários e mudar para validação",
    "cenarios.aprovar": "Aprovar ou reprovar cenários",
    "cenarios.publicar": "Publicar cenários aprovados",
    "cenarios.restaurar": "Restaurar versões anteriores",
    "otimizacao.executar": "Executar o gerador de horários",
    "simulacao.executar": "Executar simulações de capacidade",
    "indicadores.ler": "Consultar dashboard, capacidade e gargalos",
    "importacao.executar": "Importar planilhas",
    "exportacao.executar": "Exportar grades e relatórios",
    "usuarios.gerenciar": "Gerenciar usuários, perfis e escopos",
    "configuracoes.editar": "Alterar regras, pesos e parâmetros",
    "auditoria.ler": "Consultar auditoria",
    "dados_pessoais.ler": "Ver dados pessoais de instrutores",
    "excecoes.autorizar": "Autorizar exceções documentadas",
    "aprendizado.gerenciar": "Revisar registros de decisão para treinamento",
    "observacoes.gerenciar": "Ler e responder observações enviadas pelos instrutores",
    "portal.instrutor": "Portal do instrutor: atualizar os próprios dados e ver as próprias turmas",
    "solicitacoes.aprovar": "Aprovar ou recusar as solicitações de folga e de substituição dos instrutores",
    "entradas.gerenciar": "Workflow de entrada de turmas: registrar demandas, alocar curso e datas e confirmar a turma",
    "turmas.acompanhar": "Acompanhar as turmas: calendário da turma, conselhos de classe, ações e EPIs",
}

# Perfis: administrador (gestão do projeto), planejador (planejamento), coordenador (planejamento + aprova as
# solicitações dos instrutores), instrutor (portal) e observador (só acompanha).
PERFIS = ["administrador", "planejador", "coordenador", "analista_adm", "orientador", "instrutor", "observador"]
ROTULOS_PERFIL = {"administrador": "Administrador (gestão do projeto)", "planejador": "Planejador",
                  "coordenador": "Supervisão (planejamento + aprova solicitações e pedidos dos instrutores)",
                  "analista_adm": "Analista administrativo (workflow de entrada de turmas)",
                  "orientador": "Orientação (turmas: calendário, conselhos de classe, ações e EPIs)",
                  "instrutor": "Instrutor", "observador": "Observador (somente acompanhar)"}

PADRAO = {
    "administrador": [a for a in ACOES if a != "portal.instrutor"],
    "planejador": [
        "cadastros.ler", "cadastros.editar", "alocacoes.ler", "alocacoes.editar", "cenarios.criar",
        "cenarios.editar", "otimizacao.executar", "simulacao.executar", "indicadores.ler",
        "importacao.executar", "exportacao.executar", "dados_pessoais.ler", "observacoes.gerenciar", "turmas.acompanhar",
    ],
    # Coordenador: o mesmo que o planejador e, além disso, decide as solicitações de folga/substituição dos instrutores.
    "coordenador": [
        "cadastros.ler", "cadastros.editar", "alocacoes.ler", "alocacoes.editar", "cenarios.criar",
        "cenarios.editar", "otimizacao.executar", "simulacao.executar", "indicadores.ler",
        "importacao.executar", "exportacao.executar", "dados_pessoais.ler", "observacoes.gerenciar", "solicitacoes.aprovar",
        "entradas.gerenciar", "turmas.acompanhar",
    ],
    # Analista administrativo: conduz o workflow de entrada das turmas (demanda → curso, datas → confirmação).
    "analista_adm": ["cadastros.ler", "alocacoes.ler", "indicadores.ler", "exportacao.executar", "entradas.gerenciar"],
    # Orientação: acompanha as turmas — calendário da turma, conselhos de classe, ações e EPIs.
    "orientador": ["cadastros.ler", "alocacoes.ler", "indicadores.ler", "exportacao.executar", "turmas.acompanhar", "dados_pessoais.ler"],
    # O instrutor só acessa o portal: os próprios dados, as próprias turmas e as próprias observações.
    "instrutor": ["portal.instrutor"],
    # O observador acompanha (cadastros, grade, cronograma, indicadores e relatórios) sem alterar nada.
    "observador": ["cadastros.ler", "alocacoes.ler", "indicadores.ler", "exportacao.executar"],
}
