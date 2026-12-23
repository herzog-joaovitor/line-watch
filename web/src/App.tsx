import { Component, lazy, Suspense, useEffect, useState, type ReactNode } from 'react'
import {
  BOTTLE_VALUE,
  FAULTS,
  MACHINE_IDS,
  TECHNICIANS,
  limitRange,
  type Command,
  type Fault,
  type Incident,
  type MachineId,
  type Metric,
  type Role,
} from '../../shared/protocol.ts'
import { Chart, Sparkline } from './Chart.tsx'
import { actorOf, describe, useText } from './i18n.tsx'
import { useLive, type Live } from './live.ts'
import { activeIncidents, lookOf, mostUrgent, type PlantView } from './plant.ts'
import { ReportDialog } from './Report.tsx'
import { Savings } from './Savings.tsx'
import { ASSUMED, MINUTE_VALUE, savedOn, type Assumptions } from './savings.ts'

const Scene = lazy(() => import('./Scene.tsx'))
const METRICS: Metric[] = ['temperature', 'vibration']
const digitsOf = (metric: Metric) => (metric === 'vibration' ? 1 : 0)

/** Without WebGL the readings below still tell the whole story, so the 3D view just goes away. */
class Optional extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  override render() {
    return this.state.failed ? null : this.props.children
  }
}

export function App() {
  const live = useLive()
  const { t } = useText()
  const { view, phase } = live
  const [selected, setSelected] = useState<MachineId>('pasteurizer')
  const [reportId, setReportId] = useState<number | null>(null)
  const [assumed, setAssumed] = useState(ASSUMED)
  const urgent = view ? mostUrgent(view) : undefined

  // Bring a new problem into view, but don't move away while somebody handles another one.
  useEffect(() => {
    if (urgent) setSelected(urgent.machine)
  }, [urgent?.id])

  const stuck = phase === 'busy' || phase === 'closed' || phase === 'limited'
  if (!view || stuck) {
    return (
      <>
        <TopBar live={live} />
        <main className="notice" role="status">
          <h1>
            {phase === 'busy' || phase === 'closed' || phase === 'limited'
              ? t[phase]
              : t.connecting}
          </h1>
          {phase === 'closed' && (
            <button type="button" className="primary" onClick={live.startOwn}>
              {t.startOwn}
            </button>
          )}
          {(phase === 'busy' || phase === 'limited') && (
            <button type="button" className="primary" onClick={() => location.reload()}>
              {t.tryAgain}
            </button>
          )}
        </main>
      </>
    )
  }

  const report = view.incidents.find((i) => i.id === reportId)
  return (
    <>
      <TopBar live={live} />
      {phase === 'reconnecting' && (
        <p className="offline" role="status">
          {t.reconnecting}
        </p>
      )}
      <main>
        <div className="lead">
          <Guide view={view} live={live} urgent={urgent} assumed={assumed} onReport={setReportId} />
          <Totals view={view} />
        </div>
        <div className="scene">
          <Optional>
            <Suspense fallback={null}>
              <Scene view={view} onSelect={setSelected} />
            </Suspense>
          </Optional>
        </div>
        <div className="machines">
          {MACHINE_IDS.map((id) => (
            <MachineColumn
              key={id}
              id={id}
              view={view}
              selected={selected === id}
              onSelect={() => setSelected(id)}
            />
          ))}
        </div>
        <Savings
          machine={selected}
          view={view}
          now={serverNow(view)}
          assumed={assumed}
          onAssume={setAssumed}
        />
        <div className="lower">
          <Detail id={selected} view={view} send={live.send} />
          <div className="history">
            <Incidents view={view} onReport={setReportId} onSelect={setSelected} />
            <Log view={view} />
          </div>
        </div>
      </main>
      <footer className="credits">
        <p>
          {t.madeBy} <a href="https://about.joaovitor-herzog.com">João Vitor Herzog</a>
        </p>
        <a href="https://github.com/herzog-joaovitor/line-watch">{t.source}</a>
      </footer>
      {report && (
        <ReportDialog
          key={report.id}
          incident={report}
          view={view}
          live={live}
          assumed={assumed}
          onClose={() => setReportId(null)}
        />
      )}
    </>
  )
}

function Choice<T extends string>(props: {
  className?: string
  label: string
  value: T
  options: { value: T; label: string }[]
  onChange: (value: T) => void
}) {
  return (
    <div className={`choice ${props.className ?? ''}`} role="group" aria-label={props.label}>
      {props.options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={o.value === props.value}
          onClick={() => props.onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

function TopBar({ live }: { live: Live }) {
  const { t, lang, setLang } = useText()
  const [inviting, setInviting] = useState(false)
  const [copied, setCopied] = useState(false)
  const { view, inviteLink, setRole } = live
  return (
    <header className="top">
      <p className="brand">
        <strong>Line Watch</strong>
        <span>{t.tagline}</span>
      </p>
      <div className="top-tools">
        {view && view.viewers > 1 && <span className="viewers">{t.viewers(view.viewers)}</span>}
        {inviteLink && (
          <div className="invite">
            <button type="button" aria-expanded={inviting} onClick={() => setInviting(!inviting)}>
              {t.invite}
            </button>
            {inviting && (
              <div className="invite-box">
                <p>{t.inviteHelp}</p>
                <input
                  readOnly
                  value={inviteLink}
                  aria-label={t.invite}
                  onFocus={(e) => e.target.select()}
                />
                <button
                  type="button"
                  className="primary"
                  onClick={() =>
                    void navigator.clipboard.writeText(inviteLink).then(() => {
                      setCopied(true)
                      setTimeout(() => setCopied(false), 2000)
                    })
                  }
                >
                  {copied ? t.copied : t.copy}
                </button>
              </div>
            )}
          </div>
        )}
        {view && setRole && (
          <Choice<Role>
            label={t.role.label}
            value={view.role}
            onChange={setRole}
            options={[
              { value: 'operator', label: t.role.operator },
              { value: 'manager', label: t.role.manager },
            ]}
          />
        )}
        <Choice
          className="language"
          label="Language, idioma"
          value={lang}
          onChange={setLang}
          options={[
            { value: 'pt', label: 'PT' },
            { value: 'en', label: 'EN' },
          ]}
        />
      </div>
    </header>
  )
}

const SUGGESTIONS: { machine: MachineId; what: Fault | 'signal' }[] = [
  { machine: 'pasteurizer', what: 'overheat' },
  { machine: 'filler', what: 'bearing' },
  { machine: 'labeler', what: 'jam' },
  { machine: 'capper', what: 'signal' },
]

const breakCommand = (machine: MachineId, what: Fault | 'signal'): Command =>
  what === 'signal' ? { type: 'cut_signal', machine } : { type: 'fault', machine, fault: what }

/** One sentence about the line and the one thing to do next. */
function Guide(props: {
  view: PlantView
  live: Live
  urgent: Incident | undefined
  assumed: Assumptions
  onReport: (id: number) => void
}) {
  const { view, live, urgent, assumed, onReport } = props
  const { t, name, money, about } = useText()
  if (urgent) return <Problem incident={urgent} view={view} live={live} />

  // Between breaking something and the alarm there are a few seconds: say what is going on.
  const cause = view.events.findLast((e) => e.type === 'fault' || e.type === 'signal_cut')
  const answered = cause && view.events.some((e) => e.type === 'opened' && e.id > cause.id)
  const brewing = cause !== undefined && !answered
  const last = view.incidents.at(-1)
  const cost = last && last.kind !== 'signal' ? last.lost * BOTTLE_VALUE : null
  const help = brewing
    ? t.watching
    : last && cost !== null
      ? cost > 0
        ? t.saving.after(money(cost), about(cost + savedOn(last.machine, assumed).money))
        : t.saving.inTime(about(savedOn(last.machine, assumed).money))
      : t.calmHelp(about(MINUTE_VALUE))
  return (
    <section className="guide" aria-live="polite">
      <h1>{brewing ? t.suspicious : last ? t.after : t.calm}</h1>
      <p>{help}</p>
      <div className="actions">
        {last && !brewing && (
          <button type="button" className="primary" onClick={() => onReport(last.id)}>
            {t.readReport}
          </button>
        )}
        {!brewing &&
          SUGGESTIONS.map(({ machine, what }) => (
            <button key={what} type="button" onClick={() => live.send(breakCommand(machine, what))}>
              {t.break[what](name(machine))}
            </button>
          ))}
      </div>
    </section>
  )
}

function Problem({ incident, view, live }: { incident: Incident; view: PlantView; live: Live }) {
  const { t, name } = useText()
  const { id, status, kind, assignee } = incident
  const others = activeIncidents(view).length - 1
  const operator = view.role === 'operator'
  const help =
    status === 'repairing'
      ? t.next.repairing
      : operator
        ? status === 'open'
          ? t.next.open
          : kind === 'signal'
            ? t.next.acknowledgedSignal
            : t.next.acknowledged
        : status === 'open'
          ? t.next.managerOpen
          : t.next.managerWait
  return (
    <section
      className={`guide problem ${kind === 'signal' ? 'is-silent' : 'is-alarm'}`}
      aria-live="assertive"
    >
      <h1>
        <Mark kind={kind} />
        {t.problem[kind](name(incident.machine))}
      </h1>
      <p>
        {help}
        {assignee && ` ${t.assignedTo(assignee)}.`}
        {others > 0 && ` ${t.moreProblems(others).replace(/^./, (c) => c.toUpperCase())}.`}
      </p>
      <div className="actions">
        {operator && status === 'open' && (
          <button
            type="button"
            className="primary"
            onClick={() => live.send({ type: 'acknowledge', incident: id })}
          >
            {t.acknowledge}
          </button>
        )}
        {operator && status === 'acknowledged' && (
          <button
            type="button"
            className="primary"
            onClick={() => live.send({ type: 'repair', incident: id })}
          >
            {kind === 'signal' ? t.reconnect : t.repair}
          </button>
        )}
        {!operator &&
          TECHNICIANS.map((who) => (
            <button
              key={who}
              type="button"
              aria-pressed={assignee === who}
              disabled={assignee === who}
              onClick={() => live.send({ type: 'assign', incident: id, to: who })}
            >
              {t.assign(who)}
            </button>
          ))}
        {!operator && live.setRole && status !== 'repairing' && (
          <button type="button" className="plain" onClick={() => live.setRole?.('operator')}>
            {t.beOperator}
          </button>
        )}
      </div>
    </section>
  )
}

/** Problems have a shape as well as a colour. */
function Mark({ kind }: { kind: Incident['kind'] }) {
  return (
    <svg
      className={`mark ${kind === 'signal' ? 'is-silent' : 'is-alarm'}`}
      viewBox="0 0 20 20"
      aria-hidden="true"
    >
      {kind === 'signal' ? (
        <circle
          cx="10"
          cy="10"
          r="7"
          fill="none"
          stroke="currentColor"
          strokeWidth="3"
          strokeDasharray="4 3.3"
        />
      ) : (
        <path d="M10 1.5 19 18H1Z" fill="currentColor" />
      )}
    </svg>
  )
}

function Totals({ view }: { view: PlantView }) {
  const { t, number, money } = useText()
  const { rate, lost } = view.stats
  return (
    <dl className="totals">
      <div>
        <dt>{t.rate}</dt>
        <dd>{number(rate)}</dd>
      </div>
      <div>
        <dt>{t.lostBottles}</dt>
        <dd>{number(lost)}</dd>
      </div>
      <div>
        <dt>{t.lostValue}</dt>
        <dd>{money(lost * BOTTLE_VALUE)}</dd>
      </div>
    </dl>
  )
}

const serverNow = (view: PlantView) => Date.now() + view.clockOffset

function MachineColumn(props: {
  id: MachineId
  view: PlantView
  selected: boolean
  onSelect: () => void
}) {
  const { id, view, selected, onSelect } = props
  const { t, number, duration } = useText()
  const look = lookOf(view, id)
  const last = view.readings[id].at(-1)
  const now = serverNow(view)
  const silent = look === 'silent'
  const state = silent
    ? t.noSignalFor(duration(now - (last?.at ?? now)))
    : last
      ? t.states[last.state]
      : ''
  return (
    <button
      type="button"
      className={`machine is-${look}`}
      aria-pressed={selected}
      onClick={onSelect}
    >
      <span className="machine-name">
        {(look === 'alarm' || look === 'handled') && <Mark kind="stopped" />}
        {silent && <Mark kind="signal" />}
        {t.machines[id]}
      </span>
      <span className="machine-state">{state}</span>
      {METRICS.map((metric) => {
        const limit = view.limits[id][metric]
        const over = !silent && last !== undefined && last[metric] >= limit
        return (
          <span key={metric} className={`metric${over ? ' is-over' : ''}`}>
            <span className="metric-value">
              <b>{last ? number(last[metric], digitsOf(metric)) : '–'}</b> {t.units[metric]}
            </span>
            <Sparkline
              readings={view.readings[id]}
              machine={id}
              metric={metric}
              limit={limit}
              now={now}
            />
          </span>
        )
      })}
    </button>
  )
}

function Detail({ id, view, send }: { id: MachineId; view: PlantView; send: Live['send'] }) {
  const { t } = useText()
  const now = serverNow(view)
  const active = activeIncidents(view, id)
  const broken = active.some((i) => i.kind !== 'signal')
  const silent = active.some((i) => i.kind === 'signal')
  return (
    <section className="detail" aria-labelledby="detail-title">
      <h2 id="detail-title">{t.machines[id]}</h2>
      <div className="charts">
        {METRICS.map((metric) => {
          const limit = view.limits[id][metric]
          const step = metric === 'vibration' ? 0.5 : 5
          const { min, max } = limitRange(id, metric)
          const change = (by: number) =>
            send({
              type: 'limit',
              machine: id,
              metric,
              value: Math.min(max, Math.max(min, limit + by)),
            })
          return (
            <div key={metric}>
              <Chart
                readings={view.readings[id]}
                machine={id}
                metric={metric}
                limit={limit}
                from={now - 180_000}
                to={now}
                live
              />
              {view.role === 'manager' && (
                <div className="limit-tools" role="group" aria-label={t.limitOf(t.metrics[metric])}>
                  <span>{t.limitOf(t.metrics[metric])}</span>
                  <button type="button" disabled={limit <= min} onClick={() => change(-step)}>
                    {t.lower}
                  </button>
                  <button type="button" disabled={limit >= max} onClick={() => change(step)}>
                    {t.raise}
                  </button>
                </div>
              )}
            </div>
          )
        })}
      </div>
      {view.role === 'operator' && <p className="quiet">{t.managerLimits}</p>}
      <h3>{t.breakThis}</h3>
      {broken && <p className="quiet">{t.alreadyBroken}</p>}
      <div className="actions">
        {FAULTS.map((fault) => (
          <button
            key={fault}
            type="button"
            disabled={broken}
            onClick={() => send(breakCommand(id, fault))}
          >
            {t.breakShort[fault]}
          </button>
        ))}
        <button type="button" disabled={silent} onClick={() => send(breakCommand(id, 'signal'))}>
          {t.breakShort.signal}
        </button>
      </div>
    </section>
  )
}

function Incidents(props: {
  view: PlantView
  onReport: (id: number) => void
  onSelect: (id: MachineId) => void
}) {
  const { view, onReport, onSelect } = props
  const { t } = useText()
  return (
    <section aria-labelledby="incidents-title">
      <h2 id="incidents-title">{t.incidents}</h2>
      {view.incidents.length === 0 && <p className="quiet">{t.noIncidents}</p>}
      <ul className="incidents">
        {view.incidents.toReversed().map((i) => (
          <li key={i.id} className={i.status === 'resolved' ? 'is-done' : ''}>
            {i.status !== 'resolved' && <Mark kind={i.kind} />}
            <span>
              <strong>{t.machines[i.machine]}</strong>, {t.kinds[i.kind]}
            </span>
            <span className="quiet">{i.signedOffAt ? t.signedOff : t.status[i.status]}</span>
            {i.status === 'resolved' ? (
              <button type="button" className="plain" onClick={() => onReport(i.id)}>
                {t.report}
              </button>
            ) : (
              <button type="button" className="plain" onClick={() => onSelect(i.machine)}>
                {t.show}
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}

function Log({ view }: { view: PlantView }) {
  const text = useText()
  const { t, clock } = text
  return (
    <section aria-labelledby="log-title">
      <h2 id="log-title">{t.log}</h2>
      <ol className="log" tabIndex={0} aria-labelledby="log-title">
        {view.events.toReversed().map((e) => (
          <li key={e.id}>
            <time>{clock(e.at)}</time>
            <span>{describe(e, text)}</span>
            <span className="quiet">{actorOf(e.actor, text)}</span>
          </li>
        ))}
      </ol>
    </section>
  )
}
