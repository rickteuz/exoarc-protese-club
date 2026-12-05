// Duotone precision CAD/clinical iconography. Existing labels remain the accessible names.
const ICON_MARKUP = {
  // 3D Volumetric cube / DICOM scan with internal axial slice
  model: `
    <polygon points="12,2.8 20.2,7.4 12,12 3.8,7.4" fill="currentColor" fill-opacity="0.18"/>
    <path d="M12 2.8 20.2 7.4v9.2L12 21.2 3.8 16.6V7.4L12 2.8Z" stroke="currentColor" stroke-width="1.55" stroke-linejoin="round"/>
    <path d="M3.8 7.4 12 12l8.2-4.6M12 12v9.2" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M7.2 14.3 12 17l4.8-2.7" stroke="currentColor" stroke-width="1.2" stroke-opacity="0.55" stroke-linecap="round" stroke-linejoin="round"/>
  `,
  // Prosthetic arch / bar structure with cross-section thickness
  structure: `
    <path d="M4.2 15.6C4.2 10.2 7.4 6.2 12 6.2s7.8 4 7.8 9.4c0 1.4-1 2.4-2.3 2.4-1.2 0-2-.8-2.2-2-.4-2.6-1.5-4.3-3.3-4.3S9.1 13.4 8.7 16c-.2 1.2-1 2-2.2 2-1.3 0-2.3-1-2.3-2.4Z" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.55" stroke-linejoin="round"/>
    <circle cx="6.5" cy="15.4" r="1.15" fill="currentColor"/>
    <circle cx="12" cy="8.9" r="1.15" fill="currentColor"/>
    <circle cx="17.5" cy="15.4" r="1.15" fill="currentColor"/>
  `,
  // Anatomical dental arch / jaw articulation
  jaw: `
    <path d="M4.5 9.2C4.5 15.6 7.7 19.6 12 19.6s7.5-4 7.5-10.4c0-1.6-1.1-2.6-2.6-2.6H7.1c-1.5 0-2.6 1-2.6 2.6Z" fill="currentColor" fill-opacity="0.14" stroke="currentColor" stroke-width="1.55" stroke-linejoin="round"/>
    <path d="M7.6 6.6v3.4c0 .7.5 1.2 1.2 1.2h.9c.7 0 1.2-.5 1.2-1.2V6.6m2.2 0v3.4c0 .7.5 1.2 1.2 1.2h.9c.7 0 1.2-.5 1.2-1.2V6.6" stroke="currentColor" stroke-width="1.35" stroke-linecap="round"/>
    <path d="M8.5 15.4c1 .9 2.2 1.4 3.5 1.4s2.5-.5 3.5-1.4" stroke="currentColor" stroke-width="1.35" stroke-opacity="0.65" stroke-linecap="round"/>
  `,
  // Isometric 3D mesh layers with duotone top plane
  layers: `
    <polygon points="12,3.4 20.4,7.8 12,12.2 3.6,7.8" fill="currentColor" fill-opacity="0.22" stroke="currentColor" stroke-width="1.55" stroke-linejoin="round"/>
    <path d="M3.6 12.2 12 16.6l8.4-4.4" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M3.6 16.4 12 20.8l8.4-4.4" stroke="currentColor" stroke-width="1.55" stroke-opacity="0.68" stroke-linecap="round" stroke-linejoin="round"/>
  `,
  // Precision optical viewport eye / camera views
  eye: `
    <path d="M2.4 12s3.6-6.4 9.6-6.4S21.6 12 21.6 12s-3.6 6.4-9.6 6.4S2.4 12 2.4 12Z" fill="currentColor" fill-opacity="0.14" stroke="currentColor" stroke-width="1.55" stroke-linejoin="round"/>
    <circle cx="12" cy="12" r="3.4" fill="currentColor" fill-opacity="0.22" stroke="currentColor" stroke-width="1.55"/>
    <circle cx="12" cy="12" r="1.2" fill="currentColor"/>
  `,
  // Import 3D STL model tray
  upload: `
    <path d="M4 15.2v2.6A2.2 2.2 0 0 0 6.2 20h11.6a2.2 2.2 0 0 0 2.2-2.2v-2.6" fill="currentColor" fill-opacity="0.12" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M12 15.2V4.2m-4.2 4.1L12 4.1l4.2 4.2" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>
  `,
  // Dimensional caliper / width & thickness sizing
  size: `
    <rect x="4" y="9" width="16" height="6" rx="1.5" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.5"/>
    <path d="M4 5.5h16M7 3.5 4.2 5.5 7 7.5M17 3.5l2.8 2-2.8 2M8.5 9v2.4M12 9v3.2M15.5 9v2.4" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"/>
  `,
  // CAD Bezier spline curve with tangent handles and nodes
  curve: `
    <path d="M4.5 18.5C4.5 11.2 10.5 13 13 9.5c1.5-2.1 2.8-4 6.5-4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>
    <path d="M4.5 18.5V12.5M19.5 5.5h-5" stroke="currentColor" stroke-width="1.15" stroke-opacity="0.5" stroke-dasharray="2 2" stroke-linecap="round"/>
    <circle cx="4.5" cy="18.5" r="2.1" fill="currentColor" fill-opacity="0.25" stroke="currentColor" stroke-width="1.5"/>
    <circle cx="19.5" cy="5.5" r="2.1" fill="currentColor" fill-opacity="0.25" stroke="currentColor" stroke-width="1.5"/>
    <circle cx="12.2" cy="11.2" r="1.4" fill="currentColor"/>
  `,
  // Concentric washer & countersunk screw bore
  hole: `
    <circle cx="12" cy="12" r="8.2" fill="currentColor" fill-opacity="0.15" stroke="currentColor" stroke-width="1.55"/>
    <circle cx="12" cy="12" r="4.6" fill="none" stroke="currentColor" stroke-width="1.35" stroke-opacity="0.72"/>
    <circle cx="12" cy="12" r="1.8" fill="currentColor"/>
    <path d="M12 2.2v2.4M12 19.4v2.4M2.2 12h2.4M19.4 12h2.4" stroke="currentColor" stroke-width="1.35" stroke-linecap="round"/>
  `,
  // 3D translation gizmo with solid arrowheads
  move: `
    <path d="M12 3.8v16.4M3.8 12h16.4" stroke="currentColor" stroke-width="1.55" stroke-linecap="round"/>
    <polygon points="12,2.4 9.5,5.8 14.5,5.8" fill="currentColor"/>
    <polygon points="12,21.6 9.5,18.2 14.5,18.2" fill="currentColor"/>
    <polygon points="2.4,12 5.8,9.5 5.8,14.5" fill="currentColor"/>
    <polygon points="21.6,12 18.2,9.5 18.2,14.5" fill="currentColor"/>
    <circle cx="12" cy="12" r="2.1" fill="currentColor" fill-opacity="0.25" stroke="currentColor" stroke-width="1.4"/>
  `,
  // Clinical review & protocol verification shield/checklist
  review: `
    <rect x="4.5" y="3.5" width="15" height="17" rx="2.6" fill="currentColor" fill-opacity="0.14" stroke="currentColor" stroke-width="1.55"/>
    <path d="M8.2 10.6 10.7 13.1 15.8 8" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M8.5 16.4h7" stroke="currentColor" stroke-width="1.45" stroke-opacity="0.7" stroke-linecap="round"/>
  `,
  // Realistic surgical titanium bone screw
  pin: `
    <path d="M7.2 3.4h9.6c.7 0 1.2.5 1.2 1.2v1.6c0 .8-.5 1.5-1.3 1.7l-1.9.6v8.2L12 21l-2.8-4.3V8.5l-1.9-.6C6.5 7.7 6 7 6 6.2V4.6c0-.7.5-1.2 1.2-1.2Z" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/>
    <path d="M9.6 5.6h4.8M9.2 10.4l5.6-1M9.2 13.3l5.6-1M9.5 16.1l5-.9" stroke="currentColor" stroke-width="1.35" stroke-linecap="round"/>
  `,
  // Export STL download
  download: `
    <path d="M4 15.2v2.6A2.2 2.2 0 0 0 6.2 20h11.6a2.2 2.2 0 0 0 2.2-2.2v-2.6" fill="currentColor" fill-opacity="0.12" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M12 4.2v10.8m-4.2-4.1L12 15.1l4.2-4.2" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>
  `,
  // Fit / frame 3D camera
  focus: `
    <path d="M4 8.5V5.6A1.6 1.6 0 0 1 5.6 4h2.9M15.5 4h2.9A1.6 1.6 0 0 1 20 5.6v2.9M4 15.5v2.9A1.6 1.6 0 0 0 5.6 20h2.9M15.5 20h2.9a1.6 1.6 0 0 0 1.6-1.6v-2.9" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>
    <circle cx="12" cy="12" r="3" fill="currentColor" fill-opacity="0.22" stroke="currentColor" stroke-width="1.5"/>
  `,
};

function decorate(element, name) {
  if (!element || element.querySelector(':scope > svg')) return;
  const markup = ICON_MARKUP[name];
  if (!markup) return;
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('sidebar-icon');
  svg.innerHTML = markup;
  element.prepend(svg);
  element.classList.add('has-sidebar-icon');
}

export function decorateSidebars() {
  const headings = new Map([
    ['Modelo', 'model'],
    ['Abertura da boca', 'jaw'],
    ['Camadas visíveis', 'layers'],
    ['Vista do modelo', 'eye'],
    ['Modelo de origem', 'upload'],
    ['Planejamento', 'structure'],
    ['Estrutura', 'structure'],
    ['Pinos e pontos', 'pin'],
    ['Tamanho da estrutura', 'size'],
    ['Curvas da estrutura', 'curve'],
    ['Encaixe e furos', 'hole'],
    ['Posição da estrutura', 'move'],
    ['Revisão e Protocolo', 'review'],
  ]);
  document.querySelectorAll('.sidebar h1,.sidebar h2,.sidebar h3').forEach((el) => {
    const icon = headings.get(el.textContent.trim());
    if (icon) decorate(el, icon);
  });
  for (const [selector, icon] of [
    ['#structureTab', 'structure'],
    ['#pinsTab', 'pin'],
    ['#fitBtn', 'focus'],
    ['#quickInsertPin', 'pin'],
    ['#movePlate', 'move'],
    ['#exportProtocol', 'review'],
    ['#exportReport', 'download'],
  ]) {
    decorate(document.querySelector(selector), icon);
  }
  const importTitle = document.querySelector('#dropZone strong');
  decorate(importTitle, 'upload');
  const railIcons = {
    source: 'upload',
    layers: 'layers',
    views: 'eye',
    jaw: 'jaw',
    dicom: 'model',
    structure: 'structure',
    curve: 'curve',
    fit: 'hole',
    position: 'move',
    review: 'review',
  };
  document.querySelectorAll('[data-side-action]').forEach((button) => {
    const label = button.getAttribute('title');
    button.setAttribute('aria-label', label);
    button.setAttribute('aria-expanded', 'false');
    const tooltip = button.querySelector('small');
    if (tooltip) tooltip.textContent = label;
    button.querySelector('span')?.remove();
    decorate(button, railIcons[button.dataset.sideAction]);
  });
}
