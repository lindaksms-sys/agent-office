import type { Task } from './types'

/** A blog post an agent wrote, split into the parts a website's blog needs. */
export interface BlogDraft {
  title: string
  /** The shorter title search engines show. */
  seoTitle: string
  /** The one or two lines search engines show under the title. */
  description: string
  /** The last part of the post's web address, e.g. "how-we-cut-no-shows". */
  slug: string
  /** The post itself, in Markdown, without the title. */
  body: string
}

export const BLOG_LIMITS = { title: 70, seoTitle: 60, description: 155, slug: 60, notes: 6000 } as const

/** Cuts text to fit, at the end of a word where it can. */
export function clip(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  if (clean.length <= max) return clean
  const cut = clean.slice(0, max + 1)
  const space = cut.lastIndexOf(' ')
  return (space > max * 0.6 ? cut.slice(0, space) : clean.slice(0, max)).replace(/[\s,;:.-]+$/, '')
}

/** Lower case words joined by hyphens, safe to use in a web address. */
export function slugify(text: string, max: number = BLOG_LIMITS.slug): string {
  const slug = text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  if (slug.length <= max) return slug
  const cut = slug.slice(0, max + 1)
  const hyphen = cut.lastIndexOf('-')
  return (hyphen > max * 0.6 ? cut.slice(0, hyphen) : slug.slice(0, max)).replace(/-+$/, '')
}

/** The first real paragraph of a Markdown post as plain words. */
function firstParagraph(body: string): string {
  for (const block of body.split(/\n\s*\n/)) {
    const text = block.trim()
    if (!text || /^(#{1,6}\s|!\[|[-*+]\s|\d+\.\s|>|```|\|)/.test(text)) continue
    return text
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/[*_`]+/g, '')
  }
  return ''
}

const HEADER = /^(title|seo title|description|slug):[ \t]*(.*)$/i

/**
 * Agents write a blog post as Markdown with the title on the first line as a "# " heading. Straight after it
 * they may add "Description:", "SEO title:" and "Slug:" lines. Whatever's missing is worked out from the post,
 * and everything is cut to the lengths a blog usually allows, so what the user sees is what goes out.
 */
export function parseBlogDraft(content: string, fallbackTitle: string): BlogDraft {
  const lines = content.replace(/\r\n/g, '\n').trim().split('\n')
  const given: Record<string, string> = {}
  let heading = ''
  let at = 0
  for (; at < lines.length; at++) {
    const line = lines[at].trim()
    if (!line) continue
    const header = HEADER.exec(line)
    const h1 = /^#\s+(.+?)\s*#*$/.exec(line)
    if (header) given[header[1].toLowerCase()] = header[2].trim()
    else if (h1 && !heading) heading = h1[1].replace(/[*_`]+/g, '').trim()
    else break
  }
  const body = lines.slice(at).join('\n').trim()
  const title = clip(given.title || heading || fallbackTitle || 'Untitled post', BLOG_LIMITS.title)
  return {
    title,
    seoTitle: clip(given['seo title'] || title, BLOG_LIMITS.seoTitle),
    description: clip(given.description || firstParagraph(body) || title, BLOG_LIMITS.description),
    slug: slugify(given.slug || title) || 'post',
    body
  }
}

/**
 * What the user themselves wrote about a piece of work: the brief and anything they asked for afterwards.
 * It goes along with a blog post as its notes, so a site that checks a post's figures against what the
 * owner supplied has something to check them against. Nothing an agent wrote is included.
 */
export function blogNotes(task: Pick<Task, 'title' | 'brief' | 'followUps'> | undefined): string {
  if (!task) return ''
  const parts = [task.title, task.brief, ...task.followUps.map((f) => f.ask)].map((p) => p.trim()).filter(Boolean)
  return parts.join('\n\n').slice(0, BLOG_LIMITS.notes)
}
