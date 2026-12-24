import { NORMAL_SPEED, RATED_SPEED, type Line, type Policy } from '../../shared/protocol.ts'
import { optionsFor } from '../../shared/plan.ts'
import { useText } from './i18n.tsx'
import type { Live } from './live.ts'
import { OutputChart } from './OutputChart.tsx'
import { lineInTrouble, type PlantView } from './plant.ts'

/** What failures cost here and in the twin, which the page calls a regular factory. */
export function Value({ view, now }: { view: PlantView; now: number }) {
  const { t, about, number } = useText()
  const { stats } = view
  const { cost, costWithout } = stats
  const most = Math.max(cost, costWithout)
  const rows = [
    {
      id: 'twin',
      name: t.value.without,
      cost: costWithout,
      short: stats.behindWithout,
      scrapped: stats.scrappedWithout,
    },
    { id: 'here', name: t.value.with, cost, short: stats.behind, scrapped: stats.scrapped },
  ]
  return (
    <section className="value" aria-labelledby="value-title">
      <header>
        <h2 id="value-title">{t.value.title}</h2>
        <p>{t.value.intro}</p>
      </header>
      <div className="value-money">
        <h3>{t.value.lost}</h3>
        <dl>
          {rows.map((row) => (
            <div key={row.id} className={`is-${row.id}`}>
              <dt>{row.name}</dt>
              <dd>{about(row.cost)}</dd>
              <dd className="bar" aria-hidden="true">
                <span style={{ width: `${most > 0 ? (row.cost / most) * 100 : 0}%` }} />
              </dd>
              <dd className="made">
                {t.value.made(number(Math.max(0, row.short)), number(row.scrapped))}
              </dd>
            </div>
          ))}
          <div className="is-saved">
            <dt>{t.value.saved}</dt>
            <dd>{about(Math.max(0, costWithout - cost))}</dd>
          </div>
        </dl>
        {most === 0 && <p>{t.value.same}</p>}
      </div>
      <OutputChart output={view.output} now={now} />
      <details>
        <summary>{t.value.basisTitle}</summary>
        <ul>
          {t.value.basis.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </details>
    </section>
  )
}

/** Each way to handle a repair, with its price, so the owner can choose knowingly. */
export function Options({ view, line }: { view: PlantView; line: Line }) {
  const { t, about, number } = useText()
  const { conditions, policy } = view.control
  const real = lineInTrouble(view)
  const subject = real ?? line
  // With nothing broken, show what would happen if the chosen line stopped.
  const assumed = real
    ? conditions
    : conditions.map((c, i) => (i === subject - 1 ? ('stopped' as const) : c))
  const { options, best } = optionsFor(subject, assumed, policy)
  const most = Math.max(...options.map((o) => o.cost))
  return (
    <section className="options" aria-labelledby="options-title">
      <h2 id="options-title">{real ? t.options.now(subject) : t.options.ifStops(subject)}</h2>
      <ul>
        {options.map((o) => (
          <li
            key={o.id}
            className={`${o.id === best ? 'is-best' : ''}${o.id === 'nothing' ? ' is-twin' : ''}`}
          >
            <span>
              <strong>{t.options.names[o.id]}</strong>
              <small>
                {o.id === best
                  ? t.options.best
                  : !o.allowed
                    ? t.options.forbidden
                    : t.options.notes[o.id]}
              </small>
            </span>
            <span className="option-cost">
              <b>{t.options.loses(about(o.cost))}</b>
              <small>
                {o.backIn === null
                  ? t.options.never
                  : t.options.backIn(number(Math.max(1, Math.round(o.backIn))))}
              </small>
            </span>
            <span className="bar" aria-hidden="true">
              <span style={{ width: `${most > 0 ? (o.cost / most) * 100 : 0}%` }} />
            </span>
          </li>
        ))}
      </ul>
      <p className="quiet">{t.options.basis}</p>
    </section>
  )
}

/** What Line Watch may do without asking. */
export function Rules({ view, live }: { view: PlantView; live: Live }) {
  const { t } = useText()
  const { policy } = view.control
  const set = (change: Partial<Policy>) => live.send({ type: 'policy', ...policy, ...change })
  return (
    <section className="rules" aria-labelledby="rules-title">
      <h2 id="rules-title">{t.rules.title}</h2>
      <label>
        <input
          type="checkbox"
          checked={policy.autopilot}
          onChange={(e) => set({ autopilot: e.target.checked })}
        />
        <span>
          {t.rules.autopilot}
          <small>{t.rules.autopilotHelp}</small>
        </span>
      </label>
      <label>
        <input
          type="checkbox"
          checked={policy.catchUp}
          disabled={!policy.autopilot}
          onChange={(e) => set({ catchUp: e.target.checked })}
        />
        <span>
          {t.rules.catchUp}
          <small>{t.rules.catchUpHelp}</small>
        </span>
      </label>
      <div className="rule-speed" role="group" aria-label={t.rules.maxSpeed}>
        <span>
          {t.rules.maxSpeed}: <strong>{policy.maxSpeed}</strong>
          <small>{t.rules.maxSpeedHelp(NORMAL_SPEED, RATED_SPEED)}</small>
        </span>
        <span className="actions">
          <button
            type="button"
            disabled={policy.maxSpeed <= NORMAL_SPEED}
            onClick={() => set({ maxSpeed: policy.maxSpeed - 1 })}
          >
            {t.lower}
          </button>
          <button
            type="button"
            disabled={policy.maxSpeed >= RATED_SPEED}
            onClick={() => set({ maxSpeed: policy.maxSpeed + 1 })}
          >
            {t.raise}
          </button>
        </span>
      </div>
    </section>
  )
}

export function How() {
  const { t } = useText()
  return (
    <details className="how">
      <summary>{t.how.title}</summary>
      <ol>
        {t.how.steps.map(([name, text]) => (
          <li key={name}>
            <h3>{name}</h3>
            <p>{text}</p>
          </li>
        ))}
      </ol>
    </details>
  )
}
