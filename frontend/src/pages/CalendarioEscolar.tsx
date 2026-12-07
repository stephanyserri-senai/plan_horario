import { useState } from "react";
import { api, dataBR } from "../api";
import { Campo, Pagina, useCarregar } from "../components/ui";
import { useApp } from "../contexto";
import { useOpcoes } from "../hooks";

const MES = ["", "Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
const TIPO: Record<string, string> = { feriado: "feriado", recesso: "recesso", sem_aula: "sem aula", evento: "letivo (marcado)", dia_letivo_extra: "sábado letivo" };

/** Calendário escolar das unidades: importa a planilha (F-OP-037) por turno — diurno e noturno — e lista os calendários. */
export default function CalendarioEscolar() {
  const { pode } = useApp();
  const lista = useCarregar<any[]>(() => api.get("/api/calendarios/escola"), []);
  return (
    <Pagina titulo="Calendário escolar" descricao="Importe a planilha do calendário escolar da unidade (um arquivo por turno: diurno e noturno). As turmas seguem o calendário da escola no turno delas; a turma que tiver calendário diferente recebe o próprio em Acompanhamento das turmas.">
      {pode("cadastros.editar") && <section className="card"><h3>Importar planilha do calendário</h3><ImportarCalendario aoGravar={lista.recarregar} /></section>}
      <section className="card">
        <h3>Calendários das unidades</h3>
        {lista.erro && <div className="erro-box">{lista.erro}</div>}
        {lista.dados && !lista.dados.length && <p className="mudo">Nenhum calendário cadastrado ainda.</p>}
        {!!lista.dados?.length && <table className="tabela"><thead><tr><th>Calendário</th><th>Unidade</th><th>Turno</th><th>Período</th><th>Marcações</th><th>Origem</th></tr></thead>
          <tbody>{lista.dados.map((c) => <tr key={c.id}><td>{c.nome}</td><td>{c.unidade}</td><td>{c.periodo || "todos"}</td>
            <td>{dataBR(c.data_inicio)} a {dataBR(c.data_fim)}</td><td>{c.marcacoes}</td><td className="mudo">{c.origem || "manual"}</td></tr>)}</tbody></table>}
      </section>
    </Pagina>
  );
}

/** Envio da planilha com prévia (conferência mês a mês) e confirmação. Com turmaId grava o calendário próprio da turma. */
export function ImportarCalendario({ turmaId, aoGravar }: { turmaId?: any; aoGravar?: () => void }) {
  const { aviso } = useApp();
  const unidades = useOpcoes(turmaId ? null : "unidades");
  const [arq, setArq] = useState<File | null>(null);
  const [unidade, setUnidade] = useState("");
  const [periodo, setPeriodo] = useState("");
  const [previa, setPrevia] = useState<any>(null);
  const [ocupado, setOcupado] = useState(false);
  const enviar = async (confirmar: boolean, f: File | null = arq, u = unidade, p = periodo) => {
    if (!f) return;
    const fd = new FormData();
    fd.append("arquivo", f);
    if (turmaId) fd.append("turma_id", String(turmaId));
    if (u) fd.append("unidade_id", u);
    if (p) fd.append("periodo", p);
    fd.append("confirmar", confirmar ? "true" : "false");
    setOcupado(true);
    try {
      const r = await api.upload("/api/calendarios/importar", fd);
      if (r.gravado) { aviso("Calendário importado."); setPrevia(null); setArq(null); aoGravar?.(); }
      else { setPrevia(r.previa); if (!u && r.previa.unidade_id) setUnidade(String(r.previa.unidade_id)); if (!p && r.previa.periodo) setPeriodo(r.previa.periodo); }
    } catch (e: any) { aviso(e.message, "erro"); } finally { setOcupado(false); }
  };
  const marcas: Record<string, any[]> = {};
  (previa?.excecoes || []).forEach((e: any) => (marcas[`${e.codigo} — ${e.descricao}`] ||= []).push(e));
  return (
    <div className="cal-imp">
      <div className="linha-campos">
        <Campo rotulo="Planilha (.xlsm / .xlsx)"><input type="file" accept=".xlsm,.xlsx" onChange={(e) => { const f = e.target.files?.[0] || null; setArq(f); setPrevia(null); setPeriodo(""); if (f) enviar(false, f, turmaId ? "" : unidade, ""); }} /></Campo>
        {!turmaId && <Campo rotulo="Unidade" ajuda="Reconhecida pelo nome da planilha; ajuste se preciso.">
          <select value={unidade} onChange={(e) => { setUnidade(e.target.value); arq && enviar(false, arq, e.target.value, periodo); }}>
            <option value="">—</option>{unidades.map((u) => <option key={u.id} value={u.id}>{u.rotulo}</option>)}</select></Campo>}
        {!turmaId && <Campo rotulo="Turno do calendário" ajuda="Lido do campo TURNO da planilha.">
          <select value={periodo} onChange={(e) => { setPeriodo(e.target.value); arq && enviar(false, arq, unidade, e.target.value); }}>
            <option value="">todos os turnos</option><option value="diurno">Diurno (M, V, sábado)</option><option value="noturno">Noturno (N)</option></select></Campo>}
      </div>
      {ocupado && <p className="mudo">Lendo a planilha…</p>}
      {previa && <div className="cal-previa">
        <p><b>{previa.nome}</b> · {dataBR(previa.data_inicio)} a {dataBR(previa.data_fim)} · <b>{previa.letivos}</b> dias letivos
          {previa.unidade_texto && <span className="mudo"> · planilha: {previa.unidade_texto} ({previa.turno_texto || "sem turno"})</span>}</p>
        {!turmaId && !previa.unidade_id && <div className="erro-box">Não identifiquei a unidade pelo nome da planilha: escolha acima.</div>}
        {previa.substitui && <div className="aviso-inline">Substitui o calendário “{previa.substitui.nome}” ({previa.substitui.marcacoes} marcações).</div>}
        {previa.nao_conferem.length > 0 && <div className="erro-box">Dias letivos diferentes do informado na planilha em {previa.nao_conferem.join(", ")} — confira antes de gravar.</div>}
        {previa.fora_do_periodo.length > 0 && <p className="mudo">Meses sem marcação, deixados de fora: {previa.fora_do_periodo.join(", ")}.</p>}
        {previa.avisos.map((a: string, i: number) => <p key={i} className="mudo">⚠ {a}</p>)}
        <table className="tabela cal-meses"><thead><tr><th>Mês</th>{previa.meses.filter((m: any) => m.calculado != null).map((m: any) => <th key={`${m.ano}-${m.mes}`}>{MES[m.mes]}/{String(m.ano).slice(2)}</th>)}</tr></thead>
          <tbody><tr><td>Planilha</td>{previa.meses.filter((m: any) => m.calculado != null).map((m: any) => <td key={m.mes + "i" + m.ano}>{m.informado}</td>)}</tr>
            <tr><td>Lido</td>{previa.meses.filter((m: any) => m.calculado != null).map((m: any) => <td key={m.mes + "c" + m.ano} className={m.confere ? "ok" : "falha"}>{m.calculado} {m.confere ? "✓" : "✗"}</td>)}</tr></tbody></table>
        <details><summary>{previa.excecoes.length} dias marcados</summary>
          <ul className="lista-limpa">{Object.entries(marcas).map(([k, v]) => <li key={k}><b>{k}</b> <small className="mudo">({TIPO[v[0].tipo] || v[0].tipo})</small>: {v.map((e) => dataBR(e.data).slice(0, 5)).join(", ")}</li>)}</ul></details>
        <div className="acoes"><button className="btn btn-primario" disabled={ocupado || (!turmaId && !previa.unidade_id && !unidade)} onClick={() => enviar(true)}>Gravar calendário</button>
          <button className="btn" onClick={() => { setPrevia(null); setArq(null); }}>Cancelar</button></div>
      </div>}
    </div>
  );
}
