"""Constantes da aplicação: formatos, tipos de imagem e limites de entrada.

Valores sensíveis ou que variam por ambiente ficam em `settings.py`.
"""

from enum import StrEnum


class FormatoCodigo(StrEnum):
    """Formatos de código aceitos.

    Os valores fazem parte do contrato da API e não dependem da biblioteca de leitura.
    """

    QR_CODE = "qr_code"
    EAN_13 = "ean_13"
    EAN_8 = "ean_8"
    UPC_A = "upc_a"
    UPC_E = "upc_e"
    ITF = "itf"
    CODE_128 = "code_128"
    CODE_39 = "code_39"


class TipoImagem(StrEnum):
    """Tipos MIME de imagem aceitos no envio."""

    JPEG = "image/jpeg"
    PNG = "image/png"
    WEBP = "image/webp"


class Ambiente(StrEnum):
    """Ambientes de execução aceitos."""

    DESENVOLVIMENTO = "desenvolvimento"
    PRODUCAO = "producao"


# 4 MB: fica abaixo dos 4,5 MB que a Vercel aceita por requisição.
LIMITE_BYTES_IMAGEM = 4 * 1024 * 1024

# Aceita fotos de 48 e 50 MP e barra imagens pequenas em bytes, mas enormes ao abrir.
LIMITE_PIXELS_IMAGEM = 64_000_000

# Capacidade numérica máxima de um QR Code, o formato aceito que comporta mais texto.
LIMITE_CARACTERES_TEXTO = 7_089

# Códigos por envio da câmera: sobra para uma folha ou embalagem e limita o trabalho por requisição.
LIMITE_CODIGOS_ENVIO = 50

# Únicos tamanhos de ITF aceitos, em dígitos: caixas de produtos (ITF-14) e boletos. O de caixa
# exige também o dígito verificador, porque um boleto inclinado pode ser lido em pedaços de 14.
TAMANHO_ITF_CAIXA = 14
TAMANHO_ITF_BOLETO = 44
