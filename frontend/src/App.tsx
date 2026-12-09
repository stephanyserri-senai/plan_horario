import { lazy, Suspense, useState } from "react";
import { NavLink, Navigate, Route, Routes, useNavigate } from "react-router-dom";
import { api } from "./api";
import { Campo, Erro, EstadoCenario, Modal } from "./components/ui";
import { useApp } from "./contexto";
import { useOpcoes } from "./hooks";
import { supabase } from "./auth";
import Perfil from "./components/Perfil";
import { principalDoSemestre, rotuloVersao, semestreDe, semestres, versoesDoSemestre } from "./semestre";
import Inicio from "./pages/Inicio";
import Login, { DefinirSenha } from "./pages/Login";
// páginas carregadas só quando abertas (o pacote inicial ficava com 1,3 MB)
const PortalInstrutor = lazy(() => import("./pages/PortalInstrutor"));
const Acompanhamento = lazy(() => import("./pages/Acompanhamento"));
const Consultas = lazy(() => import("./pages/Consultas"));
const Auditoria = lazy(() => import("./pages/Auditoria"));
const Cadastro = lazy(() => import("./pages/Cadastro"));
const Configuracoes = lazy(() => import("./pages/Configuracoes"));
const Regras = lazy(() => import("./pages/Regras"));
const Solicitacoes = lazy(() => import("./pages/Solicitacoes"));
const Epis = lazy(() => import("./pages/Epis"));
const Cronograma = lazy(() => import("./pages/Cronograma"));
const Gargalos = lazy(() => import("./pages/Gargalos"));
const Geracao = lazy(() => import("./pages/Geracao"));
const Grade = lazy(() => import("./pages/Grade"));
const Importacao = lazy(() => import("./pages/Importacao"));
const Planejamento = lazy(() => import("./pages/Planejamento"));
const EntradaTurmas = lazy(() => import("./pages/EntradaTurmas"));
const Relatorios = lazy(() => import("./pages/Relatorios"));
const Simulador = lazy(() => import("./pages/Simulador"));
const Substituicoes = lazy(() => import("./pages/Substituicoes"));
const Impressoes = lazy(() => import("./components/Impressoes"));
const AcompanhamentoTurmas = lazy(() => import("./pages/AcompanhamentoTurmas"));
const CalendarioEscolar = lazy(() => import("./pages/CalendarioEscolar"));
const Diarias = lazy(() => import("./components/Diarias"));
const Agendamentos = lazy(() => import("./components/AgendaAmbientes"));
const Usuarios = lazy(() => import("./pages/Usuarios"));

type Item = { para: string; rotulo: string; icone: string; acao?: string };
// Menu por tarefa: cada perfil vê só o que pode usar (acao = permissão; "a|b" = qualquer uma).
const MENU: { grupo: string; itens: Item[] }[] = [
  { grupo: "Visão geral", itens: [
    { para: "/", rotulo: "Início", icone: "▦", acao: "alocacoes.ler" },
    { para: "/acompanhamento", rotulo: "Ocupação e andamento", icone: "📊", acao: "indicadores.ler" },
    { para: "/consultas", rotulo: "Consultas", icone: "🔎", acao: "alocacoes.ler" },
    { para: "/gargalos", rotulo: "Riscos e gargalos", icone: "⚠", acao: "indicadores.ler" },
    { para: "/relatorios", rotulo: "Relatórios e PCP", icone: "⎙", acao: "exportacao.executar|indicadores.ler" },
  ] },
  { grupo: "Turmas", itens: [
    { para: "/entradas", rotulo: "Workflow de turmas", icone: "🔀", acao: "entradas.gerenciar|cadastros.ler" },
    { para: "/cadastros/turmas", rotulo: "Turmas", icone: "👥", acao: "cadastros.ler" },
    { para: "/turmas-acompanhamento", rotulo: "Acompanhamento das turmas", icone: "📅", acao: "turmas.acompanhar|cadastros.ler" },
    { para: "/epis", rotulo: "EPIs das turmas", icone: "🦺", acao: "cadastros.ler" },
  ] },
  { grupo: "Programação", itens: [
    { para: "/grade", rotulo: "Grade horária", icone: "▤", acao: "alocacoes.ler" },
    { para: "/geracao", rotulo: "Gerar horários", icone: "⚙", acao: "otimizacao.executar" },
    { para: "/planejamento", rotulo: "Semestres e aprovação", icone: "☰", acao: "alocacoes.ler" },
    { para: "/cronograma", rotulo: "Cronograma (Gantt)", icone: "▬", acao: "indicadores.ler" },
    { para: "/simulador", rotulo: "Simular nova turma", icone: "◇", acao: "simulacao.executar" },
    { para: "/substituicoes", rotulo: "Substituições", icone: "🔁", acao: "alocacoes.editar" },
    { para: "/agendamentos", rotulo: "Agendamento de ambientes", icone: "🏫", acao: "alocacoes.ler" },
  ] },
  { grupo: "Solicitações", itens: [
    { para: "/solicitacoes", rotulo: "Solicitações dos instrutores", icone: "📝", acao: "solicitacoes.aprovar" },
    { para: "/impressoes", rotulo: "Pedidos de impressão", icone: "🖨", acao: "solicitacoes.aprovar" },
    { para: "/diarias", rotulo: "Diárias", icone: "🧳", acao: "solicitacoes.aprovar" },
  ] },
  { grupo: "Cadastros", itens: [
    { para: "/cadastros/instrutores", rotulo: "Instrutores", icone: "👤", acao: "cadastros.ler" },
    { para: "/cadastros/cursos", rotulo: "Cursos, matrizes e UCs", icone: "🎓", acao: "cadastros.ler" },
    { para: "/cadastros/ambientes", rotulo: "Salas e laboratórios", icone: "🏫", acao: "cadastros.ler" },
    { para: "/cadastros/recursos", rotulo: "Recursos e equipamentos", icone: "🔧", acao: "cadastros.ler" },
    { para: "/cadastros/unidades", rotulo: "Unidades e áreas", icone: "🏢", acao: "cadastros.ler" },
    { para: "/calendario-escolar", rotulo: "Calendário escolar", icone: "📆", acao: "cadastros.ler" },
    { para: "/cadastros/turnos", rotulo: "Turnos e horários", icone: "🕘", acao: "cadastros.ler" },
    { para: "/importacao", rotulo: "Importar e exportar", icone: "⇅", acao: "importacao.executar|exportacao.executar" },
  ] },
  { grupo: "Administração", itens: [
    { para: "/usuarios", rotulo: "Usuários e permissões", icone: "🔑", acao: "usuarios.gerenciar" },
    { para: "/regras", rotulo: "Regras do sistema", icone: "📘", acao: "cadastros.ler" },
    { para: "/configuracoes", rotulo: "Configurações", icone: "⚒", acao: "configuracoes.editar" },
    { para: "/auditoria", rotulo: "Auditoria", icone: "🕮", acao: "auditoria.ler" },
  ] },
];

/** Página inicial de cada perfil: analista abre o Workflow de turmas; orientação, o Acompanhamento das turmas. */
const INICIO_POR_PERFIL: Record<string, string> = { analista_adm: "/entradas", orientador: "/turmas-acompanhamento" };

/** Trabalho por semestre: escolhe-se o semestre; a versão só aparece quando há mais de uma (ex.: publicada + proposta). */
function SeletorSemestre() {
  const { cenarios, cenario, setCenarioId } = useApp();
  const nav = useNavigate();
  const sems = semestres(cenarios);
  const atual = cenario ? semestreDe(cenario) : "";
  const versoes = versoesDoSemestre(cenarios, atual);
  if (!cenario) return <div className="seletor-cenario"><button className="btn btn-primario" onClick={() => nav("/planejamento")}>+ Criar o primeiro semestre</button></div>;
  return (
    <div className="seletor-cenario">
      <label htmlFor="sem">Semestre</label>
      <select id="sem" value={cenario.tipo === "simulacao" ? "" : atual} onChange={(e) => { const p = principalDoSemestre(cenarios, e.target.value); if (p) setCenarioId(p.id); }}>
        {cenario.tipo === "simulacao" && <option value="">Simulação: {cenario.nome}</option>}
        {sems.map((s) => <option key={s} value={s}>{s}</option>)}
      </select>
      {versoes.length > 1 && cenario.tipo !== "simulacao" && <select aria-label="Versão do semestre" value={cenario.id} onChange={(e) => setCenarioId(Number(e.target.value))}>
        {versoes.map((c) => <option key={c.id} value={c.id}>{rotuloVersao(c)}</option>)}</select>}
      <EstadoCenario estado={cenario.estado} />
    </div>
  );
}

/** Filtro de unidade do topo: vale para todas as páginas de consulta (cadastros, grade, cronograma, indicadores, relatórios…). */
function SeletorUnidade() {
  const { unidade, setUnidade } = useApp();
  const unidades = useOpcoes("unidades");
  if (unidades.length < 2) return null;
  return (
    <div className="seletor-unidade-topo">
      <label htmlFor="unid">Unidade</label>
      <select id="unid" value={unidade} onChange={(e) => setUnidade(e.target.value)} className={unidade ? "filtrado" : ""}>
        <option value="">Todas as unidades</option>
        {unidades.map((u) => <option key={u.id} value={u.id}>{String(u.rotulo).replace(/^Unidade\s+/i, "")}</option>)}
      </select>
    </div>
  );
}

/** Primeiro acesso com a senha inicial: o usuário define a própria senha antes de usar o sistema. */
function PrimeiroAcesso() {
  const { usuario, recarregarUsuario, sair, aviso } = useApp();
  const [f, setF] = useState({ atual: "", nova: "", conf: "" });
  const [erro, setErro] = useState<any>(null);
  const salvar = async () => {
    setErro(null);
    if (f.nova.length < 8) return setErro(new Error("A nova senha deve ter ao menos 8 caracteres."));
    if (f.nova !== f.conf) return setErro(new Error("A confirmação não confere com a nova senha."));
    try {
      await api.post("/api/auth/senha", { senha_atual: f.atual, nova_senha: f.nova });
      aviso("Senha definida. Bem-vindo(a)!");
      await recarregarUsuario();
    } catch (e) { setErro(e); }
  };
  return (
    <div className="login">
      <form className="primeiro-acesso" onSubmit={(e) => { e.preventDefault(); salvar(); }}>
        <img className="login-icone" src="/icone.png" alt="" width={72} height={72} />
        <h1>Primeiro acesso</h1>
        <p className="sub">Olá, {usuario?.nome.split(" ")[0]}! Você entrou com a senha inicial. Para continuar, defina a sua senha (mínimo de 8 caracteres).</p>
        <Campo rotulo="Senha inicial (a que você usou para entrar)"><input type="password" autoComplete="current-password" value={f.atual} onChange={(e) => setF({ ...f, atual: e.target.value })} /></Campo>
        <Campo rotulo="Nova senha"><input type="password" autoComplete="new-password" value={f.nova} onChange={(e) => setF({ ...f, nova: e.target.value })} /></Campo>
        <Campo rotulo="Confirme a nova senha"><input type="password" autoComplete="new-password" value={f.conf} onChange={(e) => setF({ ...f, conf: e.target.value })} /></Campo>
        <Erro erro={erro} />
        <button type="submit" className="btn btn-primario">Definir minha senha e entrar</button>
        <button type="button" className="btn-link" onClick={sair}>Sair</button>
      </form>
    </div>
  );
}

function TrocarSenha({ fechar }: { fechar: () => void }) {
  const { aviso, auth } = useApp();
  const sb = auth?.modo === "supabase";
  const [f, setF] = useState({ atual: "", nova: "", conf: "" });
  const [erro, setErro] = useState<any>(null);
  const salvar = async () => {
    setErro(null);
    if (f.nova.length < 8) return setErro(new Error("A nova senha deve ter ao menos 8 caracteres."));
    if (f.nova !== f.conf) return setErro(new Error("A confirmação não confere com a nova senha."));
    try {
      if (sb) {
        const { error } = await supabase()!.auth.updateUser({ password: f.nova });
        if (error) throw new Error(error.message);
      } else await api.post("/api/auth/senha", { senha_atual: f.atual, nova_senha: f.nova });
      aviso("Senha alterada."); fechar();
    } catch (e) { setErro(e); }
  };
  return (
    <Modal titulo="Alterar minha senha" aberto fechar={fechar}>
      {!sb && <Campo rotulo="Senha atual"><input type="password" autoComplete="current-password" value={f.atual} onChange={(e) => setF({ ...f, atual: e.target.value })} /></Campo>}
      <Campo rotulo="Nova senha" ajuda="Mínimo de 8 caracteres."><input type="password" autoComplete="new-password" value={f.nova} onChange={(e) => setF({ ...f, nova: e.target.value })} /></Campo>
      <Campo rotulo="Confirme a nova senha"><input type="password" autoComplete="new-password" value={f.conf} onChange={(e) => setF({ ...f, conf: e.target.value })} /></Campo>
      <Erro erro={erro} />
      <div className="rodape-modal"><button className="btn" onClick={fechar}>Cancelar</button><button className="btn btn-primario" onClick={salvar}>Salvar</button></div>
    </Modal>
  );
}

function BuscaGlobal() {
  const [q, setQ] = useState("");
  const [res, setRes] = useState<{ ent: string; id: any; rotulo: string }[]>([]);
  const nav = useNavigate();
  const buscar = async (t: string) => {
    setQ(t);
    if (t.length < 2) return setRes([]);
    const ents = ["turmas", "instrutores", "ambientes", "ucs", "cursos"];
    const r = await Promise.all(ents.map((e) => api.get(`/api/cadastros/${e}/opcoes?q=${encodeURIComponent(t)}&limite=5`).then((l: any[]) => l.map((x) => ({ ...x, ent: e }))).catch(() => [])));
    setRes(r.flat().slice(0, 12));
  };
  return (
    <div className="busca-global">
      <input type="search" placeholder="Pesquisa rápida (turma, instrutor, sala, UC…)" aria-label="Pesquisa global" value={q} onChange={(e) => buscar(e.target.value)} />
      {res.length > 0 && (
        <ul className="busca-res">
          {res.map((r) => (
            <li key={r.ent + r.id}><button onClick={() => { setRes([]); setQ(""); nav(r.ent === "turmas" || r.ent === "instrutores" || r.ent === "ambientes" ? `/grade?${r.ent.slice(0, -1).replace("instrutore", "instrutor")}=${r.id}` : `/cadastros/${r.ent}?id=${r.id}`); }}>
              <small>{r.ent}</small> {r.rotulo}</button></li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function App() {
  const { usuario, pode, definirSenha, unidade } = useApp();
  const [menuAberto, setMenuAberto] = useState(false);
  const [trocarSenha, setTrocarSenha] = useState(false);
  if (definirSenha) return <DefinirSenha />;
  if (!usuario) return <Login />;
  if (usuario.trocar_senha) return <PrimeiroAcesso />;
  if (usuario.perfil === "instrutor") return <>
    <Suspense fallback={<p className="mudo">Carregando…</p>}><PortalInstrutor trocarSenha={() => setTrocarSenha(true)} /></Suspense>
    {trocarSenha && <TrocarSenha fechar={() => setTrocarSenha(false)} />}
  </>;
  return (
    <div className="app">
      <aside className={`lateral ${menuAberto ? "aberto" : ""}`}>
        <div className="marca"><img src="/icone.png" alt="" width={40} height={40} /><span>Planejamento<br /><small>Acadêmico</small></span></div>
        <nav aria-label="Menu principal">
          {MENU.map((g) => {
            const itens = g.itens.filter((m) => !m.acao || m.acao.split("|").some((a) => pode(a)));
            return itens.length > 0 && <div key={g.grupo} className="grupo-menu">
              <div className="grupo-titulo">{g.grupo}</div>
              {itens.map((m) => (
                <NavLink key={m.para} to={m.para} end={m.para === "/"} onClick={() => setMenuAberto(false)}>
                  <span aria-hidden="true" className="ico">{m.icone}</span> {m.rotulo}
                </NavLink>
              ))}
            </div>;
          })}
        </nav>
      </aside>
      <div className="principal">
        <header className="topo">
          <button className="btn-icone menu-mobile" aria-label="Abrir menu" onClick={() => setMenuAberto(!menuAberto)}>☰</button>
          <SeletorSemestre />
          <SeletorUnidade />
          <BuscaGlobal />
          <Perfil trocarSenha={() => setTrocarSenha(true)} />
        </header>
        {trocarSenha && <TrocarSenha fechar={() => setTrocarSenha(false)} />}
        <main key={unidade /* trocar a unidade recarrega a página com o novo filtro */}>
          <Suspense fallback={<p className="mudo">Carregando…</p>}>
          <Routes>
            <Route path="/" element={INICIO_POR_PERFIL[usuario.perfil] ? <Navigate to={INICIO_POR_PERFIL[usuario.perfil]} replace /> : <Inicio />} />
            <Route path="/entradas" element={<EntradaTurmas />} />
            <Route path="/turmas-acompanhamento" element={<AcompanhamentoTurmas />} />
            <Route path="/calendario-escolar" element={<CalendarioEscolar />} />
            <Route path="/indicadores" element={<Navigate to="/acompanhamento" replace />} />
            <Route path="/acompanhamento" element={<Acompanhamento />} />
            <Route path="/consultas" element={<Consultas />} />
            <Route path="/cronograma" element={<Cronograma />} />
            <Route path="/grade" element={<Grade />} />
            <Route path="/planejamento" element={<Planejamento />} />
            <Route path="/geracao" element={<Geracao />} />
            <Route path="/simulador" element={<Simulador />} />
            <Route path="/cadastros/:ent" element={<Cadastro />} />
            <Route path="/gargalos" element={<Gargalos />} />
            <Route path="/relatorios" element={<Relatorios />} />
            <Route path="/importacao" element={<Importacao />} />
            <Route path="/usuarios" element={<Usuarios />} />
            <Route path="/configuracoes" element={<Configuracoes />} />
            <Route path="/regras" element={<Regras />} />
            <Route path="/solicitacoes" element={<Solicitacoes />} />
            <Route path="/substituicoes" element={<Substituicoes />} />
            <Route path="/impressoes" element={<Impressoes />} />
            <Route path="/diarias" element={<Diarias />} />
            <Route path="/agendamentos" element={<Agendamentos />} />
            <Route path="/epis" element={<Epis />} />
            <Route path="/auditoria" element={<Auditoria />} />
            <Route path="*" element={<Navigate to="/" />} />
          </Routes>
          </Suspense>
        </main>
      </div>
    </div>
  );
}
