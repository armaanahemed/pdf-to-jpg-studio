# PDF to JPG Studio

A fast, privacy-first browser web app that converts PDF documents into high-resolution JPG images entirely on your device.

## Features

- **100% Local Processing**: Powered by PDF.js and HTML5 Canvas — no files are uploaded to any server.
- **Resolution & Quality Controls**: Choose from `72`, `150`, `216`, or `300 DPI` presets, fine-tune JPEG quality (`10%–100%`), and pick a background fill color.
- **Page Selection & Range Filtering**: Select individual pages, use ranges like `1-3, 5`, or select/invert all pages.
- **Instant Preview & Export**: Full-resolution lightbox preview, single-page `.jpg` download, and zero-dependency `.zip` batch export.
- **Built-in Sample PDF & Encrypted PDF Support**: Includes a one-click 3-page sample PDF and password prompt for encrypted PDFs.

## Architecture & Workflow

See [ARCHITECTURE.md](ARCHITECTURE.md) for full component diagrams, caching details, and module responsibilities.

```mermaid
flowchart LR
    PDF["PDF Input / Sample PDF"] --> PDFJS["PDF.js Worker (vendor/)"]
    PDFJS --> Canvas["HTML5 Canvas (DPI + Background Fill)"]
    Canvas -->|"canvas.toBlob('image/jpeg')"| Single["Single .jpg Download"]
    Canvas -->|"2+ Pages"| Zip["PKZIP Builder (zip.js)"]
    Zip --> Archive["Batch .zip Download"]
```

### Conversion Pipeline

1. **Load**: `getPdfJs()` loads the vendored PDF.js engine (`vendor/pdf.min.mjs` + `vendor/pdf.worker.min.mjs`, with CDN fallback) and opens the PDF locally in memory (prompting for a password if encrypted).
2. **Preview & Estimate**: Thumbnails render per page card while up to the first 12 pages are pre-encoded at the active DPI, JPEG quality, and background fill to show live pixel dimensions and file sizes.
3. **Select & Tune**: Filter pages via checkboxes, **Select All / Deselect All / Invert**, or range syntax (`1-3, 5`), and inspect full-resolution previews in the modal.
4. **Export**: Single-page selections download directly as `.jpg`; multi-page selections are packaged in memory into a standard `.zip` archive via `buildZipBlob()`.

## CI Workflow

Automated checks live in [.github/workflows/ci.yml](.github/workflows/ci.yml) and validate on every push and pull request:

- Python syntax compilation for `server.py`
- ES module syntax checks for `app.js`, `zip.js`, and `sample-pdf.js`
- Sample PDF generation and PKZIP archive CRC-32 integrity (`zipfile.testzip()`)
- Live `server.py` HTTP 200 and `.mjs` MIME-type verification

## Running Locally

```powershell
python server.py --port 8765
```

Then open `http://127.0.0.1:8765` in your browser.
