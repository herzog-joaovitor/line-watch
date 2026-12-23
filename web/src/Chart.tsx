import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { SPECS, kindOf, type MachineId, type Metric, type Reading } from '../../shared/protocol.ts'
import { useText } from './i18n.tsx'

const GAP_MS = 2500 // readings come every second: a longer step means some are missing

/** Splits readings into stretches without gaps, so a lost signal shows as a break in the line. */
export function stretches(readings: Reading[]): Reading[][] {
  const out: Reading[][] = []
  for (const r of readings) {
    const last = out.at(-1)
    if (last && r.at - last.at(-1)!.at <= GAP_MS) last.push(r)
    else out.push([r])
  }
  return out
}

function path(points: Reading[], x: (at: number) => number, y: (r: Reading) => number): string {
  return points.map((r, i) => `${i ? 'L' : 'M'}${x(r.at).toFixed(1)} ${y(r).toFixed(1)}`).join('')
}

/** A tiny line without axes. The number next to it carries the value. */
export function Sparkline(props: {
  readings: Reading[]
  machine: MachineId
  metric: Metric
  limit: number
  now: number
}) {
  const { readings, machine, metric, limit, now } = props
  const from = now - 60_000
  const low = SPECS[kindOf(machine)][metric] * 0.8
  const high = Math.max(limit * 1.05, ...readings.map((r) => r[metric]))
  const x = (at: number) => ((at - from) / 60_000) * 100
  const y = (r: Reading) => 24 - ((r[metric] - low) / (high - low)) * 22
  return (
    <svg className="spark" viewBox="0 0 100 26" preserveAspectRatio="none" aria-hidden="true">
      {stretches(readings.filter((r) => r.at >= from)).map((s) => (
        <path key={s[0]!.at} d={path(s, x, y)} />
      ))}
    </svg>
  )
}

const H = 150
const PAD = { left: 34, right: 8, top: 12, bottom: 20 }

function ticks(low: number, high: number): number[] {
  const step = [1, 2, 5, 10, 20, 50].find((s) => (high - low) / s <= 4) ?? 100
  const out = []
  for (let v = Math.ceil(low / step) * step; v <= high; v += step) out.push(v)
  return out
}

export function Chart(props: {
  readings: Reading[]
  machine: MachineId
  metric: Metric
  limit: number
  from: number
  to: number
  /** Live charts count back from now. Report charts show the time of day. */
  live: boolean
}) {
  const { readings, machine, metric, limit, from, to, live } = props
  const { t, number, clock } = useText()
  const [hovered, setHovered] = useState<number | null>(null)
  const clip = useId()
  // Drawn at its real size, so the text stays readable at any width.
  const svg = useRef<SVGSVGElement>(null)
  const [W, setW] = useState(400)
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setW(entry!.contentRect.width || 400))
    observer.observe(svg.current!)
    return () => observer.disconnect()
  }, [])
  const digits = metric === 'vibration' ? 1 : 0
  const unit = t.units[metric]

  const visible = useMemo(
    () => readings.filter((r) => r.at >= from && r.at <= to),
    [readings, from, to],
  )
  const values = visible.map((r) => r[metric])
  const low = Math.min(SPECS[kindOf(machine)][metric] * 0.8, ...values)
  const high = Math.max(limit * 1.12, ...values.map((v) => v * 1.05))
  const x = (at: number) => PAD.left + ((at - from) / (to - from)) * (W - PAD.left - PAD.right)
  const y = (v: number) => H - PAD.bottom - ((v - low) / (high - low)) * (H - PAD.top - PAD.bottom)
  const last = visible.at(-1)
  const index = hovered === null ? null : Math.min(hovered, visible.length - 1)
  const picked = index === null ? undefined : visible[index]

  const pick = (clientX: number, box: DOMRect) => {
    const at =
      from +
      ((((clientX - box.left) / box.width) * W - PAD.left) / (W - PAD.left - PAD.right)) *
        (to - from)
    let best = 0
    visible.forEach((r, i) => {
      if (Math.abs(r.at - at) < Math.abs(visible[best]!.at - at)) best = i
    })
    if (visible.length) setHovered(best)
  }
  const when = (at: number) => {
    if (!live) return clock(at)
    const s = Math.round((to - at) / 1000)
    return s <= 1 ? t.now : t.minutesAgo(s)
  }
  const marks = live
    ? [100, 50].map((s) => ({ at: to - s * 1000, label: t.minutesAgo(s) }))
    : [0.15, 0.5, 0.85].map((f) => from + (to - from) * f).map((at) => ({ at, label: clock(at) }))
  const label = t.chartLabel(
    t.metrics[metric],
    last ? `${number(last[metric], digits)} ${unit}` : t.noSignal,
    `${number(limit, digits)} ${unit}`,
  )

  return (
    <figure className="chart">
      <figcaption>
        <span>
          {t.metrics[metric]}, {unit}
        </span>
        <output className="chart-value" aria-hidden="true">
          {picked ? (
            <>
              <strong>{number(picked[metric], digits)}</strong> {when(picked.at)}
            </>
          ) : (
            <>
              {t.limit} <strong>{number(limit, digits)}</strong>
            </>
          )}
        </output>
      </figcaption>
      <svg
        ref={svg}
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={label}
        tabIndex={0}
        onPointerMove={(e) => pick(e.clientX, e.currentTarget.getBoundingClientRect())}
        onPointerLeave={() => setHovered(null)}
        onBlur={() => setHovered(null)}
        onKeyDown={(e) => {
          const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key]
          if (!step || !visible.length) return
          e.preventDefault()
          setHovered((i) => Math.max(0, Math.min(visible.length - 1, (i ?? visible.length) + step)))
        }}
      >
        <clipPath id={clip}>
          <rect x={PAD.left} y={0} width={W - PAD.left - PAD.right} height={H - PAD.bottom} />
        </clipPath>
        {ticks(low, high).map((v) => (
          <g key={v}>
            <line className="grid" x1={PAD.left} x2={W - PAD.right} y1={y(v)} y2={y(v)} />
            <text className="tick" x={PAD.left - 6} y={y(v) + 4} textAnchor="end">
              {number(v)}
            </text>
          </g>
        ))}
        {marks.map(({ at, label: text }) => (
          <text key={text} className="tick" x={x(at)} y={H - 4} textAnchor="middle">
            {text}
          </text>
        ))}
        <g clipPath={`url(#${clip})`}>
          {high > limit && (
            <rect className="over" x={PAD.left} y={0} width={W} height={Math.max(0, y(limit))} />
          )}
          {stretches(visible).map((s) => (
            <path key={s[0]!.at} className="line" d={path(s, x, (r) => y(r[metric]))} />
          ))}
        </g>
        <line className="limit" x1={PAD.left} x2={W - PAD.right} y1={y(limit)} y2={y(limit)} />
        {picked && (
          <g>
            <line
              className="cross"
              x1={x(picked.at)}
              x2={x(picked.at)}
              y1={PAD.top}
              y2={H - PAD.bottom}
            />
            <circle className="dot" cx={x(picked.at)} cy={y(picked[metric])} r={4.5} />
          </g>
        )}
      </svg>
    </figure>
  )
}
