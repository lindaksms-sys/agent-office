import { Fragment } from 'react'

const URL_RE = /(https?:\/\/[^\s)\]>]+)/g

/**
 * Lightweight renderer for agent output: keeps line breaks, bolds Markdown headings
 * and makes links clickable (they open in the user's browser). No HTML is injected.
 */
export function Output({ text }: { text: string }) {
  const lines = text.split('\n')
  return (
    <div className="md">
      {lines.map((line, i) => {
        const heading = /^(#{1,4})\s+(.*)$/.exec(line)
        if (heading) {
          return (
            <div key={i} className={`h h${heading[1].length}`}>
              {linkify(heading[2])}
            </div>
          )
        }
        return (
          <div key={i} className={line.trim() === '' ? 'gap' : undefined}>
            {linkify(line.replace(/\*\*(.+?)\*\*/g, '$1'))}
          </div>
        )
      })}
    </div>
  )
}

function linkify(s: string) {
  const parts = s.split(URL_RE)
  return parts.map((p, i) =>
    /^https?:\/\//.test(p) ? (
      <a key={i} href={p} target="_blank" rel="noreferrer">
        {p}
      </a>
    ) : (
      <Fragment key={i}>{p}</Fragment>
    )
  )
}
