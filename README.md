<p align="center">
  <img src="frontend/public/icone-192.png" alt="Ícone do Visions" width="96">
</p>

# Visions

Leitor de QR Code e código de barras que funciona no navegador, pela câmera ou por imagem, e mostra o conteúdo antes de qualquer ação.

**Acesse:** https://vision-five-eta.vercel.app

<p align="center">
  <img width="400" height="760" alt="Prévia do Visions em uso" src="https://github.com/user-attachments/assets/182bade8-bcd0-4273-adb7-ebdeb4082bed">
</p>

## O que faz

- Lê pela câmera do celular ou do computador, ou a partir de uma imagem JPEG, PNG ou WebP.
- Detecta o formato automaticamente: QR Code, EAN-13, EAN-8, UPC-A, UPC-E, ITF, Code 128 e Code 39.
- Lê vários códigos de uma vez, pela câmera ou em uma imagem. Na câmera, contorna cada código reconhecido, mostra quantos encontrou e pausa sozinha.
- Pode ser instalado como aplicativo (PWA).
- Sem conexão, a câmera continua lendo, mas mostra só o texto e o formato.

O conteúdo lido é identificado e organizado por tipo:

| Conteúdo | O que aparece |
| :--- | :--- |
| Link | Domínio em destaque e endereço completo |
| Wi-Fi | Rede, segurança e senha |
| Contato (vCard) | Nome, telefones e e-mails |
| Pix | Recebedor, valor e cidade |
| Boleto | Código e linha digitável |
| Outros | Texto puro |

Em ITF, são aceitos só códigos de caixa (14 dígitos) e de boleto (44 dígitos).

## Privacidade e segurança

- O vídeo da câmera é lido no próprio aparelho. Só o texto e o formato dos códigos vão para a API.
- A imagem enviada é processada em memória e não é gravada.
- O conteúdo lido não é registrado em log, e não há histórico nem login.
- Links nunca abrem sozinhos, e só endereços `http` e `https` podem ser abertos.

O app mostra o destino de um link, mas não verifica se ele é confiável. Em pagamentos, confira os dados no aplicativo do banco.

## Como funciona

1. **Câmera:** o navegador reúne os códigos de vários quadros com `zxing-wasm` e envia o texto e o formato de todos à API, em uma só requisição.
2. **Imagem:** o navegador reduz a foto, se necessário, e a API lê os códigos com `zxing-cpp`.
3. **Interpretação:** nos dois casos, o core identifica o tipo de conteúdo e extrai os dados.

| Camada | Diretório | Tecnologias |
| :--- | :--- | :--- |
| Frontend | `frontend/` | React, TypeScript, Vite e `zxing-wasm` |
| API | `src/api/` | FastAPI e Pydantic |
| Core | `src/core/` | Python, `zxing-cpp` e Pillow |
| Configuração | `src/config/` | Pydantic Settings |
| Testes | `tests/` | pytest, Vitest e Testing Library |

## Como rodar

Você precisa de Python 3.14 e de Node.js 22.22.2, 24.15 ou 26, ou mais recente dentro dessas versões.

### 1. Instale as dependências

No Windows (PowerShell):

```powershell
git clone https://github.com/cyberxd12/Visions.git
cd Visions
py -3.14 -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
npm --prefix frontend ci
Copy-Item .env.example .env
```

No Linux ou macOS:

```bash
git clone https://github.com/cyberxd12/Visions.git
cd Visions
python3.14 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
npm --prefix frontend ci
cp .env.example .env
```

O `.env` define `AMBIENTE=desenvolvimento`. Sem ele, a API roda em modo de produção, sem a documentação interativa.

### 2. Inicie a API

Com o ambiente virtual ativo:

```bash
uvicorn src.api.main:app --reload
```

### 3. Inicie o frontend

Em outro terminal:

```bash
npm --prefix frontend run dev
```

Abra o endereço mostrado no terminal, normalmente http://localhost:5173. O frontend encaminha as chamadas de `/api` para a API local, na porta 8000.

A câmera só funciona em `localhost` ou em HTTPS. Por isso, abrir o endereço de rede do computador no celular não libera a câmera.

## Testes e build

| Ação | Comando |
| :--- | :--- |
| Testes do core e da API | `pytest` |
| Testes do frontend, com checagem de tipos | `npm --prefix frontend test` |
| Build do frontend | `npm --prefix frontend run build` |

## API

| Rota | Entrada | Limite |
| :--- | :--- | :--- |
| `POST /api/leituras/texto` | JSON com `texto` e `formato` | 7.089 caracteres |
| `POST /api/leituras/textos` | JSON com `codigos`, uma lista de itens com `texto` e `formato` | 50 códigos, com 7.089 caracteres cada |
| `POST /api/leituras/imagem` | Imagem no corpo da requisição, com o `Content-Type` dela | 4 MB e 64 milhões de pixels |

Exemplo:

```bash
curl -X POST http://127.0.0.1:8000/api/leituras/texto \
  -H "Content-Type: application/json" \
  -d '{"texto": "https://example.com", "formato": "qr_code"}'
```

```json
{
  "leituras": [
    {
      "texto": "https://example.com",
      "formato": "qr_code",
      "tipo": "link",
      "dados": {
        "endereco": "https://example.com",
        "dominio": "example.com",
        "dominio_punycode": null
      }
    }
  ]
}
```

Uma imagem sem códigos devolve `leituras` vazia. Os erros trazem `codigo` e `mensagem`.

Em desenvolvimento, a documentação interativa fica em http://127.0.0.1:8000/api/docs.

## Publicação

O projeto é publicado na Vercel, com o frontend e a API no mesmo domínio. A configuração está em [vercel.json](vercel.json), e a lista do que é enviado, em [.vercelignore](.vercelignore).

## Licença

[MIT](LICENSE)

## Feito por

Luiz Felipe A. santos
