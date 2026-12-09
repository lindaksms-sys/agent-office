import { Canvas } from '@react-three/fiber'
import { OrbitControls } from '@react-three/drei'
import { AGENTS } from '@shared/agents'
import { pendingApprovalsFor, useOffice } from '../store'
import { AgentFigure } from './AgentFigure'
import { Office } from './Office'

export function OfficeScene() {
  const snap = useOffice((s) => s.snap)
  const selected = useOffice((s) => s.selectedAgent)
  const select = useOffice((s) => s.select)

  const deskGlow = AGENTS.reduce<(string | null)[]>((acc, def) => {
    const st = snap?.agents.find((a) => a.id === def.id)
    acc[def.desk] = st?.taskId ? def.colour : null
    return acc
  }, [])

  return (
    <Canvas
      shadows
      camera={{ position: [0, 21, 19], fov: 45 }}
      onPointerMissed={() => select(null)}
      dpr={[1, 2]}
    >
      <color attach="background" args={['#0f1115']} />
      <hemisphereLight args={['#ffffff', '#b9a68f', 0.9]} />
      <directionalLight
        position={[8, 14, 6]}
        intensity={1.6}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-15}
        shadow-camera-right={15}
        shadow-camera-top={10}
        shadow-camera-bottom={-10}
      />
      <Office deskGlow={deskGlow} />
      {snap &&
        AGENTS.map((def, i) => {
          const state = snap.agents.find((a) => a.id === def.id)
          if (!state) return null
          return (
            <AgentFigure
              key={def.id}
              def={def}
              state={state}
              index={i}
              pendingApprovals={pendingApprovalsFor(snap, def.id)}
              selected={selected === def.id}
              onSelect={() => select(def.id)}
            />
          )
        })}
      <OrbitControls
        target={[0, 0, 0.5]}
        maxPolarAngle={Math.PI / 2.3}
        minDistance={8}
        maxDistance={32}
        enableDamping
      />
    </Canvas>
  )
}
