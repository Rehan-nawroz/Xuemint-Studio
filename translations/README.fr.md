<p align="center">
  <a href="../README.md">English</a> · <a href="README.zh.md">简体中文</a> · <a href="README.es.md">Español</a> · <a href="README.ru.md">Русский</a> · <a href="README.ar.md">العربية</a> · <a href="README.hi.md">हिन्दी</a> · <a href="README.pt.md">Português</a> · <strong>Français</strong> · <a href="README.de.md">Deutsch</a> · <a href="README.ja.md">日本語</a>
</p>

<p align="center"><sub>Cette traduction peut avoir du retard sur le README en anglais.</sub></p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/brand/xuemint-lockup-white-1200.png" />
    <img alt="Xuemint Studio" src="../assets/brand/xuemint-lockup-black-1200.png" width="560" />
  </picture>
</p>

<p align="center"><strong>Un vrai monteur vidéo avec un agent IA en son cœur.</strong><br/>
Tapez une phrase. Regardez la timeline se construire toute seule. Restez le réalisateur.</p>

<p align="center">
  <a href="https://github.com/Rehan-nawroz/Xuemint-Studio/releases/latest"><img src="https://img.shields.io/github/v/release/Rehan-nawroz/Xuemint-Studio?label=t%C3%A9l%C3%A9charger&color=D6336C" alt="Télécharger la dernière version" /></a>
  <a href="../LICENSE"><img src="https://img.shields.io/badge/license-EULA-blue" alt="Licence : EULA" /></a>
  <img src="https://img.shields.io/badge/tests-1005_passing-brightgreen" alt="Tests : 1005 réussis" />
  <img src="https://img.shields.io/badge/Electron-44-47848F?logo=electron&logoColor=white" alt="Electron 44" />
  <img src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black" alt="React 19" />
  <img src="https://img.shields.io/badge/TypeScript-5.9-3178C6?logo=typescript&logoColor=white" alt="TypeScript 5.9" />
  <img src="https://img.shields.io/badge/Node-%E2%89%A522-339933?logo=node.js&logoColor=white" alt="Node 22 ou plus récent" />
  <img src="https://img.shields.io/badge/pnpm-9-F69220?logo=pnpm&logoColor=white" alt="pnpm 9" />
  <img src="https://img.shields.io/badge/platform-Windows-0078D6?logo=windows&logoColor=white" alt="Plateforme : Windows" />
</p>

<p align="center">
  <img src="../assets/readme/xuemint-promo.gif" alt="Promo de 18 secondes de Xuemint Studio : tapez une phrase, la timeline se construit toute seule, montage en direct, une promo rendue par l'agent, des chiffres et la carte de fin" width="100%" />
</p>

<p align="center"><sub><strong>Promo de 18 secondes</strong> — chaque image est capturée depuis Xuemint Studio ou rendue par le propre pipeline motion de Xuemint.</sub></p>

---

Xuemint Studio est un monteur vidéo de bureau — timeline, aperçu en direct, pistes, effets, filtres, sous-titres et un vrai moteur de rendu qui exporte une vidéo finie — où **chaque action de montage est aussi un outil qu'un agent IA peut appeler**. L'agent ne clique pas au hasard sur un écran. Il planifie un montage, place des clips, étalonne l'image, pose un titre et rend le tout, à travers un ensemble propre d'opérations vérifiées par révision qu'il peut contrôler en chemin.

Il tourne entièrement sur votre machine : votre clé, vos rushes, votre film — en dix langues, dont l'arabe de droite à gauche, et dans le dossier des projets que vous choisissez.

## Sommaire

- [Pourquoi nous l'avons construit](#pourquoi-nous-lavons-construit)
- [Ce que vous pouvez faire](#ce-que-vous-pouvez-faire)
- [Captures d'écran](#captures-décran)
- [Comment ça marche](#comment-ça-marche)
- [Les outils de l'agent](#les-outils-de-lagent)
- [Connecter un agent externe (MCP)](#connecter-un-agent-externe-mcp)
- [Apportez votre propre clé](#apportez-votre-propre-clé)
- [Stack technique](#stack-technique)
- [Organisation du dépôt](#organisation-du-dépôt)
- [Premiers pas](#premiers-pas)
- [Rendu et export](#rendu-et-export)
- [Qualité et tests](#qualité-et-tests)
- [La démo](#la-démo)
- [Contribuer](#contribuer)
- [Licence](#licence)
- [Remerciements](#remerciements)

## Pourquoi nous l'avons construit

Ouvrez n'importe quelle timeline de montage aujourd'hui et vous verrez la même chose : quelqu'un qui fait glisser des clips image par image, cherche le beat, ajuste un étalonnage à l'œil. Le montage vidéo est puissant — mais il est lent, manuel et coûteux, et cela ne fait qu'empirer dès que vous voulez un film poli et terminé.

Nous avons donc reconstruit ce processus autour d'un agent. Pas un jouet, pas une surcouche : un monteur qui fonctionne, où l'agent fait le montage et où vous restez le réalisateur. Une phrase entre, un film fini sort — et chaque étape de l'agent est visible, vérifiée par révision et annulable.

Xuemint Studio est notre réponse à cela : prendre quelque chose de lent, manuel et coûteux, et laisser un agent faire réellement le travail.

## Ce que vous pouvez faire

- **Monter pour de vrai.** Timeline multipiste, aperçu en direct, coupe/division/glissement de clips, transitions, fondus, mouvement par images clés, calques de texte, sous-titres et un inspecteur complet.
- **Choisir où vivent vos films.** Choisissez votre dossier de projets à l'installation, au premier lancement ou plus tard dans **Paramètres → Dossier des projets**. Chaque nouveau film a son propre dossier à l'intérieur — médias, montages, rendus et espace de travail motion réunis — pour que l'agent travaille toujours au même endroit et que vous sachiez toujours où est chaque chose.
- **Diriger un agent dans le chat.** La persona intégrée **Xuemint Editor** vit dans le panneau de chat : réponses en streaming, étapes d'outils libellées en langage humain, un statut en direct « ce qu'il fait en ce moment », des approbations pour les opérations risquées et un résumé honnête de ce qui a changé. Les compétences du menu `+` du composeur ajoutent de véritables playbooks de production — surtout **Promo d’intégration** — et l'agent peut aussi enregistrer des voix off et générer des images via votre fournisseur.
- **Laisser des agents externes piloter.** Un serveur MCP de premier ordre (stdio et Streamable HTTP, 33 outils) expose les mêmes opérations à tout hôte d'agent compatible MCP.
- **Planifier sur un canevas.** Un tableau de nœuds pour notes, plans, prompts d'image, répliques, liens et médias — avec des fils, l'édition sur place et l'ajout par glisser-déposer. Les agents peuvent aussi lire et écrire le tableau.
- **Utiliser un catalogue créatif.** Styles de texte, autocollants, effets d'image, étalonnages cinéma, styles de sous-titres et modèles de film entier — le même catalogue dans le panneau et dans l'outil `preset_apply` de l'agent, pour qu'ils ne puissent jamais diverger.
- **Apportez votre propre clé.** Des préréglages prêts à l'emploi pour OpenAI, Anthropic, Google Gemini, Groq, OpenRouter, Mistral, DeepSeek, xAI, Together, Fireworks, Cerebras, ou tout endpoint personnalisé compatible OpenAI/Anthropic. Les clés restent en local.
- **Rendre et exporter.** Un vrai pipeline FFmpeg exporte des MP4 finis (avec cibles de loudness et préréglages de format), des images de poster et des fichiers de sous-titres annexes.
- **Créer du motion design.** Les compositions Remotion vivent dans le projet. L'agent peut étudier le site d'un produit ou un dossier logiciel local, écrire un storyboard et une liste de plans, construire une scène de typographie cinétique, préparer les éléments de marque, synthétiser une bande-son synchronisée aux images, rendre des images fixes ou le film, et inspecter le résultat pour repérer images vides, loudness et marge de crête réelle — puis le clip fini rejoint la timeline comme n'importe quelle autre source.
- **L'étendre.** Un système de plugins avec permissions, un catalogue, des installations GitHub épinglées à un commit et une revue d'accès par plugin. Les agents locaux peuvent aussi rejoindre une salle de revue via l'Agent Client Protocol (ACP).
- **Travailler à votre façon.** Thèmes sombre et clair, dix langues dont l'arabe de droite à gauche, raccourcis clavier partout, import depuis les disques cloud et les banques d'images, builds auto-mis à jour et une CLI qui parle les mêmes opérations.

## Captures d'écran

### L'agent monte, en direct

Un prompt dans le panneau de chat ; l'agent pose les cinq plans sur le beat, les étalonne en froid, place la carte de titre, lève un tiers inférieur au-dessus des mélèzes et cale la musique sur l'image. La timeline en dessous est le résultat de ce seul tour.

![L'agent Xuemint Editor terminant un montage dans le panneau de chat](../assets/screenshots/chat-agent.png)

### Un canevas pour le plan

Notes, plans, prompts d'image et médias sur un tableau de nœuds — l'endroit où un agent (ou vous) réfléchit avant de couper. Double-cliquez pour éditer sur place ; glissez les médias directement sur les cartes.

![Le tableau Canvas avec des nœuds de plans, de notes et d'images reliés par des fils](../assets/screenshots/canvas.png)

### Un catalogue créatif, pas un labyrinthe de réglages

Étalonnages, effets, styles de texte, autocollants, sous-titres et modèles avec aperçus en direct — un clic dans le panneau, un appel pour l'agent.

![Le panneau Filters montrant des préréglages d'étalonnage avec aperçus](../assets/screenshots/filters.png)

### Votre clé, votre modèle

Choisissez un service, collez une clé, c'est fait — l'endpoint et un premier modèle raisonnable sont pré-remplis. Les fournisseurs vivent dans leur propre section des Paramètres redessinés, avec une carte par fournisseur enregistré ; les modèles sont récupérés en direct depuis le fournisseur et le chat envoie le fournisseur et le modèle choisis à chaque tour.

![Les Paramètres redessinés montrant deux cartes de fournisseurs enregistrés](../assets/screenshots/settings-providers.png)

### Un foyer pour vos films

<p>
  <img src="../assets/screenshots/home.png" alt="Bibliothèque de projets en thème sombre" width="49%" />
  <img src="../assets/screenshots/home-light.png" alt="Bibliothèque de projets en thème clair" width="49%" />
</p>

## Comment ça marche

La règle clé : **tout changement passe par une seule couche d'opérations**, qu'il vienne de l'interface, du chat, de MCP ou de la CLI. La couche d'opérations est le seul endroit qui valide l'entrée, vérifie les révisions, écrit le journal d'annulation et notifie l'interface. Chaque point d'entrée est un mince adaptateur au-dessus.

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

- **Opérations typées.** Chaque opération (`clip.add`, `clip.trim`, `clip.update`, `track.add`, `project.render`, …) est défini une fois avec un schéma Zod. Les clips sont adressés par id stable, jamais par position dans un tableau.
- **Lots vérifiés par révision.** Chaque projet porte un numéro de révision. Le lot d'un agent nomme la révision sur laquelle il se base ; les écritures périmées sont rejouées par id ou rejetées avec une erreur claire, pour qu'une personne et un agent puissent monter le même film en même temps.
- **Un historique honnête.** Chaque opération appliquée est écrite dans un journal d'annulation avec son auteur (`user`, `agent:<name>` ou `chat`) — annulation, historique et piste d'audit gratuits.
- **Une définition, trois surfaces.** Les outils MCP, les outils de modèle dans l'app et les commandes CLI sont générés depuis le même registre d'opérations, ils ne peuvent donc pas diverger.
- **Une révision séparée pour le canevas.** Le tableau de planification a sa propre chaîne de révisions, pour que les modifications du canevas ne cassent jamais celle du film.
- **Un dossier par film.** Une racine de projets (choisie à l'installation, au premier lancement ou dans les Paramètres — son propre `.xuemint/` contient vos fournisseurs et vos clés) range chaque film dans son dossier : `project.json`, `assets/`, les rendus dans `out/` et, dans `.xuemint/`, les chats, le tableau et l'historique d'annulation, plus un espace de travail Remotion `motion/` quand il utilise du motion design — pour que la bibliothèque, l'agent et le moteur de rendu travaillent au même endroit.

## Les outils de l'agent

| Outil | Ce qu'il fait |
| --- | --- |
| `project_read` | Lire tout le document du projet. Le seul outil qui ne peut rien changer. |
| `project_apply` | Appliquer plusieurs opérations de montage en un lot vérifié par révision. |
| `project_undo` | Annuler la modification la plus récente ; la révision avance quand même. |
| `project_render` | Rendre le film en MP4 et rapporter le chemin de sortie, le nombre d'images et la durée. |
| `preset_apply` | Appliquer un préréglage créatif nommé : styles de texte, autocollants, effets, étalonnages, styles de sous-titres, modèles. |
| `canvas_read` | Lire le tableau de planification. |
| `canvas_apply` | Écrire le tableau de planification sous sa propre vérification de révision. |
| `motion_init` | Démarrer un espace de travail motion Remotion dans le projet, avec des compositions de départ à copier (ou aucune). |
| `motion_write` | Écrire une composition motion — tout le source de sa scène, ou des `edits` ciblés — et sa place dans le manifeste. |
| `motion_list` | Lister les compositions motion : ids, tailles, durées et présence du source. |
| `motion_remove` | Retirer une composition du manifeste, en supprimant éventuellement son fichier de scène. |
| `motion_stage` | Copier un asset du projet ou un fichier autorisé dans `public/` de l'espace motion pour `staticFile()`. |
| `motion_still` | Rendre des images ou des instants choisis en PNG/JPEG sans rendre toute la composition. |
| `motion_score` | Synthétiser une bande-son stéréo synchronisée aux images avec repères dans un asset WAV sous `motion/public/audio/`. |
| `motion_render` | Rendre une composition en MP4 — en rapportant la vraie taille de sortie en cas de mise à l'échelle — puis l'importer comme asset et/ou la poser sur la timeline. |
| `film_inspect` | Inspecter un film rendu : décodage, images vides ou figées, loudness, crête réelle et une planche-contact. |

En dessous, les opérations de montage habituelles (`clip.add`, `clip.trim`, `clip.update`, `track.add`, …) sont générées comme outils individuels depuis le même registre, avec les actions de plugins activées — **33 outils** sur la surface MCP par défaut. Dans le chat de l'app, l'agent reçoit en plus `web_read` et `directory_inspect` pour étudier le site d'un produit ou un dossier local pour une promo, et `voice_over` / `image_generate` pour créer de l'audio parlé ou des images via votre fournisseur.

Les outils sont annotés honnêtement (`readOnlyHint`, `destructiveHint`), et les opérations destructrices peuvent exiger votre approbation avant de s'exécuter.

## Connecter un agent externe (MCP)

Le serveur MCP parle les mêmes opérations que l'application. Deux transports :

- **stdio** — pour les hôtes d'agent qui lancent le serveur comme processus enfant :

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

- **Streamable HTTP** — lié au loopback avec un jeton bearer (`xuemint-mcp-http`), et le Studio lui-même monte le même gestionnaire MCP, donc un studio en cours d'exécution est déjà connectable.

Passez un dossier de projet et une révision de base à chaque appel ; le serveur est sans état par conception. À partir de là, un agent externe peut planifier sur le canevas, monter le film, l'étalonner et le rendre — sans souris. L'ensemble motion est aussi sur MCP : un client externe peut monter un espace Remotion, écrire et modifier des scènes, préparer assets et audio, synthétiser une bande-son, rendre des images, rendre le film et lancer `film_inspect` avant de livrer — la même boucle que la compétence **Promo d’intégration** pilote depuis l'app.

## Apportez votre propre clé

Xuemint n'a ni système de comptes ni serveur propre. Vous connectez un fournisseur de modèles dans **Paramètres → Fournisseurs** :

1. Choisissez un préréglage de service (ou Personnalisé pour tout endpoint compatible OpenAI ou Anthropic).
2. Collez votre clé d'API. L'endpoint et un premier modèle raisonnable sont remplis pour vous.
3. Ouvrez le panneau de chat, choisissez le fournisseur et le modèle, et commencez à diriger.

Les clés sont stockées localement dans un fichier de secrets lisible uniquement par votre compte utilisateur, jamais écrites dans les fichiers de projet ou les journaux, et jamais envoyées ailleurs qu'au fournisseur que vous avez choisi. Le moteur de rendu ne voit jamais une clé.

## Stack technique

| Couche | Technologie |
| --- | --- |
| Coque de bureau | Electron 44 (cadre masqué, contrôles natifs synchronisés au thème, renderer en bac à sable, dossier de projets choisi, mises à jour automatiques via electron-updater) |
| UI | React 19, TypeScript 5.9, Vite 8, Zustand 5, dix locales avec prise en charge RTL |
| Schémas et opérations | Zod — un registre typé pour MCP, le chat et la CLI |
| Couche agent | Adaptateurs de fournisseurs (compatibles OpenAI + Anthropic), boucle d'outils en streaming, compétences, agents ACP, MCP SDK 1.32 |
| Rendu | FFmpeg (bundle LGPL épinglé ; `h264_mf` / `libopenh264` sur Windows), sous-titres ASS, étalonnages et mouvement par filtergraph |
| Motion design | Remotion 4 (bundler + renderer) avec polices OFL embarquées — Instrument Sans, Instrument Serif, JetBrains Mono |
| Serveur | Studio HTTP Node sur loopback avec auth par jeton, médias servis par plages, file de rendu |
| Tests | Vitest 3 (unitaires + jsdom), Playwright (bout en bout + accessibilité), tests de rendu réel et de rendu motion |
| Outillage | Workspaces pnpm 9, electron-builder, esbuild |

## Organisation du dépôt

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

## Premiers pas

### Installer la version Windows

Téléchargez le dernier installeur depuis [GitHub Releases](https://github.com/Rehan-nawroz/Xuemint-Studio/releases/latest). Il s'installe par utilisateur (pas d'invite administrateur) ; l'assistant vous laisse changer l'emplacement d'installation puis demande où doivent vivre vos projets (par défaut `Videos\Xuemint`). Les versions futures sont proposées depuis l'application, et une mise à jour ne touche jamais votre dossier de projets ni les films qu'il contient.

Si aucun dossier de projets n'a encore été enregistré, le premier lancement demande une fois — **Choisir un dossier…**, **Utiliser celui par défaut** ou **Quitter**. Vous pouvez changer ce choix à tout moment dans **Paramètres → Dossier des projets** ; l'application demande confirmation, transfère vos fournisseurs, clés et réglages d'agent vers la nouvelle racine sans écraser ce qui s'y trouve déjà, et redémarre. Les films déjà sur le disque restent où ils sont ; la bibliothèque ouvre le nouveau dossier. Définissez `XUEMINT_STUDIO_ROOT` pour fixer la racine des projets (le contrôle dans les Paramètres explique alors qu'elle est fixée par l'environnement).

**Un dossier par film.** Chaque nouveau film est créé dans la racine des projets sous `<root>\<film-name>\` — avec `project.json`, `assets\`, les rendus dans `out\`, `.xuemint\` (chats, tableau et historique d'annulation), et son propre espace `motion\` quand il utilise du motion design.

Windows peut afficher un avertissement SmartScreen car le build actuel n'est pas encore signé. Choisissez **Informations complémentaires → Exécuter quand même** si vous faites confiance au téléchargement.

**Prérequis :** Node.js ≥ 22 et pnpm 9. Windows est la cible de bureau livrée ; le studio et l'UI tournent aussi dans un navigateur pour le développement.

```bash
pnpm install
pnpm typecheck        # build every package (tsc -b)
```

### Lancer l'application de bureau

```bash
pnpm --filter @xuemint/desktop fetch:ffmpeg   # once: pinned, checksum-verified FFmpeg
pnpm dev:app                                  # build UI + main, launch Electron
```

### Lancer dans un navigateur (développement)

```bash
pnpm --filter @xuemint/studio start   # prints a loopback URL with an access token
pnpm dev:ui                           # Vite dev server, proxies /api to the studio
```

### Construire l'installeur Windows

```bash
pnpm --filter @xuemint/desktop build  # UI + main + FFmpeg + electron-builder
```

L'installeur et l'application décompressée arrivent dans `packages/desktop/release/`.

## Rendu et export

Le moteur de rendu construit un filtergraph FFmpeg à partir du document du projet — coupes, vitesse, fondus, transitions, étalonnages, mouvement, texte, autocollants et sous-titres — et encode avec l'encodeur H.264 livrable de la plateforme (`h264_mf` sur Windows, `libopenh264` en repli ; `libx264` n'est qu'une option de développement). Les exports prennent en charge les préréglages de format (un film dont le format diffère est complété par des bandes, jamais étiré), les cibles de loudness intégrée (par ex. `-14` LUFS pour un master de streaming), les images de poster, les planches-contact et les fichiers annexes SRT/ASS. Les rendus tournent dans une file annulable avec des événements de progression.

Le motion design est rendu par Remotion (`motion_render`, avec `motion_still` pour des images ou instants choisis). Le synthétiseur de bande-son (`motion_score`) et l'inspecteur de film (`film_inspect`) vivent dans `@xuemint/render`, pour que l'agent dans l'app et un client MCP externe partagent le même code pour la musique et les repères synchronisés aux images, les contrôles de décodage, la détection d'images vides/figées, la loudness, la marge de crête réelle et les planches-contact.

## Qualité et tests

Toute la suite est au vert : **1005 tests dans 145 fichiers** (unitaires, composants, serveur, MCP, rendu, motion et CLI), plus des specs Playwright de bout en bout avec contrôles d'accessibilité et des tests de rendu réel.

```bash
pnpm typecheck      # types across the workspace
pnpm test           # full Vitest suite
pnpm test:e2e       # Playwright end-to-end (needs FFmpeg on PATH or XUEMINT_FFMPEG)
pnpm test:render    # real render pipeline checks
```

## La démo

Cette démo pilote le même montage de deux façons — un agent externe via MCP, puis le chat de l'application — à partir d'un seul prompt :

> Fais un montage intense sur le thème **« THE WORLD IS YOURS »** — l'énergie d'un hymne de battant : sombre, déterminé, triomphant. Utilise les clips vidéo comme rushes et le lit audio comme la chanson dessous. Coupe dur et vite sur le beat. Fais apparaître le film en fondu au début et disparaître en fondu à la fin, image et musique parties ensemble. Étalonne-le sombre et percutant, donne du mouvement aux plans pour qu'ils respirent, et mets **« THE WORLD IS YOURS »** à l'écran comme une carte de titre. Rends le montage presque parfait.

**Essayez en 60 secondes :**

1. Apportez votre propre clé — n'importe quel préréglage de fournisseur, ou un endpoint personnalisé.
2. Chargez un clip (ou quelques-uns).
3. Collez le prompt.
4. Envoyez — et regardez l'agent monter et rendre un film complet, en direct.

Ou ouvrez le menu `+` du composeur, choisissez **Promo d’intégration**, et confiez à l'agent une URL de site (ou un dossier produit local), le logiciel à mettre en avant et votre direction — il étudie la marque, écrit un storyboard et une liste de plans, prépare ce qu'il faut, met le film en musique, le rend et l'inspecte avant livraison.

Fonctionne en local · Votre clé · Vos rushes · Votre film.

## Contribuer

Les rapports de bug, idées de fonctionnalités et corrections de documentation sont bienvenus — commencez par [CONTRIBUTING.md](../CONTRIBUTING.md). Xuemint Studio est à code source disponible sous l'EULA, pas open source, et les contributions de code ne sont acceptées que dans le cadre d'un accord écrit distinct avec le concédant, alors ouvrez une issue avant d'envoyer un gros patch.

- [Code de conduite](../CODE_OF_CONDUCT.md) — le comportement attendu dans les issues, pull requests et releases.
- [Politique de sécurité](../SECURITY.md) — signalez les vulnérabilités en privé ; jamais dans une issue publique.
- [Modèles d'issue](https://github.com/Rehan-nawroz/Xuemint-Studio/issues/new/choose) — rapports de bug et demandes de fonctionnalité.
- [Publication](../.github/RELEASING.md) — comment les pushes sur `main` deviennent des mises à jour, et comment sauter une release.

## Licence

Xuemint Studio est **à code source disponible sous un Contrat de licence utilisateur final (EULA) propriétaire** — voir [`LICENSE`](../LICENSE). Ce **n'est pas** un logiciel open source.

En bref :

- Vous pouvez **lire et étudier le code source**, et **installer et exécuter le logiciel pour un usage personnel, éducatif et d'évaluation**, gratuitement.
- Vous **ne pouvez pas** redistribuer le code source ou les binaires, publier des forks, ni utiliser le logiciel ou son code **à des fins commerciales** sans autorisation écrite préalable.
- Le nom et le logo Xuemint ne sont pas concédés sous licence pour être utilisés sur d'autres produits.
- Les composants tiers (Electron, React, FFmpeg, Lucide, …) restent sous leurs propres licences.

Pour une licence commerciale ou toute demande d'autorisation, ouvrez une issue dans ce dépôt. Les questions de sécurité doivent suivre [SECURITY.md](../SECURITY.md) plutôt qu'une issue publique.

## Remerciements

- [Electron](https://www.electronjs.org/), [React](https://react.dev/), [Vite](https://vite.dev/), [Zustand](https://zustand.docs.pmnd.rs/), [Zod](https://zod.dev/), [Vitest](https://vitest.dev/), [Playwright](https://playwright.dev/) — les fondations.
- [FFmpeg](https://ffmpeg.org/) — le moteur de rendu (bundle LGPL, licences livrées à côté des binaires).
- [Remotion](https://www.remotion.dev/) — vidéo programmatique pour le motion design ; Instrument Sans, Instrument Serif et JetBrains Mono sont livrées sous SIL Open Font License.
- [Lucide](https://lucide.dev/) — icônes libres de droits (licence ISC), aux côtés de notre propre jeu.
- [Model Context Protocol](https://modelcontextprotocol.io/) — la surface d'outils ouverte par laquelle les agents externes se connectent.

<p align="center">
  <img src="../assets/brand/xuemint-sprite-badge-512.png" alt="" width="48" /><br/>
  <sub>Xuemint Studio — frappé, pas issu d'un modèle.</sub>
</p>
