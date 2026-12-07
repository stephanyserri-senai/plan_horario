import { useState } from "react";
import { Link } from "react-router-dom";
import { api, dataBR } from "../api";
import { Badge, Campo, Modal, Pagina, useCarregar } from "../components/ui";
import { useApp } from "../contexto";
import { useOpcoes } from "../hooks";

const TOM: Record<string, string> = { solicitada: "neutro", em_analise: "info", aguardando_confirmacao: "alerta", confirmada: "ok", cancelada: "erro" };
const ACAO: Record<string, string> = { em_analise: "Iniciar análise", aguardando_confirmacao: "Pronta para confirmar", confirmada: "✔ Confirmar turma",
  cancelada: "Cancelar", solicitada: "Voltar para solicitada" };
const OFERTAS = ["HTC", "AIT", "AIB", "QUA", "EMP", "APE", "PFP", "NEM", "ESP"];
const DIAS = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const VAZIO = { titulo: "", origem: "", cliente: "", curso_id: "", matriz_id: "", tipo_oferta: "", numero_turma: "", unidade_id: "", turno_id: "",
  qtd_alunos: "", data_inicio: "", data_fim: "", dias_possiveis: [0, 1, 2, 3, 4], prioridade: 3, observacoes: "" };

/** Workflow de entrada de turmas: a demanda é acompanhada até ter curso, datas, turno… e só ao CONFIRMAR vira turma
 *  e entra no ciclo de programação. Analista administrativo conduz; supervisão também pode. */
export default function EntradaTurmas() {
  const { pode, aviso } = useApp();
  const editavel = pode("entradas.gerenciar");
  const r = useCarregar<any>(() => api.get("/api/entradas-turma"), []);
  const [aberta, setAberta] = useState<any>(null);
  const [mostrarCanceladas, setMostrarCanceladas] = useState(false);
  const d = r.dados;
  const colunas = (d?.etapas || []).filter((e: any) => mostrarCanceladas || e.valor !== "cancelada");
  const mover = async (e: any, para: string) => {
    let nota: string | null = null;
    if (para === "cancelada") { nota = window.prompt("Motivo do cancelamento:"); if (!nota) return; }
    try {
      const x = await api.post(`/api/entradas-turma/${e.id}/etapa`, { para, nota });
      aviso(para === "confirmada" ? `Turma ${x.turma} criada e enviada para a programação.` : `“${e.titulo}”: ${x.status_rotulo}.`);
      r.recarregar(); if (aberta?.id === e.id) setAberta(x);
    } catch (er: any) { aviso(er.message, "erro"); }
  };
  return (
    <Pagina titulo="Entrada de turmas" descricao="Acompanhe cada demanda de turma até a confirmação: alocar curso, versão, unidade, turno, datas e alunos. Só a turma CONFIRMADA vira turma e entra na programação (gerador de horários)."
      acoes={editavel && <button className="btn btn-primario" onClick={() => setAberta({ ...VAZIO, __nova: true })}>+ Nova demanda</button>}>
      {r.carregando && !d && <p role="status">Carregando…</p>}
      {r.erro && <div className="erro-box">{r.erro}</div>}
      {d && <>
        <div className="wf-resumo">{d.etapas.map((e: any) => <span key={e.valor} className={`wf-etapa-chip t-${e.valor}`}><b>{e.total}</b> {e.rotulo}</span>)}
          <label className="wf-canceladas"><input type="checkbox" checked={mostrarCanceladas} onChange={(e) => setMostrarCanceladas(e.target.checked)} /> mostrar canceladas</label></div>
        <div className="wf-quadro" style={{ gridTemplateColumns: `repeat(${colunas.length}, minmax(240px, 1fr))` }}>
          {colunas.map((col: any) => (
            <section key={col.valor} className={`wf-coluna t-${col.valor}`} aria-label={col.rotulo}>
              <h3>{col.rotulo} <small className="mudo">({col.total})</small></h3>
              {d.itens.filter((i: any) => i.status === col.valor).map((i: any) => (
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
              {!d.itens.some((i: any) => i.status === col.valor) && <p className="mudo wf-vazio">Nada aqui.</p>}
            </section>))}
        </div>
      </>}
      {aberta && <FichaEntrada e={aberta} editavel={editavel && !["confirmada"].includes(aberta.status)} origens={d?.origens || []}
        fechar={() => setAberta(null)} salvo={(x) => { r.recarregar(); setAberta(x); }} mover={mover} />}
    </Pagina>
  );
}

function FichaEntrada({ e, editavel, origens, fechar, salvo, mover }: { e: any; editavel: boolean; origens: string[]; fechar: () => void;
  salvo: (x: any) => void; mover: (e: any, p: string) => void }) {
  const { aviso } = useApp();
  const [v, setV] = useState<any>({ ...VAZIO, ...e, dias_possiveis: e.dias_possiveis || [0, 1, 2, 3, 4] });
  const cursos = useOpcoes("cursos");
  const unidades = useOpcoes("unidades");
  const turnos = useOpcoes("turnos");
  const versoes = useCarregar<any>(() => (v.curso_id ? api.get(`/api/cadastros/matrizes?curso_id=${v.curso_id}&por_pagina=100&ativo=true`) : Promise.resolve(null)), [v.curso_id]);
  const set = (k: string, x: any) => setV((a: any) => ({ ...a, [k]: x, ...(k === "curso_id" ? { matriz_id: "" } : {}) }));
  const salvar = async () => {
    const corpo: any = {}; Object.keys(VAZIO).forEach((k) => { corpo[k] = v[k]; });
    try { const x = v.__nova ? await api.post("/api/entradas-turma", corpo) : await api.put(`/api/entradas-turma/${e.id}`, corpo); aviso("Demanda salva."); salvo(x); }
    catch (er: any) { aviso(er.message, "erro"); }
  };
  const dis = !editavel;
  return (
    <Modal titulo={v.__nova ? "Nova demanda de turma" : `Demanda: ${e.titulo}`} aberto fechar={fechar} largo>
      {!v.__nova && <p><Badge tipo={TOM[e.status] || "info"}>{e.status_rotulo}</Badge>{e.turma && <> · turma <Link to={`/cadastros/turmas`}>{e.turma}</Link></>}
        {e.pendencias?.length > 0 && e.status !== "confirmada" && <span className="alerta-txt"> · falta: {e.pendencias.join(", ")}</span>}</p>}
      <div className="form-grid">
        <Campo rotulo="Título da demanda" obrigatorio><input disabled={dis} value={v.titulo} onChange={(x) => set("titulo", x.target.value)} placeholder="ex.: Eletricista — Empresa X" /></Campo>
        <Campo rotulo="Origem"><select disabled={dis} value={v.origem || ""} onChange={(x) => set("origem", x.target.value)}><option value="">—</option>{origens.map((o) => <option key={o}>{o}</option>)}</select></Campo>
        <Campo rotulo="Cliente / parceiro"><input disabled={dis} value={v.cliente || ""} onChange={(x) => set("cliente", x.target.value)} /></Campo>
        <Campo rotulo="Curso"><select disabled={dis} value={v.curso_id || ""} onChange={(x) => set("curso_id", x.target.value)}><option value="">—</option>{cursos.map((c) => <option key={c.id} value={c.id}>{c.rotulo}</option>)}</select></Campo>
        <Campo rotulo="Versão / público"><select disabled={dis || !v.curso_id} value={v.matriz_id || ""} onChange={(x) => set("matriz_id", x.target.value)}>
          <option value="">{v.curso_id ? "Automática (a vigente)" : "Escolha o curso"}</option>
          {(versoes.dados?.itens || []).filter((m: any) => m.situacao !== "encerrada").map((m: any) => <option key={m.id} value={m.id}>{m.tipo_oferta || "Todos os públicos"} · v{m.versao}</option>)}</select></Campo>
        <Campo rotulo="Tipo de oferta"><select disabled={dis} value={v.tipo_oferta || ""} onChange={(x) => set("tipo_oferta", x.target.value)}><option value="">—</option>{OFERTAS.map((o) => <option key={o}>{o}</option>)}</select></Campo>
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
      <div className="acoes">
        {editavel && <button className="btn btn-primario" onClick={salvar}>Salvar</button>}
        {!v.__nova && editavel && (e.proximos || []).map((p: string) => <button key={p} className="btn" disabled={p === "confirmada" && !e.pode_confirmar} onClick={() => mover(e, p)}>{ACAO[p]}</button>)}
        <button className="btn" onClick={fechar}>Fechar</button>
      </div>
    </Modal>
  );
}
