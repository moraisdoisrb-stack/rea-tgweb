# Deploy do cliente Nexo (tweb) no Railway

O cliente roda em **origem separada** do CRM (`https://hot-agent.up.railway.app`).

Repositório: `https://github.com/moraisdoisrb-stack/rea-tgweb`
Branch de deploy: **`rea/nexo`** (`master` é o upstream puro — não deployar dela).

## Modelo de arquivos (importante)

O build do Vite gera `dist/` **sem** copiar `public/` (`copyPublicDir: false`).
O site funciona servindo os dois juntos, como o `server.js` do repo faz:

1. `dist/` — `index.html` + chunks JS do build atual (tem precedência).
2. `public/` — assets estáticos (ícones, áudio, fontes, TGS, manifests, lang packs).

Servir só `dist/` como site estático gera 404 em todos os assets. Por isso o deploy
roda o express do repo, não um static host:

```
node server.js --dist
```

Porta: `server.js` lê `PORT` do ambiente (patch REA); Railway injeta `PORT` sozinho.
Sem `PORT`, cai em 80 (ou aceita `node server.js <x> <porta> --dist`).

## Serviço 2 — cliente Nexo (novo)

1. Railway → projeto do CRM → **New → GitHub Repo** → `moraisdoisrb-stack/rea-tgweb`,
   branch `rea/nexo`.
2. Build/start vêm do repo: `nixpacks.toml` (fases explicitamente, com `npx pnpm` para
   driblar o bug do corepack/pnpm 11 no Node 22.19) + `railway.json` (start
   `node server.js --dist`). Não precisa preencher comandos à mão.
3. Variáveis do serviço (**build-time**, entram no bundle):
   - `VITE_API_ID` — valor de my.telegram.org
   - `VITE_API_HASH` — idem (nunca commitar no repo)
   - `VITE_VERSION`, `VITE_VERSION_FULL`, `VITE_BUILD`, `VITE_LANG_PACK_VERSION` — iguais ao `.env.local`
   - `VITE_REA_CRM_URL` — URL pública do CRM (padrão `https://hot-agent.up.railway.app`);
     o painel Nexo chama `/api/rea/*` nela
   - `NIXPACKS_NODE_VERSION=22.18.0` — garante Node compatível com `engines` no build
4. Domínio: Railway gera `nexo-<projeto>.up.railway.app`; não dá para criar subdomínio
   de `up.railway.app`. Para `tg.seudominio.com` use domínio próprio apontando ao serviço.
5. HTTPS é obrigatório (Shared Worker, Service Worker e WebCrypto só funcionam em
   contexto seguro) — o Railway já fornece TLS.

## SSO do painel (F4)

No serviço do **CRM** (não neste), configure:

- `REA_TG_URL` — URL pública deste cliente, ex.: `https://nexo-xxxx.up.railway.app`
  (é a origem liberada no CORS e o destino do botão "Telegram" na sidebar)
- `REA_SSO_SECRET` — opcional: `openssl rand -base64 32` (vazio = derivado de `APP_SECRET`)

Fluxo: sidebar do Nexo → `/api/rea/sso/open` (exige login do CRM) → redireciona
para `REA_TG_URL?rea=<ticket>`; o cliente troca o ticket por um token de 8 h e
mostra o botão flutuante "N" com as abas Lead / IA / Pagamentos. Sem as duas
variáveis o botão "Telegram" não aparece.

## Verificação pós-deploy

- Tela de login: título "Nexo", fundo `#0a0714`, marca em gradiente lilás→rosa,
  versão "Nexo 2.3 (687)" no canto.
- DevTools → Network sem 404; `site.webmanifest` e `/assets/img/*` em 200.
- Login por QR com a conta piloto; em Telegram → Dispositivos a sessão aparece como
  **Nexo**.
- Após abrir pelo botão "Telegram" do CRM: botão flutuante **N** aparece; abrir uma
  conversa direta mostra o lead; "Assumir conversa" muda o modo para humano também
  no Inbox do CRM.
- A IA continua na sessão GramJS do worker (sessão separada; Telegram permite até ~10).
