import { useEffect, useMemo, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { api, baixar, dataBR, DIAS, qs } from "../api";
import { Abas, Badge, Campo, Erro, fmt, Modal, Pagina, Paginacao, Tabela, useCarregar } from "../components/ui";
import { useApp } from "../contexto";
import { invalidarOpcoes, rotuloDe, useOpcoes } from "../hooks";
import { CompetenciasUCs, JornadaInstrutor, PreviaCodigoTurma } from "../components/CamposEspeciais";
import ObservacoesInstrutores from "../components/ObservacoesInstrutores";
import EstruturaCurricular from "./Cursos";
import { ControleEpis, PreviaEpis } from "../components/Epis";
import { Anel, CartaoInstrutor, PerfilInstrutor } from "../components/PerfilInstrutor";
import QuadroDisponibilidade from "../components/QuadroDisponibilidade";
import TurmasCartoes from "../components/TurmasCartoes";
import UcsRealizadas from "../components/UcsRealizadas";

export type CampoMeta = { nome: string; tipo: string; obrigatorio: boolean; somente_leitura: boolean; rotulo: string; ref?: string; opcoes?: any[]; pessoal?: boolean;
  secao?: "principal" | "avancado" | "auto"; ajuda?: string };
export type EntMeta = { chave: string; rotulo: string; grupo: string; campos: CampoMeta[]; busca: string[]; inativavel: boolean; fixa?: boolean; pk: string[] };

let metaCache: Promise<EntMeta[]> | null = null;
export function useMeta() {
  const [m, setM] = useState<EntMeta[]>([]);
  useEffect(() => { metaCache = metaCache || api.get("/api/meta/entidades"); metaCache.then(setM).catch(() => { metaCache = null; }); }, []);
  return m;
}

const RELACIONADOS: Record<string, string[]> = {
  turmas: ["turmas", "turma_ucs", "epis"],
  // certificações e matriz de competências ficam no perfil de cada instrutor (clique no cartão)
  instrutores: ["instrutores", "observacoes"],
  ucs: ["ucs", "uc_recursos"],
  cursos: ["estrutura", "cursos", "matrizes"],  // as UCs ficam dentro de cada versão da matriz
  ambientes: ["ambientes", "tipos_ambiente", "disponibilidade_ambientes", "recursos_ambientes"],
  recursos: ["recursos", "recursos_ambientes"],
  unidades: ["unidades", "areas", "calendarios", "calendario_excecoes", "bloqueios"],
  turnos: ["turnos", "periodos"],
};

// Explicação curta, em linguagem simples, mostrada no topo de cada cadastro.
const AJUDA: Record<string, string> = {
  turmas: "Escolha o curso e digite só o número e o tipo de oferta (HTC, AIT, AIB, EMP…): o código (ex.: HTC-ELT-12), o nome, a área, a unidade e a matriz vêm do curso, e as UCs da matriz entram sozinhas na aba “Turma × UC”. As datas vêm do semestre e podem ser ajustadas ao prazo de cada turma.",
  turma_ucs: "Disciplinas que cada turma vai cursar. Indique aqui instrutor ou sala preferidos, se houver.",
  instrutores: "Clique no instrutor para abrir o perfil: visão geral, competências e certificações (marque as UCs que ele ministra), aderência aos cursos e PDI. No cadastro ficam a área, a modalidade e os turnos e dias em que pode dar aula.",
  competencias: "Quais unidades curriculares cada instrutor está habilitado a ministrar.",
  disponibilidade_instrutores: "Uma linha por instrutor: os turnos em que pode dar aula em cada dia e a carga conforme a modalidade. Mensalista tem jornada semanal fixa (aulas até 90% dela); horista recebe todo mês um termo de horas, que define as horas de aula do mês e pode mudar. Os turnos e dias se editam no cadastro do instrutor.",
  ucs: "Disciplinas da matriz: carga horária, quantas aulas por semana e o tipo de sala exigido (ex.: laboratório de informática).",
  cursos: "Navegue por área → curso → versão → UCs. O curso tem UMA sigla (ex.: ELT), que entra no código das turmas (HTC-ELT-12); quando o currículo muda por público — PAGANTE, SEDU, SESI, EMP, QGR… — cada um é uma versão do mesmo curso, com a sua lista de UCs, e a turma escolhe a versão dela.",
  matrizes: "Versões da matriz de cada curso e, dentro de cada versão, a lista de UCs dela (cada versão pode ter UCs diferentes).",
  ambientes: "Salas, laboratórios e oficinas: capacidade de alunos, tipo e equipamentos. O sistema só coloca a aula em sala compatível.",
  tipos_ambiente: "Categorias de sala (ex.: sala teórica, laboratório de informática) usadas para casar disciplina e sala.",
  recursos: "Equipamentos e materiais (ex.: projetor, kits). Podem ser exigidos por disciplinas.",
  unidades: "As unidades (Beira Mar e Porto) e suas áreas são fixas da instituição. Aqui você consulta e mantém o calendário letivo, feriados e bloqueios.",
  areas: "Áreas tecnológicas de cada unidade (fixas). Cursos, turmas, instrutores e ambientes devem indicar sua área.",
  calendarios: "Período letivo de cada unidade.",
  calendario_excecoes: "Feriados, recessos e dias sem aula: o sistema não programa aulas nessas datas.",
  bloqueios: "Indisponibilidades pontuais de sala, instrutor ou turma (ex.: manutenção, evento).",
  turnos: "Turnos (manhã, tarde, noite). Na aba “Períodos”, cadastre os horários de cada aula do turno (ex.: 07:30–08:20).",
  periodos: "Horários de aula de cada turno. As aulas sempre ocupam um ou mais períodos seguidos.",
};

const OCULTAR_LISTA = new Set(["criado_em", "atualizado_em", "regras_operacionais", "restricoes", "restricoes_pedagogicas", "competencias", "maquinas",
  "requisitos_seguranca", "condicoes", "areas_competencia", "restricoes_deslocamento", "descricao"]);

function idDe(meta: EntMeta, l: any) {
  return meta.pk.map((k) => l[k]).join(":");
}

const SITUACAO_OFERTA: Record<string, [string, string]> = {
  prevista: ["Prevista", "neutro"], ofertada: ["Ofertada", "info"], em_execucao: ["Em execução", "ok"], concluida: ["Concluída", "ok"],
  pendente: ["Pendente", "alerta"], cancelada: ["Cancelada", "erro"],
};

/** Aba Ofertas (turma × UC): agrupadas por turma, uma linha compacta por UC (situação, prazo, CH, instrutor) e ações à direita;
 * as UCs cobradas no Início ficam destacadas. */
function OfertasLista({ itens, umaTurma, cobradas, editar, inativar, historico, realizadas, voltar }: { itens: any[]; umaTurma: boolean; cobradas: Set<string>;
  editar?: (l: any) => void; inativar?: (l: any) => void; historico: (l: any) => void; realizadas: (turmaId: number) => void; voltar?: () => void }) {
  if (!itens.length) return <div className="ci-vazio">Nenhuma oferta encontrada com estes filtros.
    {voltar && <> <button className="btn-link" onClick={voltar}>← Todas as turmas</button></>}</div>;
  const grupos: [number, any[]][] = [];
  for (const l of itens) {
    const g = grupos.find(([t]) => t === l.turma_id);
    if (g) g[1].push(l); else grupos.push([l.turma_id, [l]]);
  }
  const curta = (d: string) => dataBR(d).slice(0, 5);
  return (
    <div className="ofertas-grupos">
      {grupos.map(([turma, ls]) => (
        <section key={turma} className="ofertas-turma">
          <div className="ofertas-turma-cab">
            {voltar && <button className="oferta-btn" onClick={voltar} title="Voltar à lista de turmas">← Todas as turmas</button>}
            {(!umaTurma || voltar) && <h3><CelulaRef ent="turmas" id={turma} /></h3>}
            <small>{ls.length} UC(s){ls.some((l) => l.modulo_realizado) ? ` · ${ls.filter((l) => l.modulo_realizado).length} já realizada(s) em outro módulo` : ""}</small>
            <button className="oferta-btn" onClick={() => realizadas(turma)} title="Marcar as UCs que a turma já cursou em outro módulo">✔ UCs já realizadas</button>
          </div>
          <ul className="ofertas">
            {ls.map((l) => {
              const [rot, tom] = SITUACAO_OFERTA[l.situacao] || [l.situacao, "neutro"];
              const cobrada = cobradas.has(String(l.id));
              return (
                <li key={l.id} className={`oferta ${cobrada ? "cobrada" : ""} ${l.ativo === false ? "inativa" : ""}`}>
                  <div className="oferta-uc"><CelulaRef ent="ucs" id={l.uc_id} />{cobrada && <span className="oferta-cobrada">cobrada no Início</span>}</div>
                  <span className={`oferta-sit sit-${tom}`} title={l.modulo_realizado ? "Já realizada em outro módulo: não é programada de novo" : undefined}>
                    {rot}{l.modulo_realizado ? ` · ${l.modulo_realizado}º mód.` : ""}</span>
                  <div className="oferta-dado" title="Período da UC na turma (vazio = o semestre)"><small>Prazo</small>
                    <span>{!l.data_inicio && !l.data_limite ? <span className="mudo">semestre inteiro</span>
                      : <>{l.data_inicio ? curta(l.data_inicio) : "início"} → <b>{l.data_limite ? dataBR(l.data_limite) : "fim do semestre"}</b></>}</span></div>
                  <div className="oferta-dado"><small>CH feita</small><span className={Number(l.ch_realizada) ? "" : "mudo"}>{Number(l.ch_realizada || 0).toLocaleString("pt-BR")} h</span></div>
                  <div className="oferta-dado"><small>Instrutor</small><span className="oferta-instrutor">{l.instrutor_preferido_id ? <NomeInstrutor id={l.instrutor_preferido_id} /> : <span className="mudo">sem preferência</span>}</span></div>
                  <div className="oferta-acoes">
                    {editar && <button className="oferta-btn principal" onClick={() => editar(l)} title="Editar prazo, situação e instrutor">✎ Editar</button>}
                    <button className="oferta-btn" onClick={() => historico(l)} title="Histórico de alterações" aria-label="Histórico">↺</button>
                    {inativar && <button className="oferta-btn" onClick={() => inativar(l)} title={l.ativo ? "Inativar esta oferta" : "Reativar"} aria-label={l.ativo ? "Inativar" : "Reativar"}>{l.ativo ? "⊘" : "↩"}</button>}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** Aba Ofertas sem turma escolhida: a lista das turmas com o resumo das UCs; clicar abre as UCs da turma para editar ou marcar. */
function TurmasOfertas({ q, abrir, realizadas, versao }: { q: string; abrir: (t: { id: number; codigo: string }) => void; realizadas: (t: { id: number; codigo: string }) => void; versao: any }) {
  const r = useCarregar<any[]>(() => api.get("/api/turmas-ofertas"), [versao]);
  const termo = q.trim().toLowerCase();
  const itens = (r.dados || []).filter((t) => !termo || `${t.codigo} ${t.nome}`.toLowerCase().includes(termo));
  if (r.carregando && !r.dados) return <p role="status">Carregando as turmas…</p>;
  if (r.erro) return <div className="erro-box">{r.erro}</div>;
  if (!itens.length) return <div className="ci-vazio">Nenhuma turma encontrada.</div>;
  return (
    <>
      <p className="sub">{itens.length} turma(s). Clique numa turma para abrir as UCs dela por cima desta lista, ou marque direto as UCs já realizadas em outro módulo.</p>
      <ul className="to-lista">
        {itens.map((t) => {
          const pct = t.ucs ? Math.round((t.concluidas / t.ucs) * 100) : 0;
          return (
            <li key={t.id} className="to-item">
              <button className="to-abrir" onClick={() => abrir({ id: t.id, codigo: t.codigo })} title="Ver e editar as UCs desta turma">
                <span className="to-nome"><b>{t.codigo}</b><small>{t.nome}</small></span>
                <span className="to-info">
                  {t.modulos ? <span className="to-chip">módulo {t.modulo_atual || 1} de {t.modulos}</span> : null}
                  {t.data_inicio && <span className="mudo">{dataBR(t.data_inicio)} a {dataBR(t.data_fim)}</span>}
                </span>
                <span className="to-ucs">
                  <span className="to-barra" aria-hidden="true"><span style={{ width: `${pct}%` }} /></span>
                  <small><b>{t.a_cursar}</b> a cursar · <b>{t.concluidas}</b> concluída(s){t.em_outro_modulo ? ` (${t.em_outro_modulo} em outro módulo)` : ""} · {t.ucs} UC(s)</small>
                </span>
                <span className="atencao-seta" aria-hidden="true">›</span>
              </button>
              <button className="oferta-btn" onClick={() => realizadas({ id: t.id, codigo: t.codigo })} title="Marcar as UCs que a turma já cursou em outro módulo">✔ UCs já realizadas</button>
            </li>
          );
        })}
      </ul>
    </>
  );
}

/** Pop-up da aba Ofertas: as UCs de uma turma por cima da lista das turmas (editar, histórico, inativar, UCs já realizadas). */
function OfertasDaTurma({ turmaId, ativo, versao, ...acoes }: { turmaId: number; ativo: string; versao: any; editar?: (l: any) => void;
  inativar?: (l: any) => void; historico: (l: any) => void; realizadas: (turmaId: number) => void }) {
  const r = useCarregar<any>(() => api.get(`/api/cadastros/turma_ucs${qs({ turma_id: turmaId, ativo, por_pagina: 200 })}`), [turmaId, ativo, versao]);
  if (r.carregando && !r.dados) return <p role="status">Carregando as UCs da turma…</p>;
  if (r.erro) return <div className="erro-box">{r.erro}</div>;
  return <OfertasLista itens={r.dados?.itens || []} umaTurma cobradas={new Set()} {...acoes} />;
}

/** Vindo do Início ("Precisa de atenção"): as UCs cobradas da turma, o que está errado em cada uma e o botão para ajustar ali mesmo. */
function CobrancaTurma({ cobrar, turmaId, versao, ajustar, podeEditar }: { cobrar: string; turmaId: string | null; versao: any; ajustar: (l: any) => void; podeEditar: boolean }) {
  const casos = cobrar.split(",").map((x) => { const m = x.match(/^(\d+)([af])(s?)$/); return m ? { id: m[1], atrasado: m[2] === "a", sem_horario: !!m[3] } : null; })
    .filter(Boolean) as { id: string; atrasado: boolean; sem_horario: boolean }[];
  const linhas = useCarregar<any[]>(() => Promise.all(casos.map((c) => api.get(`/api/cadastros/turma_ucs${qs({ id: c.id, ativo: "" })}`)
    .then((r: any) => r.itens?.[0]).catch(() => null))), [cobrar, versao]);
  return (
    <section className="cobranca card" aria-label="O que está sendo cobrado">
      <div className="cobranca-cab">
        <b>⏱ O que está sendo cobrado {turmaId && <>da turma <CelulaRef ent="turmas" id={Number(turmaId)} /></>}</b>
        <Link className="btn-link" to="/">← voltar ao Início</Link>
      </div>
      <p className="sub">Ajuste a <b>data-limite</b> (prazo cobrado), a <b>situação</b> (ex.: pendente para o próximo semestre ou cancelada) ou o instrutor preferido.
        Para a UC ganhar horário, gere ou ajuste a grade depois. Sugestões automáticas por caso em <Link to="/gargalos">Riscos e gargalos</Link>.</p>
      <ul className="cobranca-lista">
        {casos.map((c, k) => {
          const l = linhas.dados?.[k];
          return (
            <li key={c.id} className={c.atrasado ? "uc-atrasada" : "uc-curta"}>
              <span className="cobranca-uc">{l ? <CelulaRef ent="ucs" id={l.uc_id} /> : "…"}</span>
              <span className={`atencao-etiqueta forte ${c.atrasado ? "et-erro" : "et-alerta"}`}>{c.atrasado ? "termina depois do prazo" : "folga curta"}</span>
              {c.sem_horario && <span className="atencao-etiqueta">sem horário</span>}
              {l && <span className="mudo">prazo {l.data_limite ? dataBR(l.data_limite) : "do semestre"} · {l.situacao}</span>}
              {l && podeEditar && <button className="btn btn-primario btn-pequeno" onClick={() => ajustar(l)}>✎ Ajustar</button>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Só o nome do instrutor (o rótulo das opções traz a matrícula entre parênteses). */
function NomeInstrutor({ id }: { id: any }) {
  const ops = useOpcoes("instrutores");
  return <>{String(rotuloDe(ops, id) || "").replace(/\s*\([^)]*\)\s*$/, "")}</>;
}

function CelulaRef({ ent, id }: { ent: string; id: any }) {
  const ops = useOpcoes(ent);
  return <>{id == null ? <span className="mudo">—</span> : rotuloDe(ops, id)}</>;
}

// rótulos amigáveis de valores de listas (o banco guarda o código)
const VALOR_ENUM: Record<string, string> = { tecnico: "Técnico (todas as modalidades)", basico: "Básico (só AIB e qualificações)",
  mensalista: "Mensalista", horista: "Horista", em_formacao: "Em formação (legado)", ferias: "Férias", manutencao: "Manutenção",
  pleno: "Sim", parcial: "Em partes", tecnica: "Técnica (só quem marcou no perfil)", transversal: "Transversal (qualquer instrutor)",
  presencial: "Presencial", ead: "EAD (a distância, fora da grade)" };
const rotEnum = (o: any) => VALOR_ENUM[o] ?? o;
const CURTO: Record<string, string> = { tecnico: "Técnico", basico: "Básico", tecnica: "Técnica", transversal: "Transversal" };  // na lista, o rótulo curto

function valorCelula(c: CampoMeta, v: any) {
  if (c.tipo === "enum") return v == null || v === "" ? <span className="mudo">—</span> : <span title={rotEnum(v)}>{CURTO[v] ?? rotEnum(v)}</span>;
  if (c.tipo === "ref" && c.ref) return <CelulaRef ent={c.ref} id={v} />;
  if (c.tipo === "date") return dataBR(v);
  if (c.tipo === "dias") return (v || []).map((d: number) => DIAS[d]?.slice(0, 3)).join(", ");
  if (c.tipo === "dia") return DIAS[v] ?? v;
  if (c.tipo === "time") return v ? String(v).slice(0, 5) : "";
  return fmt(v);
}

const LARGOS = new Set(["multiref", "competencias", "disponibilidade", "jornada"]);

/** Formulário em seções: o essencial de cara, o resto em "Mais opções"; campos que vêm de outro cadastro não aparecem. */
export function Formulario({ meta, valores, setValores }: { meta: EntMeta; valores: any; setValores: (v: any) => void }) {
  const { unidade: unidadeTopo } = useApp();
  const temUnidade = meta.campos.some((c) => c.nome === "unidade_id");
  // com a unidade escolhida no topo, o cadastro novo já nasce nela (o campo nem aparece)
  useEffect(() => {
    if (unidadeTopo && temUnidade && !valores.unidade_id) setValores({ ...valores, unidade_id: Number(unidadeTopo) });
  }, [unidadeTopo, temUnidade, valores.unidade_id]);
  const areas = useOpcoes(meta.chave === "instrutores" || meta.chave === "ambientes" ? "areas" : null) as any[];
  const cursos = useOpcoes(meta.chave === "turmas" ? "cursos" : null) as any[];
  const set = (k: string, v: any) => {
    const n = { ...valores, [k]: v };
    // instrutor: horas por dia acompanham a carga contratual (40 h/sem = 8 h/dia = até 2 turnos), salvo ajuste manual
    if (meta.chave === "instrutores" && k === "carga_horaria_contratual" && !valores.__horas_manual && Number(v) > 0)
      n.max_horas_dia = Math.min(12, Math.max(1, Math.round(Number(v) / 5)));
    // regra dos 90%: aulas em até 9 de 10 turnos (40 h → 36 h) ou 4 de 5 (20 h → 16 h)
    if (meta.chave === "instrutores" && k === "carga_horaria_contratual" && Number(v) > 0) {
      const teto = Math.floor(Math.floor(Number(v) / 4) * 0.9 + 1e-9) * 4;
      if (teto > 0 && (!n.limite_ch_letiva || Number(n.limite_ch_letiva) > teto)) n.limite_ch_letiva = teto;
    }
    if (meta.chave === "instrutores" && (k === "carga_horaria_contratual" || k === "max_horas_dia") && n.jornada) {
      const dois = Number(n.max_horas_dia) >= 8;
      if (dois !== (n.jornada.length === 2)) { n.jornada = ""; n.__disp = true; }  // a jornada antiga não vale mais: escolher de novo
    }
    // UC: total = EaD + presencial; a parcela que falta é calculada e a modalidade sai das cargas
    if (meta.chave === "ucs" && ["carga_horaria_total", "carga_horaria_ead", "carga_horaria_presencial", "modalidade"].includes(k)) {
      const num = (x: any) => (x === "" || x == null ? null : Number(x));
      const t = num(n.carga_horaria_total);
      if (k === "modalidade" && t != null) {
        if (v === "presencial") { n.carga_horaria_ead = 0; n.carga_horaria_presencial = t; }
        if (v === "ead") { n.carga_horaria_ead = t; n.carga_horaria_presencial = 0; }
      } else if (t != null) {
        if (k === "carga_horaria_ead" && num(v) != null) n.carga_horaria_presencial = Math.max(0, t - Number(v));
        else if (k === "carga_horaria_presencial" && num(v) != null) n.carga_horaria_ead = Math.max(0, t - Number(v));
        else if (k === "carga_horaria_total") n.carga_horaria_presencial = Math.max(0, t - (num(n.carga_horaria_ead) ?? 0));
        const e = num(n.carga_horaria_ead) ?? 0, p = num(n.carga_horaria_presencial) ?? 0;
        n.modalidade = p <= 0 ? "ead" : e <= 0 ? "presencial" : "semipresencial";
      }
    }
    if (k === "max_horas_dia") n.__horas_manual = true;
    // instrutor e sala: a unidade é a da área principal
    if (k === "area_id" && (meta.chave === "instrutores" || meta.chave === "ambientes")) {
      const a = areas.find((x: any) => String(x.id) === String(v));
      if (a?.unidade_id) n.unidade_id = a.unidade_id;
    }
    // turma: a unidade (e os turnos possíveis) vêm do curso
    if (k === "curso_id" && meta.chave === "turmas") {
      const c = cursos.find((x: any) => String(x.id) === String(v));
      if (c?.unidade_id && String(c.unidade_id) !== String(valores.unidade_id)) { n.unidade_id = c.unidade_id; n.turno_id = ""; }
      n.matriz_id = "";  // a versão (PAGANTE, SEDU, SESI, EMP, QGR…) é do curso escolhido
      if (c?.ofertas && n._tipo_oferta && !c.ofertas.includes(n._tipo_oferta)) n._tipo_oferta = "";
    }
    setValores(n);
  };
  const setVarios = (o: Record<string, any>) => setValores({ ...valores, ...o });
  const unidadeAuto = meta.chave === "instrutores" || meta.chave === "ambientes";
  const editaveis = meta.campos.filter((c) => !c.somente_leitura && !(c.nome === "id" && meta.pk.length === 1) && c.secao !== "auto"
    && !(valores.todas_areas && (c.nome === "area_id" || c.nome === "areas_ids"))
    && !(unidadeAuto && c.nome === "unidade_id" && !valores.todas_areas)
    && !(unidadeTopo && c.nome === "unidade_id"));
  // unidade de contexto (para listar só turnos e áreas da unidade certa)
  const unidadeCtx = valores.unidade_id || (meta.chave === "turmas" ? cursos.find((x: any) => String(x.id) === String(valores.curso_id))?.unidade_id : undefined);
  const render = (c: CampoMeta) => {
    if (c.tipo === "competencias") return <CompetenciasUCs key={c.nome} valores={valores} set={(v) => set("ucs_competencia", v)} />;
    if (c.tipo === "jornada") return <JornadaInstrutor key={c.nome} valores={valores} setVarios={setVarios} />;
    if (c.nome === "matriz_id" && meta.chave === "turmas") return <VersaoDoCurso key={c.nome} c={c} cursoId={valores.curso_id} v={valores.matriz_id}
      set={(v, pub) => {
        // a versão é escolhida por quem cadastra; a oferta só se preenche sozinha sem dúvida (regra única do backend:
        // registro.oferta_sugerida — EMP em curso técnico → AIT, SESI → HTI; aprendizagem genérica: quem cadastra escolhe AIB ou AIT)
        const cur = cursos.find((x: any) => String(x.id) === String(valores.curso_id));
        const ok = (t: string) => !cur?.ofertas || cur.ofertas.includes(t);
        const tipo = valores._tipo_oferta && ok(valores._tipo_oferta) ? valores._tipo_oferta : "";
        setVarios({ matriz_id: v, _tipo_oferta: tipo || cur?.oferta_por_publico?.[String(pub || "").toUpperCase()] || "" });
      }} />;
    if (c.nome === "_tipo_oferta" && meta.chave === "turmas") {
      const cur = cursos.find((x: any) => String(x.id) === String(valores.curso_id));
      const perm: string[] | null = cur?.ofertas || null;
      const ops = (c.opcoes || []).filter((o: any) => !perm || perm.includes(o.valor) || o.valor === valores._tipo_oferta);
      const travado = !valores.curso_id || !valores.matriz_id;
      return <Campo key={c.nome} rotulo={c.rotulo} ajuda={perm ? `Curso ${cur?.tipo || ""}: ${perm.join(", ")}` : c.ajuda}>
        <select value={valores._tipo_oferta || ""} disabled={travado} onChange={(e) => set("_tipo_oferta", e.target.value)}>
          <option value="">{!valores.curso_id ? "Escolha o curso primeiro" : !valores.matriz_id ? "Escolha o público / versão primeiro" : "—"}</option>
          {ops.map((o: any) => <option key={o.valor} value={o.valor}>{o.rotulo}</option>)}</select></Campo>;
    }
    if (c.nome === "instrutor_preferido_id" && meta.chave === "turma_ucs") return <InstrutorDaUC key={c.nome} c={c} turmaId={valores.turma_id}
      ucId={valores.uc_id} v={valores.instrutor_preferido_id} set={(v) => set(c.nome, v)} />;
    return <CampoEntrada key={c.nome} c={c} v={valores[c.nome]} set={(v) => set(c.nome, v)} unidadeId={unidadeCtx}
      excluir={c.nome === "areas_ids" ? valores.area_id : undefined} />;
  };
  const principais = editaveis.filter((c) => (c.secao || "principal") === "principal");
  const avancados = editaveis.filter((c) => c.secao === "avancado");
  return (
    <>
      <div className="form-grid">{principais.filter((c) => !LARGOS.has(c.tipo)).map(render)}</div>
      {meta.chave === "turmas" && <PreviaCodigoTurma valores={valores} />}
      {principais.filter((c) => LARGOS.has(c.tipo)).map((c) => <div key={c.nome} className="campo-largo">{render(c)}</div>)}
      {avancados.length > 0 && <details className="mais-opcoes">
        <summary>Mais opções <small className="mudo">({avancados.length} campos opcionais)</small></summary>
        <div className="form-grid">{avancados.filter((c) => !LARGOS.has(c.tipo)).map(render)}</div>
        {avancados.filter((c) => LARGOS.has(c.tipo)).map((c) => <div key={c.nome} className="campo-largo">{render(c)}</div>)}
      </details>}
    </>
  );
}

/** Instrutor preferido da oferta (turma × UC): só quem é da área da turma e marcou que dá a UC; mostra só o nome. */
function InstrutorDaUC({ c, turmaId, ucId, v, set }: { c: CampoMeta; turmaId: any; ucId: any; v: any; set: (v: any) => void }) {
  const r = useCarregar<any[]>(() => (turmaId && ucId ? api.get(`/api/turmas/${turmaId}/ucs/${ucId}/instrutores`) : Promise.resolve([])), [turmaId, ucId]);
  const todos = useOpcoes(v && r.dados && !r.dados.some((x) => String(x.id) === String(v)) ? "instrutores" : null) as any[];
  const atual = v && r.dados && !r.dados.some((x) => String(x.id) === String(v)) ? todos.find((x: any) => String(x.id) === String(v)) : null;
  const lista = r.dados || [];
  return (
    <Campo rotulo={c.rotulo} ajuda={!turmaId || !ucId ? "Escolha a turma e a UC primeiro." : r.carregando ? "Carregando…"
      : lista.length ? "Só instrutores da área da turma que marcaram que dão esta UC." : "Nenhum instrutor da área marcou que dá esta UC."}>
      <select value={v || ""} disabled={!turmaId || !ucId} onChange={(e) => set(e.target.value ? Number(e.target.value) : null)}>
        <option value="">— sem preferência</option>
        {lista.map((x) => <option key={x.id} value={x.id}>{x.nome}{x.parcial ? " (em partes)" : ""}</option>)}
        {atual && <option value={v}>{String(atual.rotulo || "").replace(/\s*\([^)]*\)\s*$/, "")} (atual — fora da área ou sem a UC)</option>}
      </select>
    </Campo>
  );
}

/** Valores iniciais de um registro novo (ex.: turma já com as datas do semestre selecionado). */
function novoPadrao(ent: string, cenario: any): any {
  if (ent === "turmas") return { dias_possiveis: [0, 1, 2, 3, 4], data_inicio: cenario?.periodo_inicio || "", data_fim: cenario?.periodo_fim || "" };
  if (ent === "instrutores") return { carga_horaria_contratual: 40, max_horas_dia: 8, limite_ch_letiva: 36, disp_dias: [0, 1, 2, 3, 4], ucs_competencia: [] };
  return {};
}

function CampoEntrada({ c, v, set, unidadeId, excluir }: { c: CampoMeta; v: any; set: (v: any) => void; unidadeId?: any; excluir?: any }) {
  const todas = useOpcoes(c.tipo === "ref" || c.tipo === "multiref" ? c.ref : null);
  // a área precisa ser da mesma unidade do cadastro
  const { unidade: unidadeTopo } = useApp();
  const unidadesOps = useOpcoes(c.nome === "area_id" && !unidadeTopo ? "unidades" : null);
  const porUnidade = (c.ref === "areas" && c.nome !== "area_id") || c.ref === "turnos" || c.ref === "periodos";
  const ops = (porUnidade && unidadeId ? todas.filter((o: any) => String(o.unidade_id) === String(unidadeId)) : todas)
    .filter((o: any) => excluir == null || String(o.id) !== String(excluir))
    // área principal: todas as áreas, com a unidade (a unidade do cadastro vem dela)
    .map((o: any) => c.nome === "area_id" && o.unidade_id && !unidadeTopo ? { ...o, rotulo: `${o.rotulo} – ${(unidadesOps.find((u) => u.id === o.unidade_id)?.rotulo || "").replace("Unidade ", "")}` } : o);
  const rotulo = c.rotulo;
  let input;
  switch (c.tipo) {
    case "bool":
      input = <input type="checkbox" checked={!!v} onChange={(e) => set(e.target.checked)} />;
      break;
    case "int": case "number":
      input = <input type="number" step={c.tipo === "int" ? 1 : "any"} value={v ?? ""} onChange={(e) => set(e.target.value)} />;
      break;
    case "date":
      input = <input type="date" value={v ? String(v).slice(0, 10) : ""} onChange={(e) => set(e.target.value)} />;
      break;
    case "datetime":
      input = <input type="datetime-local" value={v ? String(v).slice(0, 16) : ""} onChange={(e) => set(e.target.value)} />;
      break;
    case "time":
      input = <input type="time" value={v ? String(v).slice(0, 5) : ""} onChange={(e) => set(e.target.value)} />;
      break;
    case "text":
      input = <textarea rows={2} value={v ?? ""} onChange={(e) => set(e.target.value)} />;
      break;
    case "oferta":
      input = <><input list={`lista-${c.nome}`} value={v ?? ""} placeholder="HTC, AIT, AIB, EMP…" onChange={(e) => set(e.target.value.toUpperCase())} />
        <datalist id={`lista-${c.nome}`}>{(c.opcoes || []).map((o: any) => <option key={o.valor} value={o.valor}>{o.rotulo}</option>)}</datalist></>;
      break;
    case "enum":
      input = <select value={v ?? ""} onChange={(e) => set(e.target.value)}><option value="">—</option>{c.opcoes!.map((o) => <option key={o} value={o}>{rotEnum(o)}</option>)}</select>;
      break;
    case "dia":
      input = <select value={v ?? ""} onChange={(e) => set(e.target.value)}><option value="">—</option>{DIAS.map((d, i) => <option key={i} value={i}>{d}</option>)}</select>;
      break;
    case "dias": {
      const sel: number[] = v || [];
      input = <div className="checks">{DIAS.map((d, i) => (
        <label key={i}><input type="checkbox" checked={sel.includes(i)} onChange={(e) => set(e.target.checked ? [...sel, i].sort() : sel.filter((x) => x !== i))} /> {d.slice(0, 3)}</label>))}</div>;
      break;
    }
    case "ref":
      input = <select value={v ?? ""} onChange={(e) => set(e.target.value)}><option value="">—</option>{ops.map((o) => <option key={o.id} value={o.id}>{o.rotulo}</option>)}</select>;
      break;
    case "multiref": {
      const sel: number[] = (v || []).map(Number);
      input = <div className="checks">{ops.map((o) => (
        <label key={o.id}><input type="checkbox" checked={sel.includes(Number(o.id))} onChange={(e) => set(e.target.checked ? [...sel, Number(o.id)] : sel.filter((x) => x !== Number(o.id)))} /> {o.rotulo}</label>))}</div>;
      break;
    }
    default:
      input = <input type="text" value={v ?? ""} onChange={(e) => set(e.target.value)} />;
  }
  return <Campo rotulo={rotulo + (c.pessoal ? " (dado pessoal)" : "")} obrigatorio={c.obrigatorio || c.nome === "_numero"} ajuda={c.ajuda}>{input}</Campo>;
}

export function ListaEntidade({ ent }: { ent: string }) {
  const metas = useMeta();
  const meta = metas.find((m) => m.chave === ent);
  const { pode, aviso, cenario, auth, unidade: unidadeTopo } = useApp();
  const [sp] = useSearchParams();
  const [q, setQ] = useState("");
  const [pagina, setPagina] = useState(1);
  const [ativo, setAtivo] = useState<string>("true");
  const filtrosUrl = () => ({ ...(sp.get("id") ? { id: sp.get("id")! } : {}), ...(ent === "turma_ucs" && sp.get("turma_id") ? { turma_id: sp.get("turma_id")! } : {}) }) as Record<string, string>;
  const [filtros, setFiltros] = useState<Record<string, string>>(filtrosUrl);
  const [edicao, setEdicao] = useState<any | null>(null);
  const [erro, setErro] = useState<any>(null);
  const [historico, setHistorico] = useState<any[] | null>(null);
  const [duplicar, setDuplicar] = useState<any | null>(null);
  const [realizadas, setRealizadas] = useState<{ id: number; codigo?: string } | null>(null);
  const [turmaPop, setTurmaPop] = useState<{ id: number; codigo: string } | null>(null);  // aba Ofertas: UCs da turma em pop-up
  const [acesso, setAcesso] = useState<any | null>(null);
  const [perfil, setPerfil] = useState<number | null>(() => Number(new URLSearchParams(location.search).get("perfil")) || null);
  const abaPerfil = new URLSearchParams(location.search).get("perfil_aba") || undefined;
  const [visao, setVisao] = useState<"cartoes" | "tabela">("cartoes");
  const equipe = useCarregar<any>(() => (ent === "instrutores" ? api.get("/api/aderencia/equipe") : Promise.resolve(null)), [ent, unidadeTopo]);
  const adPor: Record<number, any> = useMemo(() => Object.fromEntries((equipe.dados?.instrutores || []).map((x: any) => [x.instrutor_id, x])), [equipe.dados]);
  const resumo = useCarregar<any>(() => (ent === "instrutores" ? api.get(`/api/instrutores/resumo${qs({ cenario_id: cenario?.id })}`) : Promise.resolve(null)), [ent, unidadeTopo, cenario?.id]);
  const [ordem, setOrdem] = useState("nome");
  const [rapido, setRapido] = useState("");
  useEffect(() => { setPagina(1); setFiltros(filtrosUrl()); }, [ent, sp]);
  const porPagina = ent === "instrutores" ? 60 : ent === "turmas" || ent === "turma_ucs" ? 100 : 25;
  const lista = useCarregar(() => api.get(`/api/cadastros/${ent}${qs({ q, pagina, por_pagina: porPagina, ativo: meta?.inativavel ? ativo : "", ...filtros })}`),
    [ent, q, pagina, ativo, JSON.stringify(filtros), meta?.inativavel]);
  // ?id=…&editar=1 (vindo de outra aba, ex.: disponibilidade): abre a edição do registro
  useEffect(() => {
    const itens = lista.dados?.itens;
    if (sp.get("editar") && sp.get("id") && itens?.length === 1 && String(itens[0].id) === sp.get("id") && !edicao) setEdicao({ ...itens[0] });
  }, [lista.dados]);
  const colunas = useMemo(() => [...(meta?.campos || [])].sort((a, b) => Number(!["codigo", "matricula", "nome"].includes(a.nome)) - Number(!["codigo", "matricula", "nome"].includes(b.nome))).filter((c) => !OCULTAR_LISTA.has(c.nome) && !LARGOS.has(c.tipo) && !c.nome.startsWith("_") && c.tipo !== "oferta")
    .filter((c) => !(unidadeTopo && c.nome === "unidade_id"))  // unidade já escolhida no topo: coluna redundante
    .slice(0, 9).map((c) => ({
    chave: c.nome, rotulo: ent === "turmas" && c.nome === "matriz_id" ? "Versão do PPC" : c.rotulo,
    render: (l: any) => ent === "turmas" && c.nome === "matriz_id"
      ? (l._versao_ppc ? <span className="tag-ppc" title={l._publico ? `Público ${l._publico}` : "Versão para todos os públicos"}>{l._versao_ppc}</span> : <span className="mudo">—</span>)
      : valorCelula(c, l[c.nome]),
  })), [meta, unidadeTopo, ent]);
  const refsFiltro = (meta?.campos || []).filter((c) => (c.tipo === "ref" || c.tipo === "enum") && !(unidadeTopo && c.nome === "unidade_id") && !(ent === "turmas" && c.nome === "matriz_id")).slice(0, 3);
  if (!meta) return <p>Carregando…</p>;

  const salvar = async () => {
    setErro(null);
    try {
      const novo = edicao.__novo;
      if (ent === "instrutores" && (edicao.__novo || edicao.__disp) && !edicao.jornada && !edicao.disp_personalizada) {
        setErro(new Error("Escolha os turnos de trabalho do instrutor (M, V ou N; com 40 h, MV ou VN).")); return;
      }
      const corpo = { ...edicao };
      delete corpo.__novo;
      if (!corpo.__disp) { delete corpo.disp_turnos; delete corpo.disp_dias; delete corpo.jornada; delete corpo.disp_sabado; }  // só regrava a disponibilidade se foi alterada
      delete corpo.__disp;
      delete corpo.__horas_manual;
      const salvo = novo ? await api.post(`/api/cadastros/${ent}`, corpo) : await api.put(`/api/cadastros/${ent}/${idDe(meta, edicao)}`, corpo);
      invalidarOpcoes(ent);
      if (ent === "turmas" && novo) {
        const ep = await api.get(`/api/epis-turmas?turma_id=${salvo.id}`).catch(() => null);
        const cfg = await api.get(`/api/cursos/${salvo.curso_id}/epi-config`).catch(() => null);
        aviso(ep?.itens?.length ? `Turma ${salvo.codigo} criada. ${ep.itens.length} EPI(s) do curso entraram no controle de entregas (menu EPIs das turmas).`
          : cfg?.dispensa_epi ? `Turma ${salvo.codigo} criada (o curso não precisa de EPI).`
          : `Turma ${salvo.codigo} criada. O curso ainda não tem lista de EPIs: monte-a em EPIs das turmas → Lista de EPIs por curso.`);
      } else aviso("Registro salvo.");
      setEdicao(null);
      lista.recarregar();
    } catch (e) { setErro(e); }
  };
  const alternarAtivo = async (l: any) => {
    const motivo = l.ativo ? prompt("Motivo da inativação (opcional):") : null;
    try {
      await api.post(`/api/cadastros/${ent}/${idDe(meta, l)}/${l.ativo ? "inativar" : "reativar"}`, { motivo });
      invalidarOpcoes(ent);
      lista.recarregar();
    } catch (e: any) { aviso(e.message, "erro"); }
  };
  const excluir = async (l: any) => {
    if (!confirm("Excluir este vínculo?")) return;
    try { await api.del(`/api/cadastros/${ent}/${idDe(meta, l)}`); lista.recarregar(); } catch (e: any) { aviso(e.message, "erro"); }
  };
  const verHistorico = async (l: any) => setHistorico(await api.get(`/api/cadastros/${ent}/${idDe(meta, l)}/historico`));
  const editavel = pode("cadastros.editar");
  const acoesLinha = (l: any) => <>
            {editavel && ent !== "areas" && <button className="btn-link" onClick={() => { setErro(null); setEdicao({ ...l }); }}>Editar</button>}
            {editavel && meta.inativavel && <button className="btn-link" onClick={() => alternarAtivo(l)}>{l.ativo ? "Inativar" : "Reativar"}</button>}
            {editavel && !meta.inativavel && !meta.fixa && <button className="btn-link" onClick={() => excluir(l)}>Excluir</button>}
            {ent === "instrutores" && (l._acesso_portal
              ? <Badge tipo="ok">portal ✓</Badge>
              : pode("usuarios.gerenciar") && <button className="btn-link" onClick={() => setAcesso({ id: l.id, nome: l.nome, email: l.email || "", senha: "" })}>Acesso ao portal</button>)}
            {ent === "instrutores" && l.atualizado_pelo_instrutor_em && <Badge tipo="info">atualizado pelo instrutor em {new Date(l.atualizado_pelo_instrutor_em).toLocaleDateString("pt-BR")}</Badge>}
            {ent === "turmas" && <button className="btn-link" onClick={() => setRealizadas({ id: l.id, codigo: l.codigo })}
              title="Marcar as UCs que a turma já cursou em outro módulo (não serão programadas de novo)">✔ UCs já realizadas</button>}
            {editavel && ent === "turmas" && <button className="btn-link" onClick={() => setDuplicar({ id: l.id, codigo: `${l.codigo}-COPIA`, nome: `${l.nome} (cópia)` })}>Duplicar</button>}
            {editavel && ent === "matrizes" && <button className="btn-link" onClick={async () => {
              const v = prompt("Identificação da nova versão da matriz:");
              if (!v) return;
              try { await api.post(`/api/cadastros/matrizes/${l.id}/nova_versao`, { versao: v }); aviso("Nova versão criada (UCs, competências e requisitos copiados)."); lista.recarregar(); }
              catch (e: any) { aviso(e.message, "erro"); }
            }}>Nova versão</button>}
            {l.id != null && <button className="btn-link" onClick={() => verHistorico(l)}>Histórico</button>}
            {meta.inativavel && !l.ativo && <Badge tipo="alerta">inativo</Badge>}
  </>;

  return (
    <div>
      {ent === "turma_ucs" && sp.get("cobrar") && <CobrancaTurma cobrar={sp.get("cobrar")!} turmaId={sp.get("turma_id")} versao={lista.dados}
        ajustar={(l) => setEdicao({ ...l })} podeEditar={pode("cadastros.editar")} />}
      <div className={`filtros ${ent === "turma_ucs" ? "filtros-ofertas" : ""}`}>
        <input type="search" placeholder={`Pesquisar ${meta.busca.join(", ") || ""}`} aria-label="Pesquisar" value={q} onChange={(e) => { setQ(e.target.value); setPagina(1); }} />
        {meta.inativavel && (
          <select aria-label="Situação" value={ativo} onChange={(e) => setAtivo(e.target.value)}>
            <option value="true">Ativos</option><option value="false">Inativos</option><option value="">Todos</option>
          </select>
        )}
        {refsFiltro.map((c) => <FiltroRef key={c.nome} c={c} valor={filtros[c.nome] || ""} mudar={(v) => { setFiltros({ ...filtros, [c.nome]: v }); setPagina(1); }} />)}
        {filtros.id && <button className="chip" onClick={() => setFiltros({})}>Registro #{filtros.id} ✕</button>}
        {editavel && !meta.fixa && <button className="btn btn-primario" onClick={() => { setErro(null); setEdicao({ __novo: true, ...novoPadrao(ent, cenario) }); }}>+ Novo</button>}
        {meta.fixa && <span className="sub">🔒 Cadastro fixo da instituição: não é possível incluir, excluir ou renomear.</span>}
      </div>
      {lista.erro && <div className="erro-box">{lista.erro}</div>}
      {ent === "instrutores" && equipe.dados && <ResumoEquipe e={equipe.dados} visao={visao} setVisao={setVisao} itens={lista.dados?.itens || []} r={resumo.dados || {}} />}
      {ent === "instrutores" && visao === "cartoes" && <div className="ci-barra">
        <div className="ci-rapidos" role="group" aria-label="Filtro rápido">
          {[["", "Todos"], ["alertas", "⚠ Com alertas"], ["mensalista", "Mensalistas"], ["horista", "Horistas"], ["pdi", "Com PDI em aberto"]].map(([k, rot]) => (
            <button key={k} className={`chip-filtro ${rapido === k ? "on" : ""}`} onClick={() => setRapido(k)}>{rot}</button>))}
        </div>
        <label className="mudo">Ordenar por <select value={ordem} onChange={(e) => setOrdem(e.target.value)} aria-label="Ordenar instrutores">
          <option value="nome">Nome</option><option value="aderencia_menor">Menor aderência</option><option value="aderencia_maior">Maior aderência</option>
          <option value="ocupacao_maior">Mais aulas na semana</option><option value="ocupacao_menor">Menos aulas na semana</option><option value="alertas">Alertas primeiro</option>
        </select></label>
      </div>}
      {ent === "turmas" && <div className="tc-visao" role="group" aria-label="Forma de exibir">
        <button className={`chip-filtro ${visao === "cartoes" ? "on" : ""}`} onClick={() => setVisao("cartoes")}>▦ Cartões</button>
        <button className={`chip-filtro ${visao === "tabela" ? "on" : ""}`} onClick={() => setVisao("tabela")}>☰ Tabela</button>
      </div>}
      {ent === "turmas" && visao === "cartoes" ? <TurmasCartoes itens={lista.dados?.itens || []} acoes={acoesLinha}
        editar={editavel ? (l) => { setErro(null); setEdicao({ ...l }); } : undefined} />
      : ent === "instrutores" && visao === "cartoes" ? <div className="grade-inst">
        {ordenarInstrutores((lista.dados?.itens || []).filter((l: any) => {
          const r = resumo.dados?.[l.id];
          return !rapido || (rapido === "alertas" ? r?.alertas?.length : rapido === "pdi" ? r?.pdi?.abertos : l.modalidade === rapido);
        }), ordem, adPor, resumo.dados || {}).map((l: any) => <CartaoInstrutor key={l.id} l={l} ad={adPor[l.id]} r={resumo.dados?.[l.id]} abrir={() => setPerfil(l.id)}
          acoes={<>
            {editavel && <button className="btn-link" onClick={() => { setErro(null); setEdicao({ ...l }); }}>Editar</button>}
            {!l._acesso_portal && pode("usuarios.gerenciar") && <button className="btn-link" onClick={() => setAcesso({ id: l.id, nome: l.nome, email: l.email || "", senha: "" })}>Acesso ao portal</button>}
            <button className="btn-link" onClick={() => verHistorico(l)}>Histórico</button>
            {editavel && <button className="btn-link ci-inativar" onClick={() => alternarAtivo(l)}>{l.ativo ? "Inativar" : "Reativar"}</button>}
          </>} />)}
        {lista.dados && !lista.dados.itens.filter((l: any) => { const r = resumo.dados?.[l.id];
          return !rapido || (rapido === "alertas" ? r?.alertas?.length : rapido === "pdi" ? r?.pdi?.abertos : l.modalidade === rapido); }).length &&
          <div className="ci-vazio">{rapido === "alertas" ? "✔ Nenhum instrutor com alerta: disponibilidade, certificações, termos e PDI em dia." : "Nenhum instrutor neste filtro."}</div>}
      </div> : ent === "turma_ucs" && !filtros.turma_id && !filtros.id ? <TurmasOfertas q={q} abrir={setTurmaPop}
        realizadas={(t) => setRealizadas(t)} versao={lista.dados} />
      : ent === "turma_ucs" ? <OfertasLista itens={lista.dados?.itens || []} umaTurma={!!filtros.turma_id}
        cobradas={new Set((sp.get("cobrar") || "").split(",").map((x) => x.replace(/\D/g, "")).filter(Boolean))}
        editar={editavel ? (l) => { setErro(null); setEdicao({ ...l }); } : undefined}
        inativar={editavel ? alternarAtivo : undefined} historico={verHistorico} realizadas={(id) => setRealizadas({ id })}
        voltar={filtros.turma_id ? () => { const { turma_id: _t, ...resto } = filtros; setFiltros(resto); setPagina(1); } : undefined} />
      : <Tabela colunas={[...(ent === "instrutores" ? [{
        chave: "_ader", rotulo: "Aderência", render: (l: any) => adPor[l.id] ? <button className="btn-link sem-sublinhado" onClick={(e) => { e.stopPropagation(); setPerfil(l.id); }}>
          <Anel valor={adPor[l.id].geral} tamanho={40} /></button> : "—",
      }] : []), ...colunas, {
        chave: "_acoes", rotulo: "Ações", render: (l: any) => (
          <div className="acoes-linha" onClick={(e) => e.stopPropagation()}>{acoesLinha(l)}          </div>
        ),
      }]} linhas={lista.dados?.itens || []} chave={(l) => idDe(meta, l)} aoClicar={ent === "instrutores" ? (l: any) => setPerfil(l.id) : undefined} />}
      {ent === "instrutores" && <PerfilInstrutor id={perfil} abaInicial={abaPerfil} fechar={() => { setPerfil(null); equipe.recarregar(); resumo.recarregar(); }}
        editar={editavel ? () => { const l = (lista.dados?.itens || []).find((x: any) => x.id === perfil); setPerfil(null); if (l) { setErro(null); setEdicao({ ...l }); } } : undefined} />}
      {lista.dados && !(ent === "turma_ucs" && !filtros.turma_id && !filtros.id) && <Paginacao pagina={pagina} total={lista.dados.total} porPagina={porPagina} mudar={setPagina} />}
      <Modal titulo={`Ofertas da turma ${turmaPop?.codigo || ""}`} aberto={!!turmaPop && !edicao && !historico && !realizadas} fechar={() => setTurmaPop(null)} largo>
        {turmaPop && <OfertasDaTurma turmaId={turmaPop.id} ativo={meta.inativavel ? ativo : ""} versao={lista.dados}
          editar={editavel ? (l) => { setErro(null); setEdicao({ ...l }); } : undefined}
          inativar={editavel ? alternarAtivo : undefined} historico={verHistorico} realizadas={(id) => setRealizadas({ id, codigo: turmaPop.codigo })} />}
      </Modal>
      <UcsRealizadas turma={realizadas} fechar={() => setRealizadas(null)} salvou={lista.recarregar} />
      <Modal titulo={edicao?.__novo ? `Novo — ${meta.rotulo}` : `Editar — ${meta.rotulo}`} aberto={!!edicao} fechar={() => setEdicao(null)} largo>
        {edicao && <>
          <Formulario meta={meta} valores={edicao} setValores={setEdicao} />
          {ent === "turmas" && edicao.__novo && <p className="sub">As ofertas (turma × UC) da matriz serão criadas automaticamente como “previstas”.</p>}
          {ent === "turmas" && <PreviaEpis cursoId={edicao.curso_id} alunos={edicao.qtd_alunos} inicio={edicao.data_inicio} />}
          <Erro erro={erro} />
          <div className="rodape-modal"><button className="btn" onClick={() => setEdicao(null)}>Cancelar</button><button className="btn btn-primario" onClick={salvar}>Salvar</button></div>
        </>}
      </Modal>
      <Modal titulo={`Acesso ao portal — ${acesso?.nome || ""}`} aberto={!!acesso} fechar={() => setAcesso(null)}>
        {acesso && <>
          <p className="sub">O instrutor entra com este e-mail e só vê os próprios dados, turmas e horários. O que ele atualizar aparece direto neste cadastro.</p>
          <Campo rotulo="E-mail de login" obrigatorio><input type="email" value={acesso.email} onChange={(e) => setAcesso({ ...acesso, email: e.target.value })} /></Campo>
          {auth?.modo === "supabase" ? <p className="sub">Ele recebe um convite por e-mail para criar a própria senha.</p> :
            <Campo rotulo="Senha inicial" obrigatorio ajuda="Mínimo de 8 caracteres. Entregue ao instrutor; ele pode trocá-la no menu do perfil.">
              <input type="text" autoComplete="off" value={acesso.senha} onChange={(e) => setAcesso({ ...acesso, senha: e.target.value })} /></Campo>}
          <div className="rodape-modal"><button className="btn" onClick={() => setAcesso(null)}>Cancelar</button><button className="btn btn-primario" onClick={async () => {
            try {
              const r = await api.post(`/api/instrutores/${acesso.id}/acesso`, { email: acesso.email, senha: acesso.senha });
              aviso(r.convite ? (r.convite.enviado ? "Convite enviado por e-mail." : `Acesso criado; convite não enviado: ${r.convite.erro}`) : "Acesso criado. Informe o e-mail e a senha inicial ao instrutor.");
              setAcesso(null); lista.recarregar();
            } catch (e: any) { aviso(e.message, "erro"); }
          }}>Liberar acesso</button></div>
        </>}
      </Modal>
      <Modal titulo="Duplicar turma" aberto={!!duplicar} fechar={() => setDuplicar(null)}>
        {duplicar && <>
          <Campo rotulo="Novo código" obrigatorio><input value={duplicar.codigo} onChange={(e) => setDuplicar({ ...duplicar, codigo: e.target.value })} /></Campo>
          <Campo rotulo="Novo nome"><input value={duplicar.nome} onChange={(e) => setDuplicar({ ...duplicar, nome: e.target.value })} /></Campo>
          <div className="rodape-modal"><button className="btn btn-primario" onClick={async () => {
            try { await api.post(`/api/cadastros/turmas/${duplicar.id}/duplicar`, { codigo: duplicar.codigo, nome: duplicar.nome }); aviso("Turma duplicada; edite os parâmetros antes de gerar horários."); setDuplicar(null); lista.recarregar(); }
            catch (e: any) { aviso(e.message, "erro"); }
          }}>Duplicar</button></div>
        </>}
      </Modal>
      <Modal titulo="Histórico de alterações" aberto={!!historico} fechar={() => setHistorico(null)} largo>
        <Tabela colunas={[{ chave: "em", rotulo: "Quando", render: (h: any) => new Date(h.em).toLocaleString("pt-BR") }, { chave: "usuario", rotulo: "Usuário" },
          { chave: "acao", rotulo: "Ação" }, { chave: "motivo", rotulo: "Motivo" },
          { chave: "dif", rotulo: "Alterações", render: (h: any) => <Diferenca antes={h.antes} depois={h.depois} /> }]} linhas={historico || []} chave={(_h, i) => i} />
      </Modal>
    </div>
  );
}

export function Diferenca({ antes, depois }: { antes: any; depois: any }) {
  if (!antes) return <small>{depois ? "registro criado" : ""}</small>;
  const ch = Object.keys(depois || {}).filter((k) => JSON.stringify(antes?.[k]) !== JSON.stringify(depois?.[k]) && k !== "atualizado_em");
  return <small>{ch.map((k) => <div key={k}><b>{k}</b>: {fmt(antes?.[k])} → {fmt(depois?.[k])}</div>)}</small>;
}

function FiltroRef({ c, valor, mudar }: { c: CampoMeta; valor: string; mudar: (v: string) => void }) {
  const ops = useOpcoes(c.tipo === "ref" ? c.ref : null);
  const lista = c.tipo === "enum" ? (c.opcoes || []).map((o) => ({ id: o, rotulo: rotEnum(o) })) : ops;
  return (
    <select aria-label={`Filtrar por ${c.rotulo}`} value={valor} onChange={(e) => mudar(e.target.value)}>
      <option value="">{c.rotulo}: todos</option>
      {lista.map((o) => <option key={o.id} value={o.id}>{o.rotulo}</option>)}
    </select>
  );
}

const ROTULO_ABA: Record<string, string> = { disponibilidade_instrutores: "Disponibilidade e termos de horas", observacoes: "💬 Observações dos instrutores", estrutura: "🧭 Navegar por área", epis: "🦺 EPIs das turmas", cursos: "Lista de cursos",
  matrizes: "Versões e UCs", ucs: "Lista de UCs" };

/** Explica o portal do instrutor e leva aos acessos em lote (Usuários → Acessos da equipe). */
function AcessosPortal() {
  const { pode } = useApp();
  if (!pode("usuarios.gerenciar")) return null;
  return (
    <div className="importar-rapido">
      <div><b>Portal do instrutor</b><br /><small className="mudo">Cada instrutor pode entrar com o próprio login para atualizar áreas, UCs, disponibilidade e certificações,
        ver as turmas e horários dele e enviar observações. Use “Acesso ao portal” na linha do instrutor, ou crie o de todos de uma vez.</small></div>
      <Link className="btn btn-primario" to="/usuarios?aba=equipe">Criar o login de todos</Link>
    </div>
  );
}

const IMPORTACAO: Record<string, { tipo: string; titulo: string; texto: string }> = {
  cursos: { tipo: "estrutura_curricular", titulo: "Cadastre tudo por planilha", texto: "Uma linha por UC: o curso, a matriz e as UCs são criados e ligados automaticamente." },
  ucs: { tipo: "estrutura_curricular", titulo: "Cadastre tudo por planilha", texto: "Uma linha por UC: o curso, a matriz e as UCs são criados e ligados automaticamente." },
  ambientes: { tipo: "ambientes", titulo: "Cadastre as salas por planilha", texto: "Uma linha por sala/laboratório, com tipo, capacidade e áreas (ou TODAS)." },
  instrutores: { tipo: "levantamento_instrutores", titulo: "Levantamento de instrutores", texto: "Uma linha por instrutor: áreas, turnos e dias disponíveis, UCs que ministra e certificações." },
  turmas: { tipo: "turmas", titulo: "Cadastre as turmas por planilha", texto: "Uma linha por turma; as UCs da matriz são ligadas automaticamente." },
};

export default function Cadastro() {
  const { ent = "turmas" } = useParams();
  const { pode } = useApp();
  const metas = useMeta();
  const rel = RELACIONADOS[ent] || [ent];
  const [sp] = useSearchParams();
  const abaUrl = sp.get("aba");
  const [aba, setAba] = useState(abaUrl && rel.includes(abaUrl) ? abaUrl : rel[0]);
  const [versao, setVersao] = useState(0);
  useEffect(() => setAba(abaUrl && rel.includes(abaUrl) ? abaUrl : rel[0]), [ent, abaUrl]);
  const meta = metas.find((m) => m.chave === ent);
  return (
    <Pagina titulo={meta?.rotulo || "Cadastros"} descricao={AJUDA[ent] || "Inclua, pesquise e edite registros. Tudo é validado e fica registrado no histórico."}>
      {rel.length > 1 && <Abas abas={rel.filter((r) => r !== "observacoes" || pode("observacoes.gerenciar"))
        .map((r) => ({ id: r, rotulo: ROTULO_ABA[r] || metas.find((m) => m.chave === r)?.rotulo || r }))} ativa={aba} mudar={setAba} />}
      {aba !== ent && AJUDA[aba] && <p className="sub">{AJUDA[aba]}</p>}
      {IMPORTACAO[ent] && aba !== "observacoes" && pode("importacao.executar") && <div className="importar-rapido">
        <div><b>{IMPORTACAO[ent].titulo}</b><br /><small className="mudo">{IMPORTACAO[ent].texto}</small></div>
        <button className="btn" onClick={() => baixar(`/api/importacao/modelo/${IMPORTACAO[ent].tipo}`, `modelo_${IMPORTACAO[ent].tipo}.xlsx`)}>Baixar modelo</button>
        <Link className="btn btn-primario" to={`/importacao?tipo=${IMPORTACAO[ent].tipo}`}>Importar planilha</Link>
      </div>}
      {aba === "turnos" && <TurnosPadrao aoCriar={() => setVersao((v) => v + 1)} />}
      {ent === "instrutores" && aba === "instrutores" && <AcessosPortal />}
      {aba === "observacoes" ? <ObservacoesInstrutores /> : aba === "estrutura" ? <EstruturaCurricular /> : ent === "cursos" && ["cursos", "matrizes"].includes(aba) ? <EstruturaCurricular key={aba} visao={aba} /> : aba === "epis" ? <ControleEpis /> : aba === "disponibilidade_instrutores" ? <QuadroDisponibilidade /> : <ListaEntidade key={`${aba}-${versao}`} ent={aba} />}
    </Pagina>
  );
}

/** Atalho: cria manhã, tarde e noite com 4 aulas cada (padrão da instituição) numa unidade sem turnos. */
function TurnosPadrao({ aoCriar }: { aoCriar: () => void }) {
  const { pode, aviso, unidade: unidadeTopo } = useApp();
  const unidades = useOpcoes("unidades");
  const [u, setU] = useState(unidadeTopo);
  if (!pode("cadastros.editar")) return null;
  return (
    <div className="card turnos-padrao">
      <b>Unidade nova?</b> Crie de uma vez os turnos padrão: manhã 07:30–11:30 e tarde 13:30–17:30 (4 aulas de 55 min, intervalos 09:20–09:40 e 15:20–15:40)
      e noite 18:30–22:00 (4 aulas de 50 min, intervalo 20:10–20:20).
      <div className="filtros">
        {!unidadeTopo && <select aria-label="Unidade" value={u} onChange={(e) => setU(e.target.value)}><option value="">Escolha a unidade…</option>
          {unidades.map((x) => <option key={x.id} value={x.id}>{x.rotulo}</option>)}</select>}
        <button className="btn btn-primario" disabled={!u} onClick={async () => {
          try { const r = await api.post(`/api/unidades/${u}/turnos-padrao`); aviso(r.mensagem); invalidarOpcoes("turnos"); invalidarOpcoes("periodos"); setU(unidadeTopo); aoCriar(); }
          catch (e: any) { aviso(e.message, "erro"); }
        }}>Criar turnos padrão{unidadeTopo ? ` em ${(unidades.find((x) => String(x.id) === unidadeTopo)?.rotulo || "").replace(/^Unidade\s+/i, "")}` : ""}</button>
      </div>
    </div>
  );
}

/** Topo da lista de instrutores: média de aderência da equipe, a troca cartões/tabela e a cobertura das UCs por área. */
function ResumoEquipe({ e, visao, setVisao, itens, r }: { e: any; visao: string; setVisao: (v: any) => void; itens: any[]; r: Record<number, any> }) {
  const horistas = itens.filter((l) => l.modalidade === "horista").length;
  const ocup = itens.map((l) => r[l.id]?.semestre?.pct_contrato).filter((x) => x != null) as number[];
  const media = ocup.length ? ocup.reduce((a, b) => a + b, 0) / ocup.length : null;
  const comAlerta = itens.filter((l) => r[l.id]?.alertas?.length).length;
  const pdi = itens.reduce((t, l) => t + (r[l.id]?.pdi?.abertos || 0), 0);
  const umSo = e.cobertura.reduce((t: number, c: any) => t + c.um_so, 0);
  const ninguem = e.cobertura.reduce((t: number, c: any) => t + c.sem_ninguem, 0);
  return (
    <>
      <div className="resumo-equipe">
        <div className="re-media"><Anel valor={e.media} tamanho={56} rotulo="Aderência média" /><div><b>Aderência média da equipe</b>
          <small className="mudo">Clique em um instrutor para ver o perfil, a aderência por curso e o PDI.</small></div></div>
        <div className="re-kpis">
          <div><b>{itens.length}</b><small>instrutores</small><span className="mudo">{itens.length - horistas} mensalistas · {horistas} horistas</span></div>
          <div><b>{media == null ? "—" : `${media.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`}</b><small>ocupação média</small><span className="mudo">aulas sobre o contrato</span></div>
          <div className={comAlerta ? "re-alerta" : ""}><b>{comAlerta}</b><small>com alertas</small><span className="mudo">cadastro, certificação, termo</span></div>
          <div><b>{pdi}</b><small>itens de PDI</small><span className="mudo">em aberto</span></div>
        </div>
        <div className="re-visao" role="group" aria-label="Forma de exibir">
          <button className={`btn ${visao === "cartoes" ? "btn-primario" : ""}`} onClick={() => setVisao("cartoes")}>▦ Cartões</button>
          <button className={`btn ${visao === "tabela" ? "btn-primario" : ""}`} onClick={() => setVisao("tabela")}>☰ Tabela</button>
        </div>
      </div>
      {e.por_area?.length > 0 && <div className="re-areas">
        <span className="re-areas-tit"><b>Aderência por área</b><small className="mudo">média dos instrutores que atuam nela</small></span>
        <div className="re-areas-lista">
          {e.por_area.map((a: any) => (
            <div key={a.area_id} className="re-area-card" title={`${a.instrutores} instrutor(es) · ${a.principais} com a área como principal · ${a.com_100} com 100%`}>
              <Anel valor={a.media} tamanho={46} rotulo={`Aderência em ${a.area}`} />
              <span><b>{a.area.includes("/") ? a.area : a.area.charAt(0) + a.area.slice(1).toLowerCase()}</b><small className="mudo">{a.instrutores} instrutor(es){a.com_100 ? ` · ${a.com_100} com 100%` : ""}</small></span>
            </div>
          ))}
        </div>
      </div>}
      <details className="cobertura">
        <summary>
          <span className="cob-seta" aria-hidden="true">▸</span>
          <b>Cobertura das UCs por área</b>
          <span className="mudo">quantas UCs técnicas têm instrutor reserva (2 ou mais habilitados)</span>
          <span className="cob-resumo">
            {ninguem > 0 && <Badge tipo="bloqueio">{ninguem} UC(s) sem ninguém</Badge>}
            {umSo > 0 ? <Badge tipo="alerta">{umSo} UC(s) dependem de uma pessoa só</Badge> : !ninguem && <Badge tipo="ok">todas com reserva</Badge>}
          </span>
        </summary>
        <p className="sub">Quando só um instrutor pode dar a UC, uma falta, licença ou treinamento dele deixa a turma sem aula. A barra mostra, em cada área,
          as UCs <span className="leg leg-ok">com reserva</span>, as que <span className="leg leg-um">dependem de 1 pessoa</span> e as
          <span className="leg leg-zero"> sem ninguém</span>. Clique na área para ver quais UCs e quem as dá — o PDI de cada instrutor sugere quem habilitar.</p>
        <div className="cob-grade">
          {e.cobertura.map((c: any) => <AreaCobertura key={c.area_id} c={c} />)}
        </div>
      </details>
    </>
  );
}

function AreaCobertura({ c }: { c: any }) {
  const [aberta, setAberta] = useState(false);
  const pct = (n: number) => `${(100 * n) / (c.ucs || 1)}%`;
  const ok = !c.um_so && !c.sem_ninguem;
  return (
    <div className={`cob-area ${ok ? "cob-ok" : ""}`}>
      <button className="cob-cab" onClick={() => setAberta(!aberta)} aria-expanded={aberta} disabled={ok}>
        <span className="cob-nome"><b>{c.area}</b><small className="mudo">{c.ucs} UC(s) técnica(s)</small></span>
        <span className="cob-barra" role="img" aria-label={`${c.duas_ou_mais} com reserva, ${c.um_so} com uma pessoa só, ${c.sem_ninguem} sem ninguém`}>
          <span className="cb-ok" style={{ width: pct(c.duas_ou_mais) }} /><span className="cb-um" style={{ width: pct(c.um_so) }} /><span className="cb-zero" style={{ width: pct(c.sem_ninguem) }} />
        </span>
        <span className="cob-txt">{ok ? <span className="ok-txt">✓ todas com reserva</span> : <>
          {c.sem_ninguem > 0 && <span className="falta-txt">{c.sem_ninguem} sem ninguém</span>}
          {c.sem_ninguem > 0 && c.um_so > 0 && " · "}
          {c.um_so > 0 && <span className="alerta-txt">{c.um_so} com 1 só</span>}
          <span className="mudo"> {aberta ? "▾" : "▸"}</span></>}</span>
      </button>
      {aberta && <ul className="cob-ucs">
        {c.criticas.map((u: any) => (
          <li key={`${u.curso}-${u.uc}`}><span className={`cb-ponto ${u.habilitados.length ? "cb-um" : "cb-zero"}`} />
            <span><b>{u.uc}</b> {u.nome} <small className="mudo">({u.curso})</small></span>
            <small>{u.habilitados.length ? <>só <b>{u.habilitados[0]}</b></> : <span className="falta-txt">ninguém habilitado</span>}</small></li>
        ))}
      </ul>}
    </div>
  );
}

function ordenarInstrutores(itens: any[], ordem: string, ad: Record<number, any>, r: Record<number, any>) {
  const g = (l: any) => ad[l.id]?.geral ?? 0, o = (l: any) => r[l.id]?.semestre?.media_semanal_h ?? 0, a = (l: any) => r[l.id]?.alertas?.length ?? 0;
  const f: Record<string, (x: any, y: any) => number> = {
    aderencia_menor: (x, y) => g(x) - g(y), aderencia_maior: (x, y) => g(y) - g(x), ocupacao_maior: (x, y) => o(y) - o(x),
    ocupacao_menor: (x, y) => o(x) - o(y), alertas: (x, y) => a(y) - a(x),
  };
  return f[ordem] ? [...itens].sort((x, y) => f[ordem](x, y) || String(x.nome).localeCompare(String(y.nome))) : itens;
}

/** Turma: versão do curso (mesma sigla, currículos por público — PAGANTE, SEDU, SESI, EMP, QGR…), só as versões do curso escolhido. */
function VersaoDoCurso({ c, cursoId, v, set }: { c: CampoMeta; cursoId: any; v: any; set: (v: any, publico?: string) => void }) {
  const r = useCarregar<any>(() => (cursoId ? api.get(`/api/cadastros/matrizes?curso_id=${cursoId}&por_pagina=100&ativo=true`) : Promise.resolve(null)), [cursoId]);
  const vs: any[] = (r.dados?.itens || []).filter((m: any) => m.situacao !== "encerrada");
  // cada público (SEDU, PAGANTE, SESI, EMP, QGR...) tem o seu desenho curricular, mesmo no mesmo curso
  const publicos = Array.from(new Set(vs.map((m: any) => m.tipo_oferta || ""))).sort();
  const atual = vs.find((m: any) => String(m.id) === String(v ?? ""));
  const [pub, setPub] = useState<string | null>(null);
  const publico = atual ? (atual.tipo_oferta || "") : pub;
  useEffect(() => { setPub(null); }, [cursoId]);
  const escolherPublico = (p: string) => {
    setPub(p);
    const doPublico = vs.filter((m: any) => (m.tipo_oferta || "") === p);
    const vig = doPublico.find((m: any) => m.situacao === "vigente") || doPublico[0];
    set(vig ? String(vig.id) : "", p);
  };
  const versoes = publico == null ? [] : vs.filter((m: any) => (m.tipo_oferta || "") === publico);
  const rot = (p: string) => p || "Todos os públicos";
  return (
    <>
      <Campo rotulo="Público da turma (desenho curricular)" obrigatorio={publicos.length > 1 && !publicos.includes("")}
        ajuda={publicos.length > 1 ? "Cada versão do curso tem as suas UCs: o nome é um cliente (SEDU, PAGANTE…) ou uma modalidade (QGR, AIB…)." : undefined}>
        {!cursoId ? <select disabled><option>Escolha o curso primeiro</option></select>
          : !vs.length ? <select disabled><option>— o curso ainda não tem versão —</option></select>
          : <div className="pub-chips" role="radiogroup" aria-label="Público da turma">
            {publicos.map((p) => <button type="button" key={p || "todos"} role="radio" aria-checked={publico === p}
              className={`chip-filtro ${publico === p ? "on" : ""}`} onClick={() => escolherPublico(p)}>{rot(p)}</button>)}
          </div>}
      </Campo>
      {publico != null && versoes.length > 1 && <Campo rotulo={c.rotulo} ajuda={c.ajuda}>
        <select value={v ?? ""} onChange={(e) => set(e.target.value, publico ?? "")}>
          {versoes.map((m: any) => <option key={m.id} value={m.id}>{m._etiqueta ? `${m._etiqueta} — ` : ""}{rot(m.tipo_oferta)} · versão {m.versao}{m.situacao !== "vigente" ? ` (${m.situacao})` : ""}</option>)}
        </select>
      </Campo>}
      {publico != null && versoes.length === 1 && <p className="sub versao-aviso">{versoes[0]._etiqueta && <span className="tag-ppc" title="Versão do PPC em uso">{versoes[0]._etiqueta}</span>} Versão {versoes[0].versao} de {rot(publico)}{versoes[0].situacao !== "vigente" ? ` (${versoes[0].situacao})` : ""}.</p>}
    </>
  );
}
