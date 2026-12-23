import { Canvas, extend, useFrame, useThree, type ThreeElement } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import {
  LINES,
  NORMAL_SPEED,
  kindOf,
  machinesOf,
  type Kind,
  type Line,
  type MachineId,
} from '../../shared/protocol.ts'
import { lookOf, type Look, type PlantView } from './plant.ts'

// The three lines in 3D, drawn only from what the monitoring knows. The camera has no perspective and
// the lines stand exactly one row apart on screen, so each one sits beside its own status.

extend({ RoundedBoxGeometry })
declare module '@react-three/fiber' {
  interface ThreeElements {
    roundedBoxGeometry: ThreeElement<typeof RoundedBoxGeometry>
  }
}

const WIDTH = 20
const ROW = 4.4 // height of a line on screen, in the same units. styles.css uses the same ratio.
const TILT = { up: 7.25, back: 16 }
const LINE_GAP = (ROW * Math.hypot(TILT.up, TILT.back)) / TILT.up
const zOf = (line: Line) => (line - 2) * LINE_GAP
const SPACING = 4
const xOf = (index: number) => (index - 2) * SPACING
const BELT_Y = 1.1
const BOTTLES = 64
const BOTTLE_GAP = 0.44
const BELT_START = -10.6
const PACKER_X = xOf(4)
const SPEED = 1.15

const METAL = '#b4bebe'
const DARK = '#7d8888'
const FLOOR = '#d5dad9'
const ALARM = new THREE.Color('#c4122f')
const SILENT = new THREE.Color('#5f74b8')
const REST = new THREE.Color(METAL)

const calmMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches

interface Status {
  look: Look
  stopped: boolean
  moving: boolean
  shake: number
}

function statusOf(view: PlantView, id: MachineId): Status {
  const last = view.readings[id].at(-1)
  return {
    look: lookOf(view, id),
    stopped: last?.state === 'stopped' || last?.state === 'service',
    moving: last?.state === 'running',
    shake: Math.max(0, (last?.vibration ?? 0) - 3.2),
  }
}

type Body = THREE.MeshStandardMaterial

function Box(props: {
  at: [number, number, number]
  size: [number, number, number]
  material: Body
}) {
  return (
    <mesh position={props.at} material={props.material} castShadow receiveShadow>
      <roundedBoxGeometry args={[...props.size, 3, Math.min(0.07, Math.min(...props.size) / 3)]} />
    </mesh>
  )
}

function Tube(props: { at: [number, number, number]; r: number; h: number; material: Body }) {
  return (
    <mesh position={props.at} material={props.material} castShadow receiveShadow>
      <cylinderGeometry args={[props.r, props.r, props.h, 48]} />
    </mesh>
  )
}

/** The control box every machine has: a post with a dark screen. */
function Panel({ x, body, trim }: { x: number; body: Body; trim: Body }) {
  return (
    <>
      <Box at={[x, 0.75, 0.95]} size={[0.1, 1.5, 0.1]} material={trim} />
      <group position={[x, 1.6, 0.95]} rotation={[-0.35, 0, 0]}>
        <Box at={[0, 0, 0]} size={[0.56, 0.42, 0.12]} material={body} />
        <Box at={[0, 0.01, 0.05]} size={[0.42, 0.28, 0.06]} material={trim} />
      </group>
    </>
  )
}

/** Each machine is a frame over the belt, so the bottles stay visible in front of its back wall. */
function Shape({ kind, body, trim }: { kind: Kind; body: Body; trim: Body }) {
  switch (kind) {
    case 'filler':
      return (
        <>
          <Box at={[0, 1.35, -0.85]} size={[2.3, 2.7, 0.5]} material={body} />
          <Tube at={[0, 3.35, -0.1]} r={0.9} h={1.1} material={body} />
          <Tube at={[0, 3.92, -0.1]} r={0.78} h={0.12} material={body} />
          <Tube at={[0, 4.02, -0.1]} r={0.2} h={0.18} material={trim} />
          <Tube at={[0, 3.0, -0.1]} r={0.92} h={0.07} material={trim} />
          <Tube at={[0, 3.7, -0.1]} r={0.92} h={0.07} material={trim} />
          {[-0.66, -0.22, 0.22, 0.66].map((x) => (
            <Tube key={x} at={[x, 2.5, 0.1]} r={0.06} h={0.75} material={trim} />
          ))}
          <Tube at={[-1.02, 2.95, -0.5]} r={0.09} h={2} material={trim} />
        </>
      )
    case 'capper':
      return (
        <>
          <Box at={[0, 1.4, -0.85]} size={[1.7, 2.8, 0.5]} material={body} />
          <Box at={[0, 3.05, -0.3]} size={[1.8, 0.8, 1.6]} material={body} />
          <Tube at={[0, 2.45, 0.1]} r={0.24} h={0.6} material={trim} />
          <Tube at={[0, 2.2, 0.1]} r={0.16} h={0.3} material={body} />
          <mesh position={[0.35, 3.72, -0.3]} material={trim} castShadow>
            <cylinderGeometry args={[0.42, 0.2, 0.55, 48]} />
          </mesh>
        </>
      )
    case 'pasteurizer':
      return (
        <>
          <Box at={[0, 1.6, -0.95]} size={[3.1, 3.2, 0.5]} material={body} />
          <Box at={[0, 2.95, -0.1]} size={[3.2, 1, 1.9]} material={body} />
          {[-0.95, 0, 0.95].map((x) => (
            <group key={x}>
              <Box at={[x, 2.98, 0.84]} size={[0.72, 0.42, 0.06]} material={trim} />
              <Tube at={[x, 3.75, -0.4]} r={0.2} h={0.8} material={trim} />
              <Tube at={[x, 4.15, -0.4]} r={0.27} h={0.08} material={body} />
            </group>
          ))}
        </>
      )
    case 'labeler':
      return (
        <>
          <Box at={[0, 1.2, -0.85]} size={[1.9, 2.4, 0.5]} material={body} />
          <group position={[-0.4, 2.85, -0.5]} rotation={[Math.PI / 2, 0, 0]}>
            <Tube at={[0, 0, 0]} r={0.8} h={0.35} material={body} />
            <Tube at={[0, 0.04, 0]} r={0.3} h={0.42} material={trim} />
            <Tube at={[0, 0.07, 0]} r={0.12} h={0.44} material={body} />
          </group>
          <Tube at={[0.72, 2.15, -0.2]} r={0.16} h={1.4} material={trim} />
          <Tube at={[0.72, 2.9, -0.2]} r={0.24} h={0.1} material={body} />
          <Tube at={[0.72, 1.62, -0.2]} r={0.24} h={0.1} material={body} />
        </>
      )
    case 'packer':
      return (
        <>
          <Box at={[-0.95, 1.6, -0.6]} size={[0.3, 3.2, 0.4]} material={body} />
          <Box at={[0.95, 1.6, -0.6]} size={[0.3, 3.2, 0.4]} material={body} />
          <Box at={[0, 3.3, -0.4]} size={[2.4, 0.5, 1.4]} material={body} />
          <Tube at={[0, 2.85, 0]} r={0.12} h={0.6} material={trim} />
          <Box at={[0, 2.5, 0]} size={[0.95, 0.28, 0.6]} material={trim} />
        </>
      )
  }
}

function Machine(props: { id: MachineId; index: number; status: Status; onSelect: () => void }) {
  const { id, index, status, onSelect } = props
  const group = useRef<THREE.Group>(null)
  const still = useMemo(calmMotion, [])
  const body = useMemo(() => new THREE.MeshStandardMaterial({ color: METAL, roughness: 0.75 }), [])
  const trim = useMemo(() => new THREE.MeshStandardMaterial({ color: DARK, roughness: 0.6 }), [])
  useEffect(() => () => [body, trim].forEach((m) => m.dispose()), [body, trim])

  useFrame(({ clock }, delta) => {
    const { look } = status
    const alarm = look === 'alarm' || look === 'handled'
    const target = alarm ? ALARM : look === 'silent' ? SILENT : REST
    body.color.lerp(target, Math.min(1, delta * 5))
    // Unanswered alarms pulse. Answered ones stay lit without asking for attention.
    const pulse = look === 'alarm' && !still ? 0.25 + 0.25 * Math.sin(clock.elapsedTime * 6) : 0
    body.emissive.copy(ALARM).multiplyScalar(pulse)
    body.transparent = look === 'silent'
    body.opacity = THREE.MathUtils.lerp(body.opacity, look === 'silent' ? 0.45 : 1, 0.1)
    const shake = still || !status.moving ? 0 : Math.min(status.shake, 6) * 0.012
    group.current?.position.set(xOf(index) + Math.sin(clock.elapsedTime * 70) * shake, 0, 0)
  })

  return (
    <>
      <group ref={group} position={[xOf(index), 0, 0]}>
        <Shape kind={kindOf(id)} body={body} trim={trim} />
        <Panel x={1.35} body={body} trim={trim} />
      </group>
      <mesh
        position={[xOf(index), 2, 0]}
        onClick={onSelect}
        onPointerOver={() => (document.body.style.cursor = 'pointer')}
        onPointerOut={() => (document.body.style.cursor = '')}
      >
        <boxGeometry args={[3.7, 4.6, 3]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>
    </>
  )
}

/** Bottles queue behind a stopped machine and run out after it, like on a real belt. */
function Belt(props: { statuses: Status[]; speed: number; feeding: boolean }) {
  const { statuses, speed, feeding } = props
  const glass = useRef<THREE.InstancedMesh>(null)
  const caps = useRef<THREE.InstancedMesh>(null)
  const crates = useRef<THREE.InstancedMesh>(null)
  const state = useRef({ bottles: [] as number[], crates: [] as number[], packed: 0 })
  const dummy = useMemo(() => new THREE.Object3D(), [])

  useEffect(() => {
    // Start with a full belt, not an empty one.
    for (let x = PACKER_X - 0.3; x > BELT_START; x -= 0.6) state.current.bottles.push(x)
  }, [])

  useFrame((_, rawDelta) => {
    const delta = Math.min(rawDelta, 0.05)
    const s = state.current
    const pace =
      (speed || (statuses.some((status) => status.stopped) ? NORMAL_SPEED : 0)) / NORMAL_SPEED
    let ahead = Number.POSITIVE_INFINITY
    s.bottles = s.bottles.flatMap((x) => {
      let next = Math.min(x + SPEED * pace * delta, ahead - BOTTLE_GAP)
      statuses.forEach((status, i) => {
        const gate = xOf(i) - 0.05
        if (status.stopped && x <= gate && next > gate) next = gate
      })
      next = Math.max(next, x)
      if (next >= PACKER_X) {
        if (++s.packed % 6 === 0) s.crates.push(PACKER_X)
        return []
      }
      ahead = next
      return [next]
    })
    if (feeding && (s.bottles.at(-1) ?? 0) > BELT_START + 0.6 && s.bottles.length < BOTTLES) {
      s.bottles.push(BELT_START)
    }
    s.crates = s.crates.map((x) => x + SPEED * 0.8 * delta).filter((x) => x < 11)

    const hide = (mesh: THREE.InstancedMesh, from: number) => {
      mesh.count = from
      mesh.instanceMatrix.needsUpdate = true
    }
    if (!glass.current || !caps.current || !crates.current) return
    let capped = 0
    s.bottles.forEach((x, i) => {
      dummy.position.set(x, BELT_Y + 0.35, 0.1)
      dummy.updateMatrix()
      glass.current!.setMatrixAt(i, dummy.matrix)
      if (x > xOf(1)) {
        dummy.position.y = BELT_Y + 0.76
        dummy.updateMatrix()
        caps.current!.setMatrixAt(capped++, dummy.matrix)
      }
    })
    s.crates.forEach((x, i) => {
      dummy.position.set(x, BELT_Y + 0.35, 0.1)
      dummy.updateMatrix()
      crates.current!.setMatrixAt(i, dummy.matrix)
    })
    hide(glass.current, s.bottles.length)
    hide(caps.current, capped)
    hide(crates.current, s.crates.length)
  })

  return (
    <>
      <mesh position={[0, BELT_Y - 0.12, 0.1]} castShadow receiveShadow>
        <boxGeometry args={[WIDTH + 4, 0.2, 0.9]} />
        <meshStandardMaterial color="#8c9797" roughness={0.9} />
      </mesh>
      {/* The rails that keep the bottles on the belt. */}
      {[-0.32, 0.52].map((z) => (
        <mesh key={z} position={[0, BELT_Y + 0.22, z]} castShadow>
          <boxGeometry args={[WIDTH + 4, 0.05, 0.05]} />
          <meshStandardMaterial color={DARK} roughness={0.5} />
        </mesh>
      ))}
      {Array.from({ length: 11 }, (_, i) => (
        <mesh key={i} position={[(i - 5) * 2, 0.5, 0.1]} castShadow>
          <boxGeometry args={[0.12, 1, 0.6]} />
          <meshStandardMaterial color={DARK} />
        </mesh>
      ))}
      <instancedMesh
        ref={glass}
        args={[undefined, undefined, BOTTLES]}
        castShadow
        frustumCulled={false}
      >
        <cylinderGeometry args={[0.13, 0.16, 0.7, 14]} />
        <meshStandardMaterial color="#f4f7f6" roughness={0.35} />
      </instancedMesh>
      <instancedMesh ref={caps} args={[undefined, undefined, BOTTLES]} frustumCulled={false}>
        <cylinderGeometry args={[0.1, 0.1, 0.13, 12]} />
        <meshStandardMaterial color="#3a4446" />
      </instancedMesh>
      <instancedMesh
        ref={crates}
        args={[undefined, undefined, 12]}
        castShadow
        frustumCulled={false}
      >
        <boxGeometry args={[0.95, 0.7, 0.75]} />
        <meshStandardMaterial color="#e6eae9" roughness={0.9} />
      </instancedMesh>
    </>
  )
}

function Camera() {
  const { camera, size } = useThree()
  useEffect(() => {
    const ortho = camera as THREE.OrthographicCamera
    ortho.zoom = size.width / WIDTH
    ortho.position.set(0, 2.25 + TILT.up * 2.5, TILT.back * 2.5)
    ortho.lookAt(0, 2.25, 0)
    ortho.updateProjectionMatrix()
  }, [camera, size.width])
  return null
}

export default function Scene(props: { view: PlantView; onSelect: (id: MachineId) => void }) {
  const { view, onSelect } = props
  return (
    <Canvas
      orthographic
      shadows="percentage"
      dpr={[1, 2]}
      camera={{ near: 0.1, far: 100 }}
      aria-hidden="true"
    >
      <Camera />
      <color attach="background" args={[FLOOR]} />
      <hemisphereLight args={['#ffffff', '#9aa5a5', 1.7]} />
      <directionalLight
        position={[-12, 24, 18]}
        intensity={2.1}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-18}
        shadow-camera-right={18}
        shadow-camera-top={16}
        shadow-camera-bottom={-16}
      />
      <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[60, 80]} />
        <shadowMaterial opacity={0.16} />
      </mesh>
      {LINES.map((line) => {
        const statuses = machinesOf(line).map((id) => statusOf(view, id))
        const { conditions, decision } = view.control
        return (
          <group key={line} position={[0, 0, zOf(line)]}>
            <Belt
              statuses={statuses}
              speed={view.stats.rates[line - 1]!}
              feeding={decision.speeds[line - 1]! > 0 && conditions[line - 1] !== 'draining'}
            />
            {machinesOf(line).map((id, i) => (
              <Machine
                key={id}
                id={id}
                index={i}
                status={statuses[i]!}
                onSelect={() => onSelect(id)}
              />
            ))}
          </group>
        )
      })}
    </Canvas>
  )
}
