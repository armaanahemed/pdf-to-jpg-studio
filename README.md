# PDF to JPG Studio

A fast, privacy-first browser web app that converts PDF documents into high-resolution JPG images entirely on your device.

## Features

- **100% Local Processing**: Powered by PDF.js and HTML5 Canvas — no files are uploaded to any server.
- **Resolution & Quality Controls**: Choose from `72`, `150`, `216`, or `300 DPI` presets, fine-tune JPEG quality (`10%–100%`), and pick a background fill color.
- **Page Selection & Range Filtering**: Select individual pages, use ranges like `1-3, 5`, or select/invert all pages.
- **Instant Preview & Export**: Full-resolution lightbox preview, single-page `.jpg` download, and zero-dependency `.zip` batch export.
- **Built-in Sample PDF & Encrypted PDF Support**: Includes a one-click 3-page sample PDF and password prompt for encrypted PDFs.

## Running Locally

```powershell
python server.py --port 8765
```

Then open `http://127.0.0.1:8765` in your browser.
