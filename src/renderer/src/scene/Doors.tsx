import { useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { AGENTS } from '@shared/agents'
import { DOORS, type Door } from './layout'
import { presence } from './presence'

const FRAME = '#1c2028'
const METAL = '#9aa3b2'

function DoorGlass({ opacity = 0.28 }: { opacity?: number }) {
  return (
    <meshPhysicalMaterial
      color="#bfe3f5"
      transparent
      opacity={opacity}
      roughness={0.05}
      metalness={0.1}
      depthWrite={false}
      side={THREE.DoubleSide}
    />
  )
}

/**
 * How far along the wall and how far either side of it somebody has to be for the door to open.
 * A box (not a circle) so a cubicle gate shuts again once its owner is sitting down beside it.
 */
function isNear(door: Door, x: number, z: number, reachAlong: number, reachAcross: number): boolean {
  const dAlong = door.along === 'x' ? x - door.at[0] : z - door.at[1]
  const dAcross = door.along === 'x' ? z - door.at[1] : x - door.at[0]
  return Math.abs(dAlong) < reachAlong && Math.abs(dAcross) < reachAcross
}

/** Eases a 0 to 1 "how open" value towards its goal every frame. */
function useOpenAmount(wantsOpen: () => boolean, apply: (open: number) => void) {
  const open = useRef(0)
  useFrame((_, dt) => {
    const goal = wantsOpen() ? 1 : 0
    if (Math.abs(goal - open.current) < 0.001) return
    open.current += (goal - open.current) * (1 - Math.exp(-Math.min(dt, 0.1) * 9))
    apply(open.current)
  })
}

/** Glass double doors that slide apart over the wall when anyone walks up to them. */
function SlidingDoor({ door }: { door: Door }) {
  const left = useRef<THREE.Group>(null)
  const right = useRef<THREE.Group>(null)
  const light = useRef<THREE.MeshStandardMaterial>(null)
  const leaf = door.width / 2

  useOpenAmount(
    () => {
      for (const p of presence.values()) {
        if (isNear(door, p.x, p.z, door.width / 2 + 0.35, 2.1)) return true
      }
      return false
    },
    (open) => {
      const slide = open * (leaf - 0.06)
      if (left.current) left.current.position.x = -leaf / 2 - slide
      if (right.current) right.current.position.x = leaf / 2 + slide
      if (light.current) light.current.emissiveIntensity = 0.4 + open * 1.4
    }
  )

  return (
    <group position={[door.at[0], 0, door.at[1]]} rotation={[0, door.along === 'z' ? -Math.PI / 2 : 0, 0]}>
      {/* header rail the leaves hang from, with a small sensor light */}
      <mesh position={[0, door.height + 0.06, 0]} castShadow>
        <boxGeometry args={[door.width + 0.1, 0.12, 0.16]} />
        <meshStandardMaterial color={FRAME} metalness={0.6} roughness={0.35} />
      </mesh>
      <mesh position={[0, door.height - 0.02, 0]}>
        <boxGeometry args={[0.3, 0.03, 0.17]} />
        <meshStandardMaterial ref={light} color="#6ee7a0" emissive="#3ddc84" emissiveIntensity={0.4} />
      </mesh>
      {/* floor track */}
      <mesh position={[0, 0.012, 0]}>
        <boxGeometry args={[door.width * 2, 0.02, 0.1]} />
        <meshStandardMaterial color={METAL} metalness={0.7} roughness={0.3} />
      </mesh>
      {[
        { ref: left, x: -leaf / 2, handle: leaf / 2 - 0.12 },
        { ref: right, x: leaf / 2, handle: -leaf / 2 + 0.12 }
      ].map((l, i) => (
        // Leaves sit just in front of the fixed glass so they can slide past it.
        <group key={i} ref={l.ref} position={[l.x, 0, 0.07]}>
          <mesh position={[0, door.height / 2, 0]}>
            <boxGeometry args={[leaf, door.height, 0.03]} />
            <DoorGlass />
          </mesh>
          {/* slim frame round the leaf */}
          {[0.03, door.height - 0.03].map((y) => (
            <mesh key={y} position={[0, y, 0]}>
              <boxGeometry args={[leaf, 0.06, 0.05]} />
              <meshStandardMaterial color={FRAME} metalness={0.6} roughness={0.35} />
            </mesh>
          ))}
          {[-leaf / 2 + 0.025, leaf / 2 - 0.025].map((x) => (
            <mesh key={x} position={[x, door.height / 2, 0]}>
              <boxGeometry args={[0.05, door.height, 0.05]} />
              <meshStandardMaterial color={FRAME} metalness={0.6} roughness={0.35} />
            </mesh>
          ))}
          {/* handle */}
          <mesh position={[l.handle, 1.05, 0.04]}>
            <boxGeometry args={[0.035, 0.5, 0.035]} />
            <meshStandardMaterial color={METAL} metalness={0.8} roughness={0.25} />
          </mesh>
          <mesh position={[l.handle, 1.05, -0.04]}>
            <boxGeometry args={[0.035, 0.5, 0.035]} />
            <meshStandardMaterial color={METAL} metalness={0.8} roughness={0.25} />
          </mesh>
        </group>
      ))}
    </group>
  )
}

/** A waist-high glass gate on a cubicle. It swings in for the agent who works there. */
function SwingGate({ door }: { door: Door }) {
  const hinge = useRef<THREE.Group>(null)
  const ownerId = useMemo(() => AGENTS.find((a) => a.desk === door.desk)?.id, [door.desk])
  const w = door.width - 0.06

  useOpenAmount(
    () => {
      if (!ownerId) return false
      const p = presence.get(ownerId)
      return !!p && !p.atDesk && isNear(door, p.x, p.z, 0.9, 1.3)
    },
    (open) => {
      // Hinged on the right, it folds back against the side partition, clear of the chair.
      if (hinge.current) hinge.current.rotation.y = -open * Math.PI * 0.48
    }
  )

  return (
    <group position={[door.at[0], 0, door.at[1]]} rotation={[0, door.along === 'z' ? -Math.PI / 2 : 0, 0]}>
      <group ref={hinge} position={[door.width / 2 - 0.03, 0, 0]}>
        <group position={[-w / 2, 0, 0]}>
          <mesh position={[0, 0.12 + (door.height - 0.12) / 2, 0]}>
            <boxGeometry args={[w, door.height - 0.12, 0.025]} />
            <DoorGlass opacity={0.42} />
          </mesh>
          {[0.14, door.height].map((y) => (
            <mesh key={y} position={[0, y, 0]} castShadow>
              <boxGeometry args={[w, 0.05, 0.05]} />
              <meshStandardMaterial color={METAL} metalness={0.7} roughness={0.3} />
            </mesh>
          ))}
          {[-w / 2 + 0.02, w / 2 - 0.02].map((x) => (
            <mesh key={x} position={[x, 0.12 + (door.height - 0.12) / 2, 0]} castShadow>
              <boxGeometry args={[0.04, door.height - 0.1, 0.05]} />
              <meshStandardMaterial color={METAL} metalness={0.7} roughness={0.3} />
            </mesh>
          ))}
          {/* push plate on the free edge */}
          <mesh position={[-w / 2 + 0.14, door.height - 0.22, 0]}>
            <boxGeometry args={[0.12, 0.2, 0.045]} />
            <meshStandardMaterial color={FRAME} metalness={0.6} roughness={0.35} />
          </mesh>
        </group>
      </group>
    </group>
  )
}

export function Doors() {
  return (
    <group>
      {DOORS.map((door) =>
        door.kind === 'slide' ? <SlidingDoor key={door.id} door={door} /> : <SwingGate key={door.id} door={door} />
      )}
    </group>
  )
}
