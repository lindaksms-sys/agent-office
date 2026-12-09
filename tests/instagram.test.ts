import { describe, expect, it } from 'vitest'
import {
  connectInstagram,
  connectInstagramWithToken,
  INSTAGRAM_CAPTION_LIMIT,
  postToInstagram,
  type InstagramAccount
} from '../src/main/connections/instagram'
import { META_SIGNED_OUT, NothingSharedError } from '../src/main/connections/meta'
import { approveLabel, deliveryRoute, deliveryTarget, isPictureLink, readyToDeliver } from '../src/shared/delivery'
import type { ConnectionStatus } from '../src/shared/types'

const KEYS = { clientId: '1234567890123456', clientSecret: 'shh' }
const GRAPH = 'https://graph.facebook.com/v27.0'
const PICTURE = 'https://cdn.example/loaf.jpg'

function browser() {
  const seen: { auth?: URL } = {}
  const open = async (link: string) => {
    const auth = new URL(link)
    seen.auth = auth
    const back = new URL(auth.searchParams.get('redirect_uri')!)
    back.searchParams.set('code', 'one-time-code')
    back.searchParams.set('state', auth.searchParams.get('state')!)
    void fetch(back).catch(() => undefined)
  }
  return { open, seen }
}

const BAKERY = { id: '111', name: 'Baker Co', access_token: 'page-token-111', instagram_business_account: { id: '17841400000000001', username: 'bakerco' } }
const NO_INSTAGRAM = { id: '222', name: 'Corner Café', access_token: 'page-token-222' }

type Step = 'media' | 'status' | 'publish' | 'permalink'

/** Plays the part of Meta's servers. */
function meta(opts: { pages?: unknown[]; statuses?: string[]; error?: { at: Step; code?: number; message?: string; forUser?: string }; drop?: Step } = {}) {
  const calls: { path: string; method: string; body: Record<string, string>; query: Record<string, string> }[] = []
  const statuses = [...(opts.statuses ?? ['FINISHED'])]
  const fake = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input))
    const path = url.pathname.replace('/v27.0', '')
    const method = init?.method ?? 'GET'
    calls.push({ path, method, body: Object.fromEntries(new URLSearchParams(String(init?.body ?? ''))), query: Object.fromEntries(url.searchParams) })
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status })
    const step: Step | null = path.endsWith('/media_publish')
      ? 'publish'
      : path.endsWith('/media')
        ? 'media'
        : url.searchParams.get('fields') === 'status_code'
          ? 'status'
          : url.searchParams.get('fields') === 'permalink'
            ? 'permalink'
            : null
    if (step && opts.drop === step) throw new TypeError('fetch failed')
    if (step && opts.error?.at === step) {
      return json(400, { error: { message: opts.error.message ?? 'Nope', code: opts.error.code ?? 1, ...(opts.error.forUser ? { error_user_msg: opts.error.forUser } : {}) } })
    }
    if (path.endsWith('/oauth/access_token')) return json(200, { access_token: url.searchParams.get('grant_type') ? 'long-user-token' : 'short-user-token' })
    if (path.endsWith('/me/accounts')) return json(200, { data: opts.pages ?? [BAKERY] })
    if (step === 'media') return json(200, { id: 'container-1' })
    if (step === 'status') return json(200, { status_code: statuses.length > 1 ? statuses.shift() : statuses[0] })
    if (step === 'publish') return json(200, { id: 'media-9' })
    if (step === 'permalink') return json(200, { permalink: 'https://www.instagram.com/p/Cabc123/' })
    return json(404, {})
  }) as typeof fetch
  return { fake, calls }
}

const noWait = async () => {}

describe('Instagram', () => {
  it('connects through the Meta app and finds the Instagram account linked to a shared Page', async () => {
    const { open, seen } = browser()
    const { fake, calls } = meta({ pages: [NO_INSTAGRAM, BAKERY] })
    const account = await connectInstagram(KEYS, open, { fetchImpl: fake })
    expect(account).toEqual({
      ...KEYS,
      profiles: [{ id: '17841400000000001', username: 'bakerco', accessToken: 'page-token-111' }],
      profileId: '17841400000000001'
    })
    expect(seen.auth!.origin + seen.auth!.pathname).toBe('https://www.facebook.com/v27.0/dialog/oauth')
    expect(seen.auth!.searchParams.get('scope')).toBe('pages_show_list pages_read_engagement instagram_basic instagram_content_publish')
    expect(calls[2].path).toBe('/me/accounts')
    expect(calls[2].query.fields).toBe('id,name,access_token,instagram_business_account{id,username}')
    expect(calls[2].query.access_token).toBe('long-user-token')
  })

  it('explains when no shared Page has an Instagram account linked, without asking for more', async () => {
    const attempt = connectInstagramWithToken(KEYS, 'pasted-token', meta({ pages: [NO_INSTAGRAM] }).fake)
    await expect(attempt).rejects.toThrow(/business or creator account that's linked to a Facebook Page/)
    const linked = await attempt.catch((e: unknown) => e)
    expect(linked).toBeInstanceOf(NothingSharedError)
    expect((linked as NothingSharedError).noPages).toBe(false)
    const none = await connectInstagramWithToken(KEYS, 'pasted-token', meta({ pages: [] }).fake).catch((e: unknown) => e)
    expect((none as NothingSharedError).noPages).toBe(true)
  })

  const account: InstagramAccount = {
    ...KEYS,
    profiles: [{ id: '17841400000000001', username: 'bakerco', accessToken: 'page-token-111' }],
    profileId: '17841400000000001'
  }

  it('hands over the picture and caption, waits until Instagram has them, then publishes', async () => {
    const { fake, calls } = meta({ statuses: ['IN_PROGRESS', 'IN_PROGRESS', 'FINISHED'] })
    const waits: number[] = []
    const link = await postToInstagram(account, '  Fresh loaves at 8.\n\n#bakery #bread\n', ` ${PICTURE} `, fake, async (ms) => void waits.push(ms))
    expect(link).toBe('https://www.instagram.com/p/Cabc123/')
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      'POST /17841400000000001/media',
      'GET /container-1',
      'GET /container-1',
      'GET /container-1',
      'POST /17841400000000001/media_publish',
      'GET /media-9'
    ])
    expect(calls[0].body).toEqual({ image_url: PICTURE, caption: 'Fresh loaves at 8.\n\n#bakery #bread', access_token: 'page-token-111' })
    expect(calls[4].body).toEqual({ creation_id: 'container-1', access_token: 'page-token-111' })
    expect(waits).toEqual([3000, 3000])
  })

  it('never calls Instagram without a usable picture or with a caption over the limits', async () => {
    const { fake, calls } = meta()
    await expect(postToInstagram(account, 'Hello', '', fake, noWait)).rejects.toThrow(/needs a picture/)
    await expect(postToInstagram(account, 'Hello', 'http://cdn.example/loaf.jpg', fake, noWait)).rejects.toThrow(/https/)
    await expect(postToInstagram(account, 'x'.repeat(INSTAGRAM_CAPTION_LIMIT + 1), PICTURE, fake, noWait)).rejects.toThrow(/Instagram allows 2200/)
    const tags = Array.from({ length: 31 }, (_, i) => `#tag${i}`).join(' ')
    await expect(postToInstagram(account, tags, PICTURE, fake, noWait)).rejects.toThrow(/31 hashtags/)
    await expect(postToInstagram({ ...account, profileId: 'gone' }, 'Hello', PICTURE, fake, noWait)).rejects.toThrow(/no longer connected/)
    expect(calls).toHaveLength(0)
  })

  it("doesn't publish when Instagram can't use the picture", async () => {
    const refused = meta({ statuses: ['ERROR'] })
    await expect(postToInstagram(account, 'Hello', PICTURE, refused.fake, noWait)).rejects.toThrow(/has to be a JPEG/)
    expect(refused.calls.some((c) => c.path.endsWith('/media_publish'))).toBe(false)
    const slow = meta({ statuses: ['IN_PROGRESS'] })
    await expect(postToInstagram(account, 'Hello', PICTURE, slow.fake, noWait)).rejects.toThrow(/taking too long/)
    expect(slow.calls.some((c) => c.path.endsWith('/media_publish'))).toBe(false)
    const unreachable = meta({ error: { at: 'media', code: 9004, message: 'Media download has failed', forUser: 'The media could not be fetched from this URI.' } })
    await expect(postToInstagram(account, 'Hello', PICTURE, unreachable.fake, noWait)).rejects.toThrow(
      'Instagram said no: The media could not be fetched from this URI.'
    )
  })

  it('says to check Instagram first when the answer to publishing never arrives', async () => {
    await expect(postToInstagram(account, 'Hello', PICTURE, meta({ drop: 'publish' }).fake, noWait)).rejects.toThrow(/Check your Instagram before you try again/)
    // A plain "no" from Instagram means it didn't post, so that's passed on as it is.
    await expect(postToInstagram(account, 'Hello', PICTURE, meta({ error: { at: 'publish', code: 190 } }).fake, noWait)).rejects.toThrow(META_SIGNED_OUT)
    await expect(postToInstagram(account, 'Hello', PICTURE, meta({ error: { at: 'publish', code: 4 } }).fake, noWait)).rejects.toThrow(/Instagram's limit/)
  })

  it("counts it as posted even if the link to it can't be fetched", async () => {
    expect(await postToInstagram(account, 'Hello', PICTURE, meta({ drop: 'permalink' }).fake, noWait)).toBe('')
  })
})

describe('where an approved Instagram item goes', () => {
  const insta: ConnectionStatus = { id: 'instagram', connected: true, account: 'bakerco' }
  const page: ConnectionStatus = { id: 'facebook', connected: true, account: 'Baker Co' }
  const post = { channel: 'Instagram post', destination: 'My Instagram account' }

  it('posts an Instagram post through the connected account, but only with a picture', () => {
    expect(deliveryRoute(post, [page, insta])).toBe(insta)
    expect(approveLabel(insta).label).toBe('Approve and post to @bakerco on Instagram')
    expect(readyToDeliver({}, insta)).toBe(false)
    expect(readyToDeliver({ imageUrl: 'ftp://cdn.example/loaf.jpg' }, insta)).toBe(false)
    expect(readyToDeliver({ imageUrl: PICTURE }, insta)).toBe(true)
    expect(readyToDeliver({}, page)).toBe(true)
    expect(readyToDeliver({ imageUrl: PICTURE }, null)).toBe(false)
  })

  it('only copies stories, reels, messages and anything else that is not a plain post', () => {
    for (const channel of ['Instagram story', 'Instagram reel', 'Instagram DM', 'Instagram comment', 'Instagram carousel post', 'Instagram', 'Facebook post']) {
      expect(deliveryTarget({ channel, destination: 'My Instagram account' }) === 'instagram', channel).toBe(false)
    }
    expect(deliveryRoute(post, [page])).toBeNull()
  })

  it('accepts only https web addresses as pictures', () => {
    expect(isPictureLink(PICTURE)).toBe(true)
    expect(isPictureLink(' https://cdn.example/a%20b.jpeg?x=1 ')).toBe(true)
    for (const bad of [undefined, '', 'loaf.jpg', 'http://cdn.example/loaf.jpg', 'file:///C:/loaf.jpg', 'javascript:alert(1)', 'data:image/jpeg;base64,AAAA']) {
      expect(isPictureLink(bad), String(bad)).toBe(false)
    }
  })
})
