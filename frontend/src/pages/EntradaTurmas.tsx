import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, dataBR } from "../api";
import { Badge, Campo, Modal, Pagina, useCarregar } from "../components/ui";
import { useApp } from "../contexto";
import { useOpcoes } from "../hooks";

const TOM: Record<string, string> = { solicitada: "neutro", em_analise: "info", aguardando_confirmacao: "alerta", confirmada: "ok", cancelada: "erro" };
const ACAO: Record<string, string> = { em_analise: "Iniciar análise", aguardando_confirmacao: "Pronta para confirmar", confirmada: "✔ Confirmar turma",
  cancelada: "Cancelar", solicitada: "Voltar para solicitada" };
const DIAS = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const VAZIO = { titulo: "", origem: "", cliente: "", curso_id: "", matriz_id: "", tipo_oferta: "", numero_turma: "", unidade_id: "", turno_id: "",
  qtd_alunos: "", data_inicio: "", data_fim: "", dias_possiveis: [0, 1, 2, 3, 4], prioridade: 3, observacoes: "" };

const COR: Record<string, string> = { solicitada: "#8a94a6", em_analise: "#2f6fab", aguardando_confirmacao: "#d9822b", confirmada: "#1e7d4f", cancelada: "#c0392b" };
const VIAB: Record<string, [string, string]> = { provavel: ["ok", "Cabe — capacidade suficiente"], condicionada: ["alerta", "Cabe com ajustes"],
  inviavel_sem_novos_recursos: ["erro", "Não cabe sem novos recursos"] };
const MES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const iso = (d: Date) => d.toISOString().slice(0, 10);

/** Workflow de turmas: a demanda é acompanhada até ter curso, datas, turno… e só ao CONFIRMAR vira turma e entra no ciclo
 *  de programação. Linha do tempo mostra entradas e previsões; qualquer entrada ainda não alinhada (ou um rascunho) pode
 *  ser SIMULADA contra a capacidade do semestre sem gravar nada. Analista administrativo conduz; supervisão também pode. */
export default function EntradaTurmas({ embutido = false }: { embutido?: boolean }) {
  const { pode, aviso } = useApp();
  const editavel = pode("entradas.gerenciar");
  const r = useCarregar<any>(() => api.get("/api/entradas-turma"), []);
  const [aberta, setAberta] = useState<any>(null);
  const [visao, setVisao] = useState<"tempo" | "quadro">("tempo");
  const [mostrarCanceladas, setMostrarCanceladas] = useState(false);
  const [busca, setBusca] = useState("");
  const d = r.dados;
  const itens = (d?.itens || []).filter((i: any) => (mostrarCanceladas || i.status !== "cancelada")
    && (!busca || [i.titulo, i.cliente, i.curso, i.origem, i.turma].join(" ").toLowerCase().includes(busca.toLowerCase())));
  const colunas = (d?.etapas || []).filter((e: any) => mostrarCanceladas || e.valor !== "cancelada");
  const previsoes = (d?.itens || []).filter((i: any) => !["confirmada", "cancelada"].includes(i.status));
  const alunosPrev = previsoes.reduce((a: number, i: any) => a + (Number(i.qtd_alunos) || 0), 0);
  const mover = async (e: any, para: string) => {
    let nota: string | null = null;
    if (para === "cancelada") { nota = window.prompt("Motivo do cancelamento:"); if (!nota) return; }
    try {
      const x = await api.post(`/api/entradas-turma/${e.id}/etapa`, { para, nota });
      aviso(para === "confirmada" ? `Turma ${x.turma} criada e enviada para a programação.` : `“${e.titulo}”: ${x.status_rotulo}.`);
      r.recarregar(); if (aberta?.id === e.id) setAberta(x);
    } catch (er: any) { aviso(er.message, "erro"); }
  };
  const acoes = <span className="acoes-linha">
        <button className="btn" onClick={() => setAberta({ ...VAZIO, __nova: true, __simular: true })}>🔮 Simular possível entrada</button>
        {editavel && <button className="btn btn-primario" onClick={() => setAberta({ ...VAZIO, __nova: true })}>+ Nova demanda</button>}</span>;
  const corpo = (<>
      {r.carregando && !d && <p role="status">Carregando…</p>}
      {r.erro && <div className="erro-box">{r.erro}</div>}
      {d && <>
        <div className="wf-funil" aria-label="Etapas">
          {d.etapas.filter((e: any) => e.valor !== "cancelada").map((e: any, k: number) => (
            <div key={e.valor} className="wf-funil-etapa" style={{ borderColor: COR[e.valor] }}>
              <b style={{ color: COR[e.valor] }}>{e.total}</b><span>{e.rotulo}</span>{k < 3 && <i aria-hidden>›</i>}</div>))}
          <div className="wf-funil-etapa wf-funil-prev"><b>{previsoes.length}</b><span>previsões em aberto{alunosPrev ? ` · ${alunosPrev} alunos` : ""}</span></div>
        </div>
        <div className="wf-barra">
          <span className="seg-botoes" role="tablist">
            <button className={`btn btn-pequeno ${visao === "tempo" ? "btn-primario" : ""}`} onClick={() => setVisao("tempo")}>📅 Linha do tempo</button>
            <button className={`btn btn-pequeno ${visao === "quadro" ? "btn-primario" : ""}`} onClick={() => setVisao("quadro")}>🗂 Quadro por etapa</button></span>
          <input type="search" placeholder="Buscar demanda, cliente, curso…" value={busca} onChange={(e) => setBusca(e.target.value)} />
          <label className="wf-canceladas"><input type="checkbox" checked={mostrarCanceladas} onChange={(e) => setMostrarCanceladas(e.target.checked)} /> mostrar canceladas</label>
        </div>
        {visao === "tempo" ? <LinhaDoTempo itens={itens} abrir={setAberta} /> : (
        <div className="wf-quadro" style={{ gridTemplateColumns: `repeat(${colunas.length}, minmax(240px, 1fr))` }}>
          {colunas.map((col: any) => (
            <section key={col.valor} className={`wf-coluna t-${col.valor}`} aria-label={col.rotulo}>
              <h3>{col.rotulo} <small className="mudo">({itens.filter((i: any) => i.status === col.valor).length})</small></h3>
              {itens.filter((i: any) => i.status === col.valor).map((i: any) => (
                <article key={i.id} className="wf-card" onClick={() => setAberta(i)} role="button" tabIndex={0}
                  onKeyDown={(ev) => { if (ev.key === "Enter") setAberta(i); }}>
                  <b>{i.titulo}</b>
                  <small className="mudo">{[i.origem, i.cliente].filter(Boolean).join(" · ") || "—"}</small>
                  {i.curso && <small>🎓 {i.curso}{i.versao ? ` · ${i.versao}` : ""}</small>}
                  {(i.data_inicio || i.turno) && <small>📅 {i.data_inicio ? `${dataBR(i.data_inicio)} a ${i.data_fim ? dataBR(i.data_fim) : "?"}` : ""}{i.turno ? ` · ${i.turno}` : ""}{i.qtd_alunos ? ` · ${i.qtd_alunos} alunos` : ""}</small>}
                  {i.turma && <small className="ok-txt">✔ turma {i.turma}</small>}
                  {i.status !== "confirmada" && i.status !== "cancelada" && (i.pendencias.length
                    ? <small className="alerta-txt">Falta: {i.pendencias.join(", ")}</small> : <small className="ok-txt">✔ tudo definido</small>)}
                  {editavel && i.proximos.length > 0 && <span className="wf-acoes" onClick={(ev) => ev.stopPropagation()}>
                    {i.proximos.filter((p: string) => p !== "solicitada").map((p: string) => <button key={p}
                      className={`btn btn-pequeno ${p === "confirmada" ? "btn-primario" : ""}`} disabled={p === "confirmada" && !i.pode_confirmar}
                      title={p === "confirmada" && !i.pode_confirmar ? "Preencha o que falta" : undefined} onClick={() => mover(i, p)}>{ACAO[p]}</button>)}
                  </span>}
                </article>))}
              {!itens.some((i: any) => i.status === col.valor) && <p className="mudo wf-vazio">Nada aqui.</p>}
            </section>))}
        </div>)}
      </>}
      {aberta && <FichaEntrada key={aberta.id || "nova"} e={aberta} editavel={editavel && !["confirmada"].includes(aberta.status)} origens={d?.origens || []} tiposOferta={d?.tipos_oferta || []}
        fechar={() => setAberta(null)} salvo={(x) => { r.recarregar(); setAberta(x); }} mover={mover} />}
  </>);
  if (embutido) return <div className="wf-embutido"><div className="wf-embutido-acoes">{acoes}</div>{corpo}</div>;
  return (
    <Pagina titulo="Workflow de turmas" descricao="Entradas e previsões de turmas, da demanda até a confirmação. Clique numa entrada para ver, alinhar ou simular se ela cabe no semestre. Só a turma CONFIRMADA vira turma e entra no gerador de horários."
      acoes={acoes}>{corpo}</Pagina>
  );
}

/** Linha do tempo (Gantt por mês): cada entrada é uma barra do início ao término, na cor da etapa; as previsões (ainda não
 *  confirmadas) ficam tracejadas. Entradas sem data vão para a lista "sem data". Clicar abre a ficha (e o simulador). */
function LinhaDoTempo({ itens, abrir }: { itens: any[]; abrir: (i: any) => void }) {
  const hoje = new Date(); const hojeIso = iso(hoje);
  const comData = itens.filter((i) => i.data_inicio).sort((a, b) => a.data_inicio.localeCompare(b.data_inicio));
  const semData = itens.filter((i) => !i.data_inicio);
  const ini0 = comData.length ? comData[0].data_inicio : hojeIso;
  const fim0 = comData.reduce((m, i) => ((i.data_fim || i.data_inicio) > m ? (i.data_fim || i.data_inicio) : m), hojeIso);
  const a = new Date(Math.min(new Date(ini0).getTime(), hoje.getTime())); a.setDate(1);
  const meses: Date[] = [];
  for (let m = new Date(a); meses.length < 36 && (meses.length < 12 || iso(m) <= fim0); m = new Date(m.getFullYear(), m.getMonth() + 1, 1)) meses.push(m);
  const t0 = meses[0].getTime(); const t1 = new Date(meses[meses.length - 1].getFullYear(), meses[meses.length - 1].getMonth() + 1, 1).getTime();
  const pos = (s: string) => Math.max(0, Math.min(100, ((new Date(s + "T12:00").getTime() - t0) / (t1 - t0)) * 100));
  return (
    <div className="wf-tempo">
      {comData.length === 0 && <p className="mudo">Nenhuma entrada com data de início. Preencha as datas para vê-las na linha do tempo.</p>}
      {comData.length > 0 && <div className="wf-gantt" role="list">
        <div className="wf-g-linha wf-g-cab"><span className="wf-g-rot">Entrada</span>
          <div className="wf-g-trilha">{meses.map((m, k) => <span key={k} className={`wf-g-mes ${m.getMonth() === 0 ? "ano" : ""}`}
            style={{ left: `${(k / meses.length) * 100}%`, width: `${100 / meses.length}%` }}>{MES[m.getMonth()]}{m.getMonth() === 0 || k === 0 ? ` ${String(m.getFullYear()).slice(2)}` : ""}</span>)}</div></div>
        {comData.map((i) => {
          const l = pos(i.data_inicio); const w = Math.max(1.2, pos(i.data_fim || i.data_inicio) - l);
          const prev = !["confirmada", "cancelada"].includes(i.status);
          return (
            <div key={i.id} className="wf-g-linha" role="listitem">
              <button className="wf-g-rot btn-link" onClick={() => abrir(i)} title={i.curso || ""}>
                <b>{i.titulo}</b><small className="mudo">{[i.cliente || i.origem, i.turno, i.qtd_alunos ? `${i.qtd_alunos} al.` : ""].filter(Boolean).join(" · ")}</small></button>
              <div className="wf-g-trilha">
                {meses.map((_, k) => <span key={k} className="wf-g-grade" style={{ left: `${(k / meses.length) * 100}%` }} />)}
                <span className="wf-g-hoje" style={{ left: `${pos(hojeIso)}%` }} />
                <button className={`wf-g-barra ${prev ? "prev" : ""} t-${i.status}`} style={{ left: `${l}%`, width: `${w}%`, ["--c" as any]: COR[i.status] }}
                  onClick={() => abrir(i)} title={`${i.titulo} — ${i.status_rotulo}\n${dataBR(i.data_inicio)} a ${i.data_fim ? dataBR(i.data_fim) : "?"}${i.pendencias?.length && prev ? `\nFalta: ${i.pendencias.join(", ")}` : ""}`}>
                  <span>{i.turma || i.status_rotulo}</span></button>
              </div>
            </div>);
        })}
      </div>}
      <div className="wf-legenda">{Object.entries(COR).map(([k, c]) => <span key={k}><i style={{ background: c }} /> {ACAO_ROT[k]}</span>)}
        <span><i className="prev" /> previsão (ainda não confirmada)</span><span><i className="hoje" /> hoje</span></div>
      {semData.length > 0 && <div className="wf-semdata"><b>Sem data ainda ({semData.length}):</b>
        {semData.map((i) => <button key={i.id} className="wf-chip" style={{ borderColor: COR[i.status] }} onClick={() => abrir(i)}>{i.titulo}</button>)}</div>}
    </div>
  );
}
const ACAO_ROT: Record<string, string> = { solicitada: "Solicitada", em_analise: "Em análise", aguardando_confirmacao: "Aguardando confirmação", confirmada: "Confirmada", cancelada: "Cancelada" };

/** Resultado da simulação da entrada: cabe ou não, carga semanal a mais, UCs sem instrutor/ambiente e o que foi suposto. */
function ResultadoSimulacao({ s }: { s: any }) {
  const [tom, txt] = VIAB[s.viabilidade_estimada] || ["info", s.viabilidade_estimada];
  const ucs = s.compatibilidade_por_uc || [];
  return (
    <div className={`wf-sim t-${tom}`} role="status">
      <div className="wf-sim-topo"><Badge tipo={tom}>{txt}</Badge>
        <span>+{s.carga_horaria_adicional_semanal_h} h/semana · déficit novo {s.deficit_adicional_h} h · gargalos {s.antes.gargalos} → {s.depois.gargalos}</span></div>
      {s.supostos?.length > 0 && <p className="mudo"><small>Suposto para simular (ainda não definido): {s.supostos.join("; ")}.</small></p>}
      {s.ucs_sem_instrutor?.length > 0 && <p className="erro-txt"><small>Sem instrutor habilitado: {s.ucs_sem_instrutor.join(", ")}</small></p>}
      {s.ucs_sem_ambiente?.length > 0 && <p className="erro-txt"><small>Sem ambiente compatível: {s.ucs_sem_ambiente.join(", ")}</small></p>}
      <details><summary>UCs da versão {s.versao} ({ucs.length})</summary>
        <table className="tabela wf-sim-tab"><thead><tr><th>UC</th><th>Instrutores habilitados</th><th>Ambientes</th></tr></thead>
          <tbody>{ucs.map((u: any) => <tr key={u.uc}><td title={u.nome}>{u.uc} <small className="mudo">{u.nome}</small></td>
            <td className={u.instrutores_habilitados.length ? "" : "erro-txt"} title={u.instrutores_habilitados.join(", ")}>{u.instrutores_habilitados.length || "nenhum"}</td>
            <td className={u.ambientes_compativeis.length ? "" : "erro-txt"} title={u.ambientes_compativeis.join(", ")}>{u.ambientes_compativeis.length || "nenhum"}</td></tr>)}</tbody></table></details>
      {s.condicoes_necessarias?.length > 0 && <><b>Para caber:</b><ul>{s.condicoes_necessarias.map((c: string, k: number) => <li key={k}><small>{c}</small></li>)}</ul></>}
      <p className="mudo"><small>{s.aviso} Nada foi gravado.</small></p>
    </div>
  );
}

/** Público da versão que já diz a modalidade (versão "AIT" → oferta AIT) ou o cliente (SESI → HTI, Novo Ensino Médio). */
const OFERTA_DO_PUBLICO: Record<string, string> = { AIT: "AIT", AIB: "AIB", QGR: "QGR", EMP: "EMP", SESI: "HTI", NEM: "HTI", HTI: "HTI" };

function FichaEntrada({ e, editavel, origens, tiposOferta, fechar, salvo, mover }: { e: any; editavel: boolean; origens: string[];
  tiposOferta: { valor: string; rotulo: string }[]; fechar: () => void; salvo: (x: any) => void; mover: (e: any, p: string) => void }) {
  const { aviso, cenario, unidade: unidadeTopo } = useApp();
  const [sim, setSim] = useState<any>(null);
  const [simulando, setSimulando] = useState(false);
  const simular = async () => {
    setSimulando(true); setSim(null);
    try { const corpo: any = { cenario_id: cenario?.id }; Object.keys(VAZIO).forEach((k) => { corpo[k] = v[k]; }); setSim(await api.post("/api/entradas-turma/simular", corpo)); }
    catch (er: any) { aviso(er.message, "erro"); } finally { setSimulando(false); }
  };
  const [v, setV] = useState<any>({ ...VAZIO, ...e, dias_possiveis: e.dias_possiveis || [0, 1, 2, 3, 4],
    unidade_id: e.unidade_id || (e.__nova && unidadeTopo) || "" });
  const cursos = useOpcoes("cursos") as any[];
  const unidades = useOpcoes("unidades");
  const turnos = useOpcoes("turnos");
  const versoes = useCarregar<any>(() => (v.curso_id ? api.get(`/api/cadastros/matrizes?curso_id=${v.curso_id}&por_pagina=100&ativo=true`) : Promise.resolve(null)), [v.curso_id]);
  const set = (k: string, x: any) => setV((a: any) => ({ ...a, [k]: x, ...(k === "curso_id" ? { matriz_id: "", tipo_oferta: "" } : {}), ...(k === "matriz_id" ? { tipo_oferta: "" } : {}),
    // origem SEDU/SESI já é o cliente
    ...(k === "origem" && ["SEDU", "SESI"].includes(x) && !a.cliente ? { cliente: x } : {}) }));
  // o que acontece sozinho: tipos de oferta do tipo de curso, versão única ou do cliente, oferta pela versão, título
  const curso = cursos.find((c) => String(c.id) === String(v.curso_id));
  const permitidas: string[] | null = curso?.ofertas || null;
  const ofertas = tiposOferta.filter((t) => !permitidas || permitidas.includes(t.valor) || t.valor === v.tipo_oferta);
  const versoesUso = (versoes.dados?.itens || []).filter((m: any) => m.situacao !== "encerrada");
  const versaoSel = versoesUso.find((m: any) => String(m.id) === String(v.matriz_id));
  // a VERSÃO é escolha de quem cadastra (depende do público: SEDU, PAGANTE, EMP…); o tipo de oferta vem depois, limitado pelo
  // tipo de curso. Só se preenche sozinho quando não há dúvida: uma opção só, ou a versão já diz a modalidade (AIT → AIT, SESI → HTI).
  const precisaVersao = versoesUso.length > 0 && !v.matriz_id;
  useEffect(() => {
    if (!editavel && !e.__simular) return;
    setV((a: any) => {
      if (permitidas && a.tipo_oferta && !permitidas.includes(a.tipo_oferta)) return { ...a, tipo_oferta: "" };
      if (a.tipo_oferta || !a.matriz_id) return a;
      const pub = String(versoesUso.find((x: any) => String(x.id) === String(a.matriz_id))?.tipo_oferta || "").toUpperCase();
      const pelo = OFERTA_DO_PUBLICO[pub];
      if (pelo && (!permitidas || permitidas.includes(pelo))) return { ...a, tipo_oferta: pelo };
      if (permitidas?.length === 1) return { ...a, tipo_oferta: permitidas[0] };
      return a;
    });
  }, [v.curso_id, v.matriz_id, versoes.dados, curso?.ofertas?.join(",")]);
  const tituloSugerido = curso ? [curso.rotulo.split(" – ")[0], v.cliente || versaoSel?.tipo_oferta || v.tipo_oferta].filter(Boolean).join(" — ") : "";
  const salvar = async () => {
    const corpo: any = {}; Object.keys(VAZIO).forEach((k) => { corpo[k] = v[k]; });
    if (!String(corpo.titulo || "").trim() && tituloSugerido) corpo.titulo = tituloSugerido;
    try { const x = v.__nova ? await api.post("/api/entradas-turma", corpo) : await api.put(`/api/entradas-turma/${e.id}`, corpo); aviso("Demanda salva."); salvo(x); }
    catch (er: any) { aviso(er.message, "erro"); }
  };
  const soSimular = !!e.__simular;
  const dis = !editavel && !soSimular;
  const naoAlinhada = !["confirmada", "cancelada"].includes(e.status);
  return (
    <Modal titulo={soSimular ? "Simular possível entrada" : v.__nova ? "Nova demanda de turma" : `Demanda: ${e.titulo}`} aberto fechar={fechar} largo>
      {!v.__nova && <p><Badge tipo={TOM[e.status] || "info"}>{e.status_rotulo}</Badge>{e.turma && <> · turma <Link to={`/cadastros/turmas`}>{e.turma}</Link></>}
        {e.pendencias?.length > 0 && e.status !== "confirmada" && <span className="alerta-txt"> · falta: {e.pendencias.join(", ")}</span>}</p>}
      {soSimular && <p className="sub">Preencha o que já se sabe (curso e unidade bastam) e clique em <b>Simular</b>: o sistema soma a turma à capacidade do semestre e diz se cabe. Nada é gravado{editavel ? " — se gostar, salve como demanda" : ""}.</p>}
      <div className="form-grid">
        <Campo rotulo="Título da demanda" obrigatorio={!tituloSugerido} ajuda={tituloSugerido && !v.titulo ? "Vazio = o sugerido" : undefined}><input disabled={dis} value={v.titulo} onChange={(x) => set("titulo", x.target.value)} placeholder={tituloSugerido || "ex.: Eletricista — Empresa X"} /></Campo>
        <Campo rotulo="Origem"><select disabled={dis} value={v.origem || ""} onChange={(x) => set("origem", x.target.value)}><option value="">—</option>{origens.map((o) => <option key={o}>{o}</option>)}</select></Campo>
        <Campo rotulo="Cliente / parceiro"><input disabled={dis} value={v.cliente || ""} onChange={(x) => set("cliente", x.target.value)} /></Campo>
        <Campo rotulo="Curso"><select disabled={dis} value={v.curso_id || ""} onChange={(x) => set("curso_id", x.target.value)}><option value="">—</option>{cursos.map((c) => <option key={c.id} value={c.id}>{c.rotulo}</option>)}</select></Campo>
        <Campo rotulo="Versão / público"><select disabled={dis || !v.curso_id} value={v.matriz_id || ""} onChange={(x) => set("matriz_id", x.target.value)}>
          <option value="">{v.curso_id ? "— escolha a versão / público —" : "Escolha o curso"}</option>
          {(versoes.dados?.itens || []).filter((m: any) => m.situacao !== "encerrada").map((m: any) => <option key={m.id} value={m.id}>{m.tipo_oferta || "Todos os públicos"} · v{m.versao}</option>)}</select></Campo>
        <Campo rotulo="Tipo de oferta" ajuda={permitidas ? `Curso ${curso?.tipo || ""}: ${permitidas.join(", ")}` : undefined}>
          <select disabled={dis || precisaVersao} value={v.tipo_oferta || ""} onChange={(x) => set("tipo_oferta", x.target.value)}>
            <option value="">{precisaVersao ? "Escolha a versão primeiro" : "—"}</option>
            {ofertas.map((o) => <option key={o.valor} value={o.valor}>{o.rotulo}</option>)}</select></Campo>
        <Campo rotulo="Número da turma" ajuda="Entra no código: TIPO-SIGLA-NÚMERO"><input disabled={dis} value={v.numero_turma || ""} onChange={(x) => set("numero_turma", x.target.value)} /></Campo>
        <Campo rotulo="Unidade"><select disabled={dis} value={v.unidade_id || ""} onChange={(x) => set("unidade_id", x.target.value)}><option value="">—</option>{unidades.map((u) => <option key={u.id} value={u.id}>{u.rotulo}</option>)}</select></Campo>
        <Campo rotulo="Turno"><select disabled={dis} value={v.turno_id || ""} onChange={(x) => set("turno_id", x.target.value)}><option value="">—</option>{turnos.map((t) => <option key={t.id} value={t.id}>{t.rotulo}</option>)}</select></Campo>
        <Campo rotulo="Alunos"><input disabled={dis} type="number" min={1} value={v.qtd_alunos || ""} onChange={(x) => set("qtd_alunos", x.target.value)} /></Campo>
        <Campo rotulo="Início"><input disabled={dis} type="date" value={v.data_inicio || ""} onChange={(x) => set("data_inicio", x.target.value)} /></Campo>
        <Campo rotulo="Término"><input disabled={dis} type="date" value={v.data_fim || ""} onChange={(x) => set("data_fim", x.target.value)} /></Campo>
        <Campo rotulo="Prioridade" ajuda="1 = mais alta"><select disabled={dis} value={v.prioridade} onChange={(x) => set("prioridade", Number(x.target.value))}>{[1, 2, 3, 4, 5].map((p) => <option key={p}>{p}</option>)}</select></Campo>
      </div>
      <div className="checks"><span className="mudo">Dias de aula:</span>{DIAS.map((dd, i) => <label key={i}><input type="checkbox" disabled={dis} checked={v.dias_possiveis.includes(i)}
        onChange={(x) => set("dias_possiveis", x.target.checked ? [...v.dias_possiveis, i].sort() : v.dias_possiveis.filter((y: number) => y !== i))} /> {dd}</label>)}</div>
      <Campo rotulo="Observações"><textarea disabled={dis} rows={3} value={v.observacoes || ""} onChange={(x) => set("observacoes", x.target.value)} /></Campo>
      {e.historico?.length > 0 && <details className="wf-hist"><summary>Histórico ({e.historico.length})</summary>
        <ul>{e.historico.map((h: any, i: number) => <li key={i}><small>{h.em.replace("T", " ")} · {h.por || "—"}: {h.de ? `${h.de} → ` : ""}{h.para}{h.nota ? ` — ${h.nota}` : ""}</small></li>)}</ul></details>}
      {sim && <ResultadoSimulacao s={sim} />}
      <div className="acoes">
        {(soSimular || naoAlinhada) && <button className={`btn ${soSimular ? "btn-primario" : ""}`} disabled={simulando || !v.curso_id || !v.unidade_id}
          title={!v.curso_id || !v.unidade_id ? "Escolha curso e unidade" : "Ver se a turma cabe no semestre (não grava nada)"} onClick={simular}>{simulando ? "Simulando…" : "🔮 Simular"}</button>}
        {editavel && <button className={`btn ${soSimular ? "" : "btn-primario"}`} onClick={salvar}>{soSimular ? "Salvar como demanda" : "Salvar"}</button>}
        {!v.__nova && editavel && (e.proximos || []).map((p: string) => <button key={p} className="btn" disabled={p === "confirmada" && !e.pode_confirmar} onClick={() => mover(e, p)}>{ACAO[p]}</button>)}
        <button className="btn" onClick={fechar}>Fechar</button>
      </div>
    </Modal>
  );
}
