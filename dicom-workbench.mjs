import {makeFrame,renderFrame,patientPoint} from './dicom-reslice.mjs';
import {createWorkbenchHistory} from './workbench-history.mjs';

export function createDicomWorkbench(onPoint){
  const names={axial:'Axial',coronal:'Coronal',sagittal:'Sagital',panoramic:'Panorâmica',telerx:'TeleRX simulada',transverse:'Transversal',suture:'Sutura palatina'};
  const dialog=document.createElement('dialog');dialog.className='dicom-workbench';
  dialog.innerHTML=`<header><div><small>EXAME DICOM</small><h2>Vistas e marcações</h2></div><div class="wb-header-actions"><button data-expand>Expandir janela</button><button data-close aria-label="Fechar vistas e marcações">Fechar ×</button></div></header>
    <div class="wb-review">Revisão profissional obrigatória <span>· Marcações nesta sessão. Exporte antes de atualizar.</span></div>
    <nav aria-label="Escolher imagem">${Object.entries(names).map(([key,name])=>`<button data-view="${key}">${name}</button>`).join('')}</nav>
    <div class="wb-layout"><section class="wb-stage" aria-label="Imagem e orientação">
      <div class="wb-guide" data-guide hidden><div><strong data-guide-title></strong><p data-guide-text></p></div><div class="wb-guide-actions"><button data-finish>Gerar vista</button><button data-cancel>Voltar aos cortes</button></div></div>
      <div class="wb-image-title"><strong data-image-title>Axial</strong><span data-image-meta></span></div>
      <div class="workbench-image"><canvas aria-label="Imagem do exame para marcações"></canvas><div data-empty hidden>Abra uma tomografia para visualizar o exame.</div></div>
      <output data-status role="status"></output>
    </section><aside class="wb-sidebar" aria-label="Ferramentas da imagem">
    <section class="wb-tool-section"><h3>Marcações</h3>
      <label>Ferramenta <select data-tool><option value="point">Ponto sincronizado</option><option value="distance">Distância (2 cliques)</option><option value="angle">Ângulo (3 cliques)</option><option value="line">Linha (2 cliques)</option></select></label>
      <div class="wb-history">
      <button data-undo disabled aria-label="Desfazer marcação" title="Desfazer (Ctrl+Z)"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M9 5 4 10l5 5M4 10h10a6 6 0 0 1 0 12"/></svg> Desfazer</button>
      <button data-redo disabled aria-label="Refazer marcação" title="Refazer (Ctrl+Shift+Z ou Ctrl+Y)"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="m15 5 5 5-5 5m5-5H10a6 6 0 0 0 0 12"/></svg> Refazer</button></div>
      <small>Ctrl+Z para desfazer · Ctrl+Shift+Z para refazer</small>
    </section><section class="wb-tool-section"><h3>Imagem</h3>
      <label><span data-position-label>Posição</span> <output data-position-value></output><input data-position type="range" min="0" max="1000" value="500"></label>
      <label>Contraste <input data-window type="range" min="1" max="10000" value="3000"></label>
      <label>Brilho <input data-level type="range" min="-4000" max="8000" value="500"></label>
      <label>Zoom <input data-zoom type="range" min="50" max="400" value="100"></label>
      <button data-fit>Ajustar imagem à janela</button>
    </section><section class="wb-tool-section"><h3>Referências anatômicas</h3>
      <button data-curve>Definir curva da arcada</button><button data-palate>Definir ENA e ENP</button>
      <small>Panorâmica e transversal usam a curva. Sutura usa ENA e ENP, conferidas pelo profissional.</small>
    </section><section class="wb-tool-section"><h3>Marcações desta vista</h3><ol data-measurements></ol><span data-no-marks>Nenhuma marcação nesta vista.</span><button data-export>Exportar marcações JSON</button></section>
    </aside></div>`;
  document.body.append(dialog);
  const get=s=>dialog.querySelector(s),canvas=get('canvas'),ctx=canvas.getContext('2d'),status=get('[data-status]');
  let volume=null,kind='axial',frame=null,image=null,curve=[],palate=[],editing='',pending=[],marks=[],revision=0,renderId=0,requestedView=null;
  const fraction=()=>Number(get('[data-position]').value)/1000;
  const history=createWorkbenchHistory();
  const snapshot=()=>structuredClone({kind,curve,palate,editing,pending,marks,revision,requestedView,position:get('[data-position]').value,tool:get('[data-tool]').value});
  const syncHistory=()=>{get('[data-undo]').disabled=!history.canUndo;get('[data-redo]').disabled=!history.canRedo;};
  function record(before){history.record(before,snapshot());syncHistory();}
  function travel(direction){
    const state=history[direction]();if(!state)return;
    ({kind,curve,palate,editing,pending,marks,revision,requestedView}=state);
    get('[data-position]').value=state.position;get('[data-tool]').value=state.tool;
    for(const b of dialog.querySelectorAll('[data-view]'))b.setAttribute('aria-pressed',String(b.dataset.view===kind));
    canvas.setAttribute('aria-label',names[kind]);syncHistory();
    // The 2D workbench owns the authoritative mark list. Keep every linked
    // representation (including the 3D overlay) in lockstep after undo/redo.
    onPoint(null,{marksChanged:true,marks:structuredClone(marks)});
    draw();
  }
  // Capture while this modal is open so the editor behind it does not undo too.
  document.addEventListener('keydown',event=>{
    if(!dialog.open||!(event.ctrlKey||event.metaKey)||event.altKey)return;
    const key=event.key.toLowerCase();if(key!=='z'&&key!=='y')return;
    event.stopImmediatePropagation();
    if(event.target instanceof Element&&event.target.closest('input,textarea,select,[contenteditable]:not([contenteditable="false"])'))return;
    event.preventDefault();travel(key==='y'||event.shiftKey?'redo':'undo');
  },true);
  function fitImage(){
    if(!frame)return;
    const area=get('.workbench-image');
    const available=Math.min(area.clientWidth,area.clientHeight*frame.width/frame.height);
    canvas.style.width=`${available*Number(get('[data-zoom]').value)/100}px`;
  }
  function syncControls(){
    const count=editing==='curve'?curve.length:palate.length;
    get('[data-guide]').hidden=!editing;
    get('[data-guide-title]').textContent=`Preparar ${names[requestedView]||names[kind]} · ${editing==='curve'?`${count} pontos na arcada`:`${count}/2 referências`}`;
    get('[data-guide-text]').textContent=editing==='curve'
      ?'No axial abaixo, escolha a altura dos dentes e clique em sequência ao longo da arcada (mínimo 3 pontos). Depois, gere a vista.'
      :count===0?'No sagital abaixo, escolha o corte e marque a espinha nasal anterior (ENA).':count===1?'Agora marque a espinha nasal posterior (ENP) neste mesmo corte.':'Confira ENA → ENP na imagem e gere o plano da sutura.';
    get('[data-finish]').disabled=editing==='curve'?count<3:count!==2;
    get('[data-finish]').textContent=`Gerar ${names[requestedView]||'vista'}`;
    get('[data-tool]').disabled=Boolean(editing)||!volume;
    get('[data-position]').disabled=kind==='telerx'||!volume||(editing==='palate'&&palate.length>0);
    get('[data-position-label]').textContent=kind==='transverse'?'Percorrer arcada':kind==='suture'?'Deslocamento do plano':'Posição do corte';
    get('[data-position-value]').textContent=kind==='suture'?`${((fraction()-.5)*40).toFixed(1)} mm`:`${Math.round(fraction()*100)}%`;
    get('[data-image-title]').textContent=editing?`${names[kind]} · marcação das referências`:names[kind];
    get('[data-image-meta]').textContent=volume?`${volume.dimensions.join(' × ')} · referencial de aquisição`:'';
    for(const b of dialog.querySelectorAll('[data-view]'))b.setAttribute('aria-pressed',String(b.dataset.view===(requestedView||kind)));
  }
  const key=()=>`${kind}:${['panoramic','telerx'].includes(kind)?0:fraction()}:${revision}`;
  function overlay(){
    syncControls();
    if(!image)return;
    ctx.putImageData(image,0,0);
    const line=(points,label,color='#ffcf66')=>{
      ctx.strokeStyle=color;ctx.fillStyle=color;ctx.lineWidth=2;
      ctx.beginPath();points.forEach((p,i)=>{const x=p[0]*(canvas.width-1),y=p[1]*(canvas.height-1);i?ctx.lineTo(x,y):ctx.moveTo(x,y);});ctx.stroke();
      for(const p of points){ctx.beginPath();ctx.arc(p[0]*(canvas.width-1),p[1]*(canvas.height-1),4,0,Math.PI*2);ctx.fill();}
      if(label&&points.length){ctx.font='14px sans-serif';ctx.fillText(label,Math.min(canvas.width-100,points[0][0]*canvas.width+7),Math.max(16,points[0][1]*canvas.height-7));}
    };
    const visible=marks.filter(m=>m.key===key());
    for(const m of visible)line(m.points,m.label);
    line(pending,'');
    if(kind==='axial'&&curve.length)line(curve.map(p=>[p[0]/frame.width,1-p[1]/frame.height]),'Arcada','#62cddd');
    if(kind==='sagittal'&&palate.length)line(palate.map(p=>[p[1]/frame.width,1-p[2]/frame.height]),'ENA → ENP','#62cddd');
    if(editing==='curve')curve.forEach((p,i)=>line([[p[0]/frame.width,1-p[1]/frame.height]],String(i+1),'#62cddd'));
    if(editing==='palate')palate.forEach((p,i)=>line([[p[1]/frame.width,1-p[2]/frame.height]],i?'ENP':'ENA','#62cddd'));
    // Share spatial reference points in other planar views when they intersect
    // the displayed plane. TeleRX references are rays, not invented points.
    if(!frame.curved){
      const origin=frame.map(0,0),u=frame.map(1,0).map((n,i)=>n-origin[i]),v=frame.map(0,1).map((n,i)=>n-origin[i]);
      for(const mark of marks.filter(m=>m.key!==key()))for(const p of mark.volumePoints||[]){
        const delta=p.map((n,i)=>n-origin[i]);
        const x=delta.reduce((s,n,i)=>s+n*u[i],0)/frame.width**2,y=delta.reduce((s,n,i)=>s+n*v[i],0)/frame.height**2;
        const distance=Math.hypot(...delta.map((n,i)=>n-x*u[i]-y*v[i]));
        if(x>=0&&x<=1&&y>=0&&y<=1&&(frame.projection||distance<=Math.max(...volume.spacing)/2))line([[x,y]],'Referência','#62cddd');
      }
    }
    const list=get('[data-measurements]');list.replaceChildren();
    get('[data-no-marks]').hidden=visible.length>0;
    for(const m of visible){const li=document.createElement('li');li.textContent=m.label;list.append(li);}
  }
  async function draw(){
    syncControls();
    const id=++renderId;frame=null;image=null;
    get('[data-measurements]').replaceChildren();get('[data-no-marks]').hidden=false;
    get('[data-empty]').hidden=true;canvas.hidden=false;
    ctx.clearRect(0,0,canvas.width,canvas.height);
    if(!volume){status.textContent='Abra uma tomografia DICOM para usar estas vistas.';get('[data-empty]').textContent=status.textContent;get('[data-empty]').hidden=false;canvas.hidden=true;return;}
    status.textContent='Calculando a vista…';
    await new Promise(resolve=>setTimeout(resolve,0));
    if(id!==renderId)return;
    try{
      frame=makeFrame(volume,kind,fraction(),curve,palate);
      // Limit display pixels only; sample from the original volume in mm.
      const size=Math.max(32,Math.round(Math.min(kind==='telerx'?240:420,600*frame.width/frame.height)));
      const result=renderFrame(volume,frame,size,Number(get('[data-window]').value),Number(get('[data-level]').value));
      canvas.width=result.width;canvas.height=result.height;
      image=new ImageData(result.data,result.width,result.height);
      fitImage();
      status.textContent=editing==='curve'?'Clique ao longo da arcada no axial, em sequência; conclua com pelo menos 3 pontos.':editing==='palate'?'Marque ENA e depois ENP no mesmo corte sagital. Confira as referências anatômicas.':
        kind==='telerx'?'TeleRX simulada por projeção média lateral do CBCT. Cada clique vira um raio 3D no volume; a profundidade exata continua ambígua e exige conferência.':
        kind==='panoramic'?'Panorâmica por curva manual. Cada clique é convertido para a coordenada 3D correspondente no volume; a imagem não cria espessura fora dos dados adquiridos.':
        kind==='suture'?'Plano orientado pelas referências ENA–ENP. Posição desloca ±20 mm; não identifica ou classifica automaticamente a sutura.':
        kind==='transverse'?'Corte perpendicular ao segmento da curva manual. Posição percorre a arcada.':`${names[kind]} no referencial de aquisição. Clique para marcar e sincronizar a posição nos cortes do editor.`;
      overlay();
    }catch(error){frame=null;image=null;canvas.hidden=true;status.textContent=error.message;get('[data-empty]').textContent=`Não foi possível gerar esta vista. ${error.message} Use as referências anatômicas ao lado para ajustar.`;get('[data-empty]').hidden=false;}
  }
  function choose(next){kind=next;pending=[];for(const b of dialog.querySelectorAll('[data-view]'))b.setAttribute('aria-pressed',String(b.dataset.view===kind));canvas.setAttribute('aria-label',names[kind]);draw();}
  function prepare(target,restart=false){
    const before=snapshot();requestedView=target;
    editing=target==='suture'?'palate':'curve';
    if(restart){if(editing==='curve')curve=[];else palate=[];revision++;}
    get('[data-position]').value='500';
    // Resume a partially marked palate on the same sagittal slice.
    if(editing==='palate'&&palate.length&&volume)get('[data-position]').value=String(Math.round(1000*palate[0][0]/((volume.dimensions[0]-1)*volume.spacing[0])));
    choose(editing==='curve'?'axial':'sagittal');record(before);
  }
  function selectView(next){
    if(['panoramic','transverse'].includes(next)&&curve.length<3){prepare(next);return;}
    if(next==='suture'&&palate.length!==2){prepare(next);return;}
    editing='';requestedView=null;choose(next);
  }
  dialog.addEventListener('click',e=>{const button=e.target.closest('[data-view]');if(button)selectView(button.dataset.view);});
  get('[data-close]').onclick=()=>dialog.close();
  dialog.addEventListener('close',()=>{
    dialog.classList.remove('is-expanded');
    get('[data-expand]').textContent='Expandir janela';
  });
  get('[data-curve]').onclick=()=>prepare(requestedView==='transverse'||kind==='transverse'?'transverse':'panoramic',true);
  get('[data-palate]').onclick=()=>prepare('suture',true);
  get('[data-cancel]').onclick=()=>{const before=snapshot();editing='';requestedView=null;choose(kind);record(before);};
  get('[data-finish]').onclick=()=>{
    if(editing==='curve'&&curve.length<3){status.textContent='Marque pelo menos três pontos ao longo da arcada.';return;}
    if(editing==='palate'&&palate.length!==2){status.textContent='Marque as duas referências: ENA e ENP.';return;}
    const next=requestedView||kind;
    try{makeFrame(volume,next,.5,curve,palate);}catch(error){status.textContent=error.message;return;}
    const before=snapshot();editing='';requestedView=null;get('[data-position]').value='500';choose(next);record(before);
  };
  for(const name of ['position','window','level'])get(`[data-${name}]`).oninput=()=>{pending=[];draw();};
  get('[data-tool]').onchange=()=>{pending=[];overlay();};
  get('[data-zoom]').oninput=fitImage;
  get('[data-expand]').onclick=()=>{const expanded=dialog.classList.toggle('is-expanded');get('[data-expand]').textContent=expanded?'Restaurar tamanho':'Expandir janela';fitImage();};
  get('[data-fit]').onclick=()=>{get('[data-zoom]').value='100';get('.workbench-image').scrollTo(0,0);fitImage();};
  window.addEventListener('resize',()=>{if(dialog.open)fitImage();});
  get('[data-undo]').onclick=()=>travel('undo');
  get('[data-redo]').onclick=()=>travel('redo');
  canvas.onclick=e=>{
    if(!frame||!image)return;
    const box=canvas.getBoundingClientRect(),uv=[Math.max(0,Math.min(1,(e.clientX-box.left)/box.width)),Math.max(0,Math.min(1,(e.clientY-box.top)/box.height))],p=frame.map(...uv);
    if(!frame.projection&&p.some((n,i)=>n<0||n>(volume.dimensions[i]-1)*volume.spacing[i])){status.textContent='Ponto fora do volume adquirido.';return;}
    const before=snapshot();
    if(editing==='curve'){if(!curve.length||Math.hypot(...p.map((n,i)=>n-curve.at(-1)[i]))>.1){curve.push(p);revision++;record(before);}overlay();return;}
    if(editing==='palate'){if(palate.length<2){if(palate.length)p[0]=palate[0][0];palate.push(p);revision++;record(before);}overlay();return;}
    const tool=get('[data-tool]').value;pending.push(uv);
    if(!frame.projection)onPoint(p,{voxel:p.map((n,i)=>n/volume.spacing[i]),view:kind,tool,pointIndex:pending.length-1,reviewRequired:true});
    const needed=tool==='point'?1:tool==='angle'?3:2;
    if(pending.length===needed){
      const pts=pending.map(([x,y])=>[x*frame.width,y*frame.height]);
      let label='Ponto de referência';
      if(tool==='distance')label=`${Math.hypot(pts[1][0]-pts[0][0],pts[1][1]-pts[0][1]).toFixed(2)} mm${frame.curved?' · imagem desdobrada':frame.projection?' · projeção; raios 3D':''}`;
      if(tool==='angle'){
        const a=pts[0].map((n,i)=>n-pts[1][i]),b=pts[2].map((n,i)=>n-pts[1][i]),den=Math.hypot(...a)*Math.hypot(...b);
        if(den<1e-8){pending=[];record(before);status.textContent='Use três pontos distintos para medir o ângulo.';overlay();return;}
        label=`${(Math.acos(Math.max(-1,Math.min(1,(a[0]*b[0]+a[1]*b[1])/den)))*180/Math.PI).toFixed(1)}°${frame.curved?' · imagem desdobrada':frame.projection?' · projeção; raios 3D':''}`;
      }
      if(tool==='line')label='Linha de referência';
      const projectionRays=frame.projection?pending.map(uv=>frame.projectionRay(...uv)):null;
      const completedMark={key:key(),view:kind,position:fraction(),tool,label,points:pending.map(p=>p.slice()),volumePoints:frame.projection?null:pending.map(uv=>frame.map(...uv)),patientPoints:frame.projection?null:pending.map(uv=>patientPoint(volume,frame.map(...uv))),projection:Boolean(frame.projection),projectionRays,requiresProfessionalReview:true};
      marks.push(completedMark);
      onPoint(null,{completedMark,marksChanged:true,marks:structuredClone(marks)});
      pending=[];
    }
    record(before);overlay();
  };
  get('[data-export]').onclick=()=>{
    const blob=new Blob([JSON.stringify({version:1,review:'Revisão profissional obrigatória; marcações não são certificação clínica.',dimensions:volume?.dimensions,spacing:volume?.spacing,origin:volume?.origin,directions:volume?.directions,curve,palate,marks},null,2)],{type:'application/json'});
    const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='marcacoes-dicom.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  };
  return {setVolume(next){volume=next;curve=[];palate=[];marks=[];pending=[];editing='';requestedView=null;revision++;renderId++;frame=null;image=null;history.clear();syncHistory();onPoint(null,{marksChanged:true,marks:[]});ctx.clearRect(0,0,canvas.width,canvas.height);if(dialog.open)draw();},open(view='axial',position){
    editing='';requestedView=null;
    dialog.classList.remove('is-expanded');
    get('[data-expand]').textContent='Expandir janela';
    if(Number.isFinite(position))get('[data-position]').value=String(Math.round(position*1000));
    if(!dialog.open)dialog.showModal();
    selectView(view);
  }};
}
