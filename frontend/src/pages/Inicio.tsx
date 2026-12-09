import { useEffect } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, dataBR } from "../api";
import { Pagina, useCarregar } from "../components/ui";
import { useOpcoes } from "../hooks";
import { Anel } from "../components/Visual";
import { useApp } from "../contexto";
import { semestreDe } from "../semestre";

const ICONE: Record<string, string> = { ok: "✔", atencao: "!", andamento: "…", pendente: "", futuro: "" };
const TIPO_ATENCAO: Record<string, { icone: string; rotulo: string }> = {
  bloqueio: { icone: "!", rotulo: "urgente(s)" }, alerta: { icone: "⚠", rotulo: "aviso(s)" }, info: { icone: "i", rotulo: "informativo(s)" },
};
/** Um aviso do Início: ícone pelo tipo, título (a turma, nos prazos), resumo em destaque e as UCs da turma em etiquetas. */
function ItemAtencao({ a }: { a: any }) {
  const tipo = a.tipo in TIPO_ATENCAO ? a.tipo : "info";
  const t = TIPO_ATENCAO[tipo];
  const ucs: any[] = a.ucs || [];
  const todasSem = ucs.length > 0 && ucs.every((u) => u.sem_horario);
  const [motivo, ...outras]: string[] = a.etiquetas || [];
  return (
    <li>
      <Link to={a.link} className={`atencao-item at-${tipo}`}>
        <span className="atencao-ico" aria-hidden="true">{a.categoria === "uc" ? "⏱" : t.icone}</span>
        <span className="atencao-corpo">
          <span className="atencao-titulo">{a.titulo || a.texto}
            {motivo && <span className="atencao-etiqueta forte">{motivo}</span>}
            {outras.map((e) => <span key={e} className="atencao-etiqueta">{e}</span>)}
          </span>
          {ucs.length > 0 && <span className="atencao-ucs">
            {ucs.slice(0, 4).map((u) => (
              <span key={u.codigo} className={`atencao-uc ${u.atrasado ? "uc-atrasada" : "uc-curta"}`}
                title={`${u.codigo} ${u.nome}: ${u.atrasado ? "termina depois do prazo" : `folga de ${u.folga_dias} dia(s)`}${u.sem_horario ? " · sem horário" : ""}`}>
                <b>{u.codigo}</b> {u.nome}{u.sem_horario && !todasSem && <em> · sem horário</em>}
              </span>
            ))}
            {ucs.length > 4 && <span className="atencao-uc mais">+ {ucs.length - 4} UC(s)</span>}
          </span>}
        </span>
        <span className="sr">({t.rotulo})</span>
        <span className="atencao-seta" aria-hidden="true">›</span>
      </Link>
    </li>
  );
}
const ORDEM_TIPO = ["bloqueio", "alerta", "info"];
const ROTULO: Record<string, string> = { ok: "Concluído", atencao: "Requer atenção", andamento: "Em andamento", pendente: "A fazer", futuro: "Depois" };

/** Início: o semestre como fluxo de trabalho + visão geral + o que precisa de atenção. */
export default function Inicio() {
  const { cenario, pode } = useApp();
  const nav = useNavigate();
  const p = useCarregar<any>(() => cenario ? api.get(`/api/painel?cenario_id=${cenario.id}`) : Promise.resolve(null), [cenario?.id]);
  const gerando = p.dados?.etapas?.some((e: any) => e.chave === "gerar" && e.status === "andamento");
  useEffect(() => {
    if (!gerando) return;
    const t = setInterval(p.recarregar, 10000);
    return () => clearInterval(t);
  }, [gerando]);

  if (!cenario) return <BoasVindas criar={pode("cenarios.criar") ? () => nav("/planejamento") : undefined} />;
  const d = p.dados;
  const ind = d?.indicadores;
  const sem = d?.semestre;
  return (
    <Pagina titulo={`Semestre ${semestreDe(cenario)}`}
      descricao={sem ? `${sem.nome} · ${dataBR(sem.inicio)} a ${dataBR(sem.fim)}` : undefined}>
      {p.carregando && !d && <p role="status">Carregando o semestre…</p>}
      {p.erro && <div className="erro-box">{p.erro}</div>}
      {d && <>
        <section aria-label="Fluxo do semestre" className="fluxo-trabalho">
          {d.etapas.map((e: any, i: number) => {
            const proximo = d.proximo === e.chave;
            return (
              <div key={e.chave} className={`etapa etapa-${e.status} ${proximo ? "etapa-proxima" : ""}`}>
                <div className="etapa-cab">
                  <span className="etapa-num" aria-hidden="true">{ICONE[e.status] || i + 1}</span>
                  <div>
                    <div className="etapa-titulo">{e.titulo}</div>
                    <div className="etapa-status">{proximo ? "Próximo passo" : ROTULO[e.status]}</div>
                  </div>
                </div>
                <p className="etapa-detalhe">{e.detalhe}</p>
                {e.acao && e.link && <button className={`btn ${proximo ? "btn-primario" : ""}`} onClick={() => nav(e.link)}>{e.acao}</button>}
              </div>
            );
          })}
        </section>

        <div className="inicio-grid">
          <section className="card" aria-label="Visão geral">
            <h2>Visão geral</h2>
            <div className="inicio-visao">
              <Anel pct={ind.pct_com_horario} rotulo="Carga horária com horário" detalhe={`${ind.ch_com_horario_h} de ${ind.ch_total_h} h`} />
              <div className="inicio-numeros">
                <div><b>{ind.aulas}</b><span>aulas na grade</span></div>
                <div><b>{ind.turmas}</b><span>turmas · {ind.ucs} UCs</span></div>
                <div className={ind.turmas_atrasadas ? "tom-erro" : ind.turmas_em_risco ? "tom-alerta" : "tom-ok"}>
                  <b>{ind.turmas_atrasadas + ind.turmas_em_risco}</b><span>turma(s) atrasada(s) ou em risco</span></div>
                <div className={sem?.fim && ind.termino_previsto > sem.fim ? "tom-erro" : "tom-ok"}>
                  <b>{dataBR(ind.termino_previsto)}</b><span>término previsto (fim do semestre {dataBR(sem?.fim)})</span></div>
              </div>
            </div>
          </section>

          <section className="card" aria-label="Precisa de atenção">
            <div className="atencao-cab">
              <h2>Precisa de atenção</h2>
              {d.atencao.length > 0 && <div className="atencao-contagem">
                {(["bloqueio", "alerta", "info"] as const).map((t) => {
                  const n = d.atencao.filter((a: any) => a.tipo === t).length;
                  return n ? <span key={t} className={`atencao-pilula at-${t}`}>{n} {TIPO_ATENCAO[t].rotulo}</span> : null;
                })}
              </div>}
            </div>
            {d.atencao.length === 0 ? <p className="atencao-vazio">✔ Nada precisa de atenção agora.</p> :
              [["Prazos das UCs por turma", d.atencao.filter((a: any) => a.categoria === "uc")], ["Operação", d.atencao.filter((a: any) => a.categoria !== "uc").sort((x: any, y: any) => ORDEM_TIPO.indexOf(x.tipo) - ORDEM_TIPO.indexOf(y.tipo))]]
                .filter(([, itens]: any) => itens.length).map(([nome, itens]: any) => (
                <div key={nome} className="atencao-grupo">
                  <h3>{nome}</h3>
                  <ul className="lista-atencao">{itens.map((a: any, i: number) => <ItemAtencao key={i} a={a} />)}</ul>
                </div>
              ))}
          </section>
        </div>

        <section aria-label="Atalhos" className="atalhos">
          {[["/grade", "▤", "Grade horária", "Ver e ajustar as aulas da semana"], ["/cronograma", "▬", "Cronograma (Gantt)", "Prazos e caminho crítico"],
            ["/acompanhamento", "📊", "Ocupação e andamento", "Taxas de ocupação, turmas, instrutores e salas"]].map(([to, ic, t, sub]) => (
            <Link key={to} to={to} className="atalho"><span aria-hidden="true">{ic}</span><b>{t}</b><small>{sub}</small></Link>
          ))}
        </section>
      </>}
    </Pagina>
  );
}

const PASSOS: [string, string, string][] = [
  ["🗓️", "Crie o semestre", "Defina o período letivo que será planejado."],
  ["📥", "Cadastre ou importe", "Cursos e UCs, salas e laboratórios, instrutores e turmas — por planilha ou formulário."],
  ["⚙️", "Gere a grade", "O sistema distribui as aulas respeitando turnos, áreas, disponibilidade e pré-requisitos."],
  ["✅", "Ajuste, acompanhe e publique", "Revise conflitos, acompanhe o Gantt e publique o horário."],
];
const TURNOS: [string, string, string, string][] = [
  ["☀️", "M – Matutino", "4 aulas de 55 min", "intervalo 9h20–9h40"],
  ["🌤️", "V – Vespertino", "4 aulas de 55 min", "intervalo 15h20–15h40"],
  ["🌙", "N – Noturno", "4 aulas de 50 min", "intervalo 20h00–20h10"],
];

/** Tela de boas-vindas quando ainda não há semestre: apresenta o fluxo, a estrutura fixa e o andamento dos cadastros. */
function BoasVindas({ criar }: { criar?: () => void }) {
  const unidades = useOpcoes("unidades");
  const areas = useOpcoes("areas");
  const cadastros: [string, string, string, any[]][] = [
    ["📚", "Cursos", "/cadastros/cursos", useOpcoes("cursos")],
    ["🏫", "Salas e laboratórios", "/cadastros/ambientes", useOpcoes("ambientes")],
    ["👩‍🏫", "Instrutores", "/cadastros/instrutores", useOpcoes("instrutores")],
    ["👥", "Turmas", "/cadastros/turmas", useOpcoes("turmas")],
  ];
  return (
    <div className="boas-vindas">
      <section className="hero">
        <div className="hero-texto">
          <span className="hero-selo">Planejamento Acadêmico</span>
          <h1>Bem-vindo(a)! Vamos montar o próximo semestre.</h1>
          <p>Unidades, áreas e turnos da instituição já estão prontos. Crie o semestre e, em seguida, cadastre ou importe cursos, salas, instrutores e turmas — o sistema cuida da grade.</p>
          <div className="acoes">
            {criar && <button className="btn btn-primario btn-grande" onClick={criar}>+ Novo semestre</button>}
            <Link className="btn btn-grande btn-claro" to="/importacao">📥 Importar planilhas</Link>
          </div>
        </div>
        <img className="hero-icone" src="/icone.png" alt="" width={168} height={168} />
      </section>

      <section aria-label="Como funciona" className="passos">
        {PASSOS.map(([ic, t, d], i) => (
          <div key={t} className="passo">
            <div className="passo-ico" aria-hidden="true">{ic}</div>
            <div className="passo-num">Passo {i + 1}</div>
            <b>{t}</b>
            <p>{d}</p>
          </div>
        ))}
      </section>

      <div className="bv-grid">
        <section className="card">
          <h2>Seus cadastros</h2>
          <p className="sub">Comece pela estrutura curricular; depois salas, instrutores e turmas.</p>
          <div className="bv-cadastros">
            {cadastros.map(([ic, t, to, ops]) => (
              <Link key={to} to={to} className={`bv-cad ${ops.length ? "tem" : ""}`}>
                <span aria-hidden="true">{ic}</span><b>{ops.length}</b><small>{t}</small>
              </Link>
            ))}
          </div>
        </section>
        <section className="card">
          <h2>Turnos oficiais</h2>
          <p className="sub">Cada UC ocupa o turno inteiro do dia; só divide o dia ao fechar a carga horária.</p>
          <ul className="bv-turnos">
            {TURNOS.map(([ic, t, a, i]) => <li key={t}><span aria-hidden="true">{ic}</span><b>{t}</b><span>{a}</span><small>{i}</small></li>)}
          </ul>
        </section>
      </div>

      <section className="card">
        <h2>Unidades e áreas tecnológicas</h2>
        <div className="bv-unidades">
          {unidades.map((u: any) => (
            <div key={u.id} className="bv-unidade">
              <h3>📍 {u.rotulo}</h3>
              <div className="chips">{areas.filter((a: any) => a.unidade_id === u.id).map((a: any) => <span key={a.id} className="chip">{a.rotulo}</span>)}</div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
