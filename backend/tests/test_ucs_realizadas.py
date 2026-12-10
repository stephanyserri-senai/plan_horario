"""UC já realizada em outro módulo (regra UC_REALIZADA_MODULO): marca manual por turma e automática na virada do módulo."""
from datetime import date

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.core.errors import ConflitoValidacao
from app.main import app
from app.models import Turma, TurmaUC
from app.services import cenarios, cronograma, planejamento
from app.services.alocacao import criar_aula
from tests.conftest import aula


def _login(c):
    return {"Authorization": "Bearer " + c.post("/api/auth/login", json={"email": "admin@teste", "senha": "senha-forte-1"}).json()["token"]}


def _tuc(db, turma_id, uc_id):
    return db.scalar(select(TurmaUC).where(TurmaUC.turma_id == turma_id, TurmaUC.uc_id == uc_id))


def test_marcar_uc_realizada_em_outro_modulo_tira_do_planejamento(db, mundo):
    m = mundo
    t = db.get(Turma, m.t1.id)
    t.modulos, t.modulo_atual = 3, 2
    db.commit()
    c = TestClient(app)
    h = _login(c)
    r = c.get(f"/api/turmas/{t.id}/ucs-realizadas", headers=h)
    assert r.status_code == 200 and len(r.json()["ucs"]) == 3 and not any(u["realizada"] for u in r.json()["ucs"])
    tuc_a = _tuc(db, t.id, m.uc_a.id)
    r = c.put(f"/api/turmas/{t.id}/ucs-realizadas", json={"itens": [{"turma_uc_id": tuc_a.id, "realizada": True}]}, headers=h)
    assert r.status_code == 200, r.text
    ua = next(u for u in r.json()["ucs"] if u["turma_uc_id"] == tuc_a.id)
    assert ua["realizada"] and ua["modulo_realizado"] == 1 and r.json()["alteradas"] == 1  # padrão: o módulo anterior ao atual
    db.expire_all()
    # carga cumprida: nada a programar, fora do "Precisa de atenção"
    assert planejamento.situacao_carga_horaria(db, m.cen.id, _tuc(db, t.id, m.uc_a.id))["restante_h"] == 0
    itens = {i["uc_id"]: i for i in cronograma.cronograma(db, m.cen.id, hoje=date(2026, 12, 1))["itens"] if i["tipo"] == "uc" and i["turma_id"] == t.id}
    assert not itens[m.uc_a.id]["critico"] and itens[m.uc_b.id]["critico"]
    # a validação central não aceita aula para a UC já realizada
    with pytest.raises(ConflitoValidacao):
        criar_aula(db, m.ctx, m.cen.id, aula(m, db, t, m.uc_a, instrutor=m.i1, ambiente=m.s1))
    db.rollback()
    # módulo inexistente é recusado; desmarcar devolve ao planejamento
    r = c.put(f"/api/turmas/{t.id}/ucs-realizadas", json={"itens": [{"turma_uc_id": tuc_a.id, "realizada": True, "modulo": 7}]}, headers=h)
    assert r.status_code == 422
    r = c.put(f"/api/turmas/{t.id}/ucs-realizadas", json={"itens": [{"turma_uc_id": tuc_a.id, "realizada": False}]}, headers=h)
    assert r.status_code == 200
    db.expire_all()
    assert _tuc(db, t.id, m.uc_a.id).situacao == "ofertada" and _tuc(db, t.id, m.uc_a.id).modulo_realizado is None
    # lista das turmas da aba Ofertas: resumo das UCs de cada uma
    c.put(f"/api/turmas/{t.id}/ucs-realizadas", json={"itens": [{"turma_uc_id": tuc_a.id, "realizada": True, "modulo": 1}]}, headers=h)
    lista = {x["id"]: x for x in c.get("/api/turmas-ofertas", headers=h).json()}
    assert lista[t.id]["ucs"] == 3 and lista[t.id]["concluidas"] == 1 and lista[t.id]["em_outro_modulo"] == 1 and lista[t.id]["a_cursar"] == 2
    assert lista[m.t2.id]["concluidas"] == 0
    # UC de outra turma não entra
    outra = _tuc(db, m.t2.id, m.uc_a.id)
    assert c.put(f"/api/turmas/{t.id}/ucs-realizadas", json={"itens": [{"turma_uc_id": outra.id, "realizada": True}]}, headers=h).status_code == 404


def test_virada_do_modulo_marca_sozinha_as_ucs_dadas(db, mundo):
    m = mundo
    t = db.get(Turma, m.t1.id)
    t.modulos, t.modulo_atual = 2, 1
    # UC A: dada por inteiro (CH registrada); UC B: só uma parte em aulas do horário publicado
    _tuc(db, t.id, m.uc_a.id).ch_realizada = 40
    db.commit()
    alo, ocs = criar_aula(db, m.ctx, m.cen.id, aula(m, db, t, m.uc_b, instrutor=m.i1, ambiente=m.s1))
    assert alo is not None, ocs
    m.cen.estado = "publicado"
    db.commit()
    novo = cenarios.criar(db, m.ctx, "Semestre 2027/1", m.unidade.id, date(2027, 2, 1), date(2027, 6, 30))
    db.commit()
    virada = next(v for v in novo.virada_modulos if v["turma_id"] == t.id)
    assert virada["ucs_realizadas"] == ["A"]
    db.expire_all()
    a, b = _tuc(db, t.id, m.uc_a.id), _tuc(db, t.id, m.uc_b.id)
    assert (a.situacao, a.modulo_realizado) == ("concluida", 1)
    assert b.situacao == "ofertada" and b.modulo_realizado is None


def test_instrutor_preferido_so_da_area_e_que_da_a_uc(db, mundo):
    from app.models import CompetenciaInstrutor
    m = mundo
    c = TestClient(app)
    h = _login(c)
    todos = c.get(f"/api/turmas/{m.t1.id}/ucs/{m.uc_a.id}/instrutores", headers=h)
    assert todos.status_code == 200, todos.text
    ids = {x["id"] for x in todos.json()}
    assert ids and all(set(x) == {"id", "nome", "parcial"} for x in todos.json())  # só o nome, sem matrícula
    # quem não marcou a UC sai da lista
    alvo = next(iter(ids))
    for comp in db.scalars(select(CompetenciaInstrutor).where(CompetenciaInstrutor.instrutor_id == alvo, CompetenciaInstrutor.uc_id == m.uc_a.id)):
        db.delete(comp)
    db.commit()
    depois = {x["id"] for x in c.get(f"/api/turmas/{m.t1.id}/ucs/{m.uc_a.id}/instrutores", headers=h).json()}
    assert alvo not in depois and depois == ids - {alvo}
