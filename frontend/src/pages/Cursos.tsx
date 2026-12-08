import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api, dataBR } from "../api";
import { Badge, Erro, Modal, useCarregar } from "../components/ui";
import { useApp } from "../contexto";
import { invalidarOpcoes } from "../hooks";
import { Formulario, useMeta, type EntMeta } from "./Cadastro";
import { EpisDoCurso } from "../components/Epis";

const SITUACAO: Record<string, string> = { vigente: "ok", rascunho: "alerta", encerrada: "neutro" };
const aulas = (ch: number, min: number) => Math.ceil((ch * 60) / min - 1e-9);

/** Formulário de um cadastro sem os campos que a navegação já define (ex.: a UC já está dentro da versão). */
function semCampos(meta: EntMeta | undefined, fixos: string[]): EntMeta | undefined {
  return meta && { ...meta, campos: meta.campos.filter((c) => !fixos.includes(c.nome)) };
}

type Edicao = { ent: "cursos" | "matrizes" | "ucs"; valores: any; fixos: string[]; titulo: string; copiarDe?: number };

/** Cursos, matrizes e UCs por área: área → curso → versão (por público: PAGANTE, SEDU, SESI, EMP, QGR…) → UCs, com classificação e carga horária. */
export default function EstruturaCurricular({ visao = "estrutura" }: { visao?: string }) {
  const { pode, aviso } = useApp();
  const metas = useMeta();
  // navegação: áreas → cursos da área → curso (versões e UCs); fica no endereço (?area=…&curso=…) para voltar e compartilhar
  const [sp, setSp] = useSearchParams();
  const area = sp.get("area") || "";
  const cursoId = sp.get("curso") ? Number(sp.get("curso")) : null;
  const ir = (a: string | number | null, c: number | null, v: number | null = null) => {
    const n = new URLSearchParams(sp);
    if (a) n.set("area", String(a)); else n.delete("area");
    if (c) n.set("curso", String(c)); else n.delete("curso");
    if (v) n.set("versao", String(v)); else n.delete("versao");
    if (visao !== "estrutura") n.set("aba", "estrutura");  // das listas: abre o item na navegação
    setSp(n);
    setVersaoId(v);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const [busca, setBusca] = useState("");
  const [versaoId, setVersaoId] = useState<number | null>(null);
  const [edicao, setEdicao] = useState<Edicao | null>(null);
  const [erro, setErro] = useState<any>(null);
  const [rev, setRev] = useState(0);  // recarrega as listas depois de salvar
  const arv = useCarregar<any[]>(() => api.get("/api/estrutura-curricular"), []);
  const editavel = pode("cadastros.editar");
  const [apagando, setApagando] = useState<any>(null);

  const areas = arv.dados || [];
  const todosCursos = useMemo(() => areas.flatMap((a: any) => a.cursos.map((c: any) => ({ ...c, area: a }))), [areas]);
  const cursos = todosCursos.filter((c: any) => !busca || `${c.codigo} ${c.nome}`.toLowerCase().includes(busca.toLowerCase()));
  const curso = todosCursos.find((c: any) => c.id === cursoId) || null;
  const areaAtual = areas.find((a: any) => String(a.id) === area) || curso?.area || null;
  const versao = curso?.versoes.find((v: any) => v.id === versaoId) || null;
  // ao trocar de curso, abre a versão vigente (ou a primeira)
  useEffect(() => {
    const pedida = Number(sp.get("versao")) || null;
    if (curso && !versao) setVersaoId((curso.versoes.find((v: any) => v.id === pedida) || curso.versoes.find((v: any) => v.situacao === "vigente") || curso.versoes[0])?.id ?? null);
  }, [curso?.id, curso?.versoes.length]);
  const ucs = useCarregar<any>(() => versaoId ? api.get(`/api/estrutura-curricular/versoes/${versaoId}`) : Promise.resolve(null), [versaoId]);

  // a versão (e o curso) de uma UC: define se a lista está fixa e se o curso prevê EAD
  const versaoDe = (mid: number) => {
    for (const c of todosCursos) { const v = c.versoes.find((x: any) => x.id === mid); if (v) return { c, v }; }
    return null;
  };
  const fixosUC = (mid: number) => {
    const x = versaoDe(mid);
    const f = ["matriz_id"];
    if (!x?.c.preve_ead) f.push("modalidade");
    if (x && x.v.situacao !== "rascunho") f.push(...CAMPOS_LISTA_UC);
    return f;
  };
  const abrirUC = async (u?: any) => {
    setErro(null);
    const mid = u ? u.matriz_id ?? versaoId : versaoId;
    const valores = u ? await api.get(`/api/cadastros/ucs/${u.id}`)
      : { __novo: true, matriz_id: versaoId, categoria: "tecnica", modalidade: "presencial", encontros_semanais: 2, sequencia: (ucs.dados?.ucs.length || 0) + 1 };
    const vx = versaoDe(valores.matriz_id ?? mid);
    const fechada = !!vx && vx.v.situacao !== "rascunho";
    setEdicao({ ent: "ucs", valores, fixos: fixosUC(valores.matriz_id ?? mid),
      titulo: u ? `Editar UC — ${u.codigo}${fechada ? " (versão cadastrada: nome, carga e modalidade fixos)" : ""}` : `Nova UC — ${curso.codigo} ${rotVersao(versao)}` });
  };
  // conclui o cadastro da versão: a lista de UCs fica fixa (mudanças só numa nova versão)
  const concluirVersao = async (v: any) => {
    if (!confirm(`Concluir o cadastro da versão ${v.versao}${v.tipo_oferta ? ` (${v.tipo_oferta})` : ""}? Depois disso a lista de UCs, com nome, carga horária e modalidade, `
      + "fica fixa; para mudar será preciso criar uma nova versão.")) return;
    try {
      const atual = await api.get(`/api/cadastros/matrizes/${v.id}`);
      await api.put(`/api/cadastros/matrizes/${v.id}`, { ...atual, situacao: "vigente" });
      invalidarOpcoes("matrizes"); aviso("Versão cadastrada: a lista de UCs está fixa.");
      arv.recarregar(); ucs.recarregar(); setRev((x) => x + 1);
    } catch (e: any) { aviso(e.message, "erro"); }
  };
  const salvar = async () => {
    if (!edicao) return;
    setErro(null);
    const { __novo, ...corpo } = edicao.valores;
    try {
      let r: any;
      if (edicao.copiarDe) r = await api.post(`/api/cadastros/matrizes/${edicao.copiarDe}/nova_versao`, corpo);
      else if (__novo) r = await api.post(`/api/cadastros/${edicao.ent}`, corpo);
      else r = await api.put(`/api/cadastros/${edicao.ent}/${corpo.id}`, corpo);
      invalidarOpcoes(edicao.ent);
      aviso(edicao.copiarDe ? "Nova versão criada com as UCs copiadas." : "Registro salvo.");
      if (edicao.ent === "cursos" && __novo) ir(r.area_id || area, r.id);
      if (edicao.ent === "matrizes") setVersaoId(r.id);
      setEdicao(null);
      arv.recarregar();
      ucs.recarregar();
      setRev((x) => x + 1);
    } catch (e) { setErro(e); }
  };
  const inativarUC = async (u: any) => {
    if (!confirm(`Retirar a UC ${u.codigo} desta versão? Ela deixa de ser oferecida às turmas novas (o histórico fica guardado).`)) return;
    try { await api.post(`/api/cadastros/ucs/${u.id}/inativar`, { motivo: "Retirada da versão da matriz" }); invalidarOpcoes("ucs"); ucs.recarregar(); arv.recarregar(); }
    catch (e: any) { aviso(e.message, "erro"); }
  };
  const meta = metas.find((m) => m.chave === edicao?.ent);

  const novoCurso = () => { setErro(null); setEdicao({ ent: "cursos", fixos: [], titulo: "Novo curso",
    valores: { __novo: true, area_id: areaAtual ? areaAtual.id : "", modalidade: "presencial" } }); };
  const totalUcs = ucs.dados?.ucs.reduce((t: number, u: any) => t + u.carga_horaria_total, 0) || 0;
  const modal = (
    <Modal titulo={edicao?.titulo || ""} aberto={!!edicao} fechar={() => setEdicao(null)} largo>
      {edicao && meta && <>
        <Formulario meta={semCampos(meta, edicao.fixos)!} valores={edicao.valores} setValores={(v) => setEdicao({ ...edicao, valores: v })} />
        <Erro erro={erro} />
        <div className="rodape-modal"><button className="btn" onClick={() => setEdicao(null)}>Cancelar</button><button className="btn btn-primario" onClick={salvar}>Salvar</button></div>
      </>}
    </Modal>
  );
  const editarCurso = async (c: any) => { setErro(null); setEdicao({ ent: "cursos", fixos: [], titulo: `Editar curso — ${c.codigo}`, valores: await api.get(`/api/cadastros/cursos/${c.id}`) }); };
  const editarVersao = async (v: any) => { setErro(null); setEdicao({ ent: "matrizes", fixos: ["curso_id", "matriz_origem_id"], titulo: `Versão ${v.versao}`, valores: await api.get(`/api/cadastros/matrizes/${v.id}`) }); };
  // nova UC numa versão vista na lista (fora da navegação do curso)
  const novaUC = (v: any) => { setErro(null); setEdicao({ ent: "ucs", fixos: fixosUC(v.id), titulo: `Nova UC — ${v.curso.codigo} ${rotVersao(v)}`,
    valores: { __novo: true, matriz_id: v.id, categoria: "tecnica", modalidade: "presencial", encontros_semanais: 2, sequencia: (v.ucs || 0) + 1 } }); };
  const listas: PropsLista = { areas, cursos: todosCursos, abrir: ir, editarCurso, editarVersao, editarUC: abrirUC, novaUC, novoCurso, concluirVersao, editavel, rev,
    mudou: () => { arv.recarregar(); setRev((x) => x + 1); }, filtroCurso: curso, areaSel: area,
    limparFiltro: () => { const n = new URLSearchParams(sp); n.delete("curso"); n.delete("versao"); n.delete("area"); setSp(n); } };
  if (visao !== "estrutura") return (
    <div className="cur">
      {arv.carregando && !arv.dados && <p role="status">Carregando…</p>}
      {arv.erro && <div className="erro-box">{arv.erro}</div>}
      {arv.dados && <FiltroAtivo curso={curso} area={area} areas={areas} limpar={listas.limparFiltro} />}
      {arv.dados && visao === "cursos" && <ListaCursos key={`${cursoId}-${area}`} {...listas} />}
      {arv.dados && visao === "matrizes" && <ListaVersoes key={`${cursoId}-${area}`} {...listas} />}
      {arv.dados && curso && <InstrutoresDoCurso cursoId={curso.id} matrizId={versao?.id ?? null} />}
      {arv.dados && !curso && areaAtual && <InstrutoresDoCurso areaId={areaAtual.id} />}
      {modal}
    </div>
  );
  return (
    <div className="cur">
      <nav className="cur-trilha" aria-label="Caminho">
        <button className={!areaAtual && !curso ? "atual" : ""} onClick={() => ir(null, null)}>📚 Todas as áreas</button>
        {areaAtual && <><span aria-hidden="true">›</span><button className={!curso ? "atual" : ""} onClick={() => ir(areaAtual.id, null)}>{icone(areaAtual.nome)} {nomeArea(areaAtual.nome)}</button></>}
        {curso && <><span aria-hidden="true">›</span><span className="atual">{curso.codigo} – {curso.nome}</span></>}
        <span className="cur-trilha-acoes">
          <input type="search" placeholder="🔎 Buscar curso ou sigla em todas as áreas" aria-label="Buscar curso" value={busca} onChange={(e) => setBusca(e.target.value)} />
          {editavel && <button className="btn btn-primario" onClick={novoCurso}>+ Novo curso</button>}
        </span>
      </nav>
      {arv.carregando && !arv.dados && <p role="status">Carregando…</p>}
      {arv.erro && <div className="erro-box">{arv.erro}</div>}

      {busca && <div className="cur-grade">
        {cursos.map((c: any) => <CartaoCurso key={c.id} c={c} abrir={(v) => { setBusca(""); ir(c.area.id, c.id, v ?? null); }} mostrarArea
          apagar={editavel ? (v) => setApagando({ curso: c, versao: v }) : undefined} />)}
        {!cursos.length && <div className="cur-vazio">Nenhum curso com “{busca}”.</div>}
      </div>}

      {!busca && !areaAtual && !curso && arv.dados && <>
        <p className="sub">Escolha a área para ver os cursos; no curso ficam as versões (mesma sigla, um currículo por público — ex.: PAGANTE, SEDU, SESI, EMP, QGR) e as UCs.</p>
        <div className="cur-grade">
          {areas.map((a: any) => {
            const turmas = a.cursos.reduce((t: number, c: any) => t + c.turmas_ativas.length, 0);
            const ucsA = a.cursos.reduce((t: number, c: any) => t + (c.versoes[0]?.ucs || 0), 0);
            return (
              <button key={a.id} className="cur-area" onClick={() => ir(a.id, null)}>
                <span className="cur-icone" aria-hidden="true">{icone(a.nome)}</span>
                <span className="cur-area-nome"><b>{nomeArea(a.nome)}</b><small className="mudo">{a.unidade}</small></span>
                <span className="cur-nums">
                  <span><b>{a.cursos.length}</b><small>curso(s)</small></span>
                  <span><b>{turmas}</b><small>turma(s) ativa(s)</small></span>
                  <span><b>{a.instrutores}</b><small>instrutor(es)</small></span>
                </span>
                <span className="cur-siglas">{a.cursos.slice(0, 6).map((c: any) => <span key={c.id} className="cur-sigla">{c.codigo}</span>)}
                  {!a.cursos.length && <small className="mudo">sem cursos ainda</small>}{ucsA > 0 && <small className="mudo">{ucsA} UCs</small>}</span>
              </button>
            );
          })}
        </div>
      </>}

      {!busca && areaAtual && !curso && <>
        <div className="cur-cab-area">
          <span className="cur-icone grande" aria-hidden="true">{icone(areaAtual.nome)}</span>
          <div><h3>{nomeArea(areaAtual.nome)}</h3><small className="mudo">{areaAtual.unidade} · {areaAtual.cursos.length} curso(s) · {areaAtual.instrutores} instrutor(es) na área</small></div>
        </div>
        <div className="cur-grade">
          {areaAtual.cursos.map((c: any) => <CartaoCurso key={c.id} c={c} abrir={(v) => ir(areaAtual.id, c.id, v ?? null)}
            apagar={editavel ? (v) => setApagando({ curso: c, versao: v }) : undefined} />)}
          {editavel && <button className="cur-curso cur-novo" onClick={novoCurso}><span className="cur-icone">＋</span><b>Novo curso em {nomeArea(areaAtual.nome)}</b>
            <small className="mudo">Depois crie a matriz e cadastre as UCs aqui mesmo.</small></button>}
          {!areaAtual.cursos.length && !editavel && <div className="cur-vazio">Nenhum curso nesta área.</div>}
        </div>
        <InstrutoresDoCurso areaId={areaAtual.id} />
      </>}

      {!busca && curso && <section className="cur-detalhe">
        <div className="cur-cab">
          <span className="cur-sigla grande">{curso.codigo}</span>
          <div className="cur-cab-txt">
            <h3>{curso.nome}</h3>
            <small className="mudo">{[curso.tipo, curso.modalidade].filter(Boolean).join(" · ")}</small>
          </div>
          <div className="cur-nums">
            <span><b>{curso.carga_horaria_total || "—"}</b><small>h no curso</small></span>
            <span><b>{curso.versoes.length}</b><small>versão(ões)</small></span>
            <span><b>{curso.turmas_ativas.length}</b><small>turma(s) ativa(s)</small></span>
            <span><b>{curso.dispensa_epi ? "—" : curso.epis}</b><small>{curso.dispensa_epi ? "não usa EPI" : "EPI(s)"}</small></span>
          </div>
          {editavel && <button className="btn" onClick={async () => { setErro(null); setEdicao({ ent: "cursos", fixos: [], titulo: `Editar curso — ${curso.codigo}`, valores: await api.get(`/api/cadastros/cursos/${curso.id}`) }); }}>Editar curso</button>}
        </div>
        {curso.turmas_ativas.length > 0 && <div className="cur-turmas"><small className="mudo">Turmas em andamento:</small>
          {curso.turmas_ativas.map((t: string) => <span key={t} className="chip-area">{t}</span>)}</div>}

        <h4 className="cur-sec">Versões da matriz <small className="mudo">— mesma sigla, uma versão por público quando o currículo muda (ex.: PAGANTE, SEDU, SESI, EMP, QGR)</small></h4>
        <div className="versoes" role="tablist" aria-label="Versões da matriz">
          {curso.versoes.map((v: any) => (
            <button key={v.id} role="tab" aria-selected={v.id === versaoId} className={`versao ${v.id === versaoId ? "ativa" : ""}`} onClick={() => setVersaoId(v.id)}>
              <b>{v.tipo_oferta || "Todos os públicos"}</b> <span>versão {v.versao}</span> {v.etiqueta && <span className="tag-ppc" title="Versão do PPC em uso">{v.etiqueta}</span>}
              <small><Badge tipo={SITUACAO[v.situacao] || "info"}>{v.situacao}</Badge> {v.ucs} UC(s) · {v.ch_total} h{v.ch_ead ? ` (EaD ${v.ch_ead} h · presencial ${v.ch_presencial} h)` : ""}{v.divisao_a_confirmar ? ` · ⚠ ${v.divisao_a_confirmar} a confirmar` : ""}{v.turmas ? ` · ${v.turmas} turma(s)` : ""}</small>
            </button>))}
          {editavel && <button className="versao versao-nova" onClick={() => { setErro(null); setEdicao(versao
            ? { ent: "matrizes", fixos: ["curso_id", "matriz_origem_id", "situacao"], titulo: `Nova versão de ${curso.codigo} (copia as UCs da ${rotVersao(versao)})`, copiarDe: versao.id,
                valores: { __novo: true, versao: "", tipo_oferta: "", vigencia_inicio: "" } }
            : { ent: "matrizes", fixos: ["curso_id", "matriz_origem_id", "situacao"], titulo: `Matriz de ${curso.codigo}`,
                valores: { __novo: true, curso_id: curso.id, versao: String(new Date().getFullYear()), situacao: "rascunho" } }); }}>
            + {versao ? "Nova versão" : "Criar a matriz"}
            <small>{versao ? "copia as UCs da versão aberta; ex.: uma para PAGANTE e outra para SEDU" : "depois cadastre as UCs e conclua o cadastro"}</small>
          </button>}
        </div>

        {!versao && curso.versoes.length === 0 && <div className="cur-vazio">Este curso ainda não tem matriz. Crie a matriz e cadastre as UCs aqui mesmo.</div>}
        {versao && <>
          <div className="cursos-barra">
            <span className="sub">{versao.tipo_oferta ? `Versão do público ${versao.tipo_oferta}: as turmas desse público usam este currículo.` : "Vale para todos os públicos sem versão própria."}
              {versao.vigencia_inicio ? ` Vigente desde ${dataBR(versao.vigencia_inicio)}.` : ""}
              {ucs.dados?.em_uso_por_turmas ? ` Usada por ${ucs.dados.em_uso_por_turmas} turma(s).` : ""}</span>
            <span className="acoes-linha">
              {editavel && <button className="btn-link" onClick={async () => { setErro(null); setEdicao({ ent: "matrizes", fixos: ["curso_id", "matriz_origem_id"], titulo: `Versão ${versao.versao}`, valores: await api.get(`/api/cadastros/matrizes/${versao.id}`) }); }}>Editar versão</button>}
              {editavel && versao.situacao === "rascunho" && <button className="btn btn-primario" onClick={() => abrirUC()}>+ Nova UC</button>}
            </span>
          </div>
          <AvisoVersao v={versao} editavel={editavel} concluir={() => concluirVersao(versao)} />
          {ucs.erro && <div className="erro-box">{ucs.erro}</div>}
          {ucs.dados && <div className="ucs-resumo">
            <span><b>{ucs.dados.ucs.length}</b> UC(s)</span><span><b>{totalUcs}</b> h no total</span>
            <span><b>{ucs.dados.ucs.filter((u: any) => u.categoria !== "transversal").length}</b> técnica(s)</span>
            <span><b>{ucs.dados.ucs.filter((u: any) => u.categoria === "transversal").length}</b> transversal(is)</span>
            <span><b>{ucs.dados.ucs.filter((u: any) => u.certificacao_exigida).length}</b> exigem certificação</span>
            {curso.preve_ead && <span><b>{ucs.dados.ucs.filter((u: any) => u.modalidade === "ead").length}</b> EAD</span>}
          </div>}
          <ol className="ucs-lista">
            {(ucs.dados?.ucs || []).map((u: any) => (
              <li key={u.id} className="uc-linha">
                <span className="uc-seq">{u.sequencia}</span>
                <span className="uc-id"><b>{u.codigo}</b> {u.nome}
                  <span className="uc-tags">{u.categoria === "transversal"
                    ? <span title="Qualquer instrutor pode dar"><Badge tipo="info">Transversal</Badge></span>
                    : <span title="Só quem marcou a UC no perfil"><Badge tipo="neutro">Técnica</Badge></span>}
                    {u.certificacao_exigida && <span className="chip-area ca-vence">🎓 exige {u.certificacao_exigida}</span>}
                    <Modalidade u={u} /></span></span>
                <CargaUC u={u} max={totalUcs} />
                {editavel && <span className="uc-acoes"><button className="btn-link" onClick={() => abrirUC(u)}>Editar</button>
                  {versao.situacao === "rascunho" && <button className="btn-link" onClick={() => inativarUC(u)}>Retirar</button>}</span>}
              </li>
            ))}
          </ol>
          {ucs.dados && !ucs.dados.ucs.length && <div className="cur-vazio">Nenhuma UC nesta versão.{versao.situacao === "rascunho" ? " Use “+ Nova UC”." : ""}</div>}
        </>}
        <EpisDoCurso cursoId={curso.id} editavel={editavel} />
        <InstrutoresDoCurso cursoId={curso.id} matrizId={versao?.id ?? null} />
      </section>}
      {modal}
      {apagando && (apagando.versao
        ? <ApagarVersao curso={apagando.curso} versao={apagando.versao} fechar={() => setApagando(null)}
            apagado={() => { setApagando(null); invalidarOpcoes("cursos"); invalidarOpcoes("matrizes"); arv.recarregar(); setRev((x) => x + 1); }} />
        : <ApagarCurso curso={apagando.curso} fechar={() => setApagando(null)}
            apagado={() => { setApagando(null); invalidarOpcoes("cursos"); arv.recarregar(); setRev((x) => x + 1); }} />)}
    </div>
  );
}

/** Campos que formam a lista de UCs de uma versão: ficam fixos depois que a versão é cadastrada. */
const CAMPOS_LISTA_UC = ["codigo", "nome", "carga_horaria_total", "categoria"];  // divisão EaD/presencial pode ser corrigida

/** Presencial (com as salas aceitas) ou EAD (cursada a distância, fora da grade). */
function Modalidade({ u }: { u: any }) {
  const pend = u.divisao_confirmada === false
    ? <span className="chip-area ca-vence" title="Registro antigo: confira a divisão EaD/presencial (reimporte a matriz com as colunas ou edite a UC)">⚠ divisão a confirmar</span> : null;
  if (u.modalidade === "ead") return <>{<span className="chip-area ca-ead" title="Totalmente a distância: não gera aula presencial nem reserva sala">💻 EAD</span>}{pend}</>;
  if (u.modalidade === "semipresencial") return <><span className="chip-area ca-ead" title="Parte a distância: só as horas presenciais viram aula">💻🏫 Semipresencial · {u.tipos_ambiente.join(", ") || "qualquer sala"}</span>{pend}</>;
  return <><span className="chip-area" title="Presencial: salas aceitas">🏫 Presencial · {u.tipos_ambiente.join(", ") || "qualquer sala"}</span>{pend}</>;
}

/** Carga da UC: total (do aluno) = EaD + presencial; as aulas contam só a presencial. */
function CargaUC({ u, max }: { u: any; max: number }) {
  const p = u.carga_horaria_presencial ?? (u.modalidade === "ead" ? 0 : u.carga_horaria_total);
  const e = u.carga_horaria_ead ?? (u.carga_horaria_total - p);
  return (
    <span className="uc-ch"><b>{u.carga_horaria_total} h</b>
      <small className="uc-div">{e > 0 ? <><span className="ch-ead">EaD {e} h</span> · </> : null}<span className="ch-pres">presencial {p} h</span></small>
      <span className="barra-pct fina barra-div" title={`Total ${u.carga_horaria_total} h = EaD ${e} h + presencial ${p} h`}>
        <span className="barra-pct-v bp-neutro" style={{ width: `${max ? (100 * p) / max : 0}%` }} />
        <span className="barra-pct-v bp-ead" style={{ width: `${max ? (100 * e) / max : 0}%` }} /></span>
      <small className="mudo" title="Só a carga presencial vira aula: 55 min de dia e 50 min à noite; o que falta vira outra aula">
        {p > 0 ? `${aulas(p, 55)} aulas (dia) · ${aulas(p, 50)} (noite) · ${u.encontros_semanais} dia(s)/sem` : "sem aula presencial"}</small></span>
  );
}

/** Situação da lista de UCs: em cadastro (editável, com “Concluir”) ou cadastrada (fixa). */
function AvisoVersao({ v, editavel, concluir }: { v: any; editavel: boolean; concluir: () => void }) {
  if (v.situacao === "rascunho") return (
    <div className="versao-aviso aberta">
      <span>✏️ <b>Versão em cadastro.</b> Inclua, edite ou retire as UCs (nome, carga horária e se é presencial ou EAD). Ao concluir, a lista fica fixa.</span>
      {editavel && <button className="btn btn-pequeno btn-primario" onClick={concluir}>Concluir cadastro da versão</button>}
    </div>);
  return (
    <div className="versao-aviso fechada">
      <span>🔒 <b>Versão cadastrada: a lista de UCs é fixa.</b> Para incluir, retirar ou mudar nome, carga ou modalidade de uma UC, crie uma
        nova versão (ela copia as UCs desta). Salas, certificação, dias por semana e ordem ainda podem ser ajustados.</span>
    </div>);
}

/** Cartão de curso: sigla, nome, tipo, carga, versões da matriz e turmas em andamento. */
/** Um cartão para cada versão do curso (público + versão), com as UCs, a carga e as turmas DELA; curso sem versão = um cartão. */
function CartaoCurso({ c, abrir, mostrarArea, apagar }: { c: any; abrir: (versaoId?: number) => void; mostrarArea?: boolean;
  apagar?: (versao?: any) => void }) {
  const topo = (v?: any) => <>
    <span className="cur-curso-topo"><span className="cur-sigla">{c.codigo}</span>
      {mostrarArea && <small className="mudo">{icone(c.area.nome)} {nomeArea(c.area.nome)}</small>}</span>
    <b className="cur-curso-nome">{c.nome}</b>
    {v && <span className={`cur-publico ${v.situacao === "vigente" ? "vig" : ""}`}>📚 {v.tipo_oferta || "Todos os públicos"} · versão {v.versao}</span>}
    {v?.etiqueta && <span className="tag-ppc" title="Versão do PPC em uso">{v.etiqueta}</span>}
    <small className="mudo">{[c.tipo, c.modalidade].filter(Boolean).join(" · ")}</small></>;
  const lixeira = (v?: any) => apagar && <button type="button" className="cur-apagar"
    title={v ? `Apagar a versão ${v.tipo_oferta || "todos"} · v${v.versao} de ${c.codigo}` : `Apagar o curso ${c.codigo}`}
    aria-label={v ? `Apagar a versão ${v.tipo_oferta || "todos"} v${v.versao}` : `Apagar o curso ${c.codigo}`}
    onClick={(e) => { e.stopPropagation(); apagar(v); }}>🗑</button>;
  if (!c.versoes.length) return (
    <div className="cur-curso-wrap">{lixeira()}
      <button className="cur-curso" onClick={() => abrir()}>{topo()}
        <span className="cur-versoes"><span className="chip-area ca-vence">sem versão da matriz</span></span>
        <span className="cur-rodape"><span>📘 0 UC(s)</span><span>👥 {c.turmas_ativas.length} turma(s)</span></span>
      </button></div>);
  return <>{c.versoes.map((v: any) => (
    <div key={v.id} className="cur-curso-wrap">{lixeira(v)}
      <button className={`cur-curso ${v.situacao !== "vigente" ? "cur-nao-vigente" : ""}`} onClick={() => abrir(v.id)}>{topo(v)}
        <small className="cur-carga"><b>{v.ch_total} h</b>{v.ch_ead ? ` · EaD ${v.ch_ead} h · presencial ${v.ch_presencial} h` : ""}
          {v.situacao !== "vigente" && <> · <i>{v.situacao}</i></>}{v.divisao_a_confirmar ? <> · <span className="alerta-txt">⚠ {v.divisao_a_confirmar} a confirmar</span></> : null}</small>
        <span className="cur-rodape"><span>📘 {v.ucs} UC(s)</span><span>👥 {v.turmas} turma(s)</span>
          <span>{c.dispensa_epi ? "🦺 não usa EPI" : `🦺 ${c.epis} EPI(s)`}</span></span>
      </button></div>))}</>;
}

/** Apagar UMA versão (público + versão) com as UCs dela; se for a única, o curso também sai. Só sem turmas. */
function ApagarVersao({ curso, versao, fechar, apagado }: { curso: any; versao: any; fechar: () => void; apagado: () => void }) {
  const { aviso } = useApp();
  const p = useCarregar<any>(() => api.get(`/api/matrizes/${versao.id}/exclusao`), [versao.id]);
  const [txt, setTxt] = useState("");
  const [indo, setIndo] = useState(false);
  const d = p.dados;
  const rot = `${versao.tipo_oferta || "Todos os públicos"} · v${versao.versao}`;
  const ok = d?.pode_apagar && txt.trim().toUpperCase() === String(curso.codigo).toUpperCase();
  const apagar = async () => {
    setIndo(true);
    try {
      await api.del(`/api/matrizes/${versao.id}`);
      if (d.ultima_versao) await api.del(`/api/cursos/${curso.id}`);
      aviso(d.ultima_versao ? `Curso ${curso.codigo} apagado.` : `Versão ${rot} de ${curso.codigo} apagada.`);
      apagado();
    } catch (e: any) { aviso(e.message, "erro"); } finally { setIndo(false); }
  };
  return (
    <Modal titulo={`Apagar ${curso.codigo} — ${rot}`} aberto fechar={fechar}>
      {p.carregando && !d && <p role="status">Conferindo…</p>}
      {d && <div className="apagar-curso">
        <p><b>{curso.nome}</b> · versão <b>{rot}</b></p>
        {!d.pode_apagar ? <div className="erro-box">{d.motivo}</div> : <>
          <p>Serão apagadas de vez, só desta versão:</p>
          <ul>
            <li>{d.ucs} UC(s) da versão {rot}</li>
            <li>{d.competencias} marcação(ões) de instrutores nessas UCs (competências)</li>
            {d.ultima_versao && <li><b>É a única versão: o curso {curso.codigo} também será apagado</b> (com os EPIs do curso).</li>}
          </ul>
          {!d.ultima_versao && <p className="sub">As outras versões de {curso.codigo} não mudam.</p>}
          <label className="campo"><span className="campo-rotulo">Para confirmar, digite a sigla <b>{curso.codigo}</b></span>
            <input value={txt} onChange={(e) => setTxt(e.target.value)} autoFocus /></label>
        </>}
        <div className="acoes">
          <button className="btn" onClick={fechar}>Cancelar</button>
          {d.pode_apagar && <button className="btn btn-apagar-curso" disabled={!ok || indo} onClick={apagar}>{indo ? "Apagando…" : d.ultima_versao ? "Apagar curso" : "Apagar versão"}</button>}
        </div>
      </div>}
    </Modal>
  );
}

/** Confirmação para apagar o curso: mostra o que sai (versões, UCs, competências dos instrutores, EPIs). Só curso sem turmas. */
function ApagarCurso({ curso, fechar, apagado }: { curso: any; fechar: () => void; apagado: () => void }) {
  const { aviso } = useApp();
  const p = useCarregar<any>(() => api.get(`/api/cursos/${curso.id}/exclusao`), [curso.id]);
  const [txt, setTxt] = useState("");
  const [indo, setIndo] = useState(false);
  const d = p.dados;
  const ok = d?.pode_apagar && txt.trim().toUpperCase() === String(curso.codigo).toUpperCase();
  const apagar = async () => {
    setIndo(true);
    try { await api.del(`/api/cursos/${curso.id}`); aviso(`Curso ${curso.codigo} apagado.`); apagado(); }
    catch (e: any) { aviso(e.message, "erro"); } finally { setIndo(false); }
  };
  return (
    <Modal titulo={`Apagar o curso ${curso.codigo}`} aberto fechar={fechar}>
      {p.carregando && !d && <p role="status">Conferindo…</p>}
      {d && <div className="apagar-curso">
        <p><b>{curso.nome}</b></p>
        {!d.pode_apagar ? <div className="erro-box">{d.motivo}</div> : <>
          <p>Serão apagados de vez:</p>
          <ul>
            <li>{d.versoes} versão(ões) da matriz e {d.ucs} UC(s)</li>
            <li>{d.competencias} marcação(ões) de instrutores nessas UCs (competências)</li>
            <li>{d.epis} EPI(s) do curso</li>
          </ul>
          <p className="sub">Unidades, áreas, instrutores e salas não mudam. Para recadastrar, reimporte o curso pela planilha.</p>
          <label className="campo"><span className="campo-rotulo">Para confirmar, digite a sigla <b>{curso.codigo}</b></span>
            <input value={txt} onChange={(e) => setTxt(e.target.value)} autoFocus /></label>
        </>}
        <div className="acoes">
          <button className="btn" onClick={fechar}>Cancelar</button>
          {d.pode_apagar && <button className="btn btn-apagar-curso" disabled={!ok || indo} onClick={apagar}>{indo ? "Apagando…" : "Apagar curso"}</button>}
        </div>
      </div>}
    </Modal>
  );
}

const ICONES: [RegExp, string][] = [[/energ|elétr|eletr/i, "⚡"], [/automaç/i, "🤖"], [/automot/i, "🚗"], [/mecatr/i, "🦾"], [/mecân/i, "⚙️"],
  [/instrument/i, "📟"], [/log[ií]st/i, "📦"], [/porto/i, "⚓"], [/dds|ti\b|inform|sistem/i, "💻"], [/criativ|design|gráf/i, "🎨"], [/gest|admin/i, "📊"],
  [/química|quimic/i, "🧪"], [/construç|civil/i, "🏗️"], [/alimen/i, "🍞"], [/segur/i, "🦺"]];
function icone(nome: string) { return (ICONES.find(([r]) => r.test(nome || "")) || [null, "📚"])[1]; }
function nomeArea(n: string) { return n && n === n.toUpperCase() && !n.includes("/") ? n.charAt(0) + n.slice(1).toLowerCase() : n; }

// ---------------------------------------------------------------------------- listas (mesmo estilo da navegação)
type PropsLista = {
  areas: any[]; cursos: any[]; abrir: (a: any, c: number | null, v?: number | null) => void; editarCurso: (c: any) => void; editarVersao: (v: any) => void;
  editarUC: (u?: any) => void; novaUC: (v: any) => void; novoCurso: () => void; concluirVersao: (v: any) => void; editavel: boolean; rev: number; mudou: () => void;
  filtroCurso?: any | null; areaSel?: string; limparFiltro?: () => void;
};

/** Curso (ou área) escolhido na navegação: as outras abas mostram só ele, até limpar. */
function FiltroAtivo({ curso, area, areas, limpar }: { curso?: any | null; area?: string; areas: any[]; limpar?: () => void }) {
  const a = areas.find((x: any) => String(x.id) === String(area));
  if (!curso && !a) return null;
  return (
    <div className="filtro-ativo">🔎 Mostrando só {curso ? <b>{curso.codigo} — {curso.nome}</b> : <>a área <b>{nomeArea(a.nome)}</b></>}
      {limpar && <button className="btn-link" onClick={limpar}>mostrar todos</button>}</div>
  );
}

/** Instrutores da área e, com o curso, quanto cada um cobre das UCs técnicas da versão (sim = 1, em partes = ½). */
export function InstrutoresDoCurso({ areaId, cursoId, matrizId }: { areaId?: number | null; cursoId?: number | null; matrizId?: number | null }) {
  const r = useCarregar<any>(() => (areaId || cursoId)
    ? api.get(`/api/estrutura-curricular/instrutores?${new URLSearchParams(Object.entries({ area_id: areaId, curso_id: cursoId, matriz_id: matrizId })
      .filter(([, v]) => v != null).map(([k, v]) => [k, String(v)])).toString()}`) : Promise.resolve(null), [areaId, cursoId, matrizId]);
  const d = r.dados;
  if (!d) return r.carregando ? <p role="status">Carregando instrutores…</p> : null;
  const comCurso = d.curso_id != null;
  return (
    <section className="card cur-instrutores">
      <h3>👥 Instrutores {comCurso ? "que podem dar este curso" : "da área"} <small className="mudo">({d.instrutores.length})</small></h3>
      {comCurso && d.ucs_sem_instrutor.length > 0 && <p className="alerta-txt">⚠ {d.ucs_sem_instrutor.length} UC(s) técnica(s) sem nenhum instrutor marcado: {d.ucs_sem_instrutor.join(", ")}</p>}
      {!d.instrutores.length && <p className="mudo">Nenhum instrutor {comCurso ? "marcou UCs deste curso nem é da área" : "nesta área"}.</p>}
      <div className="cur-inst-grade">
        {d.instrutores.map((i: any) => (
          <a key={i.id} className="cur-inst" href={`/cadastros/instrutores?perfil=${i.id}`} title="Abrir o perfil do instrutor">
            <b>{i.nome}</b>
            <small className="mudo">{i.matricula} · {i.modalidade}{i.nivel === "basico" ? " · básico" : ""} · {i.carga_semanal} h/sem{!i.da_area ? " · outra área" : ""}</small>
            {comCurso && <>
              <span className="barra-pct fina"><span className={`barra-pct-v ${i.cobertura_pct >= 60 ? "bp-ok" : i.cobertura_pct > 0 ? "bp-alerta" : "bp-neutro"}`} style={{ width: `${i.cobertura_pct || 0}%` }} /></span>
              <small>{i.cobertura_pct != null ? `${String(i.cobertura_pct).replace(".", ",")}% das UCs técnicas` : "—"}
                {i.ucs_sim.length ? ` · sim: ${i.ucs_sim.join(", ")}` : ""}{i.ucs_em_partes.length ? ` · em partes: ${i.ucs_em_partes.join(", ")}` : ""}</small>
            </>}
          </a>))}
      </div>
    </section>
  );
}

function Chips({ op, valor, mudar }: { op: [string, string][]; valor: string; mudar: (v: string) => void }) {
  return <div className="ci-rapidos" role="group">{op.map(([k, rot]) => <button key={k} className={`chip-filtro ${valor === k ? "on" : ""}`} onClick={() => mudar(k)}>{rot}</button>)}</div>;
}

function FiltroArea({ areas, valor, mudar }: { areas: any[]; valor: string; mudar: (v: string) => void }) {
  return <select aria-label="Área" value={valor} onChange={(e) => mudar(e.target.value)}>
    <option value="">Todas as áreas</option>{areas.map((a: any) => <option key={a.id} value={a.id}>{icone(a.nome)} {nomeArea(a.nome)}</option>)}</select>;
}

/** Lista de cursos: uma linha por curso (sigla, nome, área, versões, UCs, turmas, EPIs) — clique abre na navegação. */
function ListaCursos({ areas, cursos, abrir, editarCurso, novoCurso, editavel, rev, mudou, filtroCurso, areaSel, limparFiltro }: PropsLista) {
  const { aviso } = useApp();
  const [q, setQ] = useState("");
  const [area, setArea] = useState(filtroCurso ? "" : areaSel || "");
  const [filtro, setFiltro] = useState("");
  const inativos = useCarregar<any>(() => (filtro === "inativos" ? api.get("/api/cadastros/cursos?ativo=false&por_pagina=500") : Promise.resolve(null)), [filtro, rev]);
  const lista = cursos.filter((c: any) => (!filtroCurso || c.id === filtroCurso.id) && (!area || String(c.area.id) === area) && (!q || `${c.codigo} ${c.nome}`.toLowerCase().includes(q.toLowerCase()))
    && (filtro !== "sem_matriz" || !c.versoes.length) && (filtro !== "com_turmas" || c.turmas_ativas.length));
  const inativar = async (c: any, ativar = false) => {
    if (!ativar && !confirm(`Inativar o curso ${c.codigo}? Ele sai das listas e das turmas novas (o histórico fica guardado).`)) return;
    try { await api.post(`/api/cadastros/cursos/${c.id}/${ativar ? "reativar" : "inativar"}`, {}); invalidarOpcoes("cursos"); aviso(ativar ? "Curso reativado." : "Curso inativado."); mudou(); }
    catch (e: any) { aviso(e.message, "erro"); }
  };
  return (
    <>
      <div className="lst-barra">
        <input type="search" placeholder="🔎 Sigla ou nome do curso" aria-label="Pesquisar curso" value={q} onChange={(e) => setQ(e.target.value)} />
        <FiltroArea areas={areas} valor={area} mudar={setArea} />
        <Chips valor={filtro} mudar={setFiltro} op={[["", "Ativos"], ["com_turmas", "Com turmas"], ["sem_matriz", "Sem matriz"], ["inativos", "Inativos"]]} />
        {editavel && <button className="btn btn-primario" onClick={novoCurso}>+ Novo curso</button>}
      </div>
      {filtro !== "inativos" && <div className="ucs-resumo"><span><b>{lista.length}</b> curso(s)</span>
        <span><b>{lista.reduce((t: number, c: any) => t + c.turmas_ativas.length, 0)}</b> turma(s) ativa(s)</span>
        <span><b>{lista.filter((c: any) => !c.versoes.length).length}</b> sem matriz</span></div>}
      <ul className="lst">
        {filtro !== "inativos" && lista.map((c: any) => (
          <li key={c.id} className="lst-linha" onClick={() => abrir(c.area.id, c.id)}>
            <span className="cur-sigla">{c.codigo}</span>
            <span className="lst-id"><b>{c.nome}</b><small className="mudo">{[c.tipo, c.modalidade, c.carga_horaria_total ? `${c.carga_horaria_total} h` : null].filter(Boolean).join(" · ")}</small></span>
            <span className="chip-area">{icone(c.area.nome)} {nomeArea(c.area.nome)}</span>
            <span className="cur-versoes">{c.versoes.length ? c.versoes.map((v: any) => <span key={v.id} className={`chip-area ${v.situacao === "vigente" ? "ca-principal" : ""}`} title={`${v.tipo_oferta || "todos os públicos"} · versão ${v.versao}`}>{v.etiqueta || `${v.tipo_oferta || "todas"} · v${v.versao}`}</span>)
              : <span className="chip-area ca-vence">sem matriz</span>}</span>
            <span className="lst-nums"><span title="UCs na versão vigente">📘 {c.versoes.reduce((m: number, v: any) => Math.max(m, v.ucs), 0)}</span>
              <span title="Turmas em andamento">👥 {c.turmas_ativas.length}</span><span title="EPIs do curso">🦺 {c.dispensa_epi ? "—" : c.epis}</span></span>
            <span className="lst-acoes" onClick={(e) => e.stopPropagation()}>
              {editavel && <button className="btn-link" onClick={() => editarCurso(c)}>Editar</button>}
              {editavel && <button className="btn-link lst-discreto" onClick={() => inativar(c)}>Inativar</button>}
              <button className="btn btn-pequeno" onClick={() => abrir(c.area.id, c.id)}>Abrir ›</button>
            </span>
          </li>
        ))}
        {filtro === "inativos" && (inativos.dados?.itens || []).map((c: any) => (
          <li key={c.id} className="lst-linha inativo">
            <span className="cur-sigla">{c.codigo}</span>
            <span className="lst-id"><b>{c.nome}</b><small className="mudo">inativo</small></span>
            <span /><span /><span />
            <span className="lst-acoes">{editavel && <button className="btn btn-pequeno" onClick={() => inativar(c, true)}>Reativar</button>}</span>
          </li>
        ))}
      </ul>
      {((filtro !== "inativos" && !lista.length) || (filtro === "inativos" && inativos.dados && !inativos.dados.itens.length)) &&
        <div className="cur-vazio">Nenhum curso {filtro === "inativos" ? "inativo" : "com esses filtros"}.</div>}
    </>
  );
}

/** Versões da matriz e as UCs de cada uma: cada versão (por público: PAGANTE, SEDU, SESI, EMP, QGR…) tem a sua lista de UCs; abra a versão para ver,
 * incluir, editar, retirar ou reativar as UCs dela. */
function ListaVersoes({ areas, cursos, abrir, editarVersao, editarUC, novaUC, concluirVersao, editavel, rev, mudou, filtroCurso, areaSel, limparFiltro }: PropsLista) {
  const { aviso } = useApp();
  const [q, setQ] = useState("");
  const [area, setArea] = useState(filtroCurso ? "" : areaSel || "");
  const [filtro, setFiltro] = useState("");
  const [abertas, setAbertas] = useState<Set<number>>(new Set(filtroCurso ? filtroCurso.versoes.map((v: any) => v.id) : []));
  const ativas = useCarregar<any[]>(() => api.get("/api/estrutura-curricular/ucs?ativas=true"), [rev]);
  const retiradas = useCarregar<any[]>(() => api.get("/api/estrutura-curricular/ucs?ativas=false"), [rev]);
  const porVersao = useMemo(() => {
    const m: Record<number, { ativas: any[]; retiradas: any[] }> = {};
    for (const u of ativas.dados || []) (m[u.matriz_id] ||= { ativas: [], retiradas: [] }).ativas.push(u);
    for (const u of retiradas.dados || []) (m[u.matriz_id] ||= { ativas: [], retiradas: [] }).retiradas.push(u);
    Object.values(m).forEach((x) => x.ativas.sort((a, b) => a.sequencia - b.sequencia || a.codigo.localeCompare(b.codigo)));
    return m;
  }, [ativas.dados, retiradas.dados]);
  const termo = q.trim().toLowerCase();
  const casaUC = (u: any) => !!termo && `${u.codigo} ${u.nome}`.toLowerCase().includes(termo);
  const fragil = (u: any) => u.habilitados != null && u.habilitados <= 1;
  const versoes = cursos.filter((c: any) => !filtroCurso || c.id === filtroCurso.id).flatMap((c: any) => c.versoes.map((v: any) => ({ ...v, curso: c })))
    .filter((v: any) => {
      const ucs = porVersao[v.id]?.ativas || [];
      return (!area || String(v.curso.area.id) === area)
        && (!["vigente", "rascunho", "encerrada"].includes(filtro) || v.situacao === filtro)
        && (filtro !== "fragil" || ucs.some(fragil)) && (filtro !== "cert" || ucs.some((u: any) => u.certificacao_exigida))
        && (!termo || `${v.curso.codigo} ${v.curso.nome} ${v.versao} ${v.tipo_oferta || ""}`.toLowerCase().includes(termo) || ucs.some(casaUC));
    });
  const aberta = (v: any) => abertas.has(v.id) || (!!termo && (porVersao[v.id]?.ativas || []).some(casaUC)) || filtro === "fragil" || filtro === "cert";
  const alternar = (id: number) => setAbertas((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const retirar = async (u: any, reativar = false) => {
    if (!reativar && !confirm(`Retirar a UC ${u.codigo} desta versão? Ela deixa de ser oferecida às turmas novas (o histórico fica guardado).`)) return;
    try { await api.post(`/api/cadastros/ucs/${u.id}/${reativar ? "reativar" : "inativar"}`, reativar ? {} : { motivo: "Retirada da versão da matriz" });
      invalidarOpcoes("ucs"); aviso(reativar ? `${u.codigo} de volta à versão.` : `${u.codigo} retirada da versão.`); mudou(); }
    catch (e: any) { aviso(e.message, "erro"); }
  };
  const nFrageis = (ativas.dados || []).filter(fragil).length;
  return (
    <>
      <div className="lst-barra">
        <input type="search" placeholder="🔎 Curso, versão, oferta ou UC" aria-label="Pesquisar" value={q} onChange={(e) => setQ(e.target.value)} />
        <FiltroArea areas={areas} valor={area} mudar={setArea} />
        <Chips valor={filtro} mudar={setFiltro} op={[["", "Todas"], ["vigente", "Vigentes"], ["rascunho", "Rascunho"], ["encerrada", "Encerradas"],
          ["cert", "🎓 Com UC que exige certificação"], ["fragil", `⚠ Com UC de 0 ou 1 instrutor${nFrageis ? ` (${nFrageis})` : ""}`]]} />
      </div>
      <p className="sub">Cada curso tem uma matriz e, quando o currículo muda para um público (ex.: PAGANTE, SEDU, SESI, EMP, QGR), uma versão própria com a mesma sigla — cada versão tem a sua
        lista de UCs. Clique na versão para ver as UCs dela. Para criar uma versão, abra o curso e use “+ Nova versão” (copia as UCs).</p>
      <ul className="lst">
        {versoes.map((v: any) => {
          const grupo = porVersao[v.id] || { ativas: [], retiradas: [] };
          const ucs = filtro === "fragil" ? grupo.ativas.filter(fragil) : filtro === "cert" ? grupo.ativas.filter((u: any) => u.certificacao_exigida) : grupo.ativas;
          const maxCh = Math.max(1, ...grupo.ativas.map((u: any) => u.carga_horaria_total));
          const ab = aberta(v);
          return (
            <li key={v.id} className={`lst-versao ${ab ? "aberta" : ""}`}>
              <div className="lst-linha" onClick={() => alternar(v.id)} role="button" aria-expanded={ab}>
                <span className="cur-sigla">{v.curso.codigo}</span>
                <span className="lst-id"><b><span className="lst-seta" aria-hidden="true">{ab ? "▾" : "▸"}</span> {v.tipo_oferta ? `Versão ${v.tipo_oferta}` : "Todos os públicos"} · {v.versao}</b> {v.etiqueta && <span className="tag-ppc">{v.etiqueta}</span>}
                  <small className="mudo">{v.curso.nome}</small></span>
                <span><Badge tipo={SITUACAO[v.situacao] || "info"}>{v.situacao}</Badge>{v.situacao !== "rascunho" && <span title="Versão cadastrada: lista de UCs fixa"> 🔒</span>}</span>
                <span className="mudo lst-peq">{v.vigencia_inicio ? `desde ${dataBR(v.vigencia_inicio)}` : "sem data de vigência"}</span>
                <span className="lst-nums"><span title="UCs">📘 {grupo.ativas.length} UC(s)</span><span title="Carga horária total (EaD + presencial)">⏱ {v.ch_total} h{v.ch_ead ? ` · EaD ${v.ch_ead} · pres. ${v.ch_presencial}` : ""}</span><span title="Turmas que usam a versão">👥 {v.turmas}</span>
                  {grupo.ativas.some(fragil) && <span className="alerta-txt" title="UCs com 0 ou 1 instrutor habilitado">⚠ {grupo.ativas.filter(fragil).length}</span>}</span>
                <span className="lst-acoes" onClick={(e) => e.stopPropagation()}>
                  {editavel && <button className="btn-link" onClick={() => editarVersao(v)}>Editar versão</button>}
                  <button className="btn btn-pequeno" onClick={() => abrir(v.curso.area.id, v.curso.id, v.id)}>Abrir no curso ›</button>
                </span>
              </div>
              {ab && <div className="lst-versao-ucs">
                <div className="lst-versao-cab">
                  <span className="ucs-resumo"><span><b>{grupo.ativas.length}</b> UC(s)</span>
                    <span><b>{grupo.ativas.reduce((t: number, u: any) => t + u.carga_horaria_total, 0)}</b> h</span>
                    <span><b>{grupo.ativas.filter((u: any) => u.categoria !== "transversal").length}</b> técnica(s)</span>
                    <span><b>{grupo.ativas.filter((u: any) => u.categoria === "transversal").length}</b> transversal(is)</span></span>
                  {editavel && v.situacao === "rascunho" && <button className="btn btn-primario btn-pequeno" onClick={() => novaUC(v)}>+ Nova UC nesta versão</button>}
                </div>
                <AvisoVersao v={v} editavel={editavel} concluir={() => concluirVersao(v)} />
                <ol className="ucs-lista">
                  {ucs.map((u: any) => (
                    <li key={u.id} className="uc-linha lst-uc-v">
                      <span className="uc-seq">{u.sequencia}</span>
                      <span className="uc-id"><b>{u.codigo}</b> {u.nome}
                        <span className="uc-tags">{u.categoria === "transversal" ? <Badge tipo="info">Transversal</Badge> : <Badge tipo="neutro">Técnica</Badge>}
                          {u.certificacao_exigida && <span className="chip-area ca-vence">🎓 exige {u.certificacao_exigida}</span>}
                          <Modalidade u={u} /></span></span>
                      <CargaUC u={u} max={maxCh} />
                      <span className="lst-hab">{u.habilitados == null ? <small className="mudo" title="Qualquer instrutor pode dar">👤 qualquer instrutor</small>
                        : <small className={u.habilitados === 0 ? "falta-txt" : u.habilitados === 1 ? "alerta-txt" : "ok-txt"} title="Instrutores que podem dar a UC">👤 {u.habilitados} instrutor(es)</small>}
                        <small className="mudo">👥 {u.turmas} turma(s)</small></span>
                      {editavel && <span className="uc-acoes"><button className="btn-link" onClick={() => editarUC(u)}>Editar</button>
                        {v.situacao === "rascunho" && <button className="btn-link lst-discreto" onClick={() => retirar(u)}>Retirar</button>}</span>}
                    </li>
                  ))}
                </ol>
                {!ucs.length && <div className="cur-vazio">{grupo.ativas.length ? "Nenhuma UC desta versão com esse filtro." : "Nenhuma UC nesta versão ainda."}</div>}
                {grupo.retiradas.length > 0 && <details className="lst-retiradas"><summary>UCs retiradas desta versão ({grupo.retiradas.length})</summary>
                  <ul className="lista-limpa">{grupo.retiradas.map((u: any) => <li key={u.id}><b>{u.codigo}</b> {u.nome} <small className="mudo">· {u.carga_horaria_total} h</small>
                    {editavel && v.situacao === "rascunho" && <button className="btn-link" onClick={() => retirar(u, true)}>Reativar</button>}</li>)}</ul></details>}
              </div>}
            </li>
          );
        })}
      </ul>
      {!versoes.length && <div className="cur-vazio">Nenhuma versão com esses filtros.</div>}
    </>
  );
}

function rotVersao(v: any) {
  return v ? `versão ${v.versao}${v.tipo_oferta ? ` (${v.tipo_oferta})` : ""}${v.etiqueta ? ` — ${v.etiqueta}` : ""}` : "";
}
