"""Makes the music tracks that come with Agent Office's video recorder.

Every sound is synthesised here from sine waves and noise, so the tracks are our own work and are given away
under CC0 (see resources/music/LICENCE.md). Run with: python3 scripts/make-music.py  (needs numpy and ffmpeg)
It writes resources/music/*.m4a. The same seed always gives the same tracks.
"""
import os
import subprocess
import sys

import numpy as np

SR = 44100
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'resources', 'music')
rng = np.random.default_rng(7)

NOTE = {'C': 0, 'C#': 1, 'Db': 1, 'D': 2, 'D#': 3, 'Eb': 3, 'E': 4, 'F': 5, 'F#': 6, 'Gb': 6, 'G': 7, 'G#': 8, 'Ab': 8, 'A': 9, 'A#': 10, 'Bb': 10, 'B': 11}


def hz(midi):
    return 440.0 * 2 ** ((midi - 69) / 12)


def midi(name, octave):
    return 12 * (octave + 1) + NOTE[name]


class Track:
    def __init__(self, bpm, bars):
        self.bpm = bpm
        self.beat = 60.0 / bpm
        self.n = int(round(bars * 4 * self.beat * SR))
        self.buses = {}

    def at(self, bar, beat=0.0):
        return (bar * 4 + beat) * self.beat

    def add(self, bus, start, sig):
        buf = self.buses.setdefault(bus, np.zeros((2, self.n)))
        i = int(round(start * SR)) % self.n
        L = sig.shape[-1]
        if sig.ndim == 1:
            sig = np.vstack([sig, sig])
        # Wrap round the end so the track loops without a click.
        first = min(L, self.n - i)
        buf[:, i:i + first] += sig[:, :first]
        rest = L - first
        while rest > 0:
            take = min(rest, self.n)
            buf[:, :take] += sig[:, first:first + take]
            first += take
            rest -= take


def t_axis(dur):
    return np.arange(int(dur * SR)) / SR


def env_adsr(dur, a, d, s, r, total=None):
    total = total if total is not None else dur + r
    t = t_axis(total)
    e = np.where(t < a, t / max(a, 1e-4), np.where(t < a + d, 1 - (1 - s) * (t - a) / max(d, 1e-4), s))
    rel = t > dur
    e = np.where(rel, e * np.exp(-(t - dur) / max(r / 4, 1e-4)), e)
    return e


def additive(f, t, harmonics, amp_fn, detune=0.0, phase=None):
    out = np.zeros_like(t)
    for k in range(1, harmonics + 1):
        fk = f * k * (1 + detune)
        if fk > SR / 2 - 1000:
            break
        ph = rng.uniform(0, 2 * np.pi) if phase is None else phase
        out += amp_fn(k, t) * np.sin(2 * np.pi * fk * t + ph)
    return out


def fft_filter(x, lo=None, hi=None, slope=2):
    """Gentle band filter in the frequency domain (whole signal at once)."""
    X = np.fft.rfft(x, axis=-1)
    f = np.fft.rfftfreq(x.shape[-1], 1 / SR)
    g = np.ones_like(f)
    if hi:
        g *= 1 / np.sqrt(1 + (f / hi) ** (2 * slope))
    if lo:
        g *= 1 / np.sqrt(1 + (lo / np.maximum(f, 1e-3)) ** (2 * slope))
    return np.fft.irfft(X * g, n=x.shape[-1], axis=-1)


# ---- instruments -----------------------------------------------------------------------------------------

def kick(punch=1.0, length=0.45):
    t = t_axis(length)
    f = 45 + 110 * np.exp(-t * 28) * punch
    ph = 2 * np.pi * np.cumsum(f) / SR
    body = np.sin(ph) * np.exp(-t * 7)
    click = rng.standard_normal(len(t)) * np.exp(-t * 300) * 0.25
    return (body + fft_filter(click, lo=1500)) * 0.9


def snare(length=0.3, tone=185):
    t = t_axis(length)
    noise = fft_filter(rng.standard_normal(len(t)), lo=1200, hi=9000) * np.exp(-t * 18)
    body = np.sin(2 * np.pi * tone * t) * np.exp(-t * 30)
    return (noise * 0.55 + body * 0.45)


def clap():
    t = t_axis(0.35)
    n = fft_filter(rng.standard_normal(len(t)), lo=900, hi=6000)
    e = np.zeros_like(t)
    for d in (0, 0.011, 0.022):
        e += np.where(t >= d, np.exp(-(t - d) * 120), 0)
    e += np.where(t >= 0.03, np.exp(-(t - 0.03) * 16), 0) * 0.8
    return n * e * 0.5


def hat(open_=False, amp=1.0):
    length = 0.35 if open_ else 0.06
    t = t_axis(length)
    n = fft_filter(rng.standard_normal(len(t)), lo=7000, hi=15000)
    return n * np.exp(-t * (9 if open_ else 70)) * 0.35 * amp


def shaker(amp=1.0):
    t = t_axis(0.09)
    n = fft_filter(rng.standard_normal(len(t)), lo=5000, hi=11000)
    e = np.minimum(t / 0.02, 1) * np.exp(-t * 40)
    return n * e * 0.25 * amp


def pluck(m, dur, bright=1.0, amp=0.3):
    f = hz(m)
    t = t_axis(dur + 0.4)
    sig = additive(f, t, 24, lambda k, t: (1 / k) * np.exp(-t * (3 + 1.8 * k / bright)), phase=0)
    return sig * amp * np.minimum(t / 0.003, 1)


def rhodes(m, dur, amp=0.25):
    f = hz(m)
    t = t_axis(dur + 0.8)
    sig = np.sin(2 * np.pi * f * t + 0.9 * np.exp(-t * 3) * np.sin(2 * np.pi * f * t)) * np.exp(-t * 0.9)
    sig += 0.25 * np.sin(2 * np.pi * 2 * f * t) * np.exp(-t * 2.5)
    sig += 0.08 * np.sin(2 * np.pi * 7 * f * t) * np.exp(-t * 14)
    e = env_adsr(dur, 0.004, 0.2, 0.85, 0.6, total=dur + 0.8)
    trem = 1 + 0.12 * np.sin(2 * np.pi * 4.5 * t)
    return sig * e * trem * amp


def pad(m, dur, amp=0.12, harmonics=14, attack=0.5, release=1.0):
    f = hz(m)
    t = t_axis(dur + release)
    sig = np.zeros_like(t)
    for det in (-0.004, 0.0, 0.0045):
        sig += additive(f, t, harmonics, lambda k, t: (1 / k) * (0.85 ** k), detune=det)
    e = env_adsr(dur, attack, 0.3, 0.9, release, total=dur + release)
    return sig * e * amp / 3


def bass(m, dur, amp=0.35, harmonics=6, decay=2.5):
    f = hz(m)
    t = t_axis(dur + 0.08)
    sig = additive(f, t, harmonics, lambda k, t: (1 / k ** 1.4) * np.exp(-t * decay * (k - 1) * 0.6), phase=0)
    e = env_adsr(dur, 0.005, 0.1, 0.8, 0.06, total=dur + 0.08)
    return sig * e * amp


def bell(m, dur, amp=0.12):
    f = hz(m)
    t = t_axis(dur + 1.2)
    sig = np.sin(2 * np.pi * f * t + 1.2 * np.exp(-t * 2) * np.sin(2 * np.pi * f * 3.5 * t))
    return sig * np.exp(-t * 2.2) * amp * np.minimum(t / 0.002, 1)


# ---- mixing ----------------------------------------------------------------------------------------------

def reverb(x, seconds=1.8, wet=0.25, tone=6000):
    n = x.shape[-1]
    L = int(seconds * SR)
    t = np.arange(L) / SR
    out = np.zeros_like(x)
    for ch in range(2):
        ir = rng.standard_normal(L) * np.exp(-t * 6.9 / seconds)
        ir = fft_filter(ir, lo=200, hi=tone)
        ir /= np.sqrt(np.sum(ir ** 2))
        irp = np.zeros(n)
        irp[:min(L, n)] = ir[:min(L, n)]
        # Circular, so the tail of the last bar rings into the first and the loop is seamless.
        out[ch] = np.fft.irfft(np.fft.rfft(x[ch]) * np.fft.rfft(irp), n=n)
    return x + out * wet


def delay(x, seconds, feedback=0.35, wet=0.25):
    d = int(seconds * SR)
    out = np.zeros_like(x)
    tap = x.copy()
    for i in range(6):
        tap = np.roll(tap, d, axis=-1) * feedback if i else np.roll(tap, d, axis=-1)
        # Ping-pong: alternate sides.
        out[i % 2] += tap[i % 2] if i % 2 == 0 else tap[1]
    return x + fft_filter(out, lo=300, hi=5000) * wet


def pump(tr, beats=1.0, depth=0.6, offset=0.0):
    t = np.arange(tr.n) / SR
    ph = ((t / tr.beat - offset) % beats) * tr.beat
    return 1 - depth * np.exp(-ph * 9)


def pan(sig, p):
    l, r = np.cos((p + 1) * np.pi / 4), np.sin((p + 1) * np.pi / 4)
    return np.vstack([sig * l, sig * r])


def master(tr, levels, post=None):
    mix = np.zeros((2, tr.n))
    for bus, buf in tr.buses.items():
        mix += buf * levels.get(bus, 1.0)
    if post:
        mix = post(mix)
    mix = fft_filter(mix, lo=28)
    mix = np.tanh(mix * 1.15) / np.tanh(1.15)
    # Fit the loudness to about where social apps play music.
    rms = np.sqrt(np.mean(mix ** 2))
    mix *= 0.16 / rms
    peak = np.max(np.abs(mix))
    if peak > 0.95:
        mix = np.tanh(mix / peak * 1.4) / np.tanh(1.4) * 0.95
    return mix


def write(name, mix, title):
    os.makedirs(OUT, exist_ok=True)
    pcm = (np.clip(mix.T, -1, 1) * 32767).astype('<i2').tobytes()
    path = os.path.join(OUT, f'{name}.m4a')
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-f', 's16le', '-ar', str(SR), '-ac', '2', '-i', '-',
                    '-c:a', 'aac', '-b:a', '128k', '-metadata', f'title={title}', '-metadata', 'artist=Agent Office',
                    '-metadata', 'copyright=CC0 1.0', path], input=pcm, check=True)
    print('wrote', path, f'{mix.shape[1] / SR:.1f}s')


# ---- the tracks ------------------------------------------------------------------------------------------

def chord_notes(root, kind, octave):
    shape = {'maj': [0, 4, 7], 'min': [0, 3, 7], 'maj7': [0, 4, 7, 11], 'min7': [0, 3, 7, 10], 'dom7': [0, 4, 7, 10],
             'sus2': [0, 2, 7], 'add9': [0, 4, 7, 14], 'min9': [0, 3, 7, 10, 14]}[kind]
    base = midi(root, octave)
    return [base + s for s in shape]


def bright_start():
    """Upbeat pop house, 118 BPM, F major."""
    tr = Track(118, 32)
    prog = [('F', 'add9'), ('C', 'maj'), ('D', 'min7'), ('Bb', 'maj7')]
    for bar in range(32):
        root, kind = prog[bar % 4]
        full = bar >= 8
        notes = chord_notes(root, kind, 4)
        # Kick on every beat, claps on 2 and 4, off-beat hats.
        for b in range(4):
            if full or b in (0, 2):
                tr.add('kick', tr.at(bar, b), kick())
            tr.add('hat', tr.at(bar, b + 0.5), pan(hat(amp=1.0), 0.2))
            if full:
                tr.add('hat', tr.at(bar, b + 0.25), pan(hat(amp=0.4), -0.3))
                tr.add('hat', tr.at(bar, b + 0.75), pan(hat(amp=0.4), -0.3))
        if full:
            tr.add('clap', tr.at(bar, 1), clap())
            tr.add('clap', tr.at(bar, 3), clap())
        # Plucky chord stabs on an off-beat pattern.
        for b in (0, 0.75, 1.5, 2.5, 3.25):
            for i, m in enumerate(notes):
                tr.add('stab', tr.at(bar, b), pan(pluck(m, 0.18, bright=1.4, amp=0.13), (-0.4, 0.0, 0.4, 0.2, -0.2)[i % 5]))
        # Bass on the off-beats.
        bm = midi(root, 2)
        for b in range(4):
            tr.add('bass', tr.at(bar, b + 0.5), bass(bm, tr.beat * 0.42, amp=0.42))
        tr.add('pad', tr.at(bar), pad(chord_notes(root, kind, 3)[0] + 12, tr.beat * 4, amp=0.10))
        # Arpeggio lead in the second half.
        if bar >= 16:
            arp = notes + [notes[1] + 12]
            for s in range(8):
                tr.add('lead', tr.at(bar, s * 0.5), pan(bell(arp[s % len(arp)] + 12, 0.25, amp=0.07), 0.3 if s % 2 else -0.3))
    sc = pump(tr, depth=0.55)

    def post(mix):
        return reverb(mix, 1.6, wet=0.18)
    for k in ('bass', 'pad', 'stab'):
        tr.buses[k] *= sc
    tr.buses['lead'] = delay(tr.buses['lead'], tr.beat * 0.75, wet=0.4)
    return master(tr, {'kick': 1.0, 'clap': 0.8, 'hat': 0.7, 'stab': 1.0, 'bass': 1.0, 'pad': 0.8, 'lead': 0.9}, post)


def lofi_desk():
    """Laid-back lo-fi beat, 82 BPM, swung, with electric piano."""
    tr = Track(82, 24)
    prog = [('D', 'min9'), ('G', 'dom7'), ('C', 'maj7'), ('A', 'min7')]
    swing = 0.08
    for bar in range(24):
        root, kind = prog[bar % 4]
        drums = bar >= 4
        for b in (0, 2.5) if drums else ():
            tr.add('kick', tr.at(bar, b), kick(punch=0.7, length=0.5) * 0.9)
        if bar % 2 and drums:
            tr.add('kick', tr.at(bar, 1.75), kick(punch=0.6) * 0.6)
        if drums:
            tr.add('snare', tr.at(bar, 1), snare(0.35, tone=170))
            tr.add('snare', tr.at(bar, 3), snare(0.35, tone=170))
        for s in range(8):
            off = swing if s % 2 else 0
            tr.add('hat', tr.at(bar, s * 0.5 + off), pan(hat(amp=0.8 if s % 2 == 0 else 0.45), 0.25))
        # Electric piano chords, a little strummed.
        for i, m in enumerate(chord_notes(root, kind, 3)):
            tr.add('keys', tr.at(bar, 0) + i * 0.018, pan(rhodes(m, tr.beat * 2.4, amp=0.11), -0.3 + i * 0.15))
            tr.add('keys', tr.at(bar, 2.5 + swing) + i * 0.015, pan(rhodes(m, tr.beat * 1.3, amp=0.07), -0.3 + i * 0.15))
        bm = midi(root, 2)
        tr.add('bass', tr.at(bar, 0), bass(bm, tr.beat * 1.6, amp=0.45, harmonics=3))
        tr.add('bass', tr.at(bar, 2.5 + swing), bass(bm + (7 if bar % 2 else 12), tr.beat * 1.2, amp=0.35, harmonics=3))
        # A few soft melody notes every other bar.
        if bar >= 8 and bar % 2 == 1:
            scale = [midi(n, 5) for n in ('D', 'F', 'G', 'A', 'C')]
            for j, b in enumerate((0.5, 1.5 + swing, 2, 3.5 + swing)):
                tr.add('mel', tr.at(bar, b), pan(bell(scale[(bar + j * 2) % 5], 0.4, amp=0.05), 0.35))
    # Vinyl crackle and hiss.
    hiss = fft_filter(rng.standard_normal((2, tr.n)), lo=2000, hi=9000) * 0.006
    crack = (rng.random((2, tr.n)) > 0.9997) * rng.standard_normal((2, tr.n)) * 0.25
    tr.buses['vinyl'] = hiss + fft_filter(crack, lo=1000, hi=7000)
    tr.buses['keys'] = fft_filter(tr.buses['keys'], hi=3500)
    tr.buses['hat'] = fft_filter(tr.buses['hat'], hi=8000)

    def post(mix):
        mix = reverb(mix, 2.2, wet=0.22, tone=4000)
        return fft_filter(mix, hi=9000)
    return master(tr, {'kick': 1.0, 'snare': 0.6, 'hat': 0.5, 'keys': 1.1, 'bass': 0.9, 'mel': 0.8, 'vinyl': 1.0}, post)


def deep_focus():
    """Calm, steady electronic, 100 BPM, A minor, for long working shots."""
    tr = Track(100, 32)
    prog = [('A', 'min'), ('F', 'maj7'), ('C', 'maj'), ('G', 'sus2')]
    for bar in range(32):
        root, kind = prog[(bar // 2) % 4]
        if bar % 2 == 0:
            tr.add('pad', tr.at(bar), pan(np.sum([pad(m, tr.beat * 8, amp=0.09, harmonics=10, attack=1.2, release=2)
                                                  for m in chord_notes(root, kind, 3)], axis=0), 0))
        groove = bar >= 4
        for b in range(4):
            if groove:
                tr.add('kick', tr.at(bar, b), kick(punch=0.6, length=0.35) * 0.75)
            tr.add('shaker', tr.at(bar, b + 0.5), pan(shaker(), 0.3))
            tr.add('shaker', tr.at(bar, b + 0.25), pan(shaker(amp=0.4), -0.3))
            tr.add('shaker', tr.at(bar, b + 0.75), pan(shaker(amp=0.4), -0.3))
        if bar >= 8:
            tr.add('snare', tr.at(bar, 3.5 if bar % 4 == 3 else 2), snare(0.25, tone=200) * 0.5)
        # A pulsing 16th note synth on the chord tones.
        notes = chord_notes(root, kind, 4)
        for s in range(16):
            m = notes[(s * 2 + bar) % len(notes)]
            tr.add('pulse', tr.at(bar, s * 0.25), pan(pluck(m, 0.12, bright=0.7, amp=0.06 if s % 4 else 0.09), 0.35 if s % 2 else -0.35))
        bm = midi(root, 2)
        for b in (0, 1.5, 2, 3):
            tr.add('bass', tr.at(bar, b), bass(bm, tr.beat * 0.45, amp=0.38, harmonics=4))
        if bar >= 16 and bar % 4 == 0:
            for j, m in enumerate((notes[2] + 12, notes[1] + 12, notes[0] + 12)):
                tr.add('lead', tr.at(bar, j * 1.5), pan(bell(m, 0.8, amp=0.08), 0))
    sc = pump(tr, depth=0.35)
    tr.buses['pad'] *= sc
    tr.buses['pulse'] = delay(fft_filter(tr.buses['pulse'], hi=4000), tr.beat * 0.75, wet=0.35)
    tr.buses['lead'] = delay(tr.buses['lead'], tr.beat * 1.5, feedback=0.4, wet=0.5)

    def post(mix):
        return reverb(mix, 2.6, wet=0.25, tone=5000)
    return master(tr, {'kick': 1.0, 'snare': 0.6, 'shaker': 0.6, 'pad': 1.0, 'pulse': 1.0, 'bass': 0.9, 'lead': 0.9}, post)


def momentum():
    """Driving and bright, 126 BPM, for sped-up clips."""
    tr = Track(126, 32)
    prog = [('E', 'min'), ('C', 'maj'), ('G', 'maj'), ('D', 'maj')]
    for bar in range(32):
        root, kind = prog[bar % 4]
        build = bar % 8 == 7
        for b in range(4):
            tr.add('kick', tr.at(bar, b), kick(punch=1.1))
            tr.add('hat', tr.at(bar, b + 0.5), pan(hat(open_=True, amp=0.7), 0.15))
        tr.add('clap', tr.at(bar, 1), clap())
        tr.add('clap', tr.at(bar, 3), clap())
        if build:
            for s in range(8):
                tr.add('snare', tr.at(bar, 2 + s * 0.25), snare(0.15) * (0.25 + 0.08 * s))
        bm = midi(root, 2)
        for s in range(16):
            if s % 4 == 0:
                continue
            tr.add('bass', tr.at(bar, s * 0.25), bass(bm + (12 if s % 8 == 6 else 0), tr.beat * 0.2, amp=0.36, harmonics=10, decay=6))
        notes = chord_notes(root, kind, 4)
        tr.add('pad', tr.at(bar), np.sum([pan(pad(m, tr.beat * 4, amp=0.08, harmonics=18, attack=0.05, release=0.3), (-0.5, 0, 0.5)[i])
                                          for i, m in enumerate(notes)], axis=0))
        if bar >= 16:
            hook = [notes[2] + 12, notes[1] + 12, notes[2] + 12, notes[0] + 24, notes[2] + 12, notes[1] + 12]
            for j, b in enumerate((0, 0.75, 1.5, 2, 2.75, 3.5)):
                tr.add('lead', tr.at(bar, b), pan(pluck(hook[j], 0.25, bright=2.0, amp=0.1), 0))
    sc = pump(tr, depth=0.7)
    for k in ('bass', 'pad'):
        tr.buses[k] *= sc
    tr.buses['lead'] = delay(tr.buses['lead'], tr.beat * 0.75, wet=0.35)

    def post(mix):
        return reverb(mix, 1.4, wet=0.15)
    return master(tr, {'kick': 1.0, 'clap': 0.8, 'hat': 0.5, 'snare': 0.6, 'bass': 1.0, 'pad': 0.9, 'lead': 0.9}, post)


TRACKS = [
    ('bright-start', 'Bright Start', bright_start),
    ('lofi-desk', 'Lo-fi Desk', lofi_desk),
    ('deep-focus', 'Deep Focus', deep_focus),
    ('momentum', 'Momentum', momentum),
]

if __name__ == '__main__':
    only = sys.argv[1:]
    for slug, title, make in TRACKS:
        if only and slug not in only:
            continue
        write(slug, make(), title)
