# Supabase: banco de dados, autenticação e migrações

## 1. Projetos e ambientes

Crie **um projeto Supabase por ambiente**:

| Ambiente | Projeto Supabase | Usado por |
|---|---|---|
| Desenvolvimento | PostgreSQL local (`docker compose up -d db`) ou um projeto `plan-dev` | sua máquina |
| Homologação | `plan-homologacao` | Vercel **Preview** + worker de homologação |
| Produção | `plan-producao` | Vercel **Production** + worker de produção |

* Nunca aponte *previews* para o banco de produção.
* Escolha a região mais próxima dos usuários (ex.: `sa-east-1`, São Paulo) e a **mesma** região para o worker.
* Ative o **Point-in-Time Recovery** (planos pagos) no projeto de produção.

## 2. Criar o projeto

1. <https://supabase.com/dashboard> → **New project** → defina o nome, uma **senha forte do banco** (guarde num cofre de senhas) e a região.
2. Em **Project Settings → Data API**, anote:
   * **Project URL** → `PLAN_SUPABASE_URL`;
   * chave **anon/publishable** → `PLAN_SUPABASE_ANON_KEY` (pública).
3. Em **Project Settings → JWT Keys** (ou *API → JWT Settings* em projetos antigos):
   * se o projeto usa **chaves de assinatura assimétricas** (padrão em projetos novos), nada a fazer: a API valida os tokens pelo JWKS público `https://<ref>.supabase.co/auth/v1/.well-known/jwks.json`;
   * se usa o **segredo JWT legado (HS256)**, copie-o para `PLAN_SUPABASE_JWT_SECRET` (segredo do servidor).
4. Opcional: a chave **service_role/secret** → `PLAN_SUPABASE_SERVICE_ROLE_KEY`, **somente** no servidor, para enviar convites pela tela de usuários.

## 3. Strings de conexão (**Connect** no topo do painel)

| Uso | Tipo | Porta | Variável |
|---|---|---|---|
| API na Vercel (serverless) | **Transaction pooler** | 6543 | `PLAN_DATABASE_URL` (Vercel) |
| Worker (processo contínuo) | **Session pooler** ou *Direct connection* | 5432 | `PLAN_DATABASE_URL` (worker) |
| Migrações (Alembic) | **Session pooler** ou *Direct connection* | 5432 | `PLAN_DATABASE_URL_MIGRACOES` ou `ALEMBIC_DATABASE_URL` |

* A conexão direta (`db.<ref>.supabase.co`) usa apenas IPv6. Em redes só IPv4, use o *Session pooler*.
* A aplicação aceita a URL como o Supabase a fornece (`postgres://` ou `postgresql://`): converte para o driver psycopg 3 e força `sslmode=require` em hosts do Supabase.
* Em modo transação (6543), a aplicação desativa *prepared statements* e o *pool* local (NullPool), como exige o Supavisor.
* O controle de concorrência usa apenas recursos de **escopo de transação**: `pg_advisory_xact_lock`, `SELECT … FOR UPDATE [SKIP LOCKED]` e *exclusion constraints*. Por isso ele é compatível com o pooler.
* Senhas com caracteres especiais devem ir codificadas na URL (ex.: `@` → `%40`).

## 4. Aplicar migrações

As migrações são versionadas no GitHub em `backend/alembic/versions/` e o **Alembic é a fonte da verdade**:

* `0001_esquema_inicial`: tabelas, chaves, índices, *check constraints* e as *exclusion constraints* GiST que impedem conflitos de instrutor, ambiente e turma/grupo. Cria as extensões `btree_gist` e `intarray`.
* `0002_supabase_vercel`: vínculo com o Supabase Auth, fila de jobs, conteúdo da importação, **RLS habilitado em todas as tabelas** e revogação de privilégios dos papéis `anon`/`authenticated`. É **não destrutiva**: só adiciona colunas anuláveis e índices.

### Aplicar migrações

```bash
cd backend
pip install -r requirements.txt
export ALEMBIC_DATABASE_URL='postgresql://postgres.<ref>:<senha>@aws-0-<regiao>.pooler.supabase.com:5432/postgres'

python -m alembic current          # revisão atual (vazio = banco novo)
python -m alembic upgrade head --sql | less   # (opcional) revise o SQL antes
python -m alembic upgrade head     # aplica
python -m alembic current          # deve mostrar 0002 (head)
```

**Ordem segura para produção:**

1. Faça backup (seção 8).
2. Aplique em **homologação** e valide o *preview*.
3. Aplique em **produção**.

As migrações rodam em transação: se falharem, nada é alterado. **Nunca** rode `alembic downgrade` em produção sem backup e revisão, pois um *downgrade* pode remover colunas.

**Alternativa sem Python (SQL Editor do Supabase), para banco NOVO:**

1. cole e execute `backend/sql/schema_completo.sql` (estrutura completa; gerado por `scripts/gerar_sql_migracoes.sh`);
2. cole e execute `backend/sql/seed_inicial.sql`. Ele traz perfis, pesos padrão e configurações e é idempotente. Também cria o **usuário de teste** `admin` / `admin@123` (apenas homologação; o `DELETE` para removê-lo está no próprio arquivo). É gerado por `scripts/gerar_seed_sql.py`.

Para bancos que já têm dados, use o Alembic.

**Atualizar um banco que já está na versão 0002 (ex.: homologação) pelo SQL Editor:** cole e execute, nesta ordem, `backend/sql/atualizacao_0003.sql` (unidades Beira Mar e Porto, áreas tecnológicas, turnos oficiais e coluna de área nos cadastros) `backend/sql/atualizacao_0004.sql` (áreas múltiplas e exceção justificada de regra acadêmica) e `backend/sql/atualizacao_0005.sql` (portal do instrutor: perfil `instrutor`, vínculo usuário × instrutor, observações e notificações dos instrutores, e substituição de instrutor nas aulas) e `backend/sql/atualizacao_0006.sql` (turno da noite das 18:30 às 22:00; desloca 10 min as aulas e bloqueios noturnos já programados) e `backend/sql/atualizacao_0007.sql` (modalidade do instrutor: mensalista ou horista; todos os existentes ficam como mensalista) e `backend/sql/atualizacao_0008.sql` (perfis de usuário: administrador, planejador, instrutor e observador; ninguém é apagado — coordenador passa a planejador, gestor e consulta passam a observador) e `backend/sql/atualizacao_0009.sql` (nível do instrutor — básico só em AIB e qualificações, técnico em todas as modalidades; todos começam como técnico — e dias EAD da turma, para turmas 80-20) e `backend/sql/atualizacao_0010.sql` (perfil coordenador — planejador que também aprova as solicitações dos instrutores —, solicitações de folga/substituição pelo portal, UC transversal ou técnica, competência 'sim' / 'em partes' e turno de sábado 09:00–13:00 em cada unidade; o sábado passa a ser letivo nos calendários) e `backend/sql/atualizacao_0011.sql` (turmas PFP: turno integral 08:00–12:00 e 13:00–17:00 em cada unidade; instrutores com manhã e tarde passam a poder dar aula de dia inteiro) e `backend/sql/atualizacao_0012.sql` (PFP em manhã 08–12 e tarde 13–17, cada metade como um turno, com UCs e instrutores diferentes — troca as janelas 08–17 da 0011 por 08–12 para quem é da manhã e 13–17 para quem é da tarde —; contagem da carga horária em minutos reais, 55 min de dia e 50 à noite, como padrão; e versão da matriz por tipo de oferta, ex.: AIT ou HTC) e `backend/sql/atualizacao_0013.sql` (EPIs por curso — quantidade por aluno e antecedência — e o controle por turma: prazo, comprado/separado e entregue; só cria tabelas). e `backend/sql/atualizacao_0014.sql` (opção "este curso não precisa de EPI": coluna cursos.dispensa_epi, padrão falso) e `backend/sql/atualizacao_0015.sql` (turmas modulares — colunas turmas.modulos e turmas.modulo_atual, vazias para as existentes, que continuam não modulares — e o tipo de exceção 'reposicao', para aulas de reposição aos sábados) e `backend/sql/atualizacao_0016.sql` (PDI dos instrutores: tabela pdi_itens com as UCs a aprender ou completar e as certificações a obter, com prioridade, prazo e situação; só cria a tabela) e `backend/sql/atualizacao_0017.sql` (termo de horas mensal dos horistas: tabela termos_horas com as horas de aula de cada mês e outras ocupações; só cria a tabela) e `backend/sql/atualizacao_0018.sql` (dias da semana do termo de horas — o termo é ajustável numa urgência, com a concordância do instrutor; só acrescenta a coluna) e `backend/sql/atualizacao_0019.sql` (UC presencial ou EAD — coluna unidades_curriculares.modalidade, todas as existentes ficam presenciais — e a opção “o curso prevê UCs EAD” em cursos.preve_ead, desmarcada; só acrescenta colunas) e `backend/sql/atualizacao_0020.sql` (termo de horas por dia e turno: a grade do mês, com aula ou planejamento em cada turno — inclusive o sábado; só acrescenta a coluna termos_horas.agenda) e `backend/sql/atualizacao_0021.sql` (pedidos de impressão dos instrutores, com o PDF do material, feitos pelo portal até a quinta-feira da semana anterior ao uso e atendidos pela supervisão; só cria a tabela) e `backend/sql/atualizacao_0022.sql` (troca de senha obrigatória no primeiro acesso; só acrescenta a coluna usuarios.trocar_senha) e `backend/sql/atualizacao_0023.sql` (versões do mesmo curso por público — PAGANTE, SEDU, AIT…: o público aceita até 30 caracteres e a versão passa a ser única por curso + versão + público; não apaga nada) e `backend/sql/atualizacao_0024.sql` (agendamento de ambientes pelos instrutores, confirmado pela supervisão; só cria a tabela) e `backend/sql/atualizacao_0025.sql` (turnos sempre M, V e N — matutino, vespertino, noturno: o código T passa a V e os nomes mudam — e o turno V de sábado, 14:00–18:00, em cada unidade; o funcionamento do sábado vai até as 18:00; não apaga nada) e `backend/sql/atualizacao_0026.sql` (diárias dos instrutores para eventos e projetos, registradas e aprovadas pela supervisão; só cria a tabela) e `backend/sql/atualizacao_0027.sql` (gestor imediato e uniforme do instrutor — jaleco nas 3 referências, blusa e botina; só acrescenta colunas) e `backend/sql/atualizacao_0028.sql` (carga TOTAL, EaD e PRESENCIAL de cada UC e modalidade presencial/EAD/semipresencial: preserva os dados — UC EAD = tudo EaD; as demais = tudo presencial, marcadas como “divisão a confirmar” — e cria as regras “EaD + presencial = total” e “sem cargas negativas”; depois, reimporte as matrizes com as colunas novas para confirmar a divisão). E `backend/sql/atualizacao_0029.sql` (workflow de entrada de turmas — tabela entradas_turma —, calendário e ações da turma — agenda_turma —, hora-relógio por curso — cursos.contagem_aula —, parte teórica/prática da aula — alocacoes.parte — e os perfis analista administrativo e orientação com as permissões entradas.gerenciar e turmas.acompanhar; nada é apagado). E `backend/sql/atualizacao_0030.sql` (calendário escolar importado da planilha F-OP-037 por turno da unidade — calendarios.periodo diurno/noturno, calendarios.turma_id e calendarios.origem —, sigla da planilha nas exceções — calendario_excecoes.codigo e os tipos sem_aula e evento — e turmas.calendario_modo: a turma segue a escola ou usa calendário próprio; nada é apagado). E `backend/sql/atualizacao_0031.sql` (UC já realizada em outro módulo da turma: turma_uc.modulo_realizado; só acrescenta a coluna). Todas são não destrutivas. Login de coordenação para testes: `backend/sql/coordenacao_teste.sql` (login `coordenacao.teste`, senha `coord@123`, perfil coordenador; remova depois dos testes com o DELETE indicado no arquivo). A 0012 não recalcula aulas já gravadas: gere de novo os horários (ou recarregue o demo) para que a carga passe a contar em minutos. Opcional: `backend/sql/remover_unidade_teste.sql` remove uma unidade de teste vazia (código `TESTE`).

**Equipe fixa (supervisão e planejamento):** depois da 0022, crie os logins da equipe pela tela Usuários e permissões (perfil
Supervisão ou Planejador; o e-mail é o login) ou com o script SQL fornecido à parte (não fica no repositório, por ter dados
pessoais). A senha inicial é combinada com a administração e, no primeiro acesso, cada pessoa define a própria senha. O admin é mantido.

**Iniciar o projeto com dados reais (limpar todo o demo):** cole e execute UMA vez `backend/sql/limpar_demo_iniciar_projeto.sql`.
Ele apaga toda a demonstração e os testes (cursos, turmas, instrutores, salas, semestres, aulas, termos, PDI, observações,
solicitações, pedidos de impressão…), os logins do portal e os de demonstração/teste (`coordenacao`, `coordenacao.teste`,
`instrutor.teste`, e-mails `@demo.senai.br`) e o histórico de auditoria dos testes. Mantém as unidades, áreas, turnos e horários
oficiais, configurações, perfis e os usuários da equipe (troque as senhas de teste). Ao final, o projeto fica marcado como iniciado
(`configuracoes.producao_iniciada`): a partir daí os scripts de demonstração e de teste (`demo_semestre_completo.sql`,
`demo_recarregar.sql`, `limpar_dados_teste.sql`, `coordenacao_teste.sql`, `instrutor_teste_portal.sql`) e a própria limpeza se
recusam a rodar, para não apagar nem misturar os dados reais. Faça um backup antes se quiser guardar algo.

**Semestre completo de demonstração (apresentação):** cole e execute `backend/sql/demo_semestre_completo.sql`. Ele APAGA os dados (como `limpar_dados_teste.sql`) e carrega o semestre 2026/2 das duas unidades: 14 cursos, 17 turmas nos três turnos, 30 instrutores, 19 salas e laboratórios, a grade gerada pelo próprio gerador de horários e publicada, aulas passadas como realizadas, uma substituição, observações de instrutores, notificações, instrutores mensalistas e horistas (em todos os turnos), turnos de planejamento (PL) e projeto (PJ) dos mensalistas, instrutores básicos (só AIB e qualificações), turmas 80-20 com a sexta EAD e logins do portal (`juliana.prates`, `marcos.vieira`, `igor.batista`, `eduardo.salles`; senha `portal@2026`). Inclui casos para testar conflitos e ações: licença médica de instrutor com aulas marcadas (substituição), laboratório em manutenção (trocar sala), ponto facultativo com aulas (remarcar), turma nova sem grade (gerar só ela), turma sem instrutor possível (o único habilitado já está no teto de 90% dos turnos; a geração justifica e sugere mudanças) e uma proposta de alteração em edição com aulas sem instrutor e sem sala. Mantém usuários, configurações e a estrutura fixa. Requer as atualizações 0003 a 0029. Inclui também termos de horas dos horistas (um de novembro reduzido e um que ainda não chegou), um PDI de exemplo (Wagner Prado e Marcos Vieira), turmas modulares (HTC-ELT-1-14, HTC-MEC-2-08 e HTC-MCT-3-04),  EPIs dos cursos com o controle das turmas (alguns com prazo vencido ou vencendo), turma de sábado, UCs transversais, competências 'em partes', solicitações de instrutores e o login de coordenação `coordenacao` (senha `portal@2026`). Gerado por `scripts/gerar_semestre_demo_sql.py` (a partir de `backend/app/demo_semestre.py`).

**Dados de demonstração pelo SQL Editor (homologação):** cole e execute `backend/sql/demo_recarregar.sql`. Ele remove só os registros `DEMO-` (incluindo o cenário DEMO e suas aulas), carrega a demonstração atual e registra a regra de composição das aulas (`regras_aula`) se ainda não existir. Pode ser executado mais de uma vez. É gerado por `scripts/gerar_demo_sql.py` (equivale ao workflow "Dados de demonstração" → recarregar).

### Verificar o resultado

No **SQL Editor**:

```sql
select version_num from alembic_version;                     -- 0002
select conname from pg_constraint where conname like 'excl_alocacao_%';  -- 3 linhas
select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity; -- 0 linhas (RLS em todas)
select has_table_privilege('anon', 'public.usuarios', 'select');           -- false
```

Ou pela API publicada: `GET /api/saude` deve retornar `"migracao": "0002"`.

### Extensões

`btree_gist` e `intarray` estão disponíveis no Supabase e são criadas pela migração 0001.
O Security Advisor pode apontar *"extension in public schema"*. É um aviso, não um erro.

Mover as extensões para o schema `extensions` exige recriar as *exclusion constraints*. Avalie isso com cuidado e só com backup.

### Novas migrações

1. Crie a migração com `alembic revision --autogenerate -m "descricao"` e **revise** o arquivo gerado.
2. Toda tabela nova precisa de `ALTER TABLE … ENABLE ROW LEVEL SECURITY`. O teste `test_rls_habilitado_e_papeis_publicos_sem_acesso` falha se alguma ficar sem.
3. Regenere `backend/sql/schema_completo.sql` com `scripts/gerar_sql_migracoes.sh`.

## 5. Dados iniciais e primeiro administrador

```bash
cd backend
export PLAN_DATABASE_URL='<session pooler ou conexão direta>'
export PLAN_AUTH_MODO=supabase
export PLAN_ADMIN_EMAIL='seu.email@instituicao.edu.br'
python -m app.seed            # perfis, pesos padrão, configurações e o cadastro do administrador
```

Depois, crie o mesmo e-mail em **Authentication → Users → Add user**, de uma destas formas:

* *Send invitation*: o usuário define a senha pelo link;
* *Create new user*, com *Auto Confirm User*.

No primeiro login, a plataforma vincula o usuário do Supabase ao cadastro (`usuarios.auth_user_id`).

* `python -m app.seed` é idempotente e **não** apaga dados.
* Dados de demonstração (`python -m app.demo carregar`) são opcionais, têm o prefixo `DEMO-` e podem ser removidos com `python -m app.demo remover`. **Não** os carregue em produção.

## 6. Autenticação (Supabase Auth)

> **Onde ficam os logins.** Com `PLAN_AUTH_MODO=local` (login próprio, bcrypt + JWT), os usuários ficam na tabela
> `public.usuarios` (Table Editor), **não** em *Authentication → Users*. Nesse modo a tela do Supabase Auth fica vazia, e isso é o esperado.
> Para dar login a toda a equipe use **Usuários e permissões → Acessos da equipe**:
> * todos os instrutores ativos de uma vez, ligados ao cadastro;
> * os demais perfis por lista (`nome; e-mail; perfil`);
> * uma senha inicial comum, guardada só como hash, que cada pessoa troca no primeiro acesso.
>
> No modo `supabase` a mesma tela envia os convites.


Configure `PLAN_AUTH_MODO=supabase` (Vercel e worker).

1. **Authentication → Providers → Email:** habilite. Desative **Allow new users to sign up**, porque o acesso é concedido por convite. Usuários que se cadastrarem sozinhos não teriam permissão na plataforma, mas é melhor bloquear.
2. **Authentication → URL Configuration:**
   * **Site URL:** a URL de produção (ex.: `https://seu-projeto.vercel.app`);
   * **Redirect URLs:** a URL de produção e o padrão dos previews (ex.: `https://*-sua-equipe.vercel.app/**`), além de `http://localhost:5173/**` para desenvolvimento.
3. **Authentication → Emails:** em produção, configure um SMTP próprio (o envio padrão do Supabase tem limite baixo e é só para testes). Revise os textos dos e-mails de convite e recuperação.
4. **Fluxo de acesso:**
   1. O administrador cadastra o usuário na tela **Usuários e permissões**, com perfil e escopo. Se `PLAN_SUPABASE_SERVICE_ROLE_KEY` estiver configurada, a plataforma envia o convite automaticamente; senão, convide pelo painel do Supabase.
   2. O usuário abre o link do convite, define a senha (tela "Definir senha") e entra.
   3. A cada requisição, a API valida o token: assinatura (JWKS ou HS256), expiração, emissor `https://<ref>.supabase.co/auth/v1` e audiência `authenticated`. Em seguida, aplica o perfil e o escopo da tabela `usuarios`.
   4. Login válido no Supabase **sem** cadastro na plataforma recebe **403**. Usuário inativo na plataforma recebe **401**.
5. **Recuperação de senha:** link "Esqueci minha senha" na tela de login (requer o redirecionamento configurado no item 2).

O modo `local` (usuários e senhas próprios, bcrypt + JWT) continua disponível para desenvolvimento e testes. Em produção, prefira `supabase`.

## 7. Row Level Security (RLS) — como a proteção está organizada

* O navegador **nunca** acessa tabelas diretamente: não há chamadas ao PostgREST/Data API. Todo acesso a dados passa pela API, que valida autenticação, perfil, escopo por unidade/curso/turma e regras de negócio no servidor.
* A migração 0002:
  * habilita **RLS em todas as tabelas** do schema `public`, **sem políticas** (ou seja, negação total para `anon` e `authenticated`);
  * **revoga** todos os privilégios desses papéis, inclusive os *default privileges* de tabelas futuras.

  Mesmo com a chave pública, ninguém lê ou escreve dados pela Data API.
* A API e o worker conectam com o papel dono das tabelas (o usuário da string de conexão), que não é afetado pelo RLS. Esse papel é credencial **de servidor** e nunca vai ao frontend.
* Opcional: em **Project Settings → Data API**, remova o schema `public` de *Exposed schemas* para desativar a Data API sobre ele.

## 8. Backup, recuperação e proteção dos dados

* **Backups automáticos:** o Supabase faz backups diários (a retenção depende do plano). Em produção, habilite o **PITR**.
* **Backup lógico manual** (antes de migrações ou cargas grandes):
  ```bash
  DATABASE_URL='<session pooler/direta>' scripts/backup.sh backups/
  ```
  O `pg_dump` deve ser da mesma versão principal do servidor ou mais nova.
* **Restauração** num projeto **novo** ou de homologação, nunca por cima da produção sem decisão explícita:
  ```bash
  pg_restore --no-owner --clean --if-exists -d "$DATABASE_URL" backups/plan_horario_AAAAMMDD_HHMMSS.dump
  ```
* Guarde os arquivos `.dump` fora do repositório. O `.gitignore` já bloqueia `backups/` e `*.dump`.
* A senha do banco e as chaves `service_role` devem ficar só em cofres de senha e nas variáveis do servidor.
* Restrinja o acesso ao painel do Supabase: membros da organização com papel mínimo necessário e MFA ativado.
* **Dados pessoais de instrutores:** apenas perfis com `dados_pessoais.ler` veem e-mails. As exportações são auditadas.

**Recomeçar os cursos (apagar cursos, versões da matriz e UCs) com dados reais:** 1) rode `backend/sql/cursos_conferir_antes_de_limpar.sql` (só leitura: mostra o que será apagado e o que fica); 2) rode `backend/sql/limpar_cursos_recomecar.sql` — apaga cursos, versões, UCs e, por dependerem deles, as turmas (com as aulas programadas) e as competências dos instrutores; mantém unidades, áreas, instrutores, salas, usuários e semestres; guarda cópias em `bkp_competencias_cursos` e `bkp_turmas_cursos`; recusa rodar se houver aula realizada; é um bloco único (tudo ou nada); 3) reimporte os cursos pela planilha “Cursos, matrizes e UCs” (com Modalidade da UC, Carga horária EaD e presencial); 4) rode `backend/sql/restaurar_competencias_apos_cursos.sql` para religar os instrutores às UCs de mesmo código (lista as que não acharam par); 5) reimporte as turmas.

