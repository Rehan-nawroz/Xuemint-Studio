import type { LegalBundle } from './types.js';

export const deLegal: LegalBundle = {
  privacy: {
    summary:
      "Xuemint Studio wurde entwickelt, damit Ihre Arbeit auf Ihrem Rechner bleibt. Es gibt kein Xuemint-Konto, keine Xuemint-Cloud und kein Analyse- oder Werbe-SDK. Diese Richtlinie erklärt, was lokal bleibt, wann die App sich mit einem von Ihnen gewählten Dienst verbindet und welche Wahlmöglichkeiten Sie haben.",
    sections: [
      {
        title: "Was auf Ihrem Gerät bleibt",
        blocks: [
          {
            kind: 'paragraph',
            text: "Ihre Projekte, Medien, Audioinhalte, Schnitte, Renderings, Chats, Canvas-Boards, Rückgängig-Historie und Motion-Workspaces werden im von Ihnen gewählten Projektordner gespeichert. Anbieter-Einstellungen und API-Schlüssel werden im Verzeichnis .xuemint dieses Ordners gespeichert; API-Schlüssel liegen in einer lokalen Geheimnisdatei, die nur Ihr Benutzerkonto lesen kann. Einstellungen für Darstellung, Sprache und letzte Projekte werden im lokalen Browserspeicher und in Cookies gespeichert.",
          },
          {
            kind: 'paragraph',
            text: "Xuemint Studio betreibt keinen Server, der Ihre Projekte, Medien, Prompts oder Schlüssel empfängt. Wir erfassen keine Telemetrie, Nutzungsanalysen, Absturzberichte oder Werbe-IDs und verkaufen oder vermieten keine personenbezogenen Daten.",
          },
        ],
      },
      {
        title: "Wann Daten Ihr Gerät verlassen",
        blocks: [
          {
            kind: 'paragraph',
            text: "Xuemint Studio verbindet sich nur dann mit Dritten, wenn Sie eine Funktion nutzen, die dies erfordert. Diese Dienste erhalten Daten gemäß ihren eigenen Datenschutzrichtlinien:",
          },
          {
            kind: 'list',
            items: [
              "KI-Anbieter. Wenn Sie den integrierten Agenten, den Chat oder die Bild- oder Sprachgenerierung verwenden, werden Prompts, Gesprächskontext, relevante Projekt- oder Werkzeugdaten, Anhänge und die für die Anfrage benötigten erzeugten Medien direkt an den von Ihnen konfigurierten Anbieter gesendet (z. B. OpenAI, Anthropic oder einen benutzerdefinierten Endpunkt). Ihr API-Schlüssel wird nur an diesen Anbieter gesendet.",
              "Cloud-Speicher und Stock-Medien. Wenn Sie Google Drive oder Dropbox verbinden oder Stockfotos suchen, kontaktiert die App diese Dienste direkt mit den von Ihnen bereitgestellten Zugangsdaten oder dem OAuth-Token. Importierte Dateien werden in Ihrem Projektordner gespeichert.",
              "Plugins und Katalog. Das Durchsuchen des Plugin-Katalogs, das Öffnen von Plugin-Details oder Readmes und das Installieren von Plugins kontaktieren GitHub oder die konfigurierte Katalogquelle. Installierte Plugins laufen lokal mit den vor der Installation angezeigten Berechtigungen und können eigene Dienste kontaktieren, wenn Sie diesen Zugriff gewähren.",
              "Updates. Die Desktop-App prüft GitHub Releases auf Updates und lädt Installationsprogramme von dort herunter. GitHub erhält übliche Anfrageinformationen wie Ihre IP-Adresse und Ihren User-Agent.",
              "Links und integrierter Browser. Das Öffnen einer Website oder eines externen Links lädt diese von dem Drittanbieter, der Cookies setzen und Daten nach seiner eigenen Richtlinie erfassen kann.",
              "ACP-Agenten. Jeder lokale Agent, den Sie über das Agent Client Protocol konfigurieren, läuft als Befehl auf Ihrem Rechner; seine Datenpraktiken werden von diesem Agenten kontrolliert, nicht von Xuemint Studio.",
              "Selbst gehostetes Cloud-Rendering. Wenn Sie die optionalen AWS-Lambda- oder Google-Cloud-Run-Render-Handler bereitstellen, werden Projekt-Bundles und Renderings in Ihren eigenen Cloud-Buckets gespeichert, nicht auf Xuemint-Servern.",
            ],
          },
        ],
      },
      {
        title: "Ihre Wahlmöglichkeiten und Rechte",
        blocks: [
          {
            kind: 'paragraph',
            text: "Da Ihre Daten auf Ihrem Rechner liegen, kontrollieren Sie sie direkt. Sie können Anbieterschlüssel und -einstellungen unter Einstellungen → Anbieter bearbeiten oder entfernen, Projekte oder deren .xuemint-Ordner löschen, den lokalen Speicher und die Cookies der App leeren und die App deinstallieren, um ihre lokalen Daten zu entfernen. Anfragen an einen Drittanbieter werden von diesem gemäß seiner Richtlinie aufbewahrt; wenden Sie sich für Rechte an diesen Kopien an den Anbieter.",
          },
          {
            kind: 'paragraph',
            text: "Wenn Sie sich in einer Region mit Datenschutzgesetzen wie dem EWR, dem Vereinigten Königreich oder Kalifornien befinden, verarbeiten wir keine personenbezogenen Daten auf einem Xuemint-Server. Sie können Auskunfts-, Lösch- und Übertragbarkeitsrechte für lokale Daten direkt und für Anbieterdaten über Ihren Anbieter ausüben. Wir benachteiligen Sie nicht wegen der Ausübung dieser Rechte.",
          },
        ],
      },
      {
        title: "Datensicherheit",
        blocks: [
          {
            kind: 'paragraph',
            text: "API-Schlüssel werden in einer lokalen Geheimnisdatei mit benutzerbeschränkten Dateiberechtigungen gespeichert, niemals in Projektdateien oder Protokolle geschrieben und niemals an einen anderen Ort als den von Ihnen gewählten Anbieter gesendet. Projektdateien und Medien unterliegen den Dateiberechtigungen des von Ihnen gewählten Projektordners. Keine Speicher- oder Übertragungsmethode ist vollkommen sicher; schützen Sie daher den Zugang zu Ihrem Rechner und Ihren Konten.",
          },
        ],
      },
      {
        title: "Änderungen und Kontakt",
        blocks: [
          {
            kind: 'paragraph',
            text: "Wir können diese Richtlinie aktualisieren, wenn sich die App weiterentwickelt. Die aktualisierte Fassung erscheint auf dieser Seite und im Repository mit einem neuen Datum unter „Zuletzt aktualisiert“; wesentliche Änderungen werden hervorgehoben. Datenschutzfragen können über den Issue-Tracker des Repositorys gestellt werden.",
          },
        ],
      },
    ],
    contact: "Öffnen Sie ein Issue im Xuemint-Studio-Repository für Datenschutzfragen – geben Sie niemals API-Schlüssel, Tokens, private Medien oder andere sensible Daten an.",
  },
  terms: {
    summary:
      "Diese Bedingungen erklären die Regeln für die Nutzung von Xuemint Studio. Sie fassen die Endbenutzer-Lizenzvereinbarung (EULA) von Xuemint Studio zusammen; die Datei LICENSE ist die rechtliche Vereinbarung und hat Vorrang, wenn diese Zusammenfassung abweicht.",
    sections: [
      {
        title: "Lizenz mit verfügbarem Quellcode",
        blocks: [
          {
            kind: 'paragraph',
            text: "Xuemint Studio ist mit verfügbarem Quellcode unter einer proprietären EULA erhältlich. Es ist keine Open-Source-Software. Sie dürfen den Quellcode lesen und studieren sowie die Software für persönliche, bildungsbezogene und evaluierende Zwecke kostenlos installieren und ausführen. Alle Rechte, die nicht ausdrücklich in der EULA gewährt werden, sind vorbehalten.",
          },
        ],
      },
      {
        title: "Was Sie nicht tun dürfen",
        blocks: [
          {
            kind: 'list',
            items: [
              "Verbreiten, veröffentlichen, unterlizenzieren, verkaufen oder teilen Sie weder den Quellcode noch Binärdateien oder abgeleitete Werke, einschließlich Forks oder Uploads in öffentliche oder private Repositorys.",
              "Nutzen Sie Xuemint Studio oder den Code ohne vorherige schriftliche Genehmigung oder kommerzielle Lizenz nicht für kommerzielle Zwecke.",
              "Nutzen Sie die Software oder den Code nicht, um ein konkurrierendes Produkt oder einen konkurrierenden Dienst zu erstellen oder Machine-Learning-Modelle außerhalb der persönlichen Nutzung zu trainieren oder zu bewerten.",
              "Entfernen oder verdecken Sie keine Urheberrechts-, Lizenz- oder Namensnennungshinweise und verwenden Sie den Namen oder das Logo von Xuemint nicht zur Kennzeichnung anderer Produkte oder Dienste.",
              "Umgehen Sie keine Lizenz-, Sicherheits- oder Zugriffskontrollen und nutzen Sie die App nicht für rechtswidrige, rechtsverletzende oder schädliche Aktivitäten.",
            ],
          },
        ],
      },
      {
        title: "Ihre Inhalte und KI-Ausgaben",
        blocks: [
          {
            kind: 'paragraph',
            text: "Sie behalten das Eigentum an den Medien, Audioinhalten, Projekten und anderen Inhalten, die Sie erstellen oder importieren. Sie sind dafür verantwortlich, die erforderlichen Rechte und Berechtigungen für Ihre Medien, Musik, Stimmen, Marken und personenbezogenen Daten zu haben, und für die Art, wie Sie die Ausgaben der App nutzen. KI-generierte Vorschläge, Schnitte, Bilder und Stimmen können ungenau oder ähnlich zu für andere erzeugtem Material sein; prüfen und verifizieren Sie Ausgaben vor der Veröffentlichung und befolgen Sie geltende Offenlegungspflichten und Anbieterbedingungen. Xuemint Studio garantiert nicht, dass KI-Ausgaben korrekt, originell oder frei von Rechten Dritter sind.",
          },
        ],
      },
      {
        title: "Dienste und Plugins von Drittanbietern",
        blocks: [
          {
            kind: 'paragraph',
            text: "Modellanbieter, Cloud-Speicher, Stock-Medien-Dienste, GitHub, Plugins, externe Links und ACP-Agenten sind unabhängige Dritte. Ihre Nutzung unterliegt deren eigenen Bedingungen und Datenschutzrichtlinien, und Sie sind für Ihre Konten, Schlüssel und Nutzung verantwortlich. Prüfen Sie die Berechtigungen jedes Plugins vor der Installation; Plugins laufen lokal mit dem von Ihnen genehmigten Zugriff.",
          },
        ],
      },
      {
        title: "Keine Gewährleistung und Haftungsbeschränkung",
        blocks: [
          {
            kind: 'paragraph',
            text: "Soweit gesetzlich zulässig, wird Xuemint Studio „wie besehen“ und „wie verfügbar“ ohne jegliche ausdrückliche oder stillschweigende Gewährleistung bereitgestellt, einschließlich Marktgängigkeit, Eignung für einen bestimmten Zweck, Rechtsmängelfreiheit und Nichtverletzung. Der Lizenzgeber haftet nicht für indirekte, zufällige, besondere, Folge- oder Strafschäden oder für Daten-, Gewinn-, Umsatz- oder Reputationsverluste. Die Gesamthaftung des Lizenzgebers ist auf den Betrag begrenzt, den Sie für die Software gezahlt haben, der bei der kostenlosen Lizenz null beträgt. Diese Bedingungen entsprechen den Abschnitten 8 und 9 der EULA.",
          },
        ],
      },
      {
        title: "Änderungen, Kündigung und Kontakt",
        blocks: [
          {
            kind: 'paragraph',
            text: "Die Lizenz endet automatisch, wenn Sie gegen die EULA verstoßen. Die App und diese Bedingungen können aktualisiert werden; die aktuelle Fassung erscheint auf dieser Seite mit einem neuen Datum unter „Zuletzt aktualisiert“. Ist eine Bestimmung undurchsetzbar, bleiben die übrigen Bestimmungen wirksam, und die anwendbaren Rechts- und allgemeinen Bestimmungen der EULA gelten. Für kommerzielle Lizenzen oder Genehmigungsanfragen öffnen Sie ein Issue im Repository. Beiträge werden unter der Contributor License Agreement (CLA) angenommen.",
          },
        ],
      },
    ],
    contact: "Öffnen Sie ein Issue im Xuemint-Studio-Repository für Lizenzfragen oder Genehmigungsanfragen.",
  },
};
