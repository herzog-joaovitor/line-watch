import {
  BOTTLE_VALUE,
  GATEWAY_KEEPS,
  TICK_MS,
  type Incident,
  type PlantEvent,
} from '../../shared/protocol.ts'
import type { Text } from './i18n.tsx'

// The incident report. Plain code on recorded data, so it can't state something that didn't happen.

export interface Report {
  summary: string
  detectedIn: number
  answeredIn: number | null
  total: number
  events: PlantEvent[]
}

export function writeReport(incident: Incident, events: PlantEvent[], text: Text): Report {
  const { lang, t, name, number, money, duration } = text
  const { machine, kind, startedAt, openedAt, acknowledgedAt } = incident
  const end = incident.resolvedAt ?? openedAt
  const english = lang === 'en'
  const total = end - startedAt
  const sentences = [t.past[kind](name(machine))]

  if (
    incident.peak !== null &&
    incident.limit !== null &&
    kind !== 'stopped' &&
    kind !== 'signal'
  ) {
    const digits = kind === 'vibration' ? 1 : 0
    const peak = `${number(incident.peak, digits)} ${t.units[kind]}`
    const limit = `${number(incident.limit, digits)} ${t.units[kind]}`
    sentences.push(
      english
        ? `It reached ${peak}, over its limit of ${limit}.`
        : `Chegou a ${peak}, acima do limite de ${limit}.`,
    )
  }
  sentences.push(
    english
      ? `It took ${duration(total)} from the first sign to normal.`
      : `Foram ${duration(total)} do primeiro indício até voltar ao normal.`,
  )
  if (kind === 'signal') {
    sentences.push(
      english
        ? `The machine kept measuring, and ${incident.recovered} missing readings were recovered.`
        : `A máquina continuou medindo, e ${incident.recovered} leituras que faltavam foram recuperadas.`,
    )
    if (total > GATEWAY_KEEPS * TICK_MS) {
      sentences.push(
        english
          ? 'It only keeps the last ten minutes, so earlier ones may be missing.'
          : 'Ela só guarda os últimos dez minutos, então podem faltar leituras anteriores.',
      )
    }
  }
  const cost = money(incident.lost * BOTTLE_VALUE)
  if (incident.lost > 0) {
    sentences.push(
      english
        ? `The line lost ${number(incident.lost)} bottles in that time, worth ${cost}.`
        : `A linha perdeu ${number(incident.lost)} garrafas nesse tempo, no valor de ${cost}.`,
    )
  } else {
    sentences.push(english ? 'No production was lost.' : 'Nenhuma produção foi perdida.')
  }

  // What the visitor did to cause it, if the log still has it.
  const cause = events.findLast(
    (e) =>
      e.type === (kind === 'signal' ? 'signal_cut' : 'fault') &&
      e.machine === machine &&
      e.at <= openedAt,
  )
  return {
    summary: sentences.join(' '),
    detectedIn: openedAt - startedAt,
    answeredIn: acknowledgedAt === null ? null : acknowledgedAt - openedAt,
    total,
    events: events.filter((e) => e === cause || ('incident' in e && e.incident === incident.id)),
  }
}
