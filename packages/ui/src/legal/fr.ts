import type { LegalBundle } from './types.js';

export const frLegal: LegalBundle = {
  privacy: {
    summary:
      "Xuemint Studio est conçu pour garder votre travail sur votre machine. Il n'y a ni compte Xuemint, ni cloud Xuemint, ni SDK d'analyse ou de publicité. Cette politique explique ce qui reste local, quand l'application se connecte à un service que vous avez choisi et quelles options vous avez.",
    sections: [
      {
        title: "Ce qui reste sur votre appareil",
        blocks: [
          {
            kind: 'paragraph',
            text: "Vos projets, médias, audio, montages, rendus, chats, tableaux canvas, historique d'annulation et espaces de travail motion graphics sont stockés dans le dossier de projets que vous choisissez. Les paramètres des fournisseurs et les clés API sont stockés dans le dossier .xuemint de ce dossier ; les clés API sont conservées dans un fichier local de secrets lisible uniquement par votre compte utilisateur. Les préférences d'apparence, de langue et de projets récents sont stockées dans le stockage local du navigateur et des cookies.",
          },
          {
            kind: 'paragraph',
            text: "Xuemint Studio n'exploite pas de serveur qui recevrait vos projets, médias, invites ou clés. Nous ne collectons pas de télémétrie, d'analytique d'utilisation, de rapports de plantage ni d'identifiants publicitaires, et nous ne vendons ni ne louons d'informations personnelles.",
          },
        ],
      },
      {
        title: "Quand les données quittent votre appareil",
        blocks: [
          {
            kind: 'paragraph',
            text: "Xuemint Studio ne se connecte à des tiers que lorsque vous utilisez une fonction qui l'exige. Ces services reçoivent des données conformément à leurs propres politiques de confidentialité :",
          },
          {
            kind: 'list',
            items: [
              "Fournisseurs d'IA. Lorsque vous utilisez l'agent intégré, le chat ou la génération d'images ou de voix, les invites, le contexte de la conversation, les données pertinentes du projet ou des outils, les pièces jointes et les médias générés nécessaires à la demande sont envoyés directement au fournisseur que vous avez configuré (par exemple OpenAI, Anthropic ou un endpoint personnalisé). Votre clé API n'est envoyée qu'à ce fournisseur.",
              "Stockage cloud et médias banque d'images. Si vous connectez Google Drive ou Dropbox, ou recherchez des photos de banque d'images, l'application contacte directement ces services avec les identifiants ou le jeton OAuth que vous fournissez. Les fichiers importés sont enregistrés dans votre dossier de projets.",
              "Plugins et catalogue. La navigation dans le catalogue de plugins, l'ouverture des détails ou des readmes et l'installation de plugins contactent GitHub ou la source de catalogue configurée. Les plugins installés s'exécutent localement selon les autorisations affichées avant l'installation et peuvent contacter leurs propres services si vous accordez cet accès.",
              "Mises à jour. L'application de bureau vérifie GitHub Releases pour les mises à jour et télécharge les installateurs depuis cet endroit. GitHub reçoit les informations standard de la requête, comme votre adresse IP et votre user agent.",
              "Liens et navigateur intégré. L'ouverture d'un site Web ou d'un lien externe le charge depuis ce tiers, qui peut déposer des cookies et collecter des données selon sa propre politique.",
              "Agents ACP. Tout agent local configuré via Agent Client Protocol s'exécute comme une commande sur votre machine ; ses pratiques de données sont contrôlées par cet agent, pas par Xuemint Studio.",
              "Rendu cloud auto-hébergé. Si vous déployez les gestionnaires optionnels AWS Lambda ou Google Cloud Run, les bundles de projet et les rendus sont stockés dans vos propres buckets cloud, et non sur des serveurs Xuemint.",
            ],
          },
        ],
      },
      {
        title: "Vos choix et droits",
        blocks: [
          {
            kind: 'paragraph',
            text: "Comme vos données vivent sur votre machine, vous les contrôlez directement. Vous pouvez modifier ou supprimer les clés et paramètres des fournisseurs dans Paramètres → Fournisseurs, supprimer des projets ou leurs dossiers .xuemint, effacer le stockage local et les cookies de l'application, et désinstaller l'application pour supprimer ses données locales. Les demandes envoyées à un fournisseur tiers sont conservées par ce fournisseur selon sa politique ; contactez le fournisseur pour exercer vos droits sur ces copies.",
          },
          {
            kind: 'paragraph',
            text: "Si vous vous trouvez dans une région soumise à des lois de protection des données comme l'EEE, le Royaume-Uni ou la Californie, nous ne traitons pas de données personnelles sur un serveur Xuemint. Vous pouvez exercer vos droits d'accès, de suppression et de portabilité sur les données locales directement, et sur les données du fournisseur via votre fournisseur. Nous ne vous discriminerons pas pour l'exercice de ces droits.",
          },
        ],
      },
      {
        title: "Sécurité des données",
        blocks: [
          {
            kind: 'paragraph',
            text: "Les clés API sont stockées dans un fichier local de secrets avec des autorisations de fichier réservées à l'utilisateur, ne sont jamais écrites dans les fichiers de projet ou les journaux et ne sont jamais envoyées ailleurs qu'au fournisseur que vous avez choisi. Les fichiers de projet et médias restent soumis aux autorisations de fichier du dossier de projets que vous choisissez. Aucune méthode de stockage ou de transmission n'est totalement sûre ; protégez l'accès à votre ordinateur et à vos comptes.",
          },
        ],
      },
      {
        title: "Modifications et contact",
        blocks: [
          {
            kind: 'paragraph',
            text: "Nous pouvons mettre à jour cette politique à mesure que l'application évolue. La version mise à jour apparaîtra sur cette page et dans le dépôt avec une nouvelle date de « Dernière mise à jour » ; les changements importants seront mis en évidence. Les questions de confidentialité peuvent être posées via le suivi des issues du dépôt.",
          },
        ],
      },
    ],
    contact: "Ouvrez une issue dans le dépôt Xuemint Studio pour toute question de confidentialité — n'incluez jamais de clés API, de jetons, de médias privés ou d'autres données sensibles.",
  },
  terms: {
    summary:
      "Ces conditions expliquent les règles d'utilisation de Xuemint Studio. Elles résument le Contrat de licence utilisateur final (EULA) de Xuemint Studio ; le fichier LICENSE est l'accord juridique et prévaut en cas de divergence avec ce résumé.",
    sections: [
      {
        title: "Licence à code disponible",
        blocks: [
          {
            kind: 'paragraph',
            text: "Xuemint Studio est à code disponible sous une EULA propriétaire. Ce n'est pas un logiciel libre. Vous pouvez lire et étudier le code source et installer et exécuter le logiciel pour un usage personnel, éducatif et d'évaluation, gratuitement. Tous les droits non expressément accordés dans l'EULA sont réservés.",
          },
        ],
      },
      {
        title: "Ce que vous ne devez pas faire",
        blocks: [
          {
            kind: 'list',
            items: [
              "Ne redistribuez, ne publiez, ne sous-licenciez, ne vendez et ne partagez pas le code source, les binaires ou les œuvres dérivées, y compris les forks ou les téléversements vers des dépôts publics ou privés.",
              "N'utilisez pas Xuemint Studio ni son code à des fins commerciales sans autorisation écrite préalable ou licence commerciale.",
              "N'utilisez pas le logiciel ou son code pour créer un produit ou service concurrent, ni pour entraîner ou évaluer des modèles d'apprentissage automatique en dehors d'un usage personnel.",
              "Ne supprimez ni ne masquez les mentions de droits d'auteur, de licence ou d'attribution, et n'utilisez pas le nom ou le logo Xuemint pour identifier un autre produit ou service.",
              "Ne contournez pas les contrôles de licence, de sécurité ou d'accès, et n'utilisez pas l'application pour des activités illégales, contrefaisantes ou nuisibles.",
            ],
          },
        ],
      },
      {
        title: "Votre contenu et les sorties de l'IA",
        blocks: [
          {
            kind: 'paragraph',
            text: "Vous conservez la propriété des médias, de l'audio, des projets et des autres contenus que vous créez ou importez. Vous êtes responsable de disposer des droits et autorisations nécessaires pour vos médias, musiques, voix, marques et données personnelles, et de la manière dont vous utilisez les sorties de l'application. Les suggestions, montages, images et voix générés par IA peuvent être inexacts ou similaires à des contenus générés pour d'autres ; vérifiez les sorties avant publication et respectez les obligations de divulgation et les conditions du fournisseur qui s'appliquent à vous. Xuemint Studio ne garantit pas que les sorties de l'IA soient exactes, originales ou exemptes de droits de tiers.",
          },
        ],
      },
      {
        title: "Services et plugins tiers",
        blocks: [
          {
            kind: 'paragraph',
            text: "Les fournisseurs de modèles, le stockage cloud, les services de banque d'images, GitHub, les plugins, les liens externes et les agents ACP sont des tiers indépendants. Leur utilisation est régie par leurs propres conditions et politiques de confidentialité, et vous êtes responsable de vos comptes, clés et usages. Vérifiez les autorisations de chaque plugin avant de l'installer ; les plugins s'exécutent localement avec l'accès que vous approuvez.",
          },
        ],
      },
      {
        title: "Absence de garantie et limitation de responsabilité",
        blocks: [
          {
            kind: 'paragraph',
            text: "Dans la mesure maximale permise par la loi, Xuemint Studio est fourni « en l'état » et « tel que disponible », sans garantie d'aucune sorte, expresse ou implicite, y compris de qualité marchande, d'adéquation à un usage particulier, de titre et d'absence de contrefaçon. Le concédant n'est pas responsable des dommages indirects, accessoires, spéciaux, consécutifs ou punitifs, ni des pertes de données, de bénéfices, de revenus ou de réputation. La responsabilité totale du concédant est limitée au montant que vous avez payé pour le logiciel, soit zéro pour la licence gratuite. Ces conditions reflètent les sections 8 et 9 de l'EULA.",
          },
        ],
      },
      {
        title: "Modifications, résiliation et contact",
        blocks: [
          {
            kind: 'paragraph',
            text: "La licence prend fin automatiquement si vous violez l'EULA. L'application et ces conditions peuvent être mises à jour ; la version actuelle apparaît sur cette page avec une nouvelle date de « Dernière mise à jour ». Si une disposition est inapplicable, les autres restent en vigueur et les dispositions de droit applicable et générales de l'EULA s'appliquent. Pour un licenciement commercial ou une demande d'autorisation, ouvrez une issue dans le dépôt. Les contributions sont acceptées sous le Contrat de licence de contributeur (CLA).",
          },
        ],
      },
    ],
    contact: "Ouvrez une issue dans le dépôt Xuemint Studio pour les questions de licence ou les demandes d'autorisation.",
  },
};
