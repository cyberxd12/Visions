"""Rotas de leitura de códigos."""

from fastapi import APIRouter

from src.api.schemas import EntradaTexto, RespostaLeituras
from src.core.interpretador import interpretar_conteudo
from src.core.modelos import CodigoDecodificado

roteador = APIRouter(prefix="/api/leituras", tags=["leituras"])


# Função síncrona: o FastAPI a executa fora do loop assíncrono.
@roteador.post("/texto")
def ler_texto(entrada: EntradaTexto) -> RespostaLeituras:
    """Interpreta o texto de um código lido pela câmera."""
    codigo = CodigoDecodificado(texto=entrada.texto, formato=entrada.formato)
    return RespostaLeituras.model_validate({"leituras": [interpretar_conteudo(codigo)]})
