import { useMemo, useState } from "react";
import { dataBR } from "../api";
import { Badge } from "./ui";

const TURNO_ROTULO: Record<string, string> = { M: "Matutino", V: "Vespertino", N: "Noturno", I: "Integral", S: "Sábado manhã", SV: "Sábado tarde" };
const SITUACAO: Record<string, [string, string]> = {
  em_andamento: ["info", "em andamento"], concluida: ["ok", "concluída"], cancelada: ["alerta", "cancelada"],
};

/** Turmas em cartões, agrupadas por curso: código, modalidade, versão do PPC (etiqueta SIGLA-VERSÃO-PÚBLICO), turno, alunos e período.
 *  Filtros rápidos por modalidade e turno; clicar no cartão abre a edição. */
export default function TurmasCartoes({ itens, editar, acoes }: { itens: any[]; editar?: (l: any) => void; acoes: (l: any) => React.ReactNode }) {
  const [modalidade, setModalidade] = useState("");
  const [turno, setTurno] = useState("");
  const modalidades = useMemo(() => [...new Set(itens.map((l) => l._tipo_oferta).filter(Boolean))].sort(), [itens]);
  const turnos = useMemo(() => [...new Set(itens.map((l) => l._turno_codigo).filter(Boolean))].sort((a, b) => "MVNISSV".indexOf(a) - "MVNISSV".indexOf(b)), [itens]);
  const grupos = useMemo(() => {
    const g = new Map<string, { sigla: string; nome: string; turmas: any[] }>();
    for (const l of itens) {
      if (modalidade && l._tipo_oferta !== modalidade) continue;
      if (turno && l._turno_codigo !== turno) continue;
      const k = l._curso_sigla || "—";
      if (!g.has(k)) g.set(k, { sigla: k, nome: l._curso_nome || "", turmas: [] });
      g.get(k)!.turmas.push(l);
    }
    return [...g.values()].sort((a, b) => a.sigla.localeCompare(b.sigla))
      .map((x) => ({ ...x, turmas: x.turmas.sort((a, b) => String(a.codigo).localeCompare(String(b.codigo), "pt-BR", { numeric: true })) }));
  }, [itens, modalidade, turno]);
  const total = grupos.reduce((s, g) => s + g.turmas.length, 0);

  return (
    <div className="tc">
      <div className="tc-barra">
        {modalidades.length > 1 && <div className="ci-rapidos" role="group" aria-label="Filtrar por modalidade">
          <span className="mudo">Modalidade</span>
          {["", ...modalidades].map((m) => <button key={m} className={`chip-filtro ${modalidade === m ? "on" : ""}`} onClick={() => setModalidade(m)}>{m || "Todas"}</button>)}
        </div>}
        {turnos.length > 1 && <div className="ci-rapidos" role="group" aria-label="Filtrar por turno">
          <span className="mudo">Turno</span>
          {["", ...turnos].map((t) => <button key={t} className={`chip-filtro ${turno === t ? "on" : ""}`} onClick={() => setTurno(t)}>{t ? TURNO_ROTULO[t] || t : "Todos"}</button>)}
        </div>}
        <span className="mudo tc-total">{total} turma{total === 1 ? "" : "s"} em {grupos.length} curso{grupos.length === 1 ? "" : "s"}</span>
      </div>
      {!total && <div className="ci-vazio">Nenhuma turma neste filtro.</div>}
      {grupos.map((g) => (
        <section key={g.sigla} className="tc-curso">
          <h4><span className="tc-sigla">{g.sigla}</span> {g.nome} <small className="mudo">· {g.turmas.length}</small></h4>
          <div className="tc-grade">
            {g.turmas.map((l) => {
              const sit = SITUACAO[l.situacao];
              return (
                <div key={l.id} className={`tc-cartao ${l.ativo === false ? "inativo" : ""}`} role={editar ? "button" : undefined} tabIndex={editar ? 0 : undefined}
                  onClick={() => editar?.(l)} onKeyDown={(e) => { if (editar && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); editar(l); } }}>
                  <div className="tc-topo">
                    <b className="tc-codigo">{l.codigo}</b>
                    {l._tipo_oferta && <span className="tc-mod" title="Modalidade (prefixo do código)">{l._tipo_oferta}</span>}
                    {sit && <Badge tipo={sit[0] as any}>{sit[1]}</Badge>}
                  </div>
                  <div className="tc-nome">{l.nome}</div>
                  <div className="tc-ppc" title="Versão do PPC (curso, versão e público) que a turma segue">
                    {l._versao_ppc ? <span className="tag-ppc">{l._versao_ppc}</span> : <span className="mudo">sem versão do curso</span>}
                    <small className="mudo">{l._publico ? `público ${l._publico}` : l._versao_ppc ? "versão para todos os públicos" : ""}</small>
                  </div>
                  <dl className="tc-fatos">
                    <div><dt>Turno</dt><dd>{l._turno_codigo ? <><span className={`tc-turno t-${l._turno_codigo}`}>{l._turno_codigo}</span> {(l._turno || "").split(/\s[–-]\s/)[0] || TURNO_ROTULO[l._turno_codigo]}</> : "—"}</dd></div>
                    <div><dt>Alunos</dt><dd>{l.qtd_alunos ?? "—"}</dd></div>
                    <div className="tc-largo"><dt>Período</dt><dd>{l.data_inicio ? `${dataBR(l.data_inicio)} a ${dataBR(l.data_fim)}` : "—"}</dd></div>
                    {l.modulos ? <div><dt>Módulo</dt><dd>{l.modulo_atual || 1} de {l.modulos}</dd></div> : null}
                  </dl>
                  <div className="tc-acoes" onClick={(e) => e.stopPropagation()}>{acoes(l)}</div>
                </div>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
