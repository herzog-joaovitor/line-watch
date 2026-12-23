import { NORMAL_SPEED, RATED_SPEED, type Line, type Policy } from '../../shared/protocol.ts'
import { optionsFor } from '../../shared/plan.ts'
import { useText } from './i18n.tsx'
import type { Live } from './live.ts'
import { OutputChart } from './OutputChart.tsx'
import { lineInTrouble, type PlantView } from './plant.ts'

/** What moving the work has saved so far, measured against the twin factory. */
export function Value({ view, now }: { view: PlantView; now: number }) {
  const { t, about } = useText()
  const { cost, costWithout } = view.stats
  return (
    <section className="value" aria-labelledby="value-title">
      <div className="value-text">
        <h2 id="value-title">{t.value.title}</h2>
        <dl>
          <div>
            <dt>{t.value.without}</dt>
            <dd>{about(costWithout)}</dd>
          </div>
          <div>
            <dt>{t.value.with}</dt>
            <dd>{about(cost)}</dd>
          </div>
          <div className="is-saved">
            <dt>{t.value.saved}</dt>
            <dd>{about(Math.max(0, costWithout - cost))}</dd>
          </div>
        </dl>
        <p className="quiet">{t.value.how}</p>
      </div>
      <OutputChart output={view.output} now={now} />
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
  return (
    <section className="options" aria-labelledby="options-title">
      <h2 id="options-title">{real ? t.options.now(subject) : t.options.ifStops(subject)}</h2>
      <ul>
        {options.map((o) => (
          <li key={o.id} className={o.id === best ? 'is-best' : ''}>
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
  const manager = view.role === 'manager'
  const set = (change: Partial<Policy>) => live.send({ type: 'policy', ...policy, ...change })
  return (
    <section className="rules" aria-labelledby="rules-title">
      <h2 id="rules-title">{t.rules.title}</h2>
      <label>
        <input
          type="checkbox"
          checked={policy.autopilot}
          disabled={!manager}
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
          disabled={!manager || !policy.autopilot}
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
        {manager && (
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
        )}
      </div>
      {!manager && (
        <p className="quiet">
          {t.rules.managerOnly}{' '}
          {live.setRole && (
            <button type="button" className="plain" onClick={() => live.setRole?.('manager')}>
              {t.rules.beManager}
            </button>
          )}
        </p>
      )}
    </section>
  )
}

export function How() {
  const { t } = useText()
  return (
    <section className="how" aria-labelledby="how-title">
      <h2 id="how-title">{t.how.title}</h2>
      <ol>
        {t.how.steps.map(([name, text]) => (
          <li key={name}>
            <h3>{name}</h3>
            <p>{text}</p>
          </li>
        ))}
      </ol>
    </section>
  )
}
