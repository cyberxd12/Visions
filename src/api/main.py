"""Criação da aplicação FastAPI."""

from fastapi import FastAPI

from src.api.erros import registrar_tratamento_erros
from src.api.rotas.leituras import roteador as roteador_leituras
from src.config.constants import Ambiente
from src.config.settings import Settings, settings


def criar_aplicacao(configuracoes: Settings = settings) -> FastAPI:
    """Cria a aplicação; a documentação interativa só existe em desenvolvimento."""
    em_desenvolvimento = configuracoes.ambiente is Ambiente.DESENVOLVIMENTO
    aplicacao = FastAPI(
        title="Leitor QrCode",
        docs_url="/api/docs" if em_desenvolvimento else None,
        openapi_url="/api/openapi.json" if em_desenvolvimento else None,
        redoc_url=None,
    )
    aplicacao.include_router(roteador_leituras)
    registrar_tratamento_erros(aplicacao)
    return aplicacao


app = criar_aplicacao()
