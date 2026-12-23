Maintainer notes. `core.in` and `ai.in` name what IRIS imports; the `.lock` files pin every package with its hash. To renew them:

    uv pip compile setup/core.in --python-version 3.12 --python-platform windows --generate-hashes --no-annotate -o setup/core.lock
    uv pip compile setup/ai.in   --python-version 3.12 --python-platform windows --generate-hashes --no-annotate --torch-backend cu130 -o setup/gpu.lock
    uv pip compile setup/ai.in   --python-version 3.12 --python-platform windows --generate-hashes --no-annotate --torch-backend cpu   -o setup/cpu.lock
