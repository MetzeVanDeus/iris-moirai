"""Text helpers for the metadata parsers.

The prompt, LoRA and list helpers and the raw EXIF fallback are from Infinite Image Browsing (MIT, (c) 2023 zanllp).
The reader for Stable Diffusion web UI text was written for IRIS, from the format itself.
"""
import json
import os
import re
import struct
import piexif
import piexif.helper
from PIL import Image


def unique_by(seq, key_func=lambda x: x):
    seen = set()
    return [x for x in seq if not (key := key_func(x)) in seen and not seen.add(key)]


def find(lst, comparator):
    return next((item for item in lst if comparator(item)), None)


def unquote(text):
    if len(text) == 0 or text[0] != '"' or text[-1] != '"':
        return text

    try:
        return json.loads(text)
    except Exception:
        return text


def get_img_geninfo_txt_path(path: str):
    txt_path = re.sub(r"\.\w+$", ".txt", path)
    if os.path.exists(txt_path):
        return txt_path


def _extract_usercomment_from_raw_exif(exif_bytes: bytes):
    """Fallback: extract UserComment (tag 0x9286) from raw EXIF bytes when piexif fails."""
    try:
        if exif_bytes[:6] != b'Exif\x00\x00' or len(exif_bytes) < 14:
            return None
        bo = exif_bytes[6:8]
        if bo == b'MM':
            fmt_h, fmt_i = '>H', '>I'
        elif bo == b'II':
            fmt_h, fmt_i = '<H', '<I'
        else:
            return None
        ifd0_off = struct.unpack(fmt_i, exif_bytes[10:14])[0]
        pos = 6 + ifd0_off
        if pos + 2 > len(exif_bytes):
            return None
        num = struct.unpack(fmt_h, exif_bytes[pos:pos+2])[0]
        for i in range(num):
            ep = pos + 2 + i * 12
            if ep + 12 > len(exif_bytes):
                break
            tag = struct.unpack(fmt_h, exif_bytes[ep:ep+2])[0]
            if tag == 0x9286:
                count = struct.unpack(fmt_i, exif_bytes[ep+4:ep+8])[0]
                val = struct.unpack(fmt_i, exif_bytes[ep+8:ep+12])[0]
                if count <= 4:
                    return exif_bytes[ep+8:ep+8+count]
                dp = 6 + val
                return exif_bytes[dp:dp+count] if dp + count <= len(exif_bytes) else None
        return None
    except Exception:
        return None


def read_sd_webui_gen_info_from_image(image: Image, path="") -> str:
    """The generation text of a picture: the EXIF comment if there is one, else the PNG text, else a .txt file beside it."""
    text = (image.info or {}).get("parameters")
    raw = (image.info or {}).get("exif")
    if raw:
        field = piexif.load(raw).get("Exif", {}).get(piexif.ExifIFD.UserComment, b"")
        try:
            comment = piexif.helper.UserComment.load(field)
        except ValueError:                                         # no character code in front of the text
            comment = field.decode("utf8", errors="ignore")
        if not comment and not text:
            stray = _extract_usercomment_from_raw_exif(raw) or b""
            comment = stray.decode("utf-16", errors="ignore").strip("\x00")
        text = comment or text
    beside = None if text or not path else get_img_geninfo_txt_path(path)
    if beside:
        try:
            with open(beside, encoding="utf8", errors="ignore") as f:
                text = f.read()
        except OSError:
            pass
    return text


re_lora_prompt = re.compile(r"<lora:([\w_\s.-]+)(?::(-?[\d.]+))*>", re.IGNORECASE)
re_lora_extract = re.compile(r"([\w_\s.-]+)(?:\d+)?")
re_lyco_prompt = re.compile(r"<lyco:([\w_\s.]+):(-?[\d.]+)>", re.IGNORECASE)
re_parens = re.compile(r"[\\/\[\](){}]+")
re_lora_white_symbol= re.compile(r">\s+")
# a hyphen, except the minus sign of a negative weight such as <lora:name:-0.5>
re_hyphen = re.compile(r"(?<!:)-|-(?![\d.])")


def lora_extract(lora: str):
    """
    提取yoshino yoshino(2a79aa5adc4a)
    """
    res = re_lora_extract.match(lora)
    return res.group(1) if res else lora


def parse_prompt(x: str):
    x = re.sub(r'\sBREAK\s', ' , BREAK , ', x)
    x = re.sub(re_lora_white_symbol, "> , ", x)
    x = x.replace("，", ",").replace("_", " ")
    x = re.sub(re_hyphen, " ", x)
    x = re.sub(re_parens, "", x)
    tag_list = [x.strip() for x in x.split(",")]
    res = []
    lora_list = []
    lyco_list = []
    for tag in tag_list:
        if len(tag) == 0:
            continue
        idx_colon = tag.find(":")
        if idx_colon != -1:
            if re.search(re_lora_prompt, tag):
                lora_res = re.search(re_lora_prompt, tag)
                # 修复 group(2) 可能为 None 的情况
                lora_value = float(lora_res.group(2)) if lora_res.group(2) is not None else 1.0
                lora_list.append(
                    {"name": lora_res.group(1), "value": lora_value}
                )
            elif re.search(re_lyco_prompt, tag):
                lyco_res = re.search(re_lyco_prompt, tag)
                lyco_list.append(
                    {"name": lyco_res.group(1), "value": float(lyco_res.group(2))}
                )
            else:
                tag = tag[0:idx_colon]
                if len(tag):
                    res.append(tag.lower())
        else:
            res.append(tag.lower())
    return {"pos_prompt": res, "lora": lora_list, "lyco": lyco_list}


def read_settings(line: str) -> list:
    """[(name, value)] of a line such as `Steps: 20, Size: 512x768, Hashes: "a: 1, b: 2"`.

    Walks along the line once, so a long or broken line costs no more than its length.
    """
    found, at = [], 0
    while (colon := line.find(":", at)) >= 0:
        first = colon
        while first > at and (line[first - 1].isalnum() or line[first - 1] in " _\t"):
            first -= 1
        name = line[first:colon].strip()
        at = colon + 1
        if not name:
            continue
        while at < len(line) and line[at].isspace():
            at += 1
        end = _closing_quote(line, at) if line[at:at + 1] == '"' else -1
        if end < 0:
            end = line.find(",", at)
            end = len(line) if end < 0 else end
        found.append((name, line[at:end]))
        at = end + 1
    return found


def _closing_quote(line: str, at: int) -> int:
    """Where the quoted value that starts at `at` ends, or -1 if it is not one whole value."""
    i = at + 1
    while i < len(line) and line[i] != '"':
        i += 2 if line[i] == "\\" else 1
    return i + 1 if line[i:i + 1] == '"' and i > at + 1 and line[i + 1:i + 2] in ("", ",") else -1


def parse_generation_parameters(x: str):
    """Text in the way of Stable Diffusion web UI: the prompt, a "Negative prompt:" part, and a last line of settings."""
    if not x:
        return {"meta": {}, "pos_prompt": [], "lora": [], "lyco": []}
    meta, text = {}, x.strip()
    head, mark, extra = text.partition("\nextraJsonMetaInfo:")          # an addition by Infinite Image Browsing, always at the end
    if mark:
        try:
            meta = {k: v if isinstance(v, str) else json.dumps(v) for k, v in json.loads(extra).items()}
            text = head.strip()
        except (ValueError, AttributeError):
            pass

    lines = [line.strip() for line in text.split("\n")]
    settings = read_settings(lines[-1])
    if len(settings) >= 3 or len(lines) == 1 and text.startswith("Postprocess"):
        lines.pop()
    else:
        settings = []
    negative = next((i for i, line in enumerate(lines) if line.startswith("Negative prompt:")), len(lines))
    found = parse_prompt("\n".join(lines[:negative]).lstrip("\n"))

    for name, value in settings:
        value = unquote(value)
        width, by, height = str(value).partition("x")
        if by and width.isdecimal() and height.isdecimal():
            meta[f"{name}-1"], meta[f"{name}-2"] = width, height
        else:
            meta[name] = value

    loras = found["lora"]
    for name, value in meta.items():                               # LoRAs of the Additional Networks extension
        if name.startswith("AddNet Module") and str(value).lower() == "lora" and (model := meta.get(name.replace("Module", "Model"))):
            loras.append({"name": lora_extract(model), "value": float(meta.get(name.replace("Module", "Weight A"), 1))})
    by_name = lambda item: item["name"].lower()  # noqa: E731
    return {"meta": meta, "pos_prompt": unique_by(found["pos_prompt"]), "lora": unique_by(loras, by_name), "lyco": unique_by(found["lyco"], by_name)}


def omit(d, keys):
    return {k: v for k, v in d.items() if k not in keys}


def replace_punctuation(input_string):
    return input_string.replace(',', ' ').replace('\n', ' ')
