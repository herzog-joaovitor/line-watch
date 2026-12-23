import { Component, lazy, Suspense, useEffect, useState, type ReactNode } from 'react'
import {
  FAULTS,
  LINES,
  NORMAL_SPEED,
  PLAN,
  RATED_SPEED,
  HISTORY,
  TECHNICIANS,
  kindOf,
  limitRange,
  lineOf,
  machinesOf,
  type Command,
  type Fault,
  type Incident,
  type Line,
  type MachineId,
  type Metric,
  type Role,
} from '../../shared/protocol.ts'
import { Chart, Sparkline } from './Chart.tsx'
import { actorOf, describe, explain, useText } from './i18n.tsx'
import { useLive, type Live } from './live.ts'
import { activeIncidents, lookOf, mostUrgent, type PlantView } from './plant.ts'
import { ReportDialog } from './Report.tsx'
import { useTour } from './tour.ts'
import { How, Options, Rules, Value } from './Value.tsx'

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
  const [selected, setSelected] = useState<MachineId>('1-pasteurizer')
  const [reportId, setReportId] = useState<number | null>(null)
  const tour = useTour(live)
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
          <Guide view={view} live={live} urgent={urgent} tour={tour} onReport={setReportId} />
          <Totals view={view} />
        </div>
        <div className="floor">
          <div className="scene">
            <Optional>
              <Suspense fallback={null}>
                <Scene view={view} onSelect={setSelected} />
              </Suspense>
            </Optional>
          </div>
          <div className="lines">
            {LINES.map((line) => (
              <LinePanel
                key={line}
                line={line}
                view={view}
                selected={lineOf(selected) === line}
                onSelect={() => setSelected(`${line}-${kindOf(selected)}`)}
              />
            ))}
          </div>
        </div>
        <Value view={view} now={serverNow(view)} />
        <div className="choices">
          <Options view={view} line={lineOf(selected)} />
          <Rules view={view} live={live} />
        </div>
        <How />
        <h2 className="machines-title">{t.line(lineOf(selected))}</h2>
        <div className="machines">
          {machinesOf(lineOf(selected)).map((id) => (
            <MachineColumn
              key={id}
              id={id}
              view={view}
              selected={selected === id}
              onSelect={() => setSelected(id)}
            />
          ))}
        </div>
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
  { machine: '2-labeler', what: 'jam' },
  { machine: '3-filler', what: 'bearing' },
  { machine: '1-capper', what: 'signal' },
]

const breakCommand = (machine: MachineId, what: Fault | 'signal'): Command =>
  what === 'signal' ? { type: 'cut_signal', machine } : { type: 'fault', machine, fault: what }

type Tour = ReturnType<typeof useTour>

/** One line per production line: how it is, how fast it runs and how much room it has left. */
function LinePanel(props: {
  line: Line
  view: PlantView
  selected: boolean
  onSelect: () => void
}) {
  const { line, view, selected, onSelect } = props
  const { t, number } = useText()
  const condition = view.control.conditions[line - 1]!
  const rate = view.stats.rates[line - 1]!
  const looks = machinesOf(line).map((id) => lookOf(view, id))
  const alarm = looks.includes('alarm') || looks.includes('handled')
  const silent = looks.includes('silent')
  return (
    <button
      type="button"
      className={`line-panel${alarm ? ' is-alarm' : silent ? ' is-silent' : ''}`}
      aria-pressed={selected}
      onClick={onSelect}
    >
      <span className="line-name">
        {alarm && <Mark kind="stopped" />}
        {silent && !alarm && <Mark kind="signal" />}
        {t.line(line)}
      </span>
      <span className="line-condition">{t.conditions[condition]}</span>
      <span className="line-rate">
        <b>{number(rate)}</b> {t.speedOf(RATED_SPEED)}
      </span>
      <span className="line-bar" aria-hidden="true">
        <span style={{ width: `${(rate / RATED_SPEED) * 100}%` }} />
        <i style={{ left: `${(NORMAL_SPEED / RATED_SPEED) * 100}%` }} />
      </span>
    </button>
  )
}

/** What is going on, what Line Watch did about it and the one thing to do next. */
function Guide(props: {
  view: PlantView
  live: Live
  urgent: Incident | undefined
  tour: Tour
  onReport: (id: number) => void
}) {
  const { view, live, urgent, tour, onReport } = props
  const text = useText()
  const { t, name, number, about } = text
  if (urgent) return <Problem incident={urgent} view={view} live={live} tour={tour} />

  const { decision, policy, maintenance } = view.control
  const { reason, line } = decision
  // Between breaking something and the alarm there are a few seconds: say what is going on.
  const cause = view.events.findLast((e) => e.type === 'fault' || e.type === 'signal_cut')
  const answered = cause && view.events.some((e) => e.type === 'opened' && e.id > cause.id)
  const brewing = cause !== undefined && !answered
  const last = view.incidents.at(-1)
  const over = last && last.kind !== 'signal' ? last : undefined

  let title = t.calm
  let help = t.calmHelp
  if (brewing) [title, help] = [t.suspicious, t.watching]
  else if ((reason === 'catch_up' || reason === 'restarting') && view.stats.behind > 0) {
    ;[title, help] = [t.catchingUp(number(view.stats.behind)), explain(decision, text)]
  } else if (reason === 'reserve') [title, help] = [t.reserving(line!), explain(decision, text)]
  else if (reason === 'service') [title, help] = [t.servicing(line!), explain(decision, text)]
  else if (over) {
    title = policy.autopilot && policy.catchUp ? t.after : t.afterNoCatchUp
    help = t.afterHelp(about(over.cost), about(over.costWithout))
  }
  const quiet = !brewing && reason === 'normal'
  return (
    <section className="guide" aria-live="polite">
      <h1>{title}</h1>
      <p>{help}</p>
      <div className="actions">
        {quiet && over && (
          <button type="button" className="primary" onClick={() => onReport(over.id)}>
            {t.readReport}
          </button>
        )}
        {quiet && !tour.running && (
          <>
            <button type="button" className={over ? '' : 'primary'} onClick={tour.start}>
              {t.watchDemo}
            </button>
            {SUGGESTIONS.map(({ machine, what }) => (
              <button
                key={what}
                type="button"
                onClick={() => live.send(breakCommand(machine, what))}
              >
                {t.break[what](name(machine))}
              </button>
            ))}
            {!maintenance && (
              <button type="button" onClick={() => live.send({ type: 'maintenance', line: 2 })}>
                {t.planMaintenance(2)}
              </button>
            )}
          </>
        )}
        {tour.running && (
          <button type="button" onClick={tour.stop}>
            {t.stopDemo}
          </button>
        )}
      </div>
    </section>
  )
}

function Problem(props: { incident: Incident; view: PlantView; live: Live; tour: Tour }) {
  const { incident, view, live, tour } = props
  const text = useText()
  const { t, name } = text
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
  const { decision, policy } = view.control
  const action = !policy.autopilot
    ? t.unattended
    : decision.reason !== 'normal'
      ? explain(decision, text)
      : kind === 'signal'
        ? t.blind(lineOf(incident.machine))
        : null
  return (
    <section
      className={`guide problem ${kind === 'signal' ? 'is-silent' : 'is-alarm'}`}
      aria-live="assertive"
    >
      <h1>
        <Mark kind={kind} />
        {t.problem[kind](name(incident.machine))}
      </h1>
      {action && <p className="action">{action}</p>}
      <p>
        {tour.running ? t.demoNote : help}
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
        {tour.running && (
          <button type="button" className="plain" onClick={tour.stop}>
            {t.stopDemo}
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
  const { t, number, about } = useText()
  const { rates, behind, cost, costWithout } = view.stats
  return (
    <div className="summary">
      <dl className="totals">
        <div>
          <dt>{t.rate}</dt>
          <dd>
            {number(rates.reduce((a, b) => a + b, 0))} <small>{t.ofPlan(PLAN)}</small>
          </dd>
        </div>
        <div>
          <dt>{behind < 0 ? t.ahead : t.behind}</dt>
          <dd>
            {number(Math.abs(behind))} <small>{t.bottles}</small>
          </dd>
        </div>
        <div>
          <dt>{t.savedSoFar}</dt>
          <dd>{about(Math.max(0, costWithout - cost))}</dd>
        </div>
      </dl>
      <p className="quiet">{t.time}</p>
    </div>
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
        {t.machines[kindOf(id)]}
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
  const { t, label } = useText()
  const now = serverNow(view)
  const active = activeIncidents(view, id)
  const broken = active.some((i) => i.kind !== 'signal')
  const silent = active.some((i) => i.kind === 'signal')
  return (
    <section className="detail" aria-labelledby="detail-title">
      <h2 id="detail-title">{label(id)}</h2>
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
                from={now - HISTORY * 1000}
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
  const { t, label } = useText()
  return (
    <section aria-labelledby="incidents-title">
      <h2 id="incidents-title">{t.incidents}</h2>
      {view.incidents.length === 0 && <p className="quiet">{t.noIncidents}</p>}
      <ul className="incidents">
        {view.incidents.toReversed().map((i) => (
          <li key={i.id} className={i.status === 'resolved' ? 'is-done' : ''}>
            {i.status !== 'resolved' && <Mark kind={i.kind} />}
            <span>
              <strong>{label(i.machine)}</strong>, {t.kinds[i.kind]}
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
