import { ReactNode, useState } from "react";
import { api, baixar, dataBR, qs } from "../api";
import { useCarregar } from "./ui";

/** Relatório executivo do semestre (PCP): entradas × saídas de turmas, produção em horas, o que não foi feito e por quê,
 *  funil do workflow, controle da operação e capacidade. Dados de GET /api/relatorios/executivo; Excel/PDF em /api/exportar/executivo. */

const ETAPA: Record<string, string> = { solicitada: "Solicitada", em_analise: "Em análise", aguardando_confirmacao: "Aguardando confirmação",
  confirmada: "Confirmada", cancelada: "Cancelada" };
const SIT: Record<string, string> = { pendente: "Pendentes", aprovada: "Aprovadas", recusada: "Recusadas", cancelada: "Canceladas", em_producao: "Em produção",
  pronta: "Prontas", entregue: "Entregues", confirmado: "Confirmados", recusado: "Recusados", cancelado: "Cancelados", solicitada: "Solicitadas",
  paga: "Pagas", planejada: "Planejadas", realizada: "Realizadas" };
const n1 = (v: any) => (v === null || v === undefined ? "—" : Number(v).toLocaleString("pt-BR", { maximumFractionDigits: 1 }));

function Tile({ rotulo, valor, detalhe, tom }: { rotulo: string; valor: any; detalhe?: any; tom?: "ok" | "alerta" | "erro" }) {
  return <div className={`rx-tile ${tom ? `t-${tom}` : ""}`}><span>{rotulo}</span><b>{valor}</b>{detalhe && <small>{detalhe}</small>}</div>;
}

/** Barras agrupadas ou empilhadas por mês (SVG), com legenda, valor no hover e tabela acessível. */
function BarrasMes({ titulo, meses, series, empilhado, unidade = "" }: { titulo: string; meses: any[];
  series: { chave: string; rotulo: string; cor: string; valor: (m: any) => number }[]; empilhado?: boolean; unidade?: string }) {
  const [foco, setFoco] = useState<number | null>(null);
  const W = 640, H = 200, L = 34, B = 22, T = 8;
  const tot = (m: any) => (empilhado ? series.reduce((a, s) => a + s.valor(m), 0) : Math.max(...series.map((s) => s.valor(m))));
  const max = Math.max(1, ...meses.map(tot));
  const passo = (W - L) / Math.max(1, meses.length);
  const y = (v: number) => T + (H - T - B) * (1 - v / max);
  const ticks = [0, max / 2, max].map((v) => Math.round(v));
  const larg = empilhado ? Math.min(46, passo * 0.55) : Math.min(22, (passo * 0.7) / series.length);
  return (
    <figure className="rx-graf">
      <figcaption>{titulo}</figcaption>
      <div className="rx-legenda">{series.map((s) => <span key={s.chave}><i style={{ background: s.cor }} />{s.rotulo}</span>)}</div>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={titulo} onMouseLeave={() => setFoco(null)}>
        {ticks.map((t, k) => <g key={k}><line x1={L} x2={W} y1={y(t)} y2={y(t)} className="rx-grade" />
          <text x={L - 6} y={y(t) + 3} textAnchor="end" className="rx-eixo">{n1(t)}</text></g>)}
        {meses.map((m, i) => {
          const x0 = L + i * passo + passo / 2;
          let acum = 0;
          return (
            <g key={m.mes} onMouseEnter={() => setFoco(i)}>
              <rect x={L + i * passo} y={T} width={passo} height={H - T - B} fill="transparent" />
              {foco === i && <rect x={L + i * passo + 2} y={T} width={passo - 4} height={H - T - B} className="rx-foco" />}
              {series.map((s, k) => {
                const v = s.valor(m);
                if (!v) return null;
                if (empilhado) {
                  const yb = y(acum); acum += v; const yt = y(acum);
                  return <rect key={s.chave} x={x0 - larg / 2} y={yt + 1} width={larg} height={Math.max(1, yb - yt - 2)} fill={s.cor} rx={k === series.length - 1 ? 3 : 0} />;
                }
                const x = x0 - (larg * series.length) / 2 + k * larg + 1;
                return <rect key={s.chave} x={x} y={y(v)} width={larg - 2} height={H - B - y(v)} fill={s.cor} rx={3} />;
              })}
              <text x={x0} y={H - 6} textAnchor="middle" className="rx-eixo">{m.rotulo}</text>
            </g>);
        })}
        <line x1={L} x2={W} y1={H - B} y2={H - B} className="rx-base" />
      </svg>
      <div className="rx-tip" aria-live="polite">{foco !== null ? <><b>{meses[foco].rotulo}</b>
        {series.map((s) => <span key={s.chave}><i style={{ background: s.cor }} />{s.rotulo}: <b>{n1(s.valor(meses[foco]))}{unidade}</b></span>)}</>
        : <span className="mudo">Passe o mouse num mês para ver os números.</span>}</div>
      <details className="rx-tabela"><summary>Ver em tabela</summary>
        <table className="tabela"><thead><tr><th>Mês</th>{series.map((s) => <th key={s.chave}>{s.rotulo}</th>)}</tr></thead>
          <tbody>{meses.map((m) => <tr key={m.mes}><td>{m.rotulo}</td>{series.map((s) => <td key={s.chave}>{n1(s.valor(m))}</td>)}</tr>)}</tbody></table></details>
    </figure>
  );
}

/** Barras horizontais de uma série (causas, funil, motivos). */
function BarrasH({ itens, cor = "var(--rx-s1)", unidade = "" }: { itens: { rotulo: string; valor: number; extra?: string }[]; cor?: string; unidade?: string }) {
  const max = Math.max(1, ...itens.map((i) => i.valor));
  if (!itens.length) return <p className="mudo">Nada a mostrar.</p>;
  return (
    <ul className="rx-hbar">{itens.map((i) => (
      <li key={i.rotulo} title={i.extra || undefined}><span className="rx-hbar-rot">{i.rotulo}</span>
        <span className="rx-hbar-trilha"><span style={{ width: `${(100 * i.valor) / max}%`, background: cor }} /></span>
        <b>{n1(i.valor)}{unidade}</b></li>))}</ul>
  );
}

function Lista({ linhas, colunas, vazio, max = 12 }: { linhas: any[]; colunas: string[]; vazio: string; max?: number }) {
  const [todas, setTodas] = useState(false);
  if (!linhas?.length) return <p className="mudo">{vazio}</p>;
  const vis = todas ? linhas : linhas.slice(0, max);
  const fmt = (c: string, v: any) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? dataBR(v) : c === "Etapa" ? ETAPA[v] || v : v);
  return (
    <>
      <div className="tabela-rolagem"><table className="tabela rx-lista"><thead><tr>{colunas.map((c) => <th key={c}>{c}</th>)}</tr></thead>
        <tbody>{vis.map((l, k) => <tr key={k}>{colunas.map((c) => <td key={c}>{fmt(c, l[c])}</td>)}</tr>)}</tbody></table></div>
      {linhas.length > max && <button className="btn-link" onClick={() => setTodas(!todas)}>{todas ? "mostrar menos" : `ver todas (${linhas.length})`}</button>}
    </>
  );
}

export default function RelatorioExecutivo({ cenarioId, inicio, fim, filtros }: { cenarioId: number; inicio?: string; fim?: string; filtros?: ReactNode }) {
  const r = useCarregar<any>(() => api.get(`/api/relatorios/executivo${qs({ cenario_id: cenarioId, inicio, fim })}`), [cenarioId, inicio, fim]);
  const [baixando, setBaixando] = useState("");
  const d = r.dados;
  if (r.carregando && !d) return <p role="status">Montando o relatório do semestre…</p>;
  if (r.erro) return <div className="erro-box">{r.erro}</div>;
  if (!d) return null;
  const t = d.turmas, p = d.producao, c = d.carga, w = d.workflow, ctl = d.controle, cap = d.capacidade;
  const ir = async (f: string) => { setBaixando(f); try { await baixar(`/api/exportar/executivo${qs({ cenario_id: cenarioId, inicio, fim, formato: f })}`, `relatorio_executivo_semestre.${f}`); } finally { setBaixando(""); } };
  const meses = d.mensal.map((m: any) => ({ ...m, a_exec: Math.max(0, m.programado_h - m.executado_h) }));
  const etapas = ["solicitada", "em_analise", "aguardando_confirmacao", "confirmada", "cancelada"];
  const grupoCtl = (nome: string, obj: Record<string, number>) => {
    const tot = Object.values(obj || {}).reduce((a, b) => a + b, 0);
    return <div className="rx-ctl" key={nome}><b>{nome}</b><span className="rx-ctl-n">{tot}</span>
      <small className="mudo">{Object.entries(obj || {}).map(([k, v]) => `${v} ${(SIT[k] || k).toLowerCase()}`).join(" · ") || "nenhum"}</small></div>;
  };
  return (
    <div className="rx">
      <section className="card rx-cab">
        <div>
          <h2>{d.cenario.nome}</h2>
          <p className="sub">{dataBR(d.periodo.inicio)} a {dataBR(d.periodo.fim)} · referência {dataBR(d.periodo.referencia)}</p>
          <div className="rx-progresso" title={`${n1(d.periodo.decorrido_pct)}% do semestre decorrido`}>
            <span style={{ width: `${d.periodo.decorrido_pct || 0}%` }} /></div>
          <small className="mudo">{n1(d.periodo.decorrido_pct)}% do semestre decorrido</small>
          {filtros}
        </div>
        <div className="rel-botoes">
          <button className="btn btn-primario" disabled={!!baixando} onClick={() => ir("xlsx")}>{baixando === "xlsx" ? "Gerando…" : "⬇ Excel"}</button>
          <button className="btn" disabled={!!baixando} onClick={() => ir("pdf")}>{baixando === "pdf" ? "Gerando…" : "⬇ PDF"}</button>
          <button className="btn" onClick={r.recarregar}>Atualizar</button>
        </div>
      </section>

      <section className="card rx-destaques"><h3>Em resumo</h3><ul>{d.destaques.map((x: string, k: number) => <li key={k}>{x}</li>)}</ul></section>

      <section className="card">
        <h3>Entradas × saídas de turmas</h3>
        <div className="rx-tiles">
          <Tile rotulo="Em curso no semestre" valor={t.em_curso} detalhe={`${t.alunos_em_curso} alunos`} />
          <Tile rotulo="Entraram" valor={t.entraram} detalhe={`${t.alunos_entraram} alunos`} />
          <Tile rotulo="Saíram (terminam)" valor={t.sairam} detalhe={`${t.concluidas} concluídas · ${t.a_concluir} a concluir`} />
          <Tile rotulo="Seguem para o próximo" valor={t.continuam} />
          <Tile rotulo="Saldo" valor={`${t.saldo > 0 ? "+" : ""}${t.saldo}`} detalhe="entraram − saíram" />
          <Tile rotulo="Canceladas" valor={t.canceladas} tom={t.canceladas ? "erro" : undefined} />
        </div>
        <BarrasMes titulo="Turmas que entraram e saíram, por mês" meses={meses} series={[
          { chave: "e", rotulo: "Entraram", cor: "var(--rx-s1)", valor: (m) => m.entradas },
          { chave: "s", rotulo: "Saíram", cor: "var(--rx-s2)", valor: (m) => m.saidas }]} />
      </section>

      <section className="card">
        <h3>Produção: horas de aula</h3>
        <div className="rx-tiles">
          <Tile rotulo="Programadas" valor={`${n1(p.programado_h)} h`} detalhe={`${p.aulas} aulas`} />
          <Tile rotulo="Executadas" valor={`${n1(p.executado_h)} h`} detalhe={`${n1(p.execucao_pct)}% do programado`} tom="ok" />
          <Tile rotulo="A executar" valor={`${n1(p.a_executar_h)} h`} />
          <Tile rotulo="Canceladas" valor={`${n1(p.cancelado_h)} h`} tom={p.cancelado_h ? "alerta" : undefined} />
        </div>
        <BarrasMes titulo="Horas de aula por mês" unidade=" h" empilhado meses={meses} series={[
          { chave: "x", rotulo: "Executadas", cor: "var(--rx-s1)", valor: (m) => m.executado_h },
          { chave: "a", rotulo: "A executar", cor: "var(--rx-s3)", valor: (m) => m.a_exec },
          { chave: "c", rotulo: "Canceladas", cor: "var(--rx-s2)", valor: (m) => m.cancelado_h }]} />
        <p className="mudo"><small>Executada = aula marcada como realizada ou com data já passada e não cancelada.</small></p>
        {p.motivos_cancelamento.length > 0 && <><h4>Por que as aulas foram canceladas</h4>
          <BarrasH unidade=" h" cor="var(--rx-s2)" itens={p.motivos_cancelamento.slice(0, 8).map((m: any) => ({ rotulo: m.Motivo, valor: m.Horas }))} /></>}
      </section>

      <section className="card">
        <h3>O que não foi feito e por quê</h3>
        <div className="rx-tiles">
          <Tile rotulo="UCs com prazo no semestre" valor={c.ucs} detalhe={`${n1(c.total_h)} h de carga`} />
          <Tile rotulo="Carga coberta" valor={`${n1(c.cumprimento_pct)}%`} detalhe={`${n1(c.coberta_h)} h`} tom={(c.cumprimento_pct ?? 100) >= 95 ? "ok" : "alerta"} />
          <Tile rotulo="Falta" valor={`${n1(c.falta_h)} h`} detalhe={`${c.ucs_pendentes} UC(s) pendentes`} tom={c.falta_h ? "erro" : "ok"} />
        </div>
        <div className="rx-2">
          <div><h4>Causas</h4>
            <BarrasH cor="var(--rx-s2)" itens={c.causas.map((x: any) => ({ rotulo: x.Causa, valor: x.UCs, extra: x["O que fazer"] }))} />
            <ul className="rx-fazer">{c.causas.map((x: any) => <li key={x.causa}><b>{x.Causa}:</b> {x["O que fazer"]}</li>)}</ul></div>
          <div><h4>UCs pendentes</h4>
            <Lista linhas={d.nao_feito} colunas={["Turma", "UC", "Prazo", "Falta (h)", "Causa"]} vazio="Nenhuma UC pendente: toda a carga com prazo no semestre está coberta." /></div>
        </div>
      </section>

      <section className="card">
        <h3>Workflow de entradas</h3>
        <div className="rx-tiles">
          <Tile rotulo="Demandas no período" valor={w.demandas} />
          <Tile rotulo="Conversão" valor={w.conversao_pct === null ? "—" : `${n1(w.conversao_pct)}%`} detalhe="confirmadas ÷ decididas" />
          <Tile rotulo="Dias até confirmar" valor={w.dias_ate_confirmar ?? "—"} detalhe="média" />
          <Tile rotulo="Previsões em aberto" valor={w.em_aberto.length} detalhe={`${w.alunos_previstos} alunos`} />
        </div>
        <div className="rx-2">
          <div><h4>Funil</h4><BarrasH itens={etapas.map((e) => ({ rotulo: ETAPA[e], valor: w.por_etapa[e] || 0 }))} /></div>
          <div><h4>Em aberto</h4><Lista linhas={w.em_aberto} colunas={["Demanda", "Etapa", "Curso", "Início previsto", "Alunos"]} vazio="Nenhuma demanda em aberto." max={6} />
            <h4>Canceladas e motivo</h4><Lista linhas={w.canceladas} colunas={["Demanda", "Cliente", "Motivo"]} vazio="Nenhuma demanda cancelada." max={6} /></div>
        </div>
      </section>

      <section className="card">
        <h3>Controle da operação</h3>
        <div className="rx-ctls">
          <div className="rx-ctl"><b>Substituições de instrutor</b><span className="rx-ctl-n">{ctl.substituicoes}</span></div>
          <div className="rx-ctl"><b>Aulas canceladas</b><span className="rx-ctl-n">{ctl.aulas_canceladas}</span></div>
          <div className="rx-ctl"><b>Suspensões de aula</b><span className="rx-ctl-n">{ctl.suspensoes_de_aula}</span><small className="mudo">agenda das turmas</small></div>
          {grupoCtl("Solicitações dos instrutores", ctl.solicitacoes_instrutores)}
          {grupoCtl("Ações das turmas", ctl.acoes_turmas)}
          {grupoCtl("Pedidos de impressão", ctl.impressoes)}
          {grupoCtl("Agendamentos de ambiente", ctl.agendamentos)}
          {grupoCtl("Diárias", ctl.diarias)}
        </div>
        {d.recusas.length > 0 && <><h4>Recusas e cancelamentos (com motivo)</h4><Lista linhas={d.recusas} colunas={["Origem", "Tipo", "Motivo"]} vazio="" max={6} /></>}
      </section>

      <section className="card">
        <h3>Capacidade e cursos</h3>
        {cap && <div className="rx-tiles">
          <Tile rotulo="Ocupação dos ambientes" valor={`${n1(cap.ocupacao_ambientes_pct)}%`} />
          <Tile rotulo="Ocupação média dos instrutores" valor={`${n1(cap.ocupacao_instrutores_pct)}%`} />
          <Tile rotulo="Instrutores acima do teto" valor={cap.instrutores_criticos ?? 0} tom={cap.instrutores_criticos ? "alerta" : undefined} />
          {cap.por_turno.map((x: any) => <Tile key={x.Turno} rotulo={`Ambientes · ${x.Turno}`} valor={`${n1(x["Ocupação (%)"])}%`} />)}
        </div>}
        <h4>Por curso</h4>
        <Lista linhas={d.por_curso} colunas={["Curso", "Turmas", "Programado (h)", "Executado (h)", "Execução (%)", "Cancelado (h)", "Falta programar (h)"]} vazio="Sem aulas no período." max={15} />
      </section>
    </div>
  );
}
