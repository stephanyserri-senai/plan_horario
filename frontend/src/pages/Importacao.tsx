import { useState } from "react";
import { ImpactoCarga, ResumoCargasPrevia } from "../components/ImpactoCarga";
import { useSearchParams } from "react-router-dom";
import { api, baixar } from "../api";
import { Abas, Badge, Campo, Card, Erro, Modal, Pagina, Tabela, useCarregar } from "../components/ui";
import Exportar from "./Exportar";
import { useApp } from "../contexto";

const TIPOS: [string, string][] = [
  ["estrutura_curricular", "Cursos, matrizes e UCs (planilha única)"], ["ambientes", "Salas e laboratórios"],
  ["levantamento_instrutores", "Levantamento de instrutores (áreas, disponibilidade, UCs, certificações)"], ["turmas", "Turmas"],
  ["turma_ucs", "Turma × UC (datas e carga já realizada)"], ["aulas", "Aulas (grade)"],
  ["cursos", "Somente cursos"], ["matrizes", "Somente matrizes"], ["ucs", "Somente UCs"], ["instrutores", "Somente instrutores"],
  ["competencias", "Somente competências"], ["disponibilidade_instrutores", "Somente disponibilidade de instrutores"], ["unidades", "Dados complementares das unidades"],
];
const NOME_TIPO = Object.fromEntries(TIPOS);
const ACOES: Record<string, string> = { criar: "Novo", atualizar: "Atualizado", sem_alteracao: "Sem alteração", erro: "Com erro", ignorado: "Já cadastrado (pulado)" };
const SIGLAS: Record<string, string> = { uc: "UC", ucs: "UCs", ch: "CH", id: "ID", h: "(h)", pct: "(%)", nr: "NR" };
const CAMPOS: Record<string, string> = {
  codigo: "Código", nome: "Nome", matricula: "Matrícula", email: "E-mail", unidade: "Unidade", unidade_codigo: "Unidade", area: "Área",
  carga_horaria_contratual: "Carga contratual (h/semana)", limite_ch_letiva: "Limite de aulas por semana (h)", max_horas_dia: "Máximo de horas por dia",
  turnos: "Turnos de trabalho", dias: "Dias disponíveis", modalidade: "Modalidade", ucs_pleno: "UCs que ministra", ucs_supervisionado: "UCs sob supervisão",
  certificacoes: "Certificações", areas_competencia: "Formação e especialidades", turma_codigo: "Turma", uc_codigo: "UC", curso_codigo: "Curso",
  versao: "Versão da matriz", data_inicio: "Data de início", data_fim: "Data de término", data_limite: "Data-limite", ch_realizada: "CH já realizada",
  qtd_alunos: "Alunos", turno: "Turno", turno_codigo: "Turno", dias_possiveis: "Dias de aula", dias_ead: "Dias EAD (80-20)", num_grupos: "Grupos",
  oferta: "Público / versão do curso", curso_nome: "Nome do curso", uc_nome: "Nome da UC", tipo_curso: "Tipo de curso", carga_horaria_total: "Carga horária total",
};
/** Nome legível de um campo técnico ("carga_horaria_contratual" → "Carga contratual (h/semana)"). */
export function rotuloCampo(c: string) {
  if (CAMPOS[c]) return CAMPOS[c];
  const t = c.split("_").filter(Boolean).map((p) => SIGLAS[p] || p).join(" ");
  return t.charAt(0).toUpperCase() + t.slice(1);
}
const MODELOS: [string, string, string][] = [
  ["estrutura_curricular", "📚", "Cursos, matrizes e UCs"], ["ambientes", "🏫", "Salas e laboratórios"],
  ["levantamento_instrutores", "👩‍🏫", "Levantamento de instrutores"], ["turmas", "👥", "Turmas"],
];

export default function ImportarExportar() {
  const { pode } = useApp();
  const [sp, setSp] = useSearchParams();
  const podeImp = pode("importacao.executar"), podeExp = pode("exportacao.executar");
  const aba = sp.get("aba") || (podeImp ? "importar" : "exportar");
  return (
    <Pagina titulo="Importar e exportar" descricao="Traga dados por planilha ou baixe a grade, a ocupação e os cadastros prontos em Excel e PDF.">
      <Abas abas={[...(podeImp ? [{ id: "importar", rotulo: "⇪ Importar planilha" }] : []), ...(podeExp ? [{ id: "exportar", rotulo: "⬇ Exportar" }] : [])]}
        ativa={aba} mudar={(a) => setSp({ aba: a })} />
      {aba === "importar" && podeImp && <Importacao />}
      {aba === "exportar" && podeExp && <Exportar />}
    </Pagina>
  );
}

function Importacao() {
  const { cenarios, cenario, aviso, auth } = useApp();
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [sp] = useSearchParams();
  const [tipo, setTipo] = useState(sp.get("tipo") || "");
  const [cen, setCen] = useState<string>("");
  const [previa, setPrevia] = useState<any | null>(null);
  const [mapa, setMapa] = useState<Record<string, string | null>>({});
  const [erro, setErro] = useState<any>(null);
  const [rel, setRel] = useState<any | null>(null);
  const [filtroAcao, setFiltroAcao] = useState("");
  const [pendente, setPendente] = useState<any | null>(null);  // linhas com erro, abertas no pop-up para corrigir
  const [corrigindo, setCorrigindo] = useState(false);
  const hist = useCarregar<any[]>(() => api.get("/api/importacao"), []);
  const enviar = async () => {
    if (!arquivo) return;
    setErro(null); setRel(null);
    const f = new FormData();
    f.append("arquivo", arquivo);
    if (tipo) f.append("tipo", tipo);
    if (cen || cenario) f.append("cenario_id", cen || String(cenario?.id));
    try { const p = await api.upload("/api/importacao/previa", f); setPrevia(p); setMapa(p.mapeamento); setTipo(p.tipo); } catch (e) { setErro(e); }
  };
  const remapear = async (extra: any = {}) => {
    try { const p = await api.post(`/api/importacao/${previa.id}/remapear`, { mapeamento: mapa, tipo, planilha: previa.planilha, ...extra }); setPrevia(p); setMapa(p.mapeamento); } catch (e) { setErro(e); }
  };
  /** Importa o que está pronto; as linhas com erro voltam numa prévia só delas, aberta no pop-up para corrigir. */
  const confirmar = async () => {
    setErro(null);
    try {
      const r = await api.post(`/api/importacao/${previa.id}/confirmar`, { manter_erros: true });
      setRel(r); setPrevia(null); hist.recarregar();
      aviso(r.pendente ? `${r.criados + r.atualizados} linha(s) importada(s). Corrija as ${r.pendente.resumo.erro} com problema.` : "Importação gravada.", r.pendente ? "info" : "ok");
      if (r.pendente) { setPendente(r.pendente); setCorrigindo(true); }
    } catch (e) { setErro(e); }
  };
  const itens = (previa?.itens || []).filter((i: any) => i.acao !== "erro" && (!filtroAcao || i.acao === filtroAcao));
  const prontas = previa ? previa.itens.filter((i: any) => ["criar", "atualizar"].includes(i.acao)).length : 0;
  const comErro = previa?.resumo?.erro || 0;
  return (
    <>
      <ol className="passos">
        <li><span>1</span><div><b>Baixe o modelo</b><small>Cada modelo traz instruções, listas de opções e uma linha de exemplo.</small></div></li>
        <li><span>2</span><div><b>Preencha no Excel</b><small>Uma linha por registro; as colunas obrigatórias estão marcadas.</small></div></li>
        <li><span>3</span><div><b>Envie e confira</b><small>A prévia mostra o que será criado ou atualizado; nada é gravado sem a sua confirmação.</small></div></li>
      </ol>
      <section className="card">
        <h2>Modelos de planilha</h2>
        <div className="exp-grid">{MODELOS.map(([t, ic, r]) => (
          <div key={t} className="exp-cartao"><div className="exp-ico" aria-hidden="true">{ic}</div>
            <div className="exp-corpo"><b>{r}</b><div className="exp-acoes">
              <button className="btn" onClick={() => baixar(`/api/importacao/modelo/${t}`, `modelo_${t}.xlsx`)}>⬇ Baixar modelo</button></div></div></div>))}
        </div>
      </section>
      <Card titulo="1. Selecionar arquivo">
        <div className="form-grid">
          <Campo rotulo="Arquivo (.xlsx, .csv)" ajuda={auth ? `Tamanho máximo: ${auth.limite_upload_mb} MB` : undefined}><input type="file" accept=".xlsx,.xlsm,.csv,.txt" onChange={(e) => setArquivo(e.target.files?.[0] || null)} /></Campo>
          <Campo rotulo="Tipo de dados" ajuda="Vazio = identificar pelos cabeçalhos"><select value={tipo} onChange={(e) => setTipo(e.target.value)}><option value="">Detectar automaticamente</option>{TIPOS.map(([t, r]) => <option key={t} value={t}>{r}</option>)}</select></Campo>
          <Campo rotulo="Cenário de destino (aulas)" ajuda="Somente cenários em elaboração; horários publicados nunca são sobrescritos.">
            <select value={cen} onChange={(e) => setCen(e.target.value)}><option value="">Cenário atual</option>{cenarios.filter((c) => c.estado === "em_elaboracao").map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}</select></Campo>
        </div>
        <div className="acoes"><button className="btn btn-primario" disabled={!arquivo} onClick={enviar}>Gerar prévia</button>
          {tipo && <button className="btn" onClick={() => baixar(`/api/importacao/modelo/${tipo}`, `modelo_${tipo}.xlsx`)}>Baixar modelo: {NOME_TIPO[tipo] || tipo}</button>}</div>
        <Erro erro={erro} />
      </Card>
      {previa && <>
        {(() => {
          // os cabeçalhos são lidos sozinhos; o ajuste manual só aparece se faltar coluna obrigatória
          const faltam = Object.entries(previa.campos).filter(([c, info]: any) => info.obrigatorio && !mapa[c]).map(([c]) => rotuloCampo(c));
          return <>
            {previa.arquivo_ja_processado && <p className="aviso-inline"><Badge tipo="alerta">Arquivo já importado</Badge> Este arquivo (mesmo conteúdo) foi confirmado na importação #{previa.arquivo_ja_processado.importacao_id}. Registros existentes serão reconhecidos pela chave e não duplicados.</p>}
            {faltam.length > 0 && <Card titulo={`2. Colunas que faltam — ${NOME_TIPO[previa.tipo] || previa.tipo}`}>
              <p className="aviso-inline">Não encontrei na planilha: <b>{faltam.join(", ")}</b>. Use o modelo da planilha ou diga abaixo qual coluna corresponde a cada uma.</p>
              {previa.planilhas.length > 1 && <Campo rotulo="Aba da planilha"><select value={previa.planilha} onChange={(e) => remapear({ planilha: e.target.value })}>{previa.planilhas.map((p: string) => <option key={p}>{p}</option>)}</select></Campo>}
              <div className="form-grid">{Object.entries(previa.campos).filter(([c, info]: any) => info.obrigatorio && !mapa[c]).map(([campo, info]: any) => (
                <Campo key={campo} rotulo={rotuloCampo(campo)} obrigatorio={info.obrigatorio}><select value={mapa[campo] ?? ""} onChange={(e) => setMapa({ ...mapa, [campo]: e.target.value || null })}>
                  <option value="">(escolha a coluna)</option>{previa.cabecalhos.map((c: string) => <option key={c}>{c}</option>)}</select></Campo>))}</div>
              <button className="btn" onClick={() => remapear()}>Usar estas colunas e revalidar</button>
            </Card>}
          </>;
        })()}
        <Card titulo={`2. Prévia e validação — ${NOME_TIPO[previa.tipo] || previa.tipo}`}>
          <p>{Object.entries(previa.resumo).map(([k, v]) => <Badge key={k} tipo={k === "erro" ? "bloqueio" : k === "criar" ? "ok" : "info"}>{ACOES[k] || rotuloCampo(k)}: {String(v)}</Badge>)}</p>
          {previa.tipo === "estrutura_curricular" && <label className="check"><input type="checkbox" checked={!!previa.opcoes?.so_novos}
            onChange={(e) => remapear({ opcoes: { ...(previa.opcoes || {}), so_novos: e.target.checked } })} /> Pular cursos já cadastrados (mesma sigla ou mesmo nome) — só entram os cursos novos</label>}
          {previa.cargas && <ResumoCargasPrevia previa={previa} redefinir={(opcoes) => remapear({ opcoes })} />}
          {comErro > 0 && <div className="imp-erros-aviso">
            <div><b>{comErro} linha(s) com problema</b><small>Elas não entram agora. Ao importar, as {prontas} pronta(s) são gravadas e as com problema abrem numa janela para você corrigir ou completar.</small></div>
            <button className="btn" onClick={() => { setPendente(previa); setCorrigindo(true); }}>Corrigir antes</button>
          </div>}
          <select aria-label="Filtrar ação" value={filtroAcao} onChange={(e) => setFiltroAcao(e.target.value)}><option value="">Todas as linhas prontas</option>{["criar", "atualizar", "sem_alteracao", "ignorado"].map((a) => <option key={a} value={a}>{ACOES[a]}</option>)}</select>
          <Tabela colunas={[{ chave: "linha", rotulo: "Linha" }, { chave: "acao", rotulo: "Ação", render: (i: any) => <Badge tipo={i.acao === "erro" ? "bloqueio" : i.acao === "criar" ? "ok" : "info"}>{ACOES[i.acao] || i.acao}</Badge> },
            { chave: "valores", rotulo: "Valores", render: (i: any) => <small>{Object.entries(i.valores).filter(([, v]) => v != null).map(([k, v]) => `${rotuloCampo(k)}: ${v}`).join(" · ")}</small> },
            { chave: "avisos", rotulo: "Avisos", render: (i: any) => <small>{i.avisos.join("; ")}</small> }]} linhas={itens.slice(0, 500)} chave={(i) => i.linha} />
          <div className="acoes"><button className="btn btn-primario" disabled={!prontas && !comErro} onClick={confirmar}>
            {comErro ? `Importar ${prontas} pronta(s) e corrigir ${comErro}` : "Confirmar importação"}</button>
            <button className="btn" onClick={async () => { await api.post(`/api/importacao/${previa.id}/descartar`); setPrevia(null); hist.recarregar(); }}>Descartar</button></div>
        </Card>
      </>}
      {pendente && <CorrigirErros previa={pendente} aberto={corrigindo} fechar={() => setCorrigindo(false)}
        aoRevalidar={(p) => { setPendente(p); if (previa && p.id === previa.id) setPrevia(p); }}
        aoImportar={(r) => { setRel(r); hist.recarregar(); setPrevia(null); setPendente(r.pendente); if (!r.pendente) setCorrigindo(false); }} />}
      {pendente && !corrigindo && !previa && pendente.resumo?.erro > 0 && <p className="aviso-inline"><Badge tipo="alerta">{pendente.resumo.erro} linha(s) aguardando correção</Badge>{" "}
        <button className="btn-link" onClick={() => setCorrigindo(true)}>Abrir correção</button>{" "}
        <button className="btn-link" onClick={async () => { await api.post(`/api/importacao/${pendente.id}/descartar`); setPendente(null); hist.recarregar(); }}>Deixar de fora</button></p>}
      {rel && <Card titulo="Resultado"><p>Criados: {rel.criados} · Atualizados: {rel.atualizados} · Sem alteração: {rel.sem_alteracao} · Ignorados por erro: {rel.ignorados_por_erro}{rel.ignorados_ja_cadastrados ? ` · Cursos já cadastrados (pulados): ${rel.ignorados_ja_cadastrados} linha(s)` : ""}</p>
        {rel.matrizes !== undefined && <><h3>Impacto nas aulas já programadas</h3><ImpactoCarga /></>}
        {rel.aulas_bloqueadas?.length > 0 && <><h3>Aulas bloqueadas pela validação</h3><ul>{rel.aulas_bloqueadas.map((b: any, i: number) => <li key={i}>Linha {b.linha}: {b.motivo} {(b.ocorrencias || []).map((o: any) => o.descricao).join("; ")}</li>)}</ul></>}</Card>}
      <Card titulo="Histórico de importações">
        <Tabela colunas={[{ chave: "id", rotulo: "#" }, { chave: "arquivo", rotulo: "Arquivo" }, { chave: "tipo", rotulo: "Tipo", render: (i: any) => NOME_TIPO[i.tipo] || i.tipo }, { chave: "status", rotulo: "Situação" },
          { chave: "criado_em", rotulo: "Enviado", render: (i: any) => new Date(i.criado_em).toLocaleString("pt-BR") }, { chave: "hash", rotulo: "SHA-256", render: (i: any) => <code>{i.hash.slice(0, 12)}…</code> },
          { chave: "r", rotulo: "Relatório", render: (i: any) => <>{["xlsx", "pdf"].map((f) => <button key={f} className="btn-link" onClick={() => baixar(`/api/importacao/${i.id}/relatorio?formato=${f}`, `importacao_${i.id}.${f}`)}>{f === "xlsx" ? "Excel" : "PDF"}</button>)}</> }]}
          linhas={hist.dados || []} />
      </Card>
    </>
  );
}

/** Pop-up de correção: só as linhas com erro, cada uma com o que está errado e os campos para corrigir ou completar.
 * "Revalidar" confere as correções com as mesmas regras do arquivo; "Importar" grava as que ficaram certas
 * (as que ainda têm problema continuam aqui). */
function CorrigirErros({ previa, aberto, fechar, aoRevalidar, aoImportar }: {
  previa: any; aberto: boolean; fechar: () => void; aoRevalidar: (p: any) => void; aoImportar: (r: any) => void;
}) {
  const { aviso } = useApp();
  const [edit, setEdit] = useState<Record<number, Record<string, string>>>({});
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<any>(null);
  const linhas: any[] = previa.itens.filter((i: any) => i.acao === "erro");
  const corrigidas: any[] = previa.itens.filter((i: any) => i.corrigida && ["criar", "atualizar"].includes(i.acao));
  const campos = Object.entries(previa.campos) as [string, any][];
  const sug: Record<string, string[][]> = previa.sugestoes || {};
  /** Opções do campo na linha; versão da matriz e público mostram só os do curso da linha (sem repetir). */
  const opcoesDe = (i: any, c: string) => {
    const l = sug[c];
    if (!l || !["versao", "oferta"].includes(c) || !l.some((x) => x.length > 2)) return l;
    const curso = String(valor(i, "curso_codigo")).trim().toUpperCase();
    const vistos = new Set<string>();
    return l.filter(([v, , cur, pub]) => { const k = `${v}§${pub ?? ""}`; return cur?.toUpperCase() === curso && !vistos.has(k) && !!vistos.add(k); });
  };
  const valor = (i: any, c: string) => edit[i.linha]?.[c] ?? i.brutos?.[c] ?? "";
  const [iguais, setIguais] = useState(true);
  /** Corrige o campo; com "aplicar às iguais", vale também para as outras linhas com o mesmo valor original nesse campo. */
  const mudar = (n: number, c: string, v: string, junto: Record<string, string> = {}) => {
    const orig = linhas.find((i) => i.linha === n)?.brutos?.[c] ?? "";
    const curso = String(valor(linhas.find((i) => i.linha === n), "curso_codigo")).toUpperCase();
    // versão/público só valem para as linhas do mesmo curso
    const mesmo = (i: any) => !["versao", "oferta"].includes(c) || String(valor(i, "curso_codigo")).toUpperCase() === curso;
    const alvo = iguais ? linhas.filter((i) => i.linha === n || ((i.brutos?.[c] ?? "") === orig && edit[i.linha]?.[c] === undefined && mesmo(i))) : linhas.filter((i) => i.linha === n);
    const novo = { ...edit };
    alvo.forEach((i) => { novo[i.linha] = { ...(novo[i.linha] || {}), [c]: v, ...junto }; });
    setEdit(novo);
  };
  const sem = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  /** Campo citado no erro (pelo nome, pelo rótulo ou pelo valor): aparece destacado e primeiro. */
  const citado = (i: any, c: string) => {
    const txt = sem(i.erros.join(" "));
    const b = sem(String(i.brutos?.[c] ?? ""));
    return txt.includes(sem(rotuloCampo(c))) || txt.includes(c.replace(/_codigo$/, "")) || (b.length > 1 && txt.includes(b))
      || (previa.campos[c]?.obrigatorio && !String(valor(i, c)).trim());
  };
  const revalidar = async () => {
    setErro(null); setOcupado(true);
    try {
      const antes = previa.opcoes?.correcoes || {};
      const correcoes: Record<string, any> = { ...antes };
      Object.entries(edit).forEach(([n, cs]) => { correcoes[n] = { ...(antes[n] || {}), ...cs }; });
      const p = await api.post(`/api/importacao/${previa.id}/remapear`, { mapeamento: previa.mapeamento, tipo: previa.tipo, planilha: previa.planilha,
        opcoes: { ...(previa.opcoes || {}), correcoes } });
      setEdit({}); aoRevalidar(p);
      const ok = p.itens.filter((i: any) => i.corrigida && i.acao !== "erro").length;
      aviso(p.resumo.erro ? `${ok} linha(s) corrigida(s); ${p.resumo.erro} ainda com problema.` : "Tudo certo: pode importar.", p.resumo.erro ? "info" : "ok");
    } catch (e) { setErro(e); } finally { setOcupado(false); }
  };
  const importar = async () => {
    setErro(null); setOcupado(true);
    try { const r = await api.post(`/api/importacao/${previa.id}/confirmar`, { manter_erros: true }); setEdit({}); aoImportar(r);
      aviso(`${r.criados + r.atualizados} linha(s) importada(s).${r.pendente ? ` ${r.pendente.resumo.erro} continuam para corrigir.` : ""}`, "ok");
    } catch (e) { setErro(e); } finally { setOcupado(false); }
  };
  const alterou = Object.keys(edit).length > 0;
  return (
    <Modal titulo={`Corrigir ${linhas.length} linha(s) — ${NOME_TIPO[previa.tipo] || previa.tipo}`} aberto={aberto} fechar={fechar} largo>
      <p className="sub">Preencha ou corrija os campos destacados e clique em <b>Revalidar</b>. As regras são as mesmas da planilha.
        {corrigidas.length > 0 && <> <b>{corrigidas.length}</b> linha(s) já corrigida(s) e prontas para importar.</>}</p>
      <label className="check"><input type="checkbox" checked={iguais} onChange={(e) => setIguais(e.target.checked)} /> Aplicar a correção a todas as linhas com o mesmo valor (ex.: o mesmo curso)</label>
      {linhas.length === 0 && <p className="aviso-inline"><Badge tipo="ok">Nenhuma linha com problema</Badge></p>}
      <div className="imp-corrigir">
        {linhas.map((i) => {
          const ordem = [...campos].sort(([a], [b]) => Number(citado(i, b)) - Number(citado(i, a)));
          const ident = ["codigo", "nome", "curso_codigo", "turma_codigo", "uc_codigo", "matricula", "uc_nome", "curso_nome"].map((c) => i.brutos?.[c]).filter(Boolean).slice(0, 3).join(" · ");
          return <div key={i.linha} className="imp-linha">
            <div className="imp-linha-cab"><b>Linha {i.linha}</b> <span>{ident}</span></div>
            <ul className="imp-linha-erros">{i.erros.map((e: string, k: number) => <li key={k}>{e}</li>)}</ul>
            <div className="imp-campos">{ordem.map(([c, info]) => {
              const dest = citado(i, c);
              const lista = opcoesDe(i, c);
              return <label key={c} className={dest ? "imp-campo destaque" : "imp-campo"}>
                <span>{rotuloCampo(c)}{info.obrigatorio ? " *" : ""}</span>
                {c === "versao" && lista ? (() => {
                  // versão + público juntos: escolher a versão preenche o público dela
                  const v = String(valor(i, "versao")), pub = String(valor(i, "oferta")).trim().toUpperCase();
                  const atual = lista.find(([x, , , p]) => x === v && (p ?? "") === pub) || lista.find(([x]) => x === v);
                  return <select value={atual ? `${atual[0]}§${atual[3] ?? ""}` : v ? "?" : ""}
                    onChange={(e) => { const [nv, np] = e.target.value.split("§"); mudar(i.linha, "versao", nv, nv ? { oferta: np ?? "" } : {}); }}>
                    <option value="">— versão vigente do público</option>
                    {!atual && v && <option value="?" disabled>{v} (não encontrada neste curso)</option>}
                    {lista.map(([x, r, , p]) => <option key={`${x}§${p}`} value={`${x}§${p ?? ""}`}>{r}</option>)}</select>;
                })() : lista ? <select value={valor(i, c)} onChange={(e) => mudar(i.linha, c, e.target.value)}>
                  <option value="">—</option>
                  {!lista.some(([v]) => v === valor(i, c)) && valor(i, c) && <option value={valor(i, c)}>{valor(i, c)} (não encontrado)</option>}
                  {lista.map(([v, r]) => <option key={v} value={v}>{r}</option>)}</select>
                  : <input value={valor(i, c)} placeholder={info.tipo === "date" ? "dd/mm/aaaa" : ""} onChange={(e) => mudar(i.linha, c, e.target.value)} />}
              </label>;
            })}</div>
          </div>;
        })}
      </div>
      <Erro erro={erro} />
      <div className="rodape-modal">
        <button className="btn" onClick={fechar}>Fechar</button>
        <button className="btn" disabled={!alterou || ocupado} onClick={revalidar}>Revalidar</button>
        <button className="btn btn-primario" disabled={alterou || ocupado || (!corrigidas.length && previa.itens.every((i: any) => i.acao === "erro"))} onClick={importar}
          title={alterou ? "Revalide as correções antes de importar" : ""}>Importar as que estão certas</button>
      </div>
    </Modal>
  );
}
