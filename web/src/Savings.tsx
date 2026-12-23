import { BOTTLE_VALUE, MACHINE_IDS, type MachineId } from '../../shared/protocol.ts'
import { useText } from './i18n.tsx'
import type { PlantView } from './plant.ts'
import { MINUTE_VALUE, savedOn, savedPerYear, searchPath, type Assumptions } from './savings.ts'

/** The search Line Watch makes unnecessary, drawn under the machines it would pass. */
export function Savings(props: {
  machine: MachineId
  view: PlantView
  now: number
  assumed: Assumptions
  onAssume: (assumed: Assumptions) => void
}) {
  const { machine, view, now, assumed, onAssume } = props
  const { t, name, number, money, about, duration } = useText()
  const incident = view.incidents.findLast((i) => i.machine === machine && i.kind !== 'signal')
  const path = searchPath(machine)
  const saved = savedOn(machine, assumed)
  const checked = incident
    ? Math.floor((now - incident.openedAt) / (assumed.minutesPerCheck * 60_000))
    : null
  const lost = incident?.status === 'resolved' ? incident.lost * BOTTLE_VALUE : null

  return (
    <section className="savings" aria-labelledby="savings-title">
      <header>
        <h2 id="savings-title">
          {incident
            ? t.saving.found(name(machine), duration(incident.openedAt - incident.startedAt))
            : t.saving.ifFails(name(machine))}
        </h2>
        <p>{t.saving.search}</p>
      </header>
      <ol className="search">
        {MACHINE_IDS.map((id) => {
          const step = path.indexOf(id)
          if (step < 0) return <li key={id} className="is-skipped" />
          const state =
            checked === null
              ? t.saving.check(step + 1)
              : step === checked
                ? t.saving.checking
                : step > checked
                  ? t.saving.notYet
                  : id === machine
                    ? t.saving.foundHere
                    : t.saving.notIt
          return (
            <li key={id} className={step === checked ? 'is-current' : ''}>
              <strong>{t.machines[id]}</strong>
              <span>{state}</span>
              <span>
                {t.saving.gone(about((step + 1) * assumed.minutesPerCheck * MINUTE_VALUE))}
              </span>
            </li>
          )
        })}
      </ol>
      <div className="savings-result">
        <dl>
          {lost !== null && (
            <>
              <div>
                <dt>{t.saving.lostWith}</dt>
                <dd>{money(lost)}</dd>
              </div>
              <div>
                <dt>{t.saving.lostWithout}</dt>
                <dd>{about(lost + saved.money)}</dd>
              </div>
            </>
          )}
          <div className="is-saved">
            <dt>{t.saving.saved}</dt>
            <dd>{about(saved.money)}</dd>
            <dd className="sum">
              {t.saving.sum(saved.checks, number(assumed.minutesPerCheck), about(MINUTE_VALUE))}
            </dd>
          </div>
          <div>
            <dt>{t.saving.year}</dt>
            <dd>{about(savedPerYear(assumed))}</dd>
          </div>
        </dl>
        <div className="assumptions">
          <label>
            <span>{t.saving.minutes(assumed.minutesPerCheck)}</span>
            <input
              type="range"
              min={1}
              max={15}
              value={assumed.minutesPerCheck}
              onChange={(e) => onAssume({ ...assumed, minutesPerCheck: Number(e.target.value) })}
            />
          </label>
          <label>
            <span>{t.saving.stops(assumed.stopsPerMonth)}</span>
            <input
              type="range"
              min={1}
              max={30}
              value={assumed.stopsPerMonth}
              onChange={(e) => onAssume({ ...assumed, stopsPerMonth: Number(e.target.value) })}
            />
          </label>
          <p className="quiet">{t.saving.assumption}</p>
        </div>
      </div>
    </section>
  )
}
