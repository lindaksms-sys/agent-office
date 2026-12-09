import { useEffect, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { useOffice } from '../store'
import { MEETING_BOARD } from './layout'
import { presence, type Presence } from './presence'

export const HOME = {
  position: new THREE.Vector3(0, 29, 20),
  target: new THREE.Vector3(0, 0, 0.6)
}

/** The part of OrbitControls this file uses. */
interface Controls extends THREE.EventDispatcher<{ start: object }> {
  target: THREE.Vector3
  update(): void
}

const point = new THREE.Vector3()
const step = new THREE.Vector3()
const right = new THREE.Vector3()
const UP = new THREE.Vector3(0, 1, 0)
const ORIGIN = new THREE.Vector3()

/** How far above eye level the camera sits when it looks at the meeting room board. */
const BOARD_TILT = THREE.MathUtils.degToRad(13)

/** The agent panel covers this much of the left of the view, so the agent is centred in what's left. */
const PANEL_WIDTH = 392

/** The spot the camera looks at for an agent: chest height, or the keyboard when they're at a desk. */
function focusPoint(p: Presence, out: THREE.Vector3): THREE.Vector3 {
  return out.set(p.x, 0.95, p.atDesk ? p.z - 0.3 : p.z)
}

/**
 * Keeps the selected agent in the middle of the view so zooming in lands on them, and flies
 * the camera to a close-up or back out to the whole office when asked.
 */
export function CameraRig() {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera
  const size = useThree((s) => s.size)
  const get = useThree((s) => s.get)
  const controls = useThree((s) => s.controls) as unknown as Controls | null
  const selected = useOffice((s) => s.selectedAgent)
  const request = useOffice((s) => s.cameraRequest)
  /** A camera move in progress: where to look, and where the camera sits relative to that. */
  const flight = useRef<{ offset: THREE.Vector3; target: THREE.Vector3 | null } | null>(null)

  /**
   * How far to slide the view sideways so a point lands in the middle of the part of the
   * scene the agent panel doesn't cover. Depends on which way the camera looks and how close it is.
   */
  const panelShift = (position: THREE.Vector3, target: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 => {
    out.copy(position).sub(target)
    const distance = out.length()
    const perPixel = (2 * distance * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)) / size.height
    const pixels = Math.min(PANEL_WIDTH, size.width * 0.45) / 2
    return out.crossVectors(UP, out).normalize().multiplyScalar(-pixels * perPixel)
  }

  useEffect(() => {
    if (!request) return
    if (request.view === 'overview') {
      flight.current = { offset: HOME.position.clone().sub(HOME.target), target: HOME.target.clone() }
      return
    }
    if (request.view === 'board') {
      // Face the meeting room screen from far enough back that all of it fits, whatever the window's shape.
      const { width, height } = get().size
      const half = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)
      const fitHeight = MEETING_BOARD.height / 2 / half
      const fitWidth = MEETING_BOARD.width / 2 / (half * (width / height))
      const distance = Math.max(fitHeight, fitWidth) * 1.18
      flight.current = {
        offset: new THREE.Vector3(-Math.cos(BOARD_TILT) * distance, Math.sin(BOARD_TILT) * distance, 0),
        target: new THREE.Vector3(MEETING_BOARD.x, MEETING_BOARD.y, MEETING_BOARD.z)
      }
      return
    }
    const id = useOffice.getState().selectedAgent
    const p = id ? presence.get(id) : undefined
    if (!p || !controls) return
    if (p.atDesk) {
      // Over the shoulder and a little to the side, so the hands, keyboard and screen are all in view.
      flight.current = { offset: new THREE.Vector3(2.1, 2.3, 1.0), target: null }
    } else {
      // Same direction as now, just much closer and lower.
      const dir = camera.position.clone().sub(controls.target).setY(0)
      if (dir.lengthSq() < 1e-6) dir.set(0, 0, 1)
      flight.current = { offset: dir.normalize().multiplyScalar(5).setY(3.6), target: null }
    }
  }, [request, camera, controls, get])

  // Grabbing the view with the mouse cancels a flight, so the camera never fights the user.
  useEffect(() => {
    if (!controls) return
    const cancel = () => {
      flight.current = null
    }
    controls.addEventListener('start', cancel)
    return () => controls.removeEventListener('start', cancel)
  }, [controls])

  useFrame((_, dt) => {
    if (!controls) return
    const d = Math.min(dt, 0.1)
    const p = selected ? presence.get(selected) : undefined
    const f = flight.current
    if (f) {
      // Fly to a fixed spot, or to a spot beside the selected agent (who may still be walking).
      if (f.target) point.copy(f.target)
      else if (p) focusPoint(p, point).add(panelShift(f.offset, ORIGIN, right))
      else {
        flight.current = null
        return
      }
      const k = 1 - Math.exp(-d * 4.5)
      controls.target.lerp(point, k)
      camera.position.lerp(point.add(f.offset), k)
      if (camera.position.distanceToSquared(point) < 0.0004) flight.current = null
      return
    }
    if (!p) return
    // Slide the whole view along with the agent, keeping the user's angle and zoom.
    focusPoint(p, point).add(panelShift(camera.position, controls.target, right))
    step.copy(point).sub(controls.target)
    if (step.lengthSq() < 1e-8) return
    step.multiplyScalar(1 - Math.exp(-d * 5))
    controls.target.add(step)
    camera.position.add(step)
  })

  return null
}
