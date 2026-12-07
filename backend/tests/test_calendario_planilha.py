"""Calendário escolar pela planilha F-OP-037: leitura, conferência dos dias letivos, calendário por turno da unidade e
calendário próprio da turma (seguir a escola ou individual)."""
import io
from datetime import date, datetime, time

from fastapi.testclient import TestClient
from openpyxl import Workbook

from app.main import app
from app.models import Turno
from app.services import calendario_planilha
from app.services.calendario import Calendarios

SEMANA = list("DSTQQSS")


def _planilha(turno="Noturno", unidade="Centro de Educação - SENAI Unidade 1", marcas=None, dias_fev=15):
    """Planilha no formato do calendário escolar: Fev e Mar/2027 lado a lado e a legenda."""
    marcas = marcas or {}
    wb = Workbook()
    ws = wb.active
    ws.title = "Celend_Bienal"
    ws["B5"], ws["F5"], ws["T5"], ws["V5"] = "UNIDADE DE ENSINO:", unidade, "TURNO:", turno
    ws["B6"], ws["D6"] = "CURSO:", "Curso Técnico"
    for col, (mes, dias) in zip((2, 10), ((2, dias_fev), (3, 22))):
        ws.cell(8, col, f"{['', '', 'Fev', 'Mar'][mes]}/2027 - {dias} dias")
        for k, s in enumerate(SEMANA):
            ws.cell(9, col + k, s)
        desloc = (date(2027, mes, 1).weekday() + 1) % 7
        for dia in range(1, 32):
            try:
                d = date(2027, mes, dia)
            except ValueError:
                break
            pos = dia - 1 + desloc
            ws.cell(10 + pos // 7, col + pos % 7, marcas.get(d, datetime(2027, mes, dia)))
    for i, (sig, desc) in enumerate([("C", "Compensação*"), ("CC", "Conselho de Classe*"), ("FN", "Feriado Nacional*"),
                                     ("FM", "Feriado Municipal*"), ("MSEP", "Capacitação na MSEP*"), ("ITS", "Início e Término de Semestre"),
                                     ("XYZ", "Sigla nova da unidade*")]):
        ws.cell(40 + i, 16, sig)
        ws.cell(40 + i, 17, desc)
    b = io.BytesIO()
    wb.save(b)
    return b.getvalue()


MARCAS = {date(2027, 2, 1): "ITS", date(2027, 2, 8): "C", date(2027, 2, 9): "C", date(2027, 2, 10): "C", date(2027, 2, 11): "MSEP",
          date(2027, 2, 12): "MSEP", date(2027, 3, 26): "FM"}


def _cli():
    c = TestClient(app)
    tok = c.post("/api/auth/login", json={"email": "admin@teste", "senha": "senha-forte-1"}).json()["token"]
    c.headers.update({"Authorization": f"Bearer {tok}"})
    return c


def test_le_e_confere_os_dias_letivos():
    r = calendario_planilha.ler(_planilha(marcas=MARCAS))
    assert r["periodo"] == "noturno" and r["data_inicio"] == "2027-02-01" and r["data_fim"] == "2027-03-31"
    fev, mar = r["meses"]
    # fevereiro: 1 (ITS, letivo) + 2–5 + 15–19 + 22–26 = 15; 8–12 compensação/MSEP sem aula
    assert (fev["calculado"], fev["informado"], fev["confere"]) == (15, 15, True)
    assert (mar["calculado"], mar["confere"]) == (22, True)  # 23 dias úteis − feriado municipal
    tipos = {e["codigo"]: e["tipo"] for e in r["excecoes"]}
    assert tipos == {"ITS": "evento", "C": "sem_aula", "MSEP": "sem_aula", "FM": "feriado"}
    # dias informados que não batem aparecem na conferência
    assert calendario_planilha.ler(_planilha(marcas=MARCAS, dias_fev=16))["nao_conferem"] == ["02/2027"]


def test_importa_por_turno_e_a_turma_segue_a_escola(db, mundo):
    m = mundo
    noite = Turno(unidade_id=m.unidade.id, codigo="N", nome="Noite", hora_inicio=time(18, 30), hora_fim=time(22, 0))
    db.add(noite)
    db.commit()
    c = _cli()
    arq = {"arquivo": ("cal_noturno.xlsm", _planilha(marcas=MARCAS), "application/octet-stream")}
    p = c.post("/api/calendarios/importar", files=arq).json()
    assert not p["gravado"] and p["previa"]["unidade_id"] == m.unidade.id and p["previa"]["periodo"] == "noturno"
    r = c.post("/api/calendarios/importar", files=arq, data={"confirmar": "true"})
    assert r.status_code == 200, r.text
    # diurno: outro arquivo, com feriado nacional em 15/03 só para o diurno
    arq_d = {"arquivo": ("cal_diurno.xlsm", _planilha("Diurno", marcas={**MARCAS, date(2027, 3, 15): "FN"}, dias_fev=15), "application/octet-stream")}
    assert c.post("/api/calendarios/importar", files=arq_d, data={"confirmar": "true"}).json()["gravado"]
    # a turma da manhã segue o diurno; a da noite, o noturno
    m.t1.data_inicio, m.t1.data_fim = date(2027, 2, 1), date(2027, 6, 30)
    m.t2.data_inicio, m.t2.data_fim, m.t2.turno_id = date(2027, 2, 1), date(2027, 6, 30), noite.id
    db.commit()
    cal = Calendarios(db)
    assert cal.dia_letivo(m.t1, date(2027, 3, 15))[0] is False and "FN" in cal.dia_letivo(m.t1, date(2027, 3, 15))[1]
    assert cal.dia_letivo(m.t2, date(2027, 3, 15))[0] is True
    assert cal.dia_letivo(m.t2, date(2027, 2, 8)) == (False, "sem aula (C) — Compensação")
    assert cal.dia_letivo(m.t2, date(2027, 2, 1))[0] is True  # início de semestre é letivo
    # reimportar substitui as marcações do mesmo calendário (não duplica)
    p = c.post("/api/calendarios/importar", files=arq).json()["previa"]
    assert p["substitui"] and p["substitui"]["marcacoes"] == 7
    assert len([x for x in c.get("/api/calendarios/escola").json() if x["periodo"]]) == 2


def test_calendario_proprio_da_turma(db, mundo):
    m = mundo
    c = _cli()
    m.t1.data_inicio, m.t1.data_fim = date(2027, 2, 1), date(2027, 6, 30)
    db.commit()
    arq = {"arquivo": ("turma.xlsx", _planilha("Diurno", marcas={date(2027, 3, 3): "CC"}), "application/octet-stream")}
    r = c.post("/api/calendarios/importar", files=arq, data={"turma_id": str(m.t1.id), "confirmar": "true"})
    assert r.status_code == 200, r.text
    info = c.get(f"/api/turmas/{m.t1.id}/calendario?mes=2027-03").json()["calendario"]
    assert info["modo"] == "proprio" and info["vigente"]["id"] == r.json()["calendario_id"]
    db.expire_all()
    assert Calendarios(db).dia_letivo(m.t1, date(2027, 3, 3))[0] is False
    # o calendário próprio não vira calendário da escola
    assert all(x["id"] != info["vigente"]["id"] for x in c.get("/api/calendarios/escola").json())
    # voltar a seguir a escola
    info = c.put(f"/api/turmas/{m.t1.id}/calendario-modo", json={"modo": "escola"}).json()
    assert info["modo"] == "escola" and info["vigente"]["id"] == m.cal.id
    # próprio sem calendário escolhido não passa
    m2 = c.put(f"/api/turmas/{m.t2.id}/calendario-modo", json={"modo": "proprio", "calendario_id": None})
    assert m2.status_code == 200  # t2 já tinha calendario_id: usa-o
