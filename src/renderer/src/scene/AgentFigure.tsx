import { useMemo, useRef, useState } from 'react'
import { useFrame } from '@react-three/fiber'
import { Html } from '@react-three/drei'
import * as THREE from 'three'
import type { AgentDefinition, AgentRuntimeState } from '@shared/types'
import { deskSpot, loungeSpot, route } from './layout'

const SPEED = 3
const SKIN = '#f1c7a5'

interface Props {
  def: AgentDefinition
  state: AgentRuntimeState
  index: number
  pendingApprovals: number
  selected: boolean
  onSelect(): void
}

const ACTIVITY_ICON: Record<string, string> = {
  resting: '☕',
  walking: '🚶',
  thinking: '💭',
  researching: '🔎',
  writing: '⌨️',
  'awaiting-approval': '✋',
  error: '⚠️'
}

/**
 * A stylised office worker. Walks to its cubicle when it has a task and back to the
 * break room when it's done, following the floor plan's route so it uses the doors
 * and goes round the furniture.
 */
export function AgentFigure({ def, state, index, pendingApprovals, selected, onSelect }: Props) {
  const root = useRef<THREE.Group>(null)
  const body = useRef<THREE.Group>(null)
  const leftLeg = useRef<THREE.Mesh>(null)
  const rightLeg = useRef<THREE.Mesh>(null)
  const leftArm = useRef<THREE.Mesh>(null)
  const rightArm = useRef<THREE.Mesh>(null)
  const [hovered, setHovered] = useState(false)
  const [walking, setWalking] = useState(false)

  const atWork = state.taskId !== null
  const lounge = loungeSpot(index)
  const desk = useMemo(() => deskSpot(def.desk), [def.desk])

  // One fixed path from the agent's break room seat (start) to its desk (end).
  // Getting a task walks it forwards, finishing walks it back, even mid-journey.
  const path = useMemo(() => route(lounge, desk).map(([x, z]) => new THREE.Vector3(x, 0, z)), [lounge, desk])
  /** The agent is always somewhere between path[leg] and path[leg + 1]. */
  const leg = useRef(0)
  const initialised = useRef(false)
  const wasMoving = useRef(false)

  useFrame((_, dt) => {
    const g = root.current
    if (!g) return
    const last = path.length - 1
    if (!initialised.current) {
      g.position.copy(atWork ? path[last] : path[0])
      g.rotation.y = atWork ? desk.facing : lounge.facing
      leg.current = atWork ? last - 1 : 0
      initialised.current = true
    }

    const goal = atWork ? path[last] : path[0]
    let moving = false
    if (g.position.distanceToSquared(goal) > 1e-6) {
      moving = true
      let budget = SPEED * Math.min(dt, 0.1)
      // Spend this frame's distance along the path, turning corners as needed.
      while (budget > 0) {
        const next = path[atWork ? leg.current + 1 : leg.current]
        const delta = next.clone().sub(g.position)
        const dist = delta.length()
        if (dist > 1e-4) {
          const want = Math.atan2(delta.x, delta.z)
          g.rotation.y = lerpAngle(g.rotation.y, want, 0.25)
        }
        if (dist > budget) {
          g.position.addScaledVector(delta.normalize(), budget)
          break
        }
        g.position.copy(next)
        budget -= dist
        if (atWork && leg.current < last - 1) leg.current++
        else if (!atWork && leg.current > 0) leg.current--
        else break
      }
    } else {
      g.rotation.y = lerpAngle(g.rotation.y, atWork ? desk.facing : lounge.facing, 0.12)
    }
    if (moving !== wasMoving.current) {
      wasMoving.current = moving
      setWalking(moving)
    }

    // Pose: walking swings limbs, sitting lowers the body, working taps the keyboard.
    const t = performance.now() / 1000
    const seated = !moving
    const swing = moving ? Math.sin(t * 10) * 0.6 : 0
    if (leftLeg.current && rightLeg.current) {
      leftLeg.current.rotation.x = seated ? -Math.PI / 2 : swing
      rightLeg.current.rotation.x = seated ? -Math.PI / 2 : -swing
    }
    const typing = !moving && atWork && (state.activity === 'writing' || state.activity === 'researching')
    if (leftArm.current && rightArm.current) {
      if (moving) {
        leftArm.current.rotation.x = -swing
        rightArm.current.rotation.x = swing
      } else if (atWork) {
        leftArm.current.rotation.x = -1.2 + (typing ? Math.sin(t * 18) * 0.12 : 0)
        rightArm.current.rotation.x = -1.2 + (typing ? Math.sin(t * 18 + 1.5) * 0.12 : 0)
      } else {
        // Holding a coffee.
        leftArm.current.rotation.x = 0
        rightArm.current.rotation.x = -0.9 + Math.sin(t * 0.6 + index) * 0.15
      }
    }
    if (body.current) {
      const base = seated ? 0.05 : 0.45
      const breathe = Math.sin(t * 2 + index) * 0.015
      const think = state.activity === 'thinking' && atWork && !moving ? Math.sin(t * 3) * 0.04 : 0
      body.current.position.y = THREE.MathUtils.lerp(body.current.position.y, base + breathe, 0.2)
      body.current.rotation.z = think
    }
  })

  const icon = walking ? ACTIVITY_ICON.walking : pendingApprovals > 0 ? '✋' : ACTIVITY_ICON[state.activity]

  return (
    <group
      ref={root}
      onClick={(e) => {
        e.stopPropagation()
        onSelect()
      }}
      onPointerOver={(e) => {
        e.stopPropagation()
        setHovered(true)
        document.body.style.cursor = 'pointer'
      }}
      onPointerOut={() => {
        setHovered(false)
        document.body.style.cursor = ''
      }}
    >
      {(selected || hovered) && (
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.03, 0]}>
          <ringGeometry args={[0.45, 0.58, 40]} />
          <meshBasicMaterial color={def.colour} transparent opacity={selected ? 0.95 : 0.5} />
        </mesh>
      )}
      <group ref={body} position={[0, 0.45, 0]}>
        {/* legs */}
        <mesh ref={leftLeg} position={[-0.12, 0.45, 0]} geometry={legGeo} castShadow>
          <meshStandardMaterial color="#2b2f38" />
        </mesh>
        <mesh ref={rightLeg} position={[0.12, 0.45, 0]} geometry={legGeo} castShadow>
          <meshStandardMaterial color="#2b2f38" />
        </mesh>
        {/* torso */}
        <mesh position={[0, 0.82, 0]} castShadow>
          <capsuleGeometry args={[0.24, 0.42, 6, 16]} />
          <meshStandardMaterial color={def.colour} roughness={0.6} />
        </mesh>
        {/* arms */}
        <mesh ref={leftArm} position={[-0.32, 1.02, 0]} geometry={armGeo} castShadow>
          <meshStandardMaterial color={def.colour} roughness={0.6} />
        </mesh>
        <mesh ref={rightArm} position={[0.32, 1.02, 0]} geometry={armGeo} castShadow>
          <meshStandardMaterial color={def.colour} roughness={0.6} />
        </mesh>
        {/* head */}
        <mesh position={[0, 1.38, 0]} castShadow>
          <sphereGeometry args={[0.22, 24, 20]} />
          <meshStandardMaterial color={SKIN} roughness={0.7} />
        </mesh>
        {[-0.08, 0.08].map((x) => (
          <mesh key={x} position={[x, 1.41, 0.19]}>
            <sphereGeometry args={[0.03, 8, 8]} />
            <meshBasicMaterial color="#1b1f27" />
          </mesh>
        ))}
        <Html position={[0, 1.95, 0]} center distanceFactor={18} zIndexRange={[10, 0]}>
          <div
            className={`agent-tag ${selected ? 'selected' : ''}`}
            style={{ borderColor: def.colour }}
            onClick={onSelect}
          >
            <span className="agent-tag-icon">{icon}</span>
            <span className="agent-tag-name">{def.name}</span>
            {pendingApprovals > 0 && <span className="agent-tag-badge">{pendingApprovals}</span>}
          </div>
        </Html>
      </group>
    </group>
  )
}

/** Turn towards an angle the short way round, so agents never spin the long way. */
function lerpAngle(from: number, to: number, t: number): number {
  const diff = Math.atan2(Math.sin(to - from), Math.cos(to - from))
  return from + diff * t
}

// Limbs pivot from the top, so shift the geometry down.
const legGeo = new THREE.CapsuleGeometry(0.08, 0.38, 4, 8).translate(0, -0.25, 0)
const armGeo = new THREE.CapsuleGeometry(0.065, 0.36, 4, 8).translate(0, -0.22, 0)
