# Architecture & Conversion Workflow

**PDF to JPG Studio** is a zero-build, 100% client-side web application. All PDF parsing, rasterization, JPEG encoding, and ZIP archiving execute locally inside the user's browser, while a lightweight Python HTTP server provides static asset delivery with ES-module-safe MIME types.

---

## System Architecture

```mermaid
flowchart LR
    subgraph LocalServer["Local Static Server (server.py)"]
        HTTP["ThreadingTCPServer + ModuleAwareHandler"]
        Assets["Static Assets (index.html, styles.css, *.js)"]
        Vendor["Vendored PDF.js (vendor/pdf*.mjs)"]
    end

    subgraph Browser["Browser Runtime (100% Client-Side)"]
        UI["UI Layer (index.html + styles.css)"]
        App["Controller & Renderer (app.js)"]
        Worker["PDF.js Web Worker (pdf.worker.min.mjs)"]
        Canvas["HTML5 Canvas (alpha: false)"]
        Zip["PKZIP Store Builder (zip.js)"]
        Sample["Sample PDF Generator (sample-pdf.js)"]
    end

    HTTP --> Assets
    HTTP --> Vendor
    UI <--> App
    App <--> Worker
    App --> Sample
    App --> Canvas
    Canvas -->|"image/jpeg Blob"| App
    App -->|"Single JPG"| Download["Browser File Download"]
    App -->|"Multi-page Bytes"| Zip
    Zip -->|"Standard .zip Blob"| Download
```

### Module Responsibilities

| File | Responsibility |
| --- | --- |
| [index.html](index.html) | Semantic page structure, accessible dropzone, conversion settings sidebar, page grid, preview `<dialog>`, and password `<dialog>`. |
| [styles.css](styles.css) | CSS custom properties for light/dark themes, sticky control layout, responsive breakpoints, and focus-visible accessibility styles. |
| [app.js](app.js) | State management, PDF.js loading (local vendor first with CDN fallback), page rendering, JPEG size estimation/caching, range parsing, and export orchestration. |
| [zip.js](zip.js) | Zero-dependency PKZIP builder using `crc32` and Store (`0`) compression for fast multi-page `.zip` archives. |
| [sample-pdf.js](sample-pdf.js) | Generates a spec-compliant 3-page `%PDF-1.4` byte stream in memory with dynamic `xref` offsets for one-click testing. |
| [server.py](server.py) | Multi-threaded `ThreadingTCPServer` mapping `.mjs` to `application/javascript; charset=utf-8` and disabling stale caching (`Cache-Control: no-store`). |

---

## End-to-End Conversion Workflow

```mermaid
flowchart TD
    Start["User drops PDF, picks file, or loads Sample PDF"] --> LoadEngine["getPdfJs(): load vendor/pdf.min.mjs (fallback: CDN)"]
    LoadEngine --> OpenDoc["pdfjsLib.getDocument({ data: Uint8Array })"]
    OpenDoc --> Encrypted{"Password required?"}
    Encrypted -->|"Yes"| PromptPwd["Open #password-modal via promptForPassword()"]
    PromptPwd -->|"Unlocked"| BuildGrid["Create page cards & select all pages"]
    Encrypted -->|"No"| BuildGrid

    BuildGrid --> Thumb["renderThumbnail(): fast card previews (max 340px wide)"]
    BuildGrid --> Est["computePageEstimate(): encode first 12 pages at active DPI/quality"]

    Est --> SettingsChange{"DPI, Quality, or Background changed?"}
    SettingsChange -->|"Yes (220ms debounce)"| Est

    BuildGrid --> Export{"User clicks Convert & Download"}
    Export -->|"1 page selected"| SingleJPG["Download {prefix}_page-{num}.jpg"]
    Export -->|"2+ pages selected"| BatchLoop["Loop selected pages with progress bar & Cancel check"]
    BatchLoop --> CacheHit{"Cached for current settings?"}
    CacheHit -->|"Yes"| CollectBytes["Reuse cached JPEG Blob"]
    CacheHit -->|"No"| RenderCanvas["renderPageToJpgBlob(): fill bgColor + page.render() + canvas.toBlob()"]
    RenderCanvas --> CollectBytes
    CollectBytes --> BuildZip["buildZipBlob(): write PKZIP local headers, central directory & EOCD"]
    BuildZip --> DownloadZip["Download {prefix}_jpgs.zip"]
```

---

## Caching, Performance & Privacy

- **Settings-Keyed Cache**: `state.pageCaches` maps each `pageNum` to `{ blob, blobUrl, sizeBytes, width, height, signature }`, where `signature` is `${scale}|${quality}|${bgColor}`. Changing DPI, JPEG quality, or background color invalidates stale estimates without re-parsing the PDF.
- **Bounded Initial Pre-Encoding**: Only the first `12` pages are pre-encoded automatically on load or setting change (`refreshVisibleEstimates()`). Additional pages display computed pixel dimensions immediately and encode on demand during preview or export.
- **Opaque Canvas Background**: JPEG does not support alpha transparency, so `renderPageToJpgBlob()` creates `<canvas>` contexts with `{ alpha: false }` and pre-fills with `state.bgColor` (default `#ffffff`).
- **Object URL Cleanup**: Previous `blob:` URLs are revoked via `URL.revokeObjectURL()` whenever caches are replaced or a new document is loaded.
- **Offline & Zero-Upload Design**: Both `pdf.min.mjs` and `pdf.worker.min.mjs` are vendored locally in `vendor/`, and `zip.js` runs entirely in memory, so no external network calls or server uploads are needed.
