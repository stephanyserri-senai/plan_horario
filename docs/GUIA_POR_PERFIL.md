# Guia da plataforma por perfil (visão geral de usabilidade)

O menu é organizado **por tarefa** e cada perfil só vê o que pode usar:
**Visão geral · Turmas · Programação · Solicitações · Cadastros · Administração**.
Cada perfil abre numa página inicial própria.

| Perfil | Abre em | O que faz no dia a dia |
|---|---|---|
| **Administrador** | Início (painel do semestre) | Tudo; usuários e permissões (aba “Acessos da equipe”: login de todos os instrutores e da equipe de uma vez), configurações, auditoria. |
| **Supervisão** (`coordenador`) | Início | Planejamento completo + aprova solicitações, impressões e diárias; confirma entradas de turma; acompanha turmas. |
| **Planejador** | Início | Cadastros, geração da grade, semestres e aprovação, simulação, importação/exportação; acompanha turmas. |
| **Analista administrativo** (`analista_adm`) | Workflow de turmas | Conduz o workflow de entrada: registra a demanda, aloca curso/versão, unidade, turno, alunos e datas e confirma a turma. Só consulta o resto. |
| **Orientação** (`orientador`) | Acompanhamento das turmas | Calendário de cada turma, conselhos de classe e demais ações (com encaminhamentos), controle de EPIs das turmas. Não altera grade nem cadastros. |
| **Observador** | Início | Só acompanha (painéis, grade, relatórios). |
| **Instrutor** | Portal do instrutor | Os próprios dados, aulas, termo de horas, impressões, agendamento de ambientes. |

## Fluxo principal de uma turma

1. **Workflow de turmas** (analista; os números vão para Relatórios → PCP do semestre; linha do tempo das entradas e previsões, "🔮 Simular" para ver se uma entrada ainda não alinhada cabe): a demanda nasce como *solicitada* → *em análise* → *aguardando confirmação*
   (o cartão mostra o que falta: curso, versão/público, unidade, turno, alunos, datas, número) → **Confirmar**.
   Só a turma confirmada é criada (com as UCs da versão) e entra na programação. Cancelamento exige motivo; tudo fica no histórico.
2. **Programação** (planejamento/supervisão): *Gerar horários* distribui primeiro as UCs de **maior carga horária**,
   só a carga **presencial**, respeitando o **calendário da turma**, a contagem do curso (**hora-relógio** quando o curso usa 1 h por aula)
   e, nas UCs com teoria e prática (ex.: **SESI Novo Ensino Médio**, tipo de oferta NEM), a prática no laboratório e a teoria em sala comum.
   Depois: *Semestres e aprovação* (conferir conflitos, aprovar, publicar).
3. **Acompanhamento** (orientação): no *Calendário da turma* marca dias sem aula (saem da programação), aulas extras
   (reposição), conselhos de classe, reuniões de pais, avaliações, visitas técnicas, entrega de EPI; registra o resultado.
   *Ações de todas as turmas* lista o que vem por aí e o que passou sem registro.

## Onde fica cada coisa nova

- **Contagem das aulas do curso** (hora-relógio): cadastro do curso → “Contagem das aulas” (`hora_aula` = 1 h por aula).
- **Carga teórica × prática**: cadastro da UC (“Presencial teórica” / “Presencial prática”) ou planilha de cursos
  (colunas “Carga horária teórica (h)” e “Carga horária prática (h)”). Teórica + prática = presencial.
- **Tipo de oferta NEM**: SESI Novo Ensino Médio, itinerário V (formação técnica e profissional) — conta como técnico.
- **Calendário escolar da unidade**: Cadastros → Calendário escolar → enviar a planilha (F-OP-037), um arquivo por turno
  (diurno e noturno). A prévia confere os dias letivos de cada mês com o “N dias” da planilha antes de gravar.
- **Calendário da turma**: Turmas → Acompanhamento das turmas → escolher a turma → clicar no dia. No topo: *Segue a escola*
  (calendário da unidade no turno da turma) ou *Próprio da turma* (importar a planilha só para ela).

## Usabilidade — o que foi ajustado

- Menu agrupado por tarefa (antes, 16 itens em “Planejamento”) e página inicial por perfil.
- Workflow em quadro (colunas por etapa) com pendências visíveis em cada cartão e botões só para os passos possíveis.
- Calendário mensal da turma clicável (dia → nova entrada), com legenda de cores e a lista do mês abaixo.
- Painel de ações da orientação destaca ações vencidas sem registro.
- Itens que o perfil não pode usar não aparecem (ex.: *Gerar horários* só para quem executa o gerador; *Substituições* só para quem edita a grade).

## Sugestões para as próximas rodadas

- Notificar a supervisão quando uma entrada chega em “aguardando confirmação” e a orientação quando uma turma é confirmada.
- Ata do conselho de classe em PDF a partir dos encaminhamentos.
- Filtro de EPIs por turma abrindo direto do calendário da turma.
- Um “meu dia” no Início para cada perfil (pendências do próprio usuário).
