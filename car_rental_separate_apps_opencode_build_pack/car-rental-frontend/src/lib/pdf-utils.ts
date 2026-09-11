import html2pdf from 'html2pdf.js';

/**
 * Utility functions for exporting documents as genuine PDF binary files (.pdf)
 * and triggering browser native print.
 */

export async function downloadElementAsPdf(elementId: string, filename: string, title = 'Document') {
  const element = document.getElementById(elementId);

  if (!element) {
    console.warn(`Element #${elementId} not found. Triggering window.print fallback.`);
    window.print();
    return;
  }

  const cleanFilename = filename.endsWith('.pdf') ? filename : `${filename}.pdf`;

  // Clone element into offscreen white canvas container fitted for standard A4 printable area
  const clone = element.cloneNode(true) as HTMLElement;
  clone.style.width = '720px';
  clone.style.maxWidth = '720px';
  clone.style.minWidth = '720px';
  clone.style.boxSizing = 'border-box';
  clone.style.margin = '0 auto';
  clone.style.background = '#ffffff';
  clone.style.color = '#0f172a';

  const container = document.createElement('div');
  container.style.position = 'fixed';
  container.style.left = '-9999px';
  container.style.top = '0';
  container.style.width = '720px';
  container.style.background = '#ffffff';
  container.appendChild(clone);
  document.body.appendChild(container);

  const marginTuple: [number, number, number, number] = [8, 8, 8, 8];

  const opt = {
    margin: marginTuple,
    filename: cleanFilename,
    image: { type: 'jpeg', quality: 0.98 },
    html2canvas: {
      scale: 2,
      useCORS: true,
      logging: false,
      backgroundColor: '#ffffff',
      scrollX: 0,
      scrollY: 0,
      windowWidth: 720,
    },
    jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' },
    pagebreak: { mode: ['avoid-all', 'css', 'legacy'] },
  };

  try {
    const pdfWorker = typeof html2pdf === 'function' ? html2pdf() : (html2pdf as any).default ? (html2pdf as any).default() : (window as any).html2pdf();
    await pdfWorker.set(opt).from(clone).save();
  } catch (err) {
    console.error('Failed to generate PDF via html2pdf:', err);
    window.print();
  } finally {
    if (document.body.contains(container)) {
      document.body.removeChild(container);
    }
  }
}

export function printDocument() {
  window.print();
}


