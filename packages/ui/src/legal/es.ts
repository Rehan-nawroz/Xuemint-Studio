import type { LegalBundle } from './types.js';

export const esLegal: LegalBundle = {
  privacy: {
    summary:
      "Xuemint Studio está diseñado para mantener tu trabajo en tu equipo. No hay cuenta de Xuemint, ni nube de Xuemint, ni SDK de analítica o publicidad. Esta política explica qué permanece local, cuándo la aplicación se conecta a un servicio que elijas y qué opciones tienes.",
    sections: [
      {
        title: "Qué permanece en tu dispositivo",
        blocks: [
          {
            kind: 'paragraph',
            text: "Tus proyectos, material audiovisual, audio, ediciones, renders, chats, tableros de lienzo, historial de deshacer y espacios de trabajo de motion graphics se guardan en la carpeta de proyectos que elijas. La configuración de proveedores y las claves API se guardan en el directorio .xuemint de esa carpeta; las claves API se guardan en un archivo local de secretos legible solo por tu cuenta de usuario. Las preferencias de apariencia, idioma y proyectos recientes se guardan en el almacenamiento local del navegador y cookies.",
          },
          {
            kind: 'paragraph',
            text: "Xuemint Studio no opera un servidor que reciba tus proyectos, medios, indicaciones ni claves. No recopilamos telemetría, analítica de uso, informes de fallos ni identificadores publicitarios, y no vendemos ni alquilamos información personal.",
          },
        ],
      },
      {
        title: "Cuándo salen datos de tu dispositivo",
        blocks: [
          {
            kind: 'paragraph',
            text: "Xuemint Studio solo se conecta a terceros cuando usas una función que lo requiere. Esos servicios reciben datos conforme a sus propias políticas de privacidad:",
          },
          {
            kind: 'list',
            items: [
              "Proveedores de IA. Cuando usas el agente integrado, el chat o la generación de imágenes o voz, las indicaciones, el contexto de la conversación, los datos relevantes del proyecto o de herramientas, los archivos adjuntos y los medios generados necesarios para la solicitud se envían directamente al proveedor que configuraste (por ejemplo, OpenAI, Anthropic o un endpoint personalizado). Tu clave API solo se envía a ese proveedor.",
              "Almacenamiento en la nube y material de archivo. Si conectas Google Drive o Dropbox, o buscas fotos de archivo, la aplicación contacta directamente a esos servicios usando las credenciales o el token OAuth que proporcionas. Los archivos importados se guardan en tu carpeta de proyectos.",
              "Plugins y catálogo. Navegar por el catálogo de plugins, abrir detalles o readmes e instalar plugins contacta con GitHub o la fuente de catálogo configurada. Los plugins instalados se ejecutan localmente con los permisos mostrados antes de la instalación y pueden contactar con sus propios servicios si concedes ese acceso.",
              "Actualizaciones. La aplicación de escritorio comprueba GitHub Releases en busca de actualizaciones y descarga los instaladores desde allí. GitHub recibe información estándar de la solicitud, como tu dirección IP y user agent.",
              "Enlaces y navegador integrado. Abrir un sitio web o enlace externo lo carga desde ese tercero, que puede establecer cookies y recopilar datos según su propia política.",
              "Agentes ACP. Cualquier agente local que configures mediante Agent Client Protocol se ejecuta como un comando en tu equipo; sus prácticas de datos las controla ese agente, no Xuemint Studio.",
              "Render en la nube autoalojado. Si despliegas los controladores opcionales de AWS Lambda o Google Cloud Run, los paquetes de proyecto y los renders se almacenan en tus propios buckets de nube, no en servidores de Xuemint.",
            ],
          },
        ],
      },
      {
        title: "Tus opciones y derechos",
        blocks: [
          {
            kind: 'paragraph',
            text: "Como tus datos viven en tu equipo, los controlas directamente. Puedes editar o eliminar claves y ajustes de proveedores en Ajustes → Proveedores, eliminar proyectos o sus carpetas .xuemint, borrar el almacenamiento local y las cookies de la aplicación y desinstalarla para eliminar sus datos locales. Las solicitudes enviadas a un proveedor externo las conserva ese proveedor según su política; contacta con el proveedor para ejercer derechos sobre esas copias.",
          },
          {
            kind: 'paragraph',
            text: "Si te encuentras en una región con leyes de protección de datos como el EEE, el Reino Unido o California, no procesamos datos personales en un servidor de Xuemint. Puedes ejercer derechos de acceso, eliminación y portabilidad sobre los datos locales directamente, y sobre los datos del proveedor a través de tu proveedor. No te discriminaremos por ejercer estos derechos.",
          },
        ],
      },
      {
        title: "Seguridad de los datos",
        blocks: [
          {
            kind: 'paragraph',
            text: "Las claves API se guardan en un archivo local de secretos con permisos de archivo solo para el usuario, nunca se escriben en archivos de proyecto ni registros y nunca se envían a ningún lugar excepto al proveedor que elegiste. Los archivos de proyecto y medios conservan los permisos de archivo de la carpeta de proyectos que elijas. Ningún método de almacenamiento o transmisión es completamente seguro, así que protege el acceso a tu equipo y cuentas.",
          },
        ],
      },
      {
        title: "Cambios y contacto",
        blocks: [
          {
            kind: 'paragraph',
            text: "Podemos actualizar esta política a medida que cambia la aplicación. La versión actualizada aparecerá en esta página y en el repositorio con una nueva fecha de \"Última actualización\"; los cambios importantes se destacarán. Las preguntas sobre privacidad pueden plantearse mediante el rastreador de issues del repositorio.",
          },
        ],
      },
    ],
    contact: "Abre un issue en el repositorio de Xuemint Studio para preguntas de privacidad; nunca incluyas claves API, tokens, material privado u otros datos sensibles.",
  },
  terms: {
    summary:
      "Estos términos explican las reglas para usar Xuemint Studio. Resumen el Acuerdo de Licencia de Usuario Final (EULA) de Xuemint Studio; el archivo LICENSE es el acuerdo legal y prevalece si este resumen difiere.",
    sections: [
      {
        title: "Licencia de código disponible",
        blocks: [
          {
            kind: 'paragraph',
            text: "Xuemint Studio es de código disponible bajo una EULA propietaria. No es software de código abierto. Puedes leer y estudiar el código fuente e instalar y ejecutar el software para uso personal, educativo y de evaluación, de forma gratuita. Todos los derechos no concedidos expresamente en la EULA quedan reservados.",
          },
        ],
      },
      {
        title: "Lo que no puedes hacer",
        blocks: [
          {
            kind: 'list',
            items: [
              "No redistribuyas, publiques, sublicencies, vendas ni compartas el código fuente, los binarios ni obras derivadas, incluidas bifurcaciones o cargas a repositorios públicos o privados.",
              "No uses Xuemint Studio ni su código con fines comerciales sin permiso previo por escrito o una licencia comercial.",
              "No uses el software ni su código para crear un producto o servicio competidor, ni para entrenar o evaluar modelos de aprendizaje automático fuera del uso personal.",
              "No elimines ni ocultes avisos de derechos de autor, licencia o atribución, ni uses el nombre o logotipo de Xuemint para identificar otro producto o servicio.",
              "No eludas controles de licencia, seguridad o acceso, y no uses la aplicación para actividades ilegales, infractoras o dañinas.",
            ],
          },
        ],
      },
      {
        title: "Tu contenido y la salida de IA",
        blocks: [
          {
            kind: 'paragraph',
            text: "Conservas la propiedad del material audiovisual, audio, proyectos y otros contenidos que crees o importes. Eres responsable de tener los derechos y permisos necesarios para tus medios, música, voces, marcas y datos personales, y de cómo usas la salida de la aplicación. Las sugerencias, ediciones, imágenes y voces generadas por IA pueden ser inexactas o similares a material generado para otros; revisa y verifica la salida antes de publicarla y cumple los requisitos de divulgación y los términos del proveedor que te apliquen. Xuemint Studio no garantiza que la salida de IA sea exacta, original o libre de derechos de terceros.",
          },
        ],
      },
      {
        title: "Servicios y plugins de terceros",
        blocks: [
          {
            kind: 'paragraph',
            text: "Los proveedores de modelos, almacenamiento en la nube, servicios de material de archivo, GitHub, plugins, enlaces externos y agentes ACP son terceros independientes. Su uso se rige por sus propios términos y políticas de privacidad, y tú eres responsable de tus cuentas, claves y uso. Revisa los permisos de cada plugin antes de instalarlo; los plugins se ejecutan localmente con el acceso que apruebes.",
          },
        ],
      },
      {
        title: "Sin garantía y limitación de responsabilidad",
        blocks: [
          {
            kind: 'paragraph',
            text: "En la medida máxima permitida por la ley, Xuemint Studio se proporciona \"tal cual\" y \"según disponibilidad\", sin garantías de ningún tipo, expresas o implícitas, incluidas comerciabilidad, idoneidad para un fin particular, titularidad y no infracción. El licenciante no responde por daños indirectos, incidentales, especiales, consecuentes o punitivos, ni por pérdida de datos, beneficios, ingresos o buena voluntad. La responsabilidad total del licenciante se limita a la cantidad que pagaste por el software, que es cero para la licencia gratuita. Estos términos reflejan las Secciones 8 y 9 de la EULA.",
          },
        ],
      },
      {
        title: "Cambios, terminación y contacto",
        blocks: [
          {
            kind: 'paragraph',
            text: "La licencia termina automáticamente si incumples la EULA. La aplicación y estos términos pueden actualizarse; la versión actual aparece en esta página con una nueva fecha de \"Última actualización\". Si alguna disposición es inaplicable, el resto sigue vigente y se aplican las disposiciones de ley aplicable y generales de la EULA. Para licencias comerciales o solicitudes de permiso, abre un issue en el repositorio. Las contribuciones se aceptan bajo el Acuerdo de Licencia de Colaborador (CLA).",
          },
        ],
      },
    ],
    contact: "Abre un issue en el repositorio de Xuemint Studio para preguntas sobre licencias o solicitudes de permiso.",
  },
};
