import { useMemo } from 'react'
import * as THREE from 'three'
import {
  BREAK_ROOM,
  CUBICLE,
  DESKS,
  GLASS_WALLS,
  LOUNGE,
  MEETING_ROOM,
  ROOM,
  cubicleWalls,
  type Point,
  type Segment
} from './layout'

const C = {
  wood: '#c9b79c',
  woodDark: '#a98a63',
  carpet: '#5d6b82',
  carpetMeeting: '#2e5a60',
  panel: '#e1e5ea',
  cabinet: '#2a3140',
  frame: '#1c2028',
  metal: '#9aa3b2',
  deskTop: '#f1eee8',
  fabric: '#586779',
  fabricLight: '#6c7d90',
  white: '#f4f2ee',
  plant: '#3f8f5a',
  accent: '#d97757'
}

const HALF_W = ROOM.width / 2
const HALF_D = ROOM.depth / 2

/** Position, length and rotation for a box laid along a floor segment. */
function along(seg: Segment) {
  const [x1, z1] = seg.from
  const [x2, z2] = seg.to
  return {
    position: [(x1 + x2) / 2, 0, (z1 + z2) / 2] as [number, number, number],
    length: Math.hypot(x2 - x1, z2 - z1),
    rotation: [0, -Math.atan2(z2 - z1, x2 - x1), 0] as [number, number, number]
  }
}

function Glass({ opacity = 0.2, colour = '#bfe3f5' }: { opacity?: number; colour?: string }) {
  return (
    <meshPhysicalMaterial
      color={colour}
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
 * Lettering drawn onto a texture, so signs are part of the 3D scene and need no font download.
 * Readable from the front only.
 */
function WallSign({
  text,
  position,
  colour = '#f2f5f9',
  height = 0.5,
  plaque = false
}: {
  text: string
  position: [number, number, number]
  colour?: string
  height?: number
  /** Mount the lettering on a dark plaque, for signs that hang on glass. */
  plaque?: boolean
}) {
  const { texture, aspect } = useMemo(() => {
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d')!
    const font = '700 96px Inter, "Segoe UI", system-ui, sans-serif'
    ctx.font = font
    canvas.width = Math.ceil(ctx.measureText(text).width) + 48
    canvas.height = 128
    ctx.font = font
    ctx.fillStyle = colour
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(text, canvas.width / 2, 68)
    const texture = new THREE.CanvasTexture(canvas)
    texture.colorSpace = THREE.SRGBColorSpace
    texture.anisotropy = 8
    return { texture, aspect: canvas.width / canvas.height }
  }, [text, colour])
  const width = height * aspect
  return (
    <group position={position}>
      {plaque && (
        <mesh position={[0, 0, -0.03]} castShadow>
          <boxGeometry args={[width + 0.3, height + 0.3, 0.04]} />
          <meshStandardMaterial color={C.cabinet} roughness={0.7} />
        </mesh>
      )}
      <mesh renderOrder={2}>
        <planeGeometry args={[width, height]} />
        <meshBasicMaterial map={texture} transparent toneMapped={false} depthWrite={false} />
      </mesh>
    </group>
  )
}

/** A full-height glass wall with a black frame and a frosted privacy band. */
function GlassWall({ seg }: { seg: Segment }) {
  const { position, length, rotation } = along(seg)
  const height = 2.6
  const posts = Math.max(1, Math.round(length / 2.4))
  return (
    <group position={position} rotation={rotation}>
      <mesh position={[0, height / 2, 0]}>
        <boxGeometry args={[length, height, 0.04]} />
        <Glass />
      </mesh>
      <mesh position={[0, 1.15, 0]}>
        <boxGeometry args={[length - 0.1, 0.5, 0.05]} />
        <meshStandardMaterial color="#ffffff" transparent opacity={0.22} depthWrite={false} />
      </mesh>
      {[0.04, height].map((y) => (
        <mesh key={y} position={[0, y, 0]} castShadow>
          <boxGeometry args={[length, 0.08, 0.09]} />
          <meshStandardMaterial color={C.frame} metalness={0.6} roughness={0.35} />
        </mesh>
      ))}
      {Array.from({ length: posts + 1 }, (_, i) => (
        <mesh key={i} position={[-length / 2 + (i * length) / posts, height / 2, 0]} castShadow>
          <boxGeometry args={[0.07, height, 0.09]} />
          <meshStandardMaterial color={C.frame} metalness={0.6} roughness={0.35} />
        </mesh>
      ))}
    </group>
  )
}

/** A cubicle partition: fabric panel below, glass on top, aluminium cap. */
function Partition({ seg }: { seg: Segment }) {
  const { position, length, rotation } = along(seg)
  const lower = 0.95
  const glass = CUBICLE.height - lower - 0.04
  return (
    <group position={position} rotation={rotation}>
      <mesh position={[0, lower / 2, 0]} castShadow receiveShadow>
        <boxGeometry args={[length, lower, 0.08]} />
        <meshStandardMaterial color={C.panel} roughness={0.95} />
      </mesh>
      <mesh position={[0, lower + glass / 2, 0]}>
        <boxGeometry args={[length, glass, 0.03]} />
        <Glass opacity={0.4} colour="#9fd0ec" />
      </mesh>
      <mesh position={[0, CUBICLE.height - 0.02, 0]} castShadow>
        <boxGeometry args={[length + 0.06, 0.04, 0.1]} />
        <meshStandardMaterial color={C.metal} metalness={0.7} roughness={0.3} />
      </mesh>
      {[-1, 1].map((s) => (
        <mesh key={s} position={[(s * length) / 2, CUBICLE.height / 2, 0]} castShadow>
          <boxGeometry args={[0.07, CUBICLE.height, 0.11]} />
          <meshStandardMaterial color={C.metal} metalness={0.7} roughness={0.3} />
        </mesh>
      ))}
    </group>
  )
}

function Desk({ at, glow, owner }: { at: Point; glow: string | null; owner: string | null }) {
  const [x, z] = at
  return (
    <group position={[x, 0, z]}>
      {/* top */}
      <mesh position={[0, 0.75, 0]} castShadow receiveShadow>
        <boxGeometry args={[2.4, 0.05, 1.1]} />
        <meshStandardMaterial color={C.deskTop} roughness={0.5} />
      </mesh>
      {/* legs and drawer unit */}
      <mesh position={[-1.12, 0.37, 0]} castShadow>
        <boxGeometry args={[0.05, 0.74, 1.0]} />
        <meshStandardMaterial color={C.frame} metalness={0.6} roughness={0.4} />
      </mesh>
      <mesh position={[0.9, 0.36, 0]} castShadow>
        <boxGeometry args={[0.5, 0.72, 0.9]} />
        <meshStandardMaterial color="#dcd8d0" />
      </mesh>
      {/* monitor */}
      <group position={[0, 0.78, -0.28]}>
        <mesh position={[0, 0.02, 0]}>
          <boxGeometry args={[0.32, 0.03, 0.2]} />
          <meshStandardMaterial color={C.frame} />
        </mesh>
        <mesh position={[0, 0.22, 0]}>
          <boxGeometry args={[0.05, 0.4, 0.05]} />
          <meshStandardMaterial color={C.frame} />
        </mesh>
        <mesh position={[0, 0.55, 0]} castShadow>
          <boxGeometry args={[1.2, 0.62, 0.04]} />
          <meshStandardMaterial color="#101217" />
        </mesh>
        <mesh position={[0, 0.55, 0.022]}>
          <planeGeometry args={[1.12, 0.54]} />
          <meshStandardMaterial color={glow ?? '#1a1e26'} emissive={glow ?? '#000000'} emissiveIntensity={glow ? 1 : 0} />
        </mesh>
      </group>
      {/* keyboard, mug, desk lamp */}
      <mesh position={[0, 0.785, 0.15]}>
        <boxGeometry args={[0.6, 0.02, 0.18]} />
        <meshStandardMaterial color="#2b2f38" />
      </mesh>
      <mesh position={[0.6, 0.83, 0.15]} castShadow>
        <cylinderGeometry args={[0.055, 0.045, 0.11, 14]} />
        <meshStandardMaterial color={owner ?? C.white} />
      </mesh>
      <group position={[-0.9, 0.775, -0.3]}>
        <mesh position={[0, 0.02, 0]}>
          <cylinderGeometry args={[0.1, 0.1, 0.03, 16]} />
          <meshStandardMaterial color={C.frame} />
        </mesh>
        <mesh position={[0, 0.22, 0]}>
          <cylinderGeometry args={[0.015, 0.015, 0.4, 8]} />
          <meshStandardMaterial color={C.frame} />
        </mesh>
        <mesh position={[0.06, 0.42, 0.04]} rotation={[0.4, 0, -0.4]}>
          <coneGeometry args={[0.1, 0.14, 16, 1, true]} />
          <meshStandardMaterial
            color={glow ? '#ffe9b8' : '#2b2f38'}
            emissive={glow ? '#ffd27a' : '#000000'}
            emissiveIntensity={glow ? 1.2 : 0}
            side={THREE.DoubleSide}
          />
        </mesh>
      </group>
      {/* name strip on the back partition, in the owner's colour */}
      {owner && (
        <mesh position={[0, 0.82, -CUBICLE.back + 0.05]}>
          <boxGeometry args={[1.6, 0.1, 0.02]} />
          <meshStandardMaterial color={owner} emissive={owner} emissiveIntensity={0.5} />
        </mesh>
      )}
      {/* chair */}
      <group position={[0, 0, 0.95]}>
        <mesh position={[0, 0.48, 0]} castShadow>
          <boxGeometry args={[0.55, 0.08, 0.55]} />
          <meshStandardMaterial color="#20252f" />
        </mesh>
        <mesh position={[0, 0.85, 0.25]} castShadow>
          <boxGeometry args={[0.52, 0.62, 0.06]} />
          <meshStandardMaterial color="#20252f" />
        </mesh>
        <mesh position={[0, 0.24, 0]}>
          <cylinderGeometry args={[0.04, 0.04, 0.44, 8]} />
          <meshStandardMaterial color={C.metal} metalness={0.7} />
        </mesh>
        <mesh position={[0, 0.03, 0]}>
          <cylinderGeometry args={[0.3, 0.3, 0.04, 16]} />
          <meshStandardMaterial color={C.frame} metalness={0.7} />
        </mesh>
      </group>
    </group>
  )
}

function Plant({ at, scale = 1 }: { at: Point; scale?: number }) {
  return (
    <group position={[at[0], 0, at[1]]} scale={scale}>
      <mesh position={[0, 0.28, 0]} castShadow>
        <cylinderGeometry args={[0.26, 0.2, 0.56, 16]} />
        <meshStandardMaterial color="#e5e0d6" />
      </mesh>
      <mesh position={[0, 0.9, 0]} castShadow>
        <icosahedronGeometry args={[0.45, 1]} />
        <meshStandardMaterial color={C.plant} flatShading />
      </mesh>
      <mesh position={[0.15, 1.28, 0.05]} castShadow>
        <icosahedronGeometry args={[0.3, 1]} />
        <meshStandardMaterial color="#4fa36b" flatShading />
      </mesh>
    </group>
  )
}

function Sofa({ at, rotation = 0, seats = 2 }: { at: Point; rotation?: number; seats?: number }) {
  const w = seats * 0.95 + 0.3
  return (
    <group position={[at[0], 0, at[1]]} rotation={[0, rotation, 0]}>
      <mesh position={[0, 0.25, 0]} castShadow receiveShadow>
        <boxGeometry args={[w, 0.4, 0.95]} />
        <meshStandardMaterial color={C.fabric} roughness={0.9} />
      </mesh>
      <mesh position={[0, 0.48, 0.05]} castShadow>
        <boxGeometry args={[w - 0.3, 0.12, 0.8]} />
        <meshStandardMaterial color={C.fabricLight} roughness={0.95} />
      </mesh>
      <mesh position={[0, 0.75, -0.38]} castShadow>
        <boxGeometry args={[w, 0.7, 0.2]} />
        <meshStandardMaterial color={C.fabric} roughness={0.9} />
      </mesh>
      {[-1, 1].map((s) => (
        <mesh key={s} position={[(s * w) / 2 - s * 0.1, 0.5, 0]} castShadow>
          <boxGeometry args={[0.2, 0.5, 0.95]} />
          <meshStandardMaterial color={C.fabric} roughness={0.9} />
        </mesh>
      ))}
    </group>
  )
}

function FloorLamp({ at }: { at: Point }) {
  return (
    <group position={[at[0], 0, at[1]]}>
      <mesh position={[0, 0.02, 0]}>
        <cylinderGeometry args={[0.2, 0.2, 0.04, 16]} />
        <meshStandardMaterial color={C.frame} />
      </mesh>
      <mesh position={[0, 0.9, 0]}>
        <cylinderGeometry args={[0.02, 0.02, 1.8, 8]} />
        <meshStandardMaterial color={C.frame} />
      </mesh>
      <mesh position={[0, 1.85, 0]}>
        <cylinderGeometry args={[0.18, 0.26, 0.32, 20, 1, true]} />
        <meshStandardMaterial color="#ffe9b8" emissive="#ffd27a" emissiveIntensity={0.9} side={THREE.DoubleSide} />
      </mesh>
      <pointLight position={[0, 1.7, 0]} intensity={6} distance={6} color="#ffd9a0" />
    </group>
  )
}

function BreakRoom() {
  const [tx, tz] = LOUNGE.table
  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[tx, 0.012, tz]} receiveShadow>
        <circleGeometry args={[3.4, 48]} />
        <meshStandardMaterial color="#e9dcc8" roughness={1} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[tx, 0.016, tz]}>
        <ringGeometry args={[3.1, 3.25, 48]} />
        <meshStandardMaterial color={C.accent} roughness={1} />
      </mesh>
      <Sofa at={LOUNGE.sofa} seats={3} />
      <Sofa at={LOUNGE.armchairRight} rotation={-Math.PI / 2} seats={1} />
      <Sofa at={LOUNGE.armchairLeft} rotation={Math.PI / 2} seats={1} />
      {/* coffee table */}
      <mesh position={[tx, 0.36, tz]} castShadow receiveShadow>
        <cylinderGeometry args={[LOUNGE.tableRadius, LOUNGE.tableRadius, 0.05, 32]} />
        <meshStandardMaterial color={C.woodDark} roughness={0.45} />
      </mesh>
      <mesh position={[tx, 0.17, tz]}>
        <cylinderGeometry args={[0.08, 0.22, 0.34, 12]} />
        <meshStandardMaterial color={C.frame} />
      </mesh>
      {LOUNGE.beanBags.map(([x, z], i) => (
        <mesh key={i} position={[x, 0.25, z]} scale={[1, 0.6, 1]} castShadow>
          <sphereGeometry args={[0.5, 20, 16]} />
          <meshStandardMaterial color={i === 0 ? C.accent : '#4f8cff'} roughness={1} />
        </mesh>
      ))}
      {/* kitchenette along the side wall */}
      <group position={[HALF_W - 0.5, 0, -4.2]}>
        <mesh position={[0, 0.45, 0]} castShadow receiveShadow>
          <boxGeometry args={[0.7, 0.9, 3.4]} />
          <meshStandardMaterial color={C.cabinet} />
        </mesh>
        <mesh position={[0, 0.92, 0]}>
          <boxGeometry args={[0.76, 0.05, 3.5]} />
          <meshStandardMaterial color={C.white} roughness={0.3} />
        </mesh>
        <mesh position={[0, 1.17, -0.9]} castShadow>
          <boxGeometry args={[0.42, 0.45, 0.4]} />
          <meshStandardMaterial color="#15181e" metalness={0.5} roughness={0.3} />
        </mesh>
        {[0.2, 0.45, 0.7].map((z) => (
          <mesh key={z} position={[-0.05, 1.0, z]}>
            <cylinderGeometry args={[0.055, 0.045, 0.11, 12]} />
            <meshStandardMaterial color={C.white} />
          </mesh>
        ))}
        <mesh position={[0.15, 1.9, 0]} castShadow>
          <boxGeometry args={[0.35, 0.06, 3.4]} />
          <meshStandardMaterial color={C.woodDark} />
        </mesh>
      </group>
      {/* fridge */}
      <mesh position={[HALF_W - 0.55, 0.95, -7.9]} castShadow>
        <boxGeometry args={[0.8, 1.9, 0.8]} />
        <meshStandardMaterial color="#cfd4dc" metalness={0.6} roughness={0.3} />
      </mesh>
      <FloorLamp at={[4.2, -7.6]} />
      <Plant at={[12.6, -7.8]} scale={1.1} />
      <Plant at={[13.6, 0.5]} />
      <Plant at={[3.2, 0.6]} scale={0.9} />
      <WallSign text="Break room" position={[5.6, 2.1, BREAK_ROOM.front + 0.1]} plaque />
    </group>
  )
}

function MeetingRoom() {
  const cx = (MEETING_ROOM.left + MEETING_ROOM.right) / 2
  const cz = 6.1
  const w = MEETING_ROOM.right - MEETING_ROOM.left
  const d = MEETING_ROOM.front - MEETING_ROOM.back
  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[cx, 0.011, (MEETING_ROOM.front + MEETING_ROOM.back) / 2]} receiveShadow>
        <planeGeometry args={[w, d]} />
        <meshStandardMaterial color={C.carpetMeeting} roughness={1} />
      </mesh>
      {/* table */}
      <mesh position={[cx, 0.74, cz]} castShadow receiveShadow>
        <boxGeometry args={[4.8, 0.07, 1.5]} />
        <meshStandardMaterial color={C.woodDark} roughness={0.4} />
      </mesh>
      {[-1.6, 1.6].map((x) => (
        <mesh key={x} position={[cx + x, 0.36, cz]} castShadow>
          <boxGeometry args={[0.12, 0.72, 1.0]} />
          <meshStandardMaterial color={C.frame} />
        </mesh>
      ))}
      {/* chairs */}
      {[-1.6, 0, 1.6].flatMap((x) =>
        [-1, 1].map((side) => (
          <group key={`${x}-${side}`} position={[cx + x, 0, cz + side * 1.2]} rotation={[0, side > 0 ? 0 : Math.PI, 0]}>
            <mesh position={[0, 0.46, 0]} castShadow>
              <boxGeometry args={[0.5, 0.07, 0.5]} />
              <meshStandardMaterial color={C.white} />
            </mesh>
            <mesh position={[0, 0.78, 0.23]} castShadow>
              <boxGeometry args={[0.48, 0.55, 0.05]} />
              <meshStandardMaterial color={C.white} />
            </mesh>
            <mesh position={[0, 0.22, 0]}>
              <cylinderGeometry args={[0.03, 0.03, 0.44, 8]} />
              <meshStandardMaterial color={C.metal} metalness={0.7} />
            </mesh>
          </group>
        ))
      )}
      {/* presentation screen on the side wall */}
      <mesh position={[HALF_W - 0.16, 1.65, cz]}>
        <boxGeometry args={[0.08, 1.4, 2.6]} />
        <meshStandardMaterial color="#101217" />
      </mesh>
      <mesh position={[HALF_W - 0.21, 1.65, cz]} rotation={[0, -Math.PI / 2, 0]}>
        <planeGeometry args={[2.45, 1.25]} />
        <meshStandardMaterial color="#24406b" emissive="#3b6fd1" emissiveIntensity={0.7} />
      </mesh>
      <Plant at={[MEETING_ROOM.left + 0.8, MEETING_ROOM.back + 0.8]} scale={0.9} />
      <WallSign text="Meeting room" position={[11, 2.1, MEETING_ROOM.back + 0.1]} plaque />
    </group>
  )
}

function Reception() {
  return (
    <group position={[3.8, 0, 6.8]}>
      {/* desk */}
      <mesh position={[0, 0.52, 0]} castShadow receiveShadow>
        <boxGeometry args={[2.4, 1.04, 0.7]} />
        <meshStandardMaterial color={C.white} roughness={0.4} />
      </mesh>
      <mesh position={[0, 0.5, 0.36]}>
        <boxGeometry args={[2.4, 0.12, 0.02]} />
        <meshStandardMaterial color={C.accent} emissive={C.accent} emissiveIntensity={0.6} />
      </mesh>
      <mesh position={[0, 1.07, 0]}>
        <boxGeometry args={[2.5, 0.05, 0.8]} />
        <meshStandardMaterial color={C.woodDark} roughness={0.4} />
      </mesh>
      {/* logo wall behind the desk */}
      <mesh position={[0, 1.2, -1.5]} castShadow receiveShadow>
        <boxGeometry args={[3, 2.4, 0.14]} />
        <meshStandardMaterial color={C.cabinet} roughness={0.8} />
      </mesh>
      <mesh position={[0, 0.98, -1.42]}>
        <boxGeometry args={[2.2, 0.05, 0.02]} />
        <meshStandardMaterial color={C.accent} emissive={C.accent} emissiveIntensity={0.8} />
      </mesh>
      <WallSign text="Agent Office" position={[0, 1.4, -1.42]} height={0.5} />
    </group>
  )
}

/** City blocks seen through the window wall. */
function Skyline() {
  const blocks = useMemo(() => {
    // Fixed pseudo-random layout so the view is the same every time.
    let seed = 7
    const rnd = () => ((seed = (seed * 9301 + 49297) % 233280), seed / 233280)
    return Array.from({ length: 16 }, (_, i) => {
      const w = 1.6 + rnd() * 2
      const h = 2 + rnd() * 6
      return { x: -HALF_W - 1 + i * 2.1 + rnd(), z: -HALF_D - 2.5 - rnd() * 5, w, h, lit: rnd() > 0.5 }
    })
  }, [])
  return (
    <group>
      {blocks.map((b, i) => (
        <mesh key={i} position={[b.x, b.h / 2 - 1.5, b.z]}>
          <boxGeometry args={[b.w, b.h, b.w]} />
          <meshStandardMaterial color="#161d2b" emissive={b.lit ? '#1d2c47' : '#121926'} emissiveIntensity={0.5} />
        </mesh>
      ))}
    </group>
  )
}

function Shell() {
  const { width, depth, wallHeight } = ROOM
  const mullions = useMemo(() => Array.from({ length: 13 }, (_, i) => -HALF_W + (i * width) / 12), [width])
  const slats = useMemo(() => Array.from({ length: 36 }, (_, i) => -HALF_D + 0.25 + i * 0.5), [])
  const workW = HALF_W + 1.2
  return (
    <group>
      {/* floor */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[width, depth]} />
        <meshStandardMaterial color={C.wood} roughness={0.55} />
      </mesh>
      <mesh position={[0, -0.26, 0]}>
        <boxGeometry args={[width + 0.4, 0.5, depth + 0.4]} />
        <meshStandardMaterial color="#23272f" />
      </mesh>
      {/* carpet under the cubicles */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[-HALF_W + workW / 2 - 0.9, 0.01, 0.2]} receiveShadow>
        <planeGeometry args={[workW - 1.6, 13.4]} />
        <meshStandardMaterial color={C.carpet} roughness={1} />
      </mesh>

      {/* window wall: sill, glass, header and mullions */}
      <mesh position={[0, 0.15, -HALF_D]}>
        <boxGeometry args={[width, 0.3, 0.2]} />
        <meshStandardMaterial color={C.frame} />
      </mesh>
      <mesh position={[0, 1.5, -HALF_D]}>
        <boxGeometry args={[width, 2.4, 0.05]} />
        <meshPhysicalMaterial
          color="#a8d4f5"
          emissive="#6fa8d8"
          emissiveIntensity={0.25}
          transparent
          opacity={0.38}
          roughness={0.05}
          depthWrite={false}
        />
      </mesh>
      <mesh position={[0, wallHeight - 0.25, -HALF_D]} castShadow>
        <boxGeometry args={[width, 0.5, 0.2]} />
        <meshStandardMaterial color={C.white} />
      </mesh>
      {mullions.map((x) => (
        <mesh key={x} position={[x, wallHeight / 2, -HALF_D]}>
          <boxGeometry args={[0.1, wallHeight, 0.16]} />
          <meshStandardMaterial color={C.frame} metalness={0.6} roughness={0.35} />
        </mesh>
      ))}

      {/* left wall with timber slats */}
      <mesh position={[-HALF_W, wallHeight / 2, 0]} receiveShadow>
        <boxGeometry args={[0.2, wallHeight, depth]} />
        <meshStandardMaterial color="#2b303a" />
      </mesh>
      {slats.map((z) => (
        <mesh key={z} position={[-HALF_W + 0.14, wallHeight / 2, z]}>
          <boxGeometry args={[0.08, wallHeight - 0.2, 0.22]} />
          <meshStandardMaterial color={C.woodDark} roughness={0.6} />
        </mesh>
      ))}
      {/* right wall */}
      <mesh position={[HALF_W, wallHeight / 2, 0]} receiveShadow>
        <boxGeometry args={[0.2, wallHeight, depth]} />
        <meshStandardMaterial color={C.white} />
      </mesh>
    </group>
  )
}

function uniqueSegments(segments: Segment[]): Segment[] {
  const seen = new Set<string>()
  return segments.filter((s) => {
    const key = [...s.from, ...s.to].map((n) => n.toFixed(2)).join(',')
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

interface OfficeProps {
  /** Monitor glow colour per desk, or null when nobody's working there. */
  deskGlow: (string | null)[]
  /** Colour of the agent who owns each desk, or null for spare cubicles. */
  deskOwner: (string | null)[]
}

export function Office({ deskGlow, deskOwner }: OfficeProps) {
  const partitions = useMemo(() => uniqueSegments(DESKS.flatMap((_, i) => cubicleWalls(i))), [])
  return (
    <group>
      <Skyline />
      <Shell />
      {partitions.map((seg, i) => (
        <Partition key={i} seg={seg} />
      ))}
      {DESKS.map((d, i) => (
        <Desk key={i} at={d} glow={deskGlow[i] ?? null} owner={deskOwner[i] ?? null} />
      ))}
      <BreakRoom />
      <MeetingRoom />
      <Reception />
      {GLASS_WALLS.map((seg, i) => (
        <GlassWall key={i} seg={seg} />
      ))}
      <Plant at={[-14, -8]} />
      <Plant at={[-14, 8]} scale={1.1} />
      <Plant at={[-0.6, -7.8]} scale={1.1} />
      <Plant at={[2.9, 8.2]} />
      <Plant at={[-0.4, 8.2]} scale={0.9} />
    </group>
  )
}
