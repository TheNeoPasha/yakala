/** Brazilian Portuguese UI copy. Must mirror tr.ts exactly (checked by the Dict type and by tests). */
import type { Dict } from './tr'
import { updatePtBR } from './update.pt-BR'

/** Counts with thousands separators: 2.000 itens. */
const num = (n: number): string => n.toLocaleString('pt-BR')
const plural = (n: number, one: string, many: string): string => (n === 1 ? `1 ${one}` : `${num(n)} ${many}`)
/** "falta 1 min", but "faltam 2 min" and "faltam 1 min 20 s": the verb follows the amount. */
const left = (eta: string): string => (/^1 \D+$/.test(eta) ? `falta ${eta}` : `faltam ${eta}`)

export const ptBR: Dict = {
  langName: 'Português (Brasil)',

  common: {
    cancel: 'Cancelar',
    close: 'Fechar',
    change: 'Alterar',
    open: 'Abrir',
    retry: 'Tentar de novo',
    details: 'Detalhes',
    copy: 'Copiar',
    copied: 'Copiado',
    back: 'Voltar',
    next: 'Continuar',
    done: 'Pronto',
    remove: 'Remover',
    delete: 'Excluir',
    keep: 'Manter',
    saved: 'Salvo',
    unknown: 'Desconhecido',
    loading: 'Carregando…',
    reload: 'Recarregar'
  },

  titlebar: {
    toggleTheme: 'Mudar o tema',
    shortcuts: 'Atalhos de teclado',
    collapse: 'Recolher a barra lateral',
    expand: 'Expandir a barra lateral'
  },

  nav: {
    section: 'Downloads',
    types: 'Tipos',
    all: 'Todos',
    active: 'Em andamento',
    completed: 'Concluídos',
    problems: 'Com problemas',
    video: 'Vídeo',
    audio: 'Áudio',
    file: 'Arquivos',
    settings: 'Configurações',
    extension: 'Extensão do navegador',
    downloads: 'Downloads'
  },

  sidebar: {
    extConnected: 'Extensão conectada',
    extInstall: 'Instalar a extensão',
    extInstallHint: 'Coloca um botão “Baixar” nos vídeos',
    activeSummary: (n, speed) => `${plural(n, 'download', 'downloads')} · ${speed}`,
    activeCount: (n) => `${plural(n, 'download', 'downloads')} em andamento`,
    queuedSummary: (n) => `${plural(n, 'download', 'downloads')} na fila`,
    engine: {
      ready: 'pronto',
      upToDate: 'atualizado',
      checking: 'verificando…',
      installing: 'instalando…',
      updating: 'atualizando…',
      error: 'precisa de atenção'
    }
  },

  paste: {
    placeholder: 'Cole um link…',
    aria: 'Link do vídeo',
    button: 'Pegar',
    buttonTip: 'Analisar o link e mostrar as qualidades',
    helper: 'Funciona no YouTube, Instagram, TikTok, X e em centenas de outros sites · Qualidade original, sem perdas',
    invalid: 'Isso não parece um link. Cole um endereço que comece com https://.',
    clipboardEmpty: 'Não há nenhum link na área de transferência. Copie um link primeiro.',
    pasteHint: 'colar'
  },

  toolbar: {
    search: 'Pesquisar…',
    searchAria: 'Pesquisar nos downloads',
    sort: 'Ordenar',
    sortNewest: 'Mais recentes',
    sortName: 'Por nome',
    sortSize: 'Por tamanho',
    pauseAll: 'Pausar tudo',
    resumeAll: 'Retomar tudo',
    clearFinished: 'Limpar concluídos',
    selected: (n) => (n === 1 ? '1 selecionado' : `${num(n)} selecionados`),
    clearSelection: 'Limpar seleção',
    pause: 'Pausar',
    resume: 'Retomar',
    retry: 'Tentar de novo',
    remove: 'Remover',
    count: (n) => plural(n, 'item', 'itens')
  },

  row: {
    probing: 'Buscando informações…',
    queued: 'Na fila',
    queuedPos: (n) => `Na fila · ${n}º`,
    downloading: 'Baixando',
    video: (i, n) => `Baixando vídeo (${i}/${n})`,
    audio: (i, n) => `Baixando áudio (${i}/${n})`,
    merging: 'Juntando (sem perdas)…',
    processing: 'Últimos ajustes…',
    paused: (p) => (p ? `Pausado · ${p}` : 'Pausado'),
    completed: 'Concluído',
    canceled: 'Cancelado',
    fileMissing: 'O arquivo foi movido ou excluído',
    missingPieces: (n) => `Concluído, mas o site não tinha ${plural(n, 'pedaço', 'pedaços')} do vídeo`,
    missingPiecesTip: (n, ofPart) =>
      (n === 1
        ? 'O site não entregou este pedaço do vídeo. A imagem ou o som podem pular nesse ponto. Ele pode vir completo se você baixar de novo em outra qualidade.'
        : 'O site não entregou estes pedaços do vídeo. A imagem ou o som podem pular nesses pontos. Ele pode vir completo se você baixar de novo em outra qualidade.') +
      (ofPart ? ' O que falta também pode estar fora do trecho que você baixou.' : ''),
    remaining: (eta) => left(eta),
    connections: (n) => plural(n, 'conexão', 'conexões'),
    starting: 'Iniciando…',
    restarted: 'Não bateu com o arquivo do servidor; recomeçando',
    lossless: 'Sem perdas',
    losslessTip: 'Vídeo e áudio originais, salvos sem recodificar.',
    converted: 'Convertido',
    convertedDone: 'Convertido',
    clipTip: 'Só este trecho do vídeo.',
    convertedTip: 'O áudio é convertido para MP3 (com perdas); todas as outras opções são originais.',
    pause: 'Pausar',
    resume: 'Retomar',
    cancel: 'Cancelar',
    open: 'Abrir',
    openFile: 'Abrir arquivo',
    showInFolder: 'Mostrar na pasta',
    copyLink: 'Copiar link',
    retry: 'Tentar de novo',
    redownload: 'Baixar de novo',
    removeFromList: 'Remover da lista',
    deleteWithFile: 'Excluir com o arquivo',
    details: 'Detalhes',
    more: 'Mais ações',
    listAria: 'Downloads',
    many: (n) => plural(n, 'item', 'itens'),
    more_n: (n) => (n === 1 ? '+1 outro' : `+${num(n)} outros`)
  },

  empty: {
    title: 'Nenhum download ainda',
    subtitle: 'São só três passos para pegar o seu primeiro vídeo:',
    steps: [
      { title: 'Copie o link', text: 'Da barra de endereço do navegador' },
      { title: 'Cole no Yakala', text: 'Ctrl+V ou arrastar e soltar' },
      { title: 'Escolha a qualidade', text: 'A mais indicada já vem selecionada' }
    ],
    cta: 'Instalar a extensão do navegador',
    ctaHint: 'A extensão coloca um botão Baixar ao lado dos vídeos.',
    filtered: {
      active: 'Nada sendo baixado no momento.',
      completed: 'Nenhum download concluído ainda.',
      problems: 'Nenhum problema. Tudo certo!',
      video: 'Nenhum vídeo baixado ainda.',
      audio: 'Nenhum áudio baixado ainda.',
      file: 'Nenhum arquivo baixado ainda.'
    },
    search: (q) => `Nenhum resultado para “${q}”`,
    searchHint: 'Tente outra palavra ou mude o filtro.',
    showAll: 'Mostrar tudo'
  },

  toast: {
    started: 'Download iniciado',
    startedMany: (n) => `${plural(n, 'download', 'downloads')} na fila`,
    startedHint: 'Você pode acompanhar na lista.',
    completed: 'Download concluído',
    completedMissing: (n) => (n === 1 ? 'Baixado, mas falta 1 pedaço' : `Baixado, mas faltam ${num(n)} pedaços`),
    completedSomeMissing: (n) => (n === 1 ? 'Baixado, mas 1 está com pedaços faltando' : `Baixado, mas ${num(n)} estão com pedaços faltando`),
    clipboard: 'Há um link de vídeo na área de transferência',
    download: 'Baixar',
    removed: (n) => (n === 1 ? 'Removido da lista' : `${num(n)} itens removidos da lista`),
    removedHint: 'Os arquivos continuam no disco.',
    deleted: (n) => (n === 1 ? 'Arquivo movido para a Lixeira' : `${num(n)} arquivos movidos para a Lixeira`),
    cleared: 'Downloads concluídos removidos da lista',
    fileMissing: 'Arquivo não encontrado',
    fileMissingHint: 'Ele pode ter sido movido ou excluído.',
    linkCopied: 'Link copiado',
    actionFailed: 'Não deu certo',
    engineUpdated: 'Motor de download atualizado',
    engineUpdateFailed: 'Não foi possível atualizar o motor',
    extensionConnected: 'Extensão do navegador conectada',
    dismiss: 'Dispensar'
  },

  engineBanner: {
    checking: 'Verificando o motor de download…',
    installing: (component) => `Instalando ${component}`,
    updating: (component) => `Atualizando ${component}`,
    hint: 'Os downloads talvez precisem esperar um pouco.',
    error: 'O motor de download não está pronto',
    retry: 'Tentar de novo'
  },

  drop: {
    title: 'Solte aqui, o Yakala cuida do resto',
    subtitle: 'Solte um link ou um texto que tenha um link.'
  },

  add: {
    titleProbing: 'Procurando o vídeo',
    titleVideo: 'Pronto para baixar',
    titlePlaylist: 'Playlist',
    titleFile: 'Baixar arquivo',
    titleError: 'Não dá para baixar isto',
    titleIdle: 'Adicionar link',
    microcopy: ['Procurando o vídeo…', 'Lendo as qualidades…', 'Juntando áudio e vídeo…', 'Quase lá…'],
    fetch: 'Buscar informações',
    live: 'Ao vivo',
    quality: 'Qualidade',
    audioOnly: 'Somente áudio',
    allFormats: 'Todos os formatos',
    hideFormats: 'Ocultar formatos',
    recommended: 'Recomendado',
    recommendedTip: 'Qualidade mais alta, vídeo e áudio originais.',
    defaultBadge: 'Padrão',
    defaultTip: 'Sua qualidade padrão, que fica nas Configurações.',
    compatible: 'Mais compatível',
    compatibleTip: 'Vídeo H.264 + áudio AAC em MP4: celulares, TVs, apps de mensagens, players e programas de edição como DaVinci Resolve e Premiere abrem sem converter. Nunca é recodificado.',
    editHint: (label) => `Celulares, TVs, apps de mensagens e programas de edição abrem a versão ${label} · H.264 · AAC sem converter.`,
    editPick: 'Escolher',
    editMakeDefault: 'Tornar padrão',
    editDefaultSaved: 'Salvo: agora a versão mais compatível vem sempre selecionada.',
    fallbackCompat: 'Este vídeo não tem uma versão “Mais compatível” (H.264 · AAC · MP4); a melhor qualidade foi selecionada.',
    fallbackOther: (label) => `A sua qualidade padrão (${label}) não está disponível para este vídeo; a melhor qualidade foi selecionada.`,
    compatibleAudio: 'Toca em todo lugar',
    hdr: 'HDR',
    converted: 'Convertido',
    convertedTip: 'Esta opção converte o áudio para MP3, com uma pequena perda de qualidade. Todas as outras opções são originais.',
    losslessNote: 'Todas as opções são originais; nada é recodificado.',
    sizeUnknown: 'Tamanho desconhecido',
    subtitles: 'Legendas',
    embed: 'Incorporar ao vídeo',
    autoCaption: 'automática',
    destination: 'Salvar em',
    download: 'Baixar',
    summaryFormat: (id) => `Formato ${id}`,
    bestAudioMerged: 'com o melhor áudio',
    clip: {
      open: 'Baixar um trecho',
      openTip: 'Baixe só o intervalo que você quiser, por exemplo 1:20–⁠1:50.',
      closeTip: 'Desliga esta opção: o vídeo inteiro é baixado.',
      start: 'Início',
      end: 'Fim',
      length: (t: string) => `Duração: ${t}`,
      chapter: 'Escolher capítulo',
      noteVideo: 'Para manter a qualidade, o vídeo pode começar alguns segundos antes do momento escolhido.',
      noteAudio: 'O som começa exatamente onde você escolheu.',
      noteWhole: (size: string) => `Neste site, talvez seja preciso baixar primeiro o vídeo inteiro${size ? ` (${size})` : ''}; depois o seu trecho é recortado dele.`,
      badTime: 'Escreva o tempo como 1:20 ou 1:02:03.',
      badOrder: 'O fim precisa vir depois do início.',
      tooLate: (d: string) => `Este vídeo dura ${d}.`
    },
    by: (name) => name,
    formats: {
      id: 'ID',
      resolution: 'Resolução',
      fps: 'FPS',
      codecs: 'Codecs',
      size: 'Tamanho',
      protocol: 'Protocolo',
      note: 'Nota',
      audioOnly: 'só áudio',
      videoOnly: 'só vídeo',
      hint: 'Escolha uma linha para baixar exatamente esse formato. Os formatos só de vídeo recebem o melhor áudio junto.'
    },
    playlist: {
      count: (n) => plural(n, 'vídeo', 'vídeos'),
      onlyThis: 'Só este vídeo',
      wholeList: (n) => `Playlist inteira (${num(n)})`,
      selectAll: 'Marcar tudo',
      selectNone: 'Desmarcar tudo',
      selectedOf: (a, b) => `${num(a)}/${num(b)} ${a === 1 ? 'selecionado' : 'selecionados'}`,
      partial: (listed, total) => `Esta playlist tem ${num(total)} vídeos; ${num(listed)} ${listed === 1 ? 'deles aparece' : 'deles aparecem'} aqui.`,
      unavailable: 'Indisponível',
      preset: 'Qualidade',
      presets: { best: 'Melhor', compat: 'Mais compatível', h1080: '1080p', h720: '720p', audio: 'Áudio', mp3: 'MP3' },
      presetMp3Tip: 'O MP3 é convertido; todo o resto vem na qualidade original.',
      presetBestTip: 'A resolução mais alta, com os codecs originais (pode ser AV1 ou VP9).',
      presetCompatTip: 'H.264 · AAC (MP4): celulares, TVs, apps de mensagens, players e programas de edição como DaVinci Resolve e Premiere abrem sem converter. Os vídeos sem essa versão são baixados na melhor qualidade.',
      downloadN: (n) => `Baixar ${plural(n, 'vídeo', 'vídeos')}`,
      subfolder: (name) => `Os vídeos são salvos na pasta “${name}”`
    },
    file: {
      name: 'Nome do arquivo',
      size: 'Tamanho',
      accelerated: (n) => `Acelerado com ${n} conexões`,
      resumable: 'Pode ser retomado',
      notResumable: 'Não pode ser retomado',
      notResumableTip: 'O servidor não consegue continuar de onde parou; se você pausar, o download recomeça do início.',
      invalidChars: 'Estes caracteres não podem ser usados em nomes de arquivo: < > : " / \\ | ? *',
      emptyName: 'Digite um nome de arquivo.'
    },
    error: {
      tryAgain: 'Tentar de novo',
      installExtension: 'Instalar a extensão',
      openInBrowser: 'Abrir no navegador',
      sessionConnected: 'Abra o vídeo no navegador e clique no botão Baixar ao lado dele. A extensão usa a sua sessão com segurança, só para este download.',
      sessionInstall: 'Instale a extensão do navegador; quando você abrir o vídeo no navegador e clicar em Baixar, a sua sessão será usada com segurança, só para este download.',
      setProxy: 'Configurar um proxy',
      engineSettings: 'Configurações do motor',
      folderSettings: 'Mudar a pasta'
    }
  },

  errors: {
    'blocked-type': { title: 'A conexão com apps de IA não salva este tipo de arquivo.', hint: 'Pelos apps de IA, só são baixados arquivos de vídeo, áudio, imagem e legenda. Se você precisar deste arquivo, cole o link no Yakala você mesmo.' },
    unsupported: { title: 'Nenhum vídeo para baixar foi encontrado nesta página.', hint: 'Confira se o link leva ao próprio vídeo, ou tente a página com a extensão do navegador.' },
    drm: { title: 'Este vídeo é protegido por DRM e não pode ser baixado.', hint: 'Serviços como Netflix, Disney+ e Spotify criptografam o conteúdo. O Yakala nunca quebra essa proteção.' },
    'no-parts': { title: 'Este vídeo só pode ser baixado inteiro.', hint: 'O site não o entrega em partes, e ele é grande. Cole o link de novo e baixe o vídeo inteiro, ou escolha uma qualidade mais baixa.' },
    'login-required': { title: 'Este vídeo exige que você faça login.', hint: 'Baixe com a extensão do navegador: ela usa a sessão do seu navegador com segurança, só para este download.' },
    private: { title: 'Este vídeo é privado ou foi removido.', hint: 'Só quem o dono permite pode assistir. Se você tem acesso, baixe com a extensão do navegador.' },
    'age-restricted': { title: 'Este vídeo tem restrição de idade.', hint: 'Faça login no navegador e baixe com a extensão; a sua sessão confirma a sua idade.' },
    'geo-blocked': { title: 'Este vídeo não está disponível no seu país.', hint: 'Você pode configurar um proxy em Configurações › Downloads.' },
    'not-found': { title: 'Vídeo não encontrado.', hint: 'Ele pode ter sido excluído, ou o link está errado.' },
    'rate-limited': { title: 'O site diz que está recebendo pedidos demais.', hint: 'Espere alguns minutos e tente de novo, ou baixe com a extensão do navegador usando a sua própria sessão.' },
    network: { title: 'Não foi possível conectar.', hint: 'Verifique a sua conexão com a internet. Se ela estiver funcionando, o problema pode ser do site; tente de novo mais tarde.' },
    'pieces-refused': { title: 'O site não entregou este vídeo inteiro.', hint: 'Tente de novo mais tarde; o download continua de onde parou. Se não adiantar, cole o link de novo e escolha outra qualidade, ou use a extensão do navegador.' },
    live: { title: 'Esta transmissão ao vivo não pode ser baixada agora.', hint: 'Tente baixar a gravação quando a transmissão terminar.' },
    'disk-full': { title: 'O disco está cheio.', hint: 'Libere espaço ou escolha outra pasta nas Configurações.' },
    permission: { title: 'Não é possível salvar nesta pasta.', hint: 'Se o arquivo estiver aberto em outro programa, feche-o lá e tente de novo. Se não estiver, escolha outra pasta de download nas Configurações.' },
    'engine-missing': { title: 'O motor de download não está pronto.', hint: 'Tente atualizá-lo em Configurações › Motor.' },
    'invalid-url': { title: 'Isso não parece um link.', hint: 'Cole um endereço que comece com https://.' },
    'link-expired': { title: 'Este link não funciona mais.', hint: 'Alguns sites criam links que só funcionam por pouco tempo ou só enquanto você está logado. Abra no navegador a página de onde você tirou o link e comece o download por lá.' },
    'browser-check': { title: 'O site quer verificar o seu navegador primeiro.', hint: 'Abra a página no navegador, passe pela verificação “Não sou um robô” e comece o download por lá. O Yakala não consegue passar por essa verificação.' },
    'not-a-file': { title: 'Este link trouxe uma página da web em vez do arquivo.', hint: 'O link pode ter expirado, ou o site pode querer que você faça login. Abra a página no navegador e tente baixar por lá.' },
    paused: { title: 'Pausado.', hint: '' },
    canceled: { title: 'Cancelado.', hint: '' },
    unknown: { title: 'Aconteceu um erro inesperado.', hint: 'Tente de novo; se continuar acontecendo, veja os Detalhes.' }
  },

  details: {
    title: 'Detalhes do erro',
    code: 'Código',
    message: 'Mensagem técnica',
    log: 'Detalhes',
    noDetail: 'Sem mais detalhes.',
    copyAll: 'Copiar tudo'
  },

  confirm: {
    deleteTitle: (n) => (n === 1 ? 'Excluir o arquivo também?' : `Excluir ${num(n)} arquivos também?`),
    deleteText: (name) => `“${name}” será movido para a Lixeira e removido da lista.`,
    deleteTextMany: (n) => `${num(n)} arquivos serão movidos para a Lixeira e removidos da lista.`,
    deleteConfirm: 'Excluir',
    removeActiveTitle: (n) => (n === 1 ? 'Cancelar este download?' : `Cancelar ${num(n)} downloads?`),
    removeActiveText: 'Os downloads em andamento serão interrompidos e removidos da lista. Os dados parciais são excluídos.',
    removeActiveConfirm: 'Cancelar e remover'
  },

  settings: {
    title: 'Configurações',
    saved: 'Salvo',
    sections: {
      general: 'Geral',
      connections: 'Conexões',
      downloads: 'Downloads',
      subtitles: 'Legendas',
      files: 'Arquivos',
      app: 'App',
      engine: 'Motor',
      about: 'Sobre'
    },
    general: {
      language: 'Idioma',
      languageHint: 'O idioma da interface.',
      theme: 'Tema',
      themeHint: 'A opção Sistema segue o modo claro ou escuro do Windows.',
      themeSystem: 'Sistema',
      themeDark: 'Escuro',
      themeLight: 'Claro',
      folder: 'Pasta de download',
      folderHint: 'Os novos downloads são salvos aqui.',
      folderNotSet: 'Ainda não escolhida',
      openFolder: 'Abrir pasta',
      defaultQuality: 'Qualidade padrão',
      defaultQualityHint: 'Vem selecionada na janela de download e é usada pelo botão Baixar do navegador.',
      qualities: {
        ask: 'Perguntar sempre',
        best: 'Melhor qualidade (original)',
        'compat-best': 'Mais compatível (H.264 · AAC · MP4)',
        h2160: '4K (2160p)',
        h1440: '1440p',
        h1080: '1080p',
        h720: '720p',
        h480: '480p',
        audio: 'Somente áudio (original)',
        'audio-mp3': 'MP3 (convertido)'
      },
      container: 'Contêiner',
      containerAuto: 'Automático',
      containerHints: {
        auto: 'Melhor qualidade. Salvo como MP4 quando os codecs permitem; se não, como MKV. Nunca é recodificado.',
        mp4: 'Dá preferência a vídeo e áudio compatíveis com MP4 (H.264, H.265 ou AV1 + AAC); nunca recodifica. Para arquivos que abrem em todo lugar, a escolha mais segura é a qualidade padrão “Mais compatível”.',
        mkv: 'Sempre MKV. Aceita todos os codecs; players como o VLC abrem sem problema. Para celulares, TVs, apps de mensagens e programas de edição, MP4 (H.264 · AAC) é a escolha mais segura.'
      }
    },
    connections: {
      extension: 'Extensão do navegador',
      extensionHint: 'Coloca um botão Baixar ao lado dos vídeos no seu navegador.',
      extensionConnected: (browser) => (browser ? `Conectada: ${browser}` : 'Conectada'),
      extensionInstall: 'Instalar a extensão',
      ai: 'Apps de IA',
      aiChecking: 'Verificando…',
      aiHint: 'Os seus apps de IA podem baixar vídeos com o Yakala: é só dizer “baixe este vídeo”.',
      aiNone: 'Nenhum app de IA que se conecta com um clique foi encontrado neste computador. Você pode conectar o seu manualmente com as configurações abaixo.',
      aiUnavailable: 'Disponível só na versão instalada.',
      aiApps: {
        'claude-code': 'Claude Code',
        'claude-desktop': 'Claude Desktop',
        codex: 'ChatGPT e Codex',
        cursor: 'Cursor',
        vscode: 'VS Code (GitHub Copilot)',
        gemini: 'Gemini CLI',
        'copilot-cli': 'GitHub Copilot CLI',
        lmstudio: 'LM Studio',
        windsurf: 'Windsurf / Devin'
      },
      aiStates: {
        connected: 'Conectado',
        restart: 'Conectado · reinicie o app',
        'not-connected': 'Não conectado',
        'other-install': 'Conectado a outra instalação do Yakala',
        unreadable: 'Não foi possível ler o arquivo de configurações',
        'no-cli': 'Programa não encontrado'
      },
      aiIncomplete: 'Incompleto · conecte de novo',
      aiAfter: {
        'claude-code': 'As sessões do Claude Code que você abrir a partir de agora podem usar o Yakala; as que já estão abertas passam a vê-lo depois de reiniciadas.',
        'claude-desktop': 'As ferramentas do Yakala estarão prontas na próxima vez que você abrir o Claude.',
        codex: 'Reinicie o app do ChatGPT ou o Codex e o Yakala aparece; no Codex CLI, comece uma nova sessão.',
        cursor: 'Se o Cursor estiver aberto, feche e abra de novo; o Yakala aparece na seção MCP das configurações dele.',
        vscode: 'Ele começa com a sua próxima mensagem no chat do Copilot; o VS Code pode pedir uma vez que você confie nele.',
        gemini: 'Comece uma nova sessão do Gemini CLI ou digite /mcp reload em uma sessão aberta.',
        'copilot-cli': 'Comece uma nova sessão do Copilot CLI.',
        lmstudio: 'O LM Studio carrega a configuração sozinho e pergunta antes de usar as ferramentas do Yakala.',
        windsurf: 'Atualize a lista de MCP do app ou abra o app de novo.'
      },
      aiNoCli: 'O programa do Claude Code não foi encontrado. Se ele estiver instalado, você pode copiar o comando e executá-lo em um terminal.',
      aiUnreadable: 'Não foi possível ler o arquivo de configurações dele, então o Yakala não mexe nele. Você pode usar a configuração manual abaixo.',
      aiConnect: 'Conectar',
      aiReconnect: 'Reconectar',
      aiConnecting: 'Conectando…',
      aiDisconnect: 'Remover conexão',
      aiDisconnecting: 'Removendo…',
      aiCopy: 'Copiar comando',
      aiManualButton: 'Configurar à mão',
      aiReplaces: 'O comando primeiro remove a conexão antiga e depois conecta esta instalação.',
      aiConnected: (app) => `${app} conectado`,
      aiDisconnected: (app) => `Conexão com ${app} removida`,
      aiConnectFailed: (app) => `Não foi possível conectar ${app}`,
      aiDisconnectFailed: (app) => `Não foi possível remover a conexão com ${app}`,
      aiFailures: {
        unavailable: 'Disponível só na versão instalada.',
        'not-found': 'O app não está mais neste computador.',
        'no-cli': 'O Claude Code não foi encontrado neste computador.',
        'unsafe-path': 'Um caractere especial no nome de uma pasta impede que o programa do app seja executado daqui. Você pode copiar o comando e executá-lo em um terminal.',
        'start-failed': 'Não foi possível iniciar o programa do app.',
        timeout: 'O programa do app não respondeu a tempo.',
        'cli-failed': 'O programa do app informou um erro.',
        'not-applied': 'O programa disse que terminou, mas a configuração não mudou.',
        unreadable: 'Não foi possível ler ou alterar com segurança o arquivo de configurações dele; nada foi gravado. Você pode usar a configuração manual.',
        'write-failed': 'Não foi possível salvar o arquivo de configurações dele.',
        'app-running': 'Enquanto o Claude está aberto, ele mesmo reescreve as próprias configurações. Primeiro feche o Claude por completo pelo ícone dele na bandeja do sistema e depois tente de novo.',
        'foreign-entry': 'Esta entrada pertence a outra instalação do Yakala.'
      },
      aiForeign: 'Esta entrada abre outra instalação do Yakala. Remover mesmo assim?',
      aiForeignConfirm: 'Remover mesmo assim',
      aiForeignCancel: 'Cancelar',
      manual: {
        title: 'Um app que não está na lista',
        intro: 'Qualquer app de IA que possa iniciar programas neste computador se conecta com estas configurações: adicione-as às configurações de MCP do app e depois reinicie o app.',
        json: 'Configuração MCP (JSON)',
        toml: 'ChatGPT para desktop e Codex (config.toml)',
        fields: 'Campo por campo',
        command: 'Comando',
        argument: 'Argumento',
        env: 'Variável de ambiente',
        copy: 'Copiar',
        others: 'Outros apps',
        apps: [
          'JetBrains AI Assistant: cole o JSON em Settings › Tools › AI Assistant › Model Context Protocol (MCP) ou traga-o do Claude Desktop com “Import from Claude”.',
          'Visual Studio: em %USERPROFILE%\\.mcp.json, escreva "servers" em vez de "mcpServers" e adicione "type": "stdio" à entrada.',
          'Cline: adicione a entrada do JSON ao arquivo que MCP Servers › Configure › Configure MCP Servers abre.',
          'Antigravity: adicione o JSON a %USERPROFILE%\\.gemini\\config\\mcp_config.json.',
          'Qwen Code: adicione o JSON a %USERPROFILE%\\.qwen\\settings.json.',
          'opencode e Kilo: o formato é outro; o comando e o argumento ficam em uma só lista ("command": [comando, argumento]), e a variável de ambiente fica em "environment".',
          'Warp: cole o JSON em Settings › Agents › MCP servers › + Add.',
          'AnythingLLM: adicione o JSON a %APPDATA%\\anythingllm-desktop\\storage\\plugins\\anythingllm_mcp_servers.json e depois atualize a página Agent Skills.'
        ],
        web: 'O ChatGPT e o Gemini na web e o app Microsoft Copilot não podem iniciar programas neste computador; o app do ChatGPT para desktop pode, pelas configurações do Codex.'
      },
      apiPort: 'Porta da extensão',
      apiPortHint: 'A extensão do navegador se comunica com o Yakala por esta porta local.'
    },
    downloads: {
      concurrent: 'Downloads simultâneos',
      concurrentHint: 'Quantos downloads rodam ao mesmo tempo.',
      connections: 'Conexões',
      connectionsHint: 'Conexões paralelas para arquivos e fragmentos HLS/DASH. Na maioria das vezes, 8 é o ideal.',
      speedLimit: 'Limite de velocidade',
      speedLimitHint: 'Deixe os downloads mais lentos se você divide a conexão com outras pessoas.',
      unlimited: 'Sem limite',
      custom: 'Outro',
      customUnit: 'MB/s',
      customAria: 'Limite de velocidade personalizado (MB/s)',
      proxy: 'Proxy',
      proxyHint: 'Deixe em branco se não precisar. Um endereço http, https, socks4 ou socks5.',
      proxyPlaceholder: 'http://127.0.0.1:8080',
      proxyInvalid: 'Este não é um endereço de proxy válido. Exemplo: socks5://127.0.0.1:1080'
    },
    subtitles: {
      enabled: 'Baixar legendas',
      enabledHint: 'As legendas nos idiomas escolhidos são baixadas quando existem.',
      langs: 'Idiomas',
      langsHint: 'Estes idiomas vêm pré-selecionados na janela de download.',
      embed: 'Incorporar ao vídeo',
      embedHint: 'As legendas vão dentro do arquivo de vídeo (sem perdas). Com a opção desligada, elas são salvas como .srt ao lado dele.',
      auto: 'Legendas automáticas',
      autoHint: 'Usar legendas geradas automaticamente quando não houver legendas feitas por pessoas.',
      addLang: 'Adicionar um código de idioma (ex.: pt-BR)'
    },
    files: {
      embedThumbnail: 'Incorporar imagem de capa',
      embedThumbnailHint: 'A miniatura do vídeo é guardada dentro dos arquivos de áudio e dos vídeos MKV. Os vídeos MP4 não a recebem: neles, os programas de edição podem mostrá-la como uma faixa de vídeo a mais.',
      embedMetadata: 'Adicionar metadados',
      embedMetadataHint: 'Título, canal, data e descrição são gravados no arquivo.',
      embedChapters: 'Adicionar capítulos',
      embedChaptersHint: 'As marcações de capítulo do vídeo são mantidas.',
      playlistSubfolder: 'Pasta para playlists',
      playlistSubfolderHint: 'Os vídeos de uma playlist são salvos em uma pasta com o nome dela.'
    },
    app: {
      clipboardWatch: 'Monitorar a área de transferência',
      clipboardWatchHint: 'Quando você copia um link de vídeo, o Yakala mostra uma pequena sugestão.',
      notify: 'Notificações',
      notifyHint: 'Mostrar uma notificação do Windows quando um download terminar.',
      closeToTray: 'Minimizar para a bandeja ao fechar',
      closeToTrayHint: 'Os downloads continuam em segundo plano quando você fecha a janela.',
      launchAtStartup: 'Iniciar com o Windows',
      launchAtStartupHint: 'O Yakala fica esperando na bandeja quando o computador liga.'
    },
    engine: {
      title: 'Motor de download',
      states: {
        checking: 'Verificando',
        installing: 'Instalando',
        updating: 'Atualizando',
        ready: 'Pronto',
        error: 'Precisa de atenção'
      },
      components: {
        'yt-dlp': 'Suporte aos sites e download',
        ffmpeg: 'Junção sem perdas',
        ffprobe: 'Informações de mídia',
        deno: 'JavaScript para o YouTube'
      },
      sources: { bundled: 'Incluído no app', downloaded: 'Baixado', system: 'Instalado no sistema' },
      missing: 'Ausente',
      nodeFallback: (source) => (source === 'electron' ? 'Reserva: o Node embutido do Yakala' : 'Reserva: o Node do sistema'),
      updateNow: 'Atualizar agora',
      updating: 'Atualizando…',
      lastCheck: (rel) => `Última verificação: ${rel}`,
      neverChecked: 'Ainda não verificado',
      lastCheckFailed: (rel) => `A última verificação falhou; o Yakala vai tentar de novo (${rel})`,
      autoUpdate: 'Atualizar automaticamente',
      autoUpdateHint: 'Os sites mudam com frequência; manter o yt-dlp atualizado mantém os downloads funcionando.',
      channel: 'Canal de atualização',
      channelHint: 'O Nightly traz as correções mais novas na hora e, de vez em quando, pode dar problema.',
      stable: 'Estável',
      nightly: 'Nightly'
    },
    about: {
      version: (v) => `Versão ${v}`,
      tagline: 'Baixe o que quiser da internet: arquivos rápidos, vídeos na qualidade original.',
      credits: 'Agradecimentos',
      creditsText: 'O Yakala funciona graças a estes ótimos projetos de código aberto:',
      creditItems: {
        ytdlp: 'Suporte aos sites e download',
        ffmpeg: 'Junção sem perdas',
        deno: 'Ambiente de execução JavaScript',
        electron: 'Base do app para desktop'
      },
      license: 'Licença',
      licenseText:
        'O Yakala é software livre: você pode redistribuí-lo e/ou modificá-lo sob os termos da Licença Pública Geral GNU (GNU General Public License), conforme publicada pela Free Software Foundation, na versão 3 da Licença ou (a seu critério) em qualquer versão posterior. Ele é distribuído SEM NENHUMA GARANTIA; veja os detalhes no texto da licença.',
      licenseFile: 'Texto da licença',
      thirdPartyLicenses: 'Licenças de terceiros',
      sourceCode: 'Código-fonte',
      licensesMissing: 'Os arquivos de licença não foram encontrados',
      privacy: 'Privacidade',
      privacyText:
        'A sessão do seu navegador (cookies) é usada só para o download que você pediu e nunca é guardada: o Yakala não a salva nem a grava no log. Enquanto a página é lida e o vídeo é baixado, ela fica em um arquivo temporário que é excluído assim que essa etapa termina. Para que o download comece na hora, os dados do vídeo lidos da página (título, qualidades, links de download) ficam na pasta temporária por até uma hora enquanto o Yakala está aberto; o arquivo que os guarda não tem cookies. Todos esses arquivos são excluídos quando o Yakala fecha ou enquanto o Windows desliga. Se o Yakala não conseguiu fazer isso, por exemplo porque o Windows o encerrou sem esperar ou porque faltou luz, ele os exclui na próxima vez que for aberto.',
      shortcuts: 'Atalhos de teclado'
    }
  },

  update: updatePtBR,

  shortcuts: {
    paste: 'Colar um link e pegar o vídeo',
    settings: 'Configurações',
    search: 'Pesquisar na lista',
    selectAll: 'Selecionar tudo',
    pauseResume: 'Pausar / retomar',
    remove: 'Remover da lista',
    open: 'Abrir arquivo',
    menu: 'Menu de ações',
    escape: 'Limpar seleção / fechar'
  },

  extension: {
    title: 'Extensão do navegador',
    heroTitle: 'Um botão “Baixar” ao lado dos vídeos',
    heroText: 'Com a extensão instalada, um botão Baixar discreto aparece ao lado dos vídeos que você assiste; dá para arrastá-lo para onde você quiser. Com um clique, o vídeo vai para o Yakala na qualidade original.',
    notConnected: 'Ainda não conectada',
    waiting: 'Esperando a extensão…',
    connected: 'Extensão conectada',
    connectedDetail: (parts) => parts,
    lastSeen: (rel) => `última conexão: ${rel}`,
    stepLabel: (n) => `Passo ${n}`,
    step1: 'Abra a página de extensões',
    step1Text:
      'Clique no navegador que você usa. O Yakala o abre em uma nova janela e copia o endereço da página de extensões dele. Na nova janela, clique na barra de endereço, cole com Ctrl+V e pressione Enter.',
    noBrowsers: 'Nenhum navegador encontrado. Abra você mesmo a página de extensões do seu navegador: no Chrome e na maioria dos navegadores baseados nele, basta digitar chrome://extensions na barra de endereço.',
    defaultBrowser: 'Padrão',
    pasteTitle: (browser) => `O ${browser} está abrindo em uma nova janela`,
    pasteSteps: 'Clique na barra de endereço, cole com “Ctrl+V” e pressione “Enter”. A página de extensões abre.',
    typeTitle: (browser) => `Endereço para o ${browser}`,
    typeStepsOpen: 'Digite este endereço na barra de endereço ou copie-o com “Copiar endereço” e cole-o lá. Depois pressione “Enter”.',
    typeStepsManual: 'Abra o navegador você mesmo, digite ou cole este endereço na barra de endereço e pressione “Enter”.',
    pasteWhy: 'Os navegadores não deixam outros programas abrir esta página, então é você quem precisa colar o endereço.',
    copyAddress: 'Copiar endereço',
    step2: 'Ative o “Modo do desenvolvedor”',
    step2Text: 'No canto superior direito no Chrome e no Brave; no fim do menu à esquerda no Edge. Ele permite carregar uma extensão do seu computador.',
    step2TextRight: 'No canto superior direito da página de extensões. Ele permite carregar uma extensão do seu computador.',
    step2TextEdge: 'No fim do menu à esquerda. Ele permite carregar uma extensão do seu computador.',
    developerMode: 'Modo do desenvolvedor',
    step3: (button) => `Escolha a pasta abaixo com “${button}”`,
    step3Text: (button) =>
      `Primeiro clique em “Copiar caminho” abaixo. Depois clique em “${button}” no navegador, cole na caixa “Pasta” na parte de baixo da janela que abrir (Ctrl+V) e clique em “Selecionar pasta”.`,
    step3Drag: 'Ou clique em “Mostrar pasta” e arraste a pasta “extension”, que já vem selecionada, para a página de extensões.',
    // The two browsers' own Brazilian labels differ (Locales/pt-BR.pak: Chrome 159 and Brave "Carregar sem compactação",
    // Edge 158 "Carregar sem pacote"), so the guide shows these notes when it is not sure which one is used.
    step3EdgeNote: 'No Edge, o botão “Carregar sem compactação” se chama “Carregar sem pacote”.',
    step3ChromeNote: 'No Chrome e no Brave, o botão “Carregar sem pacote” se chama “Carregar sem compactação”.',
    loadUnpacked: 'Carregar sem compactação',
    loadUnpackedEdge: 'Carregar sem pacote',
    showFolder: 'Mostrar pasta',
    copyPath: 'Copiar caminho',
    successTitle: 'Ótimo! A extensão está conectada.',
    successText: 'Passe o mouse sobre um vídeo no navegador e você vai ver o botão Baixar.',
    backToDownloads: 'Voltar aos downloads',
    anotherBrowser: 'Configurar outro navegador',
    privacy:
      'A extensão só fala com o Yakala nos downloads que você inicia e para se manter atualizada. A sua sessão (cookies) é usada só para esse download e nunca é guardada; o arquivo temporário onde ela fica enquanto a página é lida e o vídeo é baixado é excluído assim que essa etapa termina. Depois de algo como uma queda de energia, o Yakala exclui esse arquivo na próxima vez que for aberto.',
    openFailed: 'Não foi possível abrir o navegador. Abra-o você mesmo e cole o endereço na barra de endereço.',
    step3LabelNote: 'Neste navegador, o nome do botão pode ser um pouco diferente: é o botão “Carregar …” que aparece no alto quando o “Modo do desenvolvedor” está ativado.',
    yandexNote:
      'O Yandex Browser desativa, a cada reinício, as extensões que não vêm da Chrome Web Store nem dos complementos do Opera. Aí você teria que ativar a extensão de novo na página de extensões; se não quiser isso, use outro navegador, como Chrome, Edge ou Opera.',
    firefox: {
      comingTitle: 'A versão para Firefox chega em breve',
      comingText: (browsers) => `A extensão do Yakala para ${browsers} está a caminho. Até lá, use um navegador como Chrome, Edge, Brave ou Opera.`,
      step1: (browser) => `Adicione a extensão ao ${browser}`,
      step1Text: (browser) => `Clique no botão ${browser} abaixo. O Yakala abre o arquivo da extensão no ${browser}.`,
      openingTitle: (browser) => `O ${browser} está abrindo`,
      openingText: (browser) =>
        `O ${browser} pergunta se você quer adicionar a extensão. Se ele não perguntar, clique em “Mostrar arquivo” e arraste o arquivo selecionado para uma janela do ${browser}.`,
      failedText: (browser) => `Não foi possível abrir o ${browser}. Clique em “Mostrar arquivo” e arraste o arquivo selecionado para uma janela do ${browser}.`,
      showFile: 'Mostrar arquivo',
      step2: (browser) => `Clique em “Adicionar” no ${browser}`,
      step2Text: (browser) =>
        `O ${browser} mostra quais permissões o Yakala pede e pergunta se você quer adicionar a extensão. Você também pode deixá-la funcionar em janelas privativas e fixar o botão dela na barra de ferramentas.`,
      step3: 'Confirme a conexão',
      step3Text: (browser) =>
        `Clique no ícone do Yakala na barra de ferramentas do ${browser} e depois em “Conectar”. A extensão mostra um código curto, e o Yakala mostra o mesmo código e pede que você confirme. Se os códigos forem iguais, clique em “Conectar”.`
    },
    pairing: {
      title: (browser) => (browser ? `A extensão do Yakala no ${browser} quer se conectar` : 'A extensão do Yakala de um navegador quer se conectar'),
      codeLabel: 'Código no navegador:',
      text: 'Se este código for o mesmo que a extensão do Yakala mostra no seu navegador, clique em “Conectar”. Se não foi você quem começou isso, ou se os códigos forem diferentes, clique em “Recusar”.',
      allow: 'Conectar',
      deny: 'Recusar',
      expiresIn: (time) => `Expira em ${time}`,
      connected: (browser) => `${browser} conectado`,
      denied: 'Pedido de conexão recusado',
      expired: 'O pedido de conexão expirou',
      failed: 'Não foi possível responder ao pedido de conexão'
    },
    paired: {
      title: 'Navegadores pareados',
      hint: 'Navegadores como o Firefox se conectam ao Yakala depois que você os aprova uma vez. Se você remover a conexão, a extensão desse navegador pede aprovação de novo.',
      unpair: 'Remover conexão',
      unpaired: (browser) => `${browser} desconectado`,
      unpairFailed: 'Não foi possível remover a conexão',
      unknownBrowser: 'Extensão do navegador'
    }
  },

  onboarding: {
    stepOf: (i, n) => `Passo ${i} de ${n}`,
    welcomeTitle: 'Boas-vindas ao Yakala',
    welcomeText: 'Baixe o que quiser da internet com um clique: arquivos rápidos, vídeos na qualidade original.',
    features: [
      { title: 'Qualidade original', text: 'Sem recodificar, sem perdas.' },
      { title: 'Um clique', text: 'Cole o link; a qualidade certa já vem escolhida.' },
      { title: 'Em toda parte', text: 'Centenas de sites, do YouTube ao Instagram.' }
    ],
    folderTitle: 'Onde salvar os downloads?',
    folderText: 'Você pode mudar isso quando quiser nas Configurações.',
    useTitle: 'O que importa mais para você?',
    useWatch: 'Qualidade mais alta',
    useEdit: 'Abre em todo lugar',
    useWatchHint: 'Vídeo e áudio originais, na resolução mais alta. O codec pode ser AV1 ou VP9, que alguns celulares, TVs e programas não abrem.',
    useEditHint: 'H.264 · AAC em MP4: celulares, TVs, apps de mensagens e programas de edição como DaVinci Resolve abrem sem converter. No YouTube, normalmente até 1080p.',
    extTitle: 'Instale a extensão do navegador',
    extText: 'A extensão coloca um botão Baixar ao lado dos vídeos. A instalação leva um minuto.',
    install: 'Instalar a extensão',
    later: 'Agora não',
    doneTitle: 'Tudo pronto!',
    doneText: 'Copie um link de vídeo e pressione Ctrl+V no Yakala. Nós cuidamos do resto.',
    start: 'Vamos lá',
    finish: 'Começar a pegar vídeos'
  },

  crash: {
    title: 'Algo deu errado',
    text: 'A interface encontrou um erro inesperado. Os seus downloads continuam em segundo plano.',
    reload: 'Recarregar a interface'
  }
}
