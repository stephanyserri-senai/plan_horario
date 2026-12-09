"""Workflow de entrada de turmas, calendário/ações da turma, hora-relógio por curso, teórica × prática (SESI/NEM),
UC de maior carga primeiro e os perfis analista administrativo e orientação."""
from datetime import date, timedelta

from fastapi.testclient import TestClient
from sqlalchemy import func, select

from app.core.deps import carregar_contexto
from app.core.security import hash_senha
from app.main import app
from app.models import Bloqueio, Turma, TurmaUC, Usuario
from app.services import otimizacao
from app.solver.criterios import CRITERIOS, pesos_padrao
from tests.conftest import SEG, aula


def _cli(email="admin@teste", senha="senha-forte-1"):
    c = TestClient(app)
    tok = c.post("/api/auth/login", json={"email": email, "senha": senha}).json()["token"]
    c.headers.update({"Authorization": f"Bearer {tok}"})
    return c


def _usuario(db, perfil, email):
    u = Usuario(nome=perfil, email=email, senha_hash=hash_senha("senha-forte-1"), perfil=perfil, acesso_global=True, ativo=True)
    db.add(u)
    db.commit()
    return u


def test_workflow_de_entrada_ate_confirmar(db, mundo):
    from app.models import Area
    m = mundo
    m.matriz.situacao = "vigente"
    area = Area(codigo="AT", nome="Área teste", unidade_id=m.unidade.id, ativo=True)
    db.add(area)
    db.flush()
    m.curso.area_id = area.id
    m.curso.tipo = "Técnico"
    db.commit()
    _usuario(db, "analista_adm", "analista@teste")
    c = _cli("analista@teste")
    e = c.post("/api/entradas-turma", json={"titulo": "Eletricista para a empresa X", "origem": "Empresa", "cliente": "Empresa X"}).json()
    assert e["status"] == "solicitada" and "curso" in e["pendencias"]
    assert c.post(f"/api/entradas-turma/{e['id']}/etapa", json={"para": "em_analise"}).status_code == 200
    # sem curso, datas etc.: não passa para "aguardando confirmação"
    r = c.post(f"/api/entradas-turma/{e['id']}/etapa", json={"para": "aguardando_confirmacao"})
    assert r.status_code == 409 and "Falta definir" in r.json()["erro"]
    e = c.put(f"/api/entradas-turma/{e['id']}", json={"curso_id": m.curso.id, "unidade_id": m.unidade.id, "turno_id": m.manha.id,
                                                      "qtd_alunos": 20, "data_inicio": "2026-08-03", "data_fim": "2026-12-18",
                                                      "numero_turma": "77", "tipo_oferta": "EMP", "dias_possiveis": [0, 1, 2, 3, 4]}).json()
    # curso técnico só aceita HTC, AIT ou HTI
    assert e["pendencias"] == ["tipo de oferta compatível com o curso (HTC, AIT, HTI)"]
    e = c.put(f"/api/entradas-turma/{e['id']}", json={"tipo_oferta": "HTC"}).json()
    assert e["pendencias"] == []
    ops = {o["id"]: o for o in c.get("/api/cadastros/cursos/opcoes").json()}
    assert ops[m.curso.id]["ofertas"] == ["HTC", "AIT", "HTI"]
    assert c.post(f"/api/entradas-turma/{e['id']}/etapa", json={"para": "aguardando_confirmacao"}).status_code == 200
    antes = db.scalar(select(func.count()).select_from(Turma))
    r = c.post(f"/api/entradas-turma/{e['id']}/etapa", json={"para": "confirmada"})
    assert r.status_code == 200, r.text
    e = r.json()
    assert e["status"] == "confirmada" and e["turma"]
    db.expire_all()
    assert db.scalar(select(func.count()).select_from(Turma)) == antes + 1
    assert db.scalar(select(func.count()).select_from(TurmaUC).where(TurmaUC.turma_id == e["turma_id"])) == 3  # UCs da versão
    # o analista não mexe na grade
    assert c.post(f"/api/cenarios/{m.cen.id}/aplicar-carga", json={}).status_code == 403
    # cancelar exige motivo
    e2 = c.post("/api/entradas-turma", json={"titulo": "Outra demanda"}).json()
    assert c.post(f"/api/entradas-turma/{e2['id']}/etapa", json={"para": "cancelada"}).status_code == 422
    assert c.post(f"/api/entradas-turma/{e2['id']}/etapa", json={"para": "cancelada", "nota": "cliente desistiu"}).json()["status"] == "cancelada"
    assert c.get("/api/entradas-turma").json()["etapas"][3]["total"] == 1


def test_simular_entrada_nao_alinhada(db, mundo):
    """O analista simula uma entrada (rascunho, sem gravar) contra a capacidade do semestre; o que falta é suposto."""
    from app.models import EntradaTurma
    m = mundo
    m.matriz.situacao = "vigente"
    db.commit()
    _usuario(db, "analista_adm", "analista@teste")
    c = _cli("analista@teste")
    assert c.post("/api/entradas-turma/simular", json={"titulo": "x"}).status_code == 422  # sem curso
    r = c.post("/api/entradas-turma/simular", json={"curso_id": m.curso.id, "unidade_id": m.unidade.id, "turno_id": m.manha.id,
                                                    "data_inicio": "2026-08-03", "data_fim": "2026-12-18", "cenario_id": m.cen.id})
    assert r.status_code == 200, r.text
    s = r.json()
    assert s["viabilidade_estimada"] in ("provavel", "condicionada", "inviavel_sem_novos_recursos")
    assert len(s["compatibilidade_por_uc"]) == 3 and "30 alunos" in s["supostos"]
    assert s["cenario_id"] == m.cen.id
    assert db.scalar(select(func.count()).select_from(EntradaTurma)) == 0  # nada gravado


def test_calendario_e_acoes_da_turma(db, mundo):
    from app.core.errors import ConflitoValidacao
    from app.services.alocacao import criar_aula
    from app.services.calendario import Calendarios
    m = mundo
    _usuario(db, "orientador", "orientacao@teste")
    c = _cli("orientacao@teste")
    # dia sem aula: vira bloqueio da turma e a validação não deixa pôr aula
    r = c.post(f"/api/turmas/{m.t1.id}/agenda", json={"data": SEG.isoformat(), "tipo": "sem_aula", "titulo": "Visita ao museu"})
    assert r.status_code == 200, r.text
    assert r.json()["suspende_aula"]
    assert db.scalar(select(func.count()).select_from(Bloqueio).where(Bloqueio.alvo_tipo == "turma", Bloqueio.alvo_id == m.t1.id)) == 1
    try:
        criar_aula(db, m.ctx, m.cen.id, aula(m, db, m.t1, m.uc_a, instrutor=m.i1, ambiente=m.s1))
        raise AssertionError("deveria bloquear")
    except ConflitoValidacao:
        db.rollback()
    # conselho de classe: registra e depois conclui com encaminhamentos
    cc = c.post(f"/api/turmas/{m.t1.id}/agenda", json={"data": (SEG + timedelta(days=30)).isoformat(), "tipo": "conselho_classe",
                                                       "hora_inicio": "17:00", "hora_fim": "18:00"}).json()
    assert not cc["suspende_aula"] and cc["titulo"] == "Conselho de classe"
    cc = c.put(f"/api/agenda-turma/{cc['id']}", json={"status": "realizada", "encaminhamentos": "Reforço em UC A"}).json()
    assert cc["status"] == "realizada" and cc["encaminhamentos"] == "Reforço em UC A"
    # aula extra fora do calendário da unidade torna o dia letivo para a turma
    extra = date(2026, 12, 19)
    assert not Calendarios(db).dia_letivo(m.t1, extra)[0]
    assert c.post(f"/api/turmas/{m.t1.id}/agenda", json={"data": extra.isoformat(), "tipo": "aula_extra"}).status_code == 200
    assert Calendarios(db).dia_letivo(m.t1, extra)[0]
    cal = c.get(f"/api/turmas/{m.t1.id}/calendario?mes={SEG.isoformat()[:7]}").json()
    assert any(e["tipo"] == "sem_aula" for e in cal["entradas"]) and len(cal["dias"]) >= 28
    assert any(a["tipo"] == "conselho_classe" for a in c.get("/api/orientacao/acoes").json()["itens"])
    # apagar o dia sem aula tira o bloqueio
    sem = next(e for e in cal["entradas"] if e["tipo"] == "sem_aula")
    assert c.delete(f"/api/agenda-turma/{sem['id']}").status_code == 200
    db.expire_all()
    assert not db.scalar(select(func.count()).select_from(Bloqueio).where(Bloqueio.alvo_tipo == "turma", Bloqueio.alvo_id == m.t1.id))


def test_hora_relogio_por_curso(db, mundo):
    from app.services.alocacao import criar_aula
    m = mundo
    a1, _ = criar_aula(db, m.ctx, m.cen.id, aula(m, db, m.t1, m.uc_a, n=2, instrutor=m.i1, ambiente=m.s1))
    db.commit()
    assert a1.minutos_aula == 100  # 2 aulas de 50 min (minutos reais)
    m.curso.contagem_aula = "hora_aula"
    db.commit()
    a2, _ = criar_aula(db, m.ctx, m.cen.id, aula(m, db, m.t1, m.uc_a, d=SEG + timedelta(days=7), n=2, instrutor=m.i1, ambiente=m.s1))
    db.commit()
    assert a2.minutos_aula == 120  # hora-relógio: cada aula vale 1 h


def test_teorica_em_sala_e_pratica_no_laboratorio(db, mundo):
    m = mundo
    m.uc_c.ch_teorica, m.uc_c.ch_pratica = 8, 12  # presencial 20 h
    db.commit()
    entrada, meta = otimizacao.montar_entrada(db, m.cen, {"tipo": "instituicao"}, pesos_padrao(), 10, "parcial")
    partes = {meta["atividades"][a.chave]["parte"]: a for a in entrada.atividades if a.uc_id == m.uc_c.id}
    assert set(partes) == {"teorica", "pratica"}
    assert set(partes["teorica"].ambientes) <= {m.s1.id, m.s2.id} and m.lab1.id not in partes["teorica"].ambientes
    assert partes["pratica"].ambientes and set(partes["pratica"].ambientes) <= {m.lab1.id}


def test_maior_carga_primeiro(db, mundo):
    m = mundo
    assert "maior_carga" in CRITERIOS
    entrada, _ = otimizacao.montar_entrada(db, m.cen, {"tipo": "instituicao"}, pesos_padrao(), 10, "parcial")
    cargas = [a.carga_rel for a in entrada.atividades]
    assert max(cargas) == 1.0 and cargas == sorted(cargas, reverse=True)  # mesma prioridade: maior carga antes


def test_perfis_novos_tem_as_acoes(db, mundo):
    an = _usuario(db, "analista_adm", "a2@teste")
    orient = _usuario(db, "orientador", "o2@teste")
    ctx_a, ctx_o = carregar_contexto(db, an), carregar_contexto(db, orient)
    assert ctx_a.pode("entradas.gerenciar") and not ctx_a.pode("alocacoes.editar")
    assert ctx_o.pode("turmas.acompanhar") and not ctx_o.pode("entradas.gerenciar") and not ctx_o.pode("cadastros.editar")


def test_tipo_de_oferta_pelo_tipo_de_curso_e_versao():
    """Aprendizagem pode ser técnica (AIT) ou básica (AIB); EMP (PPC da empresa) em curso técnico sugere AIT; sem dúvida, não adivinha."""
    from app.api.registro import oferta_sugerida, ofertas_do_curso
    assert ofertas_do_curso("Técnico") == ["HTC", "AIT", "HTI"]
    assert ofertas_do_curso("Aprendizagem Industrial Técnica") == ["AIT"]  # não cai na regra de curso técnico
    assert ofertas_do_curso("Aprendizagem Industrial Básica") == ["AIB"]
    assert ofertas_do_curso("aprendizagem industrial") == ["AIB", "AIT"]
    assert ofertas_do_curso("") is None
    assert oferta_sugerida("técnico", "EMP") == "AIT" and oferta_sugerida("técnico", "SESI") == "HTI"
    assert oferta_sugerida("técnico", "SEDU") == "HTC"  # SEDU sempre HTC; HTI é do SESI
    assert oferta_sugerida("técnico", "") is None and oferta_sugerida("aprendizagem industrial", "EMP") is None
    assert oferta_sugerida("qualificação", "EMP") == "EMP" and oferta_sugerida(None, "EMP") is None
