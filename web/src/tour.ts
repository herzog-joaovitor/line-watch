import { useEffect, useRef, useState } from 'react'
import type { MachineId } from '../../shared/protocol.ts'
import type { Live } from './live.ts'

// The guided demo: breaks a machine, then answers and repairs it like an operator would, leaving time
// to read each step. It only sends commands a visitor could send, so nothing in it is staged.

const MACHINE: MachineId = '1-pasteurizer'
const READ_MS = { open: 9000, acknowledged: 7000 }

export function useTour({ view, send, setRole }: Live) {
  const [phase, setPhase] = useState<'off' | 'starting' | 'running'>('off')
  const after = useRef(0)
  const incident = view?.incidents.findLast(
    (i) => i.machine === MACHINE && i.kind !== 'signal' && i.id > after.current,
  )
  const role = view?.role
  const done = incident?.status === 'resolved' && view?.control.decision.reason === 'normal'

  useEffect(() => {
    if (phase === 'starting' && role === 'operator') {
      send({ type: 'fault', machine: MACHINE, fault: 'overheat' })
      setPhase('running')
    }
  }, [phase, role, send])

  const { id, status } = incident ?? {}
  useEffect(() => {
    if (phase !== 'running' || id === undefined) return
    if (status !== 'open' && status !== 'acknowledged') return
    const type = status === 'open' ? 'acknowledge' : 'repair'
    const timer = setTimeout(() => send({ type, incident: id }), READ_MS[status])
    return () => clearTimeout(timer)
  }, [phase, id, status, send])

  useEffect(() => {
    if (phase === 'running' && done) setPhase('off')
  }, [phase, done])

  return {
    running: phase !== 'off',
    start: () => {
      const unfinished = view?.incidents.find(
        (i) => i.machine === MACHINE && i.kind !== 'signal' && i.status !== 'resolved',
      )
      after.current = unfinished ? unfinished.id - 1 : (view?.incidents.at(-1)?.id ?? 0)
      if (role === 'manager') setRole?.('operator')
      setPhase('starting')
    },
    stop: () => setPhase('off'),
  }
}
