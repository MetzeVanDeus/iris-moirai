# Security

IRIS opens files you did not write and runs a small web server on your PC, so reports are welcome.

**Please report privately** through *Security → Report a vulnerability* on GitHub, not in a public issue. Only the latest release is maintained.

What IRIS promises, and where a hole would matter most:

- The server listens on `127.0.0.1` only. It checks Host, Origin and Sec-Fetch-Site on every request, and changes need an extra header that other websites cannot send.
- No route can change, move or delete a picture. A picture is served only if its resolved path lies in a folder you added.
- Metadata is read as data. No workflow is executed, no plugin is loaded, and text from files reaches the page as text, never as HTML.
- Python, its packages and the large model files are pinned and checked against SHA-256. Models are `safetensors`, which hold no code.

IRIS has no password. Other programs running under your Windows account can reach it, as they can reach your files.
