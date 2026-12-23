# Search

Type what you remember. Words, filters and descriptions mix freely, in English and most other languages.

| Mode | Listens to |
|---|---|
| All | the picture, the prompt's meaning and its words |
| Looks like | only the picture |
| Prompt says | only the prompt |
| Exact | every word must be there; nothing is guessed |

In All you can switch single sources off. Open a result and look under *Why it is here* to see which source found it.

## Filters

Filters always apply before ranking. Put `-` in front to exclude.

| Example | Finds |
|---|---|
| `"rainy street"` | the exact phrase in prompt, name, model or tag |
| `-blurry` | without the word |
| `model:klein` `lora:"film grain"` | whole words of the name; brackets, versions and file endings don't matter |
| `lora:"film grain"@0.6..0.9` | at that strength |
| `cfg:4..6` `steps:>20` `width:>=1024` `mp:1..2` | ranges, also `height` |
| `seed:472918472` | one generation; the bare number works too |
| `before:2026-11-01` `after:30d` `date:2026-11` | file date; also `today`, `yesterday`, `2w`, `3m` |
| `portrait` `landscape` `square` | shape, when it stands beside filters. In a sentence ("portrait of a diver") it stays a word; `is:portrait` is always the shape |
| `tag:neon` `color:teal` | tags, measured colours |
| `folder:sketches` `library:nas` `name:final` | where it is |
| `favorite:true` `is:copy` `is:ambiguous` `is:offline` `is:damaged` | state |
| `has:prompt` `has:missing-prompt` `has:workflow` `has:lora` `has:upscaler` `has:refiner` `has:tags` | what it carries |
| `negative:bicycle` | the negative prompt. It is never searched otherwise |
| `sampler:` `scheduler:` `vae:` `upscaler:` `tool:` `source:` `format:` `stage:` | other settings |

`I`, `İ`, `ı`, `i` and accents are treated alike. A filter IRIS doesn't know is searched as words, and a likely typo is offered as a fix.

## From pictures

*Explore from here* (`E`) builds a wall around a picture. The slider moves between how it looks and what its prompt means. Pick several with `X`, and add words such as `same atmosphere, warmer colors`. Warmer, cooler, brighter, darker, more colourful and muted are measured from the pixels. Other words steer softly; "without people" in a sentence is a hint, not a guarantee.

A search can be saved as a collection. It is a live question, so new pictures join by themselves.
