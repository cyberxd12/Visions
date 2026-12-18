"""Confere a leitura de imagens com os códigos usados também no teste da câmera.

`tests/codigosReferencia.json` guarda os desenhos e os resultados esperados.
`tests/frontend/decodificador.test.ts` lê o mesmo arquivo; assim, câmera e imagem
precisam dar o mesmo resultado.

Para incluir um caso, escreva à mão `nome`, `gerado` e `esperado`, com `"modulos": []`, e
execute na raiz do projeto, em Git Bash, para redesenhar os módulos:

    PYTHONPATH=. .venv/Scripts/python tests/core/test_codigos_referencia.py

O comando nunca altera os valores esperados.
"""

import json
from io import BytesIO
from pathlib import Path

import pytest
import zxingcpp
from PIL import Image, ImageOps

from src.config.constants import FormatoCodigo
from src.core.decodificador import decodificar_imagem

ARQUIVO_REFERENCIA = Path(__file__).parents[1] / "codigosReferencia.json"
CASOS = json.loads(ARQUIVO_REFERENCIA.read_text(encoding="utf-8"))

# Iguais às do teste do frontend, para que os dois leiam a mesma imagem.
ESCALA = 4
MARGEM = 40
ALTURA_BARRAS = 50


def desenhar(modulos: list[str]) -> bytes:
    """Desenha os módulos ("1" é preto) em PNG; uma única linha representa barras."""
    linhas = modulos * ALTURA_BARRAS if len(modulos) == 1 else modulos
    pixels = bytes(0 if modulo == "1" else 255 for linha in linhas for modulo in linha)
    imagem = Image.frombytes("L", (len(linhas[0]), len(linhas)), pixels)
    destino = BytesIO()
    ImageOps.expand(ImageOps.scale(imagem, ESCALA, Image.Resampling.NEAREST), MARGEM, 255).save(
        destino, "PNG"
    )
    return destino.getvalue()


def gerar_modulos(formato: str, conteudo: str) -> list[str]:
    """Gera os módulos, sem a margem; códigos de barras viram uma única linha."""
    codigo = zxingcpp.create_barcode(conteudo, zxingcpp.BarcodeFormat[formato])
    imagem = Image.fromarray(codigo.to_image(scale=1))
    if codigo.symbology in zxingcpp.barcode_formats_list(zxingcpp.BarcodeFormat.AllLinear):
        # O meio do desenho evita as barras de proteção do ITF-14 e as guias do EAN.
        meio = imagem.height // 2
        imagem = imagem.crop((0, meio, imagem.width, meio + 1))
    imagem = imagem.crop(ImageOps.invert(imagem).getbbox())
    pixels = "".join("0" if pixel else "1" for pixel in imagem.tobytes())
    return [pixels[i : i + imagem.width] for i in range(0, len(pixels), imagem.width)]


def test_referencia_cobre_todos_os_formatos() -> None:
    assert {codigo["formato"] for caso in CASOS for codigo in caso["esperado"]} == set(
        FormatoCodigo
    )


@pytest.mark.parametrize("caso", CASOS, ids=lambda caso: caso["nome"])
def test_imagem_resulta_no_codigo_de_referencia(caso: dict) -> None:
    codigos = decodificar_imagem(desenhar(caso["modulos"]))

    assert [{"texto": codigo.texto, "formato": codigo.formato} for codigo in codigos] == caso[
        "esperado"
    ]


if __name__ == "__main__":
    for caso in CASOS:
        if caso["gerado"]:
            caso["modulos"] = gerar_modulos(**caso["gerado"])
    ARQUIVO_REFERENCIA.write_text(
        json.dumps(CASOS, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n"
    )
