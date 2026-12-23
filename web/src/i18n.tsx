import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import type {
  Actor,
  Fault,
  Incident,
  IncidentKind,
  MachineId,
  MachineState,
  Metric,
  PlantEvent,
} from '../../shared/protocol.ts'

export type Lang = 'en' | 'pt'

const en = {
  tagline: 'Simulated bottling line',
  machines: {
    filler: 'Filler',
    capper: 'Capper',
    pasteurizer: 'Pasteurizer',
    labeler: 'Labeler',
    packer: 'Packer',
  } satisfies Record<MachineId, string>,
  states: {
    running: 'Running',
    stopped: 'Stopped',
    blocked: 'Waiting for the next machine',
    starved: 'Waiting for bottles',
  } satisfies Record<MachineState, string>,
  noSignal: 'No signal',
  noSignalFor: (s: string) => `No signal for ${s}`,
  metrics: { temperature: 'Temperature', vibration: 'Vibration' } satisfies Record<Metric, string>,
  units: { temperature: '°C', vibration: 'mm/s' } satisfies Record<Metric, string>,
  role: { label: 'View as', operator: 'Operator', manager: 'Manager' },
  viewers: (n: number) => `${n} screens connected`,
  invite: 'Open on another screen',
  inviteHelp: 'This link opens the same factory as an operator. Try it on your phone.',
  copy: 'Copy link',
  copied: 'Link copied',
  close: 'Close',
  connecting: 'Starting your factory',
  reconnecting: 'Connection lost. Reconnecting. The factory keeps its place.',
  busy: 'All factories are in use right now. Try again in a few minutes.',
  limited: 'Too many new factories from this network. Try again in a minute.',
  closed: 'This factory has closed. They are cleared after a day without visitors.',
  startOwn: 'Start my own',
  tryAgain: 'Try again',

  calm: 'The line is running normally.',
  calmHelp: (cost: string) =>
    `When one machine fails, the whole line stops and loses ${cost} a minute. Line Watch names the machine to fix, so nobody has to search for it. This factory is simulated, so break something.`,
  after: 'Fixed. The line is running again.',
  readReport: 'Read the report',
  suspicious: 'Checking for a problem.',
  watching:
    'The alarm needs three bad readings in a row, or three seconds of silence, so one odd value can’t set it off.',
  break: {
    overheat: (m: string) => `Overheat the ${m}`,
    bearing: (m: string) => `Wear out the ${m} bearing`,
    jam: (m: string) => `Jam the ${m}`,
    signal: (m: string) => `Cut the ${m} signal`,
  } satisfies Record<Fault | 'signal', (m: string) => string>,
  breakShort: {
    overheat: 'Overheat it',
    bearing: 'Wear out its bearing',
    jam: 'Jam it',
    signal: 'Cut its signal',
  } satisfies Record<Fault | 'signal', string>,
  breakThis: 'Break this machine',
  alreadyBroken: 'This machine already has a fault. Repair it first.',

  problem: {
    temperature: (m: string) => `The ${m} is overheating.`,
    vibration: (m: string) => `The ${m} is vibrating too much.`,
    stopped: (m: string) => `The ${m} has stopped.`,
    signal: (m: string) => `The ${m} went silent.`,
  } satisfies Record<IncidentKind, (m: string) => string>,
  /** The same problems once they are over, for the report. */
  past: {
    temperature: (m: string) => `The ${m} overheated.`,
    vibration: (m: string) => `The ${m} vibrated too much.`,
    stopped: (m: string) => `The ${m} stopped.`,
    signal: (m: string) => `The ${m} went silent.`,
  } satisfies Record<IncidentKind, (m: string) => string>,
  kinds: {
    temperature: 'overheating',
    vibration: 'vibration',
    stopped: 'stopped',
    signal: 'no signal',
  } satisfies Record<IncidentKind, string>,
  next: {
    open: 'Acknowledge it so everyone knows somebody is on it.',
    acknowledged: 'The machine is ready to be repaired.',
    acknowledgedSignal: 'Reconnect it. It has been saving its readings meanwhile.',
    repairing: 'Repairing. The incident closes when the readings are back to normal.',
    managerOpen: 'Choose who goes. Only an operator can acknowledge and repair.',
    managerWait: 'The operator is on it.',
  },
  acknowledge: 'Acknowledge',
  repair: 'Repair',
  reconnect: 'Reconnect',
  assign: (who: string) => `Send ${who}`,
  assignedTo: (who: string) => `${who} is on the way`,
  beOperator: 'Switch to operator',
  moreProblems: (n: number) => (n === 1 ? 'and 1 more problem' : `and ${n} more problems`),

  rate: 'Bottles a minute',
  lostBottles: 'Bottles lost',
  lostValue: 'Lost production',

  limit: 'Limit',
  limitOf: (metric: string) => `${metric} limit`,
  raise: 'Raise',
  lower: 'Lower',
  managerLimits: 'Only a manager can change the limits.',
  now: 'now',
  secondsAgo: (s: number) => `${s} s ago`,
  chartLabel: (metric: string, value: string, limit: string) =>
    `${metric} over the last three minutes. Now ${value}, limit ${limit}.`,

  incidents: 'Incidents',
  noIncidents: 'No incidents yet.',
  status: {
    open: 'Needs an answer',
    acknowledged: 'Acknowledged',
    repairing: 'Repairing',
    resolved: 'Resolved',
  } satisfies Record<Incident['status'], string>,
  report: 'Report',
  show: 'Show',
  log: 'What happened',
  actors: { operator: 'Operator', manager: 'Manager', visitor: 'Visitor', system: 'System' },

  reportTitle: (n: number) => `Incident ${n}`,
  reportNote: 'Written by code from the recorded data, without AI.',
  detected: 'Detected in',
  answered: 'Answered in',
  solved: 'Total time',
  timeline: 'Timeline',
  readingsAround: (m: string) => `${m} readings around the incident`,
  readingsFailed: 'The readings are no longer stored. They are kept for an hour.',
  signOff: 'Sign off',
  signedOff: 'Signed off by the manager',
  signOffHelp: 'A manager signs off finished incidents.',
  print: 'Print',

  saving: {
    ifFails: (m: string) =>
      `If the ${m} fails, Line Watch says so. Without it, somebody has to search.`,
    found: (m: string, time: string) =>
      `Line Watch named the ${m} ${time} after the first bad reading. Without it, somebody has to search.`,
    search:
      'All they know is that bottles stopped coming out, so they walk back from the end of the line. It stays stopped until they find the cause.',
    check: (n: number) => `Check ${n}`,
    checking: 'Would be checking now',
    notYet: 'Not checked yet',
    notIt: 'Checked, not the cause',
    foundHere: 'Cause found',
    gone: (cost: string) => `${cost} lost by then`,
    lostWith: 'Lost with Line Watch',
    lostWithout: 'Lost without it',
    saved: 'Saved by not searching',
    sum: (checks: number, minutes: string, cost: string) =>
      `${checks} ${checks === 1 ? 'machine' : 'machines'} × ${minutes} min × ${cost} a minute`,
    year: 'Saved in a year',
    minutes: (n: number) => `${n} min to check a machine`,
    stops: (n: number) => (n === 1 ? '1 stop a month' : `${n} stops a month`),
    assumption:
      'These two numbers are assumptions, so set your own. The year assumes any machine is equally likely to fail.',
    after: (withIt: string, without: string) =>
      `This stop cost ${withIt}. Searching for the cause would have made it about ${without}.`,
    inTime: (without: string) =>
      `The alarm came early enough to fix it before any production was lost. Searching for the cause would have cost about ${without}.`,
    report: 'Estimated saving',
    reportText: (m: string, checks: number, time: string, cost: string) =>
      `Finding the ${m} by hand means checking ${checks} ${checks === 1 ? 'machine' : 'machines'}, about ${time} more with the line stopped. Knowing the cause at once saved about ${cost}.`,
  },

  madeBy: 'Built by',
  source: 'Source code',
}

type Words = typeof en

const pt: Words = {
  tagline: 'Linha de envase simulada',
  machines: {
    filler: 'Enchedora',
    capper: 'Tampadora',
    pasteurizer: 'Pasteurizadora',
    labeler: 'Rotuladora',
    packer: 'Encaixotadora',
  },
  states: {
    running: 'Funcionando',
    stopped: 'Parada',
    blocked: 'Esperando a próxima máquina',
    starved: 'Esperando garrafas',
  },
  noSignal: 'Sem sinal',
  noSignalFor: (s) => `Sem sinal há ${s}`,
  metrics: { temperature: 'Temperatura', vibration: 'Vibração' },
  units: { temperature: '°C', vibration: 'mm/s' },
  role: { label: 'Ver como', operator: 'Operador', manager: 'Gestor' },
  viewers: (n) => `${n} telas conectadas`,
  invite: 'Abrir em outra tela',
  inviteHelp: 'Este link abre a mesma fábrica como operador. Experimente no celular.',
  copy: 'Copiar link',
  copied: 'Link copiado',
  close: 'Fechar',
  connecting: 'Ligando a sua fábrica',
  reconnecting: 'Conexão perdida. Reconectando. A fábrica continua de onde parou.',
  busy: 'Todas as fábricas estão em uso. Tente de novo em alguns minutos.',
  limited: 'Muitas fábricas novas nesta rede. Tente de novo em um minuto.',
  closed: 'Esta fábrica fechou. Elas são apagadas após um dia sem visitas.',
  startOwn: 'Abrir a minha',
  tryAgain: 'Tentar de novo',

  calm: 'A linha está funcionando normalmente.',
  calmHelp: (cost) =>
    `Quando uma máquina falha, a linha inteira para e perde ${cost} por minuto. O Line Watch aponta qual consertar, então ninguém precisa procurar. Esta fábrica é simulada, então pode quebrar à vontade.`,
  after: 'Resolvido. A linha voltou a funcionar.',
  readReport: 'Ler o relatório',
  suspicious: 'Verificando se há um problema.',
  watching:
    'O alarme exige três leituras ruins seguidas, ou três segundos de silêncio, para que um valor estranho não o dispare.',
  break: {
    overheat: (m) => `Superaquecer a ${m}`,
    bearing: (m) => `Gastar o rolamento da ${m}`,
    jam: (m) => `Travar a ${m}`,
    signal: (m) => `Cortar o sinal da ${m}`,
  },
  breakShort: {
    overheat: 'Superaquecer',
    bearing: 'Gastar o rolamento',
    jam: 'Travar',
    signal: 'Cortar o sinal',
  },
  breakThis: 'Quebrar esta máquina',
  alreadyBroken: 'Esta máquina já tem um defeito. Conserte primeiro.',

  problem: {
    temperature: (m) => `A ${m} está superaquecendo.`,
    vibration: (m) => `A ${m} está vibrando demais.`,
    stopped: (m) => `A ${m} parou.`,
    signal: (m) => `A ${m} ficou sem sinal.`,
  },
  past: {
    temperature: (m) => `A ${m} superaqueceu.`,
    vibration: (m) => `A ${m} vibrou demais.`,
    stopped: (m) => `A ${m} parou.`,
    signal: (m) => `A ${m} ficou sem sinal.`,
  },
  kinds: {
    temperature: 'superaquecimento',
    vibration: 'vibração',
    stopped: 'parada',
    signal: 'sem sinal',
  },
  next: {
    open: 'Assuma o problema para todos saberem que alguém está cuidando.',
    acknowledged: 'A máquina está pronta para o conserto.',
    acknowledgedSignal: 'Reconecte. Ela guardou as leituras enquanto isso.',
    repairing: 'Consertando. O incidente fecha quando as leituras voltarem ao normal.',
    managerOpen: 'Escolha quem vai. Só um operador pode assumir e consertar.',
    managerWait: 'O operador está cuidando disso.',
  },
  acknowledge: 'Assumir',
  repair: 'Consertar',
  reconnect: 'Reconectar',
  assign: (who) => `Enviar ${who}`,
  assignedTo: (who) => `${who} está a caminho`,
  beOperator: 'Mudar para operador',
  moreProblems: (n) => (n === 1 ? 'e mais 1 problema' : `e mais ${n} problemas`),

  rate: 'Garrafas por minuto',
  lostBottles: 'Garrafas perdidas',
  lostValue: 'Produção perdida',

  limit: 'Limite',
  limitOf: (metric) => `Limite de ${metric.toLowerCase()}`,
  raise: 'Aumentar',
  lower: 'Diminuir',
  managerLimits: 'Só um gestor pode mudar os limites.',
  now: 'agora',
  secondsAgo: (s) => `há ${s} s`,
  chartLabel: (metric, value, limit) =>
    `${metric} nos últimos três minutos. Agora ${value}, limite ${limit}.`,

  incidents: 'Incidentes',
  noIncidents: 'Nenhum incidente ainda.',
  status: {
    open: 'Precisa de resposta',
    acknowledged: 'Assumido',
    repairing: 'Em conserto',
    resolved: 'Resolvido',
  },
  report: 'Relatório',
  show: 'Mostrar',
  log: 'O que aconteceu',
  actors: { operator: 'Operador', manager: 'Gestor', visitor: 'Visitante', system: 'Sistema' },

  reportTitle: (n) => `Incidente ${n}`,
  reportNote: 'Escrito por código a partir dos dados gravados, sem IA.',
  detected: 'Detectado em',
  answered: 'Respondido em',
  solved: 'Tempo total',
  timeline: 'Linha do tempo',
  readingsAround: (m) => `Leituras da ${m} em torno do incidente`,
  readingsFailed: 'As leituras não estão mais guardadas. Elas ficam por uma hora.',
  signOff: 'Aprovar',
  signedOff: 'Aprovado pelo gestor',
  signOffHelp: 'Um gestor aprova os incidentes concluídos.',
  print: 'Imprimir',

  saving: {
    ifFails: (m) => `Se a ${m} falhar, o Line Watch avisa. Sem ele, alguém precisa procurar.`,
    found: (m, time) =>
      `O Line Watch apontou a ${m} ${time} após a primeira leitura ruim. Sem ele, alguém precisa procurar.`,
    search:
      'A pessoa só sabe que pararam de sair garrafas, então volta do fim da linha até o começo. Tudo fica parado até ela achar a causa.',
    check: (n) => `Verificação ${n}`,
    checking: 'Estaria verificando agora',
    notYet: 'Ainda não verificada',
    notIt: 'Verificada, não é a causa',
    foundHere: 'Causa encontrada',
    gone: (cost) => `${cost} perdidos até aqui`,
    lostWith: 'Perda com o Line Watch',
    lostWithout: 'Perda sem ele',
    saved: 'Economia por não procurar',
    sum: (checks, minutes, cost) =>
      `${checks} ${checks === 1 ? 'máquina' : 'máquinas'} × ${minutes} min × ${cost} por minuto`,
    year: 'Economia em um ano',
    minutes: (n) => `${n} min para verificar uma máquina`,
    stops: (n) => (n === 1 ? '1 parada por mês' : `${n} paradas por mês`),
    assumption:
      'Estes dois números são suposições, então use os seus. O ano supõe que qualquer máquina tem a mesma chance de falhar.',
    after: (withIt, without) =>
      `Esta parada custou ${withIt}. Procurar a causa teria elevado o custo para cerca de ${without}.`,
    inTime: (without) =>
      `O alarme veio a tempo de consertar antes de perder produção. Procurar a causa teria custado cerca de ${without}.`,
    report: 'Economia estimada',
    reportText: (m, checks, time, cost) =>
      `Encontrar a ${m} sem ajuda exige verificar ${checks} ${checks === 1 ? 'máquina' : 'máquinas'}, cerca de ${time} a mais com a linha parada. Saber a causa na hora economizou cerca de ${cost}.`,
  },

  madeBy: 'Feito por',
  source: 'Código-fonte',
}

export const WORDS: Record<Lang, Words> = { en, pt }

export interface Text {
  lang: Lang
  setLang: (lang: Lang) => void
  t: Words
  /** Machine name as used in the middle of a sentence. */
  name: (id: MachineId) => string
  number: (value: number, digits?: number) => string
  money: (value: number) => string
  /** Without cents, for estimates. */
  about: (value: number) => string
  duration: (ms: number) => string
  clock: (at: number) => string
}

export function makeText(lang: Lang, setLang: (lang: Lang) => void = () => {}): Text {
  const locale = lang === 'pt' ? 'pt-BR' : 'en-US'
  const number = (value: number, digits = 0) =>
    value.toLocaleString(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits })
  return {
    lang,
    setLang,
    t: WORDS[lang],
    name: (id) => WORDS[lang].machines[id].toLowerCase(),
    number,
    money: (value) => value.toLocaleString(locale, { style: 'currency', currency: 'BRL' }),
    about: (value) =>
      value.toLocaleString(locale, {
        style: 'currency',
        currency: 'BRL',
        maximumFractionDigits: 0,
      }),
    duration: (ms) => {
      const s = Math.max(0, Math.round(ms / 1000))
      return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`
    },
    clock: (at) => new Date(at).toLocaleTimeString(locale, { hour12: false }),
  }
}

/** One line of the log, as a sentence. */
export function describe(event: PlantEvent, { lang, t, name, number }: Text): string {
  const english = lang === 'en'
  switch (event.type) {
    case 'started':
      return english ? 'The factory started.' : 'A fábrica começou a funcionar.'
    case 'fault': {
      const what: Record<Fault, [string, string]> = {
        overheat: ['cooling failed', 'O resfriamento falhou'],
        bearing: ['bearing started to wear out', 'O rolamento começou a gastar'],
        jam: ['jammed', 'Travou'],
      }
      return english
        ? `${t.machines[event.machine]}: ${what[event.fault][0]}.`
        : `${t.machines[event.machine]}: ${what[event.fault][1].toLowerCase()}.`
    }
    case 'signal_cut':
      return english
        ? `${t.machines[event.machine]}: signal cut.`
        : `${t.machines[event.machine]}: sinal cortado.`
    case 'opened':
      return english
        ? `Alarm: ${t.problem[event.kind](name(event.machine))}`
        : `Alarme: ${t.problem[event.kind](name(event.machine))}`
    case 'acknowledged':
      return english ? 'Acknowledged the alarm.' : 'Assumiu o alarme.'
    case 'assigned':
      return english ? `Sent ${event.to}.` : `Enviou ${event.to}.`
    case 'repair_started':
      return english
        ? `Started working on the ${name(event.machine)}.`
        : `Começou a trabalhar na ${name(event.machine)}.`
    case 'resolved':
      if (event.recovered > 0) {
        return english
          ? `Signal back. ${event.recovered} missing readings recovered.`
          : `O sinal voltou. ${event.recovered} leituras recuperadas.`
      }
      return english ? 'Back to normal.' : 'De volta ao normal.'
    case 'signed_off':
      return english ? 'Signed off the report.' : 'Aprovou o relatório.'
    case 'limit': {
      const unit = t.units[event.metric]
      const digits = event.metric === 'vibration' ? 1 : 0
      const [from, to] = [number(event.from, digits), number(event.to, digits)]
      const what = `${t.machines[event.machine]}, ${t.limitOf(t.metrics[event.metric]).toLowerCase()}`
      return english
        ? `${what}: ${from} to ${to} ${unit}.`
        : `${what}: de ${from} para ${to} ${unit}.`
    }
  }
}

export const actorOf = (actor: Actor, { t }: Text) => t.actors[actor]

const Context = createContext<Text>(makeText('en'))
export const useText = () => useContext(Context)

function initialLang(): Lang {
  try {
    const saved = localStorage.getItem('lang')
    if (saved === 'en' || saved === 'pt') return saved
  } catch {
    // Storage refused: use the browser's language.
  }
  return navigator.language.toLowerCase().startsWith('pt') ? 'pt' : 'en'
}

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [lang, setLang] = useState<Lang>(initialLang)
  useEffect(() => {
    document.documentElement.lang = lang === 'pt' ? 'pt-BR' : 'en'
    try {
      localStorage.setItem('lang', lang)
    } catch {
      // Nothing to do: the choice lasts until the page closes.
    }
  }, [lang])
  return <Context value={makeText(lang, setLang)}>{children}</Context>
}
