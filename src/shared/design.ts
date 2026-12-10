/**
 * Pictures the agents design themselves. An agent can't take a photo or call an image service, but it
 * can draw: it writes the picture as an SVG, the app shows it on the approval and turns it into a PNG
 * when the post goes out.
 *
 * The SVG is text written by a model that may have been reading web pages, so it's treated as untrusted.
 * It's only ever shown as an image (where a browser runs no scripts and loads nothing from outside), and
 * on top of that anything that isn't a plain drawing is turned away here before it's kept.
 */

/** The most an agent's picture can be, in characters. A text card is a few thousand. */
export const DESIGN_LIMIT = 60_000

/** How wide the finished PNG is, in pixels. Its height follows the picture's own shape. */
export const DESIGN_WIDTH = 1200

/** The shapes social feeds show without cropping: from 4:5 portrait to 1.91:1 landscape. */
const TALLEST = 4 / 5
const WIDEST = 1.91

export interface Design {
  /** The SVG, tidied so it draws at a known size. */
  svg: string
  width: number
  height: number
}

/** Things a drawing never needs, each with why it's turned away in words the agent can act on. */
const NOT_ALLOWED: [RegExp, string][] = [
  [/<!DOCTYPE|<!ENTITY/i, 'Leave out the DOCTYPE.'],
  [/<\s*script/i, 'Scripts are not allowed.'],
  [/<\s*foreignObject/i, 'foreignObject is not allowed. Use <text> for words.'],
  [/<\s*(iframe|embed|object|audio|video|canvas)\b/i, 'Only drawing elements are allowed.'],
  [/<\s*(image|feImage)\b/i, 'Embedded images are not allowed. Draw with shapes, paths, gradients and text.'],
  [/\son[a-z]+\s*=/i, 'Event attributes such as onclick are not allowed.'],
  [/javascript\s*:/i, 'javascript: addresses are not allowed.'],
  [/@import/i, '@import is not allowed.'],
  [/href\s*=\s*(?:"(?!#)|'(?!#)|(?!["'#]))/i, "Links and outside files are not allowed. An href can only point at something in the picture, like '#shade'."],
  [/url\(\s*(?!["']?#)/i, "url() can only point at something in the picture, like url(#shade)."]
]

/**
 * Checks a picture an agent drew. Returns it ready to show, or a sentence saying what to fix.
 */
export function cleanDesign(raw: string): Design | string {
  let svg = raw.trim().replace(/^<\?xml[^>]*\?>\s*/i, '')
  if (!svg) return 'The picture is empty.'
  if (svg.length > DESIGN_LIMIT) return `The picture is too big (${svg.length} characters). Keep it under ${DESIGN_LIMIT} by simplifying the drawing.`
  const root = /^<svg\b[^>]*>/i.exec(svg)?.[0]
  if (!root || !/<\/svg>\s*$/i.test(svg)) return 'The picture must be one complete SVG document, from <svg ...> to </svg>, with nothing before or after it.'
  for (const [pattern, why] of NOT_ALLOWED) {
    if (pattern.test(svg)) return why
  }
  const box = /\bviewBox\s*=\s*["']\s*(-?[\d.]+)[\s,]+(-?[\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)\s*["']/i.exec(root)
  if (!box) return 'Give the <svg> element a viewBox, e.g. viewBox="0 0 1200 1200".'
  const wide = Number(box[3])
  const tall = Number(box[4])
  if (!(wide > 0) || !(tall > 0)) return 'The viewBox needs a width and height above zero.'
  const shape = wide / tall
  if (shape < TALLEST - 0.01 || shape > WIDEST + 0.01) {
    return 'That shape would be cropped in a feed. Use a square (viewBox="0 0 1200 1200"), a 4:5 portrait (0 0 1080 1350) or a landscape no wider than 1.91:1 (0 0 1200 628).'
  }
  const width = DESIGN_WIDTH
  const height = Math.round(DESIGN_WIDTH / shape)
  // Give the picture a fixed size and the SVG namespace, without which a browser won't draw it as an image.
  let tidied = root.replace(/\s(?:width|height)\s*=\s*(?:"[^"]*"|'[^']*')/gi, '')
  if (!/\sxmlns\s*=/.test(tidied)) tidied = tidied.replace(/^<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"')
  tidied = tidied.replace(/^<svg/i, `<svg width="${width}" height="${height}"`)
  svg = tidied + svg.slice(root.length)
  return { svg, width, height }
}

/** The size the finished PNG will be for a picture that has already been through cleanDesign. */
export function designSize(svg: string): { width: number; height: number } {
  const root = /^<svg\b[^>]*>/i.exec(svg)?.[0] ?? ''
  const width = Number(/\swidth="(\d+)"/.exec(root)?.[1])
  const height = Number(/\sheight="(\d+)"/.exec(root)?.[1])
  return width > 0 && height > 0 ? { width, height } : { width: DESIGN_WIDTH, height: DESIGN_WIDTH }
}

/** The picture as an address an <img> can show. */
export function designAddress(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

/** What the agent is told about drawing a picture. */
export const DESIGN_BRIEF = `You can design the picture that goes with a post. You can't take photos or generate images, but you can draw:
write the picture as one complete SVG document and pass it as the "picture" of request_approval. The user sees it on the
approval, and it's posted with the words as a PNG. Design one for every LinkedIn, Facebook and Instagram post unless the
user says they don't want pictures or will add their own. Pass an empty string for no picture.
How to draw one that looks professional:
- Start with <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 1200"> for a square, which suits every platform.
  Use viewBox="0 0 1200 628" for a wide LinkedIn or Facebook picture, or "0 0 1080 1350" for a tall Instagram one.
- Draw only with shapes, paths, gradients and text. No photos, no <image>, no links, no scripts, no foreignObject and
  nothing loaded from outside the file.
- One idea per picture: a short headline of up to about ten words taken from the post, at most one supporting line, and
  simple shapes or a simple illustration that fits the subject. Don't put the whole post on it.
- SVG text doesn't wrap. Break lines yourself, one <text> or <tspan> per line. A character is roughly 0.6 of the font size
  wide, so at font-size 72 keep a line under about 24 characters on a 1200 wide picture. Leave at least 90 units clear at
  every edge. Headline font-size 64 or more, nothing smaller than 32.
- Fonts: font-family="Segoe UI, Helvetica Neue, Arial, sans-serif" or "Georgia, Times New Roman, serif". Nothing else is installed.
- Strong contrast between words and background. Two or three colours. If the user has told you their brand colours or
  name, use them. Otherwise pick a calm palette that suits the subject.
- No logos, no real people's faces, no other companies' brand marks, and no numbers or claims that aren't in the post.
Say in your written answer what the picture shows, in a line.`
