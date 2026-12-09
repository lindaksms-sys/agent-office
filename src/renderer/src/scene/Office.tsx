import { useMemo } from 'react'
import { Html } from '@react-three/drei'
import { DESKS, ROOM } from './layout'

const WOOD = '#b08968'
const DESK_TOP = '#e9e4dc'
const METAL = '#3a3f4b'
const FABRIC = '#5c6b7a'
const PLANT = '#3f8f5a'

function Desk({ position, glow }: { position: [number, number, number]; glow: string | null }) {
  const [x, , z] = position
  return (
    <group position={[x, 0, z]}>
      {/* top */}
      <mesh position={[0, 0.75, 0]} castShadow receiveShadow>
        <boxGeometry args={[2.2, 0.06, 1.1]} />
        <meshStandardMaterial color={DESK_TOP} roughness={0.6} />
      </mesh>
      {/* legs */}
      {[-1, 1].map((s) => (
        <mesh key={s} position={[s * 1.0, 0.37, 0]} castShadow>
          <boxGeometry args={[0.06, 0.74, 1.0]} />
          <meshStandardMaterial color={METAL} metalness={0.6} roughness={0.4} />
        </mesh>
      ))}
      {/* monitor */}
      <group position={[0, 0.78, -0.3]}>
        <mesh position={[0, 0.05, 0]}>
          <boxGeometry args={[0.3, 0.04, 0.2]} />
          <meshStandardMaterial color={METAL} />
        </mesh>
        <mesh position={[0, 0.25, 0]}>
          <boxGeometry args={[0.05, 0.4, 0.05]} />
          <meshStandardMaterial color={METAL} />
        </mesh>
        <mesh position={[0, 0.55, 0]} castShadow>
          <boxGeometry args={[1.1, 0.62, 0.05]} />
          <meshStandardMaterial color="#111318" />
        </mesh>
        <mesh position={[0, 0.55, 0.027]}>
          <planeGeometry args={[1.02, 0.54]} />
          <meshStandardMaterial
            color={glow ?? '#1b1f27'}
            emissive={glow ?? '#000000'}
            emissiveIntensity={glow ? 0.9 : 0}
          />
        </mesh>
      </group>
      {/* keyboard */}
      <mesh position={[0, 0.79, 0.15]}>
        <boxGeometry args={[0.6, 0.02, 0.18]} />
        <meshStandardMaterial color="#2b2f38" />
      </mesh>
      {/* mug */}
      <mesh position={[0.75, 0.84, 0.1]} castShadow>
        <cylinderGeometry args={[0.06, 0.05, 0.12, 16]} />
        <meshStandardMaterial color="#f4f1ea" />
      </mesh>
      {/* chair */}
      <group position={[0, 0, 0.95]}>
        <mesh position={[0, 0.48, 0]} castShadow>
          <boxGeometry args={[0.55, 0.08, 0.55]} />
          <meshStandardMaterial color="#2d3340" />
        </mesh>
        <mesh position={[0, 0.85, 0.25]} castShadow>
          <boxGeometry args={[0.55, 0.65, 0.06]} />
          <meshStandardMaterial color="#2d3340" />
        </mesh>
        <mesh position={[0, 0.24, 0]}>
          <cylinderGeometry args={[0.04, 0.04, 0.44, 8]} />
          <meshStandardMaterial color={METAL} metalness={0.7} />
        </mesh>
        <mesh position={[0, 0.03, 0]}>
          <cylinderGeometry args={[0.3, 0.3, 0.04, 16]} />
          <meshStandardMaterial color={METAL} metalness={0.7} />
        </mesh>
      </group>
    </group>
  )
}

function Plant({ position, scale = 1 }: { position: [number, number, number]; scale?: number }) {
  return (
    <group position={position} scale={scale}>
      <mesh position={[0, 0.25, 0]} castShadow>
        <cylinderGeometry args={[0.25, 0.2, 0.5, 16]} />
        <meshStandardMaterial color="#d8d2c8" />
      </mesh>
      <mesh position={[0, 0.85, 0]} castShadow>
        <icosahedronGeometry args={[0.45, 1]} />
        <meshStandardMaterial color={PLANT} flatShading />
      </mesh>
      <mesh position={[0.15, 1.2, 0.05]} castShadow>
        <icosahedronGeometry args={[0.3, 1]} />
        <meshStandardMaterial color="#4fa36b" flatShading />
      </mesh>
    </group>
  )
}

function Sofa({ position, rotation = 0, seats = 2 }: { position: [number, number, number]; rotation?: number; seats?: number }) {
  const w = seats * 0.95 + 0.3
  return (
    <group position={position} rotation={[0, rotation, 0]}>
      <mesh position={[0, 0.25, 0]} castShadow receiveShadow>
        <boxGeometry args={[w, 0.4, 0.95]} />
        <meshStandardMaterial color={FABRIC} roughness={0.9} />
      </mesh>
      <mesh position={[0, 0.48, 0.05]} castShadow>
        <boxGeometry args={[w - 0.3, 0.12, 0.8]} />
        <meshStandardMaterial color="#6e7f90" roughness={0.95} />
      </mesh>
      <mesh position={[0, 0.75, -0.38]} castShadow>
        <boxGeometry args={[w, 0.7, 0.2]} />
        <meshStandardMaterial color={FABRIC} roughness={0.9} />
      </mesh>
      {[-1, 1].map((s) => (
        <mesh key={s} position={[(s * w) / 2 - s * 0.1, 0.5, 0]} castShadow>
          <boxGeometry args={[0.2, 0.5, 0.95]} />
          <meshStandardMaterial color={FABRIC} roughness={0.9} />
        </mesh>
      ))}
    </group>
  )
}

function Lounge() {
  return (
    <group>
      {/* rug */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[8.5, 0.01, -2]} receiveShadow>
        <circleGeometry args={[4.2, 48]} />
        <meshStandardMaterial color="#e8d9c4" roughness={1} />
      </mesh>
      <Sofa position={[8.5, 0, -5.6]} seats={2} />
      <Sofa position={[12, 0, -2.2]} rotation={-Math.PI / 2} seats={1} />
      <Sofa position={[5, 0, -2.2]} rotation={Math.PI / 2} seats={1} />
      {/* coffee table */}
      <mesh position={[8.5, 0.35, -2.6]} castShadow receiveShadow>
        <cylinderGeometry args={[0.9, 0.9, 0.06, 32]} />
        <meshStandardMaterial color={WOOD} roughness={0.5} />
      </mesh>
      <mesh position={[8.5, 0.17, -2.6]}>
        <cylinderGeometry args={[0.08, 0.2, 0.34, 12]} />
        <meshStandardMaterial color={METAL} />
      </mesh>
      {/* bean bags for spare spots */}
      {[
        [8.5, 1.4],
        [10.5, 1.6]
      ].map(([x, z]) => (
        <mesh key={`${x}-${z}`} position={[x, 0.25, z]} scale={[1, 0.6, 1]} castShadow>
          <sphereGeometry args={[0.5, 20, 16]} />
          <meshStandardMaterial color="#d97757" roughness={1} />
        </mesh>
      ))}
      {/* kitchenette with coffee machine */}
      <group position={[11.6, 0, 6.6]}>
        <mesh position={[0, 0.45, 0]} castShadow receiveShadow>
          <boxGeometry args={[2.6, 0.9, 0.7]} />
          <meshStandardMaterial color="#f2efe9" />
        </mesh>
        <mesh position={[-0.6, 1.1, 0]} castShadow>
          <boxGeometry args={[0.45, 0.45, 0.4]} />
          <meshStandardMaterial color="#20242c" metalness={0.5} />
        </mesh>
        <mesh position={[0.5, 1.0, 0]}>
          <cylinderGeometry args={[0.07, 0.06, 0.12, 12]} />
          <meshStandardMaterial color="#f4f1ea" />
        </mesh>
      </group>
      <Html position={[8.5, 2.6, -7.9]} transform distanceFactor={8} className="wall-sign">
        Break room
      </Html>
      <Plant position={[4.2, 0, -7]} />
      <Plant position={[12.5, 0, -7]} scale={1.2} />
      <Plant position={[12.4, 0, 3.6]} scale={0.9} />
    </group>
  )
}

function Room() {
  const { width, depth, wallHeight } = ROOM
  const windows = useMemo(() => Array.from({ length: 6 }, (_, i) => -width / 2 + 2.5 + i * 4.2), [width])
  return (
    <group>
      {/* floor */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[width, depth]} />
        <meshStandardMaterial color="#cdbfae" roughness={0.85} />
      </mesh>
      {/* back wall with windows */}
      <mesh position={[0, wallHeight / 2, -depth / 2]} receiveShadow>
        <boxGeometry args={[width, wallHeight, 0.2]} />
        <meshStandardMaterial color="#eeeae4" />
      </mesh>
      {windows.map((x) => (
        <mesh key={x} position={[x, 1.8, -depth / 2 + 0.11]}>
          <planeGeometry args={[3.2, 1.6]} />
          <meshStandardMaterial color="#bcd7ef" emissive="#9cc3e6" emissiveIntensity={0.35} />
        </mesh>
      ))}
      {/* left wall */}
      <mesh position={[-width / 2, wallHeight / 2, 0]} receiveShadow>
        <boxGeometry args={[0.2, wallHeight, depth]} />
        <meshStandardMaterial color="#e6e1d9" />
      </mesh>
      {/* glass partition between work area and lounge */}
      <mesh position={[3.2, 1.1, -5.2]}>
        <boxGeometry args={[0.05, 2.2, 5.4]} />
        <meshPhysicalMaterial color="#cfe3f3" transparent opacity={0.25} roughness={0.05} />
      </mesh>
      <Html position={[-6, 2.6, -7.9]} transform distanceFactor={8} className="wall-sign">
        Agent Office
      </Html>
      <Plant position={[-12.3, 0, -7]} />
      <Plant position={[-12.3, 0, 7]} scale={1.1} />
      <Plant position={[1.2, 0, 7]} scale={0.9} />
    </group>
  )
}

export function Office({ deskGlow }: { deskGlow: (string | null)[] }) {
  return (
    <group>
      <Room />
      {DESKS.map((d, i) => (
        <Desk key={i} position={d} glow={deskGlow[i] ?? null} />
      ))}
      <Lounge />
    </group>
  )
}
