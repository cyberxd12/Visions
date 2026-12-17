"""Testes da identificação do tipo de conteúdo do core."""

from io import BytesIO

import pytest
import zxingcpp
from PIL import Image, ImageOps

from src.config.constants import FormatoCodigo
from src.core.decodificador import decodificar_imagem
from src.core.interpretador import interpretar_conteudo
from src.core.modelos import (
    CodigoDecodificado,
    ConteudoInterpretado,
    DadosBoleto,
    DadosContato,
    DadosLink,
    DadosPix,
    DadosWifi,
    TipoConteudo,
)

LINK = "https://exemplo.test/a?b=1"
WIFI = "WIFI:T:WPA;S:Rede Fictícia;P:senha123;;"
CONTATO = "BEGIN:VCARD\r\nVERSION:3.0\r\nFN:José Conceição\r\nEND:VCARD"

# Exemplo público do Banco Central.
PIX_SEM_CRC = (
    "00020126580014br.gov.bcb.pix0136123e4567-e12b-12d1-a456-426655440000"
    "5204000053039865802BR5913Fulano de Tal6008BRASILIA62070503***"
)
PIX = f"{PIX_SEM_CRC}63041D3D"

BOLETO = "00193373700000001000500940144816060680935031"
LINHA_BOLETO = "00190500954014481606906809350314337370000000100"
CONTA = "84670000001435900240200240500024384221010811"
LINHA_CONTA = "846700000017435900240209024050002435842210108119"


def interpretar(texto: str, formato: FormatoCodigo = FormatoCodigo.QR_CODE) -> ConteudoInterpretado:
    """Interpreta o texto como se tivesse sido lido no formato indicado."""
    return interpretar_conteudo(CodigoDecodificado(texto, formato))


def gerar_codigo(texto: str, formato: str) -> Image.Image:
    """Desenha o código em tons de cinza, com margem branca."""
    codigo = zxingcpp.create_barcode(texto, zxingcpp.BarcodeFormat[formato])
    return ImageOps.expand(Image.fromarray(codigo.to_image(scale=4)), border=40, fill=255)


@pytest.mark.parametrize(
    ("texto", "formato", "tipo", "classe", "campo", "valor"),
    [
        pytest.param(
            LINK,
            FormatoCodigo.QR_CODE,
            TipoConteudo.LINK,
            DadosLink,
            "dominio",
            "exemplo.test",
            id="link",
        ),
        pytest.param(
            LINK,
            FormatoCodigo.CODE_128,
            TipoConteudo.LINK,
            DadosLink,
            "dominio",
            "exemplo.test",
            id="link_em_code_128",
        ),
        pytest.param(
            WIFI,
            FormatoCodigo.QR_CODE,
            TipoConteudo.WIFI,
            DadosWifi,
            "rede",
            "Rede Fictícia",
            id="wifi",
        ),
        pytest.param(
            CONTATO,
            FormatoCodigo.QR_CODE,
            TipoConteudo.CONTATO,
            DadosContato,
            "nome",
            "José Conceição",
            id="contato",
        ),
        pytest.param(
            PIX,
            FormatoCodigo.QR_CODE,
            TipoConteudo.PIX,
            DadosPix,
            "recebedor",
            "Fulano de Tal",
            id="pix",
        ),
        pytest.param(
            BOLETO,
            FormatoCodigo.ITF,
            TipoConteudo.BOLETO,
            DadosBoleto,
            "linha_digitavel",
            LINHA_BOLETO,
            id="boleto_bancario",
        ),
        pytest.param(
            CONTA,
            FormatoCodigo.ITF,
            TipoConteudo.BOLETO,
            DadosBoleto,
            "linha_digitavel",
            LINHA_CONTA,
            id="conta_de_consumo",
        ),
        pytest.param(
            "00194373700000001000500940144816060680935031",
            FormatoCodigo.ITF,
            TipoConteudo.BOLETO,
            DadosBoleto,
            "linha_digitavel",
            None,
            id="boleto_com_digito_errado",
        ),
    ],
)
def test_conteudo_reconhecido(
    texto: str,
    formato: FormatoCodigo,
    tipo: TipoConteudo,
    classe: type,
    campo: str,
    valor: str | None,
) -> None:
    resultado = interpretar(texto, formato)

    assert resultado.tipo is tipo
    assert isinstance(resultado.dados, classe)
    assert getattr(resultado.dados, campo) == valor


@pytest.mark.parametrize(
    ("texto", "formato"),
    [
        pytest.param("Olá, coração!", FormatoCodigo.QR_CODE, id="texto_comum"),
        pytest.param("", FormatoCodigo.QR_CODE, id="vazio"),
        pytest.param("", FormatoCodigo.ITF, id="vazio_em_itf"),
        pytest.param("12345678901231", FormatoCodigo.ITF, id="itf_com_14_digitos"),
        # O dígito geral confere, mas só o ITF indica boleto.
        pytest.param(BOLETO, FormatoCodigo.CODE_128, id="44_digitos_em_code_128"),
        pytest.param(BOLETO, FormatoCodigo.QR_CODE, id="44_digitos_em_qr_code"),
        pytest.param("https://", FormatoCodigo.QR_CODE, id="link_malformado"),
        pytest.param("WIFI:S:a;senha;;", FormatoCodigo.QR_CODE, id="wifi_malformado"),
        pytest.param("BEGIN:VCARD", FormatoCodigo.QR_CODE, id="contato_sem_dados"),
        pytest.param(f"{PIX_SEM_CRC}63041D3E", FormatoCodigo.QR_CODE, id="pix_com_crc_errado"),
    ],
)
def test_conteudo_nao_reconhecido_vira_texto(texto: str, formato: FormatoCodigo) -> None:
    resultado = interpretar(texto, formato)

    assert resultado.tipo is TipoConteudo.TEXTO
    assert resultado.dados is None
    assert resultado.codigo == CodigoDecodificado(texto, formato)


@pytest.mark.parametrize(
    ("texto", "formato", "tipo"),
    [
        pytest.param("  texto \r\n", FormatoCodigo.QR_CODE, TipoConteudo.TEXTO, id="texto"),
        pytest.param(f"  {LINK} \r\n", FormatoCodigo.QR_CODE, TipoConteudo.LINK, id="link"),
        pytest.param(f"  {BOLETO} \r\n", FormatoCodigo.ITF, TipoConteudo.BOLETO, id="boleto"),
    ],
)
def test_codigo_original_mantem_espacos_nas_pontas(
    texto: str, formato: FormatoCodigo, tipo: TipoConteudo
) -> None:
    resultado = interpretar(texto, formato)

    assert resultado.tipo is tipo
    assert resultado.codigo == CodigoDecodificado(texto, formato)


def test_da_imagem_aos_dados_de_cada_codigo() -> None:
    wifi, boleto = gerar_codigo(WIFI, "QRCode"), gerar_codigo(BOLETO, "ITF")
    conjunto = Image.new("L", (max(wifi.width, boleto.width), wifi.height + boleto.height), 255)
    conjunto.paste(wifi, (0, 0))
    conjunto.paste(boleto, (0, wifi.height))
    destino = BytesIO()
    conjunto.save(destino, format="PNG")

    resultados = [interpretar_conteudo(codigo) for codigo in decodificar_imagem(destino.getvalue())]

    assert len(resultados) == 2
    dados = {resultado.tipo: resultado.dados for resultado in resultados}
    assert dados == {
        TipoConteudo.WIFI: DadosWifi("Rede Fictícia", "WPA", "senha123"),
        TipoConteudo.BOLETO: DadosBoleto(BOLETO, LINHA_BOLETO),
    }
