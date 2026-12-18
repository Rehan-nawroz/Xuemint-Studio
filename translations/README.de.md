<p align="center">
  <a href="../README.md">English</a> · <a href="README.zh.md">简体中文</a> · <a href="README.es.md">Español</a> · <a href="README.ru.md">Русский</a> · <a href="README.ar.md">العربية</a> · <a href="README.hi.md">हिन्दी</a> · <a href="README.pt.md">Português</a> · <a href="README.fr.md">Français</a> · <strong>Deutsch</strong> · <a href="README.ja.md">日本語</a>
</p>

<p align="center"><sub>Diese Übersetzung kann hinter der englischen README zurückliegen.</sub></p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/brand/xuemint-lockup-white-1200.png" />
    <img alt="Xuemint Studio" src="../assets/brand/xuemint-lockup-black-1200.png" width="560" />
  </picture>
</p>

<p align="center"><strong>Ein echter Videoeditor mit einem KI-Agenten im Kern.</strong><br/>
Tippe einen Satz. Sieh zu, wie die Zeitleiste sich von selbst aufbaut. Bleib der Regisseur.</p>

<p align="center">
  <a href="https://github.com/Rehan-nawroz/Xuemint-Studio/releases/latest"><img src="https://img.shields.io/github/v/release/Rehan-nawroz/Xuemint-Studio?label=download&color=D6336C" alt="Neueste Version herunterladen" /></a>
  <a href="../LICENSE"><img src="https://img.shields.io/badge/license-EULA-blue" alt="Lizenz: EULA" /></a>
  <img src="https://img.shields.io/badge/tests-1005_passing-brightgreen" alt="Tests: 1005 bestanden" />
  <img src="https://img.shields.io/badge/Electron-44-47848F?logo=electron&logoColor=white" alt="Electron 44" />
  <img src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black" alt="React 19" />
  <img src="https://img.shields.io/badge/TypeScript-5.9-3178C6?logo=typescript&logoColor=white" alt="TypeScript 5.9" />
  <img src="https://img.shields.io/badge/Node-%E2%89%A522-339933?logo=node.js&logoColor=white" alt="Node 22 oder neuer" />
  <img src="https://img.shields.io/badge/pnpm-9-F69220?logo=pnpm&logoColor=white" alt="pnpm 9" />
  <img src="https://img.shields.io/badge/platform-Windows-0078D6?logo=windows&logoColor=white" alt="Plattform: Windows" />
</p>

<p align="center">
  <img src="../assets/readme/xuemint-promo.gif" alt="18-Sekunden-Promo für Xuemint Studio: einen Satz tippen, die Zeitleiste baut sich selbst, Live-Schnitt, eine vom Agenten gerenderte Promo, Zahlen und die Endkarte" width="100%" />
</p>

<p align="center"><sub><strong>18-Sekunden-Promo</strong> — jedes Bild stammt aus Xuemint Studio oder wurde mit Xuemints eigener Motion-Pipeline gerendert.</sub></p>

---

Xuemint Studio ist ein Desktop-Videoeditor — Zeitleiste, Live-Vorschau, Spuren, Effekte, Filter, Untertitel und ein echter Renderer, der fertige Videos exportiert — bei dem **jede Schnittaktion zugleich ein Werkzeug ist, das ein KI-Agent aufrufen kann**. Der Agent klickt nicht durch einen Bildschirm. Er plant einen Schnitt, platziert Clips, gradiert das Bild, setzt einen Titel und rendert — über einen sauberen Satz revisionsgeprüfter Operationen, die er unterwegs selbst verifizieren kann.

Er läuft vollständig auf deinem Rechner: dein Schlüssel, dein Material, dein Film — in zehn Sprachen, einschließlich Arabisch von rechts nach links, und in einem Projektordner, den du wählst.

## Inhalt

- [Warum wir es gebaut haben](#warum-wir-es-gebaut-haben)
- [Was du tun kannst](#was-du-tun-kannst)
- [Screenshots](#screenshots)
- [So funktioniert es](#so-funktioniert-es)
- [Die Werkzeuge des Agenten](#die-werkzeuge-des-agenten)
- [Einen externen Agenten verbinden (MCP)](#einen-externen-agenten-verbinden-mcp)
- [Bring deinen eigenen Schlüssel mit](#bring-deinen-eigenen-schlüssel-mit)
- [Tech-Stack](#tech-stack)
- [Repository-Aufbau](#repository-aufbau)
- [Erste Schritte](#erste-schritte)
- [Rendern und Exportieren](#rendern-und-exportieren)
- [Qualität und Tests](#qualität-und-tests)
- [Die Demo](#die-demo)
- [Mitwirken](#mitwirken)
- [Lizenz](#lizenz)
- [Danksagung](#danksagung)

## Warum wir es gebaut haben

Öffne heute eine beliebige Schnitt-Zeitleiste, und du siehst dasselbe: Jemand zieht Clips Bild für Bild, sucht den Beat, korrigiert die Gradierung nach Augenmaß. Videoschnitt ist mächtig — aber er ist langsam, manuell und teuer, und es wird nur schwerer, sobald du einen ausgefeilten, fertigen Film willst.

Deshalb haben wir diesen Prozess um einen Agenten herum neu gebaut. Kein Spielzeug, kein Wrapper: ein funktionierender Editor, in dem der Agent schneidet und du der Regisseur bleibst. Ein Satz hinein, ein fertiger Film heraus — und jeder Schritt des Agenten ist sichtbar, revisionsgeprüft und umkehrbar.

Xuemint Studio ist unsere Antwort darauf: etwas Langsames, Manuelles und Teures nehmen und einen Agenten die Arbeit wirklich machen lassen.

## Was du tun kannst

- **Wirklich schneiden.** Mehrspurige Zeitleiste, Live-Vorschau, Kürzen/Teilen/Verschieben von Clips, Übergänge, Überblendungen, Keyframe-Bewegung, Textebenen, Untertitel und ein vollständiger Inspector.
- **Wähle, wo deine Filme leben.** Lege deinen Projektordner bei der Installation, beim ersten Start oder später unter **Einstellungen → Projektordner** fest. Jeder neue Film bekommt dafür einen eigenen Ordner — Medien, Schnitt, Renderings und Motion-Workspace zusammen —, sodass der Agent immer an einem Ort arbeitet und du immer weißt, wo alles liegt.
- **Einen Agenten im Chat dirigieren.** Die eingebaute **Xuemint Editor**-Persona lebt im Chat-Panel: gestreamte Antworten, menschenlesbar beschriftete Werkzeugschritte, ein Live-Status „was gerade passiert“, Freigaben für riskante Operationen und eine ehrliche Zusammenfassung dessen, was sich geändert hat. Fähigkeiten im `+`-Menü des Eingabefelds ergänzen ganze Produktions-Playbooks — allen voran **Integrations-Promo** — und der Agent kann über deinen Anbieter außerdem Voice-overs aufnehmen und Bilder erzeugen.
- **Externe Agenten übernehmen lassen.** Ein erstklassiger MCP-Server (stdio und Streamable HTTP, 33 Werkzeuge) stellt dieselben Operationen jedem MCP-fähigen Agenten-Host bereit.
- **Auf einer Canvas planen.** Ein Knotenbrett für Notizen, Shots, Bild-Prompts, Sprachzeilen, Links und Medien — mit Verbindungen, Inline-Bearbeitung und Drag-and-drop-Anhängen. Agenten können das Brett ebenfalls lesen und schreiben.
- **Einen Kreativkatalog nutzen.** Textstile, Sticker, Bildeffekte, Film-Gradierungen, Untertitelstile und Vorlagen für ganze Filme — derselbe Katalog im Panel und im `preset_apply`-Werkzeug des Agenten, sodass sie nie auseinanderlaufen.
- **Bring deinen eigenen Schlüssel mit.** Sofort nutzbare Presets für OpenAI, Anthropic, Google Gemini, Groq, OpenRouter, Mistral, DeepSeek, xAI, Together, Fireworks, Cerebras oder jeden eigenen OpenAI-kompatiblen/Anthropic-Endpunkt. Schlüssel bleiben lokal.
- **Rendern und exportieren.** Eine echte FFmpeg-Pipeline exportiert fertige MP4s (mit Lautheitszielen und Seitenverhältnis-Presets), Poster-Standbilder und Untertitel-Begleitdateien.
- **Motion Graphics erstellen.** Remotion-Kompositionen leben im Projekt. Der Agent kann eine Produktwebsite oder einen lokalen Softwareordner recherchieren, ein Storyboard und eine Shot-Liste schreiben, eine kinetische Typografie-Szene bauen, Markenmaterial bereitstellen, eine bildsynchronisierte Musikspur synthetisieren, Standbilder oder den Film rendern und das Ergebnis auf leere Bilder, Lautheit und True-Peak-Reserve prüfen — danach landet der fertige Clip wie jede andere Quelle auf der Zeitleiste.
- **Erweitern.** Ein berechtigungsbasiertes Plugin-System mit Katalog, auf einen Commit festgelegten GitHub-Installationen und Zugriffsprüfung pro Plugin. Lokale Agenten können über das Agent Client Protocol (ACP) außerdem einem Review-Raum beitreten.
- **Arbeite auf deine Weise.** Dunkles und helles Design, zehn Sprachen einschließlich Arabisch von rechts nach links, Tastenkürzel durchgehend, Import aus Cloud-Laufwerken und Stock-Mediatheken, selbstaktualisierende Builds und eine CLI, die dieselben Operationen spricht.

## Screenshots

### Der Agent schneidet, live

Ein Prompt im Chat-Panel; der Agent legt die fünf Shots auf den Beat, gradiert sie kühl, platziert die Titel-Card, setzt einen Bauchbinden-Titel über die Lärchen und kürzt die Musikbett-Spur auf das Bild. Die Zeitleiste darunter ist das Ergebnis dieses einen Durchlaufs.

![Der Xuemint-Editor-Agent vollendet einen Schnitt im Chat-Panel](../assets/screenshots/chat-agent.png)

### Eine Canvas für den Plan

Notizen, Shots, Bild-Prompts und Medien auf einem Knotenbrett — der Ort, an dem ein Agent (oder du) vor dem Schnitt nachdenkt. Doppelklick zum direkten Bearbeiten; Medien direkt auf Karten ziehen.

![Das Canvas-Brett mit durch Drähte verbundenen Shot-, Notiz- und Bildknoten](../assets/screenshots/canvas.png)

### Ein Kreativkatalog, kein Einstellungs-Labyrinth

Gradierungen, Effekte, Textstile, Sticker, Untertitel und Vorlagen mit Live-Vorschauen — ein Klick im Panel, ein Aufruf für den Agenten.

![Das Filters-Panel mit Gradierungs-Presets und Vorschauen](../assets/screenshots/filters.png)

### Dein Schlüssel, dein Modell

Einen Dienst wählen, einen Schlüssel einfügen, fertig — Endpunkt und ein sinnvolles Startmodell sind vorausgefüllt. Anbieter liegen in einem eigenen Abschnitt der neu gestalteten Einstellungen, mit einer Karte pro gespeichertem Anbieter; Modelle werden live vom Anbieter geladen, und der Chat sendet bei jedem Zug deinen gewählten Anbieter und dein Modell mit.

![Die neu gestalteten Einstellungen mit zwei gespeicherten Anbieter-Karten](../assets/screenshots/settings-providers.png)

### Ein Zuhause für deine Filme

<p>
  <img src="../assets/screenshots/home.png" alt="Projektbibliothek im dunklen Design" width="49%" />
  <img src="../assets/screenshots/home-light.png" alt="Projektbibliothek im hellen Design" width="49%" />
</p>

## So funktioniert es

Die zentrale Regel: **Jede Änderung geht durch eine einzige Operationsschicht**, ob sie aus der Oberfläche, dem Chat, MCP oder der CLI kommt. Die Operationsschicht ist die einzige Stelle, die Eingaben validiert, Revisionen prüft, das Undo-Log schreibt und die Oberfläche benachrichtigt. Jeder Einstiegspunkt ist nur ein dünner Adapter darüber.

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

- **Typisierte Operationen.** Jede Bearbeitung (`clip.add`, `clip.trim`, `clip.update`, `track.add`, `project.render`, …) wird einmal mit einem Zod-Schema definiert. Clips werden über stabile IDs adressiert, nie über die Position im Array.
- **Revisionsgeprüfte Stapel.** Jedes Projekt trägt eine Revisionsnummer. Der Stapel eines Agenten nennt die Revision, auf der er basiert; veraltete Schreibvorgänge werden per ID erneut angewandt oder mit einem klaren Fehler abgelehnt, sodass ein Mensch und ein Agent denselben Film gleichzeitig bearbeiten können.
- **Eine ehrliche Historie.** Jede angewandte Operation wird mit ihrem Verfasser (`user`, `agent:<name>` oder `chat`) ins Undo-Log geschrieben — Undo, Historie und Audit-Trail gratis dazu.
- **Eine Definition, drei Oberflächen.** MCP-Werkzeuge, Modellwerkzeuge in der App und CLI-Befehle werden aus derselben Operations-Registry erzeugt und können deshalb nicht auseinanderlaufen.
- **Eine eigene Canvas-Revision.** Das Planungsbrett hat seine eigene Revisionskette, sodass Canvas-Bearbeitungen nie die des Films stören.
- **Ein Ordner pro Film.** Ein Projektstamm (gewählt bei der Installation, beim ersten Start oder in den Einstellungen — sein eigenes `.xuemint/` enthält deine Anbieter und Schlüssel) hält jeden Film in einem eigenen Ordner: `project.json`, `assets/`, Renderings in `out/` und in `.xuemint/` Chats, Brett und Undo-Historie — plus einen `motion/`-Remotion-Workspace, wenn er Motion Graphics nutzt —, sodass Bibliothek, Agent und Renderer alle am selben Ort arbeiten.

## Die Werkzeuge des Agenten

| Werkzeug | Was es tut |
| --- | --- |
| `project_read` | Das gesamte Projektdokument lesen. Das einzige Werkzeug, das nichts ändern kann. |
| `project_apply` | Mehrere Bearbeitungsoperationen als einen revisionsgeprüften Stapel anwenden. |
| `project_undo` | Die letzte Änderung rückgängig machen; die Revision läuft trotzdem weiter. |
| `project_render` | Den Film als MP4 rendern und Ausgabepfad, Bildanzahl und Dauer melden. |
| `preset_apply` | Ein benanntes Kreativ-Preset anwenden: Textstile, Sticker, Effekte, Gradierungen, Untertitelstile, Vorlagen. |
| `canvas_read` | Das Planungsbrett lesen. |
| `canvas_apply` | Das Planungsbrett unter eigener Revisionsprüfung schreiben. |
| `motion_init` | Einen Remotion-Motion-Graphics-Workspace im Projekt anlegen, mit Startkompositionen zum Kopieren (oder ohne). |
| `motion_write` | Eine Motion-Graphics-Komposition schreiben — ihren gesamten Szenenquelltext oder gezielte `edits` — samt ihrem Platz im Manifest. |
| `motion_list` | Die Motion-Graphics-Kompositionen auflisten: IDs, Größen, Längen und ob der Quelltext vorhanden ist. |
| `motion_remove` | Eine Komposition aus dem Manifest entfernen und optional ihre Szenendatei löschen. |
| `motion_stage` | Ein Projekt-Asset oder eine erlaubte Datei für `staticFile()` in `public/` des Motion-Workspace kopieren. |
| `motion_still` | Ausgewählte Frames oder Zeitpunkte als PNG/JPEG rendern, ohne die ganze Komposition zu rendern. |
| `motion_score` | Eine bildsynchronisierte Stereo-Musikspur samt Cues als WAV-Asset unter `motion/public/audio/` synthetisieren. |
| `motion_render` | Eine Komposition als MP4 rendern — bei Skalierung mit der echten Ausgabegröße — und als Asset importieren und/oder auf die Zeitleiste legen. |
| `film_inspect` | Einen gerenderten Film prüfen: Dekodierung, leere oder eingefrorene Frames, Lautheit, True Peak und ein Kontaktblatt. |

Darunter werden die regulären Bearbeitungsoperationen (`clip.add`, `clip.trim`, `clip.update`, `track.add`, …) aus derselben Registry als einzelne Werkzeuge generiert, zusammen mit aktivierten Plugin-Aktionen — **33 Werkzeuge** auf der standardmäßigen MCP-Oberfläche. Im Chat der App bekommt der Agent zusätzlich `web_read` und `directory_inspect`, um eine Produktwebsite oder einen lokalen Ordner für eine Promo zu recherchieren, sowie `voice_over` / `image_generate`, um über deinen Anbieter Sprach- oder Bildmaterial zu erzeugen.

Werkzeuge sind ehrlich annotiert (`readOnlyHint`, `destructiveHint`), und destruktive Operationen können vor der Ausführung deine Freigabe verlangen.

## Einen externen Agenten verbinden (MCP)

Der MCP-Server spricht dieselben Operationen wie die App. Zwei Transporte:

- **stdio** — für Agenten-Hosts, die den Server als Kindprozess starten:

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

- **Streamable HTTP** — an Loopback gebunden mit einem Bearer-Token (`xuemint-mcp-http`), und das Studio selbst hängt denselben MCP-Handler ein, sodass ein laufendes Studio bereits verbindbar ist.

Übergib bei jedem Aufruf ein Projektverzeichnis und eine Basisrevision; der Server ist bewusst zustandslos. Von dort aus kann ein externer Agent auf der Canvas planen, den Film schneiden, gradieren und rendern — ganz ohne Maus. Das Motion-Set ist ebenfalls über MCP verfügbar: Ein externer Client kann einen Remotion-Workspace aufsetzen, Szenen schreiben und bearbeiten, Assets und Audio bereitstellen, eine Musikspur synthetisieren, Standbilder rendern, den Film rendern und vor der Abgabe `film_inspect` ausführen — derselbe Kreislauf, den die Fähigkeit **Integrations-Promo** in der App antreibt.

## Bring deinen eigenen Schlüssel mit

Xuemint hat kein Kontosystem und keinen eigenen Server. Du verbindest einen Modellanbieter unter **Einstellungen → Anbieter**:

1. Wähle ein Dienst-Preset (oder „Eigener Endpunkt“ für jeden OpenAI-kompatiblen oder Anthropic-Endpunkt).
2. Füge deinen API-Schlüssel ein. Endpunkt und ein sinnvolles Startmodell werden für dich ausgefüllt.
3. Öffne das Chat-Panel, wähle Anbieter und Modell und fang an zu dirigieren.

Schlüssel werden lokal in einer Geheimnisdatei gespeichert, die nur dein Benutzerkonto lesen kann, nie in Projektdateien oder Logs geschrieben und nirgendwohin gesendet außer an den Anbieter, den du gewählt hast. Der Renderer sieht nie einen Schlüssel.

## Tech-Stack

| Ebene | Technologie |
| --- | --- |
| Desktop-Shell | Electron 44 (rahmenloses Fenster, themensynchrone native Steuerelemente, sandboxed Renderer, gewählter Projektordner, Auto-Updates über electron-updater) |
| UI | React 19, TypeScript 5.9, Vite 8, Zustand 5, zehn Locales mit RTL-Unterstützung |
| Schemas & Operationen | Zod — eine typisierte Registry für MCP, Chat und CLI |
| Agenten-Schicht | Anbieter-Adapter (OpenAI-kompatibel + Anthropic), streamender Werkzeug-Loop, Fähigkeiten, ACP-Agenten, MCP SDK 1.32 |
| Rendering | FFmpeg (festgelegtes LGPL-Bundle; `h264_mf` / `libopenh264` unter Windows), ASS-Untertitel, Gradierungen & Bewegung per Filtergraph |
| Motion Graphics | Remotion 4 (Bundler + Renderer) mit gebündelten OFL-Schriften — Instrument Sans, Instrument Serif, JetBrains Mono |
| Server | Node-HTTP-Studio auf Loopback mit Token-Auth, Media-Auslieferung per Range, Render-Queue |
| Tests | Vitest 3 (Unit + jsdom), Playwright (End-to-End + Barrierefreiheit), Real-Render- und Motion-Render-Tests |
| Werkzeuge | pnpm-9-Workspaces, electron-builder, esbuild |

## Repository-Aufbau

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

## Erste Schritte

### Den Windows-Build installieren

Lade den neuesten Installer von [GitHub Releases](https://github.com/Rehan-nawroz/Xuemint-Studio/releases/latest) herunter. Er installiert pro Benutzer (keine Administrator-Abfrage); das Setup lässt dich den Installationsort ändern und fragt danach, wo deine Projekte liegen sollen (Standard: `Videos\Xuemint`). Künftige Versionen werden aus der App heraus angeboten, und ein Update berührt nie deinen Projektordner oder die Filme darin.

Wenn noch kein Projektordner gespeichert wurde, fragt der erste Start einmal — **Ordner wählen…**, **Standard verwenden** oder **Beenden**. Du kannst die Wahl jederzeit unter **Einstellungen → Projektordner** ändern; die App fragt nach, übernimmt deine Anbieter, Schlüssel und Agenten-Einstellungen in den neuen Stamm, ohne Vorhandenes zu überschreiben, und startet neu. Filme, die bereits auf der Festplatte liegen, bleiben, wo sie sind; die Bibliothek öffnet den neuen Ordner. Setze `XUEMINT_STUDIO_ROOT`, um den Projektstamm festzulegen (das Steuerelement in den Einstellungen erklärt dann, dass die Umgebung ihn fixiert).

**Ein Ordner pro Film.** Jeder neue Film entsteht im Projektstamm als `<root>\<film-name>\` — mit `project.json`, `assets\`, Renderings in `out\`, `.xuemint\` (Chats, Brett und Undo-Historie) und seinem eigenen `motion\`-Workspace, wenn er Motion Graphics nutzt.

Windows zeigt eventuell eine SmartScreen-Warnung, weil der aktuelle Build noch nicht codesigniert ist. Wähle **Weitere Informationen → Trotzdem ausführen**, wenn du dem Download vertraust.

**Voraussetzungen:** Node.js ≥ 22 und pnpm 9. Windows ist das ausgelieferte Desktop-Ziel; Studio und UI laufen zur Entwicklung auch im Browser.

```bash
pnpm install
pnpm typecheck        # build every package (tsc -b)
```

### Die Desktop-App starten

```bash
pnpm --filter @xuemint/desktop fetch:ffmpeg   # once: pinned, checksum-verified FFmpeg
pnpm dev:app                                  # build UI + main, launch Electron
```

### Im Browser laufen lassen (Entwicklung)

```bash
pnpm --filter @xuemint/studio start   # prints a loopback URL with an access token
pnpm dev:ui                           # Vite dev server, proxies /api to the studio
```

### Den Windows-Installer bauen

```bash
pnpm --filter @xuemint/desktop build  # UI + main + FFmpeg + electron-builder
```

Installer und entpackte App landen in `packages/desktop/release/`.

## Rendern und Exportieren

Der Renderer baut aus dem Projektdokument einen FFmpeg-Filtergraphen — Kürzungen, Geschwindigkeit, Überblendungen, Übergänge, Gradierungen, Bewegung, Text, Sticker und Untertitel — und kodiert mit dem auf der Plattform auslieferbaren H.264-Encoder (`h264_mf` unter Windows, `libopenh264` als Rückfall; `libx264` ist nur eine Entwicklungs-Option). Exporte unterstützen Seitenverhältnis-Presets (ein unpassender Film wird aufgefüllt, nie gestreckt), integrierte Lautheitsziele (z. B. `-14` LUFS für einen Streaming-Master), Poster-Standbilder, Kontaktblätter und SRT/ASS-Begleitdateien. Renderings laufen in einer abbrechbaren Warteschlange mit Fortschrittsereignissen.

Motion Graphics werden über Remotion gerendert (`motion_render`, mit `motion_still` für ausgewählte Frames oder Zeitpunkte). Der Musik-Synthesizer (`motion_score`) und der Film-Inspektor (`film_inspect`) liegen in `@xuemint/render`, sodass der Agent in der App und ein externer MCP-Client denselben Code für bildsynchronisierte Musik und Cues, Dekodierungsprüfungen, Erkennung leerer/eingefrorener Frames, Lautheit, True-Peak-Reserve und Kontaktblätter teilen.

## Qualität und Tests

Die ganze Suite läuft grün: **1005 Tests in 145 Dateien** (Unit, Komponenten, Server, MCP, Render, Motion und CLI), dazu Playwright-End-to-End-Specs mit Barrierefreiheitsprüfungen und Real-Render-Tests.

```bash
pnpm typecheck      # types across the workspace
pnpm test           # full Vitest suite
pnpm test:e2e       # Playwright end-to-end (needs FFmpeg on PATH or XUEMINT_FFMPEG)
pnpm test:render    # real render pipeline checks
```

## Die Demo

Diese Demo fährt denselben Schnitt auf zwei Wegen — zuerst über einen externen Agenten per MCP, dann über den Chat in der App — mit einem einzigen Prompt:

> Mach einen intensiven Schnitt zum Thema **„THE WORLD IS YOURS“** — die Energie einer Hustler-Hymne: dunkel, getrieben, triumphal. Nutz die Videoclips als Material und das Audio-Bett als den Song darunter. Schneide hart und schnell auf den Beat. Blend den Film am Anfang ein und am Ende aus, Bild und Musik gehen zusammen. Gradier ihn dunkel und druckvoll, gib den Shots Bewegung, damit sie atmen, und setz **„THE WORLD IS YOURS“** wie eine Titel-Card auf den Bildschirm. Mach den Schnitt nahezu perfekt.

**In 60 Sekunden ausprobieren:**

1. Bring deinen eigenen Schlüssel mit — ein beliebiges Anbieter-Preset oder einen eigenen Endpunkt.
2. Lade einen Clip (oder mehrere).
3. Füge den Prompt ein.
4. Senden — und sieh zu, wie der Agent live einen ganzen Film schneidet und rendert.

Oder öffne das `+`-Menü im Eingabefeld, wähle **Integrations-Promo** und gib dem Agenten eine Website-URL (oder einen lokalen Produktordner), die vorzustellende Software und deine Richtung — er recherchiert die Marke, schreibt Storyboard und Shot-Liste, stellt bereit, was er braucht, vertont den Film, rendert ihn und prüft ihn vor der Übergabe.

Läuft lokal · Dein Schlüssel · Dein Material · Dein Film.

## Mitwirken

Fehlerberichte, Funktionsideen und Doku-Korrekturen sind willkommen — beginne mit [CONTRIBUTING.md](../CONTRIBUTING.md). Xuemint Studio ist source-available unter der EULA, aber keine Open-Source-Software, und Code-Beiträge werden nur im Rahmen einer separaten schriftlichen Vereinbarung mit dem Lizenzgeber angenommen; öffne deshalb bitte ein Issue, bevor du einen großen Patch schickst.

- [Verhaltenskodex](../CODE_OF_CONDUCT.md) — das Verhalten, das wir in Issues, Pull Requests und Releases erwarten.
- [Sicherheitsrichtlinie](../SECURITY.md) — Sicherheitslücken privat melden, niemals in einem öffentlichen Issue.
- [Issue-Vorlagen](https://github.com/Rehan-nawroz/Xuemint-Studio/issues/new/choose) — Fehlerberichte und Funktionswünsche.
- [Releasing](../.github/RELEASING.md) — wie Pushes auf `main` zu Updates werden und wie man ein Release überspringt.

## Lizenz

Xuemint Studio ist **source-available unter einer proprietären End User License Agreement (EULA)** — siehe [`LICENSE`](../LICENSE). Es ist **keine** Open-Source-Software.

Kurz gesagt:

- Du darfst den **Quellcode lesen und studieren** sowie **die Software für persönliche, bildungsbezogene und evaluierende Zwecke kostenlos installieren und ausführen**.
- Du darfst Quellcode oder Binärdateien **nicht** weiterverbreiten, Forks veröffentlichen oder die Software bzw. ihren Code **kommerziell** nutzen — außer mit vorheriger schriftlicher Erlaubnis.
- Name und Logo von Xuemint sind nicht für andere Produkte lizenziert.
- Drittanbieter-Komponenten (Electron, React, FFmpeg, Lucide, …) bleiben unter ihren eigenen Lizenzen.

Für kommerzielle Lizenzen oder Erlaubnisanfragen öffne ein Issue in diesem Repository. Sicherheitsprobleme sollten über [SECURITY.md](../SECURITY.md) gemeldet werden statt in einem öffentlichen Issue.

## Danksagung

- [Electron](https://www.electronjs.org/), [React](https://react.dev/), [Vite](https://vite.dev/), [Zustand](https://zustand.docs.pmnd.rs/), [Zod](https://zod.dev/), [Vitest](https://vitest.dev/), [Playwright](https://playwright.dev/) — die Grundlagen.
- [FFmpeg](https://ffmpeg.org/) — die Render-Engine (LGPL-Bundle, Lizenzen liegen neben den Binärdateien).
- [Remotion](https://www.remotion.dev/) — programmatisches Video für Motion Graphics; Instrument Sans, Instrument Serif und JetBrains Mono werden unter der SIL Open Font License ausgeliefert.
- [Lucide](https://lucide.dev/) — lizenzfreie Icons (ISC-Lizenz), zusammen mit unserem eigenen Set.
- [Model Context Protocol](https://modelcontextprotocol.io/) — die offene Werkzeug-Oberfläche, über die sich externe Agenten verbinden.

<p align="center">
  <img src="../assets/brand/xuemint-sprite-badge-512.png" alt="" width="48" /><br/>
  <sub>Xuemint Studio — geprägt, nicht aus der Vorlage gestanzt.</sub>
</p>
