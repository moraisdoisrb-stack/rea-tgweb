# Patchs REA sobre o upstream tweb

Formato: arquivo — o que muda — por quê. Atualizar a cada commit `rea:`.

## Branding (F3, 2026-11-28)

- `vite.config.ts` — handlebars `title`/`description` → "Nexo"; `url`/`origin` → domínio do CRM.
- `index.html` — `msapplication-TileColor`, `theme-color` → `#0a0714`; `color-scheme` → `dark`.
- `public/site.webmanifest`, `public/site_apple.webmanifest` — nome/descrição "Nexo", cores ink.
- `src/config/app.ts` — `getAppVersionText()` → `Nexo <versão> (<build>)`.
- `public/assets/img/*` — ícones PWA/favicon gerados a partir de `nexo-fingerprint.svg`
  (fundo `#0a0714`, marca com gradiente `#d8b4fe → #a855f7 → #ec4899`).
- `index.html` — `#logo` (usado no login) trocado do avião do Telegram pelos 10 traços
  da impressão digital Nexo, com `stroke="url(#nexo-logo-gradient)"`.
- `public/assets/img/logo_padded.svg` — logo com QR trocada pelo círculo Nexo
  (`#a855f7`) + traços ink; `paintQrCode.ts` continua controlando só a cor de fundo.

## Deploy (F3)

- `server.js` — porta lida de `PORT` quando não há argumento (Railway injeta `PORT`;
  sem isso o processo escutava 80). Start: `node server.js --dist`.

## GPL-3.0 (F3)

- `NOTICE` (novo) — declara o fork, a branch publicada e lista as modificações.
- `src/components/sidebarLeft/index.ts` — o link de versão no menu passa a apontar
  para o código-fonte (`rea/nexo`, `title="Source code (GPL-3.0)"`) em vez do
  CHANGELOG do upstream; a build servida oferece a Corresponding Source.

## Tema Nexo (F3)

- `src/helpers/themeController.ts` — `colorMap`: tema `night` inteiro na paleta Nexo
  (surface `#120e24`, bubble recebida `#1a1530`, bg `#0a0714`, linha `#241e3f`,
  texto secundário `#9d97b5`, verde `#17a85b`); accent `#a855f7` em day/night/tinted/light.
- `src/config/state.ts` — `SETTINGS_INIT.theme = 'night'` (dark por padrão);
  `accent_color = 0xa855f7`, `message_colors = [0xa855f7, 0xec4899]` nas quatro bases;
  wallpaper noturno padrão em tons ink. Removido `TINTED_DEFAULT_PRESET` (sem uso).

## Painel Nexo dentro do Telegram (F4, 2026-11-28)

- `src/rea/bridge.ts` (novo) — sessão SSO guardada em `sessionStorage` (`rea.session`),
  cliente HTTP para o CRM (`/api/rea/lead`, `/api/rea/takeover`) com Bearer token.
  URL do CRM vem de `VITE_REA_CRM_URL` (build-time), padrão `https://hot-agent.up.railway.app`.
- `src/rea/panel.ts` + `src/rea/panel.scss` (novos) — botão flutuante "N" e gaveta
  lateral de 360 px com abas **Lead / IA / Pagamentos** (perfil, etiquetas, notas,
  resumo da IA, assumir/devolver conversa, pedidos e total pago). HTML escapado;
  paleta Nexo; sem transições.
- `src/rea/index.ts` (novo) — troca o ticket `?rea=` pelo token de sessão, remove o
  parâmetro da URL com `history.replaceState`, monta o painel e acompanha
  `appImManager` `peer_changed` para saber qual usuário está aberto.
- `src/index.ts` — importa `./rea` para ativar o painel.

## Pendente para F3/F4

- Push: `VITE_PUSH_SERVER_KEY` ainda é a chave pública do upstream.
- O login Telegram (QR/telefone) continua manual, uma vez por navegador; o SSO do
  Nexo só libera o painel, não a sessão MTProto.

