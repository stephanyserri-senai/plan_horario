#!/usr/bin/env bash
# Gera o SQL completo das migrações (Alembic offline) para revisão ou para
# aplicar manualmente no SQL Editor do Supabase. O Alembic continua sendo a
# fonte da verdade; regenere este arquivo sempre que criar uma migração.
set -euo pipefail
cd "$(dirname "$0")/../backend"
ALEMBIC_DATABASE_URL="postgresql+psycopg://usuario:senha@host/banco" python -m alembic upgrade head --sql > sql/schema_completo.sql
echo "Gerado backend/sql/schema_completo.sql"
# Atualização incremental para bancos que já estão na 0002 (ex.: homologação no Supabase)
{
  echo "-- Atualização 0002 -> 0003: unidades Beira Mar e Porto, áreas tecnológicas, turnos oficiais e área nos cadastros."
  echo "-- Não destrutiva: só cria a tabela de áreas, adiciona colunas anuláveis e insere o que ainda não existir."
  echo "-- Cole o arquivo inteiro no SQL Editor do Supabase e clique em Run."
  ALEMBIC_DATABASE_URL="postgresql+psycopg://usuario:senha@host/banco" python -m alembic upgrade 0002:0003 --sql
} > sql/atualizacao_0003.sql
echo "Gerado backend/sql/atualizacao_0003.sql"
{
  echo "-- Atualização 0003 -> 0004: exceção justificada para regras acadêmicas (instrutor/laboratório de outra área, sem competência)."
  echo "-- Não destrutiva. Cole o arquivo inteiro no SQL Editor do Supabase e clique em Run."
  ALEMBIC_DATABASE_URL="postgresql+psycopg://usuario:senha@host/banco" python -m alembic upgrade 0003:0004 --sql
} > sql/atualizacao_0004.sql
echo "Gerado backend/sql/atualizacao_0004.sql"
{
  echo "-- Atualização 0004 -> 0005: portal do instrutor (perfil instrutor, vínculo usuário × instrutor, observações e notificações) e substituição de instrutor nas aulas."
  echo "-- Não destrutiva. Cole o arquivo inteiro no SQL Editor do Supabase e clique em Run."
  ALEMBIC_DATABASE_URL="postgresql+psycopg://usuario:senha@host/banco" python -m alembic upgrade 0004:0005 --sql
} > sql/atualizacao_0005.sql
echo "Gerado backend/sql/atualizacao_0005.sql"
{
  echo "-- Atualização 0005 -> 0006: turno da noite das 18:30 às 22:00 (aulas noturnas já programadas e disponibilidades são deslocadas 10 min)."
  echo "-- Não destrutiva e só age se a noite ainda estiver em 18:20–21:50. Cole o arquivo inteiro no SQL Editor do Supabase e clique em Run."
  ALEMBIC_DATABASE_URL="postgresql+psycopg://usuario:senha@host/banco" python -m alembic upgrade 0005:0006 --sql
} > sql/atualizacao_0006.sql
echo "Gerado backend/sql/atualizacao_0006.sql"
{
  echo "-- Atualização 0006 -> 0007: modalidade do instrutor (mensalista ou horista). Os turnos de planejamento (PL) e projeto (PJ) usam a tabela de bloqueios."
  echo "-- Não destrutiva (todos os instrutores começam como mensalista). Cole o arquivo inteiro no SQL Editor do Supabase e clique em Run."
  ALEMBIC_DATABASE_URL="postgresql+psycopg://usuario:senha@host/banco" python -m alembic upgrade 0006:0007 --sql
} > sql/atualizacao_0007.sql
echo "Gerado backend/sql/atualizacao_0007.sql"
{
  echo "-- Atualização 0007 -> 0008: perfis de usuário = administrador, planejador, instrutor e observador (somente acompanhar)."
  echo "-- Nenhum usuário é apagado: coordenador passa a planejador; gestor e consulta passam a observador."
  echo "-- Cole o arquivo inteiro no SQL Editor do Supabase e clique em Run."
  ALEMBIC_DATABASE_URL="postgresql+psycopg://usuario:senha@host/banco" python -m alembic upgrade 0007:0008 --sql
} > sql/atualizacao_0008.sql
echo "Gerado backend/sql/atualizacao_0008.sql"
{
  echo "-- Atualização 0008 -> 0009: nível do instrutor (básico = AIB e qualificações; técnico = todas as modalidades) e dias EAD da turma (turmas 80-20)."
  echo "-- Não destrutiva: todos os instrutores começam como técnico e nenhuma turma tem dia EAD. Cole o arquivo inteiro no SQL Editor do Supabase e clique em Run."
  ALEMBIC_DATABASE_URL="postgresql+psycopg://usuario:senha@host/banco" python -m alembic upgrade 0008:0009 --sql
} > sql/atualizacao_0009.sql
echo "Gerado backend/sql/atualizacao_0009.sql"
{
  echo "-- Atualização 0009 -> 0010: perfil COORDENADOR (planejador + aprova solicitações), solicitações de folga/substituição dos instrutores,"
  echo "-- UC transversal ou técnica, competência 'sim' / 'em partes' (sob supervisão vira em partes) e turno de SÁBADO (09:00–13:00) em cada unidade."
  echo "-- Não destrutiva. Cole o arquivo inteiro no SQL Editor do Supabase e clique em Run."
  ALEMBIC_DATABASE_URL="postgresql+psycopg://usuario:senha@host/banco" python -m alembic upgrade 0009:0010 --sql
} > sql/atualizacao_0010.sql
echo "Gerado backend/sql/atualizacao_0010.sql"
{
  echo "-- Atualização 0010 -> 0011: turmas PFP — turno INTEGRAL (08:00–12:00 e 13:00–17:00, 8 aulas) em cada unidade;"
  echo "-- instrutores com manhã e tarde (MV) passam a poder dar aula de dia inteiro. Não destrutiva. Cole no SQL Editor do Supabase e clique em Run."
  ALEMBIC_DATABASE_URL="postgresql+psycopg://usuario:senha@host/banco" python -m alembic upgrade 0010:0011 --sql
} > sql/atualizacao_0011.sql
echo "Gerado backend/sql/atualizacao_0011.sql"
{
  echo "-- Atualização 0011 -> 0012: turmas PFP em manhã (08–12) e tarde (13–17) com UC/instrutor diferentes; carga horária em minutos reais"
  echo "-- (cada aula vale 55 min de dia, 50 à noite); versão da matriz por tipo de oferta. Não destrutiva. Cole no SQL Editor do Supabase e clique em Run."
  ALEMBIC_DATABASE_URL="postgresql+psycopg://usuario:senha@host/banco" python -m alembic upgrade 0011:0012 --sql
} > sql/atualizacao_0012.sql
echo "Gerado backend/sql/atualizacao_0012.sql"
{
  echo "-- Atualização 0012 -> 0013: EPIs por curso (quantidade por aluno e antecedência) e controle por turma"
  echo "-- (prazo, comprado/separado, entregue). Só cria tabelas. Cole no SQL Editor do Supabase e clique em Run."
  ALEMBIC_DATABASE_URL="postgresql+psycopg://usuario:senha@host/banco" python -m alembic upgrade 0012:0013 --sql
} > sql/atualizacao_0013.sql
echo "Gerado backend/sql/atualizacao_0013.sql"
{
  echo "-- Atualização 0013 -> 0014: cursos que não precisam de EPI (coluna cursos.dispensa_epi, padrão falso)."
  echo "-- Só acrescenta a coluna. Cole no SQL Editor do Supabase e clique em Run."
  ALEMBIC_DATABASE_URL="postgresql+psycopg://usuario:senha@host/banco" python -m alembic upgrade 0013:0014 --sql
} > sql/atualizacao_0014.sql
echo "Gerado backend/sql/atualizacao_0014.sql"
{
  echo "-- Atualização 0014 -> 0015: turmas modulares (módulos e módulo em curso; o código leva o módulo) e exceção de"
  echo "-- reposição aos sábados. Não destrutiva. Cole no SQL Editor do Supabase e clique em Run."
  ALEMBIC_DATABASE_URL="postgresql+psycopg://usuario:senha@host/banco" python -m alembic upgrade 0014:0015 --sql
} > sql/atualizacao_0015.sql
echo "Gerado backend/sql/atualizacao_0015.sql"
{
  echo "-- Atualização 0015 -> 0016: PDI dos instrutores (UCs a aprender/completar e certificações, com prioridade, prazo"
  echo "-- e situação), a partir do índice de aderência. Só cria a tabela. Cole no SQL Editor do Supabase e clique em Run."
  ALEMBIC_DATABASE_URL="postgresql+psycopg://usuario:senha@host/banco" python -m alembic upgrade 0015:0016 --sql
} > sql/atualizacao_0016.sql
echo "Gerado backend/sql/atualizacao_0016.sql"
{
  echo "-- Atualização 0016 -> 0017: termo de horas mensal dos instrutores horistas (horas de aula do mês e outras"
  echo "-- ocupações; muda a cada mês). Só cria a tabela. Cole no SQL Editor do Supabase e clique em Run."
  ALEMBIC_DATABASE_URL="postgresql+psycopg://usuario:senha@host/banco" python -m alembic upgrade 0016:0017 --sql
} > sql/atualizacao_0017.sql
echo "Gerado backend/sql/atualizacao_0017.sql"
{
  echo "-- Atualização 0017 -> 0018: dias da semana do termo de horas do horista (o termo é ajustável por urgência,"
  echo "-- com a concordância do instrutor). Só acrescenta a coluna. Cole no SQL Editor do Supabase e clique em Run."
  ALEMBIC_DATABASE_URL="postgresql+psycopg://usuario:senha@host/banco" python -m alembic upgrade 0017:0018 --sql
} > sql/atualizacao_0018.sql
echo "Gerado backend/sql/atualizacao_0018.sql"
{
  echo "-- Atualização 0018 -> 0019: UC presencial ou EAD (cursos.preve_ead e unidades_curriculares.modalidade; tudo o que"
  echo "-- existe continua presencial). Só acrescenta colunas. Cole no SQL Editor do Supabase e clique em Run."
  ALEMBIC_DATABASE_URL="postgresql+psycopg://usuario:senha@host/banco" python -m alembic upgrade 0018:0019 --sql
} > sql/atualizacao_0019.sql
echo "Gerado backend/sql/atualizacao_0019.sql"
{
  echo "-- Atualização 0019 -> 0020: termo de horas por dia e turno (agenda do mês: em cada dia, os turnos com aula ou"
  echo "-- planejamento). Só acrescenta a coluna; os termos existentes continuam valendo. Cole no SQL Editor do Supabase e clique em Run."
  ALEMBIC_DATABASE_URL="postgresql+psycopg://usuario:senha@host/banco" python -m alembic upgrade 0019:0020 --sql
} > sql/atualizacao_0020.sql
echo "Gerado backend/sql/atualizacao_0020.sql"
{
  echo "-- Atualização 0020 -> 0021: pedidos de impressão dos instrutores (pelo portal, até a quinta-feira da semana anterior"
  echo "-- ao uso), atendidos pela coordenação. Só cria a tabela. Cole no SQL Editor do Supabase e clique em Run."
  ALEMBIC_DATABASE_URL="postgresql+psycopg://usuario:senha@host/banco" python -m alembic upgrade 0020:0021 --sql
} > sql/atualizacao_0021.sql
echo "Gerado backend/sql/atualizacao_0021.sql"
{
  echo "-- Atualização 0021 -> 0022: troca de senha obrigatória no primeiro acesso (usuarios.trocar_senha). Só acrescenta a"
  echo "-- coluna. Cole no SQL Editor do Supabase e clique em Run."
  ALEMBIC_DATABASE_URL="postgresql+psycopg://usuario:senha@host/banco" python -m alembic upgrade 0021:0022 --sql
} > sql/atualizacao_0022.sql
echo "Gerado backend/sql/atualizacao_0022.sql"
{
  echo "-- Atualização 0022 -> 0023: versões do mesmo curso por público (PAGANTE, SEDU, AIT...): o público aceita até 30"
  echo "-- caracteres e a versão passa a ser única por curso + versão + público. Não apaga nada. Cole no SQL Editor e clique em Run."
  ALEMBIC_DATABASE_URL="postgresql+psycopg://usuario:senha@host/banco" python -m alembic upgrade 0022:0023 --sql
} > sql/atualizacao_0023.sql
echo "Gerado backend/sql/atualizacao_0023.sql"
{
  echo "-- Atualização 0023 -> 0024: agendamento de ambientes (salas e laboratórios) pelos instrutores, confirmado pela"
  echo "-- supervisão. Só cria a tabela. Cole no SQL Editor do Supabase e clique em Run."
  ALEMBIC_DATABASE_URL="postgresql+psycopg://usuario:senha@host/banco" python -m alembic upgrade 0023:0024 --sql
} > sql/atualizacao_0024.sql
echo "Gerado backend/sql/atualizacao_0024.sql"
{
  echo "-- Atualização 0024 -> 0025: turnos M, V e N (matutino, vespertino, noturno): o código T passa a V e os nomes mudam;"
  echo "-- cria o turno V de sábado (14:00–18:00). Nada é apagado. Cole no SQL Editor do Supabase e clique em Run."
  ALEMBIC_DATABASE_URL="postgresql+psycopg://usuario:senha@host/banco" python -m alembic upgrade 0024:0025 --sql
} > sql/atualizacao_0025.sql
echo "Gerado backend/sql/atualizacao_0025.sql"
{
  echo "-- Atualização 0025 -> 0026: solicitação de diárias (recursos extras) para instrutores em eventos e projetos,"
  echo "-- registrada e aprovada pela supervisão. Só cria a tabela. Cole no SQL Editor do Supabase e clique em Run."
  ALEMBIC_DATABASE_URL="postgresql+psycopg://usuario:senha@host/banco" python -m alembic upgrade 0025:0026 --sql
} > sql/atualizacao_0026.sql
echo "Gerado backend/sql/atualizacao_0026.sql"
{
  echo "-- Atualização 0026 -> 0027: instrutor com gestor imediato e uniforme (jaleco em 3 referências, blusa e botina)."
  echo "-- Só acrescenta colunas. Cole no SQL Editor do Supabase e clique em Run."
  ALEMBIC_DATABASE_URL="postgresql+psycopg://usuario:senha@host/banco" python -m alembic upgrade 0026:0027 --sql
} > sql/atualizacao_0027.sql
echo "Gerado backend/sql/atualizacao_0027.sql"
{
  echo "-- Atualização 0027 -> 0028: UC com carga TOTAL, EaD e PRESENCIAL e modalidade presencial, EAD ou semipresencial."
  echo "-- Preserva os dados: UC EAD = tudo EaD; as demais = tudo presencial, marcadas com divisao_confirmada = false (a conferir)."
  echo "-- Cole no SQL Editor do Supabase e clique em Run."
  ALEMBIC_DATABASE_URL="postgresql+psycopg://usuario:senha@host/banco" python -m alembic upgrade 0027:0028 --sql
} > sql/atualizacao_0028.sql
echo "Gerado backend/sql/atualizacao_0028.sql"
{
  echo "-- Atualização 0028 -> 0029: workflow de entrada de turmas, calendário/ações da turma, hora-relógio por curso,"
  echo "-- parte teórica/prática da aula e os perfis analista administrativo e orientação. Nada é apagado."
  echo "-- Cole no SQL Editor do Supabase e clique em Run."
  ALEMBIC_DATABASE_URL="postgresql+psycopg://usuario:senha@host/banco" python -m alembic upgrade 0028:0029 --sql
} > sql/atualizacao_0029.sql
echo "Gerado backend/sql/atualizacao_0029.sql"
{
  echo "-- Atualização 0029 -> 0030: calendário escolar importado da planilha (F-OP-037) por turno da unidade (diurno/noturno),"
  echo "-- siglas da planilha nas exceções e calendário próprio da turma (seguir a escola ou individual). Nada é apagado."
  echo "-- Cole no SQL Editor do Supabase e clique em Run."
  ALEMBIC_DATABASE_URL="postgresql+psycopg://usuario:senha@host/banco" python -m alembic upgrade 0029:0030 --sql
} > sql/atualizacao_0030.sql
echo "Gerado backend/sql/atualizacao_0030.sql"
{
  echo "-- Atualização 0030 -> 0031: UC já realizada em outro módulo da turma (turma_uc.modulo_realizado). Só acrescenta a coluna."
  echo "-- Cole no SQL Editor do Supabase e clique em Run."
  ALEMBIC_DATABASE_URL="postgresql+psycopg://usuario:senha@host/banco" python -m alembic upgrade 0030:0031 --sql
} > sql/atualizacao_0031.sql
echo "Gerado backend/sql/atualizacao_0031.sql"
