import { Component, lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  LINES,
  NORMAL_SPEED,
  PLAN,
  RATED_SPEED,
  kindOf,
  lineOf,
  machinesOf,
  type Incident,
  type Line,
  type MachineId,
} from '../../shared/protocol.ts'
import { actorOf, describe, explain, useText } from './i18n.tsx'
import { useLive, type Live } from './live.ts'
import { Machines, breakCommand, type Trouble } from './Machines.tsx'
import { activeIncidents, lookOf, mostUrgent, type PlantView } from './plant.ts'
import { Choice, Mark, NextStep, nextHelp, serverNow } from './parts.tsx'
import { ReportDialog } from './Report.tsx'
import { useTour } from './tour.ts'
import { How, Options, Rules, Value } from './Value.tsx'

const Scene = lazy(() => import('./Scene.tsx'))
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
  const machines = useRef<HTMLElement>(null)
  const urgent = view ? mostUrgent(view) : undefined

  // Bring a new problem into view, but don't move away while somebody handles another one.
  useEffect(() => {
    if (urgent) setSelected(urgent.machine)
  }, [urgent?.id])

  // The machines are further down the page, so go there or the click seems to do nothing.
  const inspect = (id: MachineId) => {
    setSelected(id)
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
    machines.current?.scrollIntoView({ behavior: calm ? 'auto' : 'smooth' })
  }

  const stuck = phase === 'busy' || phase === 'limited'
  if (!view || stuck) {
    return (
      <>
        <TopBar />
        <main className="notice" role="status">
          <h1>{phase === 'busy' || phase === 'limited' ? t[phase] : t.connecting}</h1>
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
      <TopBar />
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
                <Scene view={view} onSelect={inspect} />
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
                onSelect={() => inspect(`${line}-${kindOf(selected)}`)}
              />
            ))}
          </div>
        </div>
        <Value view={view} now={serverNow(view)} />
        <div className="choices">
          <Options view={view} line={lineOf(selected)} />
          <Rules view={view} live={live} />
        </div>
        <Machines
          ref={machines}
          view={view}
          selected={selected}
          onSelect={setSelected}
          send={live.send}
        />
        <div className="history">
          <Incidents view={view} onReport={setReportId} onSelect={inspect} />
          <div className="more">
            <Log view={view} />
            <How />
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

function TopBar() {
  const { t, lang, setLang } = useText()
  return (
    <header className="top">
      <p className="brand">
        <strong>Line Watch</strong>
        <span>{t.tagline}</span>
      </p>
      <Choice
        label="Language, idioma"
        value={lang}
        onChange={setLang}
        options={[
          { value: 'pt', label: 'PT' },
          { value: 'en', label: 'EN' },
        ]}
      />
    </header>
  )
}

const SUGGESTIONS: { machine: MachineId; what: Trouble }[] = [
  { machine: '2-labeler', what: 'jam' },
  { machine: '3-filler', what: 'bearing' },
  { machine: '1-capper', what: 'signal' },
]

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
        <b>{number(rate)}</b> {t.speed}
      </span>
      <span className="line-change">{t.fromNormal(Math.round(rate) - NORMAL_SPEED)}</span>
      <span className="line-bar" aria-hidden="true">
        <span style={{ width: `${(rate / RATED_SPEED) * 100}%` }} />
        <i style={{ left: `${(NORMAL_SPEED / RATED_SPEED) * 100}%` }} />
      </span>
      <span className="line-scale" aria-hidden="true">
        <span style={{ width: `${(NORMAL_SPEED / RATED_SPEED) * 100}%` }}>
          {t.normalMark(NORMAL_SPEED)}
        </span>
        <span>{t.maxMark(RATED_SPEED)}</span>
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
            <p className="or">{t.breakYourself}</p>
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
  const { kind } = incident
  const others = activeIncidents(view).length - 1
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
        {tour.running ? t.demoNote : nextHelp(incident, text)}
        {others > 0 && ` ${t.moreProblems(others).replace(/^./, (c) => c.toUpperCase())}.`}
      </p>
      <div className="actions">
        <NextStep incident={incident} send={live.send} />
        {tour.running && (
          <button type="button" className="plain" onClick={tour.stop}>
            {t.stopDemo}
          </button>
        )}
      </div>
    </section>
  )
}

/** The state of the factory, each number beside the same one from a regular factory. */
function Totals({ view }: { view: PlantView }) {
  const { t, number, about } = useText()
  const { rates, behind, behindWithout, cost, costWithout } = view.stats
  const regularRate = view.output.at(-1)?.twin ?? PLAN
  return (
    <div className="summary">
      <dl className="totals">
        <div>
          <dt>{t.rate(PLAN)}</dt>
          <dd>{number(rates.reduce((a, b) => a + b, 0))}</dd>
          <dd className="regular">{t.regular(number(regularRate))}</dd>
        </div>
        <div>
          <dt>{behind < 0 ? t.ahead : t.behind}</dt>
          <dd>{number(Math.abs(behind))}</dd>
          <dd className="regular">{t.regularBehind(number(behindWithout))}</dd>
        </div>
        <div>
          <dt>{t.lostSoFar}</dt>
          <dd>{about(cost)}</dd>
          <dd className="regular">{t.regular(about(costWithout))}</dd>
        </div>
      </dl>
      <p className="quiet">{t.time}</p>
    </div>
  )
}

function Incidents(props: {
  view: PlantView
  onReport: (id: number) => void
  onSelect: (id: MachineId) => void
}) {
  const { view, onReport, onSelect } = props
  const { t, label, about } = useText()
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
              <small>
                {i.kind === 'signal'
                  ? t.incidentSignal
                  : t.incidentCost(about(i.cost), about(i.costWithout))}
              </small>
            </span>
            <span className="quiet">{t.status[i.status]}</span>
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
    <details>
      <summary id="log-title">{t.log}</summary>
      <ol className="log" tabIndex={0} aria-labelledby="log-title">
        {view.events.toReversed().map((e) => (
          <li key={e.id}>
            <time>{clock(e.at)}</time>
            <span>{describe(e, text)}</span>
            <span className="quiet">{actorOf(e.actor, text)}</span>
          </li>
        ))}
      </ol>
    </details>
  )
}
