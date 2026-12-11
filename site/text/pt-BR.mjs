/** Every word of the Brazilian Portuguese page: the same shape as tr.mjs, which is the original. */
export default {
  lang: 'pt-BR',
  name: 'Português (Brasil)',
  locale: 'pt_BR',
  meta: {
    title: 'Yakala: programa gratuito para baixar vídeos no Windows',
    description:
      'Cole um link e salve o vídeo no seu PC na qualidade original. Funciona no YouTube, Instagram, X, TikTok e em muitos outros sites. Sem anúncios, sem conta.',
    ogTitle: 'Yakala: viu um vídeo? É só pegar',
    ogDescription: 'Programa gratuito e de código aberto para baixar vídeos no Windows. Use um link, um botão no navegador ou o seu app de IA.',
    ogAlt: 'A janela do Yakala com vídeos de exemplo sendo baixados na qualidade original',
    card: 'Programa gratuito e de código aberto para baixar vídeos no Windows'
  },
  skip: 'Pular para o conteúdo',
  nav: { label: 'Página', demo: 'Demo ao vivo', ai: 'Apps de IA', safe: 'É seguro?', source: 'GitHub', languages: 'Idioma' },
  hero: {
    line1: 'Viu um vídeo?',
    line2: 'É só pegar',
    lead: 'Cole um link ou clique em Baixar ao lado de um vídeo no navegador. O Yakala (“pega!” em turco) salva o vídeo no seu PC com Windows, na qualidade original que o site oferece.',
    facts: ['Gratuito', 'Sem anúncios', 'Sem conta', 'Código aberto'],
    demo: 'Experimente sem instalar'
  },
  get: {
    title: 'Yakala {version}',
    system: 'Windows 10 e 11, 64 bits',
    size: '{size} MB',
    from: 'Do GitHub',
    button: 'Baixar',
    started: 'O seu navegador está baixando o arquivo. Quando terminar:',
    steps: [
      'Se o navegador avisar que o arquivo não costuma ser baixado, mantenha o arquivo. No Chrome, clique em **Baixar o arquivo suspeito**. No Edge, abra o menu **…** ao lado do arquivo e escolha **Manter**, depois clique em **Mostrar mais** e em **Manter mesmo assim**.',
      'Abra o arquivo. Na janela “O Windows protegeu o computador”, clique primeiro em **Mais informações** e depois em **Executar assim mesmo**.',
      'O instalador não pergunta mais nada, termina sozinho e abre o Yakala.'
    ],
    why: 'Por que aparece um aviso?',
    elsewhere: 'O Yakala é um programa para Windows. Mande o link desta página para você mesmo e abra no seu PC.',
    send: 'Enviar o link',
    copied: 'Link copiado',
    anyway: 'Baixar o arquivo mesmo assim'
  },
  window: {
    alt: 'A janela principal do Yakala com uma lista de downloads de exemplo: um está em andamento, um está sendo juntado, um está pausado e os outros terminaram',
    caption: 'A janela real do Yakala, com vídeos de exemplo.',
    try: 'Experimente aqui',
    frame: 'Demo ao vivo do Yakala'
  },
  ways: {
    title: 'Três jeitos de pegar um vídeo',
    paste: {
      title: 'Cole um link',
      text: 'Copie um link e pressione **Ctrl+V** no Yakala. A qualidade que você prefere já vem selecionada, e o Enter começa o download. Você vê a resolução, o tipo de arquivo e o tamanho antes de começar.',
      alt: 'Vídeo curto: um link é colado, a qualidade “Mais compatível” é escolhida, o download roda e termina',
      note: 'O download foi acelerado neste vídeo.',
      stop: 'Parar o vídeo',
      play: 'Reproduzir o vídeo'
    },
    browser: {
      title: 'Clique em Baixar no navegador',
      text: 'A extensão coloca um botão **Baixar** ao lado do vídeo. Você escolhe a qualidade sem sair da página. Dá para arrastar o botão para onde você quiser.',
      note: 'A extensão vem com o Yakala, não de uma loja. Você a instala uma vez, em poucos passos que o Yakala mostra. Ela funciona no Chrome, Edge, Brave, Opera e Vivaldi. A versão para Firefox chega em breve.',
      alt: 'O botão Baixar sobre um vídeo em uma página da web, com a lista de qualidades aberta'
    }
  },
  ai: {
    title: 'Peça ao seu app de IA para baixar',
    lead: 'O Yakala pode se conectar ao app de IA do seu computador. Clique uma vez em **Conectar** no Yakala e depois é só pedir um vídeo no chat.',
    you: 'Você',
    app: 'Seu app de IA',
    ask: 'Baixe este vídeo com o Yakala em D:\\Vídeos: youtube.com/watch?v=…',
    row: { title: 'Velejando pelo Egeu, primeiro dia', meta: ['YouTube', '1080p60', 'H.264 · AAC', 'MP4'], lossless: 'Sem perdas', done: 'Concluído · 742 MB' },
    answer: 'Pronto. O arquivo está aqui:',
    path: 'D:\\Vídeos\\Velejando pelo Egeu, primeiro dia.mp4',
    points: [
      ['Ele sabe onde o arquivo está.', 'O seu app recebe o caminho completo e pode usar o arquivo no próximo passo.'],
      ['Ele recebe a versão mais compatível.', 'A menos que você peça outra qualidade, vem um MP4 com H.264 e AAC.'],
      ['Ele tem limites claros.', 'Por aqui só são salvos arquivos de vídeo, áudio, imagem e legenda. Nada de programas, e nada é gravado na pasta de onde o Windows inicia programas.']
    ],
    appsTitle: 'Conectados com um clique',
    apps: ['Claude Code', 'Claude Desktop', 'ChatGPT para desktop e Codex', 'Cursor', 'VS Code (GitHub Copilot)', 'Gemini CLI', 'GitHub Copilot CLI', 'LM Studio', 'Windsurf / Devin'],
    appsNote: 'Para outros apps que podem adicionar servidores MCP, o Yakala mostra configurações prontas para colar. O app precisa estar instalado no seu computador, porque as versões web não podem iniciar programas nele.',
    developers: 'Para desenvolvedores: o Yakala vem com um servidor MCP local. Ele tem três ferramentas: **download**, **info** e **status**. [Detalhes no README, em inglês]({repo}/blob/main/README.en.md#ai-apps-mcp).'
  },
  quality: {
    title: 'O que quer dizer sem perdas?',
    text: 'Os sites costumam guardar um vídeo em duas partes, imagem e som. O Yakala baixa as duas como estão e junta tudo em um só arquivo. A imagem nunca é comprimida de novo.',
    stages: [
      ['Baixando vídeo (1/2)', 'AV1 · 4K60'],
      ['Baixando áudio (2/2)', 'Opus'],
      ['Juntando (sem perdas)', 'MKV']
    ],
    options: [
      { name: 'Melhor', chips: ['4K', 'AV1', 'MKV'], text: 'A resolução mais alta que o site tem. Para arquivar e para assistir no computador.' },
      {
        name: 'Mais compatível',
        chips: ['1080p', 'H.264', 'MP4'],
        text: 'Celulares, TVs, apps de mensagens e programas de edição (como DaVinci Resolve e Premiere) abrem sem converter. O YouTube costuma oferecer essa versão até 1080p.'
      },
      { name: 'Somente áudio', chips: ['Opus', 'M4A', 'MP3'], text: 'O áudio original, como está. O MP3 é convertido. É a única opção com perdas, e ela avisa isso.' }
    ]
  },
  limits: {
    title: 'O que ele não faz',
    items: [
      ['Só roda no Windows', 'Windows 10 e 11, 64 bits. Não é para celular, Mac nem Linux.'],
      ['Não baixa conteúdo com DRM', 'A maioria das assinaturas de filmes, séries e música é protegida. O Yakala não quebra a proteção e avisa você disso.'],
      ['Não grava transmissões ao vivo', 'Tente baixar a gravação quando a transmissão terminar.'],
      ['Vídeos que pedem login precisam da extensão', 'A extensão usa a sessão aberta no seu navegador só para aquele download. O Yakala não a guarda.'],
      ['O instalador não é assinado', 'Um certificado de assinatura de código custa dinheiro. Por isso o Windows mostra um aviso na primeira vez. [Mais sobre isso abaixo](#safe).'],
      ['O download é grande', 'Os motores de vídeo (yt-dlp, FFmpeg, Deno) vêm dentro dele, por isso ele tem {size} MB. A instalação precisa de cerca de 2 GB de espaço livre por um momento. Depois, o Yakala ocupa cerca de 700 MB.']
    ]
  },
  safe: {
    id: 'safe',
    title: 'Este arquivo é seguro?',
    text: 'Pergunta justa. O [código-fonte do Yakala é público]({repo}), e o instalador vem do GitHub.',
    canCheck: 'Você mesmo pode conferir se o arquivo que você baixou é o mesmo que foi publicado lá.',
    whyTitle: 'Por que o Windows me avisa?',
    why: 'O arquivo não tem assinatura digital, que custa dinheiro. Ele também é novo, então a Microsoft e os navegadores ainda não o conhecem. O aviso não quer dizer que foi encontrado um vírus, e também não prova que o arquivo está limpo. Por isso, baixe o Yakala só desta página ou do GitHub.',
    sac: 'Quando o **Controle Inteligente de Aplicativos** está ativado no Windows 11, o Windows nunca executa um programa sem assinatura e não oferece nenhum “assim mesmo”. Nesse PC, o Yakala não pode ser instalado. Não recomendamos desligar essa proteção por causa do Yakala.',
    antivirus: 'Alguns antivírus acham, por engano, que o yt-dlp.exe, que o Yakala usa, é suspeito e o colocam em quarentena. Se quiser ter certeza, envie o arquivo à empresa do seu antivírus e peça uma análise.',
    doTitle: 'Onde eu clico?',
    dialogs: {
      browser: { title: 'Navegador', text: 'Esse arquivo não é transferido com frequência e pode ser perigoso', link: 'Baixar o arquivo suspeito', hint: 'As palavras do Chrome. No Edge: … › Manter › Mostrar mais › Manter mesmo assim' },
      windows: { title: 'O Windows protegeu o computador', text: 'Clique primeiro em “Mais informações”. O botão aparece depois disso.', link: 'Mais informações', button: 'Executar assim mesmo', hint: 'A janela azul do Windows' }
    },
    checkTitle: 'Confira o arquivo você mesmo',
    check: 'Baixe o [SHA256SUMS.txt]({repo}/releases/latest/download/SHA256SUMS.txt) na mesma pasta. Digite **powershell** na barra de endereços da pasta, pressione Enter e cole isto:',
    command: "if (Select-String (Get-FileHash Yakala-Setup.exe).Hash SHA256SUMS.txt -Quiet) { 'O arquivo está correto.' } else { 'O arquivo é diferente: não o execute.' }",
    copy: 'Copiar',
    copied: 'Copiado',
    checkNote: '“O arquivo está correto.” quer dizer que o seu arquivo é o mesmo que foi enviado ao GitHub. Se aparecer um erro em vermelho, confira se os dois arquivos estão nesta pasta, com exatamente esses nomes. O que o programa faz, você pode ver no código-fonte dele.',
    updates: [
      'As atualizações não precisam disso',
      'Esta verificação é para a primeira instalação, quando você baixa o arquivo manualmente. Desde a versão 1.0.6, o Yakala se atualiza sozinho. Quando você clica em **Atualizar**, ele baixa a nova versão, confere com a assinatura do próprio projeto se ela vem mesmo do Yakala e só então a instala. Se a assinatura estiver errada, o arquivo não é executado.',
      '1.0.6'
    ]
  },
  privacy: {
    id: 'privacy',
    title: 'Privacidade',
    items: [
      ['Yakala', 'Não pede conta, não informa o seu uso a ninguém e não mostra anúncios. Só acessa a internet para os sites de onde você baixa e para as atualizações. Os cookies que a extensão envia são usados só para aquele download e são excluídos quando ele termina.'],
      [
        'Atualizações',
        'O Yakala procura uma nova versão no GitHub ao abrir e uma vez por dia. Ele não envia nada sobre você nisso. O GitHub vê o seu endereço IP, como acontece em qualquer site que você visita. Se não quiser isso, desligue **Procurar novas versões automaticamente** em Configurações › Sobre.',
        '1.0.6'
      ],
      ['Esta página', 'Sem cookies, sem anúncios, sem rastreadores. O GitHub hospeda a página e registra os endereços IP dos visitantes por segurança.']
    ]
  },
  faq: {
    title: 'Perguntas frequentes',
    items: [
      ['É gratuito mesmo?', 'Sim. Não tem período de teste, versão paga nem publicidade. O Yakala é software livre sob a GPL-3.0.'],
      [
        'Em quais sites ele funciona?',
        'YouTube, Instagram, X, TikTok, Facebook, Vimeo, Twitch, Reddit, SoundCloud e centenas de outros sites que o yt-dlp suporta. Em outras páginas, a extensão tenta pegar o vídeo que a página reproduz. Os sites mudam com frequência, por isso o motor de vídeo se atualiza sozinho uma vez por dia.'
      ],
      [
        'Em quais idiomas ele está?',
        'Turco, inglês, alemão, espanhol, italiano, português (Brasil), russo e indonésio. O Yakala abre no idioma do seu Windows; você pode mudar em Configurações › Geral › Idioma. A extensão do navegador usa o mesmo idioma.',
        '1.0.7'
      ],
      [
        'Posso baixar só um trecho de um vídeo?',
        'Sim. Na janela que abre quando você cola um link, clique em **Baixar um trecho** e escreva onde ele começa e onde termina. Quando um site entrega o vídeo em pedaços, como o YouTube faz, normalmente só esse trecho é baixado. Quando ele entrega um arquivo único, o Yakala baixa o vídeo inteiro e recorta o seu trecho. Para manter a qualidade, o vídeo pode começar alguns segundos antes do momento escolhido.',
        '1.0.6'
      ],
      [
        'Baixar vídeos é permitido por lei?',
        'Os seus próprios vídeos, vídeos com licença aberta e vídeos cujo dono permite não são problema. Para vídeos de outras pessoas, valem os direitos autorais e os termos do site. Segui-los é responsabilidade sua.'
      ],
      ['Por que o meu celular não abre o vídeo?', 'A qualidade mais alta muitas vezes vem em AV1 ou VP9, que alguns aparelhos não conseguem reproduzir. Escolha **Mais compatível** na lista de qualidades.'],
      ['Ele baixa Reels do Instagram?', 'Os Reels públicos normalmente são baixados quando você cola o link. Quando o Instagram pedir login, use a extensão do navegador. Ela baixa com a sessão que está aberta no seu navegador.']
    ]
  },
  end: {
    title: 'Baixe o Yakala',
    legal: 'Só baixe conteúdo que você tem o direito de baixar. O Yakala não tem ligação com os sites e apps citados aqui. Os nomes pertencem aos seus donos.',
    links: [
      ['Código-fonte', '{repo}'],
      ['Versões', '{repo}/releases'],
      ['Relatar um problema', '{repo}/issues/new/choose'],
      ['Guia de uso (em inglês)', '{repo}/blob/main/README.en.md'],
      ['Segurança', '{repo}/security/policy'],
      ['Licença', '{repo}/blob/main/LICENSE'],
      ['Licenças de terceiros', '{root}lisanslar.txt']
    ]
  },
  notFound: { title: 'Esta página não existe', text: 'O link pode ser antigo ou ter sido digitado errado.', home: 'Ir para a página inicial' }
}
