"""Testes da interpretação dos conteúdos de pagamento do core."""

import pytest

from src.core.conteudos.pix import ler_campos_emv

# Os CRCs estão escritos à mão, pois calculá-los aqui repetiria o código testado.

# Exemplo público do Banco Central.
PIX_SEM_CRC = (
    "00020126580014br.gov.bcb.pix0136123e4567-e12b-12d1-a456-426655440000"
    "5204000053039865802BR5913Fulano de Tal6008BRASILIA62070503***"
)
PIX = f"{PIX_SEM_CRC}63041D3D"
CAMPOS_PIX = {
    "00": "01",
    "26": "0014br.gov.bcb.pix0136123e4567-e12b-12d1-a456-426655440000",
    "52": "0000",
    "53": "986",
    "58": "BR",
    "59": "Fulano de Tal",
    "60": "BRASILIA",
    "62": "0503***",
    "63": "1D3D",
}


@pytest.mark.parametrize(
    ("texto", "campos"),
    [
        pytest.param(PIX, CAMPOS_PIX, id="exemplo_do_banco_central"),
        pytest.param(f"{PIX_SEM_CRC}63041d3d", CAMPOS_PIX | {"63": "1d3d"}, id="crc_em_minusculas"),
        pytest.param(f" \r\n\t{PIX} \r\n", CAMPOS_PIX, id="espacos_e_quebras_nas_pontas"),
        pytest.param(
            "0002015904José63047B14",
            {"00": "01", "59": "José", "63": "7B14"},
            id="acento_com_tamanho_em_caracteres",
        ),
        pytest.param(
            "00020159006304C6B6", {"00": "01", "59": "", "63": "C6B6"}, id="campo_de_tamanho_zero"
        ),
    ],
)
def test_campos_emv_aceitos(texto: str, campos: dict[str, str]) -> None:
    assert ler_campos_emv(texto) == campos


@pytest.mark.parametrize(
    "texto",
    [
        pytest.param("", id="vazio"),
        pytest.param("texto comum", id="texto"),
        pytest.param(f"{PIX_SEM_CRC}63041D3E", id="crc_errado"),
        pytest.param(PIX.replace("Fulano", "Fulana"), id="valor_alterado"),
        pytest.param(PIX_SEM_CRC, id="crc_ausente"),
    ],
)
def test_campos_emv_recusados(texto: str) -> None:
    assert ler_campos_emv(texto) is None


@pytest.mark.parametrize(
    "texto",
    [
        # O CRC completo é 0CD2; só falta o zero à esquerda.
        pytest.param("0002015907Maria026303CD2", id="crc_com_tamanho_3"),
        # O quinto caractere é um zero à esquerda do CRC correto.
        pytest.param("0002015905Maria63050ABBA", id="crc_com_tamanho_5"),
        pytest.param("0002015905Maria6304D5356001A", id="campo_depois_do_crc"),
        pytest.param("0002015905Maria6304D53560", id="sobra_no_fim"),
        # Aqui o CRC vale para todo o texto, menos os 4 últimos caracteres.
        pytest.param("0002015905Maria63049CC66004Vila", id="campo_depois_do_crc_que_o_inclui"),
        pytest.param("0002015905Maria6304434560", id="sobra_no_fim_com_crc_que_a_considera"),
        pytest.param("0002015905Maria6305C514", id="tamanho_maior_que_o_restante"),
        pytest.param("0002010002015905Maria63045BDD", id="identificador_repetido"),
        pytest.param("0002015A05Maria63044A2D", id="identificador_com_letra"),
        pytest.param("000201+905Maria630447B0", id="identificador_com_sinal"),
        pytest.param("0002015\u066905Maria63044EF3", id="identificador_com_digito_unicode"),
        pytest.param("000201590AMaria6304A781", id="tamanho_com_letra"),
        pytest.param("00020159+5Maria63045A7C", id="tamanho_com_sinal"),
        pytest.param("000201590\u0665Maria630464A7", id="tamanho_com_digito_unicode"),
        pytest.param("0002015905José63041451", id="acento_com_tamanho_em_bytes"),
        # CRC dos bytes que o surrogate teria se o UTF-8 o permitisse.
        pytest.param("0002015901\ud800630441CB", id="surrogate_isolado"),
    ],
)
def test_campos_emv_recusados_mesmo_com_crc_correto(texto: str) -> None:
    assert ler_campos_emv(texto) is None
