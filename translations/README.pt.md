<p align="center">
  <a href="../README.md">English</a> · <a href="README.zh.md">简体中文</a> · <a href="README.es.md">Español</a> · <a href="README.ru.md">Русский</a> · <a href="README.ar.md">العربية</a> · <a href="README.hi.md">हिन्दी</a> · <strong>Português</strong> · <a href="README.fr.md">Français</a> · <a href="README.de.md">Deutsch</a> · <a href="README.ja.md">日本語</a>
</p>

<p align="center"><sub>Esta tradução pode estar desatualizada em relação ao README em inglês.</sub></p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/brand/xuemint-lockup-white-1200.png" />
    <img alt="Xuemint Studio" src="../assets/brand/xuemint-lockup-black-1200.png" width="560" />
  </picture>
</p>

<p align="center"><strong>Um editor de vídeo de verdade, com um agente de IA no centro.</strong><br/>
Digite uma frase. Veja a linha do tempo se montar sozinha. Continue sendo o diretor.</p>

<p align="center">
  <a href="https://github.com/Rehan-nawroz/Xuemint-Studio/releases/latest"><img src="https://img.shields.io/github/v/release/Rehan-nawroz/Xuemint-Studio?label=baixar&color=D6336C" alt="Baixar a versão mais recente" /></a>
  <a href="../LICENSE"><img src="https://img.shields.io/badge/license-EULA-blue" alt="Licença: EULA" /></a>
  <img src="https://img.shields.io/badge/tests-1005_passing-brightgreen" alt="Testes: 1005 passando" />
  <img src="https://img.shields.io/badge/Electron-44-47848F?logo=electron&logoColor=white" alt="Electron 44" />
  <img src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black" alt="React 19" />
  <img src="https://img.shields.io/badge/TypeScript-5.9-3178C6?logo=typescript&logoColor=white" alt="TypeScript 5.9" />
  <img src="https://img.shields.io/badge/Node-%E2%89%A522-339933?logo=node.js&logoColor=white" alt="Node 22 ou mais recente" />
  <img src="https://img.shields.io/badge/pnpm-9-F69220?logo=pnpm&logoColor=white" alt="pnpm 9" />
  <img src="https://img.shields.io/badge/platform-Windows-0078D6?logo=windows&logoColor=white" alt="Plataforma: Windows" />
</p>

<p align="center">
  <img src="../assets/readme/xuemint-promo.gif" alt="Promo de 18 segundos do Xuemint Studio: digite uma frase, a linha do tempo se monta sozinha, edição ao vivo, uma promo renderizada pelo agente, números e o cartão final" width="100%" />
</p>

<p align="center"><sub><strong>Promo de 18 segundos</strong> — cada quadro é capturado do Xuemint Studio ou renderizado pelo próprio pipeline de motion do Xuemint.</sub></p>

---

O Xuemint Studio é um editor de vídeo para desktop — linha do tempo, prévia ao vivo, trilhas, efeitos, filtros, legendas e um renderizador real que exporta vídeo pronto — em que **cada ação de edição também é uma ferramenta que um agente de IA pode chamar**. O agente não sai clicando pela tela. Ele planeja um corte, posiciona clipes, faz a gradação da imagem, insere um título e renderiza, por meio de um conjunto limpo de operações verificadas por revisão que ele mesmo consegue conferir pelo caminho.

Roda inteiramente na sua máquina: sua chave, seu material, seu filme — em dez idiomas, incluindo árabe da direita para a esquerda, e na pasta de projetos que você escolher.

## Sumário

- [Por que o construímos](#por-que-o-construímos)
- [O que você pode fazer](#o-que-você-pode-fazer)
- [Capturas de tela](#capturas-de-tela)
- [Como funciona](#como-funciona)
- [As ferramentas do agente](#as-ferramentas-do-agente)
- [Conecte um agente externo (MCP)](#conecte-um-agente-externo-mcp)
- [Traga sua própria chave](#traga-sua-própria-chave)
- [Stack de tecnologia](#stack-de-tecnologia)
- [Estrutura do repositório](#estrutura-do-repositório)
- [Primeiros passos](#primeiros-passos)
- [Renderização e exportação](#renderização-e-exportação)
- [Qualidade e testes](#qualidade-e-testes)
- [A demo](#a-demo)
- [Contribuindo](#contribuindo)
- [Licença](#licença)
- [Agradecimentos](#agradecimentos)

## Por que o construímos

Abra qualquer linha do tempo de edição hoje e você verá a mesma coisa: alguém arrastando clipes quadro a quadro, caçando a batida, ajustando a gradação a olho. Edição de vídeo é poderosa — mas é lenta, manual e cara, e só fica mais difícil no momento em que você quer um filme polido e finalizado.

Então reconstruímos esse processo em torno de um agente. Não é um brinquedo nem um invólucro: é um editor funcional em que o agente faz a edição e você continua sendo o diretor. Uma frase entra, um filme pronto sai — e cada passo do agente é visível, verificado por revisão e reversível.

O Xuemint Studio é a nossa resposta para isso: pegar algo lento, manual e caro e deixar um agente realmente fazer o trabalho.

## O que você pode fazer

- **Editar de verdade.** Linha do tempo com várias trilhas, prévia ao vivo, corte/divisão/deslocamento de clipes, transições, fusões, movimento com keyframes, camadas de texto, legendas e um inspetor completo.
- **Escolher onde seus filmes ficam.** Escolha sua pasta de projetos durante a instalação, na primeira execução ou depois em **Configurações → Pasta de projetos**. Cada novo filme ganha sua própria pasta dentro dela — mídia, edições, renders e área de trabalho de motion juntos —, para que o agente trabalhe sempre em um só lugar e você saiba sempre onde está tudo.
- **Dirigir um agente no chat.** A persona integrada **Xuemint Editor** vive no painel de chat: respostas em streaming, passos de ferramentas rotulados em linguagem humana, um status ao vivo de "o que está fazendo agora", aprovações para operações arriscadas e um resumo honesto do que mudou. As habilidades no menu `+` do campo de texto adicionam manuais de produção inteiros — principalmente a **Promo de integração** — e o agente também pode gravar locuções e gerar imagens pelo seu provedor.
- **Deixar agentes externos dirigirem.** Um servidor MCP de primeira linha (stdio e Streamable HTTP, 33 ferramentas) expõe as mesmas operações a qualquer host de agente compatível com MCP.
- **Planejar em um quadro.** Um quadro de nós para notas, cenas, prompts de imagem, falas, links e mídia — com conexões, edição no lugar e anexo por arrastar e soltar. Os agentes também podem ler e escrever no quadro.
- **Usar um catálogo criativo.** Estilos de texto, adesivos, efeitos de imagem, gradações de cinema, estilos de legenda e modelos de filme inteiro — o mesmo catálogo no painel e na ferramenta `preset_apply` do agente, para que nunca se desencontrem.
- **Traga sua própria chave.** Predefinições prontas para OpenAI, Anthropic, Google Gemini, Groq, OpenRouter, Mistral, DeepSeek, xAI, Together, Fireworks, Cerebras ou qualquer endpoint personalizado compatível com OpenAI/Anthropic. As chaves ficam locais.
- **Renderizar e exportar.** Um pipeline real de FFmpeg exporta MP4 finalizados (com metas de sonoridade e predefinições de proporção), quadros de capa e arquivos de legenda adjuntos.
- **Criar motion graphics.** As composições de Remotion vivem dentro do projeto. O agente pode pesquisar o site de um produto ou uma pasta de software local, escrever um storyboard e uma lista de planos, montar uma cena de tipografia cinética, preparar materiais de marca, sintetizar uma trilha sincronizada aos quadros, renderizar quadros fixos ou o filme e inspecionar o resultado em busca de quadros em branco, sonoridade e margem de pico real — e então o clipe final entra na linha do tempo como qualquer outra fonte.
- **Estender.** Um sistema de plugins com permissões, catálogo, instalações do GitHub fixadas em um commit e revisão de acesso por plugin. Agentes locais também podem entrar em uma sala de revisão pelo Agent Client Protocol (ACP).
- **Trabalhar do seu jeito.** Temas escuro e claro, dez idiomas incluindo árabe da direita para a esquerda, atalhos de teclado por toda parte, importação de drives em nuvem e bancos de mídia, builds com autoatualização e uma CLI que fala as mesmas operações.

## Capturas de tela

### O agente edita, ao vivo

Um prompt no painel de chat; o agente posiciona os cinco planos na batida, aplica uma gradação fria, coloca o cartão de título, sobe uma legenda inferior sobre os lariços e corta a trilha musical junto com a imagem. A linha do tempo abaixo é o resultado desse único turno.

![O agente Xuemint Editor concluindo uma edição no painel de chat](../assets/screenshots/chat-agent.png)

### Um quadro para o plano

Notas, planos, prompts de imagem e mídia em um quadro de nós — o lugar onde um agente (ou você) pensa antes de cortar. Clique duas vezes para editar no lugar; arraste mídia direto para os cartões.

![O quadro Canvas com nós de planos, notas e imagens conectados por fios](../assets/screenshots/canvas.png)

### Um catálogo criativo, não um labirinto de configurações

Gradações, efeitos, estilos de texto, adesivos, legendas e modelos com prévias ao vivo — um clique no painel, uma chamada para o agente.

![O painel Filters mostrando predefinições de gradação com prévias](../assets/screenshots/filters.png)

### Sua chave, seu modelo

Escolha um serviço, cole uma chave, pronto — o endpoint e um primeiro modelo razoável já vêm preenchidos. Os provedores ficam em sua própria seção das Configurações redesenhadas, com um cartão para cada provedor salvo; os modelos são buscados ao vivo do provedor e o chat envia o provedor e o modelo escolhidos em cada turno.

![As Configurações redesenhadas mostrando dois cartões de provedores salvos](../assets/screenshots/settings-providers.png)

### Um lar para seus filmes

<p>
  <img src="../assets/screenshots/home.png" alt="Biblioteca de projetos no tema escuro" width="49%" />
  <img src="../assets/screenshots/home-light.png" alt="Biblioteca de projetos no tema claro" width="49%" />
</p>

## Como funciona

A regra central: **toda mudança passa por uma única camada de operações**, venha ela da interface, do chat, do MCP ou da CLI. A camada de operações é o único lugar que valida a entrada, verifica revisões, grava o log de desfazer e notifica a interface. Cada ponto de entrada é um adaptador fino sobre ela.

```
                     +-----------------------------+
 External agents     |  MCP server (stdio / HTTP)  |
 (any MCP client)    +--------------+--------------+
                                    |
 In-app chat ------> Agent loop ----+----> Operation layer (typed ops, revisions, undo log)
 (BYO key)                          |            |
                                    |            v
 Editor UI (React) <--- state sync -+      Project store (JSON timeline + assets)
        |                                        |
        v                                        v
 Live preview (Chromium)              Render pipeline: FFmpeg filtergraph -> H.264 MP4
```

- **Operações tipadas.** Cada edição (`clip.add`, `clip.trim`, `clip.update`, `track.add`, `project.render`, …) é definida uma única vez com um esquema Zod. Os clipes são endereçados por id estável, nunca pela posição no array.
- **Lotes verificados por revisão.** Cada projeto carrega um número de revisão. O lote de um agente nomeia a revisão em que se baseou; gravações defasadas são reproduzidas por id ou rejeitadas com um erro claro, de modo que uma pessoa e um agente podem editar o mesmo filme ao mesmo tempo.
- **Um histórico honesto.** Cada operação aplicada é gravada em um log de desfazer com seu autor (`user`, `agent:<name>` ou `chat`) — desfazer, histórico e trilha de auditoria de graça.
- **Uma definição, três superfícies.** Ferramentas MCP, ferramentas de modelo no app e comandos de CLI são gerados do mesmo registro de operações, então não podem se afastar.
- **Uma revisão separada para o quadro.** O quadro de planejamento tem sua própria cadeia de revisões, então edições no quadro nunca quebram a do filme.
- **Uma pasta por filme.** Uma raiz de projetos (escolhida durante a instalação, na primeira execução ou nas Configurações — sua própria `.xuemint/` guarda seus provedores e chaves) mantém cada filme em sua própria pasta: `project.json`, `assets/`, renders em `out/` e, em `.xuemint/`, chats, quadro e histórico de desfazer, além de uma área de trabalho Remotion `motion/` quando usa motion graphics — para que a biblioteca, o agente e o renderizador trabalhem no mesmo lugar.

## As ferramentas do agente

| Ferramenta | O que faz |
| --- | --- |
| `project_read` | Ler o documento inteiro do projeto. A única ferramenta que não pode mudar nada. |
| `project_apply` | Aplicar várias operações de edição como um lote verificado por revisão. |
| `project_undo` | Desfazer a mudança mais recente; a revisão continua avançando. |
| `project_render` | Renderizar o filme em MP4 e informar o caminho de saída, a contagem de quadros e a duração. |
| `preset_apply` | Aplicar uma predefinição criativa nomeada: estilos de texto, adesivos, efeitos, gradações, estilos de legenda, modelos. |
| `canvas_read` | Ler o quadro de planejamento. |
| `canvas_apply` | Escrever o quadro de planejamento sob sua própria verificação de revisão. |
| `motion_init` | Iniciar uma área de trabalho de motion graphics do Remotion no projeto, com composições iniciais para copiar (ou nenhuma). |
| `motion_write` | Escrever uma composição de motion graphics — seu código de cena inteiro ou `edits` pontuais — e seu lugar no manifesto. |
| `motion_list` | Listar as composições de motion graphics: ids, tamanhos, durações e se o código está lá. |
| `motion_remove` | Remover uma composição do manifesto e, opcionalmente, apagar seu arquivo de cena. |
| `motion_stage` | Copiar um recurso do projeto ou um arquivo permitido para `public/` da área de trabalho de motion para `staticFile()`. |
| `motion_still` | Renderizar quadros ou instantes selecionados em PNG/JPEG sem renderizar a composição inteira. |
| `motion_score` | Sintetizar uma trilha estéreo sincronizada aos quadros com marcações em um recurso WAV em `motion/public/audio/`. |
| `motion_render` | Renderizar uma composição em MP4 — informando o tamanho real de saída quando há escala — e importá-la como recurso e/ou colocá-la na linha do tempo. |
| `film_inspect` | Inspecionar um filme renderizado: decodificação, quadros em branco ou congelados, sonoridade, pico real e uma folha de contatos. |

Abaixo dessas, as operações regulares de edição (`clip.add`, `clip.trim`, `clip.update`, `track.add`, …) são geradas como ferramentas individuais do mesmo registro, junto com ações de plugins habilitadas — **33 ferramentas** na superfície MCP padrão. No chat do app, o agente ainda recebe `web_read` e `directory_inspect` para pesquisar o site de um produto ou uma pasta local para uma promo, e `voice_over` / `image_generate` para criar áudio falado ou imagens pelo seu provedor.

As ferramentas são anotadas com honestidade (`readOnlyHint`, `destructiveHint`), e operações destrutivas podem exigir sua aprovação antes de rodar.

## Conecte um agente externo (MCP)

O servidor MCP fala as mesmas operações que o app. Dois transportes:

- **stdio** — para hosts de agente que iniciam o servidor como processo filho:

  ```json
  {
    "mcpServers": {
      "xuemint": {
        "command": "node",
        "args": ["packages/mcp/dist/stdio.js"],
        "env": { "XUEMINT_AUTHOR": "agent:my-agent" }
      }
    }
  }
  ```

- **Streamable HTTP** — ligado ao loopback com um token bearer (`xuemint-mcp-http`), e o próprio Studio monta o mesmo handler MCP, então um studio em execução já está conectável.

Passe um diretório de projeto e uma revisão base a cada chamada; o servidor é sem estado por design. A partir daí, um agente externo pode planejar no quadro, cortar o filme, fazer a gradação e renderizar — sem mouse. O conjunto de motion também está no MCP: um cliente externo pode montar uma área de trabalho Remotion, escrever e editar cenas, preparar recursos e áudio, sintetizar uma trilha, renderizar quadros fixos, renderizar o filme e rodar `film_inspect` antes de entregar — o mesmo ciclo que a habilidade **Promo de integração** conduz dentro do app.

## Traga sua própria chave

O Xuemint não tem sistema de contas nem servidor próprio. Você conecta um provedor de modelos em **Configurações → Provedores**:

1. Escolha uma predefinição de serviço (ou Endpoint personalizado para qualquer API compatível com OpenAI ou Anthropic).
2. Cole sua chave de API. O endpoint e um primeiro modelo razoável são preenchidos para você.
3. Abra o painel de chat, escolha o provedor e o modelo, e comece a dirigir.

As chaves ficam guardadas localmente em um arquivo de segredos legível apenas pela sua conta de usuário, nunca são gravadas em arquivos de projeto ou logs, e nunca são enviadas a lugar nenhum além do provedor que você escolheu. O renderizador nunca vê uma chave.

## Stack de tecnologia

| Camada | Tecnologia |
| --- | --- |
| Shell desktop | Electron 44 (moldura oculta, controles nativos sincronizados com o tema, renderer em sandbox, pasta de projetos escolhida, autoatualizações via electron-updater) |
| UI | React 19, TypeScript 5.9, Vite 8, Zustand 5, dez locales com suporte a RTL |
| Esquemas e operações | Zod — um registro tipado para MCP, chat e CLI |
| Camada de agente | Adaptadores de provedor (compatível com OpenAI + Anthropic), loop de ferramentas em streaming, habilidades, agentes ACP, MCP SDK 1.32 |
| Renderização | FFmpeg (pacote LGPL fixado; `h264_mf` / `libopenh264` no Windows), legendas ASS, gradações e movimento por filtergraph |
| Motion graphics | Remotion 4 (bundler + renderer) com fontes OFL incluídas — Instrument Sans, Instrument Serif, JetBrains Mono |
| Servidor | Studio HTTP em Node no loopback com autenticação por token, mídia servida por faixas, fila de render |
| Testes | Vitest 3 (unidade + jsdom), Playwright (ponta a ponta + acessibilidade), testes de render real e render de motion |
| Ferramentas | Workspaces pnpm 9, electron-builder, esbuild |

## Estrutura do repositório

```
packages/
  ui/        React editor: timeline, preview, inspector, canvas, chat, settings, i18n
  desktop/   Electron main/preload, window & theme sync, projects folder, updater, bundled FFmpeg, NSIS installer
  studio/    Local HTTP server: projects, assets, renders, chat, providers, plugins
  agent/     Provider adapters, agent turn loop, prompts, skills, secrets, settings, ACP
  mcp/       MCP server (stdio + Streamable HTTP) and the shared tool surface
  core/      Operation layer, project store, undo log, presets, three-way merge
  schema/    Zod schemas for the film, the board, and the wire format
  motion/    Remotion workspace: manifest, scaffold, stills, bridge to the renderer
  render/    FFmpeg filtergraph, encoder selection, captions, stills, contact sheets, score synthesis, film inspection
  plugins/   Plugin manifests, permissions, catalog, GitHub installs, host
  cli/       `xuemint` command line over the same operations
assets/      Brand kit and README screenshots
public/      Preview media and brand identity sources
```

## Primeiros passos

### Instalar a versão para Windows

Baixe o instalador mais recente em [GitHub Releases](https://github.com/Rehan-nawroz/Xuemint-Studio/releases/latest). Ele instala por usuário (sem prompt de administrador); a instalação permite mudar o local e depois pergunta onde seus projetos devem ficar (padrão `Videos\Xuemint`). Versões futuras são oferecidas dentro do app, e uma atualização nunca toca na sua pasta de projetos nem nos filmes dentro dela.

Se nenhuma pasta de projetos foi salva ainda, a primeira execução pergunta uma vez — **Escolher pasta…**, **Usar o padrão** ou **Sair**. Você pode mudar a escolha a qualquer momento em **Configurações → Pasta de projetos**; o app confirma, leva seus provedores, chaves e configurações do agente para a nova raiz sem sobrescrever nada que já esteja lá, e reinicia. Filmes que já estão no disco ficam onde estão; a biblioteca abre a nova pasta. Defina `XUEMINT_STUDIO_ROOT` para fixar a raiz de projetos (o controle nas Configurações então explica que ela é fixada pelo ambiente).

**Uma pasta por filme.** Cada novo filme é criado dentro da raiz de projetos como `<root>\<film-name>\` — com `project.json`, `assets\`, renders em `out\`, `.xuemint\` (chats, quadro e histórico de desfazer) e sua própria área de trabalho `motion\` quando usa motion graphics.

O Windows pode mostrar um aviso do SmartScreen porque a build atual ainda não tem assinatura de código. Escolha **Mais informações → Executar mesmo assim** se confiar no download.

**Pré-requisitos:** Node.js ≥ 22 e pnpm 9. O Windows é o alvo desktop distribuído; o studio e a UI também rodam no navegador para desenvolvimento.

```bash
pnpm install
pnpm typecheck        # build every package (tsc -b)
```

### Rodar o app de desktop

```bash
pnpm --filter @xuemint/desktop fetch:ffmpeg   # once: pinned, checksum-verified FFmpeg
pnpm dev:app                                  # build UI + main, launch Electron
```

### Rodar no navegador (desenvolvimento)

```bash
pnpm --filter @xuemint/studio start   # prints a loopback URL with an access token
pnpm dev:ui                           # Vite dev server, proxies /api to the studio
```

### Compilar o instalador do Windows

```bash
pnpm --filter @xuemint/desktop build  # UI + main + FFmpeg + electron-builder
```

O instalador e o app descompactado ficam em `packages/desktop/release/`.

## Renderização e exportação

O renderizador constrói um filtergraph de FFmpeg a partir do documento do projeto — cortes, velocidade, fusões, transições, gradações, movimento, texto, adesivos e legendas — e codifica com o codificador H.264 distribuível da plataforma (`h264_mf` no Windows, `libopenh264` como fallback; `libx264` é apenas uma opção de desenvolvimento). As exportações suportam predefinições de proporção (um filme com proporção diferente é preenchido com bordas, nunca esticado), metas de sonoridade integrada (por exemplo, `-14` LUFS para um master de streaming), quadros de capa, folhas de contatos e arquivos adjuntos SRT/ASS. Os renders rodam em uma fila cancelável com eventos de progresso.

Motion graphics são renderizados pelo Remotion (`motion_render`, com `motion_still` para quadros ou instantes selecionados). O sintetizador de trilha (`motion_score`) e o inspetor de filmes (`film_inspect`) vivem em `@xuemint/render`, então o agente no app e um cliente MCP externo compartilham o mesmo código para música e marcações sincronizadas aos quadros, checagens de decodificação, detecção de quadros em branco/congelados, sonoridade, margem de pico real e folhas de contatos.

## Qualidade e testes

Toda a suíte está verde: **1005 testes em 145 arquivos** (unidade, componentes, servidor, MCP, render, motion e CLI), mais especificações Playwright de ponta a ponta com checagens de acessibilidade e testes de render real.

```bash
pnpm typecheck      # types across the workspace
pnpm test           # full Vitest suite
pnpm test:e2e       # Playwright end-to-end (needs FFmpeg on PATH or XUEMINT_FFMPEG)
pnpm test:render    # real render pipeline checks
```

## A demo

Esta demo conduz a mesma edição de duas maneiras — um agente externo via MCP, depois o chat do app — a partir de um único prompt:

> Faça uma edição intensa sobre o tema **"THE WORLD IS YOURS"** — a energia de um hino de batalhador: escura, determinada, triunfante. Use os clipes de vídeo como material e a base de áudio como a música por baixo. Corte com força e rápido na batida. Aplique fade in no início e fade out no final, imagem e música saindo juntas. Faça uma gradação escura e impactante, dê movimento aos planos para que respirem, e coloque **"THE WORLD IS YOURS"** na tela como um cartão de título. Deixe a edição quase perfeita.

**Experimente em 60 segundos:**

1. Traga sua própria chave — qualquer predefinição de provedor ou um endpoint personalizado.
2. Carregue um clipe (ou alguns).
3. Cole o prompt.
4. Envie — e veja o agente editar e renderizar um filme completo, ao vivo.

Ou abra o menu `+` do campo de texto, escolha **Promo de integração** e entregue ao agente uma URL de site (ou uma pasta local de produto), o software em destaque e sua direção — ele pesquisa a marca, escreve um storyboard e uma lista de planos, prepara o que precisa, sonoriza o filme, renderiza e inspeciona antes de entregar.

Roda localmente · Sua chave · Seu material · Seu filme.

## Contribuindo

Relatos de bugs, ideias de recursos e correções de documentação são bem-vindos — comece por [CONTRIBUTING.md](../CONTRIBUTING.md). O Xuemint Studio tem o código-fonte disponível sob a EULA, não é de código aberto, e contribuições de código só são aceitas mediante um acordo escrito separado com o licenciante, então abra uma issue antes de enviar um patch grande.

- [Código de Conduta](../CODE_OF_CONDUCT.md) — o comportamento que esperamos em issues, pull requests e releases.
- [Política de segurança](../SECURITY.md) — relate vulnerabilidades em particular; nunca em uma issue pública.
- [Modelos de issue](https://github.com/Rehan-nawroz/Xuemint-Studio/issues/new/choose) — relatos de bugs e pedidos de recursos.
- [Releases](../.github/RELEASING.md) — como pushes para `main` viram atualizações e como pular um release.

## Licença

O Xuemint Studio é **código-fonte disponível sob um Contrato de Licença de Usuário Final (EULA) proprietário** — veja [`LICENSE`](../LICENSE). **Não** é software de código aberto.

Em resumo:

- Você pode **ler e estudar o código** e **instalar e executar o software para uso pessoal, educacional e de avaliação**, de graça.
- Você **não pode** redistribuir o código ou os binários, publicar forks ou usar o software ou seu código **comercialmente** sem permissão prévia por escrito.
- O nome e o logotipo Xuemint não são licenciados para uso em outros produtos.
- Componentes de terceiros (Electron, React, FFmpeg, Lucide, …) permanecem sob suas próprias licenças.

Para licenciamento comercial ou qualquer pedido de permissão, abra uma issue neste repositório. Questões de segurança devem seguir [SECURITY.md](../SECURITY.md) em vez de uma issue pública.

## Agradecimentos

- [Electron](https://www.electronjs.org/), [React](https://react.dev/), [Vite](https://vite.dev/), [Zustand](https://zustand.docs.pmnd.rs/), [Zod](https://zod.dev/), [Vitest](https://vitest.dev/), [Playwright](https://playwright.dev/) — as fundações.
- [FFmpeg](https://ffmpeg.org/) — o motor de render (pacote LGPL, licenças distribuídas junto aos binários).
- [Remotion](https://www.remotion.dev/) — vídeo programático para motion graphics; Instrument Sans, Instrument Serif e JetBrains Mono são distribuídas sob a SIL Open Font License.
- [Lucide](https://lucide.dev/) — ícones livres de royalties (licença ISC), junto com nosso conjunto próprio.
- [Model Context Protocol](https://modelcontextprotocol.io/) — a superfície aberta de ferramentas pela qual agentes externos se conectam.

<p align="center">
  <img src="../assets/brand/xuemint-sprite-badge-512.png" alt="" width="48" /><br/>
  <sub>Xuemint Studio — cunhado, não baseado em modelo.</sub>
</p>
