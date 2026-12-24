import type { Command, Incident } from '../../shared/protocol.ts'
import { useText } from './i18n.tsx'
import type { PlantView } from './plant.ts'

// Small pieces used by more than one section of the page.

export const serverNow = (view: PlantView) => Date.now() + view.clockOffset

export function Choice<T extends string>(props: {
  label: string
  value: T
  options: { value: T; label: string }[]
  onChange: (value: T) => void
}) {
  return (
    <div className="choice" role="group" aria-label={props.label}>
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

/** Problems have a shape as well as a colour. */
export function Mark({ kind }: { kind: Incident['kind'] }) {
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

/** The one thing to do next about a problem. Nothing while it is being repaired. */
export function NextStep(props: { incident: Incident; send: (command: Command) => void }) {
  const { incident, send } = props
  const { t } = useText()
  const { id, status, kind } = incident
  if (status !== 'open' && status !== 'acknowledged') return null
  const type = status === 'open' ? 'acknowledge' : 'repair'
  return (
    <button type="button" className="primary" onClick={() => send({ type, incident: id })}>
      {status === 'open' ? t.acknowledge : kind === 'signal' ? t.reconnect : t.repair}
    </button>
  )
}

export function nextHelp({ status, kind }: Incident, { t }: ReturnType<typeof useText>): string {
  if (status === 'open') return t.next.open
  if (status === 'acknowledged') {
    return kind === 'signal' ? t.next.acknowledgedSignal : t.next.acknowledged
  }
  return t.next.repairing
}
