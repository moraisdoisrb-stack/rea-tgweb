# Deploy do cliente Nexo (tweb) no Railway

O cliente roda em **origem separada** do CRM (`https://hot-agent.up.railway.app`).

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

1. Railway → projeto do CRM → **New → GitHub Repo** → `rea-tgweb` (fork público).
2. Build command:
   `npx -y pnpm@11.16.0 install --frozen-lockfile && node scss-types.js && npx -y pnpm@11.16.0 exec vite build`
3. Start command: `node server.js --dist`
4. Variáveis do serviço (**build-time**, entram no bundle):
   - `VITE_API_ID` — valor de my.telegram.org
   - `VITE_API_HASH` — idem (nunca commitar no repo)
   - demais `VITE_*` iguais ao `.env.local`
5. Domínio: Railway gera `nexo-<projeto>.up.railway.app`; não dá para criar subdomínio
   de `up.railway.app`. Para `tg.seudominio.com` use domínio próprio apontando ao serviço.
6. HTTPS é obrigatório (Shared Worker, Service Worker e WebCrypto só funcionam em
   contexto seguro) — o Railway já fornece TLS.

## Verificação pós-deploy

- Tela de login: título "Nexo", fundo `#0a0714`, marca em gradiente lilás→rosa,
  versão "Nexo 2.3 (687)" no canto.
- DevTools → Network sem 404; `site.webmanifest` e `/assets/img/*` em 200.
- Login por QR com a conta piloto; em Telegram → Dispositivos a sessão aparece como
  **Nexo**.
- A IA continua na sessão GramJS do worker (sessão separada; Telegram permite até ~10).
