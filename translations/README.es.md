<p align="center">
  <a href="../README.md">English</a> · <a href="README.zh.md">简体中文</a> · <strong>Español</strong> · <a href="README.ru.md">Русский</a> · <a href="README.ar.md">العربية</a> · <a href="README.hi.md">हिन्दी</a> · <a href="README.pt.md">Português</a> · <a href="README.fr.md">Français</a> · <a href="README.de.md">Deutsch</a> · <a href="README.ja.md">日本語</a>
</p>

<p align="center"><sub>Esta traducción puede estar desactualizada respecto al README en inglés.</sub></p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/brand/xuemint-lockup-white-1200.png" />
    <img alt="Xuemint Studio" src="../assets/brand/xuemint-lockup-black-1200.png" width="560" />
  </picture>
</p>

<p align="center"><strong>Un editor de vídeo de verdad con un agente de IA en el centro.</strong><br/>
Escribe una frase. Mira cómo la línea de tiempo se construye sola. Sigue siendo el director.</p>

<p align="center">
  <a href="https://github.com/Rehan-nawroz/Xuemint-Studio/releases/latest"><img src="https://img.shields.io/github/v/release/Rehan-nawroz/Xuemint-Studio?label=descargar&color=D6336C" alt="Descargar la última versión" /></a>
  <a href="../LICENSE"><img src="https://img.shields.io/badge/license-EULA-blue" alt="Licencia: EULA" /></a>
  <img src="https://img.shields.io/badge/tests-1005_passing-brightgreen" alt="Pruebas: 1005 aprobadas" />
  <img src="https://img.shields.io/badge/Electron-44-47848F?logo=electron&logoColor=white" alt="Electron 44" />
  <img src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black" alt="React 19" />
  <img src="https://img.shields.io/badge/TypeScript-5.9-3178C6?logo=typescript&logoColor=white" alt="TypeScript 5.9" />
  <img src="https://img.shields.io/badge/Node-%E2%89%A522-339933?logo=node.js&logoColor=white" alt="Node 22 o superior" />
  <img src="https://img.shields.io/badge/pnpm-9-F69220?logo=pnpm&logoColor=white" alt="pnpm 9" />
  <img src="https://img.shields.io/badge/platform-Windows-0078D6?logo=windows&logoColor=white" alt="Plataforma: Windows" />
</p>

<p align="center">
  <img src="../assets/readme/xuemint-promo.gif" alt="Promo de 18 segundos de Xuemint Studio: escribe una frase, la línea de tiempo se construye sola, edición en vivo, una promo renderizada por el agente, cifras y la tarjeta final" width="100%" />
</p>

<p align="center"><sub><strong>Promo de 18 segundos</strong> — cada fotograma está capturado de Xuemint Studio o renderizado con el propio pipeline de motion de Xuemint.</sub></p>

---

Xuemint Studio es un editor de vídeo de escritorio —línea de tiempo, previsualización en vivo, pistas, efectos, filtros, subtítulos y un renderizador real que exporta vídeo terminado— donde **cada acción de edición es también una herramienta que un agente de IA puede llamar**. El agente no hace clic por la pantalla. Planifica un corte, coloca clips, corrige el color de la imagen, añade un título y renderiza, todo mediante un conjunto limpio de operaciones comprobadas por revisión que él mismo puede verificar sobre la marcha.

Funciona por completo en tu máquina: tu clave, tu material, tu película — en diez idiomas, incluido árabe de derecha a izquierda, y en la carpeta de proyectos que tú elijas.

## Contenido

- [Por qué lo construimos](#por-qué-lo-construimos)
- [Qué puedes hacer](#qué-puedes-hacer)
- [Capturas de pantalla](#capturas-de-pantalla)
- [Cómo funciona](#cómo-funciona)
- [Las herramientas del agente](#las-herramientas-del-agente)
- [Conecta un agente externo (MCP)](#conecta-un-agente-externo-mcp)
- [Trae tu propia clave](#trae-tu-propia-clave)
- [Stack tecnológico](#stack-tecnológico)
- [Estructura del repositorio](#estructura-del-repositorio)
- [Primeros pasos](#primeros-pasos)
- [Renderizado y exportación](#renderizado-y-exportación)
- [Calidad y pruebas](#calidad-y-pruebas)
- [La demo](#la-demo)
- [Contribuir](#contribuir)
- [Licencia](#licencia)
- [Agradecimientos](#agradecimientos)

## Por qué lo construimos

Abre hoy cualquier línea de tiempo de edición y verás lo mismo: alguien arrastrando clips fotograma a fotograma, buscando el ritmo, retocando el color a ojo. La edición de vídeo es potente, pero es lenta, manual y cara, y solo se vuelve más difícil en el momento en que quieres una película pulida y terminada.

Por eso reconstruimos ese proceso alrededor de un agente. No es un juguete ni un envoltorio: es un editor funcional en el que el agente hace la edición y tú sigues siendo el director. Una frase dentro, una película terminada fuera, y cada paso del agente es visible, comprobado por revisión y reversible.

Xuemint Studio es nuestra respuesta a eso: coger algo lento, manual y caro, y dejar que un agente haga de verdad el trabajo.

## Qué puedes hacer

- **Editar de verdad.** Línea de tiempo multipista, previsualización en vivo, recorte/división/deslizamiento de clips, transiciones, fundidos, movimiento con fotogramas clave, capas de texto, subtítulos y un inspector completo.
- **Elegir dónde viven tus películas.** Escoge tu carpeta de proyectos durante la instalación, en el primer arranque o más tarde en **Ajustes → Carpeta de proyectos**. Cada nueva película tiene su propia carpeta dentro de ella: material, ediciones, renders y espacio de trabajo de motion juntos, para que el agente trabaje siempre en un mismo sitio y tú sepas siempre dónde está todo.
- **Dirigir a un agente en el chat.** La persona integrada **Xuemint Editor** vive en el panel de chat: respuestas en streaming, pasos de herramientas etiquetados en lenguaje humano, un estado en vivo de "qué está haciendo ahora", aprobaciones para operaciones arriesgadas y un resumen honesto de lo que cambió. Las habilidades del menú `+` del compositor añaden guiones de producción completos —sobre todo **Promo de integración**— y el agente también puede grabar locuciones y generar imágenes a través de tu proveedor.
- **Dejar que agentes externos lo dirijan.** Un servidor MCP de primera clase (stdio y Streamable HTTP, 33 herramientas) expone las mismas operaciones a cualquier host de agente compatible con MCP.
- **Planificar en un lienzo.** Un tablero de nodos para notas, planos, prompts de imagen, líneas de voz, enlaces y material, con cables, edición en línea y arrastrar y soltar para adjuntar. Los agentes también pueden leer y escribir el tablero.
- **Usar un catálogo creativo.** Estilos de texto, pegatinas, efectos de imagen, etalonajes, estilos de subtítulo y plantillas de película completa: el mismo catálogo en el panel y en la herramienta `preset_apply` del agente, así nunca pueden divergir.
- **Trae tu propia clave.** Preajustes listos para usar de OpenAI, Anthropic, Google Gemini, Groq, OpenRouter, Mistral, DeepSeek, xAI, Together, Fireworks, Cerebras, o cualquier endpoint personalizado compatible con OpenAI o Anthropic. Las claves se quedan en local.
- **Renderizar y exportar.** Un pipeline real de FFmpeg exporta MP4 terminados (con objetivos de sonoridad y preajustes de relación de aspecto), carátulas y archivos de subtítulos adjuntos.
- **Hacer motion graphics.** Las composiciones de Remotion viven dentro del proyecto. El agente puede investigar la web de un producto o una carpeta de software local, escribir un guion gráfico y una lista de planos, construir una escena de tipografía cinética, preparar recursos de marca, sintetizar una banda sonora sincronizada con los fotogramas, renderizar imágenes fijas o la película e inspeccionar el resultado en busca de fotogramas en blanco, sonoridad y margen de pico real; después el clip terminado se une a la línea de tiempo como cualquier otro recurso.
- **Extenderlo.** Un sistema de plugins con permisos, catálogo, instalaciones desde GitHub fijadas a un commit y revisión de acceso por plugin. Los agentes locales también pueden unirse a una sala de revisión mediante el Agent Client Protocol (ACP).
- **Trabajar a tu manera.** Temas oscuro y claro, diez idiomas incluido árabe de derecha a izquierda, atajos de teclado en todo el flujo, importación desde discos en la nube y bancos de material, versiones con autoactualización y una CLI que habla las mismas operaciones.

## Capturas de pantalla

### El agente edita, en vivo

Un prompt en el panel de chat; el agente coloca los cinco planos al ritmo, les da un etalonaje frío, pone la tarjeta de título, planta un rótulo inferior sobre los alerces y recorta la música al ritmo de la imagen. La línea de tiempo de abajo es el resultado de ese único turno.

![El agente Xuemint Editor completando una edición en el panel de chat](../assets/screenshots/chat-agent.png)

### Un lienzo para el plan

Notas, planos, prompts de imagen y material en un tablero de nodos: el sitio donde un agente (o tú) piensa antes de cortar. Doble clic para editar allí mismo; arrastra material directamente sobre las tarjetas.

![El tablero Canvas con nodos de planos, notas e imágenes conectados por cables](../assets/screenshots/canvas.png)

### Un catálogo creativo, no un laberinto de ajustes

Etalonajes, efectos, estilos de texto, pegatinas, subtítulos y plantillas con previsualizaciones en vivo: un clic en el panel, una llamada para el agente.

![El panel Filters mostrando preajustes de etalonaje con previsualizaciones](../assets/screenshots/filters.png)

### Tu clave, tu modelo

Elige un servicio, pega una clave y listo: el endpoint y un primer modelo razonable se rellenan solos. Los proveedores viven en su propia sección de los Ajustes rediseñados, con una tarjeta para cada proveedor guardado; los modelos se obtienen en vivo del proveedor y el chat envía tu proveedor y modelo elegidos en cada turno.

![Los Ajustes rediseñados mostrando dos tarjetas de proveedores guardados](../assets/screenshots/settings-providers.png)

### Un hogar para tus películas

<p>
  <img src="../assets/screenshots/home.png" alt="Biblioteca de proyectos en tema oscuro" width="49%" />
  <img src="../assets/screenshots/home-light.png" alt="Biblioteca de proyectos en tema claro" width="49%" />
</p>

## Cómo funciona

La regla clave: **cada cambio pasa por una única capa de operaciones**, venga de la interfaz, del chat, de MCP o de la CLI. La capa de operaciones es el único sitio que valida la entrada, comprueba las revisiones, escribe el registro de deshacer y notifica a la interfaz. Cada punto de entrada es un adaptador fino sobre ella.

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

- **Operaciones tipadas.** Cada operación (`clip.add`, `clip.trim`, `clip.update`, `track.add`, `project.render`, …) se define una sola vez con un esquema Zod. Los clips se direccionan por id estable, nunca por posición en el array.
- **Lotes comprobados por revisión.** Cada proyecto lleva un número de revisión. El lote de un agente indica la revisión en la que se basa; las escrituras obsoletas se reproducen por id o se rechazan con un error claro, para que una persona y un agente puedan editar la misma película a la vez.
- **Un historial honesto.** Cada operación aplicada se escribe en un registro de deshacer con su autor (`user`, `agent:<name>` o `chat`): deshacer, historial y rastro de auditoría gratis.
- **Una definición, tres superficies.** Las herramientas MCP, las herramientas del modelo en la app y los comandos de la CLI se generan del mismo registro de operaciones, así no pueden divergir.
- **Una revisión aparte para el lienzo.** El tablero de planificación tiene su propia cadena de revisiones, así las ediciones del lienzo nunca rompen las de la película.
- **Una carpeta por película.** Una raíz de proyectos (elegida durante la instalación, en el primer arranque o en Ajustes — su propio `.xuemint/` guarda tus proveedores y claves) guarda cada película en su carpeta: `project.json`, `assets/`, renders en `out/` y en `.xuemint/` los chats, el tablero y el historial de deshacer, más un espacio de trabajo Remotion `motion/` cuando usa motion graphics — para que la biblioteca, el agente y el renderizador trabajen en el mismo sitio.

## Las herramientas del agente

| Herramienta | Qué hace |
| --- | --- |
| `project_read` | Leer todo el documento del proyecto. La única herramienta que no puede cambiar nada. |
| `project_apply` | Aplicar varias operaciones de edición como un lote comprobado por revisión. |
| `project_undo` | Deshacer el último cambio; la revisión sigue avanzando. |
| `project_render` | Renderizar la película a MP4 e informar de la ruta de salida, el número de fotogramas y la duración. |
| `preset_apply` | Aplicar un preajuste creativo con nombre: estilos de texto, pegatinas, efectos, etalonajes, estilos de subtítulo, plantillas. |
| `canvas_read` | Leer el tablero de planificación. |
| `canvas_apply` | Escribir el tablero de planificación bajo su propia comprobación de revisión. |
| `motion_init` | Iniciar un espacio de trabajo de motion graphics con Remotion en el proyecto, con composiciones iniciales para copiar (o ninguna). |
| `motion_write` | Escribir una composición de motion graphics —su código de escena completo o `edits` puntuales— y su lugar en el manifiesto. |
| `motion_list` | Listar las composiciones de motion graphics: ids, tamaños, duraciones y si el código está presente. |
| `motion_remove` | Quitar una composición del manifiesto y, opcionalmente, borrar su archivo de escena. |
| `motion_stage` | Copiar un recurso del proyecto o un archivo permitido a `public/` del espacio de motion para `staticFile()`. |
| `motion_still` | Renderizar fotogramas o instantes elegidos a PNG/JPEG sin renderizar toda la composición. |
| `motion_score` | Sintetizar una banda sonora estéreo sincronizada con los fotogramas y sus señales en un recurso WAV bajo `motion/public/audio/`. |
| `motion_render` | Renderizar una composición a MP4 —informando del tamaño real de salida cuando hay escalado— e importarla como recurso y/o colocarla en la línea de tiempo. |
| `film_inspect` | Inspeccionar una película renderizada: decodificación, fotogramas en blanco o congelados, sonoridad, pico real y una hoja de contactos. |

Debajo de esas, las operaciones de edición habituales (`clip.add`, `clip.trim`, `clip.update`, `track.add`, …) se generan como herramientas individuales del mismo registro, junto con las acciones de plugins habilitadas — **33 herramientas** en la superficie MCP por defecto. En el chat de la app, el agente recibe además `web_read` y `directory_inspect` para investigar la web de un producto o una carpeta local para una promo, y `voice_over` / `image_generate` para crear audio o imágenes con tu proveedor.

Las herramientas se anotan con honestidad (`readOnlyHint`, `destructiveHint`), y las operaciones destructivas pueden requerir tu aprobación antes de ejecutarse.

## Conecta un agente externo (MCP)

El servidor MCP habla las mismas operaciones que la app. Dos transportes:

- **stdio** — para hosts de agente que arrancan el servidor como proceso hijo:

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

- **Streamable HTTP** — ligado a loopback con un token bearer (`xuemint-mcp-http`), y el propio Studio monta el mismo manejador MCP, así que un studio en marcha ya es conectable.

Pasa un directorio de proyecto y una revisión base en cada llamada; el servidor es sin estado por diseño. A partir de ahí, un agente externo puede planificar en el lienzo, montar la película, etalonarla y renderizarla sin ratón. El conjunto de motion también está en MCP: un cliente externo puede montar un espacio de Remotion, escribir y editar escenas, preparar material y audio, sintetizar una banda sonora, renderizar fijas, renderizar la película y ejecutar `film_inspect` antes de entregarla — el mismo bucle que la habilidad **Promo de integración** impulsa desde dentro de la app.

## Trae tu propia clave

Xuemint no tiene sistema de cuentas ni servidor propio. Conectas un proveedor de modelos en **Ajustes → Proveedores**:

1. Elige un preajuste de servicio (o Endpoint personalizado para cualquier API compatible con OpenAI o Anthropic).
2. Pega tu clave de API. El endpoint y un primer modelo razonable se rellenan por ti.
3. Abre el panel de chat, elige el proveedor y el modelo, y empieza a dirigir.

Las claves se guardan en local en un archivo de secretos legible solo por tu cuenta de usuario, nunca se escriben en archivos de proyecto ni registros, y nunca se envían a ningún sitio salvo al proveedor que elegiste. El renderizador nunca ve una clave.

## Stack tecnológico

| Capa | Tecnología |
| --- | --- |
| Carcasa de escritorio | Electron 44 (marco oculto, controles nativos sincronizados con el tema, renderizador en sandbox, carpeta de proyectos elegida, autoactualizaciones con electron-updater) |
| UI | React 19, TypeScript 5.9, Vite 8, Zustand 5, diez locales con soporte RTL |
| Esquemas y operaciones | Zod — un registro tipado para MCP, chat y CLI |
| Capa de agente | Adaptadores de proveedor (compatible con OpenAI + Anthropic), bucle de herramientas en streaming, habilidades, agentes ACP, MCP SDK 1.32 |
| Renderizado | FFmpeg (paquete LGPL fijado; `h264_mf` / `libopenh264` en Windows), subtítulos ASS, etalonaje y movimiento con filtergraph |
| Motion graphics | Remotion 4 (bundler + renderer) con tipografías OFL incluidas — Instrument Sans, Instrument Serif, JetBrains Mono |
| Servidor | Studio HTTP de Node en loopback con autenticación por token, media servida por rangos y cola de render |
| Pruebas | Vitest 3 (unitarias + jsdom), Playwright (extremo a extremo + accesibilidad), pruebas de render real y de render de motion |
| Herramientas | Espacios de trabajo pnpm 9, electron-builder, esbuild |

## Estructura del repositorio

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

## Primeros pasos

### Instalar la versión de Windows

Descarga el instalador más reciente desde [GitHub Releases](https://github.com/Rehan-nawroz/Xuemint-Studio/releases/latest). Se instala por usuario (sin aviso de administrador); el instalador te deja cambiar la ubicación de instalación y luego pregunta dónde deben vivir tus proyectos (por defecto `Videos\Xuemint`). Las versiones futuras se ofrecen desde la propia app, y una actualización nunca toca tu carpeta de proyectos ni las películas que contiene.

Si todavía no se guardó ninguna carpeta de proyectos, el primer arranque pregunta una vez — **Elegir carpeta…**, **Usar la predeterminada** o **Salir**. Puedes cambiar la elección en cualquier momento en **Ajustes → Carpeta de proyectos**; la app pide confirmación, traslada tus proveedores, claves y ajustes del agente a la nueva raíz sin sobrescribir nada que ya haya, y se reinicia. Las películas que ya están en disco se quedan donde están; la biblioteca abre la nueva carpeta. Define `XUEMINT_STUDIO_ROOT` para fijar la raíz de proyectos (el control en Ajustes explicará entonces que la fija el entorno).

**Una carpeta por película.** Cada nueva película se crea dentro de la raíz de proyectos como `<root>\<film-name>\` — con `project.json`, `assets\`, renders en `out\`, `.xuemint\` (chats, tablero e historial de deshacer), y su propio espacio `motion\` cuando usa motion graphics.

Windows puede mostrar un aviso de SmartScreen porque la compilación actual aún no está firmada. Elige **Más información → Ejecutar de todos modos** si confías en la descarga.

**Requisitos:** Node.js ≥ 22 y pnpm 9. Windows es el destino de escritorio que se distribuye; el studio y la UI también se ejecutan en un navegador para desarrollo.

```bash
pnpm install
pnpm typecheck        # build every package (tsc -b)
```

### Ejecutar la app de escritorio

```bash
pnpm --filter @xuemint/desktop fetch:ffmpeg   # once: pinned, checksum-verified FFmpeg
pnpm dev:app                                  # build UI + main, launch Electron
```

### Ejecutar en un navegador (desarrollo)

```bash
pnpm --filter @xuemint/studio start   # prints a loopback URL with an access token
pnpm dev:ui                           # Vite dev server, proxies /api to the studio
```

### Compilar el instalador de Windows

```bash
pnpm --filter @xuemint/desktop build  # UI + main + FFmpeg + electron-builder
```

El instalador y la app desempaquetada quedan en `packages/desktop/release/`.

## Renderizado y exportación

El renderizador construye un filtergraph de FFmpeg a partir del documento del proyecto —recortes, velocidad, fundidos, transiciones, etalonajes, movimiento, texto, pegatinas y subtítulos— y codifica con el codificador H.264 que puede distribuirse en cada plataforma (`h264_mf` en Windows, `libopenh264` como respaldo; `libx264` solo es una opción de desarrollo). Las exportaciones admiten preajustes de relación de aspecto (una película que no coincide se rellena, nunca se estira), objetivos de sonoridad integrada (p. ej. `-14` LUFS para un máster de streaming), carátulas, hojas de contactos y archivos adjuntos SRT/ASS. Los renders corren en una cola cancelable con eventos de progreso.

Los motion graphics se renderizan con Remotion (`motion_render`, con `motion_still` para fotogramas o instantes seleccionados). El sintetizador de banda sonora (`motion_score`) y el inspector de películas (`film_inspect`) viven en `@xuemint/render`, así que el agente de la app y un cliente MCP externo comparten el mismo código para música y señales sincronizadas con los fotogramas, comprobaciones de decodificación, detección de fotogramas en blanco o congelados, sonoridad, margen de pico real y hojas de contactos.

## Calidad y pruebas

Toda la suite está en verde: **1005 pruebas en 145 archivos** (unidad, componentes, servidor, MCP, render, motion y CLI), más especificaciones Playwright de extremo a extremo con comprobaciones de accesibilidad y pruebas de render real.

```bash
pnpm typecheck      # types across the workspace
pnpm test           # full Vitest suite
pnpm test:e2e       # Playwright end-to-end (needs FFmpeg on PATH or XUEMINT_FFMPEG)
pnpm test:render    # real render pipeline checks
```

## La demo

Esta demo realiza la misma edición de dos maneras —primero un agente externo por MCP, después el chat de la app— a partir de un único prompt:

> Haz una edición intensa sobre el tema **"THE WORLD IS YOURS"** — la energía de un himno de luchador: oscura, con empuje, triunfante. Usa los clips de vídeo como material y el lecho de audio como la canción de fondo. Corta duro y rápido al ritmo. Funde la película al inicio y funde a negro al final, imagen y música saliendo juntas. Etalona en tono oscuro y contundente, da movimiento a los planos para que respiren, y pon **"THE WORLD IS YOURS"** en pantalla como tarjeta de título. Deja la edición casi perfecta.

**Pruébalo en 60 segundos:**

1. Trae tu propia clave —cualquier preajuste de proveedor o un endpoint personalizado.
2. Carga un clip (o varios).
3. Pega el prompt.
4. Envía — y mira cómo el agente edita y renderiza una película completa, en vivo.

O abre el menú `+` del compositor, elige **Promo de integración**, y entrega al agente una URL de web (o una carpeta de producto local), el software que destacar y tu dirección — investiga la marca, escribe un guion gráfico y una lista de planos, prepara lo que necesita, pone banda sonora, renderiza y lo inspecciona antes de entregarlo.

Funciona en local · Tu clave · Tu material · Tu película.

## Contribuir

Los informes de errores, las ideas de funciones y las correcciones de documentación son bienvenidos — empieza por [CONTRIBUTING.md](../CONTRIBUTING.md). Xuemint Studio tiene el código fuente disponible bajo la EULA, no es de código abierto, y las contribuciones de código solo se aceptan mediante un acuerdo escrito aparte con el licenciante, así que abre un issue antes de enviar un parche grande.

- [Código de conducta](../CODE_OF_CONDUCT.md) — el comportamiento que esperamos en issues, pull requests y releases.
- [Política de seguridad](../SECURITY.md) — informa de vulnerabilidades en privado; nunca en un issue público.
- [Plantillas de issues](https://github.com/Rehan-nawroz/Xuemint-Studio/issues/new/choose) — informes de errores y peticiones de funciones.
- [Publicación](../.github/RELEASING.md) — cómo los pushes a `main` se convierten en actualizaciones y cómo omitir una release.

## Licencia

Xuemint Studio tiene el **código fuente disponible bajo un Acuerdo de Licencia de Usuario Final (EULA) propietario** — consulta [`LICENSE`](../LICENSE). **No** es software de código abierto.

En resumen:

- Puedes **leer y estudiar el código fuente** e **instalar y ejecutar el software para uso personal, educativo y de evaluación**, sin coste.
- **No** puedes redistribuir el código fuente ni los binarios, publicar forks ni usar el software o su código **con fines comerciales** sin permiso previo por escrito.
- El nombre y el logotipo de Xuemint no están licenciados para usarse en otros productos.
- Los componentes de terceros (Electron, React, FFmpeg, Lucide, …) siguen bajo sus propias licencias.

Para licencias comerciales o cualquier solicitud de permiso, abre un issue en este repositorio. Los problemas de seguridad deben seguir [SECURITY.md](../SECURITY.md) en lugar de un issue público.

## Agradecimientos

- [Electron](https://www.electronjs.org/), [React](https://react.dev/), [Vite](https://vite.dev/), [Zustand](https://zustand.docs.pmnd.rs/), [Zod](https://zod.dev/), [Vitest](https://vitest.dev/), [Playwright](https://playwright.dev/) — los cimientos.
- [FFmpeg](https://ffmpeg.org/) — el motor de render (paquete LGPL, licencias distribuidas junto a los binarios).
- [Remotion](https://www.remotion.dev/) — vídeo programático para motion graphics; Instrument Sans, Instrument Serif y JetBrains Mono se distribuyen bajo la SIL Open Font License.
- [Lucide](https://lucide.dev/) — iconos libres de regalías (licencia ISC), junto a nuestro conjunto propio.
- [Model Context Protocol](https://modelcontextprotocol.io/) — la superficie abierta de herramientas a la que se conectan los agentes externos.

<p align="center">
  <img src="../assets/brand/xuemint-sprite-badge-512.png" alt="" width="48" /><br/>
  <sub>Xuemint Studio — acuñado, no hecho con plantilla.</sub>
</p>
