"""Renders voices.mp3, everything the page can play, from nothing but numpy: the instruments of the film's score and its room.

    python voices.py ../voices.mp3        (needs numpy, scipy, ffmpeg)

A click at 0.05 s tells sound.js how late the decoder is. Then, from 0.3 s, the pieces in the order of PADS, GLASS, FELT, LOW, ROOM, 0.1 s apart. sound.js holds the same table."""
import os, subprocess, sys
import numpy as np
from scipy import signal
from scipy.io import wavfile

SR = 48000
rng = np.random.default_rng(7)
hz = lambda m: 440 * 2 ** ((m - 69) / 12)  # noqa: E731
# sub, then red (left), green (centre), blue (right)
PADS = dict(D=(38, [45, 50], [54, 57], [64, 69]), Em=(40, [47, 52], [55, 59], [66, 62]), A=(45, [40, 45], [50, 52], [59, 64]), Bm=(47, [42, 47], [50, 57], [61, 66]),
            G=(43, [50, 43], [59, 54], [57, 62]), Bb=(46, [46, 53], [57, 60], [64, 65]), D5=(38, [45, 50], [57, 62], [64, 74]))
GLASS, FELT = [57, 62, 67, 72, 77, 82, 87], [57, 64, 71, 78, 85]
L_PAD, L_GLASS, L_FELT, L_LOW, L_ROOM, GAP = 10, 3, 1.4, 2, 3.5, .1
T = lambda d: np.arange(int(d * SR)) / SR  # noqa: E731


def glass(f, d):
    t = T(d); x = np.zeros_like(t)
    for r, a, q in ((1, 1, 1), (2.003, .34, .62), (3.01, .13, .40), (4.17, .07, .24), (5.43, .035, .15)):
        if f * r < 16000:
            x += a * np.sin(2 * np.pi * f * r * t + rng.uniform(0, 6.28)) * np.exp(-t / (d * .30 * q))
    return x * np.clip(t / .006, 0, 1) * np.clip((d - t) / .4, 0, 1)


def felt(f, d):
    t = T(d); x = np.zeros_like(t)
    for k in range(1, 9):
        fk = f * k * np.sqrt(1 + .00025 * k * k)
        if fk < 9000:
            x += np.exp(-k / 3.4 * 1.25) / k ** .35 * np.sin(2 * np.pi * fk * t + k * .7) * np.exp(-t * (2.6 + 1.1 * k))
    knock = signal.lfilter(*signal.butter(2, [180, 900], "band", fs=SR), rng.standard_normal(len(t))) * np.exp(-t * 90) * .06
    return (x + knock) * np.clip(t / .006, 0, 1) * np.clip((d - t) / .3, 0, 1)


def bowed(f, d, seed):
    t = T(d); x = np.zeros_like(t); g = np.random.default_rng(int(f * 10) + seed)
    for det in (-.0016, 0, .0019):
        ph = 2 * np.pi * np.cumsum(f * (1 + det) + f * .0011 * np.sin(2 * np.pi * (4.1 + det * 300) * t + g.uniform(0, 6))) / SR
        for k in range(1, 12):
            if f * k > 7000:
                break
            x += np.exp(-(k - 1) * .52) / k ** .25 * (1 + .45 * np.sin(2 * np.pi * g.uniform(.05, .19) * t + g.uniform(0, 6.28))) * np.sin(k * ph + g.uniform(0, 6.28))
    return x / 3


def room(sec):
    g = np.random.default_rng(3); n = int(sec * SR); t = np.arange(n) / SR; out = np.zeros((n, 2))
    for lo, hi, rt in ((90, 300, 1.0), (300, 1200, 1.0), (1200, 3600, .78), (3600, 9000, .42)):
        b = signal.butter(2, [lo, hi], "band", fs=SR, output="sos")
        for c in (0, 1):
            out[:, c] += signal.sosfilt(b, g.standard_normal(n)) * np.exp(-6.9 * t / (sec * rt))
    return out * (np.clip((t - .018) / .03, 0, 1) ** .7 * np.clip((sec - t) / .3, 0, 1))[:, None]


def pan(x, p):
    a = (p + 1) * np.pi / 4
    return x[:, None] * np.array([np.cos(a), np.sin(a)])


def tone(y):                                                      # the film's own balance: less mud, more air
    fr = np.fft.rfftfreq(len(y), 1 / SR)
    c = np.interp(np.log2(np.maximum(fr, 10)), np.log2([20, 40, 85, 170, 400, 800, 2500, 8000, 20000]), [-12, -6, -4.5, -1.5, 0, .8, 4, 5, 3])
    return np.fft.irfft(np.fft.rfft(y, axis=0) * (10 ** (c / 20))[:, None], n=len(y), axis=0)


def pad(sub, red, green, blue):
    lead = 4; d = L_PAD + lead; y = np.zeros((int(d * SR), 2)); t = T(d)
    for vs, p, g in ((red, -.62, .95), (green, 0, 1), (blue, .62, .72)):
        for i, v in enumerate(vs):
            y += pan(bowed(hz(v), d, i), p) * g
    ir = room(3.5); ir /= np.sqrt((ir ** 2).sum(0))
    y = y * .7 + np.stack([signal.fftconvolve(y[:, c], ir[:, c])[:len(y)] for c in (0, 1)], 1) * .55
    y += pan(np.sin(2 * np.pi * hz(sub) * t), 0) * .9
    y = tone(y)[int(lead * SR):]
    return y * .1 / np.sqrt((y ** 2).mean())


mono = lambda x: tone(np.stack([x, x], 1))  # noqa: E731
peak = lambda y, v=.7: y * v / np.abs(y).max()  # noqa: E731
t = T(L_LOW)
low = np.sin(2 * np.pi * (49 * t + 14 * (1 - np.exp(-t * 26)) / 26 * 2)) * np.exp(-t * 3.1) * np.clip(t / .008, 0, 1) * np.clip((L_LOW - t) / .3, 0, 1)
pieces = [pad(*v) for v in PADS.values()] + [peak(mono(glass(hz(m), L_GLASS))) for m in GLASS] + [peak(mono(felt(hz(m), L_FELT))) for m in FELT] + [peak(np.stack([low, low], 1)), peak(room(L_ROOM))]
head = np.zeros((int(.3 * SR), 2)); head[int(.05 * SR)] = .9
gap = np.zeros((int(GAP * SR), 2))
out = np.concatenate([head] + [z for p in pieces for z in (p, gap)] + [gap])
wavfile.write("voices.tmp.wav", SR, (np.clip(out, -1, 1) * 32767).astype(np.int16))
subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", "voices.tmp.wav", "-map_metadata", "-1", "-c:a", "libmp3lame", "-q:a", "4", sys.argv[1]], check=True)
os.remove("voices.tmp.wav")
print(f"{len(out) / SR:.1f} s, {os.path.getsize(sys.argv[1]) / 1e6:.2f} MB")
