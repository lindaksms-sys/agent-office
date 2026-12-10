import { Canvas } from '@react-three/fiber'
import { OrbitControls } from '@react-three/drei'
import { AGENTS } from '@shared/agents'
import { pendingApprovalsFor, useOffice } from '../store'
import { AgentFigure } from './AgentFigure'
import { AgentTags } from './AgentTags'
import { CameraRig, HOME } from './CameraRig'
import { Office } from './Office'

export function OfficeScene() {
  const snap = useOffice((s) => s.snap)
  const selected = useOffice((s) => s.selectedAgent)
  const select = useOffice((s) => s.select)

  const deskGlow: (string | null)[] = []
  const deskOwner: (string | null)[] = []
  const deskOwnerId: (string | null)[] = []
  for (const def of AGENTS) {
    const st = snap?.agents.find((a) => a.id === def.id)
    deskGlow[def.desk] = st?.taskId ? def.colour : null
    deskOwner[def.desk] = def.colour
    deskOwnerId[def.desk] = def.id
  }

  return (
    <>
      <Canvas
        shadows
        camera={{ position: HOME.position.toArray(), fov: 45, near: 0.1 }}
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
        <Office deskGlow={deskGlow} deskOwner={deskOwner} deskOwnerId={deskOwnerId} />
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
                selected={selected === def.id}
                waiting={pendingApprovalsFor(snap, def.id) > 0}
                onSelect={() => select(def.id)}
              />
            )
          })}
        <OrbitControls
          makeDefault
          target={HOME.target.toArray()}
          maxPolarAngle={Math.PI / 2.3}
          minDistance={2}
          maxDistance={48}
          zoomToCursor
          enableDamping
        />
        <CameraRig />
      </Canvas>
      <AgentTags />
    </>
  )
}
