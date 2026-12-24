import { useState, type ReactNode, type Ref } from 'react'
import {
  FAULTS,
  HISTORY,
  LINES,
  SPECS,
  kindOf,
  limitsOf,
  lineOf,
  machinesOf,
  type Command,
  type Fault,
  type Kind,
  type MachineId,
  type Metric,
} from '../../shared/protocol.ts'
import { Chart } from './Chart.tsx'
import { useText } from './i18n.tsx'
import { Choice, Mark, NextStep, nextHelp, serverNow } from './parts.tsx'
import { activeIncidents, closeness, lookOf, waitingForAlarm, type PlantView } from './plant.ts'

// The factory as a map: three belts with the same five machines. Pick one, then choose what goes wrong.

const METRICS: Metric[] = ['temperature', 'vibration']

export type Trouble = Fault | 'signal'
const TROUBLES: Trouble[] = [...FAULTS, 'signal']
export const breakCommand = (machine: MachineId, what: Trouble): Command =>
  what === 'signal' ? { type: 'cut_signal', machine } : { type: 'fault', machine, fault: what }

type Send = (command: Command) => void

export function Machines(props: {
  ref: Ref<HTMLElement>
  view: PlantView
  selected: MachineId
  onSelect: (id: MachineId) => void
  send: Send
}) {
  const { ref, view, selected, onSelect, send } = props
  const { t } = useText()
  return (
    <section className="inspect" ref={ref} aria-labelledby="machines-title">
      <header>
        <h2 id="machines-title">{t.machinesTitle}</h2>
        <p>{t.machinesHelp}</p>
      </header>
      <div className="workbench">
        <div className="map">
          {LINES.map((line) => (
            <div key={line} className="track" role="group" aria-label={t.line(line)}>
              <span className="track-name" aria-hidden="true">
                {t.line(line)}
              </span>
              {machinesOf(line).map((id) => (
                <Tile
                  key={id}
                  id={id}
                  view={view}
                  selected={id === selected}
                  onSelect={() => onSelect(id)}
                />
              ))}
            </div>
          ))}
        </div>
        <Breaker id={selected} view={view} send={send} />
      </div>
      <Sensors key={selected} id={selected} view={view} />
    </section>
  )
}

/** What a machine is doing, in a few words. */
function useStateOf(view: PlantView, id: MachineId): string {
  const { t, duration } = useText()
  const last = view.readings[id].at(-1)
  if (lookOf(view, id) === 'silent') {
    const now = serverNow(view)
    return t.noSignalFor(duration(now - (last?.at ?? now)))
  }
  return last ? t.states[last.state] : ''
}

function Tile(props: { id: MachineId; view: PlantView; selected: boolean; onSelect: () => void }) {
  const { id, view, selected, onSelect } = props
  const { t, label } = useText()
  const look = lookOf(view, id)
  const state = useStateOf(view, id)
  const near = closeness(view, id)
  return (
    <button
      type="button"
      className={`tile is-${look}`}
      aria-pressed={selected}
      aria-label={`${label(id)}, ${state}`}
      title={state}
      onClick={onSelect}
    >
      <span className="tile-machine">
        <MachineIcon kind={kindOf(id)} />
        {(look === 'alarm' || look === 'handled') && <Mark kind="stopped" />}
        {look === 'silent' && <Mark kind="signal" />}
      </span>
      <span className="tile-name">{t.machines[kindOf(id)]}</span>
      <span className={`gauge${near >= 1 ? ' is-over' : ''}`}>
        <span style={{ width: `${near * 100}%` }} />
      </span>
    </button>
  )
}

/** The chosen machine: what is wrong with it and what to do, or what could go wrong. */
function Breaker({ id, view, send }: { id: MachineId; view: PlantView; send: Send }) {
  const text = useText()
  const { t, label, name } = text
  const state = useStateOf(view, id)
  const active = activeIncidents(view, id)
  const problem = active.find((i) => i.kind !== 'signal') ?? active[0]
  const broken = active.some((i) => i.kind !== 'signal')
  const silent = active.some((i) => i.kind === 'signal')
  const waiting = !problem && waitingForAlarm(view, id)
  const condition = view.control.conditions[lineOf(id) - 1]!
  const inService = condition === 'service' || condition === 'draining'
  // Only what can still happen: a broken machine can lose its signal, but not break twice.
  const possible = waiting
    ? []
    : TROUBLES.filter((what) => (what === 'signal' ? !silent : !broken && !inService))
  return (
    <section className="breaker" aria-labelledby="breaker-title">
      <h3 id="breaker-title">{label(id)}</h3>
      {problem ? (
        <div className={`breaker-problem ${problem.kind === 'signal' ? 'is-silent' : 'is-alarm'}`}>
          <p>
            <Mark kind={problem.kind} /> <strong>{t.problem[problem.kind](name(id))}</strong>
          </p>
          <p>{nextHelp(problem, text)}</p>
          <NextStep incident={problem} send={send} />
        </div>
      ) : (
        <p>{waiting ? `${t.suspicious} ${t.watching}` : state}</p>
      )}
      {inService && !problem && <p>{t.inService}</p>}
      {possible.length > 0 && <h4>{problem ? t.breakMore : t.breakThis}</h4>}
      <div className="troubles">
        {possible.map((what) => (
          <button key={what} type="button" onClick={() => send(breakCommand(id, what))}>
            <TroubleIcon what={what} />
            <span>
              <strong>{t.troubles[what][0]}</strong>
              <small>{t.troubles[what][1]}</small>
            </span>
          </button>
        ))}
      </div>
    </section>
  )
}

/** What the sensors of the chosen machine say, one at a time. */
function Sensors({ id, view }: { id: MachineId; view: PlantView }) {
  const { t, label, number } = useText()
  const now = serverNow(view)
  const active = activeIncidents(view, id)
  const [chosen, setChosen] = useState<Metric | null>(null)
  // Until somebody chooses, show the reading that raised the alarm.
  const metric =
    chosen ?? (active.some((i) => i.kind === 'vibration') ? 'vibration' : 'temperature')
  const limit = limitsOf(id)[metric]
  const last = view.readings[id].at(-1)
  const show = (value: number) =>
    `${number(value, metric === 'vibration' ? 1 : 0)} ${t.units[metric]}`
  return (
    <section className="detail" aria-labelledby="detail-title">
      <div className="detail-text">
        <h3 id="detail-title">{t.sensors(label(id))}</h3>
        <Choice<Metric>
          label={t.chooseMetric}
          value={metric}
          onChange={setChosen}
          options={METRICS.map((m) => ({ value: m, label: t.metrics[m] }))}
        />
        <p>
          {active.some((i) => i.kind === 'signal') || !last
            ? t.noSignal
            : t.usual(show(last[metric]), show(SPECS[kindOf(id)][metric]), show(limit))}
        </p>
        <p className="quiet">{t.meaning[metric]}</p>
      </div>
      <Chart
        readings={view.readings[id]}
        machine={id}
        metric={metric}
        limit={limit}
        from={now - HISTORY * 1000}
        to={now}
        live
      />
    </section>
  )
}

/** The same shapes as in the 3D view, flat. They stand on a belt drawn by the tile. */
const SHAPES: Record<Kind, ReactNode> = {
  filler: (
    <>
      <path className="body" d="M18 34h36v26H18z" />
      <rect className="body" x="16" y="8" width="40" height="22" rx="3" />
      <path className="trim" d="M16 13h40v3H16zM16 24h40v3H16zM31 3h10v5H31z" />
      <path className="trim" d="M22 30h4v12h-4zM34 30h4v12h-4zM46 30h4v12h-4z" />
    </>
  ),
  capper: (
    <>
      <path className="body" d="M20 30h32v30H20z" />
      <rect className="body" x="18" y="16" width="36" height="16" rx="2" />
      <path className="trim" d="M36 4h18l-5 12h-8zM31 32h10v10H31z" />
    </>
  ),
  pasteurizer: (
    <>
      <path className="body" d="M8 36h56v24H8z" />
      <rect className="body" x="6" y="16" width="60" height="22" rx="2" />
      <path className="trim" d="M12 22h13v9H12zM29.500 22h13v9h-13zM47 22h13v9H47z" />
      <path className="trim" d="M15 5h7v11h-7zM32.500 5h7v11h-7zM50 5h7v11h-7z" />
    </>
  ),
  labeler: (
    <>
      <path className="body" d="M18 34h36v26H18z" />
      <circle className="body" cx="31" cy="21" r="17" />
      <circle className="trim" cx="31" cy="21" r="6" />
      <path className="trim" d="M52 16h7v28h-7z" />
    </>
  ),
  packer: (
    <>
      <path className="body" d="M12 18h7v42h-7zM53 18h7v42h-7z" />
      <rect className="body" x="9" y="7" width="54" height="13" rx="2" />
      <path className="trim" d="M33 20h6v9h-6zM25 29h22v8H25z" />
    </>
  ),
}

function MachineIcon({ kind }: { kind: Kind }) {
  return (
    <svg className="machine-icon" viewBox="0 0 72 60" aria-hidden="true">
      {SHAPES[kind]}
    </svg>
  )
}

const TROUBLE_SHAPES: Record<Trouble, ReactNode> = {
  overheat: (
    <path d="M13 18.500V6a3 3 0 0 1 6 0v12.500a5.500 5.500 0 1 1-6 0ZM16 11v11M23 7h4M23 12h4" />
  ),
  bearing: (
    <>
      <circle cx="16" cy="16" r="7" />
      <circle cx="16" cy="16" r="2" />
      <path d="M5 9c-2.500 4-2.500 10 0 14M27 9c2.500 4 2.500 10 0 14" />
    </>
  ),
  jam: (
    <>
      <path d="M3 25h26M6 25V14l2-3V7h3v4l2 3v11M25 8v17" />
      <path d="m17 12 5 5m0-5-5 5" />
    </>
  ),
  signal: (
    <>
      <path d="M7 14a13 13 0 0 1 18 0M11 18.500a7 7 0 0 1 10 0" />
      <circle cx="16" cy="23" r="1" />
      <path d="M6 27 26 5" />
    </>
  ),
}

function TroubleIcon({ what }: { what: Trouble }) {
  return (
    <svg className="trouble-icon" viewBox="0 0 32 32" aria-hidden="true">
      {TROUBLE_SHAPES[what]}
    </svg>
  )
}
