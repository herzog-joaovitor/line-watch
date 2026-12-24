import { useCallback, useEffect, useRef, useState } from 'react'
import type { Command, PlantKey, ServerMessage } from '../../shared/protocol.ts'
import { apply, type PlantView } from './plant.ts'

// Opens the factory, keeps the live connection up and reconnects by itself.

const STORAGE_KEY = 'line-watch'
const SILENT_AFTER_MS = 6000 // the server speaks every second, so this long means a dead connection

export type Phase = 'connecting' | 'live' | 'reconnecting' | 'busy' | 'limited'

export function backoff(attempt: number, random = Math.random()): number {
  return Math.min(500 * 2 ** attempt, 10_000) * (0.5 + random / 2)
}

function stored(): PlantKey | null {
  try {
    const { token } = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Partial<PlantKey>
    return token ? { token } : null
  } catch {
    return null
  }
}

function store(key: PlantKey | null) {
  try {
    if (key) localStorage.setItem(STORAGE_KEY, JSON.stringify(key))
    else localStorage.removeItem(STORAGE_KEY)
  } catch {
    // Private windows may refuse storage. The factory then lasts until the page closes.
  }
}

export interface Live {
  view: PlantView | null
  phase: Phase
  token: string | null
  send: (command: Command) => void
}

export function useLive(): Live {
  const [key, setKey] = useState<PlantKey | null>(stored)
  const [view, setView] = useState<PlantView | null>(null)
  const [phase, setPhase] = useState<Phase>('connecting')
  const socket = useRef<WebSocket | null>(null)

  useEffect(() => {
    let stopped = false
    let retry: ReturnType<typeof setTimeout>
    let attempt = 0
    let lastHeard = Date.now()
    let current: WebSocket | null = null

    const again = () => {
      if (stopped) return
      setPhase((p) => (p === 'live' || p === 'reconnecting' ? 'reconnecting' : 'connecting'))
      clearTimeout(retry)
      retry = setTimeout(open, backoff(attempt++))
    }

    const create = async () => {
      try {
        const response = await fetch('/api/plants', { method: 'POST' })
        if (stopped) return
        if (response.status === 429) return setPhase('limited')
        if (!response.ok) return again()
        const created = (await response.json()) as PlantKey
        store(created)
        setKey(created)
      } catch {
        again()
      }
    }

    const open = () => {
      if (!key) return void create()
      const ws = new WebSocket(`${location.origin.replace(/^http/, 'ws')}/api/live`)
      current = ws
      socket.current = ws
      lastHeard = Date.now()
      ws.onopen = () => {
        ws.send(JSON.stringify({ type: 'join', token: key.token }))
      }
      ws.onmessage = (event) => {
        lastHeard = Date.now()
        const message = JSON.parse(event.data as string) as ServerMessage
        if (message.type === 'error') return
        if (message.type === 'snapshot') {
          attempt = 0
          setPhase('live')
        }
        setView((v) => apply(v, message, Date.now()))
      }
      ws.onclose = (event) => {
        if (stopped || current !== ws) return
        if (event.code === 4001) return setPhase('busy')
        if (event.code === 4000) {
          // The factory was cleaned up, so start a new one.
          store(null)
          return setKey(null)
        }
        again()
      }
    }

    // A connection can die without a close event, for example when a phone changes networks.
    const watchdog = setInterval(() => {
      if (current?.readyState !== WebSocket.OPEN || Date.now() - lastHeard < SILENT_AFTER_MS) return
      const dead = current
      current = null
      dead.close()
      again()
    }, 2000)

    open()
    return () => {
      stopped = true
      clearTimeout(retry)
      clearInterval(watchdog)
      current?.close()
    }
  }, [key])

  const send = useCallback((command: Command) => {
    if (socket.current?.readyState === WebSocket.OPEN) socket.current.send(JSON.stringify(command))
  }, [])

  return {
    view,
    phase,
    send,
    token: key?.token ?? null,
  }
}
