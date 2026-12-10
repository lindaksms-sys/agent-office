import { useEffect, useMemo, useRef, useState } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import type { AgentDefinition, AgentRuntimeState } from '@shared/types'
import { tagElements } from './AgentTags'
import { deskSpot, loungeSpot, meetingSpot, paceSpots, redirect, startWalk, type Spot, type Walk } from './layout'
import { presence, updatePresence } from './presence'
import { START_WAITING, waitingPlace, waitingStep, type Waiting, type WaitingPlace } from './waiting'

const SPEED = 3
/** Pacing the passage is slower than walking somewhere. */
const PACE_SPEED = 1.7
type Place = 'lounge' | 'desk' | WaitingPlace
const SKIN = '#f1c7a5'

interface Props {
  def: AgentDefinition
  state: AgentRuntimeState
  index: number
  selected: boolean
  /** Something of theirs is waiting for the user's OK. */
  waiting: boolean
  onSelect(): void
}

/**
 * A stylised office worker. Walks to its cubicle when it has a task. When it's done it goes
 * back to the break room, or to the meeting room if something needs the user's OK, where it
 * sits and now and then paces the passage outside. It follows the floor plan's routes, so it
 * uses the doors and goes round the furniture.
 */
export function AgentFigure({ def, state, index, selected, waiting, onSelect }: Props) {
  const root = useRef<THREE.Group>(null)
  const body = useRef<THREE.Group>(null)
  const leftLeg = useRef<THREE.Mesh>(null)
  const rightLeg = useRef<THREE.Mesh>(null)
  const leftArm = useRef<THREE.Group>(null)
  const rightArm = useRef<THREE.Group>(null)
  const leftFore = useRef<THREE.Group>(null)
  const rightFore = useRef<THREE.Group>(null)
  /** The pose the body is easing towards, before any quick tapping is added on top. */
  const pose = useRef<Pose>({ ...POSES.lounge })
  const [hovered, setHovered] = useState(false)

  const atWork = state.taskId !== null
  // Everywhere this agent goes: their break room seat, their desk, their meeting room chair
  // and the two ends of the stretch of passage they pace.
  const spots = useMemo(() => {
    const [paceNear, paceFar] = paceSpots(index)
    return {
      lounge: loungeSpot(index),
      desk: deskSpot(def.desk),
      meeting: meetingSpot(index),
      'pace-0': paceNear,
      'pace-1': paceFar
    } satisfies Record<Place, Spot>
  }, [index, def.desk])
  /** Where the agent is, or is on their way to. */
  const place = useRef<Place>('lounge')
  /** The walk in progress, or null once they've arrived. */
  const walk = useRef<Walk | null>(null)
  const wait = useRef<Waiting>(START_WAITING)
  const initialised = useRef(false)

  useEffect(() => () => void presence.delete(def.id), [def.id])

  useFrame(({ camera, size }, dt) => {
    const g = root.current
    if (!g) return
    const t = performance.now() / 1000

    // Work comes first, then waiting for the user's OK, then a rest.
    let want: Place = 'lounge'
    if (atWork) want = 'desk'
    else if (waiting) {
      const here = place.current
      const arrived = walk.current === null && here !== 'lounge' && here !== 'desk' ? here : null
      wait.current = waitingStep(wait.current, arrived, t, index)
      want = waitingPlace(wait.current)
    }
    if (!waiting || atWork) wait.current = START_WAITING

    if (!initialised.current) {
      const spot = spots[want]
      g.position.set(spot.seat[0], 0, spot.seat[1])
      g.rotation.y = spot.facing
      place.current = want
      initialised.current = true
    }
    if (want !== place.current) {
      // Set off from where they're sitting, or change course if they're already on the move.
      walk.current = walk.current
        ? redirect(walk.current, [g.position.x, g.position.z], spots[want])
        : startWalk(spots[place.current], spots[want])
      place.current = want
    }

    const pacing = place.current === 'pace-0' || place.current === 'pace-1'
    const w = walk.current
    const moving = w !== null
    if (w) {
      let budget = (pacing ? PACE_SPEED : SPEED) * Math.min(dt, 0.1)
      // Spend this frame's distance along the route, turning corners as needed.
      while (budget > 0) {
        const [x, z] = w.points[w.next]
        stride.set(x - g.position.x, 0, z - g.position.z)
        const dist = stride.length()
        if (dist > 1e-4) g.rotation.y = lerpAngle(g.rotation.y, Math.atan2(stride.x, stride.z), 0.25)
        if (dist > budget) {
          g.position.addScaledVector(stride.normalize(), budget)
          break
        }
        g.position.set(x, 0, z)
        budget -= dist
        if (w.next < w.points.length - 1) w.next++
        else {
          walk.current = null
          break
        }
      }
    } else {
      g.rotation.y = lerpAngle(g.rotation.y, spots[place.current].facing, 0.12)
    }
    // Pose: walking swings limbs, sitting lowers the body, working puts both hands on the keyboard.
    const seated = !moving && !pacing
    const atDesk = seated && place.current === 'desk'
    const atTable = seated && place.current === 'meeting'
    const swing = moving ? Math.sin(t * 10) * 0.6 : 0
    if (leftLeg.current && rightLeg.current) {
      leftLeg.current.rotation.x = seated ? -Math.PI / 2 : swing
      rightLeg.current.rotation.x = seated ? -Math.PI / 2 : -swing
    }
    const typing = atDesk && (state.activity === 'writing' || state.activity === 'researching')
    const pondering = atDesk && state.activity === 'thinking'
    const aim: Pose = moving
      ? POSES.walk
      : pondering
        ? POSES.ponder
        : atDesk
          ? POSES.desk
          : atTable
            ? POSES.table
            : POSES.lounge
    const p = pose.current
    const ease = 1 - Math.exp(-Math.min(dt, 0.1) * 10)
    for (const key of POSE_KEYS) p[key] += (aim[key] - p[key]) * ease

    if (leftArm.current && rightArm.current && leftFore.current && rightFore.current) {
      // Fingers tap up and down out of step with each other, and the hands drift across the keys.
      // Waiting at the meeting table, one hand drums on it.
      const tapL = typing ? Math.sin(t * 23) * 0.075 : 0
      const tapR = typing ? Math.sin(t * 19 + 1.7) * 0.075 : atTable ? Math.max(0, Math.sin(t * 7 + index)) * 0.09 : 0
      const driftL = typing ? Math.sin(t * 2.3 + index) * 0.16 : 0
      const driftR = typing ? Math.sin(t * 1.7 + index + 2) * 0.16 : 0
      const sip = seated && place.current === 'lounge' ? Math.sin(t * 0.6 + index) * 0.15 : 0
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

    // Float the name tag above the head. It shrinks with distance but stays a sensible
    // size when the camera is right up close, and hides when the agent is behind the camera.
    const tag = tagElements.get(def.id)
    if (tag) {
      tagPoint.set(g.position.x, (body.current?.position.y ?? 0.45) + 1.95, g.position.z)
      const distance = camera.position.distanceTo(tagPoint)
      tagPoint.project(camera)
      const inView = tagPoint.z > -1 && tagPoint.z < 1
      if (inView) {
        const x = (tagPoint.x * 0.5 + 0.5) * size.width
        const y = (-tagPoint.y * 0.5 + 0.5) * size.height
        const scale = THREE.MathUtils.clamp(24 / distance, 0.55, 1.5)
        tag.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%) scale(${scale.toFixed(3)})`
      }
      tag.style.visibility = inView ? 'visible' : 'hidden'
      tag.classList.toggle('walking', moving)
    }
  })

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
      </group>
    </group>
  )
}

const tagPoint = new THREE.Vector3()
const stride = new THREE.Vector3()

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
  /** Both forearms resting on the meeting table. */
  table: { leftUpper: -0.37, rightUpper: -0.37, leftFore: -1.45, rightFore: -1.45, leftIn: 0.3, rightIn: -0.3, lean: 0.07 },
  /** Hand in the lap, coffee in the other. */
  lounge: { leftUpper: -0.25, rightUpper: -0.45, leftFore: -1.1, rightFore: -1.5, leftIn: 0.2, rightIn: -0.1, lean: 0 }
} satisfies Record<string, Pose>

const POSE_KEYS = Object.keys(POSES.walk) as (keyof Pose)[]
