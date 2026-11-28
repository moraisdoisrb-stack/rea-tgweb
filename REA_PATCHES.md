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

## Fan Insights — redesenho F5 (2026-11-28)

Substitui a gaveta da F4 por um quadro fixo à direita com as métricas do
`#column-right` nativo (mesma cor de superfície, raio, sombra e altura do chat).

- `src/rea/panel.scss` — reescrito: `.rea-launcher` (círculo com a logo Nexo),
  `.rea-panel` fixo em `--page-chats-padding` / `--right-column-width`, cabeçalho
  "Fan Insights" com X, barra de abas com sublinhado lilás, cards de métrica,
  switch, scripts, grade de mídia e modal de PPV. Sem transições.
- `src/rea/panel.ts` — reescrito com 4 abas:
  - **Info** — foto/nome/username do Telegram, total gasto / compras / pedido médio,
    estágio, tags (adicionar/remover), memória da IA (`kviqbotNotes`) e opt-out.
  - **Automação** — switch IA/HUMAN_ACTIVE, assumir/devolver, status verde/cinza,
    fluxos ativos do workspace (somente leitura, rodam por evento) e scripts rápidos
    que enviam a mensagem direto no chat.
  - **Vendas** — cards Total gasto / PPVs comprados, modal "+ Criar PPV agora"
    (catálogo de mídia paga ou upload do PC, preço, moeda, legenda e método) e
    "Gerar link de pagamento" do vault, além das últimas 5 transações.
  - **Mídia** — miniaturas das últimas mídias da biblioteca com botão Enviar
    (mídia paga fica de fora: sai pela aba Vendas).
- `src/rea/bridge.ts` — novos tipos e chamadas para `/api/rea/fan`,
  `/api/rea/panel/message`, `/api/rea/panel/ppv`, `/api/rea/panel/ppv-upload`,
  `/api/rea/panel/link`; FormData sem `content-type` manual.
- `src/rea/index.ts` — foto e nome vêm de `appPeersManager`/`appAvatarsManager`
  (blob → object URL), repassados ao painel junto do `peer_changed`.

## Registro automático da conta (F6, 2026-11-28)

- `src/rea/bridge.ts` — `registerAccount()` → `POST /api/rea/account` com Bearer do SSO.
- `src/rea/index.ts` — após o boot com sessão `rea`, um poll de 3 s em `appImManager.myId`
  registra cada conta ativa (login ou troca de conta no cliente, que suporta várias) via
  `/api/rea/account`, uma vez por conta; `403`/sessão expirada apenas logam aviso.
- Limite conhecido: o registro cria/atualiza o `ChannelAccount` (nome, username, telefone) no
  workspace, mas não leva a sessão MTProto ao worker — envio/recebimento do CRM continua
  dependendo das contas conectadas pelo worker.

## Layout e mídia do painel (F7, 2026-11-28)

- `src/rea/panel.scss` — com o painel aberto, `body.rea-panel-open` reproduz o
  comportamento da coluna direita nativa acima de 926 px (`body.is-right-column-shown`):
  `#column-center` recentraliza no espaço restante e `--chat-width`/`--chat-input-max-width`
  são reajustados para a conversa não ficar por baixo do painel. Ao fechar, volta ao normal.
  Imagem com erro ganha `.is-broken` (some; mídia mostra "sem prévia"; avatar cai para iniciais).
- `index.html` + `public/index.html` — CSP libera `https:` em `img-src`/`media-src`
  (estava `'self' data: blob:`, o que bloqueava toda miniatura vinda do CRM e o logo).
- `src/rea/nexo-fingerprint.svg` (novo) — logo embutido no bundle (`import ... from './nexo-fingerprint.svg'`,
  inlinado como data URI). O painel não depende mais de `${CRM_URL}/nexo-fingerprint.svg`,
  que responde 404 no CRM publicado.
- `src/rea/panel.ts` — `document.body.classList.toggle('rea-panel-open', state.open)`;
  listener de `error` (captura) troca a imagem quebrada pelo fallback; `LOGO_URL` removido de
  `bridge.ts`.

## Conectar outra conta (F8, 2026-11-28)

- O CRM abre `/api/rea/sso/open?add=1` nos botões de nova conta (Inboxes "Conectar conta",
  "+" e "Adicionar conta" do inbox); a rota repassa `reaAdd=1` à página Telegram.
- `src/rea/index.ts` — com `reaAdd=1`, após trocar o ticket, aguarda o app logar e chama o fluxo
  nativo `appSidebarLeft.addAccount()`: as telas de login (QR) do novo slot sobem sobre a conta
  atual, como o item "Adicionar conta" do menu. Sem conta logada o parâmetro é ignorado (a página
  já mostra o login). O parâmetro é removido da URL junto do ticket.
- Limite do cliente: até 3 contas sem Premium nessa build; ao chegar no teto o próprio tweb exibe
  o aviso de limite.
- `src/rea/panel.scss` — enquanto as telas de login/QR de uma conta em adição estão abertas
  (`body:has(#auth-pages)`), o launcher e o painel do Fan Insights ficam ocultos para não flutuar
  sobre o overlay; voltam quando as telas fecham (login concluído ou cancelado).

## Pendente para F3/F4

- Push: `VITE_PUSH_SERVER_KEY` ainda é a chave pública do upstream.
- O login Telegram (QR/telefone) continua manual, uma vez por navegador; o SSO do
  Nexo só libera o painel, não a sessão MTProto.

