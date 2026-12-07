"""Acessos da equipe em lote: todo instrutor ativo ganha login ligado ao cadastro; os demais perfis entram por lista.
Login local: senha inicial comum (bcrypt) e troca obrigatória no primeiro acesso."""
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.main import app
from app.models import Instrutor, Usuario


def _login(c, email, senha):
    r = c.post("/api/auth/login", json={"email": email, "senha": senha})
    assert r.status_code == 200, r.text
    return r.json()


def test_acessos_dos_instrutores_em_lote(db, mundo):
    insts = db.scalars(select(Instrutor).where(Instrutor.ativo.is_(True)).order_by(Instrutor.id)).all()
    assert len(insts) >= 3
    insts[0].email = "um@teste"
    insts[1].email = "admin@teste"  # já usado por outro perfil
    for i in insts[2:]:
        i.email = None
    db.commit()
    c = TestClient(app)
    adm = {"Authorization": f"Bearer {_login(c, 'admin@teste', 'senha-forte-1')['token']}"}

    p = c.get("/api/instrutores/acessos-pendentes", headers=adm).json()
    sit = {x["id"]: x["situacao"] for x in p["sem_acesso"]}
    assert sit[insts[0].id] == "pronto" and sit[insts[1].id] == "email_em_uso" and sit[insts[2].id] == "sem_email"

    assert c.post("/api/instrutores/acessos-em-lote", json={"senha": "curta"}, headers=adm).status_code in (400, 422)
    r = c.post("/api/instrutores/acessos-em-lote", headers=adm,
               json={"senha": "inicial-2027", "emails": {str(insts[2].id): "Tres@Teste"}}).json()
    nomes = {x["instrutor"] for x in r["criados"]}
    assert insts[0].nome in nomes and insts[2].nome in nomes and insts[1].nome not in nomes
    assert any(f["instrutor"] == insts[1].nome for f in r["falhas"])
    db.expire_all()
    assert db.get(Instrutor, insts[2].id).email == "tres@teste"

    # entra com a senha inicial e precisa trocar antes de usar o portal
    eu = _login(c, "um@teste", "inicial-2027")["usuario"]
    assert eu["perfil"] == "instrutor" and eu["instrutor_id"] == insts[0].id and eu["trocar_senha"] is True
    h = {"Authorization": f"Bearer {_login(c, 'um@teste', 'inicial-2027')['token']}"}
    assert c.get("/api/portal/eu", headers=h).status_code == 403
    assert c.post("/api/auth/senha", json={"senha_atual": "inicial-2027", "nova_senha": "minha-senha-9"}, headers=h).status_code == 200
    assert c.get("/api/portal/eu", headers=h).status_code == 200

    # repetir não duplica
    r2 = c.post("/api/instrutores/acessos-em-lote", json={"senha": "inicial-2027"}, headers=adm).json()
    assert insts[0].nome not in {x["instrutor"] for x in r2["criados"]}
    assert db.scalars(select(Usuario).where(Usuario.instrutor_id == insts[0].id)).all().__len__() == 1


def test_lote_de_usuarios_da_equipe(db, mundo):
    c = TestClient(app)
    adm = {"Authorization": f"Bearer {_login(c, 'admin@teste', 'senha-forte-1')['token']}"}
    linhas = [{"nome": "Pessoa Supervisão", "email": "sup@teste", "perfil": "Supervisão"},
              {"nome": "Pessoa Planejamento", "email": "plan@teste", "perfil": "planejador"},
              {"nome": "Pessoa Adm", "email": "adm2@teste", "perfil": "Analista administrativo"},
              {"nome": "Já existe", "email": "ADMIN@teste", "perfil": "observador"},
              {"nome": "Sem perfil", "email": "x@teste", "perfil": "diretor"},
              {"nome": "Instrutor", "email": "i@teste", "perfil": "instrutor"}]
    r = c.post("/api/usuarios/lote", json={"senha": "inicial-2027", "linhas": linhas}, headers=adm).json()
    assert {x["email"]: x["perfil"] for x in r["criados"]} == {"sup@teste": "coordenador", "plan@teste": "planejador", "adm2@teste": "analista_adm"}
    assert [x["email"] for x in r["pulados"]] == ["admin@teste"]
    assert len(r["falhas"]) == 2
    u = _login(c, "sup@teste", "inicial-2027")["usuario"]
    assert u["perfil"] == "coordenador" and u["trocar_senha"] is True and u["acesso_global"] is True
