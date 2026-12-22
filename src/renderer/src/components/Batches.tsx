import { useState } from 'react'
import { getAgent } from '@shared/agents'
import { hasExpired } from '@shared/delivery'
import { describeTime } from '@shared/threads'
import type { Approval } from '@shared/types'
import { EMPTY_CONNECTIONS, useOffice } from '../store'
import { Wording } from './Approvals'

const inOrder = (posts: Approval[]) => [...posts].sort((a, b) => (a.sendAt ?? 0) - (b.sendAt ?? 0))
const count = (n: number) => `${n} ${n === 1 ? 'post' : 'posts'}`

/** What goes out with a Threads post besides its words: the topic, the poll and the picture. */
export function ThreadsParts({ approval }: { approval: Approval }) {
  const { topicTag, poll } = approval.threads ?? {}
  if (!topicTag && !poll && !approval.imageUrl) return null
  return (
    <ul className="post-parts small">
      {topicTag && (
        <li>
          <span className="muted">Topic</span> {topicTag}
        </li>
      )}
      {poll && (
        <li>
          <span className="muted">Poll</span> {poll.join(' / ')}
        </li>
      )}
      {approval.imageUrl && (
        <li>
          <span className="muted">Picture</span>{' '}
          <a href={approval.imageUrl} target="_blank" rel="noreferrer">
            {approval.imageUrl}
          </a>
        </li>
      )}
    </ul>
  )
}

/** One post in a batch or on the schedule: when it goes, what it says and the way to take it out. */
function TimedPost({ post, onEditing, now }: { post: Approval; onEditing?: (id: string, on: boolean) => void; now: number }) {
  const [editing, setEditing] = useState(false)
  const waiting = post.status === 'pending'
  const past = waiting && (post.sendAt ?? 0) <= now
  const change = (on: boolean) => {
    setEditing(on)
    onEditing?.(post.id, on)
  }
  const remove = () => (waiting ? window.office.decideApproval(post.id, false) : window.office.cancelScheduled(post.id))
  return (
    <li className="timed-post">
      <div className="approval-head">
        <strong>{describeTime(post.sendAt ?? 0, now)}</strong>
        {past && <span className="warn small">This time has passed, so it won't go out</span>}
        <button className="ghost right" onClick={remove} disabled={editing}>
          {waiting ? 'Leave out' : "Don't post"}
        </button>
      </div>
      <Wording approval={post} editable editing={editing} setEditing={change} by={getAgent(post.agentId)?.name ?? 'the agent'} />
      <ThreadsParts approval={post} />
    </li>
  )
}

/** A batch of posts waiting for one yes or no. Every post is there to read, change or leave out first. */
export function BatchCard({ posts }: { posts: Approval[] }) {
  const connections = useOffice((s) => s.snap?.connections ?? EMPTY_CONNECTIONS)
  const task = useOffice((s) => s.snap?.tasks.find((t) => t.id === posts[0]?.taskId))
  const [editing, setEditing] = useState<string[]>([])
  const [problem, setProblem] = useState('')
  if (posts.length === 0) return null

  const now = Date.now()
  const agent = getAgent(posts[0].agentId)
  const batch = posts[0].batch!
  const threads = connections.find((c) => c.id === 'threads' && c.connected)
  const ready = !!threads && !hasExpired(threads, now)
  const sorted = inOrder(posts)
  const going = sorted.filter((p) => (p.sendAt ?? 0) > now)
  const busy = editing.some((id) => posts.some((p) => p.id === id))
  const noteEditing = (id: string, on: boolean) => setEditing((ids) => [...ids.filter((one) => one !== id), ...(on ? [id] : [])])
  const decide = async (approve: boolean) => {
    const result = await window.office.decideBatch(batch.id, approve)
    setProblem(result.ok ? '' : (result.error ?? "That didn't work."))
  }

  return (
    <div className="approval batch" style={{ borderLeftColor: agent?.colour }}>
      <div className="approval-head">
        <strong>{batch.name}</strong>
        <span className="muted">{count(posts.length)} for Threads</span>
        <span className="muted small right">from {agent?.name ?? posts[0].agentId}</span>
      </div>
      {task && <div className="muted small">For: {task.title}</div>}
      <p className="reason">{posts[0].reason}</p>
      {going.length > 0 && (
        <p className="small">
          Goes out between {describeTime(going[0].sendAt!, now)} and {describeTime(going[going.length - 1].sendAt!, now)}.
          Agent Office has to be open at each time. A post that's more than an hour late is held for you instead.
        </p>
      )}
      <ol className="timed-posts">
        {sorted.map((p) => (
          <TimedPost key={p.id} post={p} onEditing={noteEditing} now={now} />
        ))}
      </ol>
      {!ready && (
        <p className="warn small">
          {threads ? 'Your Threads sign-in has run out. Connect it again' : 'Connect Threads'} under Connected accounts in
          Settings, then approve the batch.
        </p>
      )}
      {problem && <p className="warn small">{problem}</p>}
      <div className="row">
        <button
          onClick={() => decide(true)}
          disabled={!ready || busy || going.length === 0}
          title={busy ? 'Save or cancel your changes first' : 'Each post goes out by itself at its time'}
        >
          Approve {count(going.length)}
          {ready ? ` for @${threads.account}` : ''}
        </button>
        <button className="ghost danger" onClick={() => decide(false)} disabled={busy}>
          Turn down all
        </button>
      </div>
    </div>
  )
}

/** Posts the user has approved that are waiting for their times. */
export function Schedule({ posts }: { posts: Approval[] }) {
  const [open, setOpen] = useState(false)
  if (posts.length === 0) return null
  const now = Date.now()
  const sorted = inOrder(posts)
  return (
    <section className="approval schedule">
      <div className="approval-head">
        <strong>{count(posts.length)} approved and waiting to go out</strong>
        <button className="ghost right" onClick={() => setOpen(!open)}>
          {open ? 'Hide' : 'Show'}
        </button>
      </div>
      <p className="small muted">
        Next: {describeTime(sorted[0].sendAt!, now)}, as @{sorted[0].sendAs}. Keep Agent Office open for these to go out.
      </p>
      {open && (
        <ol className="timed-posts">
          {sorted.map((p) => (
            <TimedPost key={p.id} post={p} now={now} />
          ))}
        </ol>
      )}
    </section>
  )
}
