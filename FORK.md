# Fork REA do Telegram Web K

Base: `https://github.com/morethanwords/tweb` (GPL-3.0), HEAD `4cef169` — mesmo commit do fork
`TelegramOrg/Telegram-web-k`. Este diretório é a SPA do cliente Telegram; o CRM (Hot-CRM/Nexo) fica
em repositório separado e nunca é importado aqui.

## Repositório e branch

- Fork público: `https://github.com/moraisdoisrb-stack/rea-tgweb` (fork de `morethanwords/tweb`).
- `rea/nexo` = versão Nexo publicada (deploy sai desta branch). `master` = upstream puro.
- Aviso de mudanças e link de código-fonte: `NOTICE`; log de patches: `REA_PATCHES.md`.
- Neste clone local: `origin` = upstream `morethanwords/tweb`, `fork` = `moraisdoisrb-stack/rea-tgweb`.
  Num clone novo do fork, inverter: `origin` = fork, `upstream` = morethanwords.

## Regras

1. `upstream` = `https://github.com/morethanwords/tweb.git`. Não editar arquivos sem registrar a
   alteração em `REA_PATCHES.md` (criado quando começarmos a F3).
2. Alterações REA sempre em commits pequenos e identificados (`rea:` no assunto) para permitir
   rebase em cima de novas versões do upstream.
3. Credenciais (`VITE_API_ID`/`VITE_API_HASH`) ficam só em `.env.local` (gitignored). Produção usa
   as variáveis do serviço de deploy.
4. Nada de chaves de sessão do Telegram saindo do navegador (IndexedDB). O bridge para o CRM envia
   apenas eventos de mensagem/contato, nunca auth keys.

## Sincronizar com upstream

```bash
git fetch origin                                # neste clone, origin = morethanwords/tweb
git checkout rea/nexo
git merge origin/master                         # sem reescrever histórico: nunca force push
npx -y pnpm@11.16.0 install --frozen-lockfile
node scss-types.js && npx -y pnpm@11.16.0 exec vite build
git push fork rea/nexo
```

Se o merge quebrar em muitos arquivos, preferir patch por assunto (tema, branding, bridge) para
conflitar isoladamente. Nunca alterar `master` — ele espelha o upstream.

## Pontos de patch previstos (F3)

| Assunto | Arquivo(s) |
| --- | --- |
| Nome/versão do app | `src/config/app.ts` (`getAppVersionText`), `index.html`, `public/manifest*` |
| Credenciais | `.env.local` / env do deploy (`VITE_API_ID`, `VITE_API_HASH`) |
| Tema Nexo | `src/lib/appManagers/appThemesManager.ts`, `src/config/themePresets.ts`, `src/scss/` |
| Domínio/SSO | `src/config/app.ts` (`MAIN_DOMAINS`, `isMainDomain`), novo módulo `src/rea/` |
| Bridge CRM | novo módulo `src/rea/bridge.ts` + rota interna no CRM (HMAC) |
| Ícones/branding | `public/` (favicon, ícones PWA), `assets/` |

## Paleta Nexo (do CRM)

```
ink        #0a0714   panel  #120e24   raised #1a1530   line   #241e3f
muted      #9d97b5   accent #a855f7   brand  #a855f7   brand-strong #ec4899
accent-soft#e9d5ff   success#17a85b
```

Accent padrão = `#a855f7`; bolhas enviadas com gradiente `#a855f7 → #ec4899`.

## Ambiente validado (2026-11-28)

- Windows 10, Node v24.22.1, pnpm 11.16.0 via `npx -y pnpm@11.16.0`.
- `pnpm install --frozen-lockfile` OK (com `--fetch-retries=6` por instabilidade de rede local).
- `node scss-types.js && vite build` OK (dist ~86 MB de assets, build ~37 s).
- `pnpm run typecheck` — resultado registrado no chat da sessão.
