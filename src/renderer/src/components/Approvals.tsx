import { useEffect, useState } from 'react'
import { getAgent } from '@shared/agents'
import { parseBlogDraft } from '@shared/blog'
import { approveLabel, deliveryRoute, isPictureLink, lapsedRoute } from '@shared/delivery'
import { formatBytes, takesMedia, takesVideo } from '@shared/media'
import type { Approval, ConnectionId } from '@shared/types'
import { EMPTY_APPROVALS, EMPTY_CONNECTIONS, useOffice } from '../store'

/** The picture or video that goes out with a post: attach one from this computer, see it, swap it or take it off. */
function MediaRow({ approval, target }: { approval: Approval; target: ConnectionId }) {
  const media = approval.media
  const [preview, setPreview] = useState<string | null>(null)
  const [error, setError] = useState('')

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

  return (
    <div className="media small">
      {media ? (
        <>
          {preview && <img src={preview} alt="The picture that will be posted" />}
          <div className="media-about">
            <span className="muted">{media.kind === 'video' ? 'Video' : 'Picture'} to post with it</span>
            <span>
              <strong>{media.name}</strong> <span className="muted">({formatBytes(media.size)})</span>
            </span>
            <span className="media-actions">
              <button className="ghost" onClick={attach}>
                Change
              </button>
              <button className="ghost" onClick={() => window.office.removeMedia(approval.id)}>
                Remove
              </button>
            </span>
          </div>
        </>
      ) : (
        <button className="ghost" onClick={attach} title="Pick a file from this computer to go out with the post">
          {takesVideo(target) ? 'Attach a picture or video' : 'Attach a picture'}
        </button>
      )}
      {error && <span className="warn">{error}</span>}
    </div>
  )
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
  const pictureOk = isPictureLink(picture)

  // A blog post goes out as a title, an address and a search summary as well as the words. Show exactly those.
  const isBlog = route?.id === 'website'
  const blog = isBlog ? parseBlogDraft(approval.content, task?.title ?? '') : null

  const approveAsDraft = () => window.office.decideApproval(approval.id, true, { draftOnly: true })
  const approve = async () => {
    if (!route) {
      await window.office.copyText(approval.content)
      setCopied(true)
    }
    await window.office.decideApproval(approval.id, true, needsPicture ? { imageUrl: picture.trim() } : undefined)
  }
  const approveAndCopy = async () => {
    await window.office.copyText(approval.content)
    setCopied(true)
    await window.office.decideApproval(approval.id, true)
  }
  const pictureBox = (
    <label className="picture small">
      <span className="muted">Picture to post with it</span>
      <input
        placeholder="https://… web address of a JPEG that's already online"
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
      <pre className="content">{approval.content}</pre>
      {approval.status === 'pending' ? (
        <>
          {lapsed && (
            <p className="warn small">
              Your sign-in for this has run out, so approving will only copy it. To send it from here, sign in again
              under Connected accounts in Settings first.
            </p>
          )}
          {needsPicture && pictureBox}
          {route && takesMedia(route.id) && <MediaRow approval={approval} target={route.id} />}
          {blog && route && (
            <dl className="blog-facts small">
              <dt className="muted">Title</dt>
              <dd>{blog.title}</dd>
              <dt className="muted">Address</dt>
              <dd>
                {route.account}/blog/{blog.slug}
              </dd>
              <dt className="muted">In search results</dt>
              <dd>
                {blog.seoTitle}
                <br />
                <span className="muted">{blog.description}</span>
              </dd>
            </dl>
          )}
          <div className="row">
            <button
              onClick={approve}
              title={going && approval.media ? `${going.hint}, with the ${approval.media.kind === 'video' ? 'video' : 'picture'}` : going?.hint}
              disabled={needsPicture && !pictureOk}
            >
              {going ? going.label : 'Approve and copy'}
            </button>
            {isBlog && (
              <button className="ghost" onClick={approveAsDraft} title="Puts it in your site's admin as a draft. Nothing goes live">
                Approve and save as a draft
              </button>
            )}
            {needsPicture && (
              <button className="ghost" onClick={approveAndCopy} title="Copies the caption so you can post it yourself">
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
                  {route && takesMedia(route.id) && <MediaRow approval={approval} target={route.id} />}
                  <button
                    onClick={() => window.office.retryDelivery(approval.id, needsPicture ? { imageUrl: picture.trim() } : undefined)}
                    disabled={needsPicture && !pictureOk}
                  >
                    Try again
                  </button>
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
        Approving an email sends it from your Gmail. Approving a LinkedIn, Facebook or Instagram post publishes it on
        your profile, Page or account (with a picture or video if you attach one), and approving a blog post puts it on your website. That's once you've
        connected them in Settings. Everything else is copied so you can paste it where it needs to go.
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
