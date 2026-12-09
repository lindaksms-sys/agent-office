import { AGENTS } from '@shared/agents'
import { pendingApprovalsFor, useOffice } from '../store'

/**
 * The name tag element for each agent. The 3D figures move these every frame so each tag
 * floats above its agent's head.
 */
export const tagElements = new Map<string, HTMLDivElement>()

const ACTIVITY_ICON: Record<string, string> = {
  resting: '☕',
  thinking: '💭',
  researching: '🔎',
  writing: '⌨️',
  'awaiting-approval': '✋',
  error: '⚠️'
}

/**
 * Name tags for every agent, drawn as ordinary page elements on top of the 3D scene.
 * Kept out of the 3D tree on purpose: drei's Html helper silently drops the first one mounted.
 */
export function AgentTags() {
  const snap = useOffice((s) => s.snap)
  const selected = useOffice((s) => s.selectedAgent)
  const select = useOffice((s) => s.select)
  if (!snap) return null
  return (
    <div className="agent-tags">
      {AGENTS.map((def) => {
        const state = snap.agents.find((a) => a.id === def.id)
        if (!state) return null
        const pending = pendingApprovalsFor(snap, def.id)
        return (
          <div
            key={def.id}
            className="agent-tag-anchor"
            ref={(el) => {
              if (el) tagElements.set(def.id, el)
              else tagElements.delete(def.id)
            }}
          >
            <div
              className={`agent-tag ${selected === def.id ? 'selected' : ''}`}
              style={{ borderColor: def.colour }}
              onClick={() => select(def.id)}
            >
              <span className="agent-tag-icon when-still">{pending > 0 ? '✋' : ACTIVITY_ICON[state.activity]}</span>
              <span className="agent-tag-icon when-walking">🚶</span>
              <span className="agent-tag-name">{def.name}</span>
              {pending > 0 && <span className="agent-tag-badge">{pending}</span>}
            </div>
          </div>
        )
      })}
    </div>
  )
}
