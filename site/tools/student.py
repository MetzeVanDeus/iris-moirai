"""Teaches a very small text model to answer like EmbeddingGemma 2 (Apache 2.0), so that a phrase typed on the website lands in the
same 768-number space as the exported pictures. 125,000 short descriptions, mostly cut from DiffusionDB prompts (CC0), were embedded by
the real model with its search prompt; the student learns to give the same vectors, and the same likenesses to the collection.

    python student.py <corpus.json> <teach.f16> <index.db> <out folder>

Out: say.json (word pieces, shapes) and say.bin (int8 weights, one scale per row). site/js/say.js runs it."""
import json, math, sqlite3, sys, time
import numpy as np, torch, torch.nn as nn, torch.nn.functional as F
from tokenizers import Tokenizer, models, normalizers, pre_tokenizers, trainers

corpus, teach, index, out = sys.argv[1:5]
V, D, H, L, FF, LEN, EPOCHS = 8192, 192, 4, 2, 512, 24, int(sys.argv[5]) if len(sys.argv) > 5 else 24
torch.manual_seed(3)
T = json.load(open(corpus, encoding="utf8")); Y = np.fromfile(teach, np.float16).reshape(-1, 768).astype(np.float32); T = T[:len(Y)]
tk = Tokenizer(models.WordPiece(unk_token="[?]", max_input_chars_per_word=40))
tk.normalizer = normalizers.Sequence([normalizers.NFKD(), normalizers.StripAccents(), normalizers.Lowercase()])
tk.pre_tokenizer = pre_tokenizers.Sequence([pre_tokenizers.WhitespaceSplit(), pre_tokenizers.Punctuation()])
tk.train_from_iterator(T, trainers.WordPieceTrainer(vocab_size=V, special_tokens=["[0]", "[?]"], show_progress=False))
X = np.zeros((len(T), LEN), np.int64)
for i, e in enumerate(tk.encode_batch(T)):
    X[i, :min(LEN, len(e.ids))] = e.ids[:LEN]
db = sqlite3.connect(f"file:{index}?mode=ro", uri=True)
P = np.stack([np.frombuffer(r[0], np.float16).astype(np.float32) for r in db.execute("SELECT vec FROM vectors WHERE kind IN ('image','prompt')")]); P /= np.linalg.norm(P, axis=1, keepdims=True)


class Student(nn.Module):
    def __init__(s):
        super().__init__()
        s.emb, s.pos = nn.Embedding(V, D), nn.Parameter(torch.randn(LEN, D) * .02); nn.init.normal_(s.emb.weight, std=.05)
        s.l = nn.ModuleList(nn.ModuleDict(dict(n1=nn.LayerNorm(D), q=nn.Linear(D, 3 * D), o=nn.Linear(D, D), n2=nn.LayerNorm(D), a=nn.Linear(D, FF), b=nn.Linear(FF, D))) for _ in range(L))
        s.n, s.out = nn.LayerNorm(D), nn.Linear(D, 768)

    def forward(s, x):
        m = x > 0; h = s.emb(x) + s.pos[:x.shape[1]]
        for l in s.l:
            B, N, _ = h.shape; q, k, v = l["q"](l["n1"](h)).view(B, N, 3, H, D // H).permute(2, 0, 3, 1, 4)
            a = (q @ k.transpose(-1, -2) / math.sqrt(D // H)).masked_fill(~m[:, None, None], -1e4).softmax(-1)
            h = h + F.dropout(l["o"]((a @ v).transpose(1, 2).reshape(B, N, D)), .05, s.training)
            h = h + l["b"](F.gelu(l["a"](l["n2"](h)), approximate="tanh"))
        h = (h * m[..., None]).sum(1) / m.sum(1, keepdim=True)
        return F.normalize(s.out(s.n(h)), dim=-1)


dev = "cuda"; Y /= np.linalg.norm(Y, axis=1, keepdims=True); X, Y, P = (torch.tensor(a).to(dev) for a in (X, Y, P)); mean = Y.mean(0)
n = len(X) - 4000; net = Student().to(dev); opt = torch.optim.AdamW(net.parameters(), 2e-3, weight_decay=.02, betas=(.9, .98)); BS = 1024; steps = EPOCHS * n // BS
sched = torch.optim.lr_scheduler.OneCycleLR(opt, 2.5e-3, steps, pct_start=.08); print(sum(p.numel() for p in net.parameters()), "weights,", steps, "steps", flush=True)
z = lambda s: (s - s.mean(-1, keepdim=True)) / (s.std(-1, keepdim=True) + 1e-6)


def fake(w):                                                       # what int8 will do to the weights, felt during training
    s = w.detach().abs().amax(-1, keepdim=True) / 127 + 1e-12
    return w + ((w / s).round() * s - w).detach()


def judge():
    net.eval()
    with torch.no_grad():
        p = torch.cat([net(X[i:i + 1000]) for i in range(n, len(X), 1000)]); t = Y[n:]
        sp, st = p @ P.T, t @ P.T; a, b = sp.topk(10).indices, st.topk(10).indices
        print(f"cos {(p * t).sum(-1).mean():.3f}  centred {F.cosine_similarity(p - mean, t - mean).mean():.3f}  likeness r {(z(sp) * z(st)).mean():.3f}  top-10 kept {(a[..., None] == b[:, None]).any(-1).float().mean():.3f}", flush=True)
    net.train()


t0 = time.time()
for i in range(steps):
    j = torch.randint(0, n, (BS,), device=dev); x = X[j]
    if i % 3 == 0: x = torch.where((torch.rand_like(x, dtype=torch.float) < .06) & (x > 0), 1, x)
    p, t = net(x), Y[j]
    loss = 1.5 * (1 - F.cosine_similarity(p - mean, t - mean).mean()) + (1 - (p * t).sum(-1).mean()) + .6 * F.mse_loss(z(p @ P.T), z(t @ P.T))
    opt.zero_grad(); loss.backward(); nn.utils.clip_grad_norm_(net.parameters(), 1); opt.step(); sched.step()
    if i % 700 == 0: print(i, round(loss.item(), 3), round(time.time() - t0), "s"); judge()
judge()
blob, shape = [], []
with torch.no_grad():
    for k, p in net.named_parameters():
        w = p.detach().cpu().numpy().astype(np.float32); m = w if w.ndim == 2 else w[None]; s = np.abs(m).max(1) / 127 + 1e-12; q = np.round(m / s[:, None]).astype(np.int8)
        shape.append([k, *w.shape]); blob += [s.astype("<f4").tobytes(), q.tobytes(), b"\0" * (-q.size % 4)]; p.copy_(torch.tensor((q * s[:, None]).reshape(w.shape)))
judge()
voc = sorted(tk.get_vocab().items(), key=lambda x: x[1]); json.dump({"d": D, "heads": H, "layers": L, "len": LEN, "shape": shape, "vocab": "\n".join(w for w, _ in voc)}, open(out + "/say.json", "w", encoding="utf8"), ensure_ascii=False, separators=(",", ":"))
open(out + "/say.bin", "wb").write(b"".join(blob)); print(sum(map(len, blob)) / 1e6, "MB")
net.eval(); q = ["rain at night", "a red umbrella", "something lonely by the sea", "zebra", "two persimmons, soft light"]
E = tk.encode_batch(q); x = np.zeros((len(q), LEN), np.int64)
for i, e in enumerate(E): x[i, :len(e.ids)] = e.ids
json.dump({"q": q, "ids": [e.ids for e in E], "v": net(torch.tensor(x).to(dev)).detach().cpu().numpy().round(5).tolist()}, open(out + "/say.test.json", "w"))
