import { buildZipBlob } from "./zip.js";
import { createSamplePdfBytes } from "./sample-pdf.js";

const PDFJS_SOURCES = [
  {
    lib: "./vendor/pdf.min.mjs",
    worker: "./vendor/pdf.worker.min.mjs",
  },
  {
    lib: "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.min.mjs",
    worker: "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.worker.min.mjs",
  },
  {
    lib: "https://unpkg.com/pdfjs-dist@4.10.38/build/pdf.min.mjs",
    worker: "https://unpkg.com/pdfjs-dist@4.10.38/build/pdf.worker.min.mjs",
  },
];

let pdfjsLibPromise = null;

async function getPdfJs() {
  if (!pdfjsLibPromise) {
    pdfjsLibPromise = (async () => {
      let lastErr = null;
      for (const src of PDFJS_SOURCES) {
        try {
          const mod = await import(src.lib);
          mod.GlobalWorkerOptions.workerSrc = src.worker;
          return mod;
        } catch (err) {
          lastErr = err;
        }
      }
      throw new Error(
        `Unable to load PDF.js engine (${lastErr?.message || "unknown error"}).`
      );
    })();
  }
  return pdfjsLibPromise;
}

const state = {
  pdfDoc: null,
  fileName: "document.pdf",
  fileSizeBytes: 0,
  numPages: 0,
  selectedPages: new Set(),
  scale: 2, // 150 DPI (72 * 2 = 144, standard 2x preset)
  quality: 0.92,
  bgColor: "#ffffff",
  prefix: "document",
  pageCaches: new Map(), // pageNum -> { blobUrl, sizeBytes, width, height, signature }
  isConverting: false,
  cancelRequested: false,
  modalPageNum: null,
  modalBlobUrl: null,
};

// DOM Elements
const els = {
  themeToggle: document.getElementById("theme-toggle"),
  uploadSection: document.getElementById("upload-section"),
  workspaceSection: document.getElementById("workspace-section"),
  dropzone: document.getElementById("dropzone"),
  fileInput: document.getElementById("file-input"),
  browseBtn: document.getElementById("browse-btn"),
  sampleBtn: document.getElementById("sample-btn"),
  changeFileBtn: document.getElementById("change-file-btn"),
  statusBanner: document.getElementById("status-banner"),
  fileName: document.getElementById("file-name"),
  fileStats: document.getElementById("file-stats"),
  dpiPresets: document.getElementById("dpi-presets"),
  dpiSelect: document.getElementById("dpi-select"),
  qualitySlider: document.getElementById("quality-slider"),
  qualityOutput: document.getElementById("quality-output"),
  bgColor: document.getElementById("bg-color"),
  bgColorHex: document.getElementById("bg-color-hex"),
  filenamePrefix: document.getElementById("filename-prefix"),
  pageRangeInput: document.getElementById("page-range-input"),
  applyRangeBtn: document.getElementById("apply-range-btn"),
  selectAllBtn: document.getElementById("select-all-btn"),
  deselectAllBtn: document.getElementById("deselect-all-btn"),
  invertSelectionBtn: document.getElementById("invert-selection-btn"),
  selectedCountLabel: document.getElementById("selected-count-label"),
  totalSizeLabel: document.getElementById("total-size-label"),
  convertAllBtn: document.getElementById("convert-all-btn"),
  convertBtnText: document.getElementById("convert-btn-text"),
  progressWrap: document.getElementById("progress-wrap"),
  progressLabel: document.getElementById("progress-label"),
  progressPercent: document.getElementById("progress-percent"),
  progressBarRole: document.getElementById("progress-bar-role"),
  progressFill: document.getElementById("progress-fill"),
  cancelConvertBtn: document.getElementById("cancel-convert-btn"),
  reRenderBtn: document.getElementById("re-render-btn"),
  pagesGrid: document.getElementById("pages-grid"),
  previewModal: document.getElementById("preview-modal"),
  modalTitle: document.getElementById("modal-title"),
  modalMeta: document.getElementById("modal-meta"),
  modalImg: document.getElementById("modal-img"),
  modalDownloadBtn: document.getElementById("modal-download-btn"),
  modalCloseBtn: document.getElementById("modal-close-btn"),
  passwordModal: document.getElementById("password-modal"),
  passwordForm: document.getElementById("password-form"),
  passwordError: document.getElementById("password-error"),
  pdfPasswordInput: document.getElementById("pdf-password-input"),
  passwordCancelBtn: document.getElementById("password-cancel-btn"),
};

// Utilities
function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / Math.pow(1024, idx);
  return `${value >= 10 || idx === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[idx]}`;
}

function showStatus(message, type = "info") {
  els.statusBanner.textContent = message;
  els.statusBanner.className = `status-banner ${type}`;
  els.statusBanner.classList.remove("hidden");
}

function clearStatus() {
  els.statusBanner.classList.add("hidden");
  els.statusBanner.textContent = "";
}

function getSettingsSignature() {
  return `${state.scale}|${state.quality}|${state.bgColor}`;
}

function sanitizePrefix(raw) {
  const cleaned = (raw || "document").trim().replace(/[\\/:*?"<>|]+/g, "_");
  return cleaned || "document";
}

function buildOutputFilename(pageNum) {
  const digits = Math.max(2, String(state.numPages).length);
  const padded = String(pageNum).padStart(digits, "0");
  return `${sanitizePrefix(state.prefix)}_page-${padded}.jpg`;
}

function triggerBlobDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function parsePageRange(input, maxPages) {
  const selected = new Set();
  const trimmed = input.trim();
  if (!trimmed) {
    for (let i = 1; i <= maxPages; i++) selected.add(i);
    return selected;
  }

  const parts = trimmed.split(",");
  for (const part of parts) {
    const token = part.trim();
    if (!token) continue;
    if (/^\d+$/.test(token)) {
      const p = Number(token);
      if (p >= 1 && p <= maxPages) selected.add(p);
    } else if (/^(\d+)\s*-\s*(\d+)$/.test(token)) {
      const [, startStr, endStr] = token.match(/^(\d+)\s*-\s*(\d+)$/);
      const start = Math.max(1, Math.min(Number(startStr), Number(endStr)));
      const end = Math.min(maxPages, Math.max(Number(startStr), Number(endStr)));
      for (let i = start; i <= end; i++) selected.add(i);
    } else {
      throw new Error(`Invalid page range token "${token}". Use formats like "1-3, 5".`);
    }
  }
  return selected;
}

// Theme
function initTheme() {
  const saved = localStorage.getItem("pdf2jpg-theme");
  const prefersDark = window.matchMedia?.("(prefers-color-scheme: dark)").matches;
  const theme = saved || (prefersDark ? "dark" : "light");
  document.documentElement.setAttribute("data-theme", theme);
}

els.themeToggle.addEventListener("click", () => {
  const current = document.documentElement.getAttribute("data-theme");
  const next = current === "dark" ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", next);
  localStorage.setItem("pdf2jpg-theme", next);
});

// Core Rendering
async function renderPageToJpgBlob(pageNum, scale, quality, bgColor) {
  const page = await state.pdfDoc.getPage(pageNum);
  const viewport = page.getViewport({ scale });

  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.floor(viewport.width));
  canvas.height = Math.max(1, Math.floor(viewport.height));

  const ctx = canvas.getContext("2d", { alpha: false });
  ctx.fillStyle = bgColor;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  await page.render({ canvasContext: ctx, viewport }).promise;

  const blob = await new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("Canvas JPEG encoding failed."))),
      "image/jpeg",
      quality
    );
  });

  return {
    blob,
    width: canvas.width,
    height: canvas.height,
  };
}

async function renderThumbnail(pageNum, imgEl) {
  const page = await state.pdfDoc.getPage(pageNum);
  const baseViewport = page.getViewport({ scale: 1 });
  const thumbScale = Math.min(1.2, 340 / Math.max(1, baseViewport.width));
  const viewport = page.getViewport({ scale: thumbScale });

  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.floor(viewport.width));
  canvas.height = Math.max(1, Math.floor(viewport.height));

  const ctx = canvas.getContext("2d", { alpha: false });
  ctx.fillStyle = state.bgColor;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  await page.render({ canvasContext: ctx, viewport }).promise;
  imgEl.src = canvas.toDataURL("image/jpeg", 0.85);
}

async function computePageEstimate(pageNum) {
  const sig = getSettingsSignature();
  const existing = state.pageCaches.get(pageNum);
  if (existing && existing.signature === sig) {
    return existing;
  }

  const { blob, width, height } = await renderPageToJpgBlob(
    pageNum,
    state.scale,
    state.quality,
    state.bgColor
  );

  if (existing?.blobUrl) {
    URL.revokeObjectURL(existing.blobUrl);
  }

  const record = {
    blob,
    blobUrl: URL.createObjectURL(blob),
    sizeBytes: blob.size,
    width,
    height,
    signature: sig,
  };
  state.pageCaches.set(pageNum, record);
  return record;
}

function updateSummaryBar() {
  const count = state.selectedPages.size;
  els.selectedCountLabel.textContent = `${count} of ${state.numPages} page${state.numPages === 1 ? "" : "s"} selected`;
  els.convertAllBtn.disabled = count === 0 || state.isConverting;
  els.convertBtnText.textContent =
    count === 1 ? "Convert & Download JPG" : `Convert & Download ZIP (${count})`;

  let estimatedBytes = 0;
  let allCached = count > 0;
  const sig = getSettingsSignature();
  for (const p of state.selectedPages) {
    const cached = state.pageCaches.get(p);
    if (cached && cached.signature === sig) {
      estimatedBytes += cached.sizeBytes;
    } else {
      allCached = false;
    }
  }
  els.totalSizeLabel.textContent = allCached ? `~${formatBytes(estimatedBytes)}` : "";
}

function updateCardSelectionUI(pageNum) {
  const card = els.pagesGrid.querySelector(`[data-page="${pageNum}"]`);
  if (!card) return;
  const isSelected = state.selectedPages.has(pageNum);
  card.classList.toggle("selected", isSelected);
  const checkbox = card.querySelector(".page-select-check");
  if (checkbox) checkbox.checked = isSelected;
  const statusPill = card.querySelector('[data-role="status-pill"]');
  if (statusPill) statusPill.textContent = isSelected ? "Selected" : "Skipped";
}

function syncAllCardSelections() {
  for (let p = 1; p <= state.numPages; p++) {
    updateCardSelectionUI(p);
  }
  updateSummaryBar();
}

function createPageCard(pageNum) {
  const card = document.createElement("article");
  card.className = "page-card selected";
  card.dataset.page = String(pageNum);
  card.setAttribute("role", "listitem");

  card.innerHTML = `
    <div class="page-card-header">
      <label class="page-check-label">
        <input
          type="checkbox"
          class="page-select-check"
          checked
          aria-label="Select page ${pageNum} for conversion"
        />
        <span>Page ${pageNum}</span>
      </label>
      <span class="page-status-pill" data-role="status-pill">Selected</span>
    </div>
    <div class="page-thumb-wrap" tabindex="0" role="button" aria-label="Preview page ${pageNum}">
      <img alt="Page ${pageNum} thumbnail" />
    </div>
    <div class="page-card-footer">
      <div class="page-card-info">
        <div class="page-card-dim" data-role="dim">Rendering...</div>
        <div class="page-card-size" data-role="size">--</div>
      </div>
      <div class="page-card-actions">
        <button type="button" class="btn btn-secondary btn-xs" data-action="preview" title="Full-size preview">Preview</button>
        <button type="button" class="btn btn-primary btn-xs" data-action="download" title="Download page ${pageNum} as JPG">JPG</button>
      </div>
    </div>
  `;

  const checkbox = card.querySelector(".page-select-check");
  const statusPill = card.querySelector('[data-role="status-pill"]');
  checkbox.addEventListener("change", () => {
    if (checkbox.checked) {
      state.selectedPages.add(pageNum);
    } else {
      state.selectedPages.delete(pageNum);
    }
    card.classList.toggle("selected", checkbox.checked);
    if (statusPill) statusPill.textContent = checkbox.checked ? "Selected" : "Skipped";
    updateSummaryBar();
  });

  const thumbWrap = card.querySelector(".page-thumb-wrap");
  thumbWrap.addEventListener("click", () => openPreviewModal(pageNum));
  thumbWrap.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      openPreviewModal(pageNum);
    }
  });

  card.querySelector('[data-action="preview"]').addEventListener("click", () => {
    openPreviewModal(pageNum);
  });

  card.querySelector('[data-action="download"]').addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      const rec = await computePageEstimate(pageNum);
      updateCardMeta(pageNum, rec);
      triggerBlobDownload(rec.blob, buildOutputFilename(pageNum));
      updateSummaryBar();
    } catch (err) {
      showStatus(`Failed to export page ${pageNum}: ${err.message}`, "error");
    } finally {
      btn.disabled = false;
    }
  });

  return card;
}

function updateCardMeta(pageNum, record) {
  const card = els.pagesGrid.querySelector(`[data-page="${pageNum}"]`);
  if (!card) return;
  const dimEl = card.querySelector('[data-role="dim"]');
  const sizeEl = card.querySelector('[data-role="size"]');
  if (dimEl) dimEl.textContent = `${record.width} × ${record.height} px`;
  if (sizeEl) sizeEl.textContent = formatBytes(record.sizeBytes);
}

async function openPreviewModal(pageNum) {
  state.modalPageNum = pageNum;
  els.modalTitle.textContent = `Page ${pageNum} Preview`;
  els.modalMeta.textContent = "Rendering preview at selected DPI and quality...";
  els.modalImg.removeAttribute("src");
  els.previewModal.showModal();

  try {
    const rec = await computePageEstimate(pageNum);
    updateCardMeta(pageNum, rec);
    updateSummaryBar();
    if (state.modalPageNum !== pageNum) return;
    els.modalImg.src = rec.blobUrl;
    els.modalMeta.textContent = `${rec.width} × ${rec.height} px • ${formatBytes(rec.sizeBytes)} • Quality ${Math.round(state.quality * 100)}%`;
  } catch (err) {
    els.modalMeta.textContent = `Preview failed: ${err.message}`;
  }
}

els.modalCloseBtn.addEventListener("click", () => els.previewModal.close());
els.previewModal.addEventListener("click", (e) => {
  if (e.target === els.previewModal) els.previewModal.close();
});
els.modalDownloadBtn.addEventListener("click", async () => {
  if (!state.modalPageNum) return;
  const rec = await computePageEstimate(state.modalPageNum);
  triggerBlobDownload(rec.blob, buildOutputFilename(state.modalPageNum));
});

function promptForPassword(message) {
  return new Promise((resolve) => {
    els.passwordError.textContent = message;
    els.pdfPasswordInput.value = "";
    els.passwordModal.showModal();
    els.pdfPasswordInput.focus();

    const cleanup = () => {
      els.passwordForm.removeEventListener("submit", onSubmit);
      els.passwordCancelBtn.removeEventListener("click", onCancel);
      els.passwordModal.removeEventListener("cancel", onCancel);
    };

    const onSubmit = (e) => {
      e.preventDefault();
      const val = els.pdfPasswordInput.value;
      cleanup();
      els.passwordModal.close();
      resolve(val);
    };

    const onCancel = () => {
      cleanup();
      els.passwordModal.close();
      resolve(null);
    };

    els.passwordForm.addEventListener("submit", onSubmit);
    els.passwordCancelBtn.addEventListener("click", onCancel);
    els.passwordModal.addEventListener("cancel", onCancel);
  });
}

function clearCaches() {
  for (const rec of state.pageCaches.values()) {
    if (rec.blobUrl) URL.revokeObjectURL(rec.blobUrl);
  }
  state.pageCaches.clear();
}

async function loadPdfDocument(bytes, name, sizeBytes) {
  clearStatus();
  showStatus("Loading PDF document...", "info");

  try {
    const pdfjsLib = await getPdfJs();
    if (state.pdfDoc) {
      await state.pdfDoc.destroy();
      state.pdfDoc = null;
    }
    clearCaches();

    const loadingTask = pdfjsLib.getDocument({ data: bytes });
    loadingTask.onPassword = async (updatePassword, reason) => {
      const msg =
        reason === 2
          ? "Incorrect password. Please try again."
          : "This PDF is encrypted. Enter its password to open it locally.";
      const password = await promptForPassword(msg);
      if (password === null) {
        loadingTask.destroy();
        return;
      }
      updatePassword(password);
    };

    const doc = await loadingTask.promise;
    state.pdfDoc = doc;
    state.fileName = name;
    state.fileSizeBytes = sizeBytes;
    state.numPages = doc.numPages;

    const baseName = name.replace(/\.pdf$/i, "") || "document";
    state.prefix = baseName;
    els.filenamePrefix.value = baseName;
    els.pageRangeInput.value = "";

    state.selectedPages = new Set();
    for (let i = 1; i <= doc.numPages; i++) {
      state.selectedPages.add(i);
    }

    els.fileName.textContent = name;
    els.fileStats.textContent = `${doc.numPages} page${doc.numPages === 1 ? "" : "s"} • ${formatBytes(sizeBytes)}`;

    els.uploadSection.classList.add("hidden");
    els.workspaceSection.classList.remove("hidden");

    els.pagesGrid.innerHTML = "";
    const fragment = document.createDocumentFragment();
    for (let i = 1; i <= doc.numPages; i++) {
      fragment.appendChild(createPageCard(i));
    }
    els.pagesGrid.appendChild(fragment);
    updateSummaryBar();
    clearStatus();

    // Render thumbnails and initial estimates progressively without blocking UI
    for (let i = 1; i <= doc.numPages; i++) {
      if (state.pdfDoc !== doc) return;
      const card = els.pagesGrid.querySelector(`[data-page="${i}"]`);
      const img = card?.querySelector("img");
      if (img) {
        await renderThumbnail(i, img);
      }
      // Also compute initial size estimate for first 12 pages automatically
      if (i <= 12) {
        const rec = await computePageEstimate(i);
        if (state.pdfDoc !== doc) return;
        updateCardMeta(i, rec);
        updateSummaryBar();
      } else {
        const page = await doc.getPage(i);
        const vp = page.getViewport({ scale: state.scale });
        const dimEl = card?.querySelector('[data-role="dim"]');
        const sizeEl = card?.querySelector('[data-role="size"]');
        if (dimEl) dimEl.textContent = `${Math.floor(vp.width)} × ${Math.floor(vp.height)} px`;
        if (sizeEl) sizeEl.textContent = "On export";
      }
    }
  } catch (err) {
    if (err?.name === "PasswordException") {
      showStatus("PDF unlock cancelled.", "error");
      return;
    }
    showStatus(`Could not open PDF: ${err.message}`, "error");
  }
}

async function handleFile(file) {
  if (!file) return;
  if (file.type !== "application/pdf" && !/\.pdf$/i.test(file.name)) {
    showStatus("Please select a valid .pdf file.", "error");
    return;
  }
  const buffer = await file.arrayBuffer();
  await loadPdfDocument(new Uint8Array(buffer), file.name, file.size);
}

// Drag & drop + File input
els.browseBtn.addEventListener("click", (e) => {
  e.stopPropagation();
  els.fileInput.click();
});

els.sampleBtn.addEventListener("click", async (e) => {
  e.stopPropagation();
  const sampleBytes = createSamplePdfBytes();
  await loadPdfDocument(sampleBytes, "sample-3-pages.pdf", sampleBytes.byteLength);
});

els.changeFileBtn.addEventListener("click", () => {
  els.fileInput.value = "";
  els.fileInput.click();
});

els.fileInput.addEventListener("change", (e) => {
  const file = e.target.files?.[0];
  if (file) handleFile(file);
});

els.dropzone.addEventListener("click", () => els.fileInput.click());
els.dropzone.addEventListener("keydown", (e) => {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    els.fileInput.click();
  }
});

["dragenter", "dragover"].forEach((evt) => {
  els.dropzone.addEventListener(evt, (e) => {
    e.preventDefault();
    els.dropzone.classList.add("drag-over");
  });
});

["dragleave", "drop"].forEach((evt) => {
  els.dropzone.addEventListener(evt, (e) => {
    e.preventDefault();
    els.dropzone.classList.remove("drag-over");
  });
});

els.dropzone.addEventListener("drop", (e) => {
  const file = e.dataTransfer?.files?.[0];
  if (file) handleFile(file);
});

// Settings Controls
function invalidateEstimatesUI() {
  for (let i = 1; i <= state.numPages; i++) {
    const card = els.pagesGrid.querySelector(`[data-page="${i}"]`);
    const sizeEl = card?.querySelector('[data-role="size"]');
    if (sizeEl) sizeEl.textContent = "Recalculating...";
  }
  updateSummaryBar();
}

let refreshTimer = null;
function scheduleRefreshEstimates() {
  invalidateEstimatesUI();
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => refreshVisibleEstimates(), 220);
}

async function refreshVisibleEstimates() {
  if (!state.pdfDoc) return;
  const doc = state.pdfDoc;
  const limit = Math.min(state.numPages, 12);
  for (let i = 1; i <= limit; i++) {
    if (state.pdfDoc !== doc) return;
    const rec = await computePageEstimate(i);
    if (state.pdfDoc !== doc) return;
    updateCardMeta(i, rec);
    updateSummaryBar();
  }
}

els.dpiPresets.addEventListener("click", (e) => {
  const pill = e.target.closest(".pill");
  if (!pill) return;
  const scale = Number(pill.dataset.scale);
  if (!Number.isFinite(scale)) return;

  state.scale = scale;
  els.dpiSelect.value = String(scale);
  els.dpiPresets.querySelectorAll(".pill").forEach((p) => {
    p.classList.toggle("active", p === pill);
  });
  scheduleRefreshEstimates();
});

els.qualitySlider.addEventListener("input", () => {
  const pct = Number(els.qualitySlider.value);
  state.quality = pct / 100;
  els.qualityOutput.textContent = `${pct}%`;
  scheduleRefreshEstimates();
});

els.bgColor.addEventListener("input", () => {
  state.bgColor = els.bgColor.value;
  els.bgColorHex.textContent = els.bgColor.value.toLowerCase();
  scheduleRefreshEstimates();
});

els.filenamePrefix.addEventListener("input", () => {
  state.prefix = els.filenamePrefix.value;
});

els.reRenderBtn.addEventListener("click", async () => {
  if (!state.pdfDoc) return;
  clearCaches();
  for (let i = 1; i <= state.numPages; i++) {
    const rec = await computePageEstimate(i);
    updateCardMeta(i, rec);
    updateSummaryBar();
  }
});

// Page selection controls
els.applyRangeBtn.addEventListener("click", () => {
  try {
    state.selectedPages = parsePageRange(els.pageRangeInput.value, state.numPages);
    syncAllCardSelections();
    clearStatus();
  } catch (err) {
    showStatus(err.message, "error");
  }
});

els.pageRangeInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    els.applyRangeBtn.click();
  }
});

els.selectAllBtn.addEventListener("click", () => {
  for (let i = 1; i <= state.numPages; i++) state.selectedPages.add(i);
  syncAllCardSelections();
});

els.deselectAllBtn.addEventListener("click", () => {
  state.selectedPages.clear();
  syncAllCardSelections();
});

els.invertSelectionBtn.addEventListener("click", () => {
  for (let i = 1; i <= state.numPages; i++) {
    if (state.selectedPages.has(i)) state.selectedPages.delete(i);
    else state.selectedPages.add(i);
  }
  syncAllCardSelections();
});

// Batch Convert & Download
function setProgress(current, total, label) {
  const pct = total > 0 ? Math.round((current / total) * 100) : 0;
  els.progressLabel.textContent = label;
  els.progressPercent.textContent = `${pct}%`;
  els.progressFill.style.width = `${pct}%`;
  els.progressBarRole.setAttribute("aria-valuenow", String(pct));
}

els.cancelConvertBtn.addEventListener("click", () => {
  state.cancelRequested = true;
});

els.convertAllBtn.addEventListener("click", async () => {
  const pages = Array.from(state.selectedPages).sort((a, b) => a - b);
  if (pages.length === 0 || state.isConverting) return;

  state.isConverting = true;
  state.cancelRequested = false;
  clearStatus();
  els.convertAllBtn.disabled = true;
  els.progressWrap.classList.remove("hidden");
  setProgress(0, pages.length, "Starting conversion...");

  const startedAt = performance.now();

  try {
    if (pages.length === 1) {
      const p = pages[0];
      setProgress(0, 1, `Rendering page ${p}...`);
      const rec = await computePageEstimate(p);
      updateCardMeta(p, rec);
      setProgress(1, 1, "Complete!");
      triggerBlobDownload(rec.blob, buildOutputFilename(p));
      const elapsed = ((performance.now() - startedAt) / 1000).toFixed(2);
      showStatus(`Converted page ${p} to JPG (${formatBytes(rec.sizeBytes)}) in ${elapsed}s.`, "success");
      return;
    }

    const zipEntries = [];
    let totalBytes = 0;

    for (let idx = 0; idx < pages.length; idx++) {
      if (state.cancelRequested) {
        showStatus("Batch conversion cancelled.", "info");
        return;
      }

      const p = pages[idx];
      setProgress(idx, pages.length, `Converting page ${p} (${idx + 1}/${pages.length})...`);
      const rec = await computePageEstimate(p);
      updateCardMeta(p, rec);

      const arrayBuf = await rec.blob.arrayBuffer();
      zipEntries.push({
        name: buildOutputFilename(p),
        data: new Uint8Array(arrayBuf),
      });
      totalBytes += rec.sizeBytes;

      // Yield briefly to keep UI responsive on large documents
      await new Promise((r) => setTimeout(r, 0));
    }

    setProgress(pages.length, pages.length, "Packaging ZIP archive...");
    const zipBlob = buildZipBlob(zipEntries);
    const zipName = `${sanitizePrefix(state.prefix)}_jpgs.zip`;
    triggerBlobDownload(zipBlob, zipName);

    const elapsed = ((performance.now() - startedAt) / 1000).toFixed(2);
    showStatus(
      `Exported ${pages.length} JPG images (${formatBytes(totalBytes)}) into ${zipName} in ${elapsed}s.`,
      "success"
    );
  } catch (err) {
    showStatus(`Conversion failed: ${err.message}`, "error");
  } finally {
    state.isConverting = false;
    state.cancelRequested = false;
    els.progressWrap.classList.add("hidden");
    updateSummaryBar();
  }
});

initTheme();
