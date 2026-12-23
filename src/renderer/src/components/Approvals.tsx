import { useEffect, useState } from 'react'
import { getAgent } from '@shared/agents'
import { isScheduled } from '@shared/batches'
import { parseBlogDraft } from '@shared/blog'
import { approveLabel, deliveryRoute, deliveryTarget, isPictureLink, lapsedRoute } from '@shared/delivery'
import { designAddress } from '@shared/design'
import { formatBytes, takesMedia, takesVideo } from '@shared/media'
import type { Approval, ConnectionId } from '@shared/types'
import { designToPng } from '../design'
import { EMPTY_APPROVALS, EMPTY_CONNECTIONS, useOffice } from '../store'
import { BatchCard, Schedule, ThreadsParts } from './Batches'

/**
 * The picture or video that goes out with a post. It's either a file the user picked from this computer
 * or a picture the agent drew. The user can look at it, swap it for their own, save a copy or take it off.
 */
export function MediaRow({ approval, target, by }: { approval: Approval; target: ConnectionId | null; by: string }) {
  const media = approval.media
  // The user's own file always wins over the agent's drawing.
  const design = media ? undefined : approval.design
  const canAttach = takesMedia(target)
  const open = approval.status === 'pending'
  const [preview, setPreview] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState('')
  const [big, setBig] = useState(false)

  useEffect(() => {
    let current = true
    setPreview(null)
    if (media?.kind === 'image') {
      void window.office.mediaPreview(approval.id).then((shown) => {
        if (current) setPreview(shown)
      })
    }
    return () => {
      current = false
    }
  }, [approval.id, media?.kind, media?.name, media?.size])

  const attach = async () => {
    setError('')
    const result = await window.office.attachMedia(approval.id)
    if (result && !result.ok) setError(result.error ?? "That file couldn't be attached.")
  }
  const remove = async () => {
    const result = await window.office.removeMedia(approval.id)
    setError(result.ok ? '' : (result.error ?? "That couldn't be removed."))
  }
  const saveCopy = async () => {
    if (!design) return
    setError('')
    try {
      // Instagram only takes JPEGs, so a copy meant for it is saved as one.
      const where = await window.office.saveDesign(approval.id, await designToPng(design, deliveryTarget(approval) === 'instagram'))
      if (where) setSaved(where)
    } catch {
      setError("That picture couldn't be saved.")
    }
  }

  const shown = design ? designAddress(design) : preview
  const about = design
    ? canAttach
      ? 'It goes out with the post.'
      : target === 'instagram'
        ? 'Instagram needs it online first. Save a copy, put it somewhere public and paste its link above.'
        : 'Save a copy to post it yourself.'
    : null

  return (
    <div className="media small">
      {media || design ? (
        <>
          {shown && (
            <img
              className={big ? 'big' : design ? 'design' : undefined}
              src={shown}
              alt="The picture that will be posted"
              title={big ? 'Click to make it smaller' : 'Click to see it bigger'}
              onClick={() => setBig(!big)}
            />
          )}
          <div className="media-about">
            <span className="muted">
              {design || media?.designed ? `Picture ${by} designed` : `${media?.kind === 'video' ? 'Video' : 'Picture'} to post with it`}
            </span>
            {media && (
              <span>
                <strong>{media.name}</strong> <span className="muted">({formatBytes(media.size)})</span>
              </span>
            )}
            {about && <span>{about}</span>}
            <span className="media-actions">
              {canAttach && (
                <button className="ghost" onClick={attach} title="Pick a file from this computer to go out with the post">
                  {media ? 'Change' : 'Use my own'}
                </button>
              )}
              {design && (
                <button className="ghost" onClick={saveCopy} title="Saves it as a picture file on this computer">
                  Save a copy
                </button>
              )}
              {media && (
                <button className="ghost" onClick={remove}>
                  Remove
                </button>
              )}
              {design && open && (
                <button className="ghost" onClick={() => window.office.removeDesign(approval.id)} title="Posts the words on their own">
                  Remove
                </button>
              )}
            </span>
          </div>
        </>
      ) : (
        canAttach && (
          <button className="ghost" onClick={attach} title="Pick a file from this computer to go out with the post">
            {takesVideo(target) ? 'Attach a picture or video' : 'Attach a picture'}
          </button>
        )
      )}
      {saved && <span className="muted">Saved to {saved}</span>}
      {error && <span className="warn">{error}</span>}
    </div>
  )
}

/**
 * The words that go out, and the user's way of changing them first. While the item can still go out
 * the user can edit it, and once they have, put back the agent's own words.
 */
export function Wording({
  approval,
  editable,
  editing,
  setEditing,
  by
}: {
  approval: Approval
  editable: boolean
  editing: boolean
  setEditing: (on: boolean) => void
  by: string
}) {
  const [draft, setDraft] = useState(approval.content)
  const [error, setError] = useState('')
  const edited = approval.original !== undefined

  const start = () => {
    setDraft(approval.content)
    setError('')
    setEditing(true)
  }
  const save = async () => {
    const result = await window.office.editApproval(approval.id, draft)
    if (!result.ok) return setError(result.error ?? "Your changes couldn't be saved.")
    setError('')
    setEditing(false)
  }
  const undo = async () => {
    const result = await window.office.editApproval(approval.id, null)
    setError(result.ok ? '' : (result.error ?? `${by}'s version couldn't be put back.`))
  }

  if (editing) {
    return (
      <div className="wording">
        <textarea
          className="content editing"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          rows={Math.min(18, Math.max(5, draft.split('\n').length + 1))}
          aria-label="The words that will go out"
          autoFocus
        />
        <div className="row small-row">
          <button onClick={save} disabled={!draft.trim()}>
            Save my changes
          </button>
          <button className="ghost" onClick={() => setEditing(false)}>
            Cancel
          </button>
          <span className="muted small">Keep any Subject:, Title: or summary lines at the top. They go out too.</span>
        </div>
        {error && <p className="warn small">{error}</p>}
      </div>
    )
  }
  return (
    <div className="wording">
      <pre className="content">{approval.content}</pre>
      {(editable || edited) && (
        <div className="row small-row">
          {edited && <span className="pill edited">Edited by you</span>}
          {editable && (
            <button className="ghost" onClick={start} title="Change the words before you approve them">
              Edit
            </button>
          )}
          {editable && edited && (
            <button className="ghost" onClick={undo} title={`Puts back ${by}'s own words`}>
              Undo my changes
            </button>
          )}
        </div>
      )}
      {error && <p className="warn small">{error}</p>}
    </div>
  )
}

/** A blog post goes out as a title, an address and a search summary as well as the words. Shows exactly those. */
export function BlogFacts({ approval, site }: { approval: Approval; site: string }) {
  const title = useOffice((s) => s.snap?.tasks.find((t) => t.id === approval.taskId)?.title ?? '')
  const blog = parseBlogDraft(approval.content, title)
  return (
    <dl className="blog-facts small">
      <dt className="muted">Title</dt>
      <dd>{blog.title}</dd>
      <dt className="muted">Address</dt>
      <dd>
        {site}/blog/{blog.slug}
      </dd>
      <dt className="muted">In search results</dt>
      <dd>
        {blog.seoTitle}
        <br />
        <span className="muted">{blog.description}</span>
      </dd>
    </dl>
  )
}

/** Makes the picture an agent drew into the PNG that gets posted. Gives back what went wrong, or an empty string. */
export async function prepareDesign(approval: Approval, by: string): Promise<string> {
  if (!approval.design || approval.media) return ''
  try {
    const kept = await window.office.useDesign(approval.id, await designToPng(approval.design))
    return kept.ok ? '' : (kept.error ?? "The picture couldn't be prepared.")
  } catch {
    return `The picture ${by} designed couldn't be prepared. Remove it or use your own, then approve again.`
  }
}

function ApprovalCard({ approval }: { approval: Approval }) {
  const agent = getAgent(approval.agentId)
  const task = useOffice((s) => s.snap?.tasks.find((t) => t.id === approval.taskId))
  const connections = useOffice((s) => s.snap?.connections ?? EMPTY_CONNECTIONS)
  const [copied, setCopied] = useState(false)
  const [picture, setPicture] = useState(approval.imageUrl ?? '')
  // Where this goes when approved: out through a connected account, or onto the clipboard.
  const route = deliveryRoute(approval, connections)
  const going = route ? approveLabel(route) : null
  // A connected account whose sign-in has run out: say so, since the user will expect it to go out.
  const lapsed = approval.status === 'pending' ? lapsedRoute(approval, connections) : null

  // Instagram can't post words alone: it needs a picture that's already online.
  const needsPicture = route?.id === 'instagram'
  // Threads can take one the same way, but words alone are fine.
  const mayPicture = route?.id === 'threads' && approval.sendAt === undefined && !approval.threads?.poll
  const pictureOk = isPictureLink(picture) || (mayPicture && !picture.trim())

  const isBlog = route?.id === 'website'

  // The picture the agent drew goes out with the post, unless the user attached a file of their own.
  const sendsDesign = !!route && takesMedia(route.id) && !!approval.design && !approval.media
  const withMedia = approval.media ? (approval.media.kind === 'video' ? 'video' : 'picture') : sendsDesign ? 'picture' : null
  const by = agent?.name ?? 'the agent'
  const [problem, setProblem] = useState('')
  const [editing, setEditing] = useState(false)
  // The words can change until they've gone out: while waiting for an OK, or after a send that failed.
  const editable = approval.status === 'pending' || (approval.status === 'approved' && approval.delivery?.state === 'failed')
  const unsaved = editing ? 'Save or cancel your changes first' : undefined

  const approveAsDraft = () => window.office.decideApproval(approval.id, true, { draftOnly: true })
  const approve = async () => {
    setProblem('')
    // If the picture can't be made ready, nothing goes out half-done.
    const wrong = sendsDesign ? await prepareDesign(approval, by) : ''
    if (wrong) return setProblem(wrong)
    if (!route) {
      await window.office.copyText(approval.content)
      setCopied(true)
    }
    await window.office.decideApproval(approval.id, true, needsPicture || mayPicture ? { imageUrl: picture.trim() } : undefined)
  }
  const approveAndCopy = async () => {
    await window.office.copyText(approval.content)
    setCopied(true)
    await window.office.decideApproval(approval.id, true)
  }
  const pictureBox = (
    <label className="picture small">
      <span className="muted">Picture to post with it{mayPicture && ' (optional)'}</span>
      <input
        placeholder={`https://… web address of a ${mayPicture ? 'JPEG or PNG' : 'JPEG'} that's already online`}
        value={picture}
        onChange={(e) => setPicture(e.target.value)}
        spellCheck={false}
      />
      {picture.trim() !== '' && !pictureOk && <span className="warn">That needs to be a web address starting with https://</span>}
    </label>
  )

  return (
    <div className={`approval ${approval.status}`} style={{ borderLeftColor: agent?.colour }}>
      <div className="approval-head">
        <strong>{approval.channel}</strong>
        <span className="muted"> to {approval.destination}</span>
        <span className="muted small right">from {agent?.name ?? approval.agentId}</span>
      </div>
      {task && <div className="muted small">For: {task.title}</div>}
      <p className="reason">{approval.reason}</p>
      <Wording approval={approval} editable={editable} editing={editing} setEditing={setEditing} by={by} />
      {approval.sendAt !== undefined && <ThreadsParts approval={approval} />}
      {approval.status === 'pending' ? (
        <>
          {lapsed && (
            <p className="warn small">
              Your sign-in for this has run out, so approving will only copy it. To send it from here, sign in again
              under Connected accounts in Settings first.
            </p>
          )}
          {(needsPicture || mayPicture) && pictureBox}
          {((route && takesMedia(route.id)) || approval.design) && <MediaRow approval={approval} target={route?.id ?? null} by={by} />}
          {problem && <p className="warn small">{problem}</p>}
          {isBlog && route && <BlogFacts approval={approval} site={route.account} />}
          <div className="row">
            <button
              onClick={approve}
              title={unsaved ?? (going && withMedia ? `${going.hint}, with the ${withMedia}` : going?.hint)}
              disabled={editing || ((needsPicture || mayPicture) && !pictureOk)}
            >
              {going ? going.label : 'Approve and copy'}
            </button>
            {isBlog && (
              <button
                className="ghost"
                onClick={approveAsDraft}
                disabled={editing}
                title={unsaved ?? "Puts it in your site's admin as a draft. Nothing goes live"}
              >
                Approve and save as a draft
              </button>
            )}
            {needsPicture && (
              <button
                className="ghost"
                onClick={approveAndCopy}
                disabled={editing}
                title={unsaved ?? 'Copies the caption so you can post it yourself'}
              >
                Approve and copy
              </button>
            )}
            <button className="ghost danger" onClick={() => window.office.decideApproval(approval.id, false)}>
              Turn down
            </button>
          </div>
        </>
      ) : (
        <div className="delivery">
          {approval.delivery ? (
            <>
              <span className={`pill ${approval.delivery.state === 'failed' ? 'rejected' : approval.delivery.state}`}>
                {approval.delivery.state === 'failed' ? `Not sent: ${approval.delivery.detail}` : approval.delivery.detail}
              </span>
              {approval.delivery.link && (
                <a className="small" href={approval.delivery.link} target="_blank" rel="noreferrer">
                  See the post
                </a>
              )}
              {approval.delivery.note && <p className="warn small note">{approval.delivery.note}</p>}
              {approval.delivery.state === 'failed' && (
                <>
                  {needsPicture && pictureBox}
                  {route && takesMedia(route.id) && <MediaRow approval={approval} target={route.id} by={by} />}
                  <button
                    onClick={() => window.office.retryDelivery(approval.id, needsPicture ? { imageUrl: picture.trim() } : undefined)}
                    disabled={editing || (needsPicture && !pictureOk)}
                    title={unsaved}
                  >
                    {approval.sendAt !== undefined ? 'Try again now' : 'Try again'}
                  </button>
                  {approval.sendAt !== undefined && (
                    <button className="ghost" onClick={() => window.office.cancelScheduled(approval.id)} disabled={editing}>
                      Leave it out
                    </button>
                  )}
                  <button className="ghost" onClick={() => window.office.copyText(approval.content)} disabled={editing} title={unsaved}>
                    Copy instead
                  </button>
                </>
              )}
            </>
          ) : (
            <>
              <span className={`pill ${approval.status}`}>
                {approval.status === 'approved' ? 'Approved' : 'Turned down'}
                {copied && ': copied to your clipboard, ready to paste'}
              </span>
              {/* Copied, not sent: the picture is still here to save and post by hand. */}
              {approval.status === 'approved' && approval.design && <MediaRow approval={approval} target={null} by={by} />}
            </>
          )}
        </div>
      )}
    </div>
  )
}

export function Approvals() {
  const approvals = useOffice((s) => s.snap?.approvals ?? EMPTY_APPROVALS)
  const pending = approvals.filter((a) => a.status === 'pending' && !a.batch)
  const batches = [...new Set(approvals.filter((a) => a.status === 'pending' && a.batch).map((a) => a.batch!.id))]
  const scheduled = approvals.filter(isScheduled)
  // Timed posts that didn't go out stay in view until the user has dealt with them, however many there are.
  const missed = approvals
    .filter((a) => a.sendAt !== undefined && a.status === 'approved' && a.delivery?.state === 'failed')
    .sort((a, b) => a.sendAt! - b.sendAt!)
  const latest = (a: Approval) => Math.max(a.decidedAt ?? 0, a.delivery?.at ?? 0)
  const decided = approvals
    .filter((a) => a.status !== 'pending' && !isScheduled(a) && !missed.includes(a))
    .sort((a, b) => latest(b) - latest(a))
    .slice(0, 10)

  return (
    <div className="approvals">
      <p className="muted">
        Agents never post or send anything on their own. Anything meant for the outside world lands here first, and
        you can edit the words before you approve them.
        Approving an email sends it from your Gmail. Approving a LinkedIn, Facebook, Instagram or Threads post publishes it on
        your profile, Page or account (with the picture the agent designed, or a picture or video of your own), and approving a blog post puts it on your website. That's once you've
        connected them in Settings. Everything else is copied so you can paste it where it needs to go.
      </p>
      {missed.length > 0 && <h3>Didn't go out</h3>}
      {missed.map((a) => (
        <ApprovalCard key={a.id} approval={a} />
      ))}
      {pending.length === 0 && batches.length === 0 && <div className="empty">Nothing waiting for your OK.</div>}
      {pending.map((a) => (
        <ApprovalCard key={a.id} approval={a} />
      ))}
      {batches.map((id) => (
        <BatchCard key={id} posts={approvals.filter((a) => a.batch?.id === id && a.status === 'pending')} />
      ))}
      <Schedule posts={scheduled} />
      {decided.length > 0 && <h3>Recently decided</h3>}
      {decided.map((a) => (
        <ApprovalCard key={a.id} approval={a} />
      ))}
    </div>
  )
}
