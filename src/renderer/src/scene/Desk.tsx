import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { CUBICLE, type Point } from './layout'
import { presence } from './presence'

const FRAME = '#1c2028'
const METAL = '#9aa3b2'
const DESK_TOP = '#f1eee8'
const WHITE = '#f4f2ee'

/** Where the keyboard sits on the desk, measured from the desk centre towards the chair. */
const KEYBOARD = { z: 0.33, width: 0.62, depth: 0.22, top: 0.8 }
const KEY_ROWS = 4
const KEY_COLS = 13

const SCREEN_W = 320
const SCREEN_H = 160
const LINE_HEIGHT = 14
const CHAR = 5
const MAX_LINES = 8
const MAX_CHARS = 40

type ScreenMode = 'off' | 'idle' | 'typing'

/** One shared picture of a keyboard: dark body, rows of keys and a space bar. */
let keyboardTexture: THREE.CanvasTexture | null = null
function getKeyboardTexture(): THREE.CanvasTexture {
  if (keyboardTexture) return keyboardTexture
  const canvas = document.createElement('canvas')
  canvas.width = 310
  canvas.height = 110
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#20242c'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  const pad = 6
  const rows = KEY_ROWS + 1
  const keyH = (canvas.height - pad * 2) / rows
  const keyW = (canvas.width - pad * 2) / KEY_COLS
  ctx.fillStyle = '#4a5160'
  for (let r = 0; r < KEY_ROWS; r++) {
    for (let c = 0; c < KEY_COLS; c++) {
      ctx.fillRect(pad + c * keyW + 2, pad + r * keyH + 2, keyW - 4, keyH - 4)
    }
  }
  // Bottom row: a few keys either side of the space bar.
  const y = pad + KEY_ROWS * keyH + 2
  for (const c of [0, 1, 2, 10, 11, 12]) ctx.fillRect(pad + c * keyW + 2, y, keyW - 4, keyH - 4)
  ctx.fillRect(pad + 3 * keyW + 2, y, keyW * 7 - 4, keyH - 4)
  keyboardTexture = new THREE.CanvasTexture(canvas)
  keyboardTexture.colorSpace = THREE.SRGBColorSpace
  keyboardTexture.anisotropy = 8
  return keyboardTexture
}

/** The made-up document on the monitor: each line is a list of word lengths. */
interface Doc {
  lines: number[][]
  wordTarget: number
}

function newDoc(): Doc {
  return { lines: [[0]], wordTarget: 5 }
}

function typeInto(doc: Doc, chars: number): void {
  for (let i = 0; i < chars; i++) {
    const line = doc.lines[doc.lines.length - 1]
    if (line[line.length - 1] >= doc.wordTarget) {
      doc.wordTarget = 2 + Math.floor(Math.random() * 8)
      const used = line.reduce((sum, w) => sum + w + 1, 0)
      // Short lines now and then so it reads like paragraphs.
      if (used + doc.wordTarget > MAX_CHARS || Math.random() < 0.035) {
        doc.lines.push([0])
        if (doc.lines.length > MAX_LINES) doc.lines.shift()
      } else {
        line.push(0)
      }
    }
    const current = doc.lines[doc.lines.length - 1]
    current[current.length - 1]++
  }
}

function drawScreen(ctx: CanvasRenderingContext2D, mode: ScreenMode, colour: string, doc: Doc, cursorOn: boolean) {
  if (mode === 'off') {
    ctx.fillStyle = '#161a21'
    ctx.fillRect(0, 0, SCREEN_W, SCREEN_H)
    return
  }
  // The owner's colour as the app window, with a white page in the middle.
  ctx.fillStyle = colour
  ctx.fillRect(0, 0, SCREEN_W, SCREEN_H)
  ctx.fillStyle = 'rgba(0, 0, 0, 0.28)'
  ctx.fillRect(0, 0, SCREEN_W, 12)
  ctx.fillStyle = 'rgba(255, 255, 255, 0.85)'
  for (let i = 0; i < 3; i++) ctx.fillRect(8 + i * 10, 4, 5, 5)
  const pageX = 36
  const pageW = SCREEN_W - pageX * 2
  ctx.fillStyle = '#fbfbf9'
  ctx.fillRect(pageX, 20, pageW, SCREEN_H - 20)
  // Heading
  ctx.fillStyle = '#1d2430'
  ctx.fillRect(pageX + 14, 30, pageW * 0.45, 7)
  // Body text, one block per word
  ctx.fillStyle = '#4b5564'
  let cursorX = pageX + 14
  let cursorY = 46
  doc.lines.forEach((line, row) => {
    let x = pageX + 14
    const y = 46 + row * LINE_HEIGHT
    for (const word of line) {
      if (word > 0) ctx.fillRect(x, y, word * CHAR - 1, 5)
      x += word * CHAR + (word > 0 ? CHAR : 0)
    }
    const lastWord = line[line.length - 1]
    cursorX = lastWord > 0 ? x - CHAR + 1 : x
    cursorY = y
  })
  if (cursorOn) {
    ctx.fillStyle = colour
    ctx.fillRect(cursorX, cursorY - 3, 3, 11)
  }
}

interface DeskProps {
  at: Point
  /** The owner's colour while they have a task, to light the desk lamp. */
  glow: string | null
  /** Colour of the agent who owns this desk, or null for a spare cubicle. */
  owner: string | null
  /** Id of the agent who owns this desk. */
  ownerId: string | null
}

/**
 * A workstation. The monitor and keyboard come alive when the desk's agent sits down:
 * text fills the screen and keys light up under their hands while they type.
 */
export function Desk({ at, glow, owner, ownerId }: DeskProps) {
  const [x, z] = at
  const leftKey = useRef<THREE.Mesh>(null)
  const rightKey = useRef<THREE.Mesh>(null)

  const screen = useMemo(() => {
    const canvas = document.createElement('canvas')
    canvas.width = SCREEN_W
    canvas.height = SCREEN_H
    const ctx = canvas.getContext('2d')!
    const texture = new THREE.CanvasTexture(canvas)
    texture.colorSpace = THREE.SRGBColorSpace
    texture.anisotropy = 8
    const doc = newDoc()
    drawScreen(ctx, 'off', owner ?? '#ffffff', doc, false)
    return { ctx, texture, doc: { current: doc } }
  }, [owner])
  useEffect(() => () => screen.texture.dispose(), [screen])
  const keys = useMemo(() => getKeyboardTexture(), [])

  const mode = useRef<ScreenMode>('off')
  const nextType = useRef(0)
  const nextKey = useRef([0, 0])
  const cursorOn = useRef(true)

  useFrame(() => {
    const p = ownerId ? presence.get(ownerId) : undefined
    const now: ScreenMode = !p || !p.atDesk ? 'off' : p.typing ? 'typing' : 'idle'
    const t = performance.now()
    let redraw = now !== mode.current
    if (now === 'off' && mode.current !== 'off') screen.doc.current = newDoc()
    mode.current = now

    if (now === 'typing' && t > nextType.current) {
      typeInto(screen.doc.current, 1 + Math.floor(Math.random() * 2))
      nextType.current = t + 70 + Math.random() * 60
      cursorOn.current = true
      redraw = true
    } else if (now === 'idle' && t > nextType.current) {
      cursorOn.current = !cursorOn.current
      nextType.current = t + 450
      redraw = true
    }
    if (redraw) {
      drawScreen(screen.ctx, now, owner ?? '#ffffff', screen.doc.current, cursorOn.current)
      screen.texture.needsUpdate = true
    }

    // A key lights up under each hand, hopping to a new key every few moments.
    const lit = [leftKey.current, rightKey.current]
    lit.forEach((key, hand) => {
      if (!key) return
      key.visible = now === 'typing'
      if (now !== 'typing' || t < nextKey.current[hand]) return
      nextKey.current[hand] = t + 90 + Math.random() * 90
      const half = Math.floor(KEY_COLS / 2)
      const col = hand === 0 ? Math.floor(Math.random() * half) : KEY_COLS - 1 - Math.floor(Math.random() * half)
      const row = Math.floor(Math.random() * KEY_ROWS)
      const keyW = (KEYBOARD.width - 0.024) / KEY_COLS
      const keyD = (KEYBOARD.depth - 0.024) / (KEY_ROWS + 1)
      key.position.x = -KEYBOARD.width / 2 + 0.012 + (col + 0.5) * keyW
      key.position.z = KEYBOARD.z - KEYBOARD.depth / 2 + 0.012 + (row + 0.5) * keyD
    })
  })

  return (
    <group position={[x, 0, z]}>
      {/* top */}
      <mesh position={[0, 0.75, 0]} castShadow receiveShadow>
        <boxGeometry args={[2.4, 0.05, 1.1]} />
        <meshStandardMaterial color={DESK_TOP} roughness={0.5} />
      </mesh>
      {/* legs and drawer unit */}
      <mesh position={[-1.12, 0.37, 0]} castShadow>
        <boxGeometry args={[0.05, 0.74, 1.0]} />
        <meshStandardMaterial color={FRAME} metalness={0.6} roughness={0.4} />
      </mesh>
      <mesh position={[0.9, 0.36, 0]} castShadow>
        <boxGeometry args={[0.5, 0.72, 0.9]} />
        <meshStandardMaterial color="#dcd8d0" />
      </mesh>
      {/* monitor */}
      <group position={[0, 0.78, -0.28]}>
        <mesh position={[0, 0.02, 0]}>
          <boxGeometry args={[0.32, 0.03, 0.2]} />
          <meshStandardMaterial color={FRAME} />
        </mesh>
        <mesh position={[0, 0.22, 0]}>
          <boxGeometry args={[0.05, 0.4, 0.05]} />
          <meshStandardMaterial color={FRAME} />
        </mesh>
        <mesh position={[0, 0.55, 0]} castShadow>
          <boxGeometry args={[1.2, 0.62, 0.04]} />
          <meshStandardMaterial color="#101217" />
        </mesh>
        <mesh position={[0, 0.55, 0.022]}>
          <planeGeometry args={[1.12, 0.56]} />
          <meshBasicMaterial map={screen.texture} toneMapped={false} />
        </mesh>
      </group>
      {/* keyboard with the keys drawn on, plus the two keys being pressed */}
      <mesh position={[0, KEYBOARD.top - 0.0125, KEYBOARD.z]} castShadow>
        <boxGeometry args={[KEYBOARD.width, 0.025, KEYBOARD.depth]} />
        <meshStandardMaterial color="#20242c" roughness={0.6} />
      </mesh>
      <mesh position={[0, KEYBOARD.top + 0.001, KEYBOARD.z]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[KEYBOARD.width, KEYBOARD.depth]} />
        <meshStandardMaterial map={keys} roughness={0.7} />
      </mesh>
      {[leftKey, rightKey].map((ref, i) => (
        <mesh key={i} ref={ref} position={[0, KEYBOARD.top + 0.004, KEYBOARD.z]} visible={false}>
          <boxGeometry args={[0.036, 0.006, 0.032]} />
          <meshBasicMaterial color={owner ?? '#ffffff'} toneMapped={false} />
        </mesh>
      ))}
      {/* mouse and mug, out of the way of the arms */}
      <mesh position={[0.5, 0.79, KEYBOARD.z]}>
        <boxGeometry args={[0.07, 0.03, 0.11]} />
        <meshStandardMaterial color="#2b2f38" roughness={0.5} />
      </mesh>
      <mesh position={[0.82, 0.83, 0.02]} castShadow>
        <cylinderGeometry args={[0.055, 0.045, 0.11, 14]} />
        <meshStandardMaterial color={owner ?? WHITE} />
      </mesh>
      {/* desk lamp */}
      <group position={[-0.9, 0.775, -0.3]}>
        <mesh position={[0, 0.02, 0]}>
          <cylinderGeometry args={[0.1, 0.1, 0.03, 16]} />
          <meshStandardMaterial color={FRAME} />
        </mesh>
        <mesh position={[0, 0.22, 0]}>
          <cylinderGeometry args={[0.015, 0.015, 0.4, 8]} />
          <meshStandardMaterial color={FRAME} />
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
      <group position={[0, 0, 0.9]}>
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
          <meshStandardMaterial color={METAL} metalness={0.7} />
        </mesh>
        <mesh position={[0, 0.03, 0]}>
          <cylinderGeometry args={[0.3, 0.3, 0.04, 16]} />
          <meshStandardMaterial color={FRAME} metalness={0.7} />
        </mesh>
      </group>
    </group>
  )
}
