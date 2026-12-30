import type { LegalBundle } from './types.js';

export const ptLegal: LegalBundle = {
  privacy: {
    summary:
      "O Xuemint Studio foi criado para manter seu trabalho na sua máquina. Não há conta Xuemint, nuvem Xuemint nem SDK de análise ou publicidade. Esta política explica o que permanece local, quando o aplicativo se conecta a um serviço escolhido por você e quais opções você tem.",
    sections: [
      {
        title: "O que permanece no seu dispositivo",
        blocks: [
          {
            kind: 'paragraph',
            text: "Seus projetos, mídias, áudios, edições, renders, chats, quadros de canvas, histórico de desfazer e espaços de trabalho de motion graphics ficam salvos na pasta de projetos que você escolher. As configurações de provedores e chaves de API ficam no diretório .xuemint dessa pasta; as chaves de API ficam em um arquivo local de segredos legível apenas pela sua conta de usuário. As preferências de aparência, idioma e projetos recentes ficam no armazenamento local do navegador e em cookies.",
          },
          {
            kind: 'paragraph',
            text: "O Xuemint Studio não opera um servidor que receba seus projetos, mídias, prompts ou chaves. Não coletamos telemetria, análise de uso, relatórios de falhas ou identificadores de publicidade, e não vendemos nem alugamos informações pessoais.",
          },
        ],
      },
      {
        title: "Quando os dados saem do seu dispositivo",
        blocks: [
          {
            kind: 'paragraph',
            text: "O Xuemint Studio só se conecta a terceiros quando você usa um recurso que exige isso. Esses serviços recebem dados de acordo com suas próprias políticas de privacidade:",
          },
          {
            kind: 'list',
            items: [
              "Provedores de IA. Ao usar o agente integrado, o chat ou a geração de imagens ou voz, os prompts, o contexto da conversa, os dados relevantes do projeto ou de ferramentas, anexos e mídias geradas necessários para a solicitação são enviados diretamente ao provedor que você configurou (por exemplo, OpenAI, Anthropic ou um endpoint personalizado). Sua chave de API é enviada apenas a esse provedor.",
              "Armazenamento em nuvem e banco de imagens. Se você conectar Google Drive ou Dropbox, ou pesquisar fotos de banco de imagens, o aplicativo contatará esses serviços diretamente usando as credenciais ou o token OAuth que você fornecer. Os arquivos importados são salvos na sua pasta de projetos.",
              "Plugins e catálogo. Navegar pelo catálogo de plugins, abrir detalhes ou readmes e instalar plugins contatam o GitHub ou a fonte de catálogo configurada. Os plugins instalados são executados localmente com as permissões exibidas antes da instalação e podem contatar seus próprios serviços se você conceder esse acesso.",
              "Atualizações. O aplicativo desktop verifica o GitHub Releases em busca de atualizações e baixa os instaladores de lá. O GitHub recebe informações padrão da solicitação, como seu endereço IP e user agent.",
              "Links e navegador integrado. Abrir um site ou link externo o carrega desse terceiro, que pode definir cookies e coletar dados conforme sua própria política.",
              "Agentes ACP. Qualquer agente local configurado pelo Agent Client Protocol é executado como um comando na sua máquina; suas práticas de dados são controladas por esse agente, não pelo Xuemint Studio.",
              "Renderização em nuvem auto-hospedada. Se você implantar os manipuladores opcionais do AWS Lambda ou Google Cloud Run, os pacotes de projeto e renders serão armazenados nos seus próprios buckets de nuvem, não em servidores Xuemint.",
            ],
          },
        ],
      },
      {
        title: "Suas escolhas e direitos",
        blocks: [
          {
            kind: 'paragraph',
            text: "Como seus dados ficam na sua máquina, você os controla diretamente. Você pode editar ou remover chaves e configurações de provedores em Configurações → Provedores, excluir projetos ou suas pastas .xuemint, limpar o armazenamento local e os cookies do aplicativo e desinstalar o aplicativo para remover seus dados locais. As solicitações enviadas a um provedor terceiro são retidas por esse provedor conforme sua política; contate o provedor para exercer direitos sobre essas cópias.",
          },
          {
            kind: 'paragraph',
            text: "Se você estiver em uma região com leis de proteção de dados como o EEE, o Reino Unido ou a Califórnia, não processamos dados pessoais em um servidor Xuemint. Você pode exercer direitos de acesso, exclusão e portabilidade sobre os dados locais diretamente, e sobre os dados do provedor por meio do seu provedor. Não discriminaremos você por exercer esses direitos.",
          },
        ],
      },
      {
        title: "Segurança dos dados",
        blocks: [
          {
            kind: 'paragraph',
            text: "As chaves de API são armazenadas em um arquivo local de segredos com permissões de arquivo somente para o usuário, nunca são gravadas em arquivos de projeto ou registros e nunca são enviadas a lugar algum, exceto ao provedor que você escolheu. Os arquivos de projeto e mídias permanecem sob as permissões de arquivo da pasta de projetos que você escolher. Nenhum método de armazenamento ou transmissão é completamente seguro, portanto proteja o acesso ao seu computador e às suas contas.",
          },
        ],
      },
      {
        title: "Alterações e contato",
        blocks: [
          {
            kind: 'paragraph',
            text: "Podemos atualizar esta política conforme o aplicativo mudar. A versão atualizada aparecerá nesta página e no repositório com uma nova data de \"Última atualização\"; alterações materiais serão destacadas. Dúvidas sobre privacidade podem ser enviadas pelo rastreador de issues do repositório.",
          },
        ],
      },
    ],
    contact: "Abra uma issue no repositório do Xuemint Studio para dúvidas sobre privacidade — nunca inclua chaves de API, tokens, mídias privadas ou outros dados sensíveis.",
  },
  terms: {
    summary:
      "Estes termos explicam as regras de uso do Xuemint Studio. Eles resumem o Contrato de Licença de Usuário Final (EULA) do Xuemint Studio; o arquivo LICENSE é o contrato legal e prevalece se este resumo divergir.",
    sections: [
      {
        title: "Licença de código disponível",
        blocks: [
          {
            kind: 'paragraph',
            text: "O Xuemint Studio é de código disponível sob uma EULA proprietária. Não é software de código aberto. Você pode ler e estudar o código-fonte e instalar e executar o software para uso pessoal, educacional e de avaliação, gratuitamente. Todos os direitos não concedidos expressamente na EULA são reservados.",
          },
        ],
      },
      {
        title: "O que você não pode fazer",
        blocks: [
          {
            kind: 'list',
            items: [
              "Não redistribua, publique, sublicencie, venda ou compartilhe o código-fonte, binários ou obras derivadas, incluindo forks ou envios a repositórios públicos ou privados.",
              "Não use o Xuemint Studio ou seu código para fins comerciais sem permissão prévia por escrito ou licença comercial.",
              "Não use o software ou seu código para criar um produto ou serviço concorrente, nem para treinar ou avaliar modelos de aprendizado de máquina fora do uso pessoal.",
              "Não remova nem oculte avisos de direitos autorais, licença ou atribuição, e não use o nome ou logotipo Xuemint para identificar outro produto ou serviço.",
              "Não contorne controles de licença, segurança ou acesso, e não use o aplicativo para atividades ilegais, infratoras ou prejudiciais.",
            ],
          },
        ],
      },
      {
        title: "Seu conteúdo e saída de IA",
        blocks: [
          {
            kind: 'paragraph',
            text: "Você mantém a propriedade das mídias, áudios, projetos e outros conteúdos que criar ou importar. Você é responsável por ter os direitos e permissões necessários para suas mídias, músicas, vozes, marcas registradas e dados pessoais, e por como usa a saída do aplicativo. Sugestões, edições, imagens e vozes geradas por IA podem ser imprecisas ou semelhantes a materiais gerados para outros; revise e verifique a saída antes de publicar e cumpra os requisitos de divulgação e os termos do provedor aplicáveis a você. O Xuemint Studio não garante que a saída de IA seja precisa, original ou livre de direitos de terceiros.",
          },
        ],
      },
      {
        title: "Serviços e plugins de terceiros",
        blocks: [
          {
            kind: 'paragraph',
            text: "Provedores de modelos, armazenamento em nuvem, serviços de banco de imagens, GitHub, plugins, links externos e agentes ACP são terceiros independentes. Seu uso deles é regido por seus próprios termos e políticas de privacidade, e você é responsável por suas contas, chaves e uso. Revise as permissões de cada plugin antes de instalá-lo; os plugins são executados localmente com o acesso que você aprovar.",
          },
        ],
      },
      {
        title: "Sem garantia e limitação de responsabilidade",
        blocks: [
          {
            kind: 'paragraph',
            text: "Na máxima extensão permitida por lei, o Xuemint Studio é fornecido \"no estado em que se encontra\" e \"conforme disponível\", sem garantias de qualquer tipo, expressas ou implícitas, incluindo comerciabilidade, adequação a um propósito específico, titularidade e não violação. O licenciante não é responsável por danos indiretos, incidentais, especiais, consequenciais ou punitivos, nem por perda de dados, lucros, receita ou reputação. A responsabilidade total do licenciante é limitada ao valor que você pagou pelo software, que é zero para a licença gratuita. Estes termos refletem as Seções 8 e 9 da EULA.",
          },
        ],
      },
      {
        title: "Alterações, rescisão e contato",
        blocks: [
          {
            kind: 'paragraph',
            text: "A licença termina automaticamente se você violar a EULA. O aplicativo e estes termos podem ser atualizados; a versão atual aparece nesta página com uma nova data de \"Última atualização\". Se alguma disposição for inexequível, as demais permanecem em vigor e aplicam-se as disposições de lei aplicável e gerais da EULA. Para licenciamento comercial ou pedidos de permissão, abra uma issue no repositório. Contribuições são aceitas sob o Contrato de Licença de Colaborador (CLA).",
          },
        ],
      },
    ],
    contact: "Abra uma issue no repositório do Xuemint Studio para dúvidas sobre licenciamento ou pedidos de permissão.",
  },
};
