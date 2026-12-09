import { useRef, useState } from 'react'
import { useFrame } from '@react-three/fiber'
import { Html } from '@react-three/drei'
import * as THREE from 'three'
import type { AgentDefinition, AgentRuntimeState } from '@shared/types'
import { AISLE_X, LOUNGE_FACING, LOUNGE_SPOTS, seatFor } from './layout'

const SPEED = 2.6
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
 * A stylised office worker. Walks to its desk when it has a task and back to the
 * lounge when it's done, going through the aisle so it doesn't cut through furniture.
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
  const spot = index % LOUNGE_SPOTS.length
  const target = atWork ? seatFor(def.desk) : LOUNGE_SPOTS[spot]
  const restFacing = LOUNGE_FACING[spot]

  // Path state lives in refs so re-renders don't reset the walk.
  const path = useRef<THREE.Vector3[]>([])
  const lastTarget = useRef<string>('')
  const initialised = useRef(false)

  useFrame((_, dt) => {
    const g = root.current
    if (!g) return
    const key = target.join(',')
    if (!initialised.current) {
      g.position.set(...target)
      g.rotation.y = atWork ? Math.PI : restFacing
      lastTarget.current = key
      initialised.current = true
    }
    if (key !== lastTarget.current) {
      lastTarget.current = key
      const from = g.position.clone()
      const to = new THREE.Vector3(...target)
      // Step out from the seat, walk along the aisle, then step in.
      path.current = [
        new THREE.Vector3(from.x, 0, from.z + (atWork ? 0 : 0.8)),
        new THREE.Vector3(AISLE_X, 0, from.z + (atWork ? 0 : 0.8)),
        new THREE.Vector3(AISLE_X, 0, to.z + (atWork ? 0.8 : 0)),
        new THREE.Vector3(to.x, 0, to.z + (atWork ? 0.8 : 0)),
        to
      ]
      setWalking(true)
    }

    const t = performance.now() / 1000
    let moving = false
    if (path.current.length) {
      const next = path.current[0]
      const delta = next.clone().sub(g.position)
      const dist = delta.length()
      const step = SPEED * Math.min(dt, 0.1)
      if (dist <= step) {
        g.position.copy(next)
        path.current.shift()
        if (!path.current.length) setWalking(false)
      } else {
        delta.normalize()
        g.position.addScaledVector(delta, step)
        const want = Math.atan2(delta.x, delta.z)
        g.rotation.y = THREE.MathUtils.lerp(g.rotation.y, want, 0.25)
        moving = true
      }
    } else {
      const want = atWork ? Math.PI : restFacing
      g.rotation.y = THREE.MathUtils.lerp(g.rotation.y, want, 0.1)
    }

    // Pose: walking swings limbs, sitting lowers the body, working taps the keyboard.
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
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.02, 0]}>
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
        <Html position={[0, 1.95, 0]} center distanceFactor={16} zIndexRange={[10, 0]}>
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

// Limbs pivot from the top, so shift the geometry down.
const legGeo = new THREE.CapsuleGeometry(0.08, 0.38, 4, 8).translate(0, -0.25, 0)
const armGeo = new THREE.CapsuleGeometry(0.065, 0.36, 4, 8).translate(0, -0.22, 0)
