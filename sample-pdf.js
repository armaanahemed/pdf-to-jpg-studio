// Generates a valid 3-page PDF in memory for instant testing & demos.

function makePageStream(pageNum, title, accentRgb, subtitle) {
  const [r, g, b] = accentRgb;
  return [
    // Background band
    `${r} ${g} ${b} rg`,
    `0 700 612 92 re f`,
    // Accent card
    `0.95 0.96 0.98 rg`,
    `48 160 516 490 re f`,
    // Border around card
    `0.82 0.85 0.90 RG`,
    `1.5 w`,
    `48 160 516 490 re S`,
    // Decorative bar inside card
    `${r} ${g} ${b} rg`,
    `72 560 140 8 re f`,
    // Header text in white
    `BT`,
    `/F1 22 Tf`,
    `1 1 1 rg`,
    `48 738 Td`,
    `(${title}) Tj`,
    `ET`,
    // Body title
    `BT`,
    `/F1 18 Tf`,
    `0.08 0.11 0.17 rg`,
    `72 520 Td`,
    `(Sample Page ${pageNum} of 3) Tj`,
    `ET`,
    // Subtitle
    `BT`,
    `/F1 12 Tf`,
    `0.30 0.35 0.43 rg`,
    `72 485 Td`,
    `(${subtitle}) Tj`,
    `ET`,
    // Geometric sample shapes for DPI sharpness check
    `${r} ${g} ${b} rg`,
    `72 280 120 120 re f`,
    `0.12 0.16 0.24 rg`,
    `230 280 120 120 re S`,
    `BT`,
    `/F1 10 Tf`,
    `0.35 0.40 0.48 rg`,
    `72 200 Td`,
    `(Generated locally by PDF to JPG Studio - Page ${pageNum}) Tj`,
    `ET`,
  ].join("\n");
}

/**
 * Returns a Uint8Array containing a valid 3-page PDF document.
 */
export function createSamplePdfBytes() {
  const pagesSpec = [
    {
      title: "PDF to JPG Studio - Sample Document",
      rgb: [0.15, 0.39, 0.92],
      subtitle: "Test resolution scaling (72-300 DPI) and JPEG compression.",
    },
    {
      title: "High-Contrast Vector Graphics",
      rgb: [0.02, 0.59, 0.41],
      subtitle: "Inspect crisp edges and color fidelity across selected pages.",
    },
    {
      title: "Batch ZIP Export Ready",
      rgb: [0.85, 0.28, 0.18],
      subtitle: "Download individual JPG images or archive all pages in a ZIP.",
    },
  ];

  // Objects:
  // 1: Catalog
  // 2: Pages
  // 3: Font (Helvetica)
  // 4,5: Page 1 + Stream 1
  // 6,7: Page 2 + Stream 2
  // 8,9: Page 3 + Stream 3
  const objects = [];
  const pageRefs = [];

  objects.push(`1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`);
  const pagePlaceholderIdx = objects.length;
  objects.push(""); // placeholder for 2 0 obj
  objects.push(
    `3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n`
  );

  let nextId = 4;
  pagesSpec.forEach((spec, index) => {
    const pageId = nextId++;
    const contentId = nextId++;
    pageRefs.push(`${pageId} 0 R`);

    const streamBody = makePageStream(index + 1, spec.title, spec.rgb, spec.subtitle);
    objects.push(
      `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`
    );
    objects.push(
      `${contentId} 0 obj\n<< /Length ${streamBody.length} >>\nstream\n${streamBody}\nendstream\nendobj\n`
    );
  });

  objects[pagePlaceholderIdx] = `2 0 obj\n<< /Type /Pages /Kids [${pageRefs.join(" ")}] /Count ${pageRefs.length} >>\nendobj\n`;

  const header = "%PDF-1.4\n";
  let body = header;
  const offsets = [0];

  for (const obj of objects) {
    offsets.push(body.length);
    body += obj;
  }

  const xrefOffset = body.length;
  let xref = `xref\n0 ${objects.length + 1}\n`;
  xref += "0000000000 65535 f \n";
  for (let i = 1; i <= objects.length; i++) {
    const padded = String(offsets[i]).padStart(10, "0");
    xref += `${padded} 00000 n \n`;
  }

  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return new TextEncoder().encode(body + xref + trailer);
}
