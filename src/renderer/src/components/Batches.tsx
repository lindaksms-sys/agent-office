import { useState } from 'react'
import { getAgent } from '@shared/agents'
import { accountName, describeTime, lacksPicture, type Platform, platformOf, PLATFORMS } from '@shared/batches'
import { hasExpired, isPictureLink } from '@shared/delivery'
import { takesMedia } from '@shared/media'
import { staysHere } from '@shared/sender'
import type { Approval, ConnectionStatus } from '@shared/types'
import { EMPTY_CONNECTIONS, useOffice } from '../store'
import { BlogFacts, MediaRow, prepareDesign, Wording } from './Approvals'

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

/** The way to give, change or take off the link to a post's picture, for platforms that fetch it themselves. */
function PictureLink({ post, open, setOpen }: { post: Approval; open: boolean; setOpen: (on: boolean) => void }) {
  const [link, setLink] = useState(post.imageUrl ?? '')
  const [error, setError] = useState('')
  const needed = platformOf(post) === 'instagram'
  const save = async () => {
    const result = await window.office.setPictureLink(post.id, link)
    if (!result.ok) return setError(result.error ?? "That link couldn't be saved.")
    setError('')
    setOpen(false)
  }
  if (!open) {
    return (
      <div className="row small-row">
        {lacksPicture(post) && <span className="warn small">Instagram needs a picture</span>}
        <button
          className="ghost"
          onClick={() => {
            setLink(post.imageUrl ?? '')
            setError('')
            setOpen(true)
          }}
        >
          {post.imageUrl ? 'Change the picture link' : 'Add a picture link'}
        </button>
      </div>
    )
  }
  return (
    <div className="picture small">
      <input
        aria-label="Web address of the picture"
        placeholder={`https://… web address of a ${needed ? 'JPEG' : 'JPEG or PNG'} that's already online`}
        value={link}
        onChange={(e) => setLink(e.target.value)}
        spellCheck={false}
        autoFocus
      />
      <div className="row small-row">
        <button onClick={save} disabled={link.trim() ? !isPictureLink(link) : needed}>
          Save the link
        </button>
        <button className="ghost" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
      {error && <span className="warn">{error}</span>}
    </div>
  )
}

/** One post in a batch or on the schedule: when and where it goes, what it says and the way to take it out. */
function TimedPost({ post, onEditing, now }: { post: Approval; onEditing?: (id: string, on: boolean) => void; now: number }) {
  const site = useOffice((s) => s.snap?.connections.find((c) => c.id === 'website' && c.connected)?.account)
  const [editing, setEditing] = useState(false)
  const [linking, setLinking] = useState(false)
  const [removing, setRemoving] = useState(false)
  const [problem, setProblem] = useState('')
  const sender = useOffice((s) => s.snap?.sender)
  const here = sender ? staysHere(post, sender) : ''
  const platform = platformOf(post)
  const by = getAgent(post.agentId)?.name ?? 'the agent'
  const waiting = post.status === 'pending'
  const past = waiting && (post.sendAt ?? 0) <= now
  const change = (words: boolean, link: boolean) => {
    setEditing(words)
    setLinking(link)
    onEditing?.(post.id, words || link)
  }
  const remove = async () => {
    if (waiting) return window.office.decideApproval(post.id, false)
    setRemoving(true)
    const result = await window.office.cancelScheduled(post.id)
    setRemoving(false)
    setProblem(result.ok ? '' : (result.error ?? "That couldn't be stopped."))
  }
  return (
    <li className="timed-post">
      <div className="approval-head">
        <strong>{describeTime(post.sendAt ?? 0, now)}</strong>
        <span className="pill">{platform ? PLATFORMS[platform].name : post.channel}</span>
        {past && <span className="warn small">This time has passed, so it won't go out</span>}
        <button className="ghost right" onClick={remove} disabled={editing || linking || removing}>
          {waiting ? 'Leave out' : "Don't post"}
        </button>
      </div>
      {problem && <p className="warn small">{problem}</p>}
      {here && <p className="warn small">Agent Office has to be open for this one. {here}</p>}
      <Wording approval={post} editable editing={editing} setEditing={(on) => change(on, linking)} by={by} />
      {platform === 'website' && site && <BlogFacts approval={post} site={site} />}
      <ThreadsParts approval={post} />
      {(platform === 'instagram' || (platform === 'threads' && !post.threads?.poll)) && (
        <PictureLink post={post} open={linking} setOpen={(on) => change(editing, on)} />
      )}
      {(takesMedia(platform) || post.design) && <MediaRow approval={post} target={platform} by={by} />}
    </li>
  )
}

/** Where a batch goes: each platform with its number of posts, the account and anything in the way. */
function Places({ posts, connections, now }: { posts: Approval[]; connections: ConnectionStatus[]; now: number }) {
  const platforms = (Object.keys(PLATFORMS) as Platform[]).filter((p) => posts.some((post) => platformOf(post) === p))
  return (
    <ul className="post-parts small">
      {platforms.map((platform) => {
        const its = posts.filter((p) => platformOf(p) === platform)
        const { name } = PLATFORMS[platform]
        const connection = connections.find((c) => c.id === platform && c.connected)
        const last = Math.max(...its.map((p) => p.sendAt ?? 0))
        const lapsed = !!connection && hasExpired(connection, now)
        // Threads renews its own sign-in while the app is in use.
        const lapses = !!connection && !lapsed && platform !== 'threads' && hasExpired(connection, last)
        return (
          <li key={platform}>
            <strong>{name}</strong> <span className="muted">{count(its.length)}</span>{' '}
            {connection && !lapsed && <span>as {accountName(platform, connection.account)}</span>}
            {!connection && <span className="warn">Connect it under Connected accounts in Settings, or leave out its posts.</span>}
            {lapsed && <span className="warn">Your sign-in has run out. Connect it again in Settings, or leave out its posts.</span>}
            {lapses && (
              <span className="warn">
                Your sign-in runs out {describeTime(connection.expiresAt!, now)}, before the last of these. Sign in again by then.
              </span>
            )}
          </li>
        )
      })}
    </ul>
  )
}

/** A batch of posts waiting for one yes or no. Every post is there to read, change or leave out first. */
export function BatchCard({ posts }: { posts: Approval[] }) {
  const connections = useOffice((s) => s.snap?.connections ?? EMPTY_CONNECTIONS)
  const task = useOffice((s) => s.snap?.tasks.find((t) => t.id === posts[0]?.taskId))
  const [editing, setEditing] = useState<string[]>([])
  const [problem, setProblem] = useState('')
  const [working, setWorking] = useState(false)
  const sender = useOffice((s) => s.snap?.sender)
  if (posts.length === 0) return null

  const now = Date.now()
  const agent = getAgent(posts[0].agentId)
  const batch = posts[0].batch!
  const sorted = inOrder(posts)
  const going = sorted.filter((p) => (p.sendAt ?? 0) > now)
  const ready = going.every((p) => connections.some((c) => c.id === platformOf(p) && c.connected && !hasExpired(c, now)))
  const bare = going.filter(lacksPicture).length
  const busy = working || editing.some((id) => posts.some((p) => p.id === id))
  const noteEditing = (id: string, on: boolean) => setEditing((ids) => [...ids.filter((one) => one !== id), ...(on ? [id] : [])])
  const decide = async (approve: boolean) => {
    setProblem('')
    setWorking(true)
    try {
      // Every picture is made ready before anything is approved, so no post can go out without its own.
      for (const post of approve ? sorted : []) {
        const wrong = takesMedia(platformOf(post)) ? await prepareDesign(post, agent?.name ?? 'the agent') : ''
        if (wrong) return setProblem(`${describeTime(post.sendAt ?? 0, now)}: ${wrong}`)
      }
      const result = await window.office.decideBatch(batch.id, approve)
      if (!result.ok) setProblem(result.error ?? "That didn't work.")
    } finally {
      setWorking(false)
    }
  }

  return (
    <div className="approval batch" style={{ borderLeftColor: agent?.colour }}>
      <div className="approval-head">
        <strong>{batch.name}</strong>
        <span className="muted">{count(posts.length)}</span>
        <span className="muted small right">from {agent?.name ?? posts[0].agentId}</span>
      </div>
      {task && <div className="muted small">For: {task.title}</div>}
      <p className="reason">{posts[0].reason}</p>
      <Places posts={going} connections={connections} now={now} />
      {going.length > 0 && (
        <p className="small">
          Goes out between {describeTime(going[0].sendAt!, now)} and {describeTime(going[going.length - 1].sendAt!, now)}.
          {sender
            ? ' Your sender on Cloudflare sends them, so your computer can be off.'
            : ' Agent Office has to be open at each time.'}{' '}
          A post that's more than an hour late is held for you instead.
        </p>
      )}
      <ol className="timed-posts">
        {sorted.map((p) => (
          <TimedPost key={p.id} post={p} onEditing={noteEditing} now={now} />
        ))}
      </ol>
      {bare > 0 && (
        <p className="warn small">
          {bare === 1 ? 'An Instagram post still needs' : `${bare} Instagram posts still need`} a picture link. Add it, or leave the
          post out.
        </p>
      )}
      {problem && <p className="warn small">{problem}</p>}
      <div className="row">
        <button
          onClick={() => decide(true)}
          disabled={!ready || busy || bare > 0 || going.length === 0}
          title={busy ? 'Save or cancel your changes first' : 'Each post goes out by itself at its time'}
        >
          Approve {count(going.length)}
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
  const sender = useOffice((s) => s.snap?.sender)
  if (posts.length === 0) return null
  const now = Date.now()
  const sorted = inOrder(posts)
  const next = sorted[0]
  const here = sorted.filter((p) => !p.held).length
  const platform = platformOf(next)
  return (
    <section className="approval schedule">
      <div className="approval-head">
        <strong>{count(posts.length)} approved and waiting to go out</strong>
        <button className="ghost right" onClick={() => setOpen(!open)}>
          {open ? 'Hide' : 'Show'}
        </button>
      </div>
      <p className="small muted">
        Next: {describeTime(next.sendAt!, now)}
        {platform && ` on ${platform === 'website' ? 'your website' : PLATFORMS[platform].name}`}
        {next.sendAs && ` as ${accountName(platform, next.sendAs)}`}.{' '}
        {!sender && 'Keep Agent Office open for these to go out.'}
        {sender && here === 0 && 'Your sender on Cloudflare has them, so your computer can be off.'}
      </p>
      {sender && here > 0 && (
        <p className="small warn">
          {here === posts.length ? (here === 1 ? "Your sender hasn't got it" : "Your sender hasn't got these") : `Your sender hasn't got ${here} of these`}
          , so keep Agent Office open for {here === 1 ? 'that one' : 'them'}.
        </p>
      )}
      {sender?.problem && <p className="small warn">{sender.problem}</p>}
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
