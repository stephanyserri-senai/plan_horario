import { useMemo, useState } from "react";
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
  const turmas = useOpcoes("turmas");
  const turmaId = sp.get("turma") || "";
  const [mes, setMes] = useState(mesDe());
  const [busca, setBusca] = useState("");
  const [novo, setNovo] = useState<any>(null);
  const r = useCarregar<any>(() => (turmaId ? api.get(`/api/turmas/${turmaId}/calendario?mes=${mes}${cenario ? `&cenario_id=${cenario.id}` : ""}`) : Promise.resolve(null)), [turmaId, mes, cenario?.id]);
  const d = r.dados;
  const lista = turmas.filter((t) => !busca || t.rotulo.toLowerCase().includes(busca.toLowerCase())).slice(0, 60);
  const escolher = (id: any) => { const n = new URLSearchParams(sp); n.set("turma", String(id)); setSp(n); };
  const porDia = useMemo(() => { const m: Record<string, any[]> = {}; (d?.entradas || []).forEach((e: any) => (m[e.data] ||= []).push(e)); return m; }, [d]);
  const semanas = useMemo(() => {
    if (!d) return [];
    const dias = d.dias; const res: any[][] = []; let sem: any[] = Array(dias[0].dia_semana).fill(null);
    dias.forEach((x: any) => { sem.push(x); if (sem.length === 7) { res.push(sem); sem = []; } });
    if (sem.length) res.push([...sem, ...Array(7 - sem.length).fill(null)]);
    return res;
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
  return (
    <div className="at-cal">
      <aside className="at-turmas card">
        <input placeholder="🔎 Buscar turma" value={busca} onChange={(e) => setBusca(e.target.value)} />
        <ul className="lista-limpa">{lista.map((t) => <li key={t.id}><button className={`at-turma ${String(t.id) === turmaId ? "on" : ""}`} onClick={() => escolher(t.id)}>{t.rotulo}</button></li>)}</ul>
      </aside>
      <section className="card at-mes">
        {!turmaId && <p className="mudo">Escolha uma turma à esquerda para ver o calendário dela.</p>}
        {r.erro && <div className="erro-box">{r.erro}</div>}
        {d && <>
          <div className="at-cab">
            <div><b>{d.turma.codigo}</b> <small className="mudo">{d.turma.nome} · {dataBR(d.turma.data_inicio)} a {dataBR(d.turma.data_fim)}</small></div>
            <div className="at-nav"><button className="btn btn-pequeno" onClick={() => setMes(somaMes(mes, -1))}>‹</button>
              <b className="cap">{new Date(`${mes}-01T12:00:00`).toLocaleDateString("pt-BR", { month: "long", year: "numeric" })}</b>
              <button className="btn btn-pequeno" onClick={() => setMes(somaMes(mes, 1))}>›</button></div>
            <span className="at-acoes-cab"><Link to={`/epis?turma=${turmaId}`}>🦺 EPIs da turma</Link>
              {editavel && <button className="btn btn-primario btn-pequeno" onClick={() => setNovo({ data: `${mes}-01`, tipo: "conselho_classe" })}>+ Entrada</button>}</span>
          </div>
          <div className="at-legenda"><span className="ag-t-letivo">dia letivo</span><span className="ag-t-nao">sem aula</span><span className="ag-t-extra">aula extra</span>
            <span className="ag-t-conselho">conselho de classe</span><span className="ag-t-acao">ação/evento</span></div>
          <CalendarioDaTurma info={d.calendario} turmaId={turmaId} editavel={editavel} recarregar={r.recarregar} />
          <table className="at-grade"><thead><tr>{SEM.map((s) => <th key={s}>{s}</th>)}</tr></thead>
            <tbody>{semanas.map((sem, i) => <tr key={i}>{sem.map((x, j) => {
              if (!x) return <td key={j} className="vazio" />;
              const es = porDia[x.data] || [];
              return <td key={j} className={`${x.letivo && x.dia_da_turma ? "ag-t-letivo" : "ag-t-nao"}`} title={x.motivo || ""}
                onClick={() => editavel && setNovo({ data: x.data, tipo: x.letivo ? "conselho_classe" : "aula_extra" })}>
                <span className="at-dia">{Number(x.data.slice(8))}</span>
                {x.aulas > 0 && <small className="at-aulas">{x.aulas} aula(s)</small>}
                {x.ead && <small className="mudo">EAD</small>}
                {x.excecoes.map((e: any, k: number) => <small key={k} className="at-exc" title={e.tipo}>{e.codigo ? `${e.codigo} · ` : ""}{e.descricao || e.tipo}</small>)}
                {es.map((e: any) => <button key={e.id} className={`at-ent ${COR[e.tipo]} st-${e.status}`} onClick={(ev) => { ev.stopPropagation(); setNovo(e); }}>
                  {e.titulo}{e.hora_inicio ? ` ${e.hora_inicio}` : ""}</button>)}
              </td>;
            })}</tr>)}</tbody></table>
          {d.entradas.length > 0 && <ul className="lista-limpa at-lista">{d.entradas.map((e: any) => <li key={e.id}>
            <b>{dataBR(e.data)}</b> {e.hora_inicio ? `${e.hora_inicio}–${e.hora_fim} ` : ""}<span className={`at-ent ${COR[e.tipo]}`}>{e.tipo_rotulo}</span> {e.titulo}
            {" "}<Badge tipo={e.status === "realizada" ? "ok" : e.status === "cancelada" ? "neutro" : "info"}>{e.status_rotulo}</Badge>
            {e.suspende_aula && <small className="alerta-txt"> · sem aula</small>}{e.encaminhamentos && <small className="mudo"> · {e.encaminhamentos}</small>}</li>)}</ul>}
        </>}
      </section>
      {novo && <EntradaAgenda v={novo} tipos={d?.tipos || []} editavel={editavel} salvar={salvar} apagar={apagar} fechar={() => setNovo(null)} />}
    </div>
  );
}

function EntradaAgenda({ v: v0, tipos, editavel, salvar, apagar, fechar }: { v: any; tipos: any[]; editavel: boolean; salvar: (v: any) => void;
  apagar: (v: any) => void; fechar: () => void }) {
  const [v, setV] = useState<any>({ titulo: "", descricao: "", hora_inicio: "", hora_fim: "", suspende_aula: v0.tipo === "sem_aula", status: "planejada", encaminhamentos: "", ...v0 });
  const set = (k: string, x: any) => setV((a: any) => ({ ...a, [k]: x }));
  return (
    <Modal titulo={v.id ? "Entrada do calendário da turma" : "Nova entrada no calendário da turma"} aberto fechar={fechar}>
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

function AcoesTurmas() {
  const [tipo, setTipo] = useState("");
  const r = useCarregar<any>(() => api.get(`/api/orientacao/acoes${tipo ? `?tipo=${tipo}` : ""}`), [tipo]);
  const hoje = new Date().toISOString().slice(0, 10);
  const itens = r.dados?.itens || [];
  const proximas = itens.filter((i: any) => i.data >= hoje && i.status === "planejada");
  const pendentes = itens.filter((i: any) => i.data < hoje && i.status === "planejada");
  return (
    <div className="at-acoes">
      <div className="lst-barra">
        <button className={`chip-filtro ${!tipo ? "on" : ""}`} onClick={() => setTipo("")}>Todas</button>
        {(r.dados?.tipos || []).map((t: any) => <button key={t.valor} className={`chip-filtro ${tipo === t.valor ? "on" : ""}`} onClick={() => setTipo(t.valor)}>{t.rotulo}</button>)}
      </div>
      {pendentes.length > 0 && <p className="alerta-txt">⚠ {pendentes.length} ação(ões) com data passada ainda “planejada”: registre o resultado (realizada ou cancelada).</p>}
      <div className="tabela-rolagem"><table className="tabela">
        <thead><tr><th>Data</th><th>Turma</th><th>Tipo</th><th>Título</th><th>Situação</th><th>Encaminhamentos</th></tr></thead>
        <tbody>{[...pendentes, ...proximas, ...itens.filter((i: any) => !pendentes.includes(i) && !proximas.includes(i))].map((i: any) => (
          <tr key={i.id}><td>{dataBR(i.data)}{i.hora_inicio ? ` ${i.hora_inicio}` : ""}</td>
            <td><Link to={`/turmas-acompanhamento?aba=calendario&turma=${i.turma_id}`}>{i.turma}</Link></td>
            <td><span className={`at-ent ${COR[i.tipo]}`}>{i.tipo_rotulo}</span></td><td>{i.titulo}{i.suspende_aula && <small className="alerta-txt"> · sem aula</small>}</td>
            <td><Badge tipo={i.status === "realizada" ? "ok" : i.status === "cancelada" ? "neutro" : i.data < hoje ? "alerta" : "info"}>{i.status_rotulo}</Badge></td>
            <td><small>{i.encaminhamentos || "—"}</small></td></tr>))}</tbody></table></div>
      {r.dados && !itens.length && <p className="mudo">Nenhuma ação registrada ainda. Abra o calendário de uma turma e use “+ Entrada”.</p>}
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
