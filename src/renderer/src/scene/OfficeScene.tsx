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

  const deskGlow: (string | null)[] = []
  const deskOwner: (string | null)[] = []
  for (const def of AGENTS) {
    const st = snap?.agents.find((a) => a.id === def.id)
    deskGlow[def.desk] = st?.taskId ? def.colour : null
    deskOwner[def.desk] = def.colour
  }

  return (
    <Canvas
      shadows
      camera={{ position: [0, 29, 20], fov: 45 }}
      onPointerMissed={() => select(null)}
      dpr={[1, 2]}
    >
      <color attach="background" args={['#0f1115']} />
      <hemisphereLight args={['#eaf3ff', '#b9a68f', 0.85]} />
      <directionalLight
        position={[-6, 16, 8]}
        intensity={1.6}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-19}
        shadow-camera-right={19}
        shadow-camera-top={14}
        shadow-camera-bottom={-14}
      />
      <Office deskGlow={deskGlow} deskOwner={deskOwner} />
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
        target={[0, 0, 0.6]}
        maxPolarAngle={Math.PI / 2.3}
        minDistance={8}
        maxDistance={48}
        enableDamping
      />
    </Canvas>
  )
}
