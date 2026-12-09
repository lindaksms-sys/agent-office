import { useEffect, useMemo, useRef, useState } from 'react'
import { useFrame } from '@react-three/fiber'
import { Html } from '@react-three/drei'
import * as THREE from 'three'
import type { AgentDefinition, AgentRuntimeState } from '@shared/types'
import { deskSpot, loungeSpot, route } from './layout'
import { presence, updatePresence } from './presence'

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
  const leftArm = useRef<THREE.Group>(null)
  const rightArm = useRef<THREE.Group>(null)
  const leftFore = useRef<THREE.Group>(null)
  const rightFore = useRef<THREE.Group>(null)
  const tag = useRef<HTMLDivElement>(null)
  /** The pose the body is easing towards, before any quick tapping is added on top. */
  const pose = useRef<Pose>({ ...POSES.lounge })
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

  useEffect(() => () => void presence.delete(def.id), [def.id])

  useFrame(({ camera }, dt) => {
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

    // Pose: walking swings limbs, sitting lowers the body, working puts both hands on the keyboard.
    const t = performance.now() / 1000
    const seated = !moving
    const atDesk = seated && atWork
    const swing = moving ? Math.sin(t * 10) * 0.6 : 0
    if (leftLeg.current && rightLeg.current) {
      leftLeg.current.rotation.x = seated ? -Math.PI / 2 : swing
      rightLeg.current.rotation.x = seated ? -Math.PI / 2 : -swing
    }
    const typing = atDesk && (state.activity === 'writing' || state.activity === 'researching')
    const pondering = atDesk && state.activity === 'thinking'
    const want: Pose = moving ? POSES.walk : pondering ? POSES.ponder : atDesk ? POSES.desk : POSES.lounge
    const p = pose.current
    const ease = 1 - Math.exp(-Math.min(dt, 0.1) * 10)
    for (const key of POSE_KEYS) p[key] += (want[key] - p[key]) * ease

    if (leftArm.current && rightArm.current && leftFore.current && rightFore.current) {
      // Fingers tap up and down out of step with each other, and the hands drift across the keys.
      const tapL = typing ? Math.sin(t * 23) * 0.075 : 0
      const tapR = typing ? Math.sin(t * 19 + 1.7) * 0.075 : 0
      const driftL = typing ? Math.sin(t * 2.3 + index) * 0.16 : 0
      const driftR = typing ? Math.sin(t * 1.7 + index + 2) * 0.16 : 0
      const sip = !moving && !atWork ? Math.sin(t * 0.6 + index) * 0.15 : 0
      leftArm.current.rotation.x = p.leftUpper - swing * 0.9
      rightArm.current.rotation.x = p.rightUpper + swing * 0.9
      leftFore.current.rotation.x = p.leftFore + tapL
      rightFore.current.rotation.x = p.rightFore + tapR + sip
      leftFore.current.rotation.z = p.leftIn + driftL
      rightFore.current.rotation.z = p.rightIn + driftR
    }
    if (body.current) {
      const base = seated ? 0.05 : 0.45
      const breathe = Math.sin(t * 2 + index) * 0.015
      const think = pondering ? Math.sin(t * 3) * 0.04 : 0
      body.current.position.y = THREE.MathUtils.lerp(body.current.position.y, base + breathe, 0.2)
      body.current.rotation.x = p.lean
      body.current.rotation.z = think
    }

    updatePresence(def.id, g.position.x, g.position.z, atDesk, typing)

    // Name tags shrink with distance, but stay a sensible size when the camera is right up close.
    if (tag.current) {
      const scale = THREE.MathUtils.clamp(24 / camera.position.distanceTo(g.position), 0.55, 1.5)
      tag.current.style.transform = `scale(${scale.toFixed(3)})`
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
        {/* arms: upper arm from the shoulder, forearm from the elbow, hand at the end */}
        {[
          { arm: leftArm, fore: leftFore, x: -0.32 },
          { arm: rightArm, fore: rightFore, x: 0.32 }
        ].map((side) => (
          <group key={side.x} ref={side.arm} position={[side.x, 1.02, 0]}>
            <mesh geometry={upperArmGeo} castShadow>
              <meshStandardMaterial color={def.colour} roughness={0.6} />
            </mesh>
            <group ref={side.fore} position={[0, -ELBOW, 0]}>
              <mesh geometry={foreArmGeo} castShadow>
                <meshStandardMaterial color={def.colour} roughness={0.6} />
              </mesh>
              <mesh position={[0, -HAND, 0]} castShadow>
                <sphereGeometry args={[0.058, 14, 12]} />
                <meshStandardMaterial color={SKIN} roughness={0.7} />
              </mesh>
            </group>
          </group>
        ))}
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
        <Html position={[0, 1.95, 0]} center zIndexRange={[10, 0]}>
          <div
            ref={tag}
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

/** Distance from shoulder to elbow, and from elbow to the middle of the hand. */
const ELBOW = 0.24
const HAND = 0.25

// Limbs pivot from the top, so shift the geometry down.
const legGeo = new THREE.CapsuleGeometry(0.08, 0.38, 4, 8).translate(0, -0.25, 0)
const upperArmGeo = new THREE.CapsuleGeometry(0.065, 0.15, 4, 8).translate(0, -0.11, 0)
const foreArmGeo = new THREE.CapsuleGeometry(0.056, 0.13, 4, 8).translate(0, -0.1, 0)

/**
 * Joint angles for each thing an agent does. Negative x swings a limb forwards; "in" turns
 * the forearm towards the middle of the body so both hands meet over the keyboard.
 */
interface Pose {
  leftUpper: number
  rightUpper: number
  leftFore: number
  rightFore: number
  leftIn: number
  rightIn: number
  /** How far the body leans forwards. */
  lean: number
}

const POSES = {
  walk: { leftUpper: 0, rightUpper: 0, leftFore: -0.3, rightFore: -0.3, leftIn: 0, rightIn: 0, lean: 0 },
  /** Elbows by the desk edge, forearms level, hands on the keys. */
  desk: { leftUpper: -0.37, rightUpper: -0.37, leftFore: -1.5, rightFore: -1.5, leftIn: 0.5, rightIn: -0.5, lean: 0.12 },
  /** One hand on the keyboard, the other up at the chin. */
  ponder: { leftUpper: -0.7, rightUpper: -0.37, leftFore: -2.3, rightFore: -1.5, leftIn: 0.5, rightIn: -0.5, lean: 0.04 },
  /** Hand in the lap, coffee in the other. */
  lounge: { leftUpper: -0.25, rightUpper: -0.45, leftFore: -1.1, rightFore: -1.5, leftIn: 0.2, rightIn: -0.1, lean: 0 }
} satisfies Record<string, Pose>

const POSE_KEYS = Object.keys(POSES.walk) as (keyof Pose)[]
