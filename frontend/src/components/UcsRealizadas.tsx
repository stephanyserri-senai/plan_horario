import { useEffect, useState } from "react";
import { api } from "../api";
import { Modal, useCarregar } from "./ui";
import { useApp } from "../contexto";

/** "UCs já realizadas" de uma turma (regra UC_REALIZADA_MODULO): marca as UCs dadas em outro módulo — ficam concluídas e
 * não são programadas de novo. Na virada do semestre o sistema marca sozinho as que foram dadas por inteiro. */
export default function UcsRealizadas({ turma, fechar, salvou }: { turma: { id: number; codigo?: string } | null; fechar: () => void; salvou?: () => void }) {
  const { aviso, pode } = useApp();
  const d = useCarregar<any>(() => (turma ? api.get(`/api/turmas/${turma.id}/ucs-realizadas`) : Promise.resolve(null)), [turma?.id]);
  const [marcas, setMarcas] = useState<Record<number, { realizada: boolean; modulo: string }>>({});
  const [salvando, setSalvando] = useState(false);
  useEffect(() => {
    if (!d.dados) return;
    setMarcas(Object.fromEntries(d.dados.ucs.map((u: any) => [u.turma_uc_id, { realizada: u.realizada, modulo: u.modulo_realizado ? String(u.modulo_realizado) : "" }])));
  }, [d.dados]);
  const dados = d.dados;
  const modulos: number = dados?.modulos || 0;
  const padrao = modulos ? String(Math.max((dados?.modulo_atual || 1) - 1, 1)) : "";
  const mudadas = (dados?.ucs || []).filter((u: any) => {
    const m = marcas[u.turma_uc_id];
    return m && (m.realizada !== u.realizada || (m.realizada && (m.modulo || "") !== (u.modulo_realizado ? String(u.modulo_realizado) : "")));
  });
  const total = Object.values(marcas).filter((m) => m.realizada).length;
  const editavel = pode("cadastros.editar");

  const salvar = async () => {
    setSalvando(true);
    try {
      const r = await api.put(`/api/turmas/${turma!.id}/ucs-realizadas`, {
        itens: mudadas.map((u: any) => ({ turma_uc_id: u.turma_uc_id, realizada: marcas[u.turma_uc_id].realizada, modulo: marcas[u.turma_uc_id].modulo || null })),
      });
      aviso(`${r.alteradas} UC(s) atualizada(s). As marcadas não serão programadas de novo.`);
      salvou?.();
      fechar();
    } catch (e: any) { aviso(e.message, "erro"); } finally { setSalvando(false); }
  };

  return (
    <Modal titulo={`UCs já realizadas — ${d.dados?.turma || turma?.codigo || ""}`} aberto={!!turma} fechar={fechar} largo>
      <p className="sub">Marque as UCs que a turma já cursou em outro módulo (turma que começou antes ou está num módulo adiantado).
        Elas ficam <b>concluídas</b>, a carga conta como cumprida e o gerador, a validação e os avisos deixam de cobrá-las.
        {modulos ? <> Na virada do semestre, as UCs dadas por inteiro no módulo que terminou são marcadas sozinhas.</> : null}</p>
      {d.carregando && !dados && <p role="status">Carregando…</p>}
      {d.erro && <div className="erro-box">{d.erro}</div>}
      {dados && <>
        <div className="ur-topo">
          <span><b>{total}</b> de {dados.ucs.length} UC(s) marcadas como realizadas{modulos ? ` · turma no módulo ${dados.modulo_atual || 1} de ${modulos}` : ""}</span>
          {editavel && <span className="ur-atalhos">
            <button className="btn-link" onClick={() => setMarcas(Object.fromEntries(dados.ucs.map((u: any) => [u.turma_uc_id, { realizada: true, modulo: marcas[u.turma_uc_id]?.modulo || padrao }])))}>marcar todas</button>
            <button className="btn-link" onClick={() => setMarcas(Object.fromEntries(dados.ucs.map((u: any) => [u.turma_uc_id, { realizada: false, modulo: "" }])))}>desmarcar todas</button>
          </span>}
        </div>
        <ul className="ur-lista">
          {dados.ucs.map((u: any) => {
            const m = marcas[u.turma_uc_id] || { realizada: false, modulo: "" };
            return (
              <li key={u.turma_uc_id} className={m.realizada ? "marcada" : ""}>
                <label className="ur-uc">
                  <input type="checkbox" checked={m.realizada} disabled={!editavel}
                    onChange={(e) => setMarcas({ ...marcas, [u.turma_uc_id]: { realizada: e.target.checked, modulo: m.modulo || padrao } })} />
                  <span><b>{u.codigo}</b> {u.nome} <small className="mudo">· {Number(u.carga_h).toLocaleString("pt-BR")} h presenciais</small></span>
                </label>
                {m.realizada && modulos > 0 && <label className="ur-modulo">no módulo
                  <select value={m.modulo || padrao} disabled={!editavel} onChange={(e) => setMarcas({ ...marcas, [u.turma_uc_id]: { ...m, modulo: e.target.value } })}>
                    {Array.from({ length: modulos }, (_, i) => String(i + 1)).map((x) => <option key={x} value={x}>{x}º</option>)}
                  </select></label>}
                {m.realizada && u.aulas_futuras > 0 && <span className="atencao-etiqueta et-alerta" title="Essas aulas continuam na grade até serem retiradas">
                  {u.aulas_futuras} aula(s) ainda programada(s)</span>}
              </li>
            );
          })}
        </ul>
        <div className="acoes">
          <button className="btn" onClick={fechar}>Cancelar</button>
          {editavel && <button className="btn btn-primario" disabled={!mudadas.length || salvando} onClick={salvar}>
            {salvando ? "Salvando…" : mudadas.length ? `Salvar ${mudadas.length} alteração(ões)` : "Nada a salvar"}</button>}
        </div>
      </>}
    </Modal>
  );
}
