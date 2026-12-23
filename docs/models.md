# Models

| Model | Used for | Download | License |
|---|---|---|---|
| [EmbeddingGemma 2](https://huggingface.co/google/embeddinggemma-2) `f9972ac` | pictures, prompts and queries in one 768-number space | 1.53 GB | Apache 2.0 |
| [UCE Gemma](https://huggingface.co/klpeng/uce-gemma) `250b1e7` | naming the ideas in a prompt | 0.22 GB | Apache 2.0 |
| [SigLIP 2 base](https://huggingface.co/google/siglip2-base-patch16-256) `3f9f96c` | only when EmbeddingGemma 2 can't start | 1.54 GB | Apache 2.0 |

In *Library and settings*, *Understanding*. Files go to `data\models` and continue after an interruption. The large files are checked against SHA-256 values pinned in `iris/infer.py`. All weights are `safetensors`, a format that holds numbers and no code.

- Picture and prompt vectors are kept apart. Vectors of different models are never compared; a change of model builds new ones.
- Long prompts are read in parts and averaged. Weights, LoRA tags and quality boilerplate are left out of the copy the model reads. The raw text stays searchable.
- The model runs in a process of its own. Ending it returns all graphics memory. If CUDA is missing, it runs on the processor.
- **Picture tags** come from a fixed art vocabulary, `iris/vocab.json`. Add a word there, raise `VOCAB_V` in `iris/config.py`, and tags are scored again.
- **Prompt tags** come from UCE. Most of its labels are not usable as tags ("The 'ble' spelling sequence"), so only grounded ones are shown.

To use another place, create `iris.json` beside `IRIS.cmd`: `{"models": "D:\\models", "data": "D:\\iris-data", "port": 7717}`. All keys are optional.
