"""Testes da interpretação dos conteúdos de pagamento do core."""

import socket
from decimal import Decimal
from unittest.mock import Mock

import pytest

from src.core.conteudos.boleto import interpretar_boleto
from src.core.conteudos.pix import interpretar_pix, ler_campos_emv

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


INICIO_PIX = "00020126180014br.gov.bcb.pix5303986"


def ler_pix(texto: str) -> tuple[str, str, Decimal | None] | None:
    """Interpreta o Pix e devolve os campos, pois o modelo esconde o conteúdo no repr."""
    dados = interpretar_pix(texto)
    return dados and (dados.recebedor, dados.cidade, dados.valor)


def test_pix_do_banco_central() -> None:
    assert ler_pix(PIX) == ("Fulano de Tal", "BRASILIA", None)


@pytest.mark.parametrize(
    ("texto", "valor"),
    [
        pytest.param(f"{INICIO_PIX}5402105903Ana6004Vila6304C2CB", Decimal("10"), id="inteiro"),
        pytest.param(
            f"{INICIO_PIX}540410.55903Ana6004Vila630435E2", Decimal("10.5"), id="uma_casa"
        ),
        pytest.param(
            f"{INICIO_PIX}54071234.565903Ana6004Vila6304DC38", Decimal("1234.56"), id="duas_casas"
        ),
        pytest.param(f"{INICIO_PIX}540105903Ana6004Vila6304B356", None, id="zero"),
        pytest.param(f"{INICIO_PIX}54040.005903Ana6004Vila6304B14F", None, id="zero_com_casas"),
    ],
)
def test_pix_le_o_valor(texto: str, valor: Decimal | None) -> None:
    assert ler_pix(texto) == ("Ana", "Vila", valor)


@pytest.mark.parametrize(
    "texto",
    [
        pytest.param(f"{INICIO_PIX}5903Ana6004Vila6304B489", id="campo_26"),
        pytest.param("00020151180014br.gov.bcb.pix53039865903Ana6004Vila63044180", id="campo_51"),
        pytest.param("00020126180014BR.GOV.BCB.PIX53039865903Ana6004Vila630445D5", id="maiusculas"),
        pytest.param(
            "00020126160012exemplo.test27180014br.gov.bcb.pix53039865903Ana6004Vila63049499",
            id="depois_de_outro_arranjo",
        ),
        pytest.param(
            "0002012603abc27180014br.gov.bcb.pix53039865903Ana6004Vila63044663",
            id="depois_de_conta_malformada",
        ),
        pytest.param("00020126180014br.gov.bcb.pix5903Ana6004Vila6304480A", id="moeda_ausente"),
        pytest.param(f"{INICIO_PIX}5905 Ana 6006 Vila 63040609", id="espacos_nas_pontas"),
    ],
)
def test_pix_aceito(texto: str) -> None:
    assert ler_pix(texto) == ("Ana", "Vila", None)


def test_pix_com_acentos() -> None:
    texto = f"{INICIO_PIX}5914José Conceição6009São Paulo630452B6"
    assert ler_pix(texto) == ("José Conceição", "São Paulo", None)


def test_pix_dinamico_nunca_acessa_a_rede(monkeypatch: pytest.MonkeyPatch) -> None:
    acesso = Mock(side_effect=AssertionError("O core tentou acessar a rede."))
    for nome in ("socket", "create_connection", "getaddrinfo", "gethostbyname"):
        monkeypatch.setattr(socket, nome, acesso)

    texto = "00020126420014br.gov.bcb.pix2520exemplo.test/pix/abc53039865903Ana6004Vila6304BDB3"
    assert ler_pix(texto) == ("Ana", "Vila", None)
    acesso.assert_not_called()


@pytest.mark.parametrize(
    "texto",
    [
        pytest.param("texto comum", id="texto"),
        pytest.param(f"{PIX_SEM_CRC}63041D3E", id="crc_errado"),
        pytest.param(
            "00020126160012exemplo.test53039865903Ana6004Vila63047B46", id="sem_identificador"
        ),
        pytest.param(
            "00020125180014br.gov.bcb.pix53039865903Ana6004Vila6304F28E", id="so_no_campo_25"
        ),
        pytest.param(
            "00020152180014br.gov.bcb.pix53039865903Ana6004Vila63040787", id="so_no_campo_52"
        ),
        pytest.param(
            "00020126180114br.gov.bcb.pix53039865903Ana6004Vila6304DE03", id="em_outro_subcampo"
        ),
        pytest.param(f"{INICIO_PIX}6004Vila6304F7B7", id="recebedor_ausente"),
        pytest.param(f"{INICIO_PIX}59006004Vila63044E34", id="recebedor_vazio"),
        pytest.param(f"{INICIO_PIX}5902  6004Vila6304CC4D", id="recebedor_so_com_espacos"),
        pytest.param(f"{INICIO_PIX}5903Ana6304E154", id="cidade_ausente"),
        pytest.param(f"{INICIO_PIX}5903Ana60006304C513", id="cidade_vazia"),
        pytest.param(f"{INICIO_PIX}5903Ana6002  630407B6", id="cidade_so_com_espacos"),
        pytest.param(f"{INICIO_PIX}540510,505903Ana6004Vila63047A1F", id="valor_com_virgula"),
        pytest.param(f"{INICIO_PIX}5402-55903Ana6004Vila630407B4", id="valor_negativo"),
        pytest.param(f"{INICIO_PIX}54031e35903Ana6004Vila63044ECB", id="valor_com_expoente"),
        pytest.param(f"{INICIO_PIX}5403.505903Ana6004Vila63047769", id="valor_sem_inteiros"),
        pytest.param(f"{INICIO_PIX}540310.5903Ana6004Vila63045CA8", id="valor_sem_centavos"),
        pytest.param(f"{INICIO_PIX}54051.2345903Ana6004Vila630489E7", id="valor_com_tres_casas"),
        pytest.param(f"{INICIO_PIX}54005903Ana6004Vila6304E3CB", id="valor_vazio"),
        pytest.param(
            "00020126180014br.gov.bcb.pix53038405903Ana6004Vila6304CC36", id="outra_moeda"
        ),
    ],
)
def test_pix_recusado(texto: str) -> None:
    assert ler_pix(texto) is None


# As linhas e os dígitos também estão escritos à mão, pelo mesmo motivo dos CRCs.
BOLETO = "00193373700000001000500940144816060680935031"
LINHA_BOLETO = "00190500954014481606906809350314337370000000100"


def ler_boleto(texto: str) -> tuple[str, str | None] | None:
    """Interpreta o boleto e devolve os campos, pois o modelo esconde o conteúdo no repr."""
    dados = interpretar_boleto(texto)
    return dados and (dados.codigo, dados.linha_digitavel)


@pytest.mark.parametrize(
    ("codigo", "linha"),
    [
        pytest.param(BOLETO, LINHA_BOLETO, id="referencia"),
        pytest.param(
            "99991123400000150751234567890123456789000005",
            "99991234596789012345767890000051112340000015075",
            id="resto_0_no_digito_geral",
        ),
        pytest.param(
            "99991123400000150751234567890123456789000014",
            "99991234596789012345767890000143112340000015075",
            id="resto_1_no_digito_geral",
        ),
        pytest.param(
            "99998123400000150751234567890123456789000001",
            "99991234596789012345767890000010812340000015075",
            id="digito_0_no_terceiro_campo",
        ),
    ],
)
def test_boleto_bancario_com_linha_digitavel(codigo: str, linha: str) -> None:
    assert ler_boleto(codigo) == (codigo, linha)


def test_boleto_ignora_espacos_e_quebras_nas_pontas() -> None:
    assert ler_boleto(f" \r\n\t{BOLETO} \r\n") == (BOLETO, LINHA_BOLETO)


@pytest.mark.parametrize(
    "codigo",
    [
        pytest.param("00194373700000001000500940144816060680935031", id="digito_geral_errado"),
        # O dígito correto é 1, pois 11 - resto dá 10.
        pytest.param("99990123400000150751234567890123456789000014", id="digito_geral_0"),
        pytest.param("00193373700000001000500940144816060680935032", id="outro_digito_alterado"),
    ],
)
def test_boleto_com_digito_que_nao_confere_fica_sem_linha(codigo: str) -> None:
    assert ler_boleto(codigo) == (codigo, None)


@pytest.mark.parametrize(
    ("codigo", "linha"),
    [
        pytest.param(
            "84670000001435900240200240500024384221010811",
            "846700000017435900240209024050002435842210108119",
            id="modulo_10_terceiro_digito_6",
        ),
        pytest.param(
            "83620000000667800481001809756573100158963608",
            "836200000005667800481000180975657313001589636081",
            id="modulo_10_outra_referencia",
        ),
        pytest.param(
            "82750000001507512345678901234567890123456789",
            "827500000019507512345673890123456786901234567898",
            id="modulo_10_terceiro_digito_7",
        ),
        pytest.param(
            "85820000000572503282035607082021053959190446",
            "858200000007572503282030560708202107539591904460",
            id="modulo_11_terceiro_digito_8",
        ),
        pytest.param(
            "81900000001507512345678901234567890123456789",
            "819000000010507512345677890123456785901234567894",
            id="modulo_11_terceiro_digito_9",
        ),
        pytest.param(
            "82800000001500812345678901234567890123456789",
            "828000000010500812345675890123456785901234567894",
            id="resto_0_no_digito_geral",
        ),
        pytest.param(
            "82900000001500012345678901234567890123456789",
            "829000000018500012345670890123456785901234567894",
            id="resto_1_no_digito_geral",
        ),
    ],
)
def test_conta_de_consumo_com_linha_digitavel(codigo: str, linha: str) -> None:
    assert ler_boleto(codigo) == (codigo, linha)


@pytest.mark.parametrize(
    "codigo",
    [
        # Nos dois primeiros, o dígito geral confere só pelo módulo que não se aplica.
        pytest.param(
            "84600000001435900240200240500024384221010811", id="digito_geral_errado_no_modulo_10"
        ),
        pytest.param(
            "85810000000572503282035607082021053959190446", id="digito_geral_errado_no_modulo_11"
        ),
        pytest.param("84670000001435900240200240500024384221010812", id="outro_digito_alterado"),
        # Nos dois seguintes, o dígito geral confere tanto em módulo 10 quanto em módulo 11.
        pytest.param("82070000001500312345678901234567890123456789", id="terceiro_digito_0"),
        pytest.param("82520000001500712345678901234567890123456789", id="terceiro_digito_5"),
        pytest.param("82881234000000150861234567890123456789012345", id="so_pela_regra_bancaria"),
    ],
)
def test_conta_de_consumo_invalida_fica_sem_linha(codigo: str) -> None:
    assert ler_boleto(codigo) == (codigo, None)


@pytest.mark.parametrize(
    "texto",
    [
        pytest.param("", id="vazio"),
        pytest.param("texto comum", id="texto"),
        pytest.param("0019337370000000100050094014481606068093503", id="43_digitos"),
        pytest.param("001933737000000010005009401448160606809350310", id="45_digitos"),
        pytest.param("0019337370000000100050A940144816060680935031", id="letra_no_meio"),
        pytest.param("0019337370000000100050 0940144816060680935031", id="espaco_no_meio"),
        pytest.param("001933737000000010005009401448160606809350\u06631", id="digito_unicode"),
        pytest.param(LINHA_BOLETO, id="linha_digitavel"),
    ],
)
def test_boleto_recusado(texto: str) -> None:
    assert ler_boleto(texto) is None
