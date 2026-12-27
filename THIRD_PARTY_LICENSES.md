# Third-party software, models and assets

IRIS is MIT licensed (see [LICENSE](LICENSE)). This page lists what it builds on.

## In this repository

| What | Where | From | License |
|---|---|---|---|
| Metadata parsers, ComfyUI graph walker, image hashing and their tests | `scripts/iib`, `tests/unit` | [Infinite Image Browsing](https://github.com/zanllp/infinite-image-browsing) at `db3e38e`, © 2023 zanllp and contributors | MIT, in [LICENSE](LICENSE) |
| DM Sans | `web/fonts` | [The DM Sans Project Authors](https://github.com/googlefonts/dm-fonts) | [SIL OFL 1.1](web/fonts/DMSans-OFL.txt) |

The first commit of this repository holds the imported files unchanged. `git log -p scripts/iib` shows every later edit. `scripts/iib/tool.py` was added afterwards: its prompt and LoRA helpers are upstream's, its reader for web UI text was written for IRIS.

## Downloaded by the setup, not distributed here

`setup/*.lock` pins every package with its hash. The setup fetches them from their publishers, and each arrives with its own license text in `runtime\cpython-3.12.14…\Lib\site-packages`.

| For | Packages | Licenses |
|---|---|---|
| Installing | [uv](https://github.com/astral-sh/uv), [python-build-standalone](https://github.com/astral-sh/python-build-standalone) | MIT or Apache-2.0; PSF-2.0 and the licenses of bundled libraries |
| The gallery | FastAPI, Starlette, Uvicorn, Pydantic, NumPy, Pillow, pillow-avif-plugin, watchdog, psutil, piexif, lxml and their dependencies | MIT, BSD, Apache-2.0, PSF-2.0, MIT-CMU |
| Search by meaning | PyTorch, torchvision, Transformers, Sentence Transformers, safetensors, SentencePiece, scikit-learn, SciPy and their dependencies | BSD, Apache-2.0, MIT, MPL-2.0 (tqdm), ISC (shellingham), CNRI-Python (regex) |
| Inside those packages | Bundled libraries, among them the GCC runtime in NumPy and SciPy and the image codecs in Pillow | GPL-3.0 with the runtime library exception, LGPL, Zlib and others, listed in each package |
| NVIDIA variant | The CUDA libraries inside the PyTorch wheels | [NVIDIA's license](https://docs.nvidia.com/cuda/eula/index.html) |

## Models, downloaded on request inside IRIS

The license below is the one each publisher states for the **weights**.

| Model | By | License |
|---|---|---|
| [EmbeddingGemma 2](https://huggingface.co/google/embeddinggemma-2) | Google | Apache-2.0 |
| [UCE Gemma](https://huggingface.co/klpeng/uce-gemma) | K. Peng, J. Kleinberg, N. Garg | Apache-2.0, its LICENSE and NOTICE are downloaded with it |
| [SigLIP 2 base](https://huggingface.co/google/siglip2-base-patch16-256) (fallback) | Google | Apache-2.0 |

## Film, screenshots and sound

- **Pictures:** made for this project with [FLUX.2 \[klein\] 4B](https://huggingface.co/black-forest-labs/FLUX.2-klein-4B) (Apache-2.0). They are AI-generated and are not photographs of real people or places.
- **Music and sound:** synthesized for this project from code. No samples and no recordings.

## The website's demonstration

- **Text model:** `demo/say.bin` was trained for this project on the outputs of [EmbeddingGemma 2](https://huggingface.co/google/embeddinggemma-2) (Apache-2.0). It contains none of its weights.
- **Training phrases:** mostly cut from the prompts of [DiffusionDB](https://huggingface.co/datasets/poloclub/diffusiondb) (CC0). They are not distributed.
- **Vectors and tags** of the pictures were computed with EmbeddingGemma 2 and UCE Gemma.
