// Decorative symbols: existing labels remain the accessible names.
const icons={
  model:'M12 3 3 8l9 5 9-5-9-5ZM3 8v8l9 5 9-5V8M12 13v8',
  jaw:'M4 9c1 6 4 9 8 9s7-3 8-9M5 8h14M8 8v3m4-3v3m4-3v3',
  layers:'m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5',
  eye:'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Zm10-3a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z',
  upload:'M12 16V3m-4 4 4-4 4 4M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4',
  size:'M4 7h16M4 17h16M7 4 4 7l3 3m10-6 3 3-3 3M7 14l-3 3 3 3m10-6 3 3-3 3',
  curve:'M3 19C8 19 7 5 14 5h7M17 2l4 3-4 3',
  hole:'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 6a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z',
  move:'M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3',
  review:'M5 4h14v16H5zM8 9l2 2 4-4M8 16h8',
  pin:'M8 3h8l-1 5 3 3v2h-5v7l-1 2-1-2v-7H6v-2l3-3-1-5Z',
  download:'M12 3v12m-4-4 4 4 4-4M4 17v3h16v-3',
  focus:'M4 9V4h5m6 0h5v5M4 15v5h5m6 0h5v-5M12 8v8m-4-4h8'
};
function decorate(element,name){
  if(!element||element.querySelector(':scope > .sidebar-icon'))return;
  const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg'),path=document.createElementNS(ns,'path');
  svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');svg.classList.add('sidebar-icon');path.setAttribute('d',icons[name]);svg.append(path);element.prepend(svg);element.classList.add('has-sidebar-icon');
}
export function decorateSidebars(){
  const headings=new Map([['Modelo','model'],['Abertura da boca','jaw'],['Camadas visíveis','layers'],['Vista do modelo','eye'],['Modelo de origem','upload'],['Planejamento','model'],['Estrutura','model'],['Pinos e pontos','pin'],['Tamanho da estrutura','size'],['Curvas da estrutura','curve'],['Encaixe e furos','hole'],['Posição da estrutura','move'],['Revisão e Protocolo','review']]);
  document.querySelectorAll('.sidebar h1,.sidebar h2,.sidebar h3').forEach(el=>{const icon=headings.get(el.textContent.trim());if(icon)decorate(el,icon);});
  for(const [selector,icon] of [['#structureTab','model'],['#pinsTab','pin'],['#fitBtn','focus'],['#quickInsertPin','pin'],['#movePlate','move'],['#exportProtocol','review'],['#exportReport','download']])decorate(document.querySelector(selector),icon);
  const importTitle=document.querySelector('#dropZone strong');decorate(importTitle,'upload');
  const railIcons={source:'upload',layers:'layers',views:'eye',jaw:'jaw',dicom:'model',pins:'pin',structure:'model',curve:'curve',fit:'hole',position:'move',review:'review'};
  document.querySelectorAll('[data-side-action]').forEach(button=>{
    const label=button.getAttribute('title');
    button.setAttribute('aria-label',label);
    button.setAttribute('aria-expanded','false');
    const tooltip=button.querySelector('small');if(tooltip)tooltip.textContent=label;
    button.querySelector('span')?.remove();
    decorate(button,railIcons[button.dataset.sideAction]);
  });
}
