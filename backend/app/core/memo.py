"""Cache de leitura que dura uma requisição (uma sessão do banco).

Telas grandes (Início, riscos, indicadores, ocupação) repetem as mesmas consultas de apoio para cada turma, UC ou
instrutor: as regras de aula, os períodos do turno, as áreas e unidades do instrutor... O mapa de identidade do
SQLAlchemy não segura esses objetos (referência fraca), então cada repetição ia ao banco — na Vercel, longe do
Supabase, a soma passava do tempo limite (erro 504).

`memo(db, chave, calcular)` guarda o resultado em `db.info` e o devolve nas próximas chamadas. Qualquer gravação
(flush), commit ou rollback na sessão limpa o cache, então nunca se lê um valor que a própria requisição alterou.
Use só para LEITURAS que não mudam no meio de uma conta e trate o resultado como somente leitura.
"""
from __future__ import annotations

from typing import Any, Callable

from sqlalchemy import event
from sqlalchemy.orm import Session

_CHAVE = "_memo_requisicao"


def memo(db: Session, chave: tuple, calcular: Callable[[], Any]) -> Any:
    cache = db.info.get(_CHAVE)
    if cache is None:
        cache = db.info[_CHAVE] = {}
    if chave not in cache:
        cache[chave] = calcular()
    return cache[chave]


def limpar(db: Session) -> None:
    db.info.pop(_CHAVE, None)


@event.listens_for(Session, "after_flush")
def _apos_flush(sess, _ctx):
    limpar(sess)


@event.listens_for(Session, "after_commit")
def _apos_commit(sess):
    limpar(sess)


@event.listens_for(Session, "after_rollback")
def _apos_rollback(sess):
    limpar(sess)
