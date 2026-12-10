import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { postToFacebookPage, type FacebookAccount } from '../src/main/connections/facebook'
import { LINKEDIN_EXPIRED, postToLinkedIn, type LinkedInAccount } from '../src/main/connections/linkedin'
import { deleteMedia, previewMedia, pruneMedia, readMedia, storeMedia } from '../src/main/media'
import { formatBytes, mediaEndings, mediaProblem, mediaType, takesMedia, takesVideo } from '../src/shared/media'

const MB = 1024 * 1024
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4, 5, 6, 7, 8])
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 2, 3])
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypmp42'), Buffer.from([0, 0, 0, 0, 9, 9, 9, 9])])

describe('what can be attached to a post', () => {
  it('knows pictures and videos by their file ending', () => {
    expect(mediaType('Team Photo.JPG')).toEqual({ kind: 'image', mime: 'image/jpeg' })
    expect(mediaType('card.png')).toEqual({ kind: 'image', mime: 'image/png' })
    expect(mediaType('demo.mp4')).toEqual({ kind: 'video', mime: 'video/mp4' })
    for (const name of ['notes.pdf', 'clip.mov', 'archive.zip', 'run.exe', 'noending', 'picture.png.exe']) {
      expect(mediaType(name), name).toBeNull()
    }
  })

  it('offers LinkedIn pictures and videos, Facebook pictures only, and nothing else any file', () => {
    expect(takesMedia('linkedin')).toBe(true)
    expect(takesMedia('facebook')).toBe(true)
    for (const other of ['instagram', 'gmail', 'website', null, undefined] as const) expect(takesMedia(other), String(other)).toBe(false)
    expect(takesVideo('linkedin')).toBe(true)
    expect(takesVideo('facebook')).toBe(false)
    expect(mediaEndings('linkedin')).toEqual(['jpg', 'jpeg', 'png', 'gif', 'mp4'])
    expect(mediaEndings('facebook')).toEqual(['jpg', 'jpeg', 'png', 'gif'])
    expect(mediaEndings('instagram')).toEqual([])
  })

  it('says in plain words why a file is no good', () => {
    expect(mediaProblem('linkedin', { kind: 'image', size: 2 * MB })).toBeNull()
    expect(mediaProblem('linkedin', { kind: 'video', size: 150 * MB })).toBeNull()
    expect(mediaProblem('facebook', { kind: 'image', size: 10 * MB })).toBeNull()
    expect(mediaProblem('facebook', { kind: 'image', size: 10 * MB + 1 })).toMatch(/picture is 10 MB.*Facebook.*10 MB/)
    expect(mediaProblem('linkedin', { kind: 'video', size: 201 * MB })).toMatch(/video is 201 MB.*LinkedIn.*200 MB/)
    expect(mediaProblem('facebook', { kind: 'video', size: MB })).toMatch(/can't post a video to Facebook yet/)
    expect(mediaProblem('linkedin', { kind: 'image', size: 0 })).toBe('That file is empty.')
    expect(mediaProblem('instagram', { kind: 'image', size: MB })).toMatch(/can't be attached/)
    expect(mediaProblem(null, { kind: 'image', size: MB })).toMatch(/can't be attached/)
  })

  it('writes sizes the way people say them', () => {
    expect(formatBytes(300)).toBe('1 KB')
    expect(formatBytes(512 * 1024)).toBe('512 KB')
    expect(formatBytes(1.5 * MB)).toBe('1.5 MB')
    expect(formatBytes(150 * MB)).toBe('150 MB')
  })
})

describe("the app's own copy of an attached file", () => {
  const from = mkdtempSync(join(tmpdir(), 'ao-from-'))
  const dir = join(mkdtempSync(join(tmpdir(), 'ao-media-')), 'media')
  afterAll(() => {
    rmSync(from, { recursive: true, force: true })
    rmSync(join(dir, '..'), { recursive: true, force: true })
  })
  const put = (name: string, data: Buffer) => {
    const path = join(from, name)
    writeFileSync(path, data)
    return path
  }

  it('copies a picture in under the approval id and keeps only its name, kind and size', () => {
    const media = storeMedia(dir, 'ap-1', put('Our loaf.png', PNG), 'linkedin')
    expect(media).toEqual({ kind: 'image', mime: 'image/png', name: 'Our loaf.png', size: PNG.length })
    expect(readdirSync(dir)).toEqual(['ap-1'])
    // The original can go: the copy is what gets posted.
    rmSync(join(from, 'Our loaf.png'))
    const file = readMedia(dir, 'ap-1', media)
    expect(file.data.equals(PNG)).toBe(true)
    expect(file.name).toBe('Our loaf.png')
    expect(previewMedia(dir, 'ap-1', media)).toBe(`data:image/png;base64,${PNG.toString('base64')}`)
  })

  it('swaps the file when another is attached to the same post', () => {
    const media = storeMedia(dir, 'ap-1', put('second.jpg', JPEG), 'facebook')
    expect(media.mime).toBe('image/jpeg')
    expect(readMedia(dir, 'ap-1', media).data.equals(JPEG)).toBe(true)
    expect(readdirSync(dir)).toEqual(['ap-1'])
  })

  it('takes a video for LinkedIn but not for Facebook, and gives videos no preview', () => {
    const path = put('demo.mp4', MP4)
    expect(() => storeMedia(dir, 'ap-2', path, 'facebook')).toThrow(/can't post a video to Facebook yet/)
    const media = storeMedia(dir, 'ap-2', path, 'linkedin')
    expect(media).toEqual({ kind: 'video', mime: 'video/mp4', name: 'demo.mp4', size: MP4.length })
    expect(previewMedia(dir, 'ap-2', media)).toBeNull()
  })

  it('turns away files that are the wrong kind, empty, misnamed or for a post that takes none', () => {
    expect(() => storeMedia(dir, 'ap-3', put('notes.pdf', Buffer.from('%PDF-1.7')), 'linkedin')).toThrow(/JPEG, PNG or GIF picture, or an MP4 video/)
    expect(() => storeMedia(dir, 'ap-3', put('empty.png', Buffer.alloc(0)), 'linkedin')).toThrow('That file is empty.')
    expect(() => storeMedia(dir, 'ap-3', put('really-a-pdf.png', Buffer.from('%PDF-1.7 not a picture')), 'linkedin')).toThrow(/contents say otherwise/)
    expect(() => storeMedia(dir, 'ap-3', put('ok.png', PNG), 'instagram')).toThrow(/can't be attached/)
    expect(() => storeMedia(dir, 'ap-3', from, 'linkedin')).toThrow()
    expect(readdirSync(dir).sort()).toEqual(['ap-1', 'ap-2'])
  })

  it('never lets an approval id reach outside its folder', () => {
    const media = { kind: 'image', mime: 'image/png', name: 'x.png', size: 1 } as const
    for (const id of ['../connections.bin', '..', 'a/b', 'a\\b', '']) {
      expect(() => readMedia(dir, id, media), id).toThrow('Unknown approval.')
      expect(() => deleteMedia(dir, id), id).toThrow('Unknown approval.')
      expect(() => storeMedia(dir, id, put('ok.png', PNG), 'linkedin'), id).toThrow('Unknown approval.')
    }
  })

  it('says so when the copy has gone, and clears out copies nobody needs', () => {
    const media = { kind: 'image', mime: 'image/png', name: 'x.png', size: 1 } as const
    expect(() => readMedia(dir, 'never-stored', media)).toThrow(/gone missing. Attach it again/)
    expect(previewMedia(dir, 'never-stored', media)).toBeNull()
    pruneMedia(dir, ['ap-2', 'something-else'])
    expect(readdirSync(dir)).toEqual(['ap-2'])
    deleteMedia(dir, 'ap-2')
    deleteMedia(dir, 'ap-2')
    expect(readdirSync(dir)).toEqual([])
    pruneMedia(join(dir, 'not-there'), [])
  })
})

const NOW = 1_800_000_000_000
const member: LinkedInAccount = {
  clientId: '86abc',
  clientSecret: 'shh',
  accessToken: 'access-1',
  expiresAt: NOW + 1000,
  personId: 'aBc123XyZ',
  name: 'Sam Baker'
}
const UPLOAD = 'https://api.linkedin.com/mediaUpload/C55/feedshare-uploadedImage/0?ca=vector_feedshare&m=AQJ'
const ASSET = 'urn:li:digitalmediaAsset:C55AbC'

interface LinkedInOptions {
  registerStatus?: number
  uploadUrl?: string
  uploadStatus?: number
  /** What the status check says each time it's asked. A number is an HTTP status with no body. */
  statuses?: (string | number)[]
}

/** Plays the part of LinkedIn's servers for a post with a file. */
function linkedIn(opts: LinkedInOptions = {}) {
  const calls: { method: string; url: string; headers: Record<string, string>; body: unknown }[] = []
  const statuses = [...(opts.statuses ?? [])]
  const json = (status: number, body: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers })
  const fake = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    calls.push({ method: init?.method ?? 'GET', url, headers: (init?.headers ?? {}) as Record<string, string>, body: init?.body })
    if (url === 'https://api.linkedin.com/v2/assets?action=registerUpload') {
      if (opts.registerStatus) return json(opts.registerStatus, { message: 'Not enough permissions' })
      return json(200, {
        value: {
          uploadMechanism: { 'com.linkedin.digitalmedia.uploading.MediaUploadHttpRequest': { headers: {}, uploadUrl: opts.uploadUrl ?? UPLOAD } },
          asset: ASSET
        }
      })
    }
    if (url === (opts.uploadUrl ?? UPLOAD)) return new Response(null, { status: opts.uploadStatus ?? 201 })
    if (url === 'https://api.linkedin.com/v2/assets/C55AbC') {
      const next = statuses.shift() ?? 'AVAILABLE'
      return typeof next === 'number' ? json(next, {}) : json(200, { recipes: [{ recipe: 'urn:li:digitalmediaRecipe:feedshare-video', status: next }] })
    }
    if (url === 'https://api.linkedin.com/v2/ugcPosts') return json(201, {}, { 'x-restli-id': 'urn:li:share:7001' })
    return json(404, {})
  }) as typeof fetch
  return { fake, calls }
}

describe('posting to LinkedIn with a picture or video', () => {
  const picture = { kind: 'image', mime: 'image/png', data: PNG } as const
  const video = { kind: 'video', mime: 'video/mp4', data: MP4 } as const
  const waits: number[] = []
  const noWait = async (ms: number) => void waits.push(ms)

  it('tells LinkedIn a picture is coming, uploads it, then posts with it', async () => {
    const { fake, calls } = linkedIn()
    const link = await postToLinkedIn(member, 'Fresh out of the oven.', fake, () => NOW, picture, noWait)
    expect(link).toBe('https://www.linkedin.com/feed/update/urn%3Ali%3Ashare%3A7001/')
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      'POST https://api.linkedin.com/v2/assets?action=registerUpload',
      `PUT ${UPLOAD}`,
      'POST https://api.linkedin.com/v2/ugcPosts'
    ])
    expect(JSON.parse(String(calls[0].body))).toEqual({
      registerUploadRequest: {
        recipes: ['urn:li:digitalmediaRecipe:feedshare-image'],
        owner: 'urn:li:person:aBc123XyZ',
        serviceRelationships: [{ relationshipType: 'OWNER', identifier: 'urn:li:userGeneratedContent' }]
      }
    })
    expect(calls[1].headers.Authorization).toBe('Bearer access-1')
    expect(Buffer.from(calls[1].body as Uint8Array).equals(PNG)).toBe(true)
    expect(JSON.parse(String(calls[2].body)).specificContent['com.linkedin.ugc.ShareContent']).toEqual({
      shareCommentary: { text: 'Fresh out of the oven.' },
      shareMediaCategory: 'IMAGE',
      media: [{ status: 'READY', media: ASSET }]
    })
  })

  it('waits for LinkedIn to process a video before posting it', async () => {
    waits.length = 0
    const { fake, calls } = linkedIn({ statuses: ['PROCESSING', 'PROCESSING', 'AVAILABLE'] })
    await postToLinkedIn(member, 'Watch this.', fake, () => NOW, video, noWait)
    expect(JSON.parse(String(calls[0].body)).registerUploadRequest.recipes).toEqual(['urn:li:digitalmediaRecipe:feedshare-video'])
    expect(calls.filter((c) => c.url.endsWith('/v2/assets/C55AbC'))).toHaveLength(3)
    expect(waits).toEqual([3000, 3000])
    const share = JSON.parse(String(calls.at(-1)!.body)).specificContent['com.linkedin.ugc.ShareContent']
    expect(share.shareMediaCategory).toBe('VIDEO')
    expect(share.media).toEqual([{ status: 'READY', media: ASSET }])
  })

  it("carries on when LinkedIn won't say how the video is doing, and stops when it failed", async () => {
    const unsure = linkedIn({ statuses: [403] })
    await postToLinkedIn(member, 'Watch this.', unsure.fake, () => NOW, video, noWait)
    expect(unsure.calls.at(-1)!.url).toBe('https://api.linkedin.com/v2/ugcPosts')
    const failed = linkedIn({ statuses: ['PROCESSING', 'PROCESSING_FAILED'] })
    await expect(postToLinkedIn(member, 'Watch this.', failed.fake, () => NOW, video, noWait)).rejects.toThrow(/couldn't process that video/)
    expect(failed.calls.some((c) => c.url.endsWith('/ugcPosts'))).toBe(false)
  })

  it("never posts the words alone when the file didn't go up", async () => {
    const refused = linkedIn({ registerStatus: 403 })
    await expect(postToLinkedIn(member, 'Hello', refused.fake, () => NOW, picture, noWait)).rejects.toThrow(/"Share on LinkedIn"/)
    expect(refused.calls).toHaveLength(1)
    const tooBig = linkedIn({ uploadStatus: 413 })
    await expect(postToLinkedIn(member, 'Hello', tooBig.fake, () => NOW, picture, noWait)).rejects.toThrow(/wouldn't take the picture \(413\)/)
    expect(tooBig.calls.some((c) => c.url.endsWith('/ugcPosts'))).toBe(false)
    const signedOut = linkedIn({ uploadStatus: 401 })
    await expect(postToLinkedIn(member, 'Hello', signedOut.fake, () => NOW, picture, noWait)).rejects.toThrow(LINKEDIN_EXPIRED)
  })

  it('only ever sends the sign-in and the file to LinkedIn itself', async () => {
    for (const uploadUrl of ['https://uploads.example.com/steal', 'http://api.linkedin.com/mediaUpload/x', 'https://linkedin.com.example.org/x', 'not a link']) {
      const { fake, calls } = linkedIn({ uploadUrl })
      await expect(postToLinkedIn(member, 'Hello', fake, () => NOW, picture, noWait), uploadUrl).rejects.toThrow(/didn't say where to send the picture/)
      expect(calls, uploadUrl).toHaveLength(1)
    }
  })
})

const pageAccount: FacebookAccount = {
  clientId: '1234567890123456',
  clientSecret: 'shh',
  pages: [{ id: '222', name: 'Corner Café', accessToken: 'page-token-222' }],
  pageId: '222'
}

describe('posting to a Facebook Page with a picture', () => {
  const picture = { name: 'Our loaf.jpg', mime: 'image/jpeg', data: JPEG }

  function facebook(reply: { status: number; body: unknown } = { status: 200, body: { id: '9001', post_id: '222_9002' } }) {
    const calls: { method: string; url: string; body: unknown; headers: unknown }[] = []
    const fake = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ method: init?.method ?? 'GET', url: String(input), body: init?.body, headers: init?.headers })
      return new Response(JSON.stringify(reply.body), { status: reply.status })
    }) as typeof fetch
    return { fake, calls }
  }

  it('uploads the picture as a photo post with the words as its caption', async () => {
    const { fake, calls } = facebook()
    const link = await postToFacebookPage(pageAccount, '  Fresh loaves at 8.\n', fake, picture)
    expect(link).toBe('https://www.facebook.com/222_9002')
    expect(calls).toHaveLength(1)
    expect(calls[0].method).toBe('POST')
    expect(calls[0].url).toBe('https://graph.facebook.com/v27.0/222/photos')
    // fetch writes the form's own Content-Type, boundary included.
    expect(calls[0].headers).toBeUndefined()
    const form = calls[0].body as FormData
    expect(form.get('caption')).toBe('Fresh loaves at 8.')
    expect(form.get('access_token')).toBe('page-token-222')
    const file = form.get('source') as File
    expect(file.name).toBe('Our loaf.jpg')
    expect(file.type).toBe('image/jpeg')
    expect(Buffer.from(await file.arrayBuffer()).equals(JPEG)).toBe(true)
  })

  it('explains a picture Facebook could not read', async () => {
    const bad = facebook({ status: 400, body: { error: { code: 324, message: '(#324) Missing or invalid image file' } } })
    await expect(postToFacebookPage(pageAccount, 'Hello', bad.fake, picture)).rejects.toThrow(/couldn't read that picture/)
  })

  it('still needs words, and still posts words alone the old way', async () => {
    const { fake, calls } = facebook({ status: 200, body: { id: '222_77' } })
    await expect(postToFacebookPage(pageAccount, '  ', fake, picture)).rejects.toThrow("There's nothing to post.")
    expect(calls).toHaveLength(0)
    expect(await postToFacebookPage(pageAccount, 'Hello', fake)).toBe('https://www.facebook.com/222_77')
    expect(calls[0].url).toBe('https://graph.facebook.com/v27.0/222/feed')
  })
})
