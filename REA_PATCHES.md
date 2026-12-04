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

## Conectar outra conta (F8+F9, 2026-11-28)

- O CRM abre `/api/rea/sso/open` em nova aba para conectar conta; a rota não manda mais
  `add=1` (contrato anterior do F8 removido). Os botões de nova conta usam a mesma rota.
- **Raiz = login (F9).** `src/rea/index.ts` — ao abrir a raiz (`/`, sem `/@slug` e sem
  `?account`), se o navegador já tem conta(s), a página chama o fluxo nativo
  `appSidebarLeft.addAccount()`: o QR sobe sobre o app. Num navegador vazio a própria página
  mostra o login. Reaberturas internas com `?account=N` não disparam o QR.
- **URL por conta (F9).** `src/rea/accountUrl.ts` — cada conta logada ganha URL fixa
  `/@username` (sem username: `/@id<userId>`). No import (antes do boot) o caminho é traduzido
  para a query interna `?account=N` que o tweb usa para escolher o slot; depois que a conta
  ativa carrega, a URL visível é refixada em `/@username` (login, troca de conta e revisão a
  cada 3 s). O mapa username→slot fica em `localStorage` (`nexo.account-urls.v1`) do navegador;
  `/@username` desconhecido cai na raiz (login). O slug também é registrado no CRM por
  `/api/rea/account`.
- `server.js` — entrega `dist/index.html` para `/@slug` (SPA fallback), sem tocar estáticos.
- `src/rea/panel.scss` — enquanto as telas de login/QR estão abertas (`body:has(#auth-pages)`),
  o launcher e o painel do Fan Insights ficam ocultos; voltam ao fechar.
- Limite do cliente: até 20 contas por navegador (ver F10).

## Login multi-conta (F10, 2026-11-28)

- `src/lib/accounts/constants.ts` — o teto sobe para 20 contas (livre e premium).
- `src/lib/accounts/types.d.ts` — `ActiveAccountNumber` passa a ser `number` (slot 1..`MAX_ACCOUNTS`).
- `src/lib/accounts/accountController.ts` / `getValidatedAccount.ts` — slots e `?account=N` validados por
  `MAX_ACCOUNTS` em vez do 4 fixo; a lista de slots é gerada a partir da constante.
- `src/lib/sessionStorage.ts` — chaves `account1..account20` (tipo `` `account${number}` ``) e todas entram na
  lista que o cofre de passcode cifra.
- `src/lib/appManagers/appManagersManager.ts`, `apiManager.ts`, `apiManagerProxy.ts`,
  `src/lib/appManagers/utils/state/loadState.ts` — gerenciadores, logout global, troca de estados entre abas e
  carga de estado cobrem os 20 slots (o boot abre também os storages vazios dos slots não usados).
- `src/rea/accountUrl.ts` — o mapa username→slot aceita os 20 slots.
- `src/rea/index.ts` — o QR da raiz fica aberto até a conta conectar de fato: enquanto `#auth-pages` existe, o laço
  das 3 s não fixa URL nem fecha o overlay; `account_switched` só então fixa `/@username` da conta nova.

## Envio do painel (F10)

- `src/rea/panel.ts` — `mutate`, envio de PPV e envio de link zeram `state.busy` no `finally`: antes o primeiro
  envio deixava o painel preso em "Enviando…" e todas as ações seguintes eram ignoradas.
- `src/rea/bridge.ts` — `reaFetch` aborta em 30 s (upload do PPV: 120 s) e mostra a causa, em vez de deixar o
  botão esperando para sempre.

## Painel: Criar PPV e Agente IA (F11, 2026-11-28)

- Abas novas no quadro direito: **Criar PPV** e **Agente IA** (com 6 abas, a faixa rola na horizontal).
- Criar PPV (`src/rea/panel.ts`) replica a mídia paga do CRM: fotos do PC (1–20) ou mídia paga existente,
  título, tag, preço + moeda, legenda e botão de desbloqueio com liga/desliga e texto próprio. Desligado, a
  prévia sai sem botão (`noPayment`); os dados de pagamento vão depois pelo chat.
- **Lead pagou — liberar mídia** chama `POST /api/rea/panel/paid`: confirma a cobrança pendente
  (`confirmManualPayment`), roda os hooks de conversão e entrega as fotos sem desfoque (`deliverPaidOffer`).
  Pago, o cartão mostra “Pago ✓”. O CRM também expõe `POST /api/rea/panel/ppv-upload` com
  `tag`/`unlockButtonText`/`noPayment` e `PATCH /api/rea/panel/ppv` com `unlockButtonText`/`noPayment`.
- Agente IA (`src/rea/panel.ts`) edita o mesmo agente do CRM: instruções, modelo, palavra de ativação,
  handoff, temperatura, máx. tokens, início automático em conversas novas, liga/desliga do agente e atraso
  de resposta do workspace (10–120 s) via `GET/PATCH /api/rea/panel/agent`. Sem `agent:manage`, a aba
  explica a permissão em vez de esconder o botão.
- `src/rea/bridge.ts` — novos `markLeadPaid`, `loadAgentPanel`, `saveAgentConfig`; `sendPpv` aceita
  `unlockButtonText`/`noPayment`.

## QR de nova conta sem redirecionamento prematuro (F12, 2026-11-29)

- `src/rea/index.ts` — a raiz com contas conhecidas volta a abrir o QR de **nova** conta, mas agora com uma
  intenção explícita (`connectRequested`):
  - enquanto o QR está aberto (ou prestes a montar) a URL **não** é fixada — era o
    `settleUrl` para `/@conta-antiga` que fechava o QR em menos de 2 s;
  - `openConnectFlow` espera o app subir e insiste (até 8 tentativas, 3 s cada) até `#auth-pages`
    aparecer, cobrindo o item "Adicionar conta" que volta sem montar;
  - watchdog de 45 s: sem QR e sem intenção, nada fica preso;
  - X/Esc/Voltar fecham o overlay sem mexer na URL (a intenção termina no próximo laço);
  - só `account_switched` (o QR conectou) registra a conta nova no CRM (`registerAccount`, até 20 slots)
    e, só depois, fixa a URL em `/@username` da conta nova.
- Compatível com o multi-conta nativo do tweb: cada conexão é um slot novo (`addAccount`), sem tocar
  nas sessões existentes.

## QR sobrevive ao boot, raiz só QR e link de conexão (F13, 2026-11-29)

- `src/pages/mountAuthFlow.tsx` / `src/pages/bootstrapIm.ts` — o boot do IM descartava, 1 s depois,
  o fluxo de login **que estivesse ativo naquele momento** — e isso capturava o QR de nova conta
  montado durante o boot do app, fechando-o em ~1–2 s e devolvendo a tela da conta antiga. Agora
  `bootstrapIm` captura o fluxo no seu início (`captureActiveAuthFlow`) e só descarta esse; um QR
  montado depois sobrevive.
- `src/rea/index.ts` — a raiz fica isolada como tela de QR: o laço de 3 s não fixa mais a URL na
  conta ativa (`rootIsQrOnly`); só `account_switched` (conexão concluída) leva a URL para
  `/@conta-nova`. X/Esc/Voltar fecham o QR sem redirecionar.
- `src/rea/bridge.ts` — link de conexão `?conn=` (90 dias, do CRM): guardado no `localStorage`,
  trocado por sessão em `/api/rea/session` e usado para renová-la (`ensureReaSession`). Registro da
  conta (`POST /api/rea/account`) funciona em qualquer navegador aberto por esse link.
- O CRM passa o `conn` no `/api/rea/sso/open`, aceita `{connect}` na troca de sessão, expõe
  `/api/rea/sso/link` e o botão **Copiar link** no Inboxes.

## Uma conta por aba de verdade (F15, 2026-11-29)

- `src/rea/accountUrl.ts` — a URL `/@slug` era traduzida em `?account=N` tarde demais: o
  `apiManagerProxy` lê a conta da URL na própria inicialização de módulo (o fork importa o
  `appImManager` antes), que acontece antes de `applyAccountPathToBoot()`. O cache de
  `getCurrentAccount()` ficava na conta 1, e qualquer aba `/@conta-2` abria a conta 1 — duas abas
  de contas diferentes caíam na mesma conta. Agora `applyAccountPathToBoot()` fixa a conta do
  slot do slug (`setCurrentAccount`) e corrige o `accountNumber` do estado da aba antes do boot.
- O mapa `nexo.account-urls.v1` (slug → slot) não muda; o CRM continua abrindo `/@username`
  com `?rea=&conn=`. Cada aba passa a viver na sua conta; abrir todas em paralelo é permitido e
  nenhuma aba encerra ou troca a conta de outra.

## A conta certa em cada aba (F16, 2026-11-29)

- `src/rea/accountUrl.ts` — o slot da conta passou a ser achado pelo **userId** nos slots do
  navegador (`localStorage.accountN`), não pelo `slot` gravado no mapa `nexo.account-urls.v1`,
  que envelhece (conta conectada antes dos slots mudarem de lugar). Eram os mapas velhos que
  faziam duas abas com URLs de contas diferentes abrirem a mesma conta. O CRM agora manda
  `?au=<telegramUserId>` no `/api/rea/sso/open`, que é a fonte autoritativa: sem essa conta
  logada neste navegador a aba cai na raiz (login/QR) em vez de mostrar outra conta. O mapa se
  corrige sozinho (`recordSlug`) quando o slot real é encontrado.
- `src/rea/index.ts` — o `au` também é removido da URL depois do boot (`stripTicketParam`).
  O título da aba passa a ser `@username · Nexo` (ou nome/`id<userId>`) e o painel mostra a conta
  Telegram ao lado do workspace, para diferenciar as 20+ abas abertas.
- O CRM (`/api/rea/sso/open`) só ganha o `au`; o resto do fluxo (ticket + conn) não muda.

## Live e chamada de vídeo no painel (2026-12-04)

- `src/rea/bridge.ts` — tipos `ReaLiveConfig`/`ReaLiveChannel`/`ReaLiveBroadcast`/`ReaLivePanel`
  e chamadas a `/api/rea/panel/live` (GET configurações + canais + estado; POST inicia a
  transmissão com configuração salva; DELETE encerra).
- `src/rea/panel.ts` — nova aba **Live** e atalhos na aba **Info**:
  - **Iniciar chamada de vídeo** chama `appImManager.callUser(userId, 'video')` — chamada DM 1x1
    real do Telegram Web, com câmera/microfone do navegador. Não passa pelo worker.
  - **Iniciar transmissão** usa uma configuração de vídeo salva (criada em Transmissão ao Vivo
    no CRM) e um canal do CRM; mostra espera/loop/Auto Stop, status No ar/Iniciando/Encerrando,
    avisos e o botão **Encerrar transmissão**. Atualiza sozinha a cada 12 s com a aba aberta.
  - Cada bloqueio (conta sem sessão no motor, worker sem API ID/HASH, nenhum canal/configuração)
    aparece com a causa exata e link para a tela do CRM. Erros de iniciar/encerrar permanecem
    visíveis após a reconciliação com o worker.
  - O cartão **No ar** mostra as **métricas reais do envio** (fps · kbps, resolução, posição e
    reconexões) expostas pelo worker; os valores zeram a cada reconexão do ffmpeg.
- `src/rea/panel.scss` — `.rea-badge.is-red` (ponto vermelho do "No ar") e âncoras de botão sem
  sublinhado.

## Pendente para F3/F4

- Push: `VITE_PUSH_SERVER_KEY` ainda é a chave pública do upstream.
- O login Telegram (QR/telefone) continua manual, uma vez por navegador; o SSO do
  Nexo só libera o painel, não a sessão MTProto.

