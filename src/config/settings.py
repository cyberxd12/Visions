"""Configurações lidas do ambiente. Único ponto do projeto que lê variáveis de ambiente."""

from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

from src.config.constants import Ambiente

RAIZ_PROJETO = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    """Configurações da aplicação que variam por ambiente."""

    model_config = SettingsConfigDict(
        env_file=RAIZ_PROJETO / ".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    # O padrão é produção para que a falta da variável deixe a API no modo mais restrito.
    ambiente: Ambiente = Ambiente.PRODUCAO


settings = Settings()
