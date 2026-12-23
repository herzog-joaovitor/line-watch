import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import {
  PLAN,
  kindOf,
  lineOf,
  type Actor,
  type Condition,
  type Decision,
  type Kind,
  type Reason,
  type Fault,
  type Incident,
  type IncidentKind,
  type MachineId,
  type MachineState,
  type Metric,
  type PlantEvent,
} from '../../shared/protocol.ts'
import type { OptionId } from '../../shared/plan.ts'

export type Lang = 'en' | 'pt'

const en = {
  tagline: 'Keeps production moving when a machine fails',
  machines: {
    filler: 'Filler',
    capper: 'Capper',
    pasteurizer: 'Pasteurizer',
    labeler: 'Labeler',
    packer: 'Packer',
  } satisfies Record<Kind, string>,
  states: {
    running: 'Running',
    stopped: 'Stopped',
    blocked: 'Waiting for the next machine',
    starved: 'Waiting for bottles',
    idle: 'Ready, no bottles sent',
    service: 'Being repaired',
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

  calm: 'When a machine fails, Line Watch keeps production moving.',
  calmHelp:
    'It moves the work to the healthy lines, speeds them up within safe limits, and shows what that saves. This factory is simulated, so go ahead and break it.',
  watchDemo: 'Show me a failure',
  stopDemo: 'Stop the demo',
  demoNote: 'The demo answers and repairs this by itself.',
  time: 'Time runs 60 times faster here: one second is one minute in the factory.',
  after: 'Fixed, and production is back on plan.',
  afterNoCatchUp: 'Fixed. All lines are running again.',
  afterHelp: (cost: string, without: string) =>
    `This failure cost ${cost}. Without moving the work, it would have cost ${without}.`,
  readReport: 'Read the report',
  suspicious: 'Something may be wrong.',
  watching:
    'The alarm needs three bad readings in a row, or three minutes of silence, so one odd value can’t set it off.',
  catchingUp: (n: string) => `Making up for lost production: ${n} bottles to go.`,
  reserving: (line: number) => `Getting ahead before line ${line} stops for maintenance.`,
  servicing: (line: number) => `Line ${line} is stopped for planned maintenance.`,
  blind: (line: number) =>
    `Line Watch can’t see this machine, so it keeps line ${line} going but won’t speed it up.`,
  unattended: 'The autopilot is off, so every line keeps its normal speed.',
  planMaintenance: (line: number) => `Plan maintenance on line ${line}`,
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
    acknowledged:
      'Start the repair when you are ready. The line is emptied first, so nothing in it is spoiled.',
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
  ofPlan: (plan: number) => `of ${plan} planned`,
  behind: 'Behind plan',
  ahead: 'Ahead of plan',
  bottles: 'bottles',
  savedSoFar: 'Saved so far',

  limit: 'Limit',
  limitOf: (metric: string) => `${metric} limit`,
  raise: 'Raise',
  lower: 'Lower',
  managerLimits: 'Only a manager can change the limits.',
  now: 'now',
  minutesAgo: (m: number) => `${m} min ago`,
  chartLabel: (metric: string, value: string, limit: string) =>
    `${metric} over the last two hours. Now ${value}, limit ${limit}.`,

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
  actors: { operator: 'Operator', manager: 'Manager', visitor: 'Visitor', system: 'Line Watch' },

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

  line: (n: number) => `Line ${n}`,
  /** A machine in the middle of a sentence. */
  machineOn: (machine: string, line: number) => `line ${line} ${machine}`,
  conditions: {
    ok: 'Healthy',
    warm: 'Close to a limit, so it isn’t sped up',
    blind: 'A machine isn’t reporting, so it isn’t sped up',
    restarting: 'Repaired, starting slowly',
    hot: 'Running hot, slowed to protect it',
    worn: 'Worn, can only run slowly',
    draining: 'Emptying before it stops',
    service: 'Stopped for repair',
    stopped: 'Stopped, gets no bottles',
  } satisfies Record<Condition, string>,
  speedOf: (max: number) => `of ${max} bottles a minute`,

  reasons: {
    normal: () => 'Every line is back to its normal speed.',
    catch_up: () => 'Every line runs faster to make up for lost production.',
    reserve: (line: number) => `Getting ahead before line ${line} stops for maintenance.`,
    stopped: (line: number) => `Line ${line} stopped, so its bottles go to the others.`,
    service: (line: number) => `Line ${line} is emptied and stopped for the work.`,
    hot: (line: number) => `Line ${line} runs hot, so it was slowed before it shuts itself off.`,
    worn: (line: number) => `Line ${line} can only run slowly, so it gets fewer bottles.`,
    restarting: (line: number) => `Line ${line} is repaired and starts slowly.`,
  } satisfies Record<Reason, (line: number) => string>,
  speeds: (list: string) => `The lines now run at ${list}`,
  planMet: 'enough for the whole plan.',
  planShort: (n: number, plan: number) => `${n} of the ${plan} bottles planned each minute.`,

  value: {
    title: 'What moving the work saves',
    without: 'Lost without Line Watch',
    with: 'Lost with Line Watch',
    saved: 'Saved',
    how: 'A twin of this factory gets the same failures and repairs at the same moments, but keeps every line at its normal speed. The difference is the saving.',
    here: 'Bottles a minute, with Line Watch',
    twin: 'Without it',
    chart: (here: string, twin: string) =>
      `Bottles made each minute over the last two hours. Now ${here} with Line Watch and ${twin} without it.`,
  },
  options: {
    now: (line: number) => `Ways to handle line ${line}, and what each one loses`,
    ifStops: (line: number) => `If line ${line} stopped now, what would each choice lose?`,
    names: {
      nothing: 'Keep every line as it is',
      share: 'Speed up the other lines',
      catch_up: 'Speed them up, then catch up',
      wait: 'Run slowly for an hour, then repair',
    } satisfies Record<OptionId, string>,
    notes: {
      nothing: 'The missing bottles are never made.',
      share: 'Most of the work moves, the rest is lost.',
      catch_up: 'What is missing is made after the repair.',
      wait: 'More rejected bottles, and it may still fail.',
    } satisfies Record<OptionId, string>,
    best: 'Cheapest one your rules allow. This is what Line Watch does.',
    forbidden: 'Your rules don’t allow it.',
    loses: (cost: string) => `Loses ${cost}`,
    never: 'Doesn’t recover',
    backIn: (minutes: string) => `Back on plan ${minutes} min after`,
    basis:
      'Estimates for a 20-minute repair starting now. A bottle not made loses R$2.40, one thrown away R$0.90 of material.',
  },
  rules: {
    title: 'What Line Watch may do by itself',
    autopilot: 'Move work between lines',
    autopilotHelp: 'When off, it only warns you and every line keeps its speed.',
    catchUp: 'Catch up after a stop',
    catchUpHelp: 'Turn it off if late bottles are no use to you.',
    maxSpeed: 'Fastest speed allowed',
    maxSpeedHelp: (normal: number, rated: number) =>
      `Normal is ${normal}. The machines are built for up to ${rated}, and it never goes past that.`,
    managerOnly: 'Only a manager can change these.',
    beManager: 'Switch to manager',
  },
  how: {
    title: 'How it keeps production moving',
    steps: [
      [
        'Notice',
        'Every machine reports its temperature, vibration and speed each minute. Three bad readings in a row raise an alarm.',
      ],
      [
        'Protect',
        'A hot machine is slowed down before it shuts itself off. A line that stopped gets no more bottles.',
      ],
      [
        'Move the work',
        'The healthy lines speed up to cover what is missing, but never past the speed they are built for.',
      ],
      [
        'Recover',
        'The line is emptied before the repair, so nothing is spoiled. Then all three catch up with the plan.',
      ],
    ] as [string, string][],
  },

  madeBy: 'Built by',
  source: 'Source code',
}

type Words = typeof en

const pt: Words = {
  tagline: 'Mantém a produção quando uma máquina falha',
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
    idle: 'Pronta, sem garrafas',
    service: 'Em conserto',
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

  calm: 'Quando uma máquina falha, o Line Watch mantém a produção.',
  calmHelp:
    'Ele passa o trabalho para as linhas boas, acelera cada uma dentro de limites seguros e mostra quanto isso economiza. Esta fábrica é simulada, então pode quebrar.',
  watchDemo: 'Mostrar uma falha',
  stopDemo: 'Parar a demonstração',
  demoNote: 'A demonstração responde e conserta sozinha.',
  time: 'Aqui o tempo passa 60 vezes mais rápido: um segundo é um minuto na fábrica.',
  after: 'Resolvido, e a produção voltou ao plano.',
  afterNoCatchUp: 'Resolvido. Todas as linhas voltaram a funcionar.',
  afterHelp: (cost, without) =>
    `Esta falha custou ${cost}. Sem passar o trabalho para as outras linhas, teria custado ${without}.`,
  readReport: 'Ler o relatório',
  suspicious: 'Pode haver um problema.',
  watching:
    'O alarme exige três leituras ruins seguidas, ou três minutos de silêncio, para que um valor estranho não o dispare.',
  catchingUp: (n) => `Recuperando a produção perdida: faltam ${n} garrafas.`,
  reserving: (line) => `Adiantando a produção antes de parar a linha ${line} para manutenção.`,
  servicing: (line) => `A linha ${line} está parada para a manutenção planejada.`,
  blind: (line) =>
    `O Line Watch não enxerga esta máquina, então mantém a linha ${line} mas não a acelera.`,
  unattended: 'O piloto automático está desligado, então cada linha mantém a velocidade normal.',
  planMaintenance: (line) => `Planejar manutenção na linha ${line}`,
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
    acknowledged:
      'Comece o conserto quando quiser. A linha é esvaziada antes, para não estragar nada.',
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
  ofPlan: (plan) => `de ${plan} planejadas`,
  behind: 'Atrás do plano',
  ahead: 'À frente do plano',
  bottles: 'garrafas',
  savedSoFar: 'Economia até agora',

  limit: 'Limite',
  limitOf: (metric) => `Limite de ${metric.toLowerCase()}`,
  raise: 'Aumentar',
  lower: 'Diminuir',
  managerLimits: 'Só um gestor pode mudar os limites.',
  now: 'agora',
  minutesAgo: (m) => `há ${m} min`,
  chartLabel: (metric, value, limit) =>
    `${metric} nas últimas duas horas. Agora ${value}, limite ${limit}.`,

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
  actors: { operator: 'Operador', manager: 'Gestor', visitor: 'Visitante', system: 'Line Watch' },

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

  line: (n) => `Linha ${n}`,
  machineOn: (machine, line) => `${machine} da linha ${line}`,
  conditions: {
    ok: 'Funcionando bem',
    warm: 'Perto de um limite, então não acelera',
    blind: 'Uma máquina não responde, então não acelera',
    restarting: 'Consertada, voltando devagar',
    hot: 'Quente, mais lenta para se proteger',
    worn: 'Gasta, só funciona devagar',
    draining: 'Esvaziando antes de parar',
    service: 'Parada para conserto',
    stopped: 'Parada, não recebe garrafas',
  },
  speedOf: (max) => `de ${max} garrafas por minuto`,

  reasons: {
    normal: () => 'Todas as linhas voltaram à velocidade normal.',
    catch_up: () => 'Todas as linhas aceleram para recuperar a produção perdida.',
    reserve: (line) => `Adiantando a produção antes de parar a linha ${line} para manutenção.`,
    stopped: (line) => `A linha ${line} parou, então as garrafas dela vão para as outras.`,
    service: (line) => `A linha ${line} é esvaziada e parada para o serviço.`,
    hot: (line) => `A linha ${line} está quente e foi desacelerada antes que se desligasse.`,
    worn: (line) => `A linha ${line} só funciona devagar, então recebe menos garrafas.`,
    restarting: (line) => `A linha ${line} foi consertada e volta devagar.`,
  },
  speeds: (list) => `As linhas agora fazem ${list}`,
  planMet: 'o suficiente para todo o plano.',
  planShort: (n, plan) => `${n} das ${plan} garrafas planejadas por minuto.`,

  value: {
    title: 'Quanto se economiza passando o trabalho',
    without: 'Perda sem o Line Watch',
    with: 'Perda com o Line Watch',
    saved: 'Economia',
    how: 'Uma gêmea desta fábrica sofre as mesmas falhas e consertos nos mesmos momentos, mas mantém cada linha na velocidade normal. A diferença é a economia.',
    here: 'Garrafas por minuto, com o Line Watch',
    twin: 'Sem ele',
    chart: (here, twin) =>
      `Garrafas feitas por minuto nas últimas duas horas. Agora ${here} com o Line Watch e ${twin} sem ele.`,
  },
  options: {
    now: (line) => `Formas de lidar com a linha ${line}, e quanto cada uma perde`,
    ifStops: (line) => `Se a linha ${line} parasse agora, quanto cada escolha perderia?`,
    names: {
      nothing: 'Manter todas as linhas como estão',
      share: 'Acelerar as outras linhas',
      catch_up: 'Acelerar as outras e depois recuperar',
      wait: 'Seguir devagar por uma hora e então consertar',
    },
    notes: {
      nothing: 'As garrafas que faltam nunca são feitas.',
      share: 'A maior parte do trabalho muda de linha, o resto se perde.',
      catch_up: 'O que falta é feito depois do conserto.',
      wait: 'Mais garrafas rejeitadas, e ainda pode falhar.',
    },
    best: 'A mais barata que as suas regras permitem. É o que o Line Watch faz.',
    forbidden: 'As suas regras não permitem.',
    loses: (cost) => `Perde ${cost}`,
    never: 'Não recupera',
    backIn: (minutes) => `De volta ao plano ${minutes} min depois`,
    basis:
      'Estimativas para um conserto de 20 minutos começando agora. Uma garrafa não feita perde R$ 2,40, e uma jogada fora, R$ 0,90 de material.',
  },
  rules: {
    title: 'O que o Line Watch pode fazer sozinho',
    autopilot: 'Passar trabalho entre as linhas',
    autopilotHelp: 'Desligado, ele só avisa e cada linha mantém a velocidade.',
    catchUp: 'Recuperar depois de uma parada',
    catchUpHelp: 'Desligue se garrafas atrasadas não servem para você.',
    maxSpeed: 'Velocidade máxima permitida',
    maxSpeedHelp: (normal, rated) =>
      `O normal é ${normal}. As máquinas foram feitas para até ${rated}, e ele nunca passa disso.`,
    managerOnly: 'Só um gestor pode mudar isto.',
    beManager: 'Mudar para gestor',
  },
  how: {
    title: 'Como a produção continua',
    steps: [
      [
        'Perceber',
        'Cada máquina informa temperatura, vibração e velocidade a cada minuto. Três leituras ruins seguidas disparam um alarme.',
      ],
      [
        'Proteger',
        'Uma máquina quente é desacelerada antes que se desligue. Uma linha parada não recebe mais garrafas.',
      ],
      [
        'Passar o trabalho',
        'As linhas boas aceleram para cobrir o que falta, mas nunca além da velocidade para a qual foram feitas.',
      ],
      [
        'Recuperar',
        'A linha é esvaziada antes do conserto, para não estragar nada. Depois as três alcançam o plano.',
      ],
    ],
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
  /** The same at the start of a sentence or as a title. */
  label: (id: MachineId) => string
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
  const t = WORDS[lang]
  const name = (id: MachineId) => t.machineOn(t.machines[kindOf(id)].toLowerCase(), lineOf(id))
  return {
    lang,
    setLang,
    t,
    name,
    label: (id) => name(id).replace(/^./, (c) => c.toUpperCase()),
    number,
    money: (value) => value.toLocaleString(locale, { style: 'currency', currency: 'BRL' }),
    about: (value) =>
      value.toLocaleString(locale, {
        style: 'currency',
        currency: 'BRL',
        maximumFractionDigits: 0,
      }),
    // One real second is a minute in the factory.
    duration: (ms) => {
      const m = Math.max(0, Math.round(ms / 1000))
      return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`
    },
    clock: (at) => {
      const m = Math.floor(at / 1000) % 1440
      return [Math.floor(m / 60), m % 60].map((n) => String(n).padStart(2, '0')).join(':')
    },
  }
}

/** Why the lines run at the speeds they do, and whether that is enough. */
export function explain({ reason, line, speeds }: Decision, { lang, t }: Text): string {
  const why = t.reasons[reason](line ?? 0)
  if (reason === 'normal') return why
  const rounded = speeds.map(Math.round)
  const list = `${rounded.slice(0, -1).join(', ')} ${lang === 'pt' ? 'e' : 'and'} ${rounded.at(-1)}`
  const total = rounded.reduce((a, b) => a + b, 0)
  return `${why} ${t.speeds(list)}, ${total >= PLAN ? t.planMet : t.planShort(total, PLAN)}`
}

/** One line of the log, as a sentence. */
export function describe(event: PlantEvent, text: Text): string {
  const { lang, t, name, label, number } = text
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
        ? `${label(event.machine)}: ${what[event.fault][0]}.`
        : `${label(event.machine)}: ${what[event.fault][1].toLowerCase()}.`
    }
    case 'signal_cut':
      return english
        ? `${label(event.machine)}: signal cut.`
        : `${label(event.machine)}: sinal cortado.`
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
    case 'decision':
      return explain(event, text)
    case 'policy': {
      const { autopilot, maxSpeed, catchUp } = event
      if (!autopilot) return english ? 'Turned the autopilot off.' : 'Desligou o piloto automático.'
      return english
        ? `Rules: speeds up to ${maxSpeed}, ${catchUp ? 'catching up' : 'not catching up'} after a stop.`
        : `Regras: velocidade até ${maxSpeed}, ${catchUp ? 'recuperando' : 'sem recuperar'} depois de uma parada.`
    }
    case 'maintenance': {
      const steps = {
        planned: ['Maintenance planned in 30 min', 'Manutenção planejada para daqui a 30 min'],
        postponed: [
          'Maintenance postponed until the repairs are done',
          'Manutenção adiada até terminarem os consertos',
        ],
        started: ['Maintenance started', 'Manutenção iniciada'],
        done: ['Maintenance finished', 'Manutenção concluída'],
      }[event.step]
      return `${t.line(event.line)}: ${steps[english ? 0 : 1]!.replace(/^./, (c) => c.toLowerCase())}.`
    }
    case 'limit': {
      const unit = t.units[event.metric]
      const digits = event.metric === 'vibration' ? 1 : 0
      const [from, to] = [number(event.from, digits), number(event.to, digits)]
      const what = `${label(event.machine)}, ${t.limitOf(t.metrics[event.metric]).toLowerCase()}`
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
