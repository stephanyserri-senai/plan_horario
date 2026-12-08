import { useEffect, useMemo, useState } from "react";
import { api, dataBR } from "../api";
import { Badge, Campo, Card, Erro, Modal, Pagina, rotulo, Tabela, useCarregar } from "../components/ui";
import { StatusProcessamento } from "../components/Processamento";
import { AvisoSomenteLeitura } from "../components/AvisoSomenteLeitura";
import { useApp } from "../contexto";
import { useOpcoes } from "../hooks";
import { Recomendacao } from "./Planejamento";

const STATUS: Record<string, [string, string]> = {
  OTIMA: ["ok", "Melhor grade possível encontrada"], VIAVEL: ["ok", "Grade gerada com sucesso"],
  SEM_SOLUCAO_NO_LIMITE: ["alerta", "Não terminou no tempo disponível"], INVIAVEL: ["bloqueio", "Impossível encaixar tudo"],
  MODELO_INVALIDO: ["bloqueio", "Dados de cadastro inconsistentes"], SEM_DEMANDA: ["info", "Nada a programar"],
};
const EXPLICA_STATUS: Record<string, string> = {
  OTIMA: "Todas as aulas solicitadas foram encaixadas sem conflitos, e não existe arranjo melhor segundo os critérios configurados.",
  VIAVEL: "Todas as aulas solicitadas foram encaixadas sem conflitos. Pode existir um arranjo ligeiramente melhor; aumente o tempo de busca nas opções avançadas se quiser tentar.",
  SEM_SOLUCAO_NO_LIMITE: "O sistema não encontrou uma grade completa no tempo disponível. Isso não significa que seja impossível: tente o modo “encaixar o máximo possível” ou aumente o tempo de busca.",
  INVIAVEL: "Com os cadastros atuais não há como encaixar todas as aulas sem conflito. Veja abaixo o que está faltando (instrutor, sala ou horário) e as sugestões.",
  MODELO_INVALIDO: "Há inconsistências nos cadastros que impedem a geração. Veja o diagnóstico abaixo.",
  SEM_DEMANDA: "Não havia aulas pendentes para programar no escopo escolhido.",
};
const SITUACAO: Record<string, [string, string]> = {
  pendente: ["info", "Aguardando processamento"], executando: ["info", "Processando…"], concluida: ["ok", "Concluída"], falha: ["bloqueio", "Falhou"],
  cancelada: ["alerta", "Cancelada"],
};
const ESCOPO: Record<string, string> = { pendentes: "Aulas pendentes", instituicao: "Tudo", unidade: "Unidade", curso: "Curso", turno: "Turno", turma: "Turma", simulacao: "Simulação" };

export default function Geracao() {
  const { cenario, pode, aviso, recarregarCenarios, unidade } = useApp();
  const [escopo, setEscopo] = useState<any>({ tipo: "pendentes", ids: [] as string[], regenerar_flexiveis: false });
  const [modo, setModo] = useState("parcial");
  const [limite, setLimite] = useState(60);
  const [paramId, setParamId] = useState("");
  const [erro, setErro] = useState<any>(null);
  const [det, setDet] = useState<any | null>(null);
  const params = useCarregar<any[]>(() => api.get("/api/otimizacao/parametros"), []);
  const crit = useCarregar<any[]>(() => api.get("/api/otimizacao/criterios"), []);
  const execs = useCarregar<any[]>(() => cenario ? api.get(`/api/otimizacao/execucoes?cenario_id=${cenario.id}`) : Promise.resolve([]), [cenario?.id]);
  const ENT: Record<string, string> = { turma: "turmas", curso: "cursos", turno: "turnos", unidade: "unidades" };
  const opsBase = useOpcoes(ENT[escopo.tipo]);
  const turmasOps = useOpcoes("turmas") as any[];
  const cursosOps = useOpcoes("cursos") as any[];
  const [busca, setBusca] = useState("");
  const unidadesOps = useOpcoes("unidades") as any[];
  const unidadeNome = String(unidadesOps.find((u) => String(u.id) === String(unidade))?.rotulo || "").replace(/^Unidade\s+/, "");
  // Só o que tem turma na unidade escolhida (topo da tela) e no período do semestre: cursos, turnos e turmas de fora não aparecem.
  const turmasDoSemestre = useMemo(() => turmasOps.filter((t) => (!unidade || String(t.unidade_id) === String(unidade))
    && (!cenario?.periodo_inicio || !t.data_fim || t.data_fim >= cenario.periodo_inicio)
    && (!cenario?.periodo_fim || !t.data_inicio || t.data_inicio <= cenario.periodo_fim)), [turmasOps, unidade, cenario?.periodo_inicio, cenario?.periodo_fim]);
  const ops = useMemo(() => {
    if (escopo.tipo === "turma") return turmasDoSemestre.map((t) => ({ id: t.id, rotulo: t.rotulo, n: 0 }));
    const campo = escopo.tipo === "curso" ? "curso_id" : escopo.tipo === "turno" ? "turno_id" : null;
    if (!campo) return opsBase.map((o) => ({ ...o, n: 0 }));
    const cont: Record<string, number> = {};
    for (const t of turmasDoSemestre) cont[String(t[campo])] = (cont[String(t[campo])] || 0) + 1;
    return opsBase.filter((o) => cont[String(o.id)]).map((o) => ({ ...o, n: cont[String(o.id)] }));
  }, [escopo.tipo, opsBase, turmasDoSemestre]);
  // turmas que entram na geração com a escolha feita (cursos/turnos marcados ou as próprias turmas)
  const turmasEscolhidas = useMemo(() => {
    if (escopo.tipo === "instituicao" || escopo.tipo === "pendentes") return [...turmasDoSemestre].sort((a, b) => String(a.rotulo).localeCompare(String(b.rotulo), "pt-BR", { numeric: true }));
    const campo = escopo.tipo === "curso" ? "curso_id" : escopo.tipo === "turno" ? "turno_id" : escopo.tipo === "turma" ? "id" : null;
    if (!campo || !escopo.ids.length) return [];
    return turmasDoSemestre.filter((t) => escopo.ids.includes(String(t[campo]))).sort((a, b) => String(a.rotulo).localeCompare(String(b.rotulo), "pt-BR", { numeric: true }));
  }, [escopo.tipo, escopo.ids, turmasDoSemestre]);
  useEffect(() => setEscopo((e: any) => ({ ...e, ids: [] })), [unidade]);
  const siglaCurso = (id: any) => String(cursosOps.find((c) => String(c.id) === String(id))?.rotulo || "").split(/\s[–-]\s/)[0] || "—";
  const porCurso = useMemo(() => {
    const g = new Map<string, any[]>();
    for (const t of turmasEscolhidas) { const k = siglaCurso(t.curso_id); if (!g.has(k)) g.set(k, []); g.get(k)!.push(t); }
    return [...g.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [turmasEscolhidas, cursosOps]);
  const nomeCurso = (id: any) => String(cursosOps.find((c) => String(c.id) === String(id))?.rotulo || "").split(/\s[–-]\s/).slice(1).join(" – ");
  const gruposTurmas = useMemo(() => {
    const q = busca.trim().toLowerCase(); const g = new Map<string, any[]>();
    for (const t of turmasDoSemestre) {
      const sig = siglaCurso(t.curso_id);
      if (q && !`${t.rotulo} ${sig} ${nomeCurso(t.curso_id)}`.toLowerCase().includes(q)) continue;
      if (!g.has(sig)) g.set(sig, []); g.get(sig)!.push(t);
    }
    return [...g.entries()].sort((a, b) => a[0].localeCompare(b[0]))
      .map(([k, ts]) => [k, ts.sort((a, b) => String(a.rotulo).localeCompare(String(b.rotulo), "pt-BR", { numeric: true }))] as [string, any[]]);
  }, [turmasDoSemestre, cursosOps, busca]);
  const opsVisiveis = useMemo(() => { const q = busca.trim().toLowerCase(); return q ? ops.filter((o) => String(o.rotulo).toLowerCase().includes(q)) : ops; }, [ops, busca]);  // trocou a unidade: a seleção anterior não vale
  const emAndamento = (execs.dados || []).some((e) => ["pendente", "executando"].includes(e.status));
  useEffect(() => {
    if (!emAndamento) return;
    const t = setInterval(() => { execs.recarregar(); }, 5000);
    return () => { clearInterval(t); recarregarCenarios(); };
  }, [emAndamento]);
  const conj = (params.dados || []).find((p) => String(p.id) === paramId) || (params.dados || []).find((p) => p.padrao);
  if (!cenario) return <Pagina titulo="Gerar horários"><p>Escolha o semestre no topo da página.</p></Pagina>;
  const editavel = ["em_elaboracao", "em_validacao"].includes(cenario.estado);
  const executar = async () => {
    setErro(null);
    if (ENT[escopo.tipo] && !escopo.ids.length) { setErro(new Error("Marque pelo menos um item na lista antes de gerar.")); return; }
    try {
      const r = await api.post("/api/otimizacao/executar", { cenario_id: cenario.id, escopo: { ...escopo, ids: escopo.ids.map(Number), unidade_id: unidade ? Number(unidade) : undefined }, modo, limite_tempo_s: limite, parametros_id: paramId || undefined });
      aviso(r.modo_execucao === "fila" ? "Pedido registrado! A grade está sendo gerada; isso costuma levar de 2 a 5 minutos." : "Geração iniciada.", "info");
      execs.recarregar();
      recarregarCenarios();
    } catch (e) { setErro(e); }
  };
  return (
    <Pagina titulo="Gerar horários" descricao="O sistema monta a grade automaticamente, sem nenhum conflito de turma, instrutor ou sala, respeitando disponibilidades e cargas horárias.">
      <StatusProcessamento ativo={emAndamento} aoConcluir={() => execs.recarregar()} />
      <div className="ger-layout">
        <Card titulo="1. O que deseja gerar?">
          <div className="ger-onde">
            <span>📅 Semestre <b>{cenario.nome}</b>{cenario.periodo_inicio ? <small className="mudo"> ({dataBR(cenario.periodo_inicio)} a {dataBR(cenario.periodo_fim)})</small> : null}</span>
            <span>🏫 {unidade ? <>Unidade <b>{unidadeNome || "escolhida no topo"}</b></> : <><b>Todas as unidades</b> <small className="mudo">(escolha a unidade no topo para filtrar)</small></>}</span>
          </div>
          <div className="ger-tipos" role="radiogroup" aria-label="Gerar horários para">
            {[["pendentes", "⏳", "Aulas sem horário", "Só o que ainda falta programar (recomendado)"],
              ["instituicao", "🏫", unidade ? "Toda a unidade" : "Todo o semestre", `${turmasDoSemestre.length} turma(s)`],
              ["turma", "👥", "Escolher turmas", `${turmasDoSemestre.length} disponíveis, por curso`], ["turno", "🕘", "Turnos", "Matutino, vespertino, noturno…"], ...(!unidade ? [["unidade", "📍", "Unidades", "Escolha as unidades"]] : [])].map(([k, ic, tit, sub]) => (
              <button key={k} type="button" role="radio" aria-checked={escopo.tipo === k} className={`ger-tipo ${escopo.tipo === k ? "on" : ""}`}
                onClick={() => { setEscopo({ ...escopo, tipo: k, ids: [] }); setBusca(""); }}>
                <span className="ger-tipo-ic">{ic}</span><b>{tit}</b><small>{sub}</small></button>))}
          </div>
          {escopo.tipo === "turma" && <div className="ger-escolha">
            <div className="ger-sel-acoes">
              <b>Turmas disponíveis{unidade ? ` em ${unidadeNome || "esta unidade"}` : ""}</b>
              <small className="mudo">marque o curso para pegar todas as turmas dele, ou só as turmas que quiser</small>
            </div>
            {!turmasDoSemestre.length ? <p className="mudo">Nenhuma turma ativa {unidade ? "nesta unidade" : ""} no período deste semestre.</p> : <>
              <div className="ger-sel-acoes">
                <input type="search" className="ger-busca" placeholder="Buscar pelo código, curso ou nome…" value={busca} onChange={(e) => setBusca(e.target.value)} aria-label="Buscar turma" />
                <button type="button" className="btn-link" onClick={() => setEscopo({ ...escopo, ids: [...new Set([...escopo.ids, ...gruposTurmas.flatMap(([, ts]) => ts.map((t: any) => String(t.id)))])] })}>Marcar {busca ? "as encontradas" : "todas"}</button>
                <button type="button" className="btn-link" onClick={() => setEscopo({ ...escopo, ids: [] })}>Limpar</button>
                <span className="mudo">{escopo.ids.length} de {turmasDoSemestre.length} turmas</span>
              </div>
              <div className="ger-sel ger-sel-turmas">
                {gruposTurmas.map(([sig, ts]) => {
                  const ids = ts.map((t: any) => String(t.id)); const marc = ids.filter((x: string) => escopo.ids.includes(x)).length;
                  return <div key={sig} className="ger-grupo">
                    <label className={`ger-grupo-topo ${marc === ids.length ? "on" : ""}`}>
                      <input type="checkbox" checked={marc === ids.length} ref={(el) => { if (el) el.indeterminate = marc > 0 && marc < ids.length; }}
                        onChange={() => setEscopo({ ...escopo, ids: marc === ids.length ? escopo.ids.filter((x: string) => !ids.includes(x)) : [...new Set([...escopo.ids, ...ids])] })} />
                      <span className="tc-sigla">{sig}</span><span>{nomeCurso(ts[0].curso_id)}</span><small className="ger-n">{marc}/{ids.length}</small>
                    </label>
                    <div className="ger-grupo-turmas">{ts.map((t: any) => { const on = escopo.ids.includes(String(t.id)); const [cod, ...nm] = String(t.rotulo).split(/\s[–-]\s/); return (
                      <label key={t.id} className={`ger-turma-item ${on ? "on" : ""}`} title={t.rotulo}>
                        <input type="checkbox" checked={on} onChange={() => setEscopo({ ...escopo, ids: on ? escopo.ids.filter((x: string) => x !== String(t.id)) : [...escopo.ids, String(t.id)] })} />
                        <b>{cod}</b><small className="mudo">{nm.join(" – ")}</small>
                        <small className="mudo ger-datas">{dataBR(t.data_inicio)} a {dataBR(t.data_fim)}</small>
                      </label>); })}</div>
                  </div>; })}
                {!gruposTurmas.length && <p className="mudo">Nenhuma turma com “{busca}”.</p>}
              </div></>}
          </div>}
          {ENT[escopo.tipo] && escopo.tipo !== "turma" && <div className="ger-escolha">
            <div className="ger-sel-acoes">
              <b>Escolha {escopo.tipo === "curso" ? "os cursos" : escopo.tipo === "turno" ? "os turnos" : escopo.tipo === "turma" ? "as turmas" : "as unidades"}</b>
              {unidade && escopo.tipo !== "unidade" && <small className="mudo">só os desta unidade com turma no semestre</small>}
            </div>
            {!ops.length ? <p className="mudo">Nenhum{escopo.tipo === "turma" ? "a turma" : escopo.tipo === "curso" ? " curso com turma" : escopo.tipo === "turno" ? " turno com turma" : "a unidade"} {unidade ? "nesta unidade" : ""} neste semestre.</p> : <>
              <div className="ger-sel-acoes">
                {ops.length > 6 && <input type="search" className="ger-busca" placeholder="Filtrar a lista…" value={busca} onChange={(e) => setBusca(e.target.value)} aria-label="Filtrar a lista" />}
                <button type="button" className="btn-link" onClick={() => setEscopo({ ...escopo, ids: [...new Set([...escopo.ids, ...opsVisiveis.map((o) => String(o.id))])] })}>Marcar {busca ? "os filtrados" : "todos"}</button>
                <button type="button" className="btn-link" onClick={() => setEscopo({ ...escopo, ids: [] })}>Limpar</button>
                <span className="mudo">{escopo.ids.length} de {ops.length}</span>
              </div>
              <div className="ger-sel">
                {opsVisiveis.map((o) => { const on = escopo.ids.includes(String(o.id)); const [sig, ...resto] = String(o.rotulo).split(/\s[–-]\s/); return (
                  <label key={o.id} className={`ger-sel-item ${on ? "on" : ""}`}>
                    <input type="checkbox" checked={on} onChange={() => setEscopo({ ...escopo, ids: on ? escopo.ids.filter((x: string) => x !== String(o.id)) : [...escopo.ids, String(o.id)] })} />
                    {resto.length ? <><b className="ger-sig">{sig}</b><span>{resto.join(" – ")}</span></> : <span>{o.rotulo}</span>}
                    {o.n ? <small className="ger-n">{o.n} turma{o.n > 1 ? "s" : ""}</small> : null}
                  </label>); })}
                {!opsVisiveis.length && <p className="mudo">Nada com “{busca}”.</p>}
              </div></>}
          </div>}
          {turmasEscolhidas.length > 0 && escopo.tipo !== "turma" && <details className="ger-previa" open={turmasEscolhidas.length <= 12 || ["curso", "turno"].includes(escopo.tipo)}>
            <summary><b>{turmasEscolhidas.length} turma{turmasEscolhidas.length > 1 ? "s" : ""}</b> {escopo.tipo === "pendentes" ? "com aulas que podem estar sem horário" : `entra${turmasEscolhidas.length > 1 ? "m" : ""} nesta geração`} · {porCurso.length} curso{porCurso.length > 1 ? "s" : ""}</summary>
            <div className="ger-previa-grupos">{porCurso.map(([sig, ts]) => <div key={sig}><span className="tc-sigla">{sig}</span>
              {ts.map((t: any) => <span key={t.id} className="ger-turma" title={t.rotulo}>{String(t.rotulo).split(/\s[–-]\s/)[0]}</span>)}</div>)}</div>
          </details>}
          <Campo rotulo="Se não couber tudo"><select value={modo} onChange={(e) => setModo(e.target.value)}>
            <option value="parcial">Encaixar o máximo possível e explicar o que faltou (recomendado)</option>
            <option value="completo">Só aceitar se couber tudo (senão, mostrar por que é impossível)</option></select></Campo>
          <details className="avancado">
            <summary>Opções avançadas</summary>
            <Campo rotulo="Replanejar somente a partir de" ajuda="Útil no meio do semestre: o que já passou não é alterado."><input type="date" value={escopo.a_partir_de || ""} onChange={(e) => setEscopo({ ...escopo, a_partir_de: e.target.value || undefined })} /></Campo>
            <label><input type="checkbox" checked={escopo.regenerar_flexiveis} onChange={(e) => setEscopo({ ...escopo, regenerar_flexiveis: e.target.checked })} /> Refazer também aulas já programadas que não estão marcadas como fixas</label>
            <Campo rotulo="Prioridades (conjunto de pesos)"><select value={paramId} onChange={(e) => setParamId(e.target.value)}><option value="">Padrão da instituição</option>
              {(params.dados || []).map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}</select></Campo>
            <Campo rotulo="Tempo máximo de busca (segundos)" ajuda="Mais tempo pode encontrar uma grade melhor em cenários grandes."><input type="number" min={10} max={1200} value={limite} onChange={(e) => setLimite(Number(e.target.value))} /></Campo>
          </details>
          <Erro erro={erro} />
          {pode("otimizacao.executar") ? <button className="btn btn-primario btn-grande" disabled={emAndamento || !editavel || !!(ENT[escopo.tipo] && !escopo.ids.length)} onClick={executar}>
            {emAndamento ? "Gerando horários…" : ENT[escopo.tipo] && !escopo.ids.length ? "Marque o que gerar" : `Gerar horários${turmasEscolhidas.length && escopo.tipo !== "pendentes" ? ` de ${turmasEscolhidas.length} turma${turmasEscolhidas.length > 1 ? "s" : ""}` : ""}`}</button> : <p className="mudo">Seu perfil pode consultar, mas não gerar horários.</p>}
          {!editavel && <AvisoSomenteLeitura />}
        </Card>
        <Card titulo="Como o sistema escolhe a melhor grade">
          <p className="sub">Regras obrigatórias (nunca são quebradas): nenhum conflito de turma, instrutor ou sala; instrutor habilitado; sala compatível e com capacidade; disponibilidades, feriados e bloqueios respeitados.</p>
          <p className="sub">Entre as grades possíveis, o sistema prefere a que atende melhor os critérios abaixo (quanto maior a importância, mais o critério pesa):</p>
          <Tabela colunas={[{ chave: "descricao", rotulo: "Critério" }, { chave: "peso", rotulo: "Importância", render: (c: any) => <Nivel peso={conj?.pesos?.[c.criterio] ?? c.peso_padrao} /> }]}
            linhas={crit.dados || []} chave={(c) => c.criterio} />
          <p className="sub">A importância de cada critério pode ser ajustada em Configurações.</p>
        </Card>
      </div>
      <Card titulo="2. Resultados das gerações deste semestre">
        <Tabela colunas={[{ chave: "criado_em", rotulo: "Solicitada em", render: (e: any) => new Date(e.criado_em).toLocaleString("pt-BR") },
          { chave: "escopo", rotulo: "Para", render: (e: any) => ESCOPO[e.escopo.tipo] || e.escopo.tipo },
          { chave: "status", rotulo: "Situação", render: (e: any) => <Badge tipo={SITUACAO[e.status]?.[0] || "info"}>{SITUACAO[e.status]?.[1] || e.status}</Badge> },
          { chave: "status_solver", rotulo: "Resultado", render: (e: any) => e.status_solver ? <Badge tipo={STATUS[e.status_solver]?.[0] || "info"}>{STATUS[e.status_solver]?.[1] || e.status_solver}</Badge> : "—" },
          { chave: "ver", rotulo: "", render: (e: any) => e.status === "concluida" || e.status === "falha" ? <span className="btn-link">Ver explicação ›</span> : null }]}
          linhas={execs.dados || []} vazio="Nenhuma geração ainda. Use o botão “Gerar horários” acima."
          aoClicar={async (e) => setDet(await api.get(`/api/otimizacao/execucoes/${e.id}`))} />
      </Card>
      <Modal titulo="Resultado da geração" aberto={!!det} fechar={() => setDet(null)} largo>{det && <DetalheExecucao e={det} criterios={crit.dados || []} />}</Modal>
    </Pagina>
  );
}

function DetalheExecucao({ e, criterios }: { e: any; criterios: any[] }) {
  const r = e.resultado || {};
  const s = r.solver || {};
  const ap = r.aplicacao;
  const nao = (s.nao_alocados || r.diagnostico_parcial?.nao_alocados || []) as any[];
  const desc = (c: string) => criterios.find((x) => x.criterio === c)?.descricao || rotulo(c);
  const unid = (c: string) => criterios.find((x) => x.criterio === c)?.unidade || "";
  return (
    <div className="explicacao">
      <p className="destaque"><Badge tipo={STATUS[e.status_solver]?.[0] || (e.status === "falha" ? "bloqueio" : "info")}>{STATUS[e.status_solver]?.[1] || SITUACAO[e.status]?.[1] || e.status}</Badge></p>
      <p>{EXPLICA_STATUS[e.status_solver] || e.motivo_termino || (e.status === "falha" ? "O processamento falhou. Tente novamente; se persistir, avise o administrador." : "")}</p>
      <Tabela colunas={[{ chave: "k", rotulo: "Resumo" }, { chave: "v", rotulo: "", alinhar: "dir" }]} chave={(l) => l.k} linhas={[
        ...(ap ? [{ k: "Aulas criadas na grade", v: ap.aulas_criadas }, { k: "Aulas antigas substituídas", v: ap.aulas_substituidas },
          { k: "Datas sem aula por feriado ou bloqueio", v: ap.datas_puladas?.length ?? 0 }] : []),
        { k: "Atividades que não couberam", v: nao.length },
        { k: "Tempo de processamento", v: e.tempo_s != null ? `${Math.round(e.tempo_s)} s` : "—" },
      ]} />
      {nao.length > 0 && <Card titulo="O que não coube na grade">
        <Tabela colunas={[{ chave: "descricao", rotulo: "Turma / unidade curricular" }, { chave: "encontros", rotulo: "Aulas semanais necessárias", alinhar: "dir" },
          { chave: "alocados", rotulo: "Conseguidas", alinhar: "dir", render: (n: any) => n.alocados ?? 0 }]} linhas={nao} chave={(_n, i) => i} />
        <p className="sub">Veja abaixo o motivo de cada caso e o que pode ser feito.</p>
      </Card>}
      {r.ritmo?.length > 0 && <Card titulo="Aulas por semana definidas nesta geração">
        <p className="sub">Calculadas agora pela carga que falta de cada UC (no módulo) e pelas semanas letivas até o prazo dela, dentro do semestre.</p>
        <Tabela colunas={[{ chave: "descricao", rotulo: "Turma / unidade curricular" }, { chave: "horas", rotulo: "Horas a cumprir", alinhar: "dir" },
          { chave: "semanas_letivas", rotulo: "Semanas letivas", alinhar: "dir" }, { chave: "aulas_semana", rotulo: "Aulas por semana", alinhar: "dir" }]}
          linhas={r.ritmo} chave={(_x, i) => i} /></Card>}
      {e.diagnosticos?.length > 0 && <Card titulo="Observações"><ul>{e.diagnosticos.map((d: string, i: number) => <li key={i}>{d}</li>)}</ul></Card>}
      {ap?.riscos_conclusao?.length > 0 && <Card titulo="Disciplinas que podem não terminar no prazo">
        <Tabela colunas={[{ chave: "atividade", rotulo: "Turma / unidade curricular" }, { chave: "faltam_h", rotulo: "Horas faltando", alinhar: "dir" },
          { chave: "data_limite", rotulo: "Prazo", render: (x: any) => dataBR(x.data_limite) }, { chave: "motivo", rotulo: "Motivo" }]} linhas={ap.riscos_conclusao} chave={(_x, i) => i} /></Card>}
      {r.gargalos?.length > 0 && <Card titulo="Pontos de falta de capacidade">{r.gargalos.map((g: any, i: number) => <p key={i}><Badge tipo="alerta">{rotulo(g.tipo)}</Badge> {g.descricao}</p>)}</Card>}
      {r.explicacoes?.map((x: any, i: number) => <Card key={i} titulo="Por que não coube e o que fazer"><Recomendacao r={x} /></Card>)}
      {e.pontuacao_por_criterio?.length > 0 && <Card titulo="Qualidade da grade gerada (por semana típica)">
        <Tabela colunas={[{ chave: "criterio", rotulo: "Critério", render: (c: any) => desc(c.criterio) },
          { chave: "valor_bruto", rotulo: "Resultado", alinhar: "dir", render: (c: any) => `${Number(c.valor_bruto).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} ${unid(c.criterio)}` }]}
          linhas={e.pontuacao_por_criterio} chave={(c) => c.criterio} />
        <p className="sub">Quanto menor o número, melhor (por exemplo, menos janelas e menos trocas de sala).</p>
      </Card>}
      {ap?.datas_puladas?.length > 0 && <details><summary>Datas sem aula por feriado ou bloqueio ({ap.datas_puladas.length})</summary>
        <Tabela colunas={[{ chave: "atividade", rotulo: "Turma / unidade curricular" }, { chave: "data", rotulo: "Data", render: (x: any) => dataBR(x.data) }, { chave: "motivo", rotulo: "Motivo" }]} linhas={ap.datas_puladas.slice(0, 200)} chave={(_x, i) => i} /></details>}
    </div>
  );
}

/** Importância em 5 níveis (escala logarítmica dos pesos), em vez do número cru. */
function Nivel({ peso }: { peso: number }) {
  const p = Number(peso) || 0;
  const n = p <= 0 ? 0 : p < 1 ? 1 : p < 10 ? 2 : p < 30 ? 3 : p < 200 ? 4 : 5;
  const nome = ["desligado", "muito baixa", "baixa", "média", "alta", "muito alta"][n];
  return <span className="nivel" title={`Importância ${nome} (peso ${p})`} aria-label={`Importância ${nome}`}>
    {[1, 2, 3, 4, 5].map((i) => <i key={i} className={i <= n ? "on" : ""} />)}<small>{nome}</small></span>;
}
