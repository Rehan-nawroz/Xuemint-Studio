<p align="center">
  <a href="../README.md">English</a> · <a href="README.zh.md">简体中文</a> · <a href="README.es.md">Español</a> · <a href="README.ru.md">Русский</a> · <a href="README.ar.md">العربية</a> · <a href="README.hi.md">हिन्दी</a> · <a href="README.pt.md">Português</a> · <a href="README.fr.md">Français</a> · <a href="README.de.md">Deutsch</a> · <strong>日本語</strong>
</p>

<p align="center"><sub>この翻訳は英語版 README より遅れている場合があります。</sub></p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/brand/xuemint-lockup-white-1200.png" />
    <img alt="Xuemint Studio" src="../assets/brand/xuemint-lockup-black-1200.png" width="560" />
  </picture>
</p>

<p align="center"><strong>AI エージェントを核に据えた、本物のビデオエディター。</strong><br/>
一文を入力する。タイムラインが自ら組み上がるのを見る。監督はあなたのまま。</p>

<p align="center">
  <a href="https://github.com/Rehan-nawroz/Xuemint-Studio/releases/latest"><img src="https://img.shields.io/github/v/release/Rehan-nawroz/Xuemint-Studio?label=%E3%83%80%E3%82%A6%E3%83%B3%E3%83%AD%E3%83%BC%E3%83%89&color=D6336C" alt="最新リリースをダウンロード" /></a>
  <a href="../LICENSE"><img src="https://img.shields.io/badge/license-EULA-blue" alt="ライセンス: EULA" /></a>
  <img src="https://img.shields.io/badge/tests-1005_passing-brightgreen" alt="テスト: 1005 件成功" />
  <img src="https://img.shields.io/badge/Electron-44-47848F?logo=electron&logoColor=white" alt="Electron 44" />
  <img src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black" alt="React 19" />
  <img src="https://img.shields.io/badge/TypeScript-5.9-3178C6?logo=typescript&logoColor=white" alt="TypeScript 5.9" />
  <img src="https://img.shields.io/badge/Node-%E2%89%A522-339933?logo=node.js&logoColor=white" alt="Node 22 以上" />
  <img src="https://img.shields.io/badge/pnpm-9-F69220?logo=pnpm&logoColor=white" alt="pnpm 9" />
  <img src="https://img.shields.io/badge/platform-Windows-0078D6?logo=windows&logoColor=white" alt="プラットフォーム: Windows" />
</p>

<p align="center">
  <img src="../assets/readme/xuemint-promo.gif" alt="18 秒の Xuemint Studio プロモ：一文を入力するとタイムラインが組み上がり、ライブ編集、エージェントによるプロモ生成、数字、そしてエンドカード" width="100%" />
</p>

<p align="center"><sub><strong>18 秒プロモ</strong> — すべてのフレームは Xuemint Studio で撮影されたもの、または Xuemint 自身のモーションパイプラインでレンダリングされたものです。</sub></p>

---

Xuemint Studio はデスクトップのビデオエディターです — タイムライン、ライブプレビュー、トラック、エフェクト、フィルター、キャプション、そして完成したビデオを書き出す本物のレンダラーを備え、**編集操作のすべてが AI エージェントから呼び出せるツールでもある**場所です。エージェントは画面をあちこちクリックしません。カットを計画し、クリップを置き、映像をグレーディングし、タイトルを乗せ、レンダリングします。そのすべてを、都度検証できるクリーンなリビジョン管理付きの操作群を通じて行います。

すべてはあなたのマシンの上で動きます。あなたのキー、あなたの素材、あなたの映画 — アラビア語（右から左）を含む 10 言語に対応し、プロジェクトフォルダーも自分で選べます。

## 目次

- [なぜ作ったのか](#なぜ作ったのか)
- [できること](#できること)
- [スクリーンショット](#スクリーンショット)
- [仕組み](#仕組み)
- [エージェントのツール](#エージェントのツール)
- [外部エージェントを接続する（MCP）](#外部エージェントを接続するmcp)
- [自分のキーを使う](#自分のキーを使う)
- [技術スタック](#技術スタック)
- [リポジトリ構成](#リポジトリ構成)
- [はじめに](#はじめに)
- [レンダリングと書き出し](#レンダリングと書き出し)
- [品質とテスト](#品質とテスト)
- [デモ](#デモ)
- [コントリビューション](#コントリビューション)
- [ライセンス](#ライセンス)
- [謝辞](#謝辞)

## なぜ作ったのか

今日どんな編集タイムラインを開いても、同じ光景が広がります。誰かがクリップをフレーム単位でドラッグし、ビートを探し、グレードを目で調整している。ビデオ編集は強力ですが、遅く、手作業で、高コストです。そして、磨き上げられた完成作品を求めれば求めるほど難しくなっていきます。

だから私たちは、その工程をエージェントを中心に作り直しました。おもちゃでもラッパーでもありません。エージェントが編集を行い、あなたが監督であり続ける、実際に動くエディターです。一文を入れれば完成した映画が出てくる — そしてエージェントの一歩一歩は、見える形で、リビジョン検証され、取り消せます。

Xuemint Studio はそれへの答えです。遅くて手作業で高コストなものを取り上げ、エージェントに本当に仕事をさせる。

## できること

- **本当に編集する。** マルチトラックタイムライン、ライブプレビュー、クリップのトリム／分割／スリップ、トランジション、フェード、キーフレームモーション、テキストレイヤー、キャプション、そしてフル装備のインスペクター。
- **映画の置き場所を選ぶ。** セットアップ時、初回起動時、または後から **設定 → プロジェクトフォルダー** でプロジェクトフォルダーを選べます。新しい映画はそれぞれその中に専用フォルダを得ます — メディア、編集、レンダリング、モーションワークスペースがひとまとまりになり、エージェントは常に一か所で働き、何がどこにあるかは常に分かります。
- **チャットでエージェントを指揮する。** 内蔵の **Xuemint Editor** ペルソナはチャットパネルに組み込まれています。ストリーミング応答、人間向けラベルのツールステップ、「いま何をしているか」のライブ状態、危険な操作の承認、そして何が変わったかの正直な要約。コンポーザーの `+` メニューのスキルは制作プレイブック一式を追加します — とくに **統合プロモ** — さらにエージェントはプロバイダー経由でナレーションの録音や画像生成もできます。
- **外部エージェントに任せる。** 一級の MCP サーバー（stdio と Streamable HTTP、33 ツール）が、MCP 対応のあらゆるエージェントホストに同じ操作を公開します。
- **キャンバスで計画する。** メモ、ショット、画像プロンプト、セリフ、リンク、メディアのためのノードボード — ワイヤー接続、インライン編集、ドラッグ＆ドロップでの添付に対応。エージェントもボードを読み書きできます。
- **クリエイティブカタログを使う。** テキストの見た目、ステッカー、ピクチャーエフェクト、映画風グレード、キャプションスタイル、映画全体のテンプレート — パネルとエージェントの `preset_apply` ツールが同じカタログを共有するので、ずれることがありません。
- **自分のキーを使う。** OpenAI、Anthropic、Google Gemini、Groq、OpenRouter、Mistral、DeepSeek、xAI、Together、Fireworks、Cerebras、あるいは任意の OpenAI 互換／Anthropic エンドポイント向けのプリセットを用意。キーはローカルに保たれます。
- **レンダリングして書き出す。** 本物の FFmpeg パイプラインが完成 MP4（ラウドネス目標とアスペクト比プリセット付き）、ポスター静止画、字幕サイドカーを書き出します。
- **モーショングラフィックスを作る。** Remotion コンポジションはプロジェクトの中にあります。エージェントは製品サイトやローカルのソフトウェアフォルダを調べ、ストーリーボードとショットリストを書き、キネティック・タイポグラフィのシーンを組み、ブランド素材を用意し、フレーム同期のスコアを合成し、静止画や映画をレンダリングし、空白フレーム・ラウドネス・トゥルーピークのヘッドルームを確認できます — できあがったクリップは他の素材と同じようにタイムラインに加わります。
- **拡張する。** 権限付きのプラグインシステム。カタログ、コミットに固定された GitHub インストール、プラグインごとのアクセスレビューを備えます。ローカルエージェントは Agent Client Protocol（ACP）でレビュールームに参加することもできます。
- **自分のやり方で働く。** ダークとライトのテーマ、右から左のアラビア語を含む 10 言語、全体のキーボードショートカット、クラウドドライブやストックメディアの取り込み、自動更新ビルド、そして同じ操作群を話す CLI。

## スクリーンショット

### エージェントがライブで編集する

チャットパネルにプロンプトをひとつ。エージェントは 5 つのショットをビートに乗せ、クールにグレーディングし、タイトルカードを置き、カラマツの上にローワーサードを上げ、音楽ベッドを映像に合わせてトリムします。下のタイムラインが、その 1 ターンの結果です。

![チャットパネルで編集を完了する Xuemint Editor エージェント](../assets/screenshots/chat-agent.png)

### 計画のためのキャンバス

メモ、ショット、画像プロンプト、メディアをノードボードに — エージェント（またはあなた）がカットの前に考える場所です。ダブルクリックでその場で編集、メディアはカードへ直接ドラッグ＆ドロップ。

![ワイヤーでつながれたショット、メモ、画像のノードがある Canvas ボード](../assets/screenshots/canvas.png)

### 設定の迷路ではなく、クリエイティブカタログ

グレード、エフェクト、テキストの見た目、ステッカー、キャプション、テンプレートをライブプレビュー付きで — パネルでワンクリック、エージェントにはワンコール。

![プレビュー付きのグレードプリセットを表示する Filters パネル](../assets/screenshots/filters.png)

### あなたのキー、あなたのモデル

サービスを選び、キーを貼れば完了 — エンドポイントと妥当な最初のモデルが入力済みです。プロバイダーは刷新された設定の専用セクションにまとまり、保存したプロバイダーごとにカードが 1 枚。モデルはプロバイダーからライブで取得され、チャットは毎ターン選んだプロバイダーとモデルを送ります。

![保存済みプロバイダーのカード 2 枚を表示する刷新された設定画面](../assets/screenshots/settings-providers.png)

### 映画のための家

<p>
  <img src="../assets/screenshots/home.png" alt="ダークテーマのプロジェクトライブラリ" width="49%" />
  <img src="../assets/screenshots/home-light.png" alt="ライトテーマのプロジェクトライブラリ" width="49%" />
</p>

## 仕組み

基本ルールはひとつ：**すべての変更は 1 つのオペレーション層を通る**。UI からでも、チャットからでも、MCP からでも、CLI からでも同じです。入力を検証し、リビジョンをチェックし、取り消しログを書き、UI に通知するのはオペレーション層だけです。各エントリーポイントはその上の薄いアダプターにすぎません。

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

- **型付きオペレーション。** すべての編集（`clip.add`、`clip.trim`、`clip.update`、`track.add`、`project.render` …）は Zod スキーマで一度だけ定義されます。クリップは安定した id で指定され、配列の位置で指定されることは決してありません。
- **リビジョン検証付きバッチ。** すべてのプロジェクトはリビジョン番号を持ちます。エージェントのバッチはそれが基づいたリビジョンを名乗り、古い書き込みは id で再生されるか明確なエラーで拒否されます。だから人間とエージェントが同じ映画を同時に編集できます。
- **正直な履歴。** 適用された操作はすべて、実行者（`user`、`agent:<name>`、または `chat`）とともに取り消しログに書かれます — 取り消し、履歴、監査証跡が無料で手に入ります。
- **1 つの定義、3 つの入口。** MCP ツール、アプリ内のモデルツール、CLI コマンドは同じオペレーション登録簿から生成されるので、ずれようがありません。
- **キャンバス専用のリビジョン。** 計画ボードは独自のリビジョン連鎖を持ち、キャンバスの編集が映画のリビジョンを壊すことはありません。
- **1 映画に 1 フォルダ。** プロジェクトルート（セットアップ中、初回起動時、または設定で選択 — その `.xuemint/` がプロバイダーとキーを保持）が、各映画を専用フォルダに収めます：`project.json`、`assets/`、`out/` のレンダリング、`.xuemint/` のチャット・ボード・取り消し履歴、そしてモーショングラフィックスを使う場合は `motion/` の Remotion ワークスペース — ライブラリ、エージェント、レンダラーがすべて同じ場所で働きます。

## エージェントのツール

| ツール | すること |
| --- | --- |
| `project_read` | プロジェクト文書全体を読む。何も変更できない唯一のツール。 |
| `project_apply` | 複数の編集操作を 1 つのリビジョン検証付きバッチとして適用する。 |
| `project_undo` | 最新の変更を取り消す。リビジョンはそのまま進む。 |
| `project_render` | 映画を MP4 にレンダリングし、出力パス、フレーム数、長さを報告する。 |
| `preset_apply` | 名前付きクリエイティブプリセットを 1 つ適用する：テキストの見た目、ステッカー、エフェクト、グレード、キャプションスタイル、テンプレート。 |
| `canvas_read` | 計画ボードを読む。 |
| `canvas_apply` | 計画ボードを独自のリビジョンチェックの下に書く。 |
| `motion_init` | プロジェクト内に Remotion モーショングラフィックスワークスペースを立ち上げる。コピー用のスターターコンポジション付き（またはなし）。 |
| `motion_write` | モーショングラフィックスのコンポジションを 1 つ書く — シーンのソース全体、または個別指定の `edits` — とマニフェストでの位置。 |
| `motion_list` | モーショングラフィックスのコンポジションを一覧する：id、サイズ、長さ、ソースの有無。 |
| `motion_remove` | コンポジションをマニフェストから外す。必要ならシーンファイルも削除。 |
| `motion_stage` | プロジェクト素材または許可されたファイルを、`staticFile()` 用にモーションワークスペースの `public/` へコピーする。 |
| `motion_still` | コンポジション全体をレンダリングせず、選んだフレームや時刻を PNG/JPEG にレンダリングする。 |
| `motion_score` | フレーム同期のステレオスコアとキューを `motion/public/audio/` の下に WAV 素材として合成する。 |
| `motion_render` | コンポジションを MP4 にレンダリングし（スケール時は実際の出力サイズを報告）、素材としてインポートする、および／またはタイムラインに置く。 |
| `film_inspect` | レンダリングされた映画を検査する：デコード、空白・静止フレーム、ラウドネス、トゥルーピーク、コンタクトシート。 |

その下には、通常の編集操作（`clip.add`、`clip.trim`、`clip.update`、`track.add` …）が同じ登録簿から個別のツールとして生成され、有効なプラグインアクションも加わります — デフォルトの MCP ツール群で **33 ツール**。アプリのチャットでは、プロモのために製品サイトやローカルフォルダを調べる `web_read` と `directory_inspect`、プロバイダー経由で音声や画像素材を作る `voice_over` / `image_generate` もエージェントに渡されます。

ツールは正直に注釈づけられ（`readOnlyHint`、`destructiveHint`）、破壊的な操作は実行前にあなたの承認を求めることがあります。

## 外部エージェントを接続する（MCP）

MCP サーバーはアプリと同じ操作群を話します。トランスポートは 2 つ：

- **stdio** — サーバーを子プロセスとして起動するエージェントホスト向け：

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

- **Streamable HTTP** — ベアラートークン（`xuemint-mcp-http`）付きで loopback に束縛され、Studio 自身も同じ MCP ハンドラーをマウントするので、起動中の studio はすでに接続可能です。

呼び出しごとにプロジェクトディレクトリとベースリビジョンを渡します。サーバーは設計上ステートレスです。そこから外部エージェントはキャンバスで計画し、映画を切り、グレーディングし、レンダリングできます — マウスは不要です。モーション一式も MCP 上にあります：外部クライアントは Remotion ワークスペースを立ち上げ、シーンを書き換え、素材と音声を用意し、スコアを合成し、静止画をレンダリングし、映画をレンダリングし、納品前に `film_inspect` を走らせられます — アプリ内で **統合プロモ** スキルが駆動するのと同じループです。

## 自分のキーを使う

Xuemint にはアカウント制度も自前のサーバーもありません。**設定 → プロバイダー** でモデルプロバイダーを接続します：

1. サービスのプリセットを選ぶ（または OpenAI 互換／Anthropic エンドポイントならカスタムエンドポイント）。
2. API キーを貼る。エンドポイントと妥当な最初のモデルは自動で入力されます。
3. チャットパネルを開き、プロバイダーとモデルを選んで、指揮を始める。

キーはあなたのユーザーアカウントだけが読めるローカルのシークレットファイルに保存され、プロジェクトファイルやログには決して書かれず、選んだプロバイダー以外のどこにも送られません。レンダラーがキーを見ることはありません。

## 技術スタック

| 層 | 技術 |
| --- | --- |
| デスクトップシェル | Electron 44（隠しフレーム、テーマ同期のネイティブコントロール、サンドボックス化レンダラー、選択可能なプロジェクトフォルダー、electron-updater による自動更新） |
| UI | React 19、TypeScript 5.9、Vite 8、Zustand 5、RTL 対応の 10 ロケール |
| スキーマと操作 | Zod — MCP、チャット、CLI のための単一の型付き登録簿 |
| エージェント層 | プロバイダーアダプター（OpenAI 互換 + Anthropic）、ストリーミングツールループ、スキル、ACP エージェント、MCP SDK 1.32 |
| レンダリング | FFmpeg（固定 LGPL バンドル；Windows では `h264_mf` / `libopenh264`）、ASS キャプション、filtergraph によるグレードとモーション |
| モーショングラフィックス | Remotion 4（バンドラー + レンダラー）、同梱の OFL 書体 — Instrument Sans、Instrument Serif、JetBrains Mono |
| サーバー | loopback 上の Node HTTP studio、トークン認証、レンジ配信メディア、レンダーキュー |
| テスト | Vitest 3（ユニット + jsdom）、Playwright（E2E + アクセシビリティ）、実レンダリングおよびモーションレンダリングのテスト |
| ツール群 | pnpm 9 ワークスペース、electron-builder、esbuild |

## リポジトリ構成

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

## はじめに

### Windows ビルドをインストールする

最新のインストーラーを [GitHub Releases](https://github.com/Rehan-nawroz/Xuemint-Studio/releases/latest) からダウンロードしてください。ユーザー単位でインストールされ（管理者プロンプトは出ません）、インストール先を変更でき、その後でプロジェクトの置き場所を尋ねます（既定は `Videos\Xuemint`）。今後のリリースはアプリ内から提供され、更新がプロジェクトフォルダーやその中の映画に触れることはありません。

プロジェクトフォルダーがまだ保存されていない場合、初回起動で一度だけ尋ねます — **フォルダーを選ぶ…**、**既定を使う**、または **終了**。選択はいつでも **設定 → プロジェクトフォルダー** で変更できます。アプリは確認し、プロバイダー・キー・エージェント設定を新しいルートへ移し（既にあるものは上書きしません）、再起動します。ディスク上に既にある映画はそのまま残り、ライブラリは新しいフォルダーを開きます。プロジェクトルートを固定するには `XUEMINT_STUDIO_ROOT` を設定します（その場合、設定コントロールは環境変数で固定されていると説明します）。

**1 映画に 1 フォルダ。** 新しい映画はプロジェクトルートの中に `<root>\<film-name>\` として作られます — `project.json`、`assets\`、`out\` のレンダリング、`.xuemint\`（チャット、ボード、取り消し履歴）、モーショングラフィックスを使う場合は専用の `motion\` ワークスペース付き。

現在のビルドはまだコード署名されていないため、Windows が SmartScreen の警告を出すことがあります。ダウンロードを信頼する場合は **詳細情報 → 実行する** を選んでください。

**前提条件：** Node.js ≥ 22 と pnpm 9。Windows が配布されるデスクトップの対象です。studio と UI は開発用としてブラウザーでも動きます。

```bash
pnpm install
pnpm typecheck        # build every package (tsc -b)
```

### デスクトップアプリを実行する

```bash
pnpm --filter @xuemint/desktop fetch:ffmpeg   # once: pinned, checksum-verified FFmpeg
pnpm dev:app                                  # build UI + main, launch Electron
```

### ブラウザーで実行する（開発）

```bash
pnpm --filter @xuemint/studio start   # prints a loopback URL with an access token
pnpm dev:ui                           # Vite dev server, proxies /api to the studio
```

### Windows インストーラーをビルドする

```bash
pnpm --filter @xuemint/desktop build  # UI + main + FFmpeg + electron-builder
```

インストーラーと展開済みアプリは `packages/desktop/release/` に出力されます。

## レンダリングと書き出し

レンダラーはプロジェクト文書から FFmpeg の filtergraph を組み立てます — トリム、速度、フェード、トランジション、グレード、モーション、テキスト、ステッカー、キャプション — そしてプラットフォームの配布可能な H.264 エンコーダーでエンコードします（Windows では `h264_mf`、フォールバックは `libopenh264`。`libx264` は開発用オーバーライドのみ）。書き出しはアスペクト比プリセット（合わない映画は引き伸ばされず、パッドされます）、統合ラウドネス目標（ストリーミングマスター向けなら `-14` LUFS など）、ポスター静止画、コンタクトシート、SRT/ASS サイドカーに対応します。レンダリングは進捗イベント付きのキャンセル可能なキューで実行されます。

モーショングラフィックスは Remotion でレンダリングされます（`motion_render`、選んだフレームや時刻には `motion_still`）。スコアシンセサイザー（`motion_score`）と映画インスペクター（`film_inspect`）は `@xuemint/render` にあり、アプリ内エージェントと外部 MCP クライアントが、フレーム同期の音楽とキュー、デコード検査、空白／静止フレームの検出、ラウドネス、トゥルーピークのヘッドルーム、コンタクトシートのために同じコードを共有します。

## 品質とテスト

テスト一式はすべてグリーンです：**145 ファイル・1005 テスト**（ユニット、コンポーネント、サーバー、MCP、レンダリング、モーション、CLI）、さらにアクセシビリティ検査付きの Playwright エンドツーエンド仕様と実レンダリングテスト。

```bash
pnpm typecheck      # types across the workspace
pnpm test           # full Vitest suite
pnpm test:e2e       # Playwright end-to-end (needs FFmpeg on PATH or XUEMINT_FFMPEG)
pnpm test:render    # real render pipeline checks
```

## デモ

このデモは同じ編集を 2 つの方法で駆動します — まず MCP 経由の外部エージェント、次にアプリ内チャット — ひとつのプロンプトから：

> **「THE WORLD IS YOURS」** をテーマに激しい編集を作って。ハスラーのアンセムのエネルギー — 暗く、駆り立てられ、勝ち誇る感じで。ビデオクリップを映像として、オーディオベッドを下の曲として使って。ビートに合わせて強く速く切って。冒頭でフィルムをフェードインし、最後にフェードアウト。映像と音楽は一緒に消えて。暗くパンチのあるグレードにして、ショットに動きを与えて呼吸させ、**「THE WORLD IS YOURS」** をタイトルカードのように画面に載せて。編集をほぼ完璧にして。

**60 秒で試す：**

1. 自分のキーを用意 — 任意のプロバイダープリセット、またはカスタムエンドポイント。
2. クリップを読み込む（数本でも可）。
3. プロンプトを貼る。
4. 送信 — エージェントがライブで完全な映画を編集しレンダリングするのを見る。

あるいはコンポーザーの `+` メニューを開き、**統合プロモ** を選び、エージェントにウェブサイトの URL（またはローカルの製品フォルダ）、取り上げるソフトウェア、あなたの方向性を渡します — ブランドを調べ、ストーリーボードとショットリストを書き、必要なものを用意し、映画にスコアを付け、レンダリングし、納品前に検査します。

ローカルで動く · あなたのキー · あなたの素材 · あなたの映画。

## コントリビューション

バグ報告、機能アイデア、ドキュメントの修正を歓迎します — [CONTRIBUTING.md](../CONTRIBUTING.md) から始めてください。Xuemint Studio は EULA の下でのソースコード公開型（source-available）であり、オープンソースではありません。コードの貢献はライセンサーとの別途の書面による合意の下でのみ受け付けるので、大きなパッチを送る前に issue を開いてください。

- [行動規範](../CODE_OF_CONDUCT.md) — issue、プルリクエスト、リリースで私たちが期待する振る舞い。
- [セキュリティポリシー](../SECURITY.md) — 脆弱性は非公開で報告してください。公開 issue では決して報告しないでください。
- [Issue テンプレート](https://github.com/Rehan-nawroz/Xuemint-Studio/issues/new/choose) — バグ報告と機能リクエスト。
- [リリース](../.github/RELEASING.md) — `main` へのプッシュが更新になる仕組みと、リリースをスキップする方法。

## ライセンス

Xuemint Studio は **独自のエンドユーザーライセンス契約（EULA）の下でのソースコード公開型（source-available）** です — [`LICENSE`](../LICENSE) を参照してください。**オープンソースソフトウェアではありません**。

要するに：

- **ソースを読み、研究すること**、および **個人的・教育的・評価目的でソフトウェアを無料でインストールして実行すること** ができます。
- 事前の書面による許可なく、ソースやバイナリを **再配布する**、フォークを公開する、ソフトウェアやそのコードを **商業的に利用する** ことはできません。
- Xuemint の名前とロゴは、他の製品での使用がライセンスされていません。
- サードパーティコンポーネント（Electron、React、FFmpeg、Lucide など）はそれぞれのライセンスの下に残ります。

商業ライセンスや許可のご依頼は、このリポジトリで issue を開いてください。セキュリティの問題は公開 issue ではなく [SECURITY.md](../SECURITY.md) に従ってください。

## 謝辞

- [Electron](https://www.electronjs.org/)、[React](https://react.dev/)、[Vite](https://vite.dev/)、[Zustand](https://zustand.docs.pmnd.rs/)、[Zod](https://zod.dev/)、[Vitest](https://vitest.dev/)、[Playwright](https://playwright.dev/) — 土台。
- [FFmpeg](https://ffmpeg.org/) — レンダーエンジン（LGPL バンドル、ライセンスはバイナリと一緒に配布）。
- [Remotion](https://www.remotion.dev/) — モーショングラフィックスのためのプログラマティックビデオ。Instrument Sans、Instrument Serif、JetBrains Mono は SIL Open Font License で配布されます。
- [Lucide](https://lucide.dev/) — ロイヤリティフリーのアイコン（ISC ライセンス）、独自セットとともに。
- [Model Context Protocol](https://modelcontextprotocol.io/) — 外部エージェントが接続するオープンなツールインターフェース。

<p align="center">
  <img src="../assets/brand/xuemint-sprite-badge-512.png" alt="" width="48" /><br/>
  <sub>Xuemint Studio — 鋳造されたもの、テンプレートではない。</sub>
</p>
