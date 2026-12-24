import { useEffect, useRef, useState } from 'react'
import { HISTORY, PLAN, TICK_MS, type Output } from '../../shared/protocol.ts'
import { useText } from './i18n.tsx'

const H = 260
const PAD = { left: 34, right: 8, top: 10, bottom: 22 }
const TOP = 150

/** Bottles made each minute, here and in the twin factory. The space between them is the saving. */
export function OutputChart({ output, now }: { output: Output[]; now: number }) {
  const { t, number } = useText()
  const svg = useRef<SVGSVGElement>(null)
  const [W, setW] = useState(600)
  const [hovered, setHovered] = useState<number | null>(null)
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setW(entry!.contentRect.width || 600))
    observer.observe(svg.current!)
    return () => observer.disconnect()
  }, [])
  const span = HISTORY * TICK_MS
  const from = now - span
  const x = (at: number) => PAD.left + ((at - from) / span) * (W - PAD.left - PAD.right)
  const y = (v: number) => H - PAD.bottom - (v / TOP) * (H - PAD.top - PAD.bottom)
  const points = output.filter((p) => p.at >= from)
  const line = (points: Output[], of: 'here' | 'twin') =>
    points.map((p) => `${x(p.at).toFixed(1)} ${y(p[of]).toFixed(1)}`)
  const here = line(points, 'here')
  const twin = line(points, 'twin')
  const last = points.at(-1)
  const picked = hovered === null ? undefined : points[Math.min(hovered, points.length - 1)]
  const pick = (clientX: number, box: DOMRect) => {
    const px = ((clientX - box.left) / box.width) * W
    let best = 0
    points.forEach((p, i) => {
      if (Math.abs(x(p.at) - px) < Math.abs(x(points[best]!.at) - px)) best = i
    })
    if (points.length) setHovered(best)
  }
  const when = (at: number) => {
    const minutes = Math.round((now - at) / TICK_MS)
    return minutes <= 1 ? t.now : t.minutesAgo(minutes)
  }

  return (
    <figure className="chart output">
      <figcaption>
        <h3>{t.value.output}</h3>
        {picked ? (
          <output aria-hidden="true">
            {t.value.at(when(picked.at), number(picked.here), number(picked.twin))}
          </output>
        ) : (
          <>
            <span className="key is-here">{t.value.with}</span>
            <span className="key is-twin">{t.value.without}</span>
          </>
        )}
      </figcaption>
      <svg
        ref={svg}
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={t.value.chart(number(last?.here ?? 0), number(last?.twin ?? 0))}
        tabIndex={0}
        onPointerMove={(e) => pick(e.clientX, e.currentTarget.getBoundingClientRect())}
        onPointerLeave={() => setHovered(null)}
        onBlur={() => setHovered(null)}
        onKeyDown={(e) => {
          const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key]
          if (!step || !points.length) return
          e.preventDefault()
          setHovered((i) => Math.max(0, Math.min(points.length - 1, (i ?? points.length) + step)))
        }}
      >
        {[0, 40, 80, PLAN].map((v) => (
          <g key={v}>
            <line className="grid" x1={PAD.left} x2={W - PAD.right} y1={y(v)} y2={y(v)} />
            <text className="tick" x={PAD.left - 6} y={y(v) + 4} textAnchor="end">
              {v}
            </text>
          </g>
        ))}
        <text className="tick" x={PAD.left + 4} y={y(PLAN) - 6}>
          {t.value.plan(PLAN)}
        </text>
        {[100, 50].map((s) => (
          <text key={s} className="tick" x={x(now - s * 1000)} y={H - 4} textAnchor="middle">
            {t.minutesAgo(s)}
          </text>
        ))}
        {points.length > 1 && (
          <>
            <path className="gap" d={`M${here.join('L')}L${twin.toReversed().join('L')}Z`} />
            <path className="twin" d={`M${twin.join('L')}`} />
            <path className="line" d={`M${here.join('L')}`} />
          </>
        )}
        {picked && (
          <g>
            <line
              className="cross"
              x1={x(picked.at)}
              x2={x(picked.at)}
              y1={PAD.top}
              y2={H - PAD.bottom}
            />
            <circle className="dot" cx={x(picked.at)} cy={y(picked.twin)} r={4} />
            <circle className="dot" cx={x(picked.at)} cy={y(picked.here)} r={4.5} />
          </g>
        )}
      </svg>
    </figure>
  )
}
