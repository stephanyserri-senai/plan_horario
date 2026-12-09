"""Relatório executivo do semestre (PCP): entradas × saídas, produção, o que não foi feito e por quê, workflow e Excel."""
from datetime import date

from fastapi.testclient import TestClient

from app.main import app
from app.models import Alocacao, EntradaTurma
from app.services import alocacao, relatorio_pcp
from tests.conftest import SEG, aula


def test_relatorio_executivo_do_semestre(db, mundo):
    m = mundo
    alocacao.criar_aula(db, m.ctx, m.cen.id, aula(m, db, m.t1, m.uc_a, instrutor=m.i1, ambiente=m.s1))
    a2 = alocacao.criar_aula(db, m.ctx, m.cen.id, aula(m, db, m.t1, m.uc_a, d=date(2026, 8, 4), instrutor=m.i1, ambiente=m.s1))[0]
    db.get(Alocacao, a2.id).status = "cancelada"
    db.get(Alocacao, a2.id).observacao = "Feriado municipal"
    db.add(EntradaTurma(titulo="Demanda cancelada", status="cancelada", motivo_cancelamento="Cliente desistiu", data_inicio=date(2026, 9, 1),
                        prioridade=3))
    db.add(EntradaTurma(titulo="Previsão", status="em_analise", data_inicio=date(2026, 10, 1), qtd_alunos=25, prioridade=3))
    db.commit()
    r = relatorio_pcp.executivo(db, m.cen.id, hoje=date(2026, 11, 3))
    assert r["periodo"]["inicio"] == "2026-08-03"
    assert r["turmas"]["em_curso"] == 2 and r["turmas"]["entraram"] + r["turmas"]["continuam"] >= 0
    p = r["producao"]
    assert p["aulas"] == 1 and p["executado_h"] == p["programado_h"] > 0  # aula de agosto já passou
    assert p["cancelado_h"] > 0 and p["motivos_cancelamento"][0]["Motivo"] == "Feriado municipal"
    assert r["carga"]["ucs_pendentes"] >= 1 and r["nao_feito"][0]["Causa"]
    w = r["workflow"]
    assert w["por_etapa"]["cancelada"] == 1 and w["canceladas"][0]["Motivo"] == "Cliente desistiu"
    assert w["em_aberto"][0]["Alunos"] == 25 and w["conversao_pct"] == 0.0
    assert r["destaques"]
    assert "Resumo executivo" in relatorio_pcp.abas_planilha(r)
    # API: tela e Excel
    c = TestClient(app)
    tok = c.post("/api/auth/login", json={"email": "admin@teste", "senha": "senha-forte-1"}).json()["token"]
    c.headers.update({"Authorization": f"Bearer {tok}"})
    assert c.get(f"/api/relatorios/executivo?cenario_id={m.cen.id}").status_code == 200
    x = c.get(f"/api/exportar/executivo?cenario_id={m.cen.id}&formato=xlsx")
    assert x.status_code == 200 and x.content[:2] == b"PK"
    w = c.get(f"/api/exportar/workflow?cenario_id={m.cen.id}&formato=xlsx")
    assert w.status_code == 200 and w.content[:2] == b"PK"
