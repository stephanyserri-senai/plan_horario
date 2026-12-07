import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "../api";
import { Abas, Campo, Card, Erro, Modal, Pagina, Tabela, useCarregar } from "../components/ui";
import { useApp } from "../contexto";
import { useOpcoes } from "../hooks";

/** Perfis da plataforma (o código interno "coordenador" aparece como Supervisão). */
const PERFIS: Record<string, string> = { administrador: "Administrador", planejador: "Planejador", coordenador: "Supervisão",
  analista_adm: "Analista administrativo", orientador: "Orientação", instrutor: "Instrutor", observador: "Observador" };
const AJUDA_PERFIL: Record<string, string> = {
  administrador: "Gestão do projeto: tudo, inclusive usuários, configurações, aprovação e publicação.",
  planejador: "Usa o planejamento: cadastros, grade, geração de horários, simulações, importação e relatórios.",
  coordenador: "Tudo o que o planejador faz e, além disso, aprova ou recusa as solicitações de folga e substituição dos instrutores.",
  instrutor: "Portal do instrutor: os próprios dados, turmas, observações e notificações.",
  analista_adm: "Workflow de entrada de turmas (solicitação, análise, confirmação).",
  orientador: "Acompanhamento das turmas: calendário, conselhos de classe, ações e EPIs.",
  observador: "Só acompanha: consulta cadastros, grade, cronograma, indicadores e baixa relatórios, sem alterar nada.",
};

export default function Usuarios() {
  const [sp] = useSearchParams();
  const [aba, setAba] = useState(sp.get("aba") || "usuarios");
  return (
    <Pagina titulo="Usuários e permissões" descricao="Perfis configuráveis e escopo por unidade, curso ou turma. A autorização é sempre validada no servidor.">
      <Abas abas={[{ id: "usuarios", rotulo: "Usuários" }, { id: "equipe", rotulo: "Acessos da equipe" }, { id: "perfis", rotulo: "Perfis e ações" }]} ativa={aba} mudar={setAba} />
      {aba === "usuarios" ? <ListaUsuarios /> : aba === "equipe" ? <AcessosEquipe /> : <Perfis />}
    </Pagina>
  );
}

function ListaUsuarios() {
  const { auth, aviso } = useApp();
  const supabase = auth?.modo === "supabase";
  const us = useCarregar<any[]>(() => api.get("/api/usuarios"), []);
  const [ed, setEd] = useState<any | null>(null);
  const [erro, setErro] = useState<any>(null);
  const unidades = useOpcoes("unidades");
  const cursos = useOpcoes("cursos");
  const turmas = useOpcoes("turmas");
  const instrutores = useOpcoes("instrutores");
  const fontes: Record<string, any[]> = { unidade: unidades, curso: cursos, turma: turmas };
  const salvar = async () => {
    setErro(null);
    try {
      const r = ed.id ? await api.put(`/api/usuarios/${ed.id}`, ed) : await api.post("/api/usuarios", ed);
      if (r.convite) aviso(r.convite.enviado ? "Convite enviado pelo Supabase Auth." : `Usuário criado; convite não enviado: ${r.convite.erro}`, r.convite.enviado ? "ok" : "info");
      setEd(null); us.recarregar();
    } catch (e) { setErro(e); }
  };
  return (
    <>
      <button className="btn btn-primario" onClick={() => setEd({ nome: "", email: "", perfil: "observador", escopos: [], acesso_global: false })}>+ Novo usuário</button>
      <Tabela colunas={[{ chave: "nome", rotulo: "Nome" }, { chave: "email", rotulo: "E-mail" }, { chave: "perfil", rotulo: "Perfil", render: (u: any) => u.perfil === "instrutor" ? <>Instrutor {u.instrutor_id ? "" : <small className="tom-erro">(sem vínculo)</small>}</> : PERFIS[u.perfil] || u.perfil }, { chave: "acesso_global", rotulo: "Acesso global" },
        { chave: "escopos", rotulo: "Escopo", render: (u: any) => u.escopos.map((e: any) => `${e.tipo} #${e.id}`).join(", ") || (u.acesso_global ? "todas" : "nenhum") },
        { chave: "ativo", rotulo: "Ativo" },
        ...(supabase ? [{ chave: "vinculado_supabase", rotulo: "Acesso Supabase", render: (u: any) => u.vinculado_supabase ? "vinculado" : <span onClick={(e) => e.stopPropagation()}>aguardando 1º acesso <button className="btn-link" onClick={async () => {
          const r = await api.post(`/api/usuarios/${u.id}/convite`); aviso(r.enviado ? "Convite reenviado." : r.erro, r.enviado ? "ok" : "erro"); }}>reenviar convite</button></span> }] : []), { chave: "ultimo_acesso", rotulo: "Último acesso", render: (u: any) => u.ultimo_acesso ? new Date(u.ultimo_acesso).toLocaleString("pt-BR") : "—" }]}
        linhas={us.dados || []} aoClicar={(u) => setEd({ ...u })} />
      <Modal titulo={ed?.id ? "Editar usuário" : "Novo usuário"} aberto={!!ed} fechar={() => setEd(null)} largo>
        {ed && <>
          <div className="form-grid">
            <Campo rotulo="Nome" obrigatorio><input value={ed.nome} onChange={(e) => setEd({ ...ed, nome: e.target.value })} /></Campo>
            <Campo rotulo="E-mail" obrigatorio><input type="email" disabled={!!ed.id} value={ed.email} onChange={(e) => setEd({ ...ed, email: e.target.value })} /></Campo>
            {supabase ? <p className="sub">A senha é definida pelo próprio usuário no Supabase Auth (convite por e-mail).</p> :
              <Campo rotulo={ed.id ? "Nova senha (opcional)" : "Senha"} obrigatorio={!ed.id} ajuda="Senha inicial (mínimo 8 caracteres; guardada com bcrypt): no primeiro acesso a pessoa define a dela."><input type="password" autoComplete="new-password" value={ed.senha || ""} onChange={(e) => setEd({ ...ed, senha: e.target.value })} /></Campo>}
            <Campo rotulo="Perfil" ajuda={AJUDA_PERFIL[ed.perfil]}><select value={ed.perfil} onChange={(e) => setEd({ ...ed, perfil: e.target.value })}>
              {Object.entries(PERFIS).map(([p, r]) => <option key={p} value={p}>{r}</option>)}</select></Campo>
            {ed.perfil === "instrutor" && <Campo rotulo="Cadastro do instrutor" obrigatorio ajuda="O instrutor só vê e atualiza os próprios dados e turmas no portal.">
              <select value={ed.instrutor_id ?? ""} onChange={(e) => setEd({ ...ed, instrutor_id: e.target.value ? Number(e.target.value) : null })}>
                <option value="">— (ou mesmo e-mail do cadastro)</option>{instrutores.map((o) => <option key={o.id} value={o.id}>{o.rotulo}</option>)}</select></Campo>}
            <Campo rotulo="Acesso"><label><input type="checkbox" checked={ed.acesso_global} onChange={(e) => setEd({ ...ed, acesso_global: e.target.checked })} /> Todas as unidades</label>
              {ed.id && <label><input type="checkbox" checked={ed.ativo} onChange={(e) => setEd({ ...ed, ativo: e.target.checked })} /> Ativo</label>}</Campo>
          </div>
          {!ed.acesso_global && ed.perfil !== "instrutor" && <Card titulo="Escopo de acesso">
            {ed.escopos.map((e: any, i: number) => <div key={i} className="linha">
              <select value={e.tipo} onChange={(x) => { const n = [...ed.escopos]; n[i] = { tipo: x.target.value, id: "" }; setEd({ ...ed, escopos: n }); }}><option value="unidade">Unidade</option><option value="curso">Curso</option><option value="turma">Turma</option></select>
              <select value={e.id} onChange={(x) => { const n = [...ed.escopos]; n[i] = { ...e, id: x.target.value }; setEd({ ...ed, escopos: n }); }}><option value="">—</option>{(fontes[e.tipo] || []).map((o) => <option key={o.id} value={o.id}>{o.rotulo}</option>)}</select>
              <button className="btn-link" onClick={() => setEd({ ...ed, escopos: ed.escopos.filter((_: any, k: number) => k !== i) })}>remover</button></div>)}
            <button className="btn" onClick={() => setEd({ ...ed, escopos: [...ed.escopos, { tipo: "unidade", id: "" }] })}>+ Escopo</button>
          </Card>}
          <Erro erro={erro} />
          <div className="rodape-modal"><button className="btn btn-primario" onClick={salvar}>Salvar</button></div>
        </>}
      </Modal>
    </>
  );
}

const SITUACAO: Record<string, string> = { pronto: "pronto", sem_email: "sem e-mail no cadastro", email_em_uso: "e-mail já usado por outro login" };

/** Login para toda a equipe: todos os instrutores ativos (ligados ao cadastro) e, por lista, os demais perfis. */
function AcessosEquipe() {
  const { auth, aviso } = useApp();
  const supabase = auth?.modo === "supabase";
  const pend = useCarregar<any>(() => api.get("/api/instrutores/acessos-pendentes"), []);
  const [senha, setSenha] = useState("");
  const [emails, setEmails] = useState<Record<number, string>>({});
  const [res, setRes] = useState<any>(null);
  const [texto, setTexto] = useState("");
  const [global, setGlobal] = useState(true);
  const [resLote, setResLote] = useState<any>(null);
  const [erro, setErro] = useState<any>(null);
  const lista: any[] = pend.dados?.sem_acesso || [];
  const prontos = lista.filter((i) => i.situacao === "pronto" || (i.situacao === "sem_email" && (emails[i.id] || "").includes("@")));
  const senhaOk = supabase || senha.length >= 8;
  const linhas = texto.split("\n").map((l) => l.split(/[;\t]/).map((x) => x.trim())).filter((c) => c.some(Boolean))
    .map(([nome, email, perfil]) => ({ nome, email, perfil }));

  const criarInstrutores = async () => {
    setErro(null);
    if (!confirm(`Criar o login de ${prontos.length} instrutor(es)?`)) return;
    try {
      const r = await api.post("/api/instrutores/acessos-em-lote", { senha, emails, instrutor_ids: prontos.map((i) => i.id) });
      setRes(r); setEmails({}); pend.recarregar(); aviso(`${r.criados.length} acesso(s) criado(s).`, "ok");
    } catch (e) { setErro(e); }
  };
  const criarLote = async () => {
    setErro(null);
    try {
      const r = await api.post("/api/usuarios/lote", { senha, linhas, acesso_global: global });
      setResLote(r); if (r.criados.length) setTexto(""); aviso(`${r.criados.length} usuário(s) criado(s).`, "ok");
    } catch (e) { setErro(e); }
  };
  return (
    <>
      <Card titulo="Senha inicial">
        {supabase ? <p className="sub">Login pelo Supabase Auth: cada pessoa recebe um convite por e-mail e define a própria senha.</p> : <>
          <p className="sub">Uma senha inicial comum para os acessos criados aqui (guardada só como hash bcrypt). No primeiro acesso cada pessoa é obrigada
            a criar a dela antes de usar o sistema. Passe a senha inicial à equipe por um canal interno — ela não fica gravada em lugar nenhum.</p>
          <Campo rotulo="Senha inicial" obrigatorio ajuda="Mínimo 8 caracteres."><input type="password" autoComplete="new-password" value={senha} onChange={(e) => setSenha(e.target.value)} /></Campo>
        </>}
      </Card>
      <Erro erro={erro} />
      <Card titulo="Acessos dos instrutores">
        {!pend.dados ? <p>Carregando…</p> : <>
          <p className="sub">{pend.dados.instrutores_ativos} instrutor(es) ativo(s); <b>{lista.length}</b> ainda sem login. O login usa o e-mail do cadastro
            e fica ligado ao instrutor (portal: os próprios dados, turmas, termo, impressões e agendamentos). Quem não tem e-mail: preencha aqui.</p>
          {lista.length > 0 && <div className="tabela-wrap"><table className="tabela"><thead><tr><th>Instrutor</th><th>Matrícula</th><th>E-mail de login</th><th>Situação</th></tr></thead>
            <tbody>{lista.map((i) => <tr key={i.id}><td>{i.nome}</td><td>{i.matricula}</td>
              <td>{i.situacao === "sem_email" ? <input type="email" placeholder="e-mail do instrutor" value={emails[i.id] || ""}
                onChange={(e) => setEmails({ ...emails, [i.id]: e.target.value })} /> : i.email}</td>
              <td className={i.situacao === "email_em_uso" ? "tom-erro" : i.situacao === "pronto" ? "" : "mudo"}>{SITUACAO[i.situacao]}</td></tr>)}</tbody></table></div>}
          <div className="rodape-modal"><button className="btn btn-primario" disabled={!prontos.length || !senhaOk} onClick={criarInstrutores}>
            {supabase ? "Convidar" : "Criar login de"} {prontos.length} instrutor(es)</button></div>
          {res && <p className="sub">{res.criados.length} criado(s){res.falhas.length ? ` · sem acesso: ${res.falhas.map((f: any) => `${f.instrutor} (${f.motivo})`).join("; ")}` : ""}</p>}
        </>}
      </Card>
      <Card titulo="Demais usuários (supervisão, planejamento, administrativo, orientação…)">
        <p className="sub">Uma pessoa por linha: <code>nome; e-mail; perfil</code> (pode colar três colunas do Excel). Perfis: Administrador, Planejador,
          Supervisão, Analista administrativo, Orientação, Observador. Quem já tem login é pulado.</p>
        <textarea rows={8} style={{ width: "100%" }} value={texto} onChange={(e) => setTexto(e.target.value)}
          placeholder={"Nome da pessoa; nome.sobrenome@senai...; Supervisão"} />
        <label className="check"><input type="checkbox" checked={global} onChange={(e) => setGlobal(e.target.checked)} /> Acesso a todas as unidades
          <small className="mudo"> (desmarcado: defina o escopo de cada um depois, na aba Usuários)</small></label>
        <div className="rodape-modal"><button className="btn btn-primario" disabled={!linhas.length || !senhaOk} onClick={criarLote}>Criar {linhas.length} usuário(s)</button></div>
        {resLote && <p className="sub">{resLote.criados.length} criado(s) · {resLote.pulados.length} já tinham login
          {resLote.falhas.length ? ` · com problema: ${resLote.falhas.map((f: any) => `linha ${f.linha} ${f.nome} (${f.motivo})`).join("; ")}` : ""}</p>}
      </Card>
    </>
  );
}

function Perfis() {
  const p = useCarregar<any>(() => api.get("/api/perfis"), []);
  const { aviso, pode } = useApp();
  if (!p.dados) return <p>Carregando…</p>;
  const { perfis, acoes, matriz } = p.dados;
  const alternar = async (perfil: string, acao: string, on: boolean) => {
    const novas = on ? [...matriz[perfil], acao] : matriz[perfil].filter((a: string) => a !== acao);
    try { await api.put(`/api/perfis/${perfil}`, { acoes: novas }); p.recarregar(); } catch (e: any) { aviso(e.message, "erro"); }
  };
  return (
    <div className="tabela-wrap"><table className="tabela"><thead><tr><th>Ação</th>{perfis.map((x: string) => <th key={x}>{PERFIS[x] || x}</th>)}</tr></thead>
      <tbody>{Object.entries(acoes).map(([a, d]: any) => <tr key={a}><th>{d}<br /><small><code>{a}</code></small></th>{perfis.map((x: string) => (
        <td key={x}><input type="checkbox" aria-label={`${x}: ${d}`} disabled={!pode("usuarios.gerenciar")} checked={matriz[x].includes(a)} onChange={(e) => alternar(x, a, e.target.checked)} /></td>))}</tr>)}</tbody></table></div>
  );
}
