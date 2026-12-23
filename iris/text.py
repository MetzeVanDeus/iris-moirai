"""Text folding for search, and the cleaned prompt copy used for semantics."""
import re
import unicodedata

_TR = str.maketrans({"İ": "i", "I": "i", "ı": "i"})


def fold(s) -> str:
    """Search form of a string. Dotted and dotless i are one letter, marks and case are gone.

    Originals are always stored and shown untouched; only comparisons use this.
    """
    if not s:
        return ""
    s = unicodedata.normalize("NFKC", str(s)).translate(_TR).casefold()
    s = unicodedata.normalize("NFKD", s)
    return "".join(c for c in s if not unicodedata.combining(c))


_EXT = re.compile(r"\.(safetensors|ckpt|pt|pth|bin|gguf|sft)$", re.I)


def model_label(raw: str) -> str:
    """File stem of a model path as ComfyUI stores it: 'SDXL\\film_grain-v2.safetensors' -> 'film_grain-v2'."""
    return _EXT.sub("", re.split(r"[\\/]", str(raw).strip())[-1])


def norm_name(raw: str) -> str:
    """Alias form: folder, extension, separators and case removed."""
    return " ".join(re.split(r"[^\w]+|_+", fold(model_label(raw)))).strip()


_BOILER = {
    "masterpiece", "best quality", "high quality", "highest quality", "amazing quality", "very aesthetic",
    "aesthetic", "absurdres", "highres", "high resolution", "ultra detailed", "highly detailed", "extremely detailed",
    "intricate details", "intricate detail", "detailed", "8k", "4k", "16k", "uhd", "hdr", "8k uhd", "hd", "best illustration",
    "newest", "award winning", "award-winning", "trending on artstation", "artstation", "very detailed", "ultra-detailed",
    "sharp focus", "professional", "perfect", "top quality", "ultra high res", "raw photo", "source_anime", "rating_safe",
    "official art", "year 2024", "year 2025", "recent", "ultra realistic", "hyper detailed", "best",
}
_LORA = re.compile(r"<(?:lora|lyco|hypernet)\s*:[^>]*>", re.I)
_EMB = re.compile(r"\bembedding:\S+", re.I)
_SCORE = re.compile(r"\bscore_\d+(?:_up)?\b", re.I)
_WEIGHT = re.compile(r":\s*-?\d*\.?\d+\s*(?=[)\]])")
_BREAK = re.compile(r"\b(?:BREAK|AND)\b")


def clean_prompt(raw: str) -> str:
    """Prompt text for embedding. Drops LoRA tags, weights, brackets and boilerplate quality phrases;
    keeps subject, style and composition in their original order and wording."""
    s = unicodedata.normalize("NFC", raw or "")
    s = _LORA.sub(" ", s)
    s = _EMB.sub(" ", s)
    s = _SCORE.sub(" ", s)
    s = _BREAK.sub(", ", s)
    s = _WEIGHT.sub("", s)
    s = re.sub(r"\\([()\[\]])", "\x00", s)
    s = re.sub(r"[()\[\]{}]", "", s).replace("\x00", "")
    out, seen = [], set()
    for line in s.splitlines():
        parts = []
        for part in line.split(","):
            p = re.sub(r"\s+", " ", part).strip()
            key = fold(p).strip(" .;")
            if not key or key in _BOILER or (key in seen and len(key) < 60):
                continue  # repeated tokens would only add weight
            seen.add(key)
            parts.append(p)
        if parts:
            out.append(", ".join(parts))
    return "\n".join(out).strip()


def chunks(text: str, size: int = 1600, limit: int = 8) -> list[str]:
    """Long prompts are embedded in pieces and averaged, so the end of a long scene still counts."""
    if len(text) <= size:
        return [text]
    out, cur = [], ""
    for piece in re.split(r"(?<=[.!?\n,])\s+", text):
        while len(piece) > size:
            out.append(piece[:size])
            piece = piece[size:]
        if cur and len(cur) + len(piece) > size:
            out.append(cur)
            cur = ""
        cur = f"{cur} {piece}".strip()
    if cur:
        out.append(cur)
    return out[:limit]
