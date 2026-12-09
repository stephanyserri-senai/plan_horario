import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, dataBR } from "../api";
import { Abas, Badge, Campo, Modal, Pagina, useCarregar } from "../components/ui";
import { useApp } from "../contexto";
import { useOpcoes } from "../hooks";
import { ImportarCalendario } from "./CalendarioEscolar";

const COR: Record<string, string> = { sem_aula: "ag-t-sem", aula_extra: "ag-t-extra", conselho_classe: "ag-t-conselho", reuniao_pais: "ag-t-acao",
  avaliacao: "ag-t-acao", visita_tecnica: "ag-t-acao", entrega_epi: "ag-t-acao", evento: "ag-t-acao", outro: "ag-t-acao" };
const SEM = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];
const mesDe = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
const somaMes = (m: string, n: number) => { const [a, mm] = m.split("-").map(Number); return mesDe(new Date(a, mm - 1 + n, 1)); };

/** Acompanhamento das turmas (Orientação): calendário próprio de cada turma — dia sem aula, aula extra, conselho de classe,
 *  reunião de pais, avaliação, visita técnica, entrega de EPI — e o painel das ações de todas as turmas. */
export default function AcompanhamentoTurmas() {
  const [sp, setSp] = useSearchParams();
  const [aba, setAba] = useState(sp.get("aba") || "calendario");
  return (
    <Pagina titulo="Acompanhamento das turmas" descricao="Calendário de cada turma e ações da orientação: conselhos de classe, reuniões, avaliações, visitas, entrega de EPI. Dia marcado como sem aula sai da programação da turma; aula extra torna o dia letivo para ela.">
      <Abas abas={[{ id: "calendario", rotulo: "📅 Calendário da turma" }, { id: "acoes", rotulo: "🗂 Ações de todas as turmas" }]} ativa={aba}
        mudar={(a) => { setAba(a); const n = new URLSearchParams(sp); n.set("aba", a); setSp(n); }} />
      {aba === "calendario" ? <CalendarioTurma /> : <AcoesTurmas />}
    </Pagina>
  );
}

function CalendarioTurma() {
  const { cenario, pode, aviso } = useApp();
  const editavel = pode("turmas.acompanhar") || pode("cadastros.editar");
  const [sp, setSp] = useSearchParams();
  const turmas = useOpcoes("turmas") as any[];
  const cursos = useOpcoes("cursos") as any[];
  const turmaId = sp.get("turma") || "";
  const [mes, setMes] = useState(mesDe());
  const [busca, setBusca] = useState("");
  const [soAtivas, setSoAtivas] = useState(true);
  const [novo, setNovo] = useState<any>(null);
  const r = useCarregar<any>(() => (turmaId ? api.get(`/api/turmas/${turmaId}/calendario?mes=${mes}${cenario ? `&cenario_id=${cenario.id}` : ""}`) : Promise.resolve(null)), [turmaId, mes, cenario?.id]);
  const d = r.dados;
  const hoje = isoDe(new Date());
  // turmas agrupadas por curso, com o código em destaque; por padrão só as que estão em andamento no semestre
  const sigla = (id: any) => String(cursos.find((c) => String(c.id) === String(id))?.rotulo || "").split(/\s[–-]\s/)[0] || "Outros";
  const grupos = useMemo(() => {
    const q = busca.trim().toLowerCase(); const g = new Map<string, any[]>();
    const ini = cenario?.periodo_inicio, fim = cenario?.periodo_fim;
    for (const t of turmas) {
      if (q && !`${t.rotulo} ${sigla(t.curso_id)}`.toLowerCase().includes(q)) continue;
      if (soAtivas && !q && ini && fim && t.data_fim && t.data_inicio && (t.data_fim < ini || t.data_inicio > fim) && String(t.id) !== turmaId) continue;
      const k = sigla(t.curso_id); if (!g.has(k)) g.set(k, []); g.get(k)!.push(t);
    }
    return [...g.entries()].sort((a, b) => a[0].localeCompare(b[0]))
      .map(([k, ts]) => [k, ts.sort((a, b) => String(a.rotulo).localeCompare(String(b.rotulo), "pt-BR", { numeric: true }))] as [string, any[]]);
  }, [turmas, cursos, busca, soAtivas, cenario?.periodo_inicio, cenario?.periodo_fim, turmaId]);
  const escolher = (t: any) => {
    const n = new URLSearchParams(sp); n.set("turma", String(t.id)); setSp(n);
    // mês fora do período da turma: abre no mês de início dela
    const m = mesDe(); const ini = t.data_inicio?.slice(0, 7), fim = t.data_fim?.slice(0, 7);
    setMes(ini && fim && (m < ini || m > fim) ? ini : m);
  };
  const porDia = useMemo(() => { const m: Record<string, any[]> = {}; (d?.entradas || []).forEach((e: any) => (m[e.data] ||= []).push(e)); return m; }, [d]);
  const semanas = useMemo(() => {
    if (!d) return [];
    const dias = d.dias; const res: any[][] = []; let sem: any[] = Array(dias[0].dia_semana).fill(null);
    dias.forEach((x: any) => { sem.push(x); if (sem.length === 7) { res.push(sem); sem = []; } });
    if (sem.length) res.push([...sem, ...Array(7 - sem.length).fill(null)]);
    return res;
  }, [d]);
  const resumo = useMemo(() => {
    if (!d) return null;
    const dt = (d.dias || []).filter((x: any) => x.dia_da_turma && x.data >= d.turma.data_inicio && x.data <= d.turma.data_fim);  // só dentro do período da turma
    return { letivos: dt.filter((x: any) => x.letivo).length, semAula: dt.filter((x: any) => !x.letivo).length,
      aulas: (d.dias || []).reduce((s: number, x: any) => s + (x.aulas || 0), 0), acoes: (d.entradas || []).filter((e: any) => e.status !== "cancelada").length };
  }, [d]);
  const salvar = async (v: any) => {
    try {
      if (v.id) await api.put(`/api/agenda-turma/${v.id}`, v); else await api.post(`/api/turmas/${turmaId}/agenda`, v);
      aviso("Calendário da turma atualizado."); setNovo(null); r.recarregar();
    } catch (e: any) { aviso(e.message, "erro"); }
  };
  const apagar = async (v: any) => {
    if (!window.confirm(`Apagar “${v.titulo}” de ${dataBR(v.data)}?`)) return;
    try { await api.del(`/api/agenda-turma/${v.id}`); setNovo(null); r.recarregar(); } catch (e: any) { aviso(e.message, "erro"); }
  };
  const nomeMes = (() => { const t = new Date(`${mes}-01T12:00:00`).toLocaleDateString("pt-BR", { month: "long", year: "numeric" }); return t[0].toUpperCase() + t.slice(1); })();
  return (
    <div className="at-cal">
      <aside className="at-turmas card">
        <input type="search" placeholder="🔎 Código, curso ou nome" value={busca} onChange={(e) => setBusca(e.target.value)} aria-label="Buscar turma" />
        <label className="at-so"><input type="checkbox" checked={soAtivas} onChange={(e) => setSoAtivas(e.target.checked)} /> Só as turmas deste semestre</label>
        {grupos.map(([sig, ts]) => <div key={sig} className="at-grupo">
          <div className="at-grupo-cab"><span className="tc-sigla">{sig}</span><small className="mudo">{ts.length}</small></div>
          {ts.map((t: any) => { const [cod, ...nm] = String(t.rotulo).split(/\s[–-]\s/); return (
            <button key={t.id} className={`at-turma ${String(t.id) === turmaId ? "on" : ""}`} onClick={() => escolher(t)} title={t.rotulo}>
              <b>{cod}</b><small>{nm.join(" – ")}</small></button>); })}
        </div>)}
        {!grupos.length && <p className="mudo">Nenhuma turma{busca ? ` com “${busca}”` : ""}.</p>}
      </aside>
      <section className="card at-mes">
        {!turmaId && <div className="at-vazio"><b>Escolha uma turma</b><span className="mudo">Clique numa turma à esquerda para ver o mês dela: dias de aula, dias sem aula, aulas programadas e as ações da orientação.</span></div>}
        {r.erro && <div className="erro-box">{r.erro}</div>}
        {d && <>
          <div className="at-cab">
            <div className="at-id"><span className="tc-codigo">{d.turma.codigo}</span>
              <small className="mudo">{d.turma.nome} · {dataBR(d.turma.data_inicio)} a {dataBR(d.turma.data_fim)}</small></div>
            <span className="at-acoes-cab"><Link className="btn btn-pequeno" to={`/epis?turma=${turmaId}`}>🦺 EPIs</Link>
              {editavel && <button className="btn btn-primario btn-pequeno" onClick={() => setNovo({ data: mes === mesDe() ? hoje : `${mes}-01`, tipo: "conselho_classe" })}>+ Nova ação</button>}</span>
          </div>
          <div className="at-barra-mes">
            <div className="at-nav">
              <button className="btn btn-pequeno" onClick={() => setMes(somaMes(mes, -1))} aria-label="Mês anterior">‹</button>
              <b className="at-nome-mes">{nomeMes}</b>
              <button className="btn btn-pequeno" onClick={() => setMes(somaMes(mes, 1))} aria-label="Próximo mês">›</button>
              {mes !== mesDe() && <button className="btn-link" onClick={() => setMes(mesDe())}>hoje</button>}
            </div>
            {resumo && <div className="at-resumo">
              <span><b>{resumo.letivos}</b> dias de aula</span><span><b>{resumo.aulas}</b> aulas programadas</span>
              <span className={resumo.semAula ? "alerta-txt" : ""}><b>{resumo.semAula}</b> sem aula</span><span><b>{resumo.acoes}</b> ações</span></div>}
          </div>
          <CalendarioDaTurma info={d.calendario} turmaId={turmaId} editavel={editavel} recarregar={r.recarregar} />
          <div className="at-legenda"><span className="ag-t-letivo">dia de aula</span><span className="ag-t-nao">sem aula / fora da turma</span><span className="ag-t-extra">aula extra</span>
            <span className="ag-t-conselho">conselho de classe</span><span className="ag-t-acao">ação/evento</span>
            {editavel && <small className="mudo">· clique num dia para marcar uma ação</small>}</div>
          <table className="at-grade"><thead><tr>{SEM.map((x) => <th key={x}>{x}</th>)}</tr></thead>
            <tbody>{semanas.map((sem, i) => <tr key={i}>{sem.map((x, j) => {
              if (!x) return <td key={j} className="vazio" />;
              const es = porDia[x.data] || [];
              const fora = x.data < d.turma.data_inicio || x.data > d.turma.data_fim;
              return <td key={j} className={`${x.letivo && x.dia_da_turma ? "ag-t-letivo" : "ag-t-nao"} ${x.data === hoje ? "at-hoje" : ""} ${fora ? "at-fora" : ""} ${editavel ? "clicavel" : ""}`}
                title={x.motivo || (editavel ? "Clique para marcar uma ação neste dia" : "")}
                onClick={() => editavel && setNovo({ data: x.data, tipo: x.letivo ? "conselho_classe" : "aula_extra" })}>
                <div className="at-dia-topo"><span className="at-dia">{Number(x.data.slice(8))}</span>
                  {x.aulas > 0 && <span className="at-aulas" title="aulas programadas">{x.aulas} aula{x.aulas > 1 ? "s" : ""}</span>}
                  {x.ead && <span className="at-ead">EAD</span>}</div>
                {x.excecoes.map((e: any, k: number) => <small key={k} className="at-exc" title={e.tipo}>{e.codigo ? `${e.codigo} · ` : ""}{e.descricao || e.tipo}</small>)}
                {!x.letivo && !x.excecoes.length && x.dia_da_turma && !fora && <small className="at-exc">sem aula</small>}
                {es.map((e: any) => <button key={e.id} className={`at-ent ${COR[e.tipo]} st-${e.status}`} onClick={(ev) => { ev.stopPropagation(); setNovo(e); }}>
                  {ICONE[e.tipo] || ""} {e.titulo}{e.hora_inicio ? ` · ${e.hora_inicio}` : ""}</button>)}
              </td>;
            })}</tr>)}</tbody></table>
          {d.entradas.length > 0 && <div className="at-mes-lista"><h4>Ações de {nomeMes.split(" ")[0].toLowerCase()}</h4>
            {d.entradas.map((e: any) => <button key={e.id} className={`at-mes-item st-${e.status}`} onClick={() => setNovo(e)}>
              <b>{dataBR(e.data).slice(0, 5)}</b><span className={`ac-tipo ${COR[e.tipo]}`}>{ICONE[e.tipo] || ""} {e.tipo_rotulo}</span>
              <span className="at-mes-tit">{e.titulo}{e.hora_inicio ? ` · ${e.hora_inicio}–${e.hora_fim}` : ""}{e.suspende_aula && e.status !== "cancelada" && <span className="ac-semaula">sem aula</span>}</span>
              <Badge tipo={e.status === "realizada" ? "ok" : e.status === "cancelada" ? "neutro" : e.data < hoje ? "alerta" : "info"}>{e.data < hoje && e.status === "planejada" ? "registrar resultado" : e.status_rotulo}</Badge>
            </button>)}</div>}
        </>}
      </section>
      {novo && <EntradaAgenda v={novo} tipos={d?.tipos || []} editavel={editavel} salvar={salvar} apagar={apagar} fechar={() => setNovo(null)} />}
    </div>
  );
}

function EntradaAgenda({ v: v0, tipos, editavel, salvar, apagar, fechar, turmas }: { v: any; tipos: any[]; editavel: boolean; salvar: (v: any) => void;
  apagar: (v: any) => void; fechar: () => void; turmas?: any[] }) {
  const [v, setV] = useState<any>({ titulo: "", descricao: "", hora_inicio: "", hora_fim: "", suspende_aula: v0.tipo === "sem_aula", status: "planejada", encaminhamentos: "", ...v0 });
  const set = (k: string, x: any) => setV((a: any) => ({ ...a, [k]: x }));
  return (
    <Modal titulo={v.id ? "Entrada do calendário da turma" : "Nova entrada no calendário da turma"} aberto fechar={fechar}>
      {turmas && !v.id && <Campo rotulo="Turma" obrigatorio><select value={v.turma_id || ""} onChange={(e) => set("turma_id", e.target.value)}>
        <option value="">Escolha a turma…</option>{turmas.map((t: any) => <option key={t.id} value={t.id}>{t.rotulo}</option>)}</select></Campo>}
      {v.id && v.turma && <p className="sub">Turma <b>{v.turma}</b>{v.turma_nome ? ` · ${v.turma_nome}` : ""}</p>}
      <div className="form-grid">
        <Campo rotulo="Data"><input type="date" disabled={!editavel} value={v.data} onChange={(e) => set("data", e.target.value)} /></Campo>
        <Campo rotulo="Tipo"><select disabled={!editavel} value={v.tipo} onChange={(e) => { set("tipo", e.target.value); if (e.target.value === "sem_aula") set("suspende_aula", true); if (e.target.value === "aula_extra") set("suspende_aula", false); }}>
          {tipos.map((t: any) => <option key={t.valor} value={t.valor}>{t.rotulo}</option>)}</select></Campo>
        <Campo rotulo="Título" ajuda="Vazio = o nome do tipo"><input disabled={!editavel} value={v.titulo} onChange={(e) => set("titulo", e.target.value)} /></Campo>
        <Campo rotulo="Início (opcional)"><input type="time" disabled={!editavel} value={v.hora_inicio || ""} onChange={(e) => set("hora_inicio", e.target.value)} /></Campo>
        <Campo rotulo="Fim (opcional)"><input type="time" disabled={!editavel} value={v.hora_fim || ""} onChange={(e) => set("hora_fim", e.target.value)} /></Campo>
        <Campo rotulo="Situação"><select disabled={!editavel} value={v.status} onChange={(e) => set("status", e.target.value)}>
          <option value="planejada">Planejada</option><option value="realizada">Realizada</option><option value="cancelada">Cancelada</option></select></Campo>
      </div>
      {!["sem_aula", "aula_extra"].includes(v.tipo) && <label className="checks"><input type="checkbox" disabled={!editavel} checked={!!v.suspende_aula} onChange={(e) => set("suspende_aula", e.target.checked)} />
        {" "}Suspende as aulas da turma {v.hora_inicio ? "nesse horário" : "nesse dia"}</label>}
      <Campo rotulo="Descrição / pauta"><textarea rows={2} disabled={!editavel} value={v.descricao || ""} onChange={(e) => set("descricao", e.target.value)} /></Campo>
      {(v.tipo === "conselho_classe" || v.status === "realizada") && <Campo rotulo="Encaminhamentos / decisões"><textarea rows={3} disabled={!editavel} value={v.encaminhamentos || ""} onChange={(e) => set("encaminhamentos", e.target.value)} /></Campo>}
      <div className="acoes">
        {editavel && <button className="btn btn-primario" onClick={() => salvar(v)}>Salvar</button>}
        {editavel && v.id && <button className="btn" onClick={() => apagar(v)}>Apagar</button>}
        <button className="btn" onClick={fechar}>Fechar</button>
      </div>
    </Modal>
  );
}

const DIA_MS = 86400000;
const isoDe = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const ICONE: Record<string, string> = { sem_aula: "⛔", aula_extra: "➕", conselho_classe: "🧑‍⚖️", reuniao_pais: "👪", avaliacao: "📝",
  visita_tecnica: "🚌", entrega_epi: "🦺", evento: "🎉", outro: "📌" };

/** Ações de todas as turmas: o que precisa de registro, o que vem pela frente e o histórico, com registro rápido do resultado. */
function AcoesTurmas() {
  const { pode, aviso } = useApp();
  const editavel = pode("turmas.acompanhar") || pode("cadastros.editar");
  const turmas = useOpcoes("turmas");
  const [tipo, setTipo] = useState("");
  const [visao, setVisao] = useState<"registrar" | "semana" | "proximas" | "historico">("registrar");
  const [busca, setBusca] = useState("");
  const [edicao, setEdicao] = useState<any>(null);
  const r = useCarregar<any>(() => api.get(`/api/orientacao/acoes${tipo ? `?tipo=${tipo}` : ""}`), [tipo]);
  const hojeD = new Date(); const hoje = isoDe(hojeD);
  const fimSemana = isoDe(new Date(hojeD.getTime() + (7 - ((hojeD.getDay() + 6) % 7) - 1) * DIA_MS));  // domingo desta semana
  const q = busca.trim().toLowerCase();
  const itens: any[] = (r.dados?.itens || []).filter((i: any) => !q || `${i.turma} ${i.turma_nome || ""} ${i.titulo} ${i.tipo_rotulo}`.toLowerCase().includes(q));
  const grupos = {
    registrar: itens.filter((i) => i.data < hoje && i.status === "planejada"),
    semana: itens.filter((i) => i.data >= hoje && i.data <= fimSemana && i.status === "planejada"),
    proximas: itens.filter((i) => i.data > fimSemana && i.status === "planejada"),
    historico: itens.filter((i) => i.status !== "planejada").reverse(),
  };
  useEffect(() => {  // abre na primeira aba que tem algo
    if (r.dados && !grupos[visao].length) { const k = (["registrar", "semana", "proximas", "historico"] as const).find((x) => grupos[x].length); if (k) setVisao(k); }
  }, [r.dados]);
  const salvar = async (v: any) => {
    try {
      if (v.id) await api.put(`/api/agenda-turma/${v.id}`, v);
      else { if (!v.turma_id) { aviso("Escolha a turma.", "erro"); return; } await api.post(`/api/turmas/${v.turma_id}/agenda`, v); }
      aviso("Ação salva."); setEdicao(null); r.recarregar();
    } catch (e: any) { aviso(e.message, "erro"); }
  };
  const apagar = async (v: any) => {
    if (!window.confirm(`Apagar “${v.titulo}” de ${dataBR(v.data)}?`)) return;
    try { await api.del(`/api/agenda-turma/${v.id}`); setEdicao(null); r.recarregar(); } catch (e: any) { aviso(e.message, "erro"); }
  };
  const marcar = async (i: any, status: string) => {
    if (status === "realizada" && i.tipo === "conselho_classe" && !i.encaminhamentos) { setEdicao({ ...i, status }); return; }  // conselho: pede os encaminhamentos
    try { await api.put(`/api/agenda-turma/${i.id}`, { status }); aviso(status === "realizada" ? "Marcada como realizada." : "Ação cancelada."); r.recarregar(); }
    catch (e: any) { aviso(e.message, "erro"); }
  };
  const ABAS = [
    { id: "registrar", ic: "⚠", rot: "Para registrar", sub: "data passou e ainda está planejada", cls: "alerta" },
    { id: "semana", ic: "📍", rot: "Esta semana", sub: `até ${dataBR(fimSemana)}`, cls: "info" },
    { id: "proximas", ic: "🗓", rot: "Próximas", sub: "depois desta semana", cls: "" },
    { id: "historico", ic: "✔", rot: "Histórico", sub: "realizadas e canceladas", cls: "ok" },
  ] as const;
  const lista = grupos[visao];
  const porData: [string, any[]][] = [];
  for (const i of lista) { const u = porData[porData.length - 1]; if (u && u[0] === i.data) u[1].push(i); else porData.push([i.data, [i]]); }
  return (
    <div className="ac">
      <div className="ac-topo">
        <div className="ac-kpis">{ABAS.map((a) => <button key={a.id} className={`ac-kpi ${a.cls} ${visao === a.id ? "on" : ""}`} onClick={() => setVisao(a.id)}>
          <span>{a.ic} {a.rot}</span><b>{grupos[a.id].length}</b><small>{a.sub}</small></button>)}</div>
        {editavel && <button className="btn btn-primario" onClick={() => setEdicao({ data: hoje, tipo: "conselho_classe" })}>+ Nova ação</button>}
      </div>
      <div className="ac-filtros">
        <input type="search" placeholder="🔎 Turma, título ou tipo…" value={busca} onChange={(e) => setBusca(e.target.value)} aria-label="Buscar ação" />
        <div className="ci-rapidos" role="group" aria-label="Tipo de ação">
          <button className={`chip-filtro ${!tipo ? "on" : ""}`} onClick={() => setTipo("")}>Todos os tipos</button>
          {(r.dados?.tipos || []).map((t: any) => <button key={t.valor} className={`chip-filtro ${tipo === t.valor ? "on" : ""}`} onClick={() => setTipo(t.valor)}>{ICONE[t.valor] || ""} {t.rotulo}</button>)}
        </div>
      </div>
      {r.erro && <div className="erro-box">{r.erro}</div>}
      {visao === "registrar" && lista.length > 0 && <p className="sub">Estas ações já passaram: diga o que aconteceu. Conselho de classe pede os encaminhamentos ao marcar como realizado.</p>}
      {r.dados && !lista.length && <div className="ci-vazio">{visao === "registrar" ? "✔ Nada pendente: todas as ações passadas têm o resultado registrado."
        : visao === "historico" ? "Nenhuma ação realizada ou cancelada ainda." : "Nenhuma ação planejada neste período."}
        {editavel && visao !== "historico" && <> <button className="btn-link" onClick={() => setEdicao({ data: hoje, tipo: "conselho_classe" })}>Planejar uma ação</button></>}</div>}
      <div className="ac-lista">{porData.map(([data, its]) => {
        const d = new Date(`${data}T12:00:00`);
        return <div key={data} className="ac-dia">
          <div className={`ac-data ${data === hoje ? "hoje" : ""}`}><b>{d.getDate()}</b><span>{d.toLocaleDateString("pt-BR", { month: "short" }).replace(".", "")}</span>
            <small>{data === hoje ? "hoje" : d.toLocaleDateString("pt-BR", { weekday: "short" }).replace(".", "")}</small></div>
          <div className="ac-itens">{its.map((i) => (
            <div key={i.id} className={`ac-item st-${i.status}`} role="button" tabIndex={0} onClick={() => setEdicao(i)}
              onKeyDown={(e) => { if (e.key === "Enter") setEdicao(i); }}>
              <span className={`ac-tipo ${COR[i.tipo]}`}>{ICONE[i.tipo] || "📌"} {i.tipo_rotulo}</span>
              <div className="ac-corpo">
                <div className="ac-titulo">{i.titulo}{i.hora_inicio && <small className="mudo"> · {i.hora_inicio}{i.hora_fim ? `–${i.hora_fim}` : ""}</small>}
                  {i.suspende_aula && i.status !== "cancelada" && <span className="ac-semaula">sem aula</span>}</div>
                <div className="ac-turma"><Link to={`/turmas-acompanhamento?aba=calendario&turma=${i.turma_id}`} onClick={(e) => e.stopPropagation()}>{i.turma}</Link>
                  {i.turma_nome && <small className="mudo"> {i.turma_nome}</small>}</div>
                {i.encaminhamentos && <div className="ac-enc">↳ {i.encaminhamentos}</div>}
              </div>
              <div className="ac-acoes" onClick={(e) => e.stopPropagation()}>
                {i.status === "planejada" ? (editavel ? <>
                  <button className="btn btn-pequeno ac-ok" onClick={() => marcar(i, "realizada")} title="Marcar como realizada">✓ Realizada</button>
                  <button className="btn btn-pequeno" onClick={() => marcar(i, "cancelada")} title="Cancelar a ação">Cancelar</button></>
                  : <Badge tipo="info">planejada</Badge>)
                  : <Badge tipo={i.status === "realizada" ? "ok" : "neutro"}>{i.status_rotulo}</Badge>}
              </div>
            </div>))}</div>
        </div>;
      })}</div>
      {edicao && <EntradaAgenda v={edicao} tipos={r.dados?.tipos || []} editavel={editavel} salvar={salvar} apagar={apagar} fechar={() => setEdicao(null)} turmas={turmas} />}
    </div>
  );
}

/** Qual calendário a turma segue: o da escola (unidade, no turno da turma) ou um próprio (planilha importada só para ela). */
function CalendarioDaTurma({ info, turmaId, editavel, recarregar }: { info: any; turmaId: any; editavel: boolean; recarregar: () => void }) {
  const { aviso } = useApp();
  const [importar, setImportar] = useState(false);
  if (!info) return null;
  const mudar = async (modo: string) => {
    if (modo === info.modo) return;
    if (modo === "proprio" && !info.proprio) { setImportar(true); return; }
    try { await api.put(`/api/turmas/${turmaId}/calendario-modo`, { modo }); aviso(modo === "escola" ? "A turma segue o calendário da escola." : "A turma usa o calendário próprio."); recarregar(); }
    catch (e: any) { aviso(e.message, "erro"); }
  };
  return (
    <div className="at-calinfo">
      <span>📆 Calendário:</span>
      <span className="seg"><button className={info.modo === "escola" ? "on" : ""} disabled={!editavel} onClick={() => mudar("escola")}>Segue a escola ({info.periodo})</button>
        <button className={info.modo === "proprio" ? "on" : ""} disabled={!editavel} onClick={() => mudar("proprio")}>Próprio da turma</button></span>
      <small>{info.vigente ? <>{info.vigente.nome} · {dataBR(info.vigente.data_inicio)} a {dataBR(info.vigente.data_fim)}</> : <span className="alerta-txt">nenhum calendário cadastrado para a unidade neste turno</span>}</small>
      {editavel && <button className="btn btn-pequeno" onClick={() => setImportar(true)}>⇪ Importar planilha da turma</button>}
      <Modal titulo="Calendário próprio da turma (planilha)" aberto={importar} fechar={() => setImportar(false)} largo>
        <p className="mudo">Use quando a turma não segue o calendário da escola. Ao gravar, a turma passa a usar este calendário (dá para voltar a seguir a escola depois).</p>
        <ImportarCalendario turmaId={turmaId} aoGravar={() => { setImportar(false); recarregar(); }} />
      </Modal>
    </div>
  );
}
