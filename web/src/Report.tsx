import { useEffect, useRef, useState } from 'react'
import type { Incident, Reading } from '../../shared/protocol.ts'
import { Chart } from './Chart.tsx'
import { actorOf, describe, useText } from './i18n.tsx'
import type { Live } from './live.ts'
import type { PlantView } from './plant.ts'
import { writeReport } from './report.ts'
import { savedOn, type Assumptions } from './savings.ts'

export function ReportDialog(props: {
  incident: Incident
  view: PlantView
  live: Live
  assumed: Assumptions
  onClose: () => void
}) {
  const { incident, view, live, assumed, onClose } = props
  const text = useText()
  const { t, name, clock, duration, about } = text
  const dialog = useRef<HTMLDialogElement>(null)
  const [readings, setReadings] = useState<Reading[] | null | 'failed'>(null)
  const report = writeReport(incident, view.events, text)
  const saved = savedOn(incident.machine, assumed)
  const from = incident.startedAt - 15_000
  const to = (incident.resolvedAt ?? incident.openedAt) + 5000

  useEffect(() => dialog.current?.showModal(), [])
  useEffect(() => {
    let current = true
    const query = new URLSearchParams({ machine: incident.machine, from: `${from}`, to: `${to}` })
    fetch(`/api/readings?${query}`, { headers: { authorization: `Bearer ${live.token}` } })
      .then((r) => (r.ok ? (r.json() as Promise<Reading[]>) : Promise.reject(new Error())))
      .then((rows) => current && setReadings(rows.length ? rows : 'failed'))
      .catch(() => current && setReadings('failed'))
    return () => {
      current = false
    }
  }, [incident.machine, from, to, live.token])

  const metric = incident.kind === 'vibration' ? 'vibration' : 'temperature'
  return (
    <dialog
      ref={dialog}
      className="report"
      aria-labelledby="report-title"
      onClose={onClose}
      onClick={(e) => e.target === dialog.current && dialog.current.close()}
    >
      <article>
        <header>
          <h2 id="report-title">{t.reportTitle(incident.id)}</h2>
          <button type="button" className="plain" onClick={() => dialog.current?.close()}>
            {t.close}
          </button>
        </header>
        <p className="report-summary">{report.summary}</p>
        <dl className="report-times">
          <div>
            <dt>{t.detected}</dt>
            <dd>{duration(report.detectedIn)}</dd>
          </div>
          {report.answeredIn !== null && (
            <div>
              <dt>{t.answered}</dt>
              <dd>{duration(report.answeredIn)}</dd>
            </div>
          )}
          <div>
            <dt>{t.solved}</dt>
            <dd>{duration(report.total)}</dd>
          </div>
        </dl>
        {readings === 'failed' ? (
          <p className="quiet">{t.readingsFailed}</p>
        ) : (
          <section aria-label={t.readingsAround(t.machines[incident.machine])}>
            <Chart
              readings={readings ?? []}
              machine={incident.machine}
              metric={metric}
              limit={
                incident.kind === metric && incident.limit !== null
                  ? incident.limit
                  : view.limits[incident.machine][metric]
              }
              from={from}
              to={to}
              live={false}
            />
          </section>
        )}
        {incident.kind !== 'signal' && (
          <section className="report-saving">
            <h3>{t.saving.report}</h3>
            <p>
              {t.saving.reportText(
                name(incident.machine),
                saved.checks,
                `${saved.minutes} min`,
                about(saved.money),
              )}
            </p>
            <p className="quiet">{t.saving.minutes(assumed.minutesPerCheck)}</p>
          </section>
        )}
        <h3>{t.timeline}</h3>
        <ol className="log">
          {report.events.map((e) => (
            <li key={e.id}>
              <time>{clock(e.at)}</time>
              <span>{describe(e, text)}</span>
              <span className="quiet">{actorOf(e.actor, text)}</span>
            </li>
          ))}
        </ol>
        <footer>
          <p className="quiet">{t.reportNote}</p>
          <div className="actions">
            {incident.signedOffAt !== null ? (
              <strong>{t.signedOff}</strong>
            ) : view.role === 'manager' ? (
              <button
                type="button"
                className="primary"
                onClick={() => live.send({ type: 'sign_off', incident: incident.id })}
              >
                {t.signOff}
              </button>
            ) : (
              <span className="quiet">{t.signOffHelp}</span>
            )}
            <button type="button" onClick={() => window.print()}>
              {t.print}
            </button>
          </div>
        </footer>
      </article>
    </dialog>
  )
}
