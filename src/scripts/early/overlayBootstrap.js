(() => {
  const current = document.currentScript;
  const overlay = document.querySelector('[data-v2-page-transition]');
  if (!(overlay instanceof HTMLElement)) return;
  const sheet = overlay.querySelector('[data-v2-page-sheet]');
  if (!(sheet instanceof HTMLElement)) return;

  const html = document.documentElement;
  const variant = html.dataset.v2PageVariant;
  if (variant === 'h3' || variant === 'calm') {
    overlay.dataset.v2PageVariant = variant;
  }

  if (variant !== 'calm') {
    const template = document.querySelector('[data-v2-page-h3-template]');
    if (template instanceof HTMLTemplateElement) {
      sheet.append(template.content.cloneNode(true));
    }
    const label = sheet.querySelector('[data-v2-page-label]');
    if (label instanceof HTMLElement) {
      const value = Array.from(
        String(html.dataset.v2PageTransitionLabel || '')
          .replace(/[\u0000-\u001f\u007f]/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
      ).slice(0, 80).join('');
      label.textContent = value;
      if (value) html.dataset.v2PageOverlayReady = 'true';
    }
  } else {
    html.dataset.v2PageOverlayReady = 'true';
  }

  document.querySelector('[data-v2-page-bootstrap-overlay]')?.remove();
  current?.remove();
})();
