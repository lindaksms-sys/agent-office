import { useEffect, useRef, useState } from 'react'
import {
  clock,
  DEFAULT_SPED_LENGTH,
  MUSIC,
  RECORD_SHAPES,
  SHAPES,
  SPED_LENGTHS,
  spedUpMakesSense,
  type MusicChoice,
  type MusicId,
  type RecordShape
} from '@shared/recording'
import { cancelRecording, makeSpedUp, startRecording, stopRecording, useRecorder } from '../recorder'

/** The Record button that sits with the team along the top of the office. Hidden while recording. */
export function RecordButton() {
  const phase = useRecorder((s) => s.phase)
  const set = useRecorder((s) => s.set)
  if (phase !== 'idle' && phase !== 'choosing') return null
  return (
    <button className="roster-chip record-chip" onClick={() => set({ phase: 'choosing', error: null })} title="Record a video of your team at work">
      <span className="rec-dot" /> Record
    </button>
  )
}

function ShapeIcon({ shape }: { shape: RecordShape }) {
  const { width, height } = SHAPES[shape]
  const k = 34 / Math.max(width, height)
  return <span className="shape-icon" style={{ width: width * k, height: height * k }} />
}

/** Picks the shape, then starts. */
function ShapePicker() {
  const shape = useRecorder((s) => s.shape)
  const set = useRecorder((s) => s.set)
  const [pick, setPick] = useState<RecordShape>(shape)
  return (
    <div className="rec-backdrop">
      <div className="rec-dialog">
        <h2>Record your team at work</h2>
        <p className="muted">
          The app films its own window: the office, the side panel and whatever you click on. Nothing else on your screen
          is recorded. Short labels saying what each agent is doing are added by themselves.
        </p>
        <div className="shape-row">
          {RECORD_SHAPES.map((s) => (
            <button key={s} className={`shape-card ${pick === s ? 'active' : ''}`} onClick={() => setPick(s)}>
              <ShapeIcon shape={s} />
              <strong>{SHAPES[s].label}</strong>
              <span className="muted small">{SHAPES[s].hint}</span>
            </button>
          ))}
        </div>
        <p className="muted small">
          Tip: start a few tasks first, then switch tabs and open Approvals while it records. Keep the app open on screen
          (it's fine behind other windows, just not minimised). You pick music and a sped-up version when you stop.
        </p>
        <div className="row-end">
          <button className="ghost" onClick={() => set({ phase: 'idle' })}>Cancel</button>
          <button onClick={() => void startRecording(pick)}>
            <span className="rec-dot" /> Start recording
          </button>
        </div>
      </div>
    </div>
  )
}

/** The bar across the top while recording. It's outside the filmed part of the window. */
function RecordingBar() {
  const phase = useRecorder((s) => s.phase)
  const elapsed = useRecorder((s) => s.elapsed)
  const shape = useRecorder((s) => s.shape)
  return (
    <div className="rec-bar">
      <span className="rec-dot live" />
      <strong>{phase === 'starting' ? 'Starting…' : phase === 'stopping' ? 'Finishing…' : `Recording ${clock(elapsed)}`}</strong>
      <span className="muted">
        {SHAPES[shape].label} · use the app as normal: this bar isn't in the video
      </span>
      <span className="grow" />
      <button className="ghost" onClick={() => void cancelRecording()} disabled={phase !== 'recording'}>
        Throw away
      </button>
      <button onClick={() => void stopRecording()} disabled={phase !== 'recording'}>
        Stop
      </button>
    </div>
  )
}

type Job = { which: 'full' | 'sped'; share: number; file?: string; error?: string }

/** After stopping: pick music and versions, make the MP4s, show where they went. */
function FinishDialog() {
  const finished = useRecorder((s) => s.finished)
  const set = useRecorder((s) => s.set)
  const [music, setMusic] = useState<MusicChoice>({ kind: 'track', file: 'bright-start' })
  const [ownName, setOwnName] = useState<string | null>(null)
  const [full, setFull] = useState(true)
  const spedOk = finished ? finished.canSpeedUp && spedUpMakesSense(finished.ms, 30) : false
  const [sped, setSped] = useState(spedOk)
  const [spedLength, setSpedLength] = useState<number>(DEFAULT_SPED_LENGTH)
  const [jobs, setJobs] = useState<Job[]>([])
  const [busy, setBusy] = useState(false)
  const [playing, setPlaying] = useState<MusicId | null>(null)
  const audio = useRef<HTMLAudioElement | null>(null)

  useEffect(() => {
    if (!finished) return
    return window.office.onVideoProgress((id, which, share) => {
      if (id !== finished.id) return
      // The sped-up video's labels are the first fifth of its work, so ffmpeg's part fills the rest.
      const shown = which === 'sped' ? 0.2 + share * 0.8 : share
      setJobs((js) => js.map((j) => (j.which === which && !j.file ? { ...j, share: shown } : j)))
    })
  }, [finished])

  useEffect(() => () => audio.current?.pause(), [])

  if (!finished) return null
  const done = jobs.length > 0 && !busy

  async function play(id: MusicId) {
    audio.current?.pause()
    if (playing === id) return setPlaying(null)
    const src = await window.office.musicPreview(id)
    if (!src) return
    audio.current = new Audio(src)
    audio.current.volume = 0.7
    audio.current.onended = () => setPlaying(null)
    void audio.current.play()
    setPlaying(id)
  }

  async function pickOwn() {
    if (!finished) return
    const name = await window.office.pickOwnMusic(finished.id)
    if (name) {
      setOwnName(name)
      setMusic({ kind: 'own' })
    }
  }

  async function make() {
    if (!finished) return
    audio.current?.pause()
    setPlaying(null)
    const list: Job[] = [...(full ? [{ which: 'full' as const, share: 0 }] : []), ...(sped && spedOk ? [{ which: 'sped' as const, share: 0 }] : [])]
    setJobs(list)
    setBusy(true)
    const update = (which: Job['which'], patch: Partial<Job>) => setJobs((js) => js.map((j) => (j.which === which ? { ...j, ...patch } : j)))
    for (const j of list) {
      try {
        const file =
          j.which === 'full'
            ? await window.office.makeFullVideo(finished.id, music)
            : await makeSpedUp(finished, music, Math.min(spedLength, Math.floor(finished.ms / 1000 / 1.5)), (share) => update('sped', { share }))
        update(j.which, { file, share: 1 })
      } catch (err) {
        update(j.which, { error: err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(err) })
      }
    }
    setBusy(false)
  }

  function close() {
    audio.current?.pause()
    if (finished) void window.office.recordDiscard(finished.id)
    set({ phase: 'idle', finished: null, elapsed: 0 })
  }

  return (
    <div className="rec-backdrop">
      <div className="rec-dialog wide">
        <h2>Your recording is ready ({clock(finished.ms)})</h2>
        {!jobs.length && (
          <>
            <h3>Music</h3>
            <div className="music-list">
              {MUSIC.map((m) => (
                <label key={m.id} className={`music-row ${music.kind === 'track' && music.file === m.id ? 'active' : ''}`}>
                  <input type="radio" name="music" checked={music.kind === 'track' && music.file === m.id} onChange={() => setMusic({ kind: 'track', file: m.id })} />
                  <span>
                    <strong>{m.title}</strong> <span className="muted small">{m.mood}</span>
                  </span>
                  <span className="grow" />
                  <button className="ghost" type="button" onClick={(e) => (e.preventDefault(), void play(m.id))}>
                    {playing === m.id ? 'Stop' : 'Play'}
                  </button>
                </label>
              ))}
              <label className={`music-row ${music.kind === 'own' ? 'active' : ''}`}>
                <input type="radio" name="music" checked={music.kind === 'own'} onChange={() => (ownName ? setMusic({ kind: 'own' }) : void pickOwn())} />
                <span>
                  <strong>Your own music</strong> <span className="muted small">{ownName ?? 'An MP3, M4A or WAV file. Make sure you may use it.'}</span>
                </span>
                <span className="grow" />
                <button className="ghost" type="button" onClick={(e) => (e.preventDefault(), void pickOwn())}>
                  {ownName ? 'Change' : 'Choose…'}
                </button>
              </label>
              <label className={`music-row ${music.kind === 'none' ? 'active' : ''}`}>
                <input type="radio" name="music" checked={music.kind === 'none'} onChange={() => setMusic({ kind: 'none' })} />
                <span>
                  <strong>No music</strong>
                </span>
              </label>
            </div>
            <p className="muted small">The music that comes with the app was made for it and is free to use anywhere, including on paid posts. No credit needed.</p>

            <h3>Versions</h3>
            <label className="check-row">
              <input type="checkbox" checked={full} onChange={(e) => setFull(e.target.checked)} />
              Full length ({clock(finished.ms)})
            </label>
            <label className={`check-row ${spedOk ? '' : 'muted'}`}>
              <input type="checkbox" checked={sped && spedOk} disabled={!spedOk} onChange={(e) => setSped(e.target.checked)} />
              Sped up to
              <select value={spedLength} disabled={!spedOk} onChange={(e) => setSpedLength(Number(e.target.value))}>
                {SPED_LENGTHS.map((n) => (
                  <option key={n} value={n}>
                    {n} seconds
                  </option>
                ))}
              </select>
              {!spedOk && <span className="small">Record for more than 45 seconds to get one.</span>}
            </label>
          </>
        )}

        {jobs.length > 0 && (
          <div className="jobs">
            {jobs.map((j) => (
              <div key={j.which} className="job">
                <strong>{j.which === 'full' ? 'Full length' : 'Sped up'}</strong>
                {j.error ? (
                  <span className="bad small">{j.error}</span>
                ) : j.file ? (
                  <>
                    <span className="ok small">Saved</span>
                    <button className="ghost" onClick={() => void window.office.showVideo(j.file!)}>Show in folder</button>
                  </>
                ) : (
                  <span className="progress">
                    <span style={{ width: `${Math.round(j.share * 100)}%` }} />
                  </span>
                )}
              </div>
            ))}
            {done && jobs.some((j) => j.file) && (
              <p className="muted small">Saved in your Videos folder, under Agent Office. They're MP4 files that LinkedIn and TikTok take as they are.</p>
            )}
          </div>
        )}

        <div className="row-end">
          {!jobs.length ? (
            <>
              <button className="ghost" onClick={close} title="Deletes this recording">
                Throw it away
              </button>
              <button disabled={!full && !(sped && spedOk)} onClick={() => void make()}>
                Make my videos
              </button>
            </>
          ) : (
            <>
              {done && jobs.some((j) => j.error) && <button className="ghost" onClick={() => setJobs([])}>Back</button>}
              <button disabled={busy} onClick={close}>
                {busy ? 'Making your videos…' : 'Done'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

/** Everything about recording that sits over the app. */
export function RecorderLayer() {
  const phase = useRecorder((s) => s.phase)
  const error = useRecorder((s) => s.error)
  const set = useRecorder((s) => s.set)
  return (
    <>
      {(phase === 'starting' || phase === 'recording' || phase === 'stopping') && <RecordingBar />}
      {phase === 'choosing' && <ShapePicker />}
      {phase === 'finishing' && <FinishDialog />}
      {error && phase === 'idle' && (
        <div className="rec-error">
          <span>The recording didn't work: {error}</span>
          <button className="ghost" onClick={() => set({ error: null })}>OK</button>
        </div>
      )}
    </>
  )
}

/** True while the recording bar is up, so the app makes room for it. */
export function useRecordingBar(): boolean {
  const phase = useRecorder((s) => s.phase)
  return phase === 'starting' || phase === 'recording' || phase === 'stopping'
}
