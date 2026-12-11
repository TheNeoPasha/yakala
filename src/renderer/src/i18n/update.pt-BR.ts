/** Brazilian Portuguese texts of Yakala's own updates. Must mirror update.tr.ts. */
import type { updateTr } from './update.tr'

export const updatePtBR: typeof updateTr = {
  whatsNew: 'Novidades',
  update: 'Atualizar',
  updateNow: 'Atualizar agora',
  updateWhenDone: 'Atualizar depois dos downloads',
  later: 'Mais tarde',
  stop: 'Cancelar',
  releasePage: 'Página da versão',
  restart: 'Reiniciar o Yakala',
  ok: 'OK',

  banner: {
    offer: (v) => `Saiu o Yakala ${v}`,
    offerHint: 'Veja as novidades ou atualize agora mesmo. Suas configurações e sua lista de downloads continuam como estão.',
    downloading: (v) => `Baixando o Yakala ${v}`,
    downloadingHint: (done, total) => `${done} de ${total} · Enquanto isso, você pode continuar usando o Yakala.`,
    verifying: 'Verificando o instalador',
    verifyingHint: 'Conferindo se o arquivo está completo e se ele vem mesmo do Yakala.',
    waiting: (v) => `O Yakala ${v} está pronto para ser instalado`,
    waitingHint: 'Quando os downloads terminarem, o Yakala vai fechar, se atualizar e abrir de novo.'
  },

  dialog: {
    title: (v) => `Yakala ${v}`,
    list: 'Novidades',
    what: 'O Yakala fecha, instala a nova versão e abre de novo. Isso costuma levar um ou dois minutos. Suas configurações e sua lista de downloads continuam como estão.',
    running: (n) =>
      n === 1
        ? 'Um download está em andamento. Você pode esperar até que ele termine. Se atualizar agora, ele é pausado e continua sozinho quando o Yakala abrir de novo. Vídeos que usam o login do seu navegador talvez não consigam continuar de onde pararam; baixe esses de novo no navegador, com a extensão.'
        : `${n} downloads estão em andamento. Você pode esperar até que eles terminem. Se atualizar agora, eles são pausados e continuam sozinhos quando o Yakala abrir de novo. Vídeos que usam o login do seu navegador talvez não consigam continuar de onde pararam; baixe esses de novo no navegador, com a extensão.`,
    ai: 'Depois da atualização, reinicie o app de IA que estiver aberto: a conexão dele com o Yakala pode cair durante a instalação.'
  },

  countdown: {
    title: (s) => (s === 1 ? 'O Yakala vai fechar e se atualizar em 1 segundo' : `O Yakala vai fechar e se atualizar em ${s} segundos`),
    hint: 'Ele abre sozinho quando a instalação terminar.'
  },

  installing: {
    title: 'Atualizando o Yakala',
    hint: 'O Yakala vai fechar daqui a pouco e abre sozinho quando a instalação terminar.',
    slow: 'O Windows está verificando o instalador. Isso pode levar um momento.'
  },

  news: {
    title: (v) => `O Yakala ${v} foi instalado`,
    hint: 'Suas configurações e sua lista de downloads estão do jeito que você deixou.'
  },

  about: {
    title: 'Atualizações',
    upToDate: 'O Yakala está atualizado',
    checking: 'Verificando…',
    never: 'Ainda não verificado',
    lastCheck: (rel) => `Última verificação: ${rel}`,
    check: 'Verificar se há atualizações',
    auto: 'Procurar novas versões automaticamente',
    autoHint:
      'Ao abrir e uma vez por dia, o Yakala procura uma nova versão no GitHub, o site onde ele é publicado. Ele não envia nada sobre você; o GitHub vê o seu endereço IP, como acontece em qualquer site que você visita. Nada é baixado nem instalado até você clicar em “Atualizar”.',
    off: {
      development: 'Uma versão de desenvolvimento não se atualiza sozinha.',
      test: 'O Yakala aberto com um perfil de teste não se atualiza sozinho.',
      'not-installed': 'Este Yakala está rodando sem ter sido instalado, então não pode se atualizar sozinho.',
      'no-key': 'Este Yakala não se atualiza sozinho.'
    }
  },

  blocked: {
    windows: (v, need) => ({
      title: `O Yakala ${v} precisa de um Windows mais novo`,
      hint: `Esta versão precisa do Windows ${need} ou mais recente. O Yakala que você tem continua funcionando.`
    }),
    byHand: (v) => ({
      title: `O Yakala ${v} precisa ser instalado manualmente`,
      hint: 'Para passar para esta versão, baixe o instalador uma vez na página da versão e execute-o. Suas configurações e sua lista de downloads são mantidas.'
    })
  },

  problems: {
    offline: { title: 'Sem conexão com a internet', hint: 'Verifique a sua conexão e tente de novo.' },
    unreachable: { title: 'Não foi possível acessar o GitHub', hint: 'Este site, onde as novas versões são publicadas, não responde, ou a sua rede o bloqueia. Tente de novo daqui a pouco.' },
    'not-found': { title: 'Nenhuma atualização encontrada', hint: 'Os arquivos da nova versão talvez ainda não tenham sido enviados, ou foram removidos. Tente de novo mais tarde.' },
    unreadable: { title: 'Não foi possível ler as informações da atualização', hint: 'Em uma rede de hotel ou de café, talvez você precise fazer login nessa rede primeiro. Depois tente de novo.' },
    untrusted: { title: 'Não foi possível confirmar as informações da atualização', hint: 'Não é certo que elas venham do Yakala, então não foram usadas e nada foi baixado. Se isso continuar por semanas, veja se a página do Yakala no GitHub explica o motivo.' },
    mismatch: { title: 'Não foi possível confirmar o instalador', hint: 'O arquivo baixado não é o que o Yakala publicou: ele pode ter sido danificado no caminho ou alterado. Ele foi excluído sem ser executado. Você pode tentar de novo.' },
    'disk-full': { title: 'Não há espaço suficiente no disco', hint: 'A atualização precisa de mais espaço livre por um tempo. Libere espaço e tente de novo.' },
    'cannot-write': { title: 'Não foi possível salvar o instalador', hint: 'O Yakala não conseguiu gravar na própria pasta; talvez o seu antivírus esteja bloqueando. Tente de novo, ou baixe a nova versão na página da versão e instale você mesmo.' },
    gone: { title: 'O instalador sumiu', hint: 'Talvez o seu antivírus o tenha colocado em quarentena. Tente de novo, ou baixe a nova versão na página da versão e instale você mesmo.' },
    'start-failed': { title: 'Não foi possível iniciar o instalador', hint: 'O Windows ou o seu antivírus pode ter bloqueado o instalador. Você pode baixar a nova versão na página da versão e instalar você mesmo.' },
    'install-failed': { title: 'A atualização não terminou', hint: 'O Yakala continua na versão antiga e nada foi perdido. Tente de novo, ou baixe a nova versão na página da versão e instale você mesmo.' },
    'inside-package': { title: 'O Yakala não pode se atualizar daqui', hint: 'Você precisa reiniciar o Yakala. Clique no botão ao lado deste texto e depois atualize de novo.' }
  },
  diskNeeds: (bytes) => `A atualização precisa de cerca de ${bytes} de espaço livre por um tempo; depois, a maior parte fica livre de novo. Libere espaço e tente de novo.`,

  extensionOld: (browser, version) =>
    `O ${browser} está usando uma versão antiga da extensão (${version}). Feche e abra o navegador uma vez. Se não resolver, reinicie o computador ou clique no botão de recarregar do Yakala na página de extensões do navegador.`
}
