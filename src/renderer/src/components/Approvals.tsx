import { useState } from 'react'
import { getAgent } from '@shared/agents'
import { deliveryRoute } from '@shared/delivery'
import type { Approval } from '@shared/types'
import { EMPTY_APPROVALS, EMPTY_CONNECTIONS, useOffice } from '../store'

function ApprovalCard({ approval }: { approval: Approval }) {
  const agent = getAgent(approval.agentId)
  const task = useOffice((s) => s.snap?.tasks.find((t) => t.id === approval.taskId))
  const connections = useOffice((s) => s.snap?.connections ?? EMPTY_CONNECTIONS)
  const [copied, setCopied] = useState(false)
  // Where this goes when approved: out through a connected account, or onto the clipboard.
  const route = deliveryRoute(approval, connections)

  const approve = async () => {
    if (!route) {
      await window.office.copyText(approval.content)
      setCopied(true)
    }
    await window.office.decideApproval(approval.id, true)
  }

  return (
    <div className={`approval ${approval.status}`} style={{ borderLeftColor: agent?.colour }}>
      <div className="approval-head">
        <strong>{approval.channel}</strong>
        <span className="muted"> to {approval.destination}</span>
        <span className="muted small right">from {agent?.name ?? approval.agentId}</span>
      </div>
      {task && <div className="muted small">For: {task.title}</div>}
      <p className="reason">{approval.reason}</p>
      <pre className="content">{approval.content}</pre>
      {approval.status === 'pending' ? (
        <div className="row">
          <button onClick={approve} title={route ? `Sends it from ${route.account} straight away` : undefined}>
            {route ? `Approve and send from ${route.account}` : 'Approve and copy'}
          </button>
          <button className="ghost danger" onClick={() => window.office.decideApproval(approval.id, false)}>
            Turn down
          </button>
        </div>
      ) : (
        <div className="delivery">
          {approval.delivery ? (
            <>
              <span className={`pill ${approval.delivery.state === 'failed' ? 'rejected' : approval.delivery.state}`}>
                {approval.delivery.state === 'failed' ? `Not sent: ${approval.delivery.detail}` : approval.delivery.detail}
              </span>
              {approval.delivery.state === 'failed' && (
                <>
                  <button onClick={() => window.office.retryDelivery(approval.id)}>Try again</button>
                  <button className="ghost" onClick={() => window.office.copyText(approval.content)}>
                    Copy instead
                  </button>
                </>
              )}
            </>
          ) : (
            <span className={`pill ${approval.status}`}>
              {approval.status === 'approved' ? 'Approved' : 'Turned down'}
              {copied && ': copied to your clipboard, ready to paste'}
            </span>
          )}
        </div>
      )}
    </div>
  )
}

export function Approvals() {
  const approvals = useOffice((s) => s.snap?.approvals ?? EMPTY_APPROVALS)
  const pending = approvals.filter((a) => a.status === 'pending')
  const decided = approvals
    .filter((a) => a.status !== 'pending')
    .sort((a, b) => (b.decidedAt ?? 0) - (a.decidedAt ?? 0))
    .slice(0, 10)

  return (
    <div className="approvals">
      <p className="muted">
        Agents never post or send anything on their own. Anything meant for the outside world lands here first.
        Approving an email sends it from your Gmail if you've connected it in Settings. Everything else is copied so
        you can paste it where it needs to go.
      </p>
      {pending.length === 0 && <div className="empty">Nothing waiting for your OK.</div>}
      {pending.map((a) => (
        <ApprovalCard key={a.id} approval={a} />
      ))}
      {decided.length > 0 && <h3>Recently decided</h3>}
      {decided.map((a) => (
        <ApprovalCard key={a.id} approval={a} />
      ))}
    </div>
  )
}
