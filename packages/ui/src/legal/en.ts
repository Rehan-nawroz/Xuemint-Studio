import type { LegalBundle } from './types.js';

export const enLegal: LegalBundle = {
  privacy: {
    summary:
      "Xuemint Studio is built to keep your work on your machine. There is no Xuemint account, no Xuemint cloud, and no analytics or advertising SDK. This policy explains what stays local, when the app connects to a service you chose, and the choices you have.",
    sections: [
      {
        title: "What stays on your device",
        blocks: [
          {
            kind: 'paragraph',
            text: "Your projects, footage, audio, edits, renders, chats, canvas boards, undo history, and motion workspaces are stored in the projects folder you choose. Provider settings and API keys are stored in that folder's .xuemint directory; API keys are kept in a local secrets file readable only by your user account. Appearance, language, and recent-project preferences are stored in local browser storage and cookies.",
          },
          {
            kind: 'paragraph',
            text: "Xuemint Studio does not operate a server that receives your projects, media, prompts, or keys. We do not collect telemetry, usage analytics, crash reports, or advertising identifiers, and we do not sell or rent personal information.",
          },
        ],
      },
      {
        title: "When data leaves your device",
        blocks: [
          {
            kind: 'paragraph',
            text: "Xuemint Studio connects to third parties only when you use a feature that requires it. Those services receive data under their own privacy policies:",
          },
          {
            kind: 'list',
            items: [
              "AI providers. When you use the built-in agent, chat, or image or voice generation, the prompts, conversation context, relevant project or tool data, attachments, and generated media needed for the request are sent directly to the provider you configured (for example OpenAI, Anthropic, or a custom endpoint). Your API key is sent only to that provider.",
              "Cloud storage and stock media. If you connect Google Drive or Dropbox, or search stock photos, the app contacts those services directly using the credentials or OAuth token you provide. Imported files are saved into your projects folder.",
              "Plugins and catalog. Browsing the plugin catalog, opening plugin details or readmes, and installing plugins contact GitHub or the configured catalog source. Installed plugins run locally under the permissions shown before installation and may contact their own services if you grant that access.",
              "Updates. The desktop app checks GitHub Releases for updates and downloads installers from there. GitHub receives standard request information such as your IP address and user agent.",
              "Links and the built-in browser. Opening a website or external link loads it from that third party, which may set cookies and collect data under its own policy.",
              "ACP agents. Any local agent you configure over the Agent Client Protocol runs as a command on your machine; its data practices are controlled by that agent, not by Xuemint Studio.",
              "Self-hosted cloud render. If you deploy the optional AWS Lambda or Google Cloud Run render handlers, project bundles and renders are stored in your own cloud buckets, not on Xuemint servers.",
            ],
          },
        ],
      },
      {
        title: "Your choices and rights",
        blocks: [
          {
            kind: 'paragraph',
            text: "Because your data lives on your machine, you control it directly. You can edit or remove provider keys and settings in Settings → Providers, delete projects or their .xuemint folders, clear the app's local storage and cookies, and uninstall the app to remove its local data. Requests sent to a third-party provider are retained by that provider under its policy; contact the provider to exercise rights over those copies.",
          },
          {
            kind: 'paragraph',
            text: "If you are in a region with data-protection laws such as the EEA, the UK, or California, we do not process personal data on a Xuemint server. You can exercise access, deletion, and portability rights over local data directly, and over provider data through your provider. We do not discriminate against you for exercising these rights.",
          },
        ],
      },
      {
        title: "Data security",
        blocks: [
          {
            kind: 'paragraph',
            text: "API keys are stored in a local secrets file with user-only file permissions, never written to project files or logs, and never sent anywhere except the provider you chose. Project files and media remain under the file permissions of the projects folder you choose. No method of storage or transmission is completely secure, so protect access to your computer and accounts.",
          },
        ],
      },
      {
        title: "Changes and contact",
        blocks: [
          {
            kind: 'paragraph',
            text: "We may update this policy as the app changes. The updated version will appear on this page and in the repository with a new \"Last updated\" date; material changes will be highlighted. Questions about privacy can be raised through the project repository issue tracker.",
          },
        ],
      },
    ],
    contact: "Open an issue in the Xuemint Studio repository with privacy questions — never include API keys, tokens, private footage, or other sensitive data.",
  },
  terms: {
    summary:
      "These terms explain the rules for using Xuemint Studio. They summarize the Xuemint Studio End User License Agreement (EULA); the LICENSE file is the legal agreement and controls if this summary differs.",
    sections: [
      {
        title: "Source-available license",
        blocks: [
          {
            kind: 'paragraph',
            text: "Xuemint Studio is source-available under a proprietary EULA. It is not open-source software. You may read and study the source code and install and run the software for personal, educational, and evaluation use, free of charge. All rights not expressly granted in the EULA are reserved.",
          },
        ],
      },
      {
        title: "What you may not do",
        blocks: [
          {
            kind: 'list',
            items: [
              "Do not redistribute, publish, sublicense, sell, or share the source code, binaries, or derivative works, including forks or uploads to public or private repositories.",
              "Do not use Xuemint Studio or its code for commercial purposes without prior written permission or a commercial license.",
              "Do not use the software or its code to build a competing product or service, or to train or evaluate machine-learning models outside personal use.",
              "Do not remove or obscure copyright, license, or attribution notices, and do not use the Xuemint name or logo to identify another product or service.",
              "Do not circumvent license, security, or access controls, and do not use the app for unlawful, infringing, or harmful activity.",
            ],
          },
        ],
      },
      {
        title: "Your content and AI output",
        blocks: [
          {
            kind: 'paragraph',
            text: "You keep ownership of the footage, audio, projects, and other content you create or import. You are responsible for having the rights and permissions needed for your media, music, voices, trademarks, and personal data, and for how you use the app's output. AI-generated suggestions, edits, images, and voice can be inaccurate or similar to material generated for others; review and verify output before publishing and follow disclosure requirements and provider terms that apply to you. Xuemint Studio does not guarantee that AI output is accurate, original, or free of third-party rights.",
          },
        ],
      },
      {
        title: "Third-party services and plugins",
        blocks: [
          {
            kind: 'paragraph',
            text: "Model providers, cloud storage, stock-media services, GitHub, plugins, external links, and ACP agents are independent third parties. Your use of them is governed by their own terms and privacy policies, and you are responsible for your accounts, keys, and usage. Review each plugin's permissions before installing it; plugins run locally under the access you approve.",
          },
        ],
      },
      {
        title: "No warranty and limitation of liability",
        blocks: [
          {
            kind: 'paragraph',
            text: "To the maximum extent permitted by law, Xuemint Studio is provided \"as is\" and \"as available\", without warranties of any kind, express or implied, including merchantability, fitness for a particular purpose, title, and non-infringement. The licensor is not liable for indirect, incidental, special, consequential, or punitive damages, or for loss of data, profits, revenue, or goodwill. The licensor's total aggregate liability is limited to the amount you paid for the software, which is zero for the free license. These terms mirror Sections 8 and 9 of the EULA.",
          },
        ],
      },
      {
        title: "Changes, termination, and contact",
        blocks: [
          {
            kind: 'paragraph',
            text: "The license terminates automatically if you breach the EULA. The app and these terms may be updated; the current version appears on this page with a new \"Last updated\" date. If any provision is unenforceable, the remaining provisions stay in effect, and the EULA's governing-law and general provisions apply. For commercial licensing or permission requests, open an issue in the repository. Contributions are accepted under the Contributor License Agreement (CLA).",
          },
        ],
      },
    ],
    contact: "Open an issue in the Xuemint Studio repository for licensing questions or permission requests.",
  },
};
