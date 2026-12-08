import {makeSegmentFrame,renderFrame as renderGingivaReviewFrame} from './dicom-reslice.mjs';
import {sampleDicom} from './dicom-volume.mjs';
import {createVolumeLayer} from './dicom-render.mjs?v=6';
import {applyLayerOpacity,acquisitionSummary} from './dicom-display-model.mjs';
import {calculatePairErrors,fitRigidRegistration} from './surface-registration.mjs';
import {matchPatientAssets} from './dicom-patient-match.mjs';
import {voxelToDicomLayerPosition,dicomLayerPositionToVoxel} from './dicom-layer-coordinate.mjs';
import * as THREE from 'three';
import {createDicomWorkbench} from './dicom-workbench.mjs?v=3';
import {findDicomSurface,setObjectWorldMatrix,rigidMatrix,relativePoses,relativePosesMatch,spatialRecordMatches} from './dicom-registration.mjs';
import {voxelSampleMesh,transformPoint} from './dicom-auto-registration.mjs';
import {physicalPointsToLayerPoints,markingSegments} from './dicom-markings.mjs';
import {isBoneThicknessSegment} from './gingiva-thickness.mjs';
import {isNerveSegment} from './dicom-seg.mjs';

const dialog=document.querySelector('#dicomExam');
const sliceDock=document.querySelector('#dicomSliceDock');
const sliceDockContent=document.querySelector('#dicomSliceDockContent');
const sliceDockHint=document.querySelector('#dicomSliceDockHint');
const openSlicesButton=document.querySelector('#dicomOpenSlices');
const closeSlicesButton=document.querySelector('#closeDicomSlices');
const viewSwitch=dialog.querySelector('.dicom-view-switch');
const fileInput=dialog.querySelector('#dicomArchive');
const seriesSelect=dialog.querySelector('#dicomSeries');
const status=dialog.querySelector('#dicomStatus');
const grid=dialog.querySelector('#dicomGrid');
const host=dialog.querySelector('#dicomRender');
const viewport=document.querySelector('#viewport');
const stageControls=document.querySelector('#dicomStageControls');
const stageSeriesMount=document.querySelector('#dicomStageSeriesMount');
const stageStatusMount=document.querySelector('#dicomStageStatusMount');
const stageAdjustMount=document.querySelector('#dicomStageAdjustMount');
const stageImport=document.querySelector('#dicomStageImport');
const stageToggle=document.querySelector('#dicomStageToggle');
const stageBody=document.querySelector('#dicomStageBody');
const transformControls=document.querySelector('#dicomTransformControls');
const alignControlsMount=document.querySelector('#dicomAlignControlsMount');
const transformHint=document.querySelector('#dicomTransformHint');
const selectionControls=document.querySelector('#dicomSelectionControls');
const selectionQuickButton=document.querySelector('#dicomSelectionQuick');
const selectionModeButton=document.querySelector('#dicomSelectionMode');
const moveSelectionButton=document.querySelector('#dicomMoveSelection');
const selectionStatus=document.querySelector('#dicomSelectionStatus');
const selectionMarquee=document.querySelector('#dicomSelectionMarquee');
const dicomLayerControl=document.querySelector('#dicomLayerControl');
const dicomVisibleToggle=document.querySelector('#dicomVisibleToggle');
const dicomOpacityRange=document.querySelector('#dicomOpacityRange');
const dicomFooterToggle=document.querySelector('#dicomFooterToggle');
const dicomSlicesFooterToggle=document.querySelector('#dicomSlicesFooterToggle');
const dicomViewPicker=document.querySelector('#dicomViewPicker');
const dicomViewPickerSelect=document.querySelector('#dicomViewPickerSelect');
const openDicomStage=document.querySelector('#openDicomStage');
const closeStage=document.querySelector('#closeDicomStage');
const openCombinedButton=document.querySelector('#openDicomAndScan');
const combinedFilesInput=document.querySelector('#dicomAndScanFiles');
const boneLayerToggle=document.querySelector('#dicomBoneLayer');
const softTissueLayerToggle=document.querySelector('#dicomSoftTissueLayer');
const softTissueOpacity=document.querySelector('#dicomSoftOpacity');
const softTissueOpacityValue=document.querySelector('#dicomSoftOpacityValue');
const layerLockToggle=document.querySelector('#dicomLayerLock');
const modelLayerToggle=document.querySelector('#dicomModelLayer');
const nerveLayerToggle=document.querySelector('#dicomNerveLayer');
const alignMode=document.querySelector('#dicomAlignMode');
const alignTarget=document.querySelector('#dicomAlignTarget');
const alignToggle=document.querySelector('#dicomAlignToggle');
const traceNerveButton=document.querySelector('#dicomTraceNerve');
const importScanButton=document.querySelector('#dicomImportScan');
const confirmScanMmButton=document.querySelector('#dicomConfirmScanMm');
const registerScanButton=document.querySelector('#dicomRegisterScan');
const cancelRegistrationButton=document.querySelector('#dicomCancelRegistration');
const confirmRegistrationButton=document.querySelector('#dicomConfirmRegistration');
const registrationStatus=document.querySelector('#dicomRegistrationStatus');
const patientMatchStatus=document.querySelector('#dicomPatientMatch');
const registrationGuide=document.querySelector('#dicomRegistrationGuide');
const registrationDock=document.querySelector('#dicomRegistrationDock');
const registerFooter=document.querySelector('#dicomRegisterFooter');
const alignmentBadge=document.querySelector('#dicomAlignmentBadge');
const autoAlignButton=document.querySelector('#dicomAutoAlign');
const undoAutoAlignButton=document.querySelector('#dicomUndoAutoAlign');
const registerConfirmUnits=document.querySelector('#dicomRegisterConfirmUnits');
const registerConfirm=document.querySelector('#dicomRegisterConfirm');
document.querySelector('#modelPanel')?.append(registrationDock);
function showRegistrationDock(visible){
  registrationDock.hidden=!visible;
  const panel=document.querySelector('#modelPanel');
  if(visible){panel.dataset.registering='true';document.querySelector('.workspace')?.classList.remove('left-closed');}
  else delete panel.dataset.registering;
}
const stlInput=document.querySelector('#stlInput');
const layerHint=document.querySelector('#dicomLayerHint');
const closeDialog=dialog.querySelector('#closeDicomExam');
const viewComposite=dialog.querySelector('#dicomViewComposite');
const view3d=dialog.querySelector('#dicomView3d');
const view2d=dialog.querySelector('#dicomView2d');
const windowInput=dialog.querySelector('#dicomWindow');
const levelInput=dialog.querySelector('#dicomLevel');
const threshold=dialog.querySelector('#dicomThreshold');
const mode=dialog.querySelector('#dicomMode');
stageSeriesMount.append(seriesSelect);
stageStatusMount.append(status);
stageAdjustMount.append(mode,threshold);
alignControlsMount?.append(alignTarget,alignMode,alignToggle);
sliceDockContent.append(viewSwitch,grid);
const planes=[
  {axis:2,x:0,y:1,flip:false,color:'#62cddd'},
  {axis:1,x:0,y:2,flip:true,color:'#f29d75'},
  {axis:0,x:1,y:2,flip:true,color:'#a9d68f'},
].map((plane,i)=>{
  const panel=grid.querySelectorAll('[data-dicom-plane]')[i];
  const canvas=panel.querySelector('canvas');
  const axisName=['axial','coronal','sagittal'][i];
  panel.dataset.dicomAxis=axisName;
  return {...plane,axisName,panel,canvas,context:canvas.getContext('2d',{alpha:false}),range:panel.querySelector('input'),counter:panel.querySelector('output')};
});
let worker,preview,volume,request=0,frame=0,dicomCaseBackup=null,activeArchiveFile=null,activeArchiveObjectPath=null,activeArchiveSeries=0,layerRequest=0,nerveLayer=null,segmentationGroup=null,segmentationSegments=[],nerveTraceActive=false,nervePoints=[],registration=null,selectedPinTrajectory=null,dicomMarkGroup=null,dicomMarkSerial=0,directDrag=null,suppressNextDirectClick=false,selectionMode=false,moveSelectionMode=false,selectionDrag=null,currentExamView='composite';
const selectedLayerIds=new Set();
const layerDisplay={primaryOpacity:1,secondaryThreshold:-350,nerveOpacity:1,marksOpacity:1,segmentationOpacity:1,segmentationVisible:true,marksVisible:true};
const derivedControls=new Map();
function createDerivedLayerControls(){
  const host=document.querySelector('#dicomDerivedLayers');
  if(!host)return;
  const specs=[
    ['primary','Contorno principal','Derivado dos pixels por limiar; sem classificação anatômica.',boneLayerToggle],
    ['secondary','Contorno adicional','Derivado dos mesmos pixels; não confirma tecido mole.',softTissueLayerToggle],
    ['nerve','Traçado do canal · manual','Anotação do profissional; não é nervo detectado nem segmentação.',nerveLayerToggle],
    ['segmentation','DICOM SEG','Segmentação fornecida no arquivo DICOM; não é inferida do CT.',null],
    ['marks','Marcações dos cortes','Referências manuais; tamanho dos símbolos apenas visual.',null],
  ];
  for(const [id,name,description,toggle] of specs){
    const card=document.createElement('section');card.className='dicom-derived-card';
    const label=document.createElement('label');label.className='simple-toggle';
    const visible=document.createElement('input');visible.type='checkbox';visible.checked=toggle?toggle.checked:true;visible.setAttribute('aria-label',`Exibir ${name}`);
    const title=document.createElement('strong');title.textContent=name;label.append(visible,title);
    const note=document.createElement('small');note.textContent=description;
    const row=document.createElement('label');row.className='dicom-derived-opacity';row.append(document.createTextNode('Opacidade'));
    const opacity=document.createElement('input');opacity.type='range';opacity.min='0';opacity.max='100';opacity.step='1';opacity.value=id==='secondary'?'24':'100';opacity.setAttribute('aria-label',`Opacidade ${name}`);
    const output=document.createElement('output');output.textContent=opacity.value+'%';row.append(opacity,output);
    visible.addEventListener('change',()=>{if(toggle){toggle.checked=visible.checked;toggle.dispatchEvent(new Event('change'));}else if(id==='segmentation'){layerDisplay.segmentationVisible=visible.checked;syncDicomLayerVisibility();}else{layerDisplay.marksVisible=visible.checked;syncDicomLayerVisibility();}});
    opacity.addEventListener('input',()=>{
      const value=Number(opacity.value)/100;
      if(id==='secondary')softTissueOpacity.value=String(value);
      else layerDisplay[id==='primary'?'primaryOpacity':id==='nerve'?'nerveOpacity':id==='segmentation'?'segmentationOpacity':'marksOpacity']=value;
      syncDicomLayerVisibility();
    });
    card.append(label,note,row);
    if(id==='secondary'){
      const thresholdRow=document.createElement('label');thresholdRow.className='dicom-derived-opacity';thresholdRow.textContent='Limiar';
      const input=document.createElement('input');input.type='number';input.min='-1000';input.max='3000';input.step='10';input.value=String(layerDisplay.secondaryThreshold);input.setAttribute('aria-label','Limiar do contorno adicional');
      input.addEventListener('change',()=>{const value=Number(input.value);if(input.value===''||!Number.isFinite(value)||value< -1000||value>3000){input.value=String(layerDisplay.secondaryThreshold);return;}layerDisplay.secondaryThreshold=value;syncDicomLayerVisibility();});
      thresholdRow.append(input);card.append(thresholdRow);derivedControls.set('secondaryThreshold',input);
    }
    const empty=document.createElement('small');empty.className='dicom-layer-empty';card.append(empty);
    host.append(card);derivedControls.set(id,{visible,opacity,output,empty});
  }
}
function syncDerivedLayerControls(){
  for(const [id,settings] of derivedControls){
    if(id==='secondaryThreshold')continue;
    const toggle=id==='primary'?boneLayerToggle:id==='secondary'?softTissueLayerToggle:id==='nerve'?nerveLayerToggle:null;
    settings.visible.checked=toggle?toggle.checked:layerDisplay.marksVisible;
    if(id==='segmentation')settings.visible.checked=layerDisplay.segmentationVisible;
    const unavailable=id==='nerve'?(nervePoints.length<2&&!segmentationSegments.some(segment=>segment.nerve)):id==='segmentation'?!segmentationSegments.length:id==='marks'?!dicomMarkGroup?.children.length:false;
    settings.visible.disabled=unavailable;settings.opacity.disabled=unavailable;
    settings.empty.textContent=unavailable?(id==='nerve'?'Não disponível: marque pontos nos cortes ou carregue um DICOM SEG.':id==='segmentation'?'Nenhuma segmentação DICOM SEG foi encontrada.':'Nenhuma marcação nesta sessão.') : '';
    const value=id==='secondary'?Number(softTissueOpacity.value):layerDisplay[id==='primary'?'primaryOpacity':id==='nerve'?'nerveOpacity':id==='segmentation'?'segmentationOpacity':'marksOpacity'];
    settings.opacity.value=String(Math.round(value*100));settings.output.textContent=Math.round(value*100)+'%';
  }
}
function provenanceRecord(){
  if(!volume)return null;
  preview?.mesh.updateWorldMatrix(true,false);
  return {version:1,source:acquisitionSummary(volume,activeArchiveFile?.name),sourceFiles:volume.sourceFiles||[],
    dimensions:volume.dimensions,spacing:volume.spacing,origin:volume.origin,directions:volume.directions,
    originalRescale:volume.sourceRescale||[],display:preview?.provenance||null,displayWorldMatrix:preview?.mesh.matrixWorld.toArray()||null,registration:lastRegistration,automaticAlignment,
    settings:{...layerDisplay,primaryThreshold:Number(threshold.value),secondaryOpacity:Number(softTissueOpacity.value),mode:mode.value,primaryVisible:boneLayerToggle.checked,secondaryVisible:softTissueLayerToggle.checked,nerveVisible:nerveLayerToggle.checked,overallOpacity:Number(dicomOpacityRange.value)/100,visible:dicomVisibleToggle.checked},
    manualAnnotations:{nerveVoxelPoints:nervePoints.map(p=>p.slice()),sliceMarks:dicomMarkGroup?.children.map(m=>({...m.userData,layerPosition:m.position.toArray()}))||[]},
    dicomSegmentations:segmentationSegments.map(segment=>({number:segment.number,label:segment.label,algorithmType:segment.algorithmType||null,algorithmName:segment.algorithmName||null,isNerve:segment.nerve,mappedFrames:segment.mappedFrames})),
    classification:'Visualizações derivadas por intensidade; segmentos DICOM SEG são fornecidos pelo arquivo e não foram inferidos pelo editor.',professionalReviewRequired:true};
}
function updateProvenance(){
  const host=document.querySelector('#dicomProvenance');if(!host||!volume)return;
  const source=acquisitionSummary(volume,activeArchiveFile?.name),p=preview?.provenance;
  const rows=[['Arquivo',source.archive],['Série UID',source.series],['Referencial UID',source.frame],['Matriz original',source.dimensions],['Espaçamento original',source.spacing],['Intensidades',source.units],
    ['Prévia 3D',p?`${p.previewDimensions.join(' × ')} amostras · ${p.quantizationBits} bits de exibição`:'Preparando'],
    ['Contornos',p?`Marching Cubes · grades ${p.surfaceResolution}³ / ${p.secondarySurfaceResolution}³ · interpolação trilinear · sem suavização`:'Preparando'],
    ['Limiar principal',String(threshold.value)],['Limiar adicional',String(layerDisplay.secondaryThreshold)],
    ['Faixa da prévia',p?`${p.intensityRange.join(' a ')} · valores externos saturados`:'Preparando'],
    ['Limites','Recorte por intensidade; contornos podem ser abertos nos limites da aquisição. Cortes consultam os voxels decodificados originais.'],
    ['Revisão','Prévia de estudo; revisão e conferência profissional obrigatórias.']];
  host.replaceChildren();for(const [key,value] of rows){const dt=document.createElement('dt'),dd=document.createElement('dd');dt.textContent=key;dd.textContent=value;host.append(dt,dd);}
}
createDerivedLayerControls();
document.querySelector('#dicomExportProvenance')?.addEventListener('click',()=>{
  const record=provenanceRecord();if(!record)return;
  const url=URL.createObjectURL(new Blob([JSON.stringify(record,null,2)],{type:'application/json'}));
  const link=document.createElement('a');link.href=url;link.download='dicom-origem-e-processamento.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
});
const point=[0,0,0];
const workbench=createDicomWorkbench((next,detail)=>{
  if(detail?.marksChanged){
    syncDicomAnnotations(Array.isArray(detail.marks)?detail.marks:[]);
    queueDraw();
    return;
  }
  if(detail?.completedMark){
    addDicomAnnotation(detail.completedMark);
    queueDraw();
    return;
  }
  const voxel=detail?.voxel||next.map((value,index)=>value/volume.spacing[index]);
  point.splice(0,3,...voxel.map(value=>Math.round(value)));
  if(registration?.step==='ct-fit'||registration?.step==='ct-check'){
    recordRegistrationPoint(voxelScenePoint(voxel));queueDraw();return;
  }
  addDicomMark(voxel,detail);
  queueDraw();
});
const viewsButton=document.createElement('button');viewsButton.type='button';viewsButton.textContent='Panorâmica, TeleRX e marcações';
openSlicesButton.after(viewsButton);viewsButton.addEventListener('click',()=>workbench.open());
for(const [i,p] of planes.entries()){
  const expand=document.createElement('button');expand.type='button';expand.textContent='Ampliar e marcar';
  p.panel.querySelector('h3').append(expand);
  expand.addEventListener('click',()=>workbench.open(['axial','coronal','sagittal'][i],volume?point[p.axis]/(volume.dimensions[p.axis]-1):.5));
}
const number=new Intl.NumberFormat('pt-BR',{maximumFractionDigits:3});
const registrationRaycaster=new THREE.Raycaster(),registrationPointer=new THREE.Vector2();
const registrationMarkers=new THREE.Group();registrationMarkers.name='registration-landmark-markers';
let scanOriginalWorld=null,lastRegistration=null,pendingSpatialState=null,registrationPointerDown=null,restoringSpatialState=false,scanFingerprints=null,scanFingerprintRequest=0;
let automaticAlignment=null,autoAlignmentJob=null,autoAlignmentSerial=0,autoAttemptKey='',sourceObjectKey='';
function cancelAutomaticAlignment(){autoAlignmentSerial++;autoAlignmentJob=null;if(autoAlignButton)autoAlignButton.disabled=false;}
function automaticKey(){return volume?.seriesInstanceUid+'|'+(scanFingerprints||[]).map(f=>f.sha256).join('|');}
function autoSource(){
  const api=window.protese3D,entries=(api?.getIntraoralLayerObjects?.()||[]).filter(entry=>entry.object?.geometry?.attributes?.position&&entry.object.visible!==false&&entry.object.geometry.attributes.position.count>20);
  if(!entries.length)return null;
  api.scene.updateMatrixWorld(true);const root=api.getIntraoralRoot(),inverse=root.matrixWorld.clone().invert();
  const localMatrix=entry=>inverse.clone().multiply(entry.object.matrixWorld);
  const localCenter=entry=>{entry.object.geometry.computeBoundingBox();return entry.object.geometry.boundingBox.getCenter(new THREE.Vector3()).applyMatrix4(localMatrix(entry));};
  const upper=entries.find(e=>/maxillary|maxilar|arcada.?superior/i.test(e.name)||e.role==='upper');
  const lower=entries.find(e=>/mandibular|mandibula|arcada.?inferior/i.test(e.name)||e.role==='lower');
  const ordered=upper&&lower?[upper,lower]:entries;
  const groups=ordered.map(entry=>{const matrix=localMatrix(entry);return {entry,matrix,points:voxelSampleMesh(entry.object.geometry.attributes.position.array).map(point=>transformPoint(point,matrix.toArray()))};});
  let up=null,selected=groups;
  if(upper&&lower){
    up=localCenter(upper).sub(localCenter(lower));
    if(up.length()<2)return null;
    const upperGroup=groups.find(group=>group.entry===upper);
    const all=upperGroup.points;
    const projections=all.map(p=>p.reduce((sum,n,i)=>sum+n*up.getComponent(i),0)).sort((a,b)=>a-b),limit=projections[Math.floor(projections.length*.5)];
    upperGroup.points=all.filter(p=>p.reduce((sum,n,i)=>sum+n*up.getComponent(i),0)<=limit);
    selected=[upperGroup];
  }
  const points=voxelSampleMesh(selected.flatMap(group=>group.points.flat()),{cell:.8,maxPoints:6000});
  if(points.length<100)return null;
  const spans=[0,1,2].map(i=>Math.max(...points.map(p=>p[i]))-Math.min(...points.map(p=>p[i]))).sort((a,b)=>b-a);
  if(spans[0]<25||spans[0]>160||spans[2]>60)return null;
  return {points,up:up?.toArray()||null,name:upper?.name||entries[0].name,selection:up?'STL superior/inferior identificado; metade da superfície superior usada como referência':'STLs visíveis usados como referência; orientação automática sem eixo presumido — confirme por pontos antes de medir'};
}
function maybeStartAutomaticAlignment(force=false){
  const api=window.protese3D;
  if(!volume||!preview||!worker||!scanFingerprints||!api?.hasIntraoralScan?.()||registration||pendingSpatialState||restoringSpatialState||autoAlignmentJob)return;
  const key=automaticKey();if(!force&&(autoAttemptKey===key||lastRegistration))return;
  autoAttemptKey=key;
  const source=autoSource();if(!source){setRegistrationStatus('Encaixe automático indisponível: identifique STLs superior e inferior ou use referências manuais.');syncLayerControls();return;}
  api.scene.updateMatrixWorld(true);
  const alignmentId=++autoAlignmentSerial;
  autoAlignmentJob={id:alignmentId,key,baseline:api.getIntraoralWorldMatrix(),dicomWorld:preview.mesh.matrixWorld.toArray(),relativePoses:relativePoses(preview.mesh,api.getIntraoralLayerObjects()),source:source.name,selection:source.selection};
  setRegistrationStatus('Calculando proposta de encaixe dos STLs no DICOM a partir das superfícies reais…');syncLayerControls();
  worker.postMessage({id:request,alignmentId,align:true,seriesIndex:activeArchiveSeries,source:source.points,sourceUp:source.up,targetUp:source.up?volume.directions.map(axis=>axis[2]):null});
}
function receiveAutomaticAlignment(data){
  const api=window.protese3D,job=autoAlignmentJob;
  if(!job||job.id!==data.alignmentId||job.key!==automaticKey())return;
  if(data.alignmentStatus){setRegistrationStatus(data.alignmentStatus);return;}
  autoAlignmentJob=null;
  const result=data.alignment;
  if(data.alignmentError||!result?.ok){setRegistrationStatus(data.alignmentError||'Encaixe automático inconclusivo. Use referências correspondentes; nenhuma posição foi estimada como confirmada.','error');syncLayerControls();return;}
  if(!relativePosesMatch(job.relativePoses,relativePoses(preview.mesh,api.getIntraoralLayerObjects()))){setRegistrationStatus('As camadas foram movimentadas durante o cálculo. Clique em Encaixe automático para recalcular.');syncLayerControls();return;}
  try{
    rigidMatrix(result.matrix);api.scene.updateMatrixWorld(true);
    const baseline=api.getIntraoralWorldMatrix(),baselineRelative=preview.mesh.matrixWorld.clone().invert().multiply(new THREE.Matrix4().fromArray(baseline)).toArray();
    const aligned=preview.mesh.matrixWorld.clone().multiply(new THREE.Matrix4().fromArray(result.matrix));
    if(!api.setIntraoralWorldMatrix(aligned.toArray()))throw Error('Não foi possível aplicar a proposta.');
    automaticAlignment={...result,method:'native-intensity-rigid-icp',source:job.source,sourceSelection:job.selection,sourceUnits:'STL sem unidade codificada; coordenadas interpretadas em mm, sem redimensionamento. Confirmação profissional obrigatória.',baseline,baselineRelative,relativePoses:relativePoses(preview.mesh,api.getIntraoralLayerObjects()),seriesInstanceUid:volume.seriesInstanceUid,reviewRequired:true};
    lastRegistration=null;api.fitDicomLayer(preview);
    setRegistrationStatus(`Encaixe automático proposto, sem alterar a escala. RMS geométrico parcial ${number.format(result.rms)} mm; ${Math.round(result.overlap*100)}% das amostras a até 2 mm. Confirme a unidade em mm e confira as referências; isso não é validação clínica.`);
    document.querySelector('#caseStatus').textContent='DICOM + STL · encaixe automático a conferir';syncLayerControls();
  }catch(error){setRegistrationStatus(error.message,'error');syncLayerControls();}
}
autoAlignButton?.addEventListener('click',()=>maybeStartAutomaticAlignment(true));
undoAutoAlignButton?.addEventListener('click',()=>{
  if(automaticAlignment?.baselineRelative&&preview){preview.mesh.updateWorldMatrix(true,false);window.protese3D?.setIntraoralWorldMatrix(preview.mesh.matrixWorld.clone().multiply(new THREE.Matrix4().fromArray(automaticAlignment.baselineRelative)).toArray());}
  automaticAlignment=null;setRegistrationStatus('Proposta desfeita. Use referências manuais ou recalcule o encaixe.');syncLayerControls();
});
function syncViewportSplit(){
  const viewportWrap=viewport.parentElement;
  if(sliceDock.hidden){viewport.classList.remove('dicom-split');viewportWrap?.classList.remove('dicom-dock-open');viewportWrap?.style.removeProperty('--dicom-slice-reserve');return;}
  const width=sliceDock.getBoundingClientRect().width;
  const right=Number.parseFloat(getComputedStyle(sliceDock).right)||12;
  const reserve=`${Math.ceil(width+right*2)}px`;
  viewport.style.setProperty('--dicom-slice-reserve',reserve);
  viewportWrap?.style.setProperty('--dicom-slice-reserve',reserve);
  viewportWrap?.classList.add('dicom-dock-open');
  viewport.classList.add('dicom-split');
}
new ResizeObserver(syncViewportSplit).observe(sliceDock);
const viewportFooter=document.querySelector('.viewport-footer');
if(viewportFooter)new ResizeObserver(()=>{
  viewport.parentElement.style.setProperty('--viewport-footer-height',`${Math.ceil(viewportFooter.getBoundingClientRect().height)}px`);
}).observe(viewportFooter);
function setExamView(view){
  const individual=['axial','coronal','sagittal'].includes(view);
  const isComposite=view==='composite',is3d=view==='3d',is2d=view==='2d';
  if(!isComposite&&!is3d&&!is2d&&!individual)view='composite';
  currentExamView=view;
  // The selector remains available in the footer, while the cuts dock only
  // occupies canvas space when a cut view is actually requested.
  sliceDock.hidden=!volume||is3d;
  grid.hidden=is3d;
  grid.classList.toggle('view-composite',isComposite);
  grid.classList.toggle('view-3d',is3d);
  grid.classList.toggle('view-2d',is2d);
  for(const axis of ['axial','coronal','sagittal'])grid.classList.toggle(`view-${axis}`,view===axis);
  for(const [button,selected] of [[viewComposite,isComposite],[view3d,is3d],[view2d,is2d]]){
    button.classList.toggle('is-active',selected);
    button.setAttribute('aria-selected',String(selected));
  }
  viewSwitch.querySelector('.dicom-view-hint').textContent=isComposite
    ? '3D no palco · cortes sincronizados neste painel'
    : is3d
      ? 'Gire, aproxime e examine o volume completo em 3D'
      : individual
        ? `${view[0].toUpperCase()+view.slice(1)} · use a roda ou o controle para navegar`
        : 'Use a roda ou os controles para navegar pelos cortes';
  sliceDockHint.textContent=is3d
    ? 'Vista 3D ativa · use o seletor inferior para abrir um corte.'
    : 'Arraste o canto inferior direito para redimensionar.';
  if(closeSlicesButton){
    closeSlicesButton.textContent='Ocultar';
    closeSlicesButton.setAttribute('aria-label','Ocultar painel de cortes');
    closeSlicesButton.title='Ocultar painel de cortes';
  }
  if(dicomViewPickerSelect)dicomViewPickerSelect.value=view;
  if(dicomViewPicker)dicomViewPicker.hidden=!volume;
  requestAnimationFrame(()=>{syncViewportSplit();preview?.resize?.();});
}
function focusSelectedPin(detail=selectedPinTrajectory){
  if(detail!==selectedPinTrajectory)selectedPinTrajectory=detail&&Array.isArray(detail.entry)&&Array.isArray(detail.tip)?detail:null;
  if(!selectedPinTrajectory){queueDraw();return;}
  if(!volume)return;
  const api=window.protese3D;
  if(!api?.hasIntraoralScan?.()||!lastRegistration){
    grid.hidden=false;
    setExamView('composite');
    sliceDockHint.textContent='Para relacionar o pino à tomografia, alinhe o STL com 3 pares de referência e confirme o registro.';
    return;
  }
  const {dimensions,spacing}=volume;
  for(let axis=0;axis<3;axis++){
    const voxel=scenePointToVoxel(selectedPinTrajectory.entry);
    point[axis]=THREE.MathUtils.clamp(Math.round(voxel[axis]),0,dimensions[axis]-1);
  }
  grid.hidden=false;
  stopNerveTrace();
  setExamView('composite');
  sliceDockHint.textContent=`Pino ${selectedPinTrajectory.number} · cortes centralizados na entrada · linha tracejada indica o eixo planejado.`;
  queueDraw();
}
window.addEventListener('exo3d-pin-selection',event=>focusSelectedPin(event.detail));
function scenePointToVoxel(world){
  preview.mesh.updateWorldMatrix(true,false);
  const local=preview.mesh.worldToLocal(new THREE.Vector3(...world));
  return dicomLayerPositionToVoxel(local.toArray(),volume.dimensions,volume.spacing);
}
viewComposite.addEventListener('click',()=>setExamView('composite'));
view3d.addEventListener('click',()=>{stopNerveTrace();setExamView('3d');});
view2d.addEventListener('click',()=>setExamView('2d'));
dicomViewPickerSelect?.addEventListener('change',event=>{
  const next=event.target.value;
  if(next==='3d')stopNerveTrace();
  setExamView(next);
  if(next!=='3d')requestAnimationFrame(drawSlices);
});
setExamView('composite');
function activateStage(){
  if(!dicomCaseBackup)dicomCaseBackup={name:document.querySelector('#caseName')?.textContent||'',status:document.querySelector('#caseStatus')?.textContent||'',mesh:document.querySelector('#meshInfo')?.textContent||'',scale:document.querySelector('#scaleStatus')?.textContent||''};
  viewport.classList.add('dicom-active');
  stageControls.hidden=false;
  stageControls.classList.add('is-collapsed');
  stageBody.hidden=true;
  stageToggle?.setAttribute('aria-expanded','false');
  if(stageToggle){stageToggle.textContent='Abrir';stageToggle.title='Abrir menu completo do exame DICOM';}
  document.querySelector('#viewportHint')?.setAttribute('hidden','');
  document.querySelector('#stepGuide')?.setAttribute('hidden','');
}
function closeExamStage(){
  resetExam();
  viewport.classList.remove('dicom-active');
  stageControls.hidden=true;
  document.querySelector('#viewportHint')?.removeAttribute('hidden');
  document.querySelector('#stepGuide')?.removeAttribute('hidden');
  if(dicomCaseBackup){
    document.querySelector('#caseName').textContent=dicomCaseBackup.name;
    document.querySelector('#caseStatus').textContent=dicomCaseBackup.status;
    document.querySelector('#meshInfo').textContent=dicomCaseBackup.mesh;
    document.querySelector('#scaleStatus').textContent=dicomCaseBackup.scale;
    dicomCaseBackup=null;
  }
  status.textContent='Selecione um ZIP ou RAR com cortes DICOM.';
}
function syncLayerControls(api=window.protese3D){
  const hasModel=Boolean(api?.hasAnatomyLayer?.());
  const hasScan=Boolean(api?.hasIntraoralScan?.());
  if(registerFooter){registerFooter.hidden=!volume||!hasScan;registerFooter.disabled=Boolean(registration);registerFooter.textContent=automaticAlignment?'Conferir alinhamento':'Alinhar STL ↔ DICOM';}
  if(alignmentBadge){alignmentBadge.hidden=!volume||!hasScan;alignmentBadge.textContent=registration?'Registro em andamento':autoAlignmentJob?'Calculando encaixe…':lastRegistration?`Conferido · RMS ${number.format(lastRegistration.validation.rms)} mm`:automaticAlignment?'Automático · conferir':'Alinhamento pendente';alignmentBadge.dataset.verified=String(Boolean(lastRegistration));}
  if(autoAlignButton){autoAlignButton.hidden=!volume||!hasScan;autoAlignButton.disabled=Boolean(autoAlignmentJob||registration);}
  if(undoAutoAlignButton)undoAutoAlignButton.hidden=!automaticAlignment||Boolean(registration);
  const unitsConfirmed=Boolean(api?.isUnitScaleConfirmed?.());
  const dicomMesh=api?.getDicomLayer?.()?.mesh||preview?.mesh;
  if(dicomLayerControl){
    dicomLayerControl.hidden=!volume;
    if(volume&&dicomMesh&&dicomVisibleToggle)dicomVisibleToggle.checked=dicomMesh.visible!==false;
  }
  if(selectionControls)selectionControls.hidden=!volume;
  if(dicomFooterToggle)dicomFooterToggle.hidden=!volume;
  if(dicomSlicesFooterToggle){
    // The compact selector below the canvas replaces the old toggle so the
    // footer has one clear entry point for 3D, composite and individual cuts.
    dicomSlicesFooterToggle.hidden=true;
  }
  if(dicomViewPicker)dicomViewPicker.hidden=!volume;
  if(dicomViewPickerSelect&&volume)dicomViewPickerSelect.value=currentExamView;
  modelLayerToggle.disabled=!hasScan;
  modelLayerToggle.closest('label').querySelector('span').textContent=hasScan?'Escaneamento STL · carregado':'Escaneamento STL';
  if(!hasScan)modelLayerToggle.checked=false;
  syncDicomLayerVisibility();
  api?.setAnatomyLayerVisible?.(modelLayerToggle.checked);
  const locked=layerLockToggle?.checked!==false;
  if(layerLockToggle){
    layerLockToggle.dataset.locked=String(locked);
    layerLockToggle.title=locked?'Camadas individuais fixadas. Fora das áreas, o gesto continua movendo o conjunto.':'Camadas destravadas. Ctrl+arraste para mover uma camada; arraste sobre ela para girar.';
    layerLockToggle.setAttribute('aria-label',locked?'Camadas fixadas':'Camadas destravadas');
  }
  const hasNerveSeg=segmentationSegments.some(segment=>segment.nerve);
  nerveLayerToggle.disabled=!hasNerveSeg&&nervePoints.length<2;
  nerveLayerToggle.checked=Boolean((hasNerveSeg||nervePoints.length>1)&&(nerveLayer?.visible!==false));
  nerveLayerToggle.closest('label').querySelector('span').textContent=hasNerveSeg?`Canal · SEG (${segmentationSegments.filter(segment=>segment.nerve).length})`:nervePoints.length>1?`Canal manual · ${nervePoints.length} pontos`:'Canal manual';
  confirmScanMmButton.disabled=!hasScan||unitsConfirmed;
  confirmScanMmButton.textContent=unitsConfirmed?'STL em mm':'Confirmar mm';
  registerScanButton.disabled=!volume||!hasScan||!unitsConfirmed||Boolean(registration);
  registerScanButton.textContent=lastRegistration?'Refazer registro':'Registrar 3 pares';
  if(alignTarget){
    const selected=alignTarget.value||'dicom';
    const targetOptions=[new Option('TC','dicom'),new Option('STLs','stl-group')];
    targetOptions[0].title='Mover somente a tomografia DICOM';
    targetOptions[1].title='Mover o conjunto de STLs';
    alignTarget.replaceChildren(...targetOptions);
    for(const layer of api?.getIntraoralLayerObjects?.()||[]){
      const fullName=`Mover STL · ${layer.name}`;
      const shortName=layer.name.length>18?`${layer.name.slice(0,15)}…${layer.name.slice(-3)}`:layer.name;
      const option=new Option(`STL · ${shortName}`,`stl-layer:${layer.id}`);
      option.title=fullName;
      alignTarget.add(option);
    }
    alignTarget.value=[...alignTarget.options].some(option=>option.value===selected)?selected:'dicom';
    alignTarget.disabled=!volume;
    alignTarget.title='Escolher a camada que será movimentada';
  }
  if(transformControls){
    transformControls.hidden=!volume;
    transformControls.title=locked
      ? 'Camadas fixadas. Desmarque “Fixar camadas” para movimentar uma camada individual.'
      : 'Camadas destravadas: Ctrl+arraste para mover; arraste sobre a camada para girar em 3D.';
  }
  if(transformHint){
    const selectedLabel=alignTarget?.selectedOptions?.[0]?.textContent||'Mover tomografia';
    transformHint.textContent=alignToggle?.dataset.active==='true'
      ? `Movimentando somente: ${selectedLabel.replace(/^Mover\s+/,'')}. Os demais arquivos permanecem fixos.`
      : locked?'Camadas fixadas · desmarque para editar uma camada individual.':'Ctrl+arraste para mover; arraste sobre a camada para girar em 3D.';
  }
  if(alignMode){
    alignMode.options[0].textContent='Mover';
    alignMode.options[1].textContent='Girar';
    alignMode.title='Escolher translação ou rotação da camada selecionada';
  }
  if(alignToggle){
    alignToggle.textContent=volume?(alignToggle.dataset.active==='true'?'Concluir':'Alinhar'):'Abrir TC';
    alignToggle.title=volume?'Ativar ou concluir o alinhamento manual da camada selecionada':'Abra uma tomografia para alinhar';
    alignToggle.setAttribute('aria-label',volume?'Ativar ou concluir o alinhamento manual da camada selecionada':'Abrir tomografia para alinhar');
  }
  if(layerHint)layerHint.textContent=hasScan?'Contornos derivados do DICOM, segmentações fornecidas pelo arquivo e malhas STL. Confira unidade e registro por pontos antes de comparar posições.':'Contornos por intensidade e anotações manuais. Anatomia não identificada automaticamente; confira nos cortes originais.';
  updatePatientMatchStatus();
  updateSelectionUi();
}
function isDescendant(root,node){
  for(let current=node;current;current=current.parent)if(current===root)return true;
  return false;
}
function directLayerTargets(api=window.protese3D){
  const targets=[];
  for(const entry of api?.getIntraoralLayerObjects?.()||[]){
    if(entry.object)targets.push({object:entry.object,id:`stl-layer:${entry.id}`,label:entry.name});
  }
  const dicom=api?.getDicomLayer?.()?.mesh||preview?.mesh;
  if(dicom)targets.push({object:dicom,id:'dicom',label:'Tomografia'});
  return targets;
}
function rendererRect(api=window.protese3D){return api?.renderer?.domElement?.getBoundingClientRect?.()||null;}
function selectedLayerTargets(api=window.protese3D){return directLayerTargets(api).filter(item=>selectedLayerIds.has(item.id)&&item.object?.visible!==false);}
function updateSelectionUi(){
  const valid=new Set(directLayerTargets().map(item=>item.id));
  for(const id of selectedLayerIds)if(!valid.has(id))selectedLayerIds.delete(id);
  if(!selectedLayerIds.size)moveSelectionMode=false;
  const count=selectedLayerIds.size;
  if(selectionStatus)selectionStatus.textContent=count?`${count} ${count===1?'camada selecionada':'camadas selecionadas'}`:'Nenhuma camada selecionada';
  if(moveSelectionButton){moveSelectionButton.disabled=!count;moveSelectionButton.setAttribute('aria-pressed',String(moveSelectionMode));}
  if(selectionQuickButton){selectionQuickButton.hidden=!volume;selectionQuickButton.setAttribute('aria-pressed',String(selectionMode||moveSelectionMode));selectionQuickButton.title=moveSelectionMode?'Movimentando somente a seleção: arraste para girar, Ctrl + arraste para transladar':'Selecionar várias camadas no editor 3D';selectionQuickButton.classList.toggle('active',selectionMode||moveSelectionMode);}
  if(selectionModeButton){selectionModeButton.setAttribute('aria-pressed',String(selectionMode));selectionModeButton.textContent=selectionMode?'✓ Selecionar':'▧ Selecionar';}
  document.querySelectorAll('[data-layer-id]').forEach(card=>{
    const selected=selectedLayerIds.has(card.dataset.layerId);
    card.classList.toggle('dicom-layer-card-selected',selected);
    card.setAttribute('aria-selected',String(selected));
  });
  dicomLayerControl?.classList.toggle('dicom-layer-card-selected',selectedLayerIds.has('dicom'));
  dicomLayerControl?.setAttribute('aria-selected',String(selectedLayerIds.has('dicom')));
}
function setLayerSelection(ids,{add=false}={}){
  if(!add)selectedLayerIds.clear();
  for(const id of ids)if(id)selectedLayerIds.add(id);
  updateSelectionUi();
}
function projectedBounds(object,api,rect){
  const box=new THREE.Box3().setFromObject(object);if(box.isEmpty())return null;
  const corners=[];for(const x of [box.min.x,box.max.x])for(const y of [box.min.y,box.max.y])for(const z of [box.min.z,box.max.z])corners.push(new THREE.Vector3(x,y,z));
  const points=corners.map(point=>{const ndc=point.project(api.camera);return {x:rect.left+(ndc.x+1)*.5*rect.width,y:rect.top+(1-ndc.y)*.5*rect.height};});
  return {left:Math.min(...points.map(p=>p.x)),right:Math.max(...points.map(p=>p.x)),top:Math.min(...points.map(p=>p.y)),bottom:Math.max(...points.map(p=>p.y))};
}
function rectsIntersect(a,b){return a.left<=b.right&&a.right>=b.left&&a.top<=b.bottom&&a.bottom>=b.top;}
function beginSelectionMarquee(event){
  const api=window.protese3D,rect=rendererRect(api);if(!rect||!selectionMode||event.target!==api.renderer.domElement||event.button!==0)return false;
  selectionDrag={pointerId:event.pointerId,startX:event.clientX,startY:event.clientY,add:event.shiftKey,rect,dragging:false};
  api.orbit.enabled=false;api.renderer.domElement.setPointerCapture?.(event.pointerId);
  if(!event.shiftKey)setLayerSelection([]);
  event.preventDefault();event.stopImmediatePropagation();return true;
}
function moveSelectionMarquee(event){
  if(!selectionDrag||event.pointerId!==selectionDrag.pointerId)return false;
  const d=selectionDrag,dx=event.clientX-d.startX,dy=event.clientY-d.startY;
  if(Math.hypot(dx,dy)>4)d.dragging=true;
  if(d.dragging&&selectionMarquee){const left=Math.min(d.startX,event.clientX)-d.rect.left,top=Math.min(d.startY,event.clientY)-d.rect.top;selectionMarquee.hidden=false;selectionMarquee.style.display='block';selectionMarquee.style.left=`${left}px`;selectionMarquee.style.top=`${top}px`;selectionMarquee.style.width=`${Math.abs(dx)}px`;selectionMarquee.style.height=`${Math.abs(dy)}px`;}
  event.preventDefault();event.stopImmediatePropagation();return true;
}
function endSelectionMarquee(event){
  if(!selectionDrag||event.pointerId!==selectionDrag.pointerId)return false;
  const d=selectionDrag;selectionDrag=null;const api=window.protese3D,rect=d.rect;
  if(selectionMarquee){selectionMarquee.hidden=true;selectionMarquee.style.display='none';}
  if(d.dragging){const box={left:Math.min(d.startX,event.clientX),right:Math.max(d.startX,event.clientX),top:Math.min(d.startY,event.clientY),bottom:Math.max(d.startY,event.clientY)};const ids=directLayerTargets(api).filter(item=>item.object?.visible!==false).filter(item=>{const bounds=projectedBounds(item.object,api,rect);return bounds&&rectsIntersect(box,bounds);}).map(item=>item.id);setLayerSelection(ids,{add:d.add});}
  else{const picked=targetAtEvent(event,{proximity:true});if(picked)setLayerSelection([picked.target.id],{add:d.add});}
  selectionMode=false;
  moveSelectionMode=selectedLayerIds.size>0;
  if(moveSelectionMode)layerHint.textContent='Seleção pronta: arraste para girar somente os itens selecionados; Ctrl + arraste para transladá-los.';
  updateSelectionUi();
  suppressNextDirectClick=true;
  api.orbit.enabled=true;if(api.renderer.domElement.hasPointerCapture?.(d.pointerId))api.renderer.domElement.releasePointerCapture(d.pointerId);event.preventDefault();event.stopImmediatePropagation();return true;
}
function selectDirectLayer(target){
  const api=window.protese3D;
  if(!target||!api?.setDicomAlignmentMode)return false;
  if(alignTarget&&[...alignTarget.options].some(option=>option.value===target.id))alignTarget.value=target.id;
  if(layerLockToggle?.checked!==false){
    api.setDicomAlignmentMode(false,alignMode.value,target.id);
    transformControls.dataset.active='false';
    transformControls.dataset.direct='false';
    transformControls.title='Camadas fixadas. Desmarque “Fixar camadas” para movimentar uma camada individual.';
    if(transformHint)transformHint.textContent=`Selecionada: ${target.label}. Camadas fixadas.`;
    layerHint.textContent=`${target.label} selecionada. Desmarque “Fixar camadas” para editar esta camada.`;
    return true;
  }
  if(!api.setDicomAlignmentMode(true,alignMode.value,target.id))return false;
  alignToggle.dataset.active='true';
  alignToggle.textContent='Concluir';
  alignToggle.title='Concluir o alinhamento manual da camada selecionada';
  alignToggle.setAttribute('aria-label','Concluir o alinhamento manual da camada selecionada');
  transformControls.dataset.active='true';
  transformControls.dataset.direct='true';
  transformControls.title=`Camada selecionada: ${target.label}. Ctrl+arraste para mover; arraste a própria camada para girar em 3D.`;
  if(transformHint)transformHint.textContent=`Movimentando somente: ${target.label}. Os demais arquivos permanecem fixos.`;
  layerHint.textContent=`Camada selecionada: ${target.label}. Ctrl+arraste para mover somente ela; arraste a superfície para girar em 3D.`;
  return true;
}
function pickDirectLayer(event){
  if(registration)return;
  if(suppressNextDirectClick){suppressNextDirectClick=false;return;}
  if(!volume||!viewport.classList.contains('dicom-active'))return;
  const api=window.protese3D;
  if(!api?.camera||!api?.setDicomAlignmentMode)return;
  const rect=api.renderer?.domElement?.getBoundingClientRect?.();
  if(!rect?.width||!rect.height)return;
  const pointer=new THREE.Vector2((event.clientX-rect.left)/rect.width*2-1,-((event.clientY-rect.top)/rect.height)*2+1);
  const raycaster=new THREE.Raycaster();
  raycaster.setFromCamera(pointer,api.camera);
  const targets=directLayerTargets(api).filter(item=>item.object?.visible!==false);
  const hit=raycaster.intersectObjects(targets.map(item=>item.object),true)[0];
  if(!hit)return;
  const target=targets.find(item=>isDescendant(item.object,hit.object));
  if(target)selectDirectLayer(target);
}
function targetAtEvent(event,{proximity=false}={}){
  const api=window.protese3D;
  const rect=api?.renderer?.domElement?.getBoundingClientRect?.();
  if(!rect?.width||!rect.height)return null;
  const pointer=new THREE.Vector2((event.clientX-rect.left)/rect.width*2-1,-((event.clientY-rect.top)/rect.height)*2+1);
  const raycaster=new THREE.Raycaster();
  raycaster.setFromCamera(pointer,api.camera);
  const targets=directLayerTargets(api).filter(item=>item.object?.visible!==false);
  const hit=raycaster.intersectObjects(targets.map(item=>item.object),true)[0];
  if(hit){
    const target=targets.find(item=>isDescendant(item.object,hit.object));
    if(target)return {target,ray:raycaster.ray,hit,exact:true};
  }
  if(!proximity)return null;
  const depth=api.camera.position.distanceTo(api.orbit?.target||new THREE.Vector3());
  const worldPerPixel=2*depth*Math.tan(THREE.MathUtils.degToRad(api.camera.fov/2))/Math.max(1,rect.height);
  const expanded=24*worldPerPixel;
  for(const target of targets){
    const bounds=new THREE.Box3().setFromObject(target.object).expandByScalar(expanded);
    const pointOnBounds=new THREE.Vector3();
    if(raycaster.ray.intersectBox(bounds,pointOnBounds))return {target,ray:raycaster.ray,hit:{point:pointOnBounds},exact:false};
  }
  return null;
}
function setWorldPosition(object,worldPosition){
  const local=worldPosition.clone();
  if(object.parent)object.parent.worldToLocal(local);
  object.position.copy(local);
  object.updateMatrixWorld(true);
}
function setWorldRotation(object,worldQuaternion){
  const local=worldQuaternion.clone();
  if(object.parent){
    const parentQuaternion=object.parent.getWorldQuaternion(new THREE.Quaternion()).invert();
    local.premultiply(parentQuaternion);
  }
  object.quaternion.copy(local);
  object.updateMatrixWorld(true);
}
function sceneLayerTargets(api=window.protese3D){
  return directLayerTargets(api).map(item=>item.object).filter(object=>object?.visible!==false);
}
function beginDirectLayerDrag(event){
  if(registration)return;
  const api=window.protese3D;
  if(!volume||!api?.renderer?.domElement||event.target!==api.renderer.domElement||event.button!==0||event.metaKey||event.altKey||directDrag)return;
  if(selectionMode&&beginSelectionMarquee(event))return;
  const targets=sceneLayerTargets(api);
  const selectedTargets=selectedLayerTargets(api);
  const movingSelection=moveSelectionMode&&selectedTargets.length>0;
  const picked=movingSelection?null:targetAtEvent(event,{proximity:true});
  const unlocked=layerLockToggle?.checked===false;
  const directTranslation=Boolean(targets.length&&(movingSelection?event.ctrlKey:(event.ctrlKey&&(!picked||unlocked))));
  const directRotation=Boolean(targets.length&&(movingSelection?!event.ctrlKey:(!event.ctrlKey&&(!picked||unlocked))));
  if(!directTranslation&&!directRotation)return;
  if(autoAlignmentJob){cancelAutomaticAlignment();syncLayerControls();}
  const targetObjects=movingSelection?selectedTargets.map(item=>item.object):(picked?[picked.target.object]:targets);
  const targetLabel=movingSelection?`Seleção (${targetObjects.length})`:picked?picked.target.label:'Tomografia + STL';
  if(picked)selectDirectLayer(picked.target);
  const normal=api.camera.getWorldDirection(new THREE.Vector3()).normalize();
  const bounds=new THREE.Box3();targetObjects.forEach(object=>bounds.expandByObject(object));
  const interactionPoint=bounds.getCenter(new THREE.Vector3());
  const ray=picked?.ray||new THREE.Raycaster().ray;
  if(!picked){
    const rect=api.renderer.domElement.getBoundingClientRect();
    const pointer=new THREE.Vector2((event.clientX-rect.left)/rect.width*2-1,-((event.clientY-rect.top)/rect.height)*2+1);
    const fallbackRaycaster=new THREE.Raycaster();fallbackRaycaster.setFromCamera(pointer,api.camera);
    ray.copy(fallbackRaycaster.ray);
  }
  const plane=new THREE.Plane().setFromNormalAndCoplanarPoint(normal,interactionPoint);
  const startPoint=new THREE.Vector3();
  if(!ray.intersectPlane(plane,startPoint))return;
  api.scene.updateMatrixWorld(true);
  directDrag={pointerId:event.pointerId,targets:targetObjects,label:targetLabel,mode:directRotation?'rotate3d':'translate',plane,startPoint,startCenter:interactionPoint.clone(),startWorld:targetObjects.map(object=>({object,position:object.getWorldPosition(new THREE.Vector3()),rotation:object.getWorldQuaternion(new THREE.Quaternion())})),rotationAxis:normal,startX:event.clientX,startY:event.clientY,lastX:event.clientX,lastY:event.clientY,orbitEnabled:api.orbit.enabled};
  transformControls.title=`${targetLabel}. Arraste para girar em 3D; Ctrl+arraste para mover.`;
  api.orbit.enabled=false;
  api.renderer.domElement.setPointerCapture?.(event.pointerId);
  event.preventDefault();
  event.stopImmediatePropagation();
}
function moveDirectLayer(event){
  if(!directDrag||event.pointerId!==directDrag.pointerId)return;
  const api=window.protese3D;
  const rect=api.renderer.domElement.getBoundingClientRect();
  const pointer=new THREE.Vector2((event.clientX-rect.left)/rect.width*2-1,-((event.clientY-rect.top)/rect.height)*2+1);
  const raycaster=new THREE.Raycaster();raycaster.setFromCamera(pointer,api.camera);
  if(directDrag.mode==='rotate3d'){
    // Rebuild the rotation from the initial pointer position so every move
    // accumulates from the same baseline instead of resetting to the first
    // frame on each pointermove.
    const dx=event.clientX-directDrag.startX,dy=event.clientY-directDrag.startY;
    const up=new THREE.Vector3(0,1,0).applyQuaternion(api.camera.quaternion).normalize();
    const right=new THREE.Vector3(1,0,0).applyQuaternion(api.camera.quaternion).normalize();
    const yaw=new THREE.Quaternion().setFromAxisAngle(up,dx*.01);
    const pitch=new THREE.Quaternion().setFromAxisAngle(right,dy*.01);
    const delta=yaw.multiply(pitch);
    for(const item of directDrag.startWorld){
      const rotatedPosition=item.position.clone().sub(directDrag.startCenter).applyQuaternion(delta).add(directDrag.startCenter);
      setWorldPosition(item.object,rotatedPosition);
      setWorldRotation(item.object,delta.clone().multiply(item.rotation));
    }
  }else{
    const pointOnPlane=new THREE.Vector3();
    if(!raycaster.ray.intersectPlane(directDrag.plane,pointOnPlane))return;
    // Keep the object under the pointer: the intersection delta follows the
    // same direction as the user's hand movement on the clinical plane.
    const delta=pointOnPlane.sub(directDrag.startPoint);
    for(const item of directDrag.startWorld)setWorldPosition(item.object,item.position.clone().add(delta));
  }
  event.preventDefault();event.stopImmediatePropagation();
}
function endDirectLayerDrag(event,cancel=false){
  if(!directDrag||event.pointerId!==directDrag.pointerId)return;
  const drag=directDrag;directDrag=null;
  const api=window.protese3D;
  if(cancel){for(const item of drag.startWorld){setWorldPosition(item.object,item.position);setWorldRotation(item.object,item.rotation);}}
  if(!cancel&&automaticAlignment&&!relativePosesMatch(automaticAlignment.relativePoses,relativePoses(preview.mesh,api.getIntraoralLayerObjects()))){automaticAlignment=null;setRegistrationStatus('Posição relativa alterada. Recalcule o encaixe ou confira referências.');syncLayerControls();}
  if(!cancel&&lastRegistration&&!relativePosesMatch(lastRegistration.relativePoses,relativePoses(preview.mesh,api.getIntraoralLayerObjects()))){
    lastRegistration=null;setRegistrationStatus('A posição relativa STL/DICOM mudou. Refaça a conferência do alinhamento.','error');syncLayerControls();
  }
  api.orbit.enabled=drag.orbitEnabled;
  suppressNextDirectClick=true;
  if(api.renderer.domElement.hasPointerCapture?.(drag.pointerId))api.renderer.domElement.releasePointerCapture(drag.pointerId);
  event.preventDefault();event.stopImmediatePropagation();
}
function syncDicomLayerVisibility(){
  if(!preview?.mesh)return;
  const opacity=Number(softTissueOpacity.value);
  const overall=THREE.MathUtils.clamp(Number(dicomOpacityRange?.value||100)/100,.1,1);
  preview.setDisplay?.({visible:dicomVisibleToggle.checked,secondaryVisible:softTissueLayerToggle.checked,primaryVisible:boneLayerToggle.checked,primaryOpacity:layerDisplay.primaryOpacity,secondaryOpacity:opacity,overall,secondaryThreshold:layerDisplay.secondaryThreshold});
  const importedNerveVisible=!segmentationSegments.some(segment=>segment.nerve)||nerveLayerToggle.checked;
  for(const [group,visible,baseOpacity] of [[nerveLayer,nerveLayerToggle.checked,layerDisplay.nerveOpacity],[segmentationGroup,layerDisplay.segmentationVisible&&importedNerveVisible,layerDisplay.segmentationOpacity],[dicomMarkGroup,layerDisplay.marksVisible,layerDisplay.marksOpacity]]){
    if(!group)continue;group.visible=visible;group.traverse(node=>{
    const materials=Array.isArray(node.material)?node.material:(node.material?[node.material]:[]);
    for(const material of materials)applyLayerOpacity(material,baseOpacity,overall);
    });
  }
  softTissueOpacityValue.textContent=`${Math.round(opacity*100)}%`;
  syncDerivedLayerControls();updateProvenance();
}
function clearDicomMarks(){
  if(!dicomMarkGroup)return;
  for(const marker of [...dicomMarkGroup.children]){
    marker.geometry?.dispose();
    if(Array.isArray(marker.material))marker.material.forEach(material=>material.dispose());else marker.material?.dispose();
    dicomMarkGroup.remove(marker);
  }
  dicomMarkSerial=0;
}
function addDicomMark(voxel,detail={}){
  if(!preview?.mesh||!volume||!Array.isArray(voxel)||voxel.length!==3)return;
  if(!dicomMarkGroup){dicomMarkGroup=new THREE.Group();dicomMarkGroup.name='dicom-slice-markers';preview.mesh.add(dicomMarkGroup);}
  // The 3D DICOM layer uses a box spanning dimensions * spacing, with its
  // origin at the box center. The slice renderer uses voxel coordinates from
  // 0..dimensions-1, so use the same half-box origin here. Using
  // (dimensions-1)/2 introduced a half-voxel offset visible in the screenshots.
  const position=voxelToDicomLayerPosition(voxel,volume.dimensions,volume.spacing);
  const radius=Math.max(.8,Math.min(...volume.spacing)*1.5);
  const marker=new THREE.Mesh(new THREE.SphereGeometry(radius,16,10),new THREE.MeshBasicMaterial({color:0xffcf66,depthTest:false,depthWrite:false}));
  marker.position.fromArray(position);marker.renderOrder=45;marker.frustumCulled=false;marker.userData={sliceMark:true,serial:++dicomMarkSerial,view:detail.view||'corte',tool:detail.tool||'point',reviewRequired:true};
  dicomMarkGroup.add(marker);
  syncDicomLayerVisibility();
}
function addDicomAnnotation(mark){
  if(!preview?.mesh||!volume)return;
  if(!dicomMarkGroup){dicomMarkGroup=new THREE.Group();dicomMarkGroup.name='dicom-slice-markers';preview.mesh.add(dicomMarkGroup);}
  const projectionSegments=mark?.projection&&Array.isArray(mark.projectionRays)
    ?mark.projectionRays.map(ray=>ray.map(point=>physicalPointsToLayerPoints([point],volume.dimensions,volume.spacing)[0]))
    :[];
  const points=!mark?.projection&&Array.isArray(mark.volumePoints)?physicalPointsToLayerPoints(mark.volumePoints,volume.dimensions,volume.spacing):[];
  const segments=projectionSegments.length?projectionSegments:markingSegments(points,mark.tool);
  if(!segments.length)return;
  for(const [start,end] of segments){
    const material=new THREE.LineBasicMaterial({color:0xffcf66,depthTest:false,depthWrite:false,transparent:true});
    const line=new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(...start),new THREE.Vector3(...end)]),material);
    line.renderOrder=46;line.frustumCulled=false;line.userData={sliceMark:true,annotation:true,projectionRay:Boolean(mark?.projection),depthAmbiguous:Boolean(mark?.projection),serial:++dicomMarkSerial,view:mark.view||'corte',tool:mark.tool||'line',label:mark.label||'',points:[start.slice(),end.slice()],sourceVolumePoints:mark?.volumePoints?.map(point=>point.slice())||null,sourceProjectionRays:mark?.projectionRays?.map(ray=>ray.map(point=>point.slice()))||null,sourcePatientPoints:mark?.patientPoints?.map(point=>point.slice())||null,reviewRequired:true};
    dicomMarkGroup.add(line);
  }
  syncDicomLayerVisibility();
}
function syncDicomAnnotations(marks){
  // Rebuild the lightweight 3D representation from the workbench snapshot.
  // This makes undo/redo and view changes authoritative instead of leaving
  // orphaned lines from an earlier 2D state in the scene.
  clearDicomMarks();
  for(const mark of Array.isArray(marks)?marks:[])addDicomAnnotation(mark);
  syncDicomLayerVisibility();
}
function clearDicomSegmentations(){
  if(segmentationGroup){segmentationGroup.traverse(node=>{node.geometry?.dispose();node.material?.dispose?.();});segmentationGroup.parent?.remove(segmentationGroup);}
  segmentationGroup=null;segmentationSegments=[];layerDisplay.segmentationVisible=true;layerDisplay.segmentationOpacity=1;
}
function createDicomSegmentationLayers(){
  clearDicomSegmentations();
  if(!preview?.mesh||!volume?.segmentations?.length)return;
  const segments=volume.segmentations.flatMap(item=>item.segments||[]).filter(segment=>segment.mask?.length);
  if(!segments.length)return;
  segmentationGroup=new THREE.Group();segmentationGroup.name='dicom-segmentation-layers';preview.mesh.add(segmentationGroup);
  const [width,height,depth]=volume.dimensions;
  segmentationSegments=segments.map((segment,index)=>{
    const nerve=isNerveSegment(segment.label);
    const positions=[];const boundaryPositions=[];let setBits=0;
    for(let i=0;i<segment.mask.length;i++)if(segment.mask[i])setBits++;
    const stride=Math.max(1,Math.ceil(Math.cbrt(setBits/250000)));
    for(let z=0;z<depth;z+=stride)for(let y=0;y<height;y+=stride)for(let x=0;x<width;x+=stride){
      if(!segment.mask[(z*height+y)*width+x])continue;
      const position=voxelToDicomLayerPosition([x,y,z],volume.dimensions,volume.spacing);
      positions.push(...position);
      const boundary=[[-1,0,0],[1,0,0],[0,-1,0],[0,1,0],[0,0,-1],[0,0,1]].some(([dx,dy,dz])=>{
        const nx=x+dx*stride,ny=y+dy*stride,nz=z+dz*stride;
        return nx<0||ny<0||nz<0||nx>=width||ny>=height||nz>=depth||!segment.mask[(nz*height+ny)*width+nx];
      });
      if(boundary)boundaryPositions.push(...position);
    }
    const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
    const material=new THREE.PointsMaterial({color:nerve?0x3dd6b3:0x8aa9ff,size:Math.max(...volume.spacing)*1.3,sizeAttenuation:false,transparent:true,opacity:1,depthWrite:false});
    const points=new THREE.Points(geometry,material);points.name=`dicom-seg-${segment.number}-${index}`;points.renderOrder=12;points.frustumCulled=false;points.userData={dicomSegmentation:true,segmentNumber:segment.number,label:segment.label,isNerve:nerve,algorithmType:segment.algorithmType||null,algorithmName:segment.algorithmName||null,mappedFrames:segment.mappedFrames||0,voxelCount:setBits,reviewRequired:true};
    segmentationGroup.add(points);
    return {...segment,nerve,voxelCount:setBits,boundaryPositions,points};
  });
  const nerveCount=segmentationSegments.filter(segment=>segment.nerve).length;
  nerveLayerToggle.checked=nerveCount>0||nervePoints.length>1;
  nerveLayerToggle.closest('label').querySelector('span').textContent=nerveCount?`Canal · SEG (${nerveCount})`:nervePoints.length>1?`Canal manual · ${nervePoints.length} pontos`:'Canal manual';
  segmentationGroup.visible=layerDisplay.segmentationVisible;
  syncDicomLayerVisibility();
  window.dispatchEvent(new Event('exo-dicom-thickness-reference-ready'));
}
function setRegistrationStatus(message,state=''){
  registrationStatus.textContent=message;
  const mirror=document.querySelector('#dicomRegistrationMessage');if(mirror)mirror.textContent=message;
  const instructions=document.querySelector('#dicomRegistrationInstructions');if(instructions)instructions.textContent=registrationGuide.textContent;
  if(registerConfirm)registerConfirm.hidden=registration?.step!=='review';
  if(state)registrationStatus.dataset.state=state;else delete registrationStatus.dataset.state;
  window.dispatchEvent(new Event('exo-dicom-thickness-reference-ready'));
}
function updatePatientMatchStatus(){
  if(!patientMatchStatus)return;
  const result=matchPatientAssets({
    dicomPatientId:volume?.patientId,
    dicomPatientName:volume?.patientName,
    casePatientId:document.body.dataset.patientRecordCode,
    casePatientName:document.body.dataset.patientName,
    stlNames:window.protese3D?.getIntraoralFileNames?.()||[],
  });
  patientMatchStatus.dataset.state=result.state;
  patientMatchStatus.textContent=`Correspondência do paciente: ${result.label}. ${result.detail}`;
}
function clearRegistrationMarkers(){
  for(const marker of [...registrationMarkers.children]){marker.geometry.dispose();marker.material.dispose();registrationMarkers.remove(marker);}
}
function addRegistrationMarker(position,color){
  const api=window.protese3D;
  if(registrationMarkers.parent!==api?.scene)api?.scene?.add(registrationMarkers);
  const marker=new THREE.Mesh(new THREE.SphereGeometry(1.05,14,10),new THREE.MeshBasicMaterial({color,depthTest:false}));
  marker.position.fromArray(position);marker.renderOrder=40;marker.frustumCulled=false;registrationMarkers.add(marker);
}
function setRegistrationLayers(scanVisible,boneVisible){
  const api=window.protese3D;
  modelLayerToggle.checked=scanVisible;
  boneLayerToggle.checked=boneVisible;
  dicomVisibleToggle.checked=true;
  api?.setAnatomyLayerVisible?.(scanVisible);
  syncDicomLayerVisibility();
  syncLayerControls(api);
}
function updateRegistrationStep(){
  const step=registration?.step;
  const scanCount=registration?.scanPoints.length||0,ctCount=registration?.ctPoints.length||0;
  if(step==='scan-fit'){
    registrationGuide.textContent='STLs visíveis: clique em três referências distintas, bem distribuídas nas coroas. Ambas as arcadas serão alinhadas juntas, preservando a relação entre elas. Arraste para girar a câmera.';
    setRegistrationLayers(true,false);
    sliceDock.hidden=true;syncViewportSplit();
    setRegistrationStatus(`Escaneamento intraoral · ponto ${scanCount+1} de 3`);
  }else if(step==='ct-fit'){
    registrationGuide.textContent='DICOM: marque as mesmas três referências, na mesma ordem. Use os cortes originais à direita (ou Ampliar e marcar) para definir a profundidade; também pode clicar na superfície 3D.';
    setRegistrationLayers(false,true);
    setExamView('composite');
    setRegistrationStatus(`Tomografia · ponto ${ctCount+1} de 3`);
  }else if(step==='scan-check'){
    registrationGuide.textContent='O escaneamento foi transformado sem alterar escala. Agora marque três pontos diferentes dos usados no alinhamento para conferir o resultado.';
    setRegistrationLayers(true,false);
    sliceDock.hidden=true;syncViewportSplit();
    setRegistrationStatus(`Conferência independente no escaneamento · ponto ${registration.scanCheck.length+1} de 3`);
  }else if(step==='ct-check'){
    registrationGuide.textContent='Na tomografia, marque os mesmos três pontos de conferência, na mesma ordem. Esses pontos medem o resultado e não mudam o alinhamento.';
    setRegistrationLayers(false,true);
    setExamView('composite');
    setRegistrationStatus(`Conferência independente na tomografia · ponto ${registration.ctCheck.length+1} de 3`);
  }
  if(registration&&registration.framedStep!==step){
    registration.framedStep=step;
    requestAnimationFrame(()=>frameRegistrationTarget(step));
  }
}
function frameRegistrationTarget(step){
  if(!registration||registration.step!==step)return;
  const api=window.protese3D;
  if(step==='ct-fit'||step==='ct-check'){api.fitDicomLayer(preview);return;}
  api.scene.updateMatrixWorld(true);
  const box=new THREE.Box3();for(const entry of api.getIntraoralLayerObjects())if(entry.object.visible)box.expandByObject(entry.object);
  if(box.isEmpty())return;
  const center=box.getCenter(new THREE.Vector3()),size=box.getSize(new THREE.Vector3());
  const direction=api.camera.position.clone().sub(api.orbit.target).normalize();
  const distance=size.length()/2/Math.sin(THREE.MathUtils.degToRad(api.camera.fov/2))*1.2;
  api.orbit.target.copy(center);api.camera.position.copy(center).addScaledVector(direction,distance);
  api.camera.near=Math.max(.01,distance/1000);api.camera.far=Math.max(4000,distance*20);api.camera.updateProjectionMatrix();api.orbit.update();
}
function beginRegistration(){
  cancelAutomaticAlignment();
  const api=window.protese3D;
  if(registration)return;
  if(!volume||!preview||!api?.hasIntraoralScan?.()){setRegistrationStatus('Carregue uma tomografia e um STL intraoral da mesma arcada.','error');return;}
  showRegistrationDock(true);
  registerConfirmUnits.hidden=Boolean(api.isUnitScaleConfirmed?.());
  if(!api.isUnitScaleConfirmed?.()){
    registrationGuide.textContent='Confirme a unidade informada na exportação do escaneamento. Esta confirmação não altera a escala dos arquivos.';
    setRegistrationStatus('Antes do registro, confirme que as coordenadas dos STLs estão em milímetros.','error');return;
  }
  stopNerveTrace();setExamView('3d');
  selectionMode=false;moveSelectionMode=false;selectedLayerIds.clear();updateSelectionUi();
  api.orbit.enabled=true;
  mode.value='surface';updatePreview();
  api.setDicomAlignmentMode?.(false,alignMode.value,alignTarget?.value||'dicom');
  clearRegistrationMarkers();
  registration={step:'scan-fit',scanPoints:[],ctPoints:[],scanCheck:[],ctCheck:[],baselineWorld:api.getIntraoralWorldMatrix(),result:null,validation:null,applied:false};
  registerConfirmUnits.hidden=true;
  cancelRegistrationButton.hidden=false;confirmRegistrationButton.hidden=true;
  setRegistrationStatus('Registro por pontos iniciado. Clique diretamente na superfície 3D.');
  updateRegistrationStep();syncLayerControls(api);
}
function finishInitialFit(){
  const api=window.protese3D;
  try{
    const result=fitRigidRegistration(registration.scanPoints,registration.ctPoints);
    const baseline=new THREE.Matrix4().fromArray(registration.baselineWorld);
    const alignedWorld=baseline.premultiply(result.matrix);
    if(!api.setIntraoralWorldMatrix(alignedWorld.toArray()))throw new Error('Não foi possível aplicar a transformação ao escaneamento.');
    registration.result=result;registration.applied=true;registration.step='scan-check';
    api.fitDicomLayer?.(preview);
    clearRegistrationMarkers();
    for(const p of registration.scanPoints)addRegistrationMarker(new THREE.Vector3(...p).applyMatrix4(result.matrix).toArray(),0x8b9cf0);
    for(const p of registration.ctPoints)addRegistrationMarker(p,0xe4d7b4);
    updateRegistrationStep();
    setRegistrationStatus(`Transformação aplicada sem mudar a escala. Erro RMS nos 3 pares usados: ${number.format(result.rms)} mm; máximo ${number.format(result.maximum)} mm. Agora confira 3 pontos diferentes.`);
  }catch(error){clearRegistrationMarkers();registration.step='scan-fit';registration.scanPoints=[];registration.ctPoints=[];updateRegistrationStep();setRegistrationStatus(error.message||'Não foi possível calcular o registro. Distribua melhor os pontos.','error');}
}
function finishValidation(){
  try{
    registration.validation=calculatePairErrors(registration.scanCheck,registration.ctCheck);
    registration.step='review';
    registrationGuide.textContent='Revisão profissional obrigatória: confira a sobreposição 3D e os cortes em toda a região de interesse. Os desvios medidos nestes três pares não garantem a precisão em outros locais.';
    setRegistrationLayers(true,true);
    confirmRegistrationButton.hidden=false;cancelRegistrationButton.hidden=false;
    const {mean,rms,maximum}=registration.validation;
    setRegistrationStatus(`Conferência independente: média ${number.format(mean)} mm · RMS ${number.format(rms)} mm · máximo ${number.format(maximum)} mm. Revise visualmente antes de confirmar.`);
  }catch(error){setRegistrationStatus(error.message||'Falha ao calcular a conferência.','error');}
}
function handleRegistrationPick(event){
  const api=window.protese3D;
  if(!registration||registration.step==='review'||event.button!==0||event.target!==api?.renderer.domElement)return;
  event.preventDefault();event.stopPropagation();event.stopImmediatePropagation();
  const rect=api.renderer.domElement.getBoundingClientRect();
  api.scene.updateMatrixWorld(true);api.camera.updateMatrixWorld(true);
  registrationPointer.set(((event.clientX-rect.left)/rect.width)*2-1,-((event.clientY-rect.top)/rect.height)*2+1);
  registrationRaycaster.setFromCamera(registrationPointer,window.protese3D.camera);
  const scanStage=registration.step==='scan-fit'||registration.step==='scan-check';
  const target=scanStage?window.protese3D.getIntraoralRoot?.():findDicomSurface(preview?.mesh);
  if(!target){setRegistrationStatus('A camada necessária não está disponível para selecionar pontos.','error');return;}
  const hit=registrationRaycaster.intersectObject(target,true).find(item=>{for(let current=item.object;current;current=current.parent)if(!current.visible)return false;return true;});
  if(!hit){setRegistrationStatus('Clique diretamente sobre a superfície colorida visível.','error');return;}
  recordRegistrationPoint(hit.point.toArray());
}
function voxelScenePoint(voxel){
  preview.mesh.updateWorldMatrix(true,false);
  return preview.mesh.localToWorld(new THREE.Vector3(...voxelToDicomLayerPosition(voxel,volume.dimensions,volume.spacing))).toArray();
}
function recordRegistrationPoint(position){
  if(!registration||registration.step==='review')return;
  const points=registration.step==='scan-fit'?registration.scanPoints:registration.step==='ct-fit'?registration.ctPoints:registration.step==='scan-check'?registration.scanCheck:registration.ctCheck;
  if(points.some(p=>new THREE.Vector3(...p).distanceTo(new THREE.Vector3(...position))<.5)){setRegistrationStatus('Escolha uma referência diferente, separada por pelo menos 0,5 mm da anterior.','error');return;}
  if(registration.step==='scan-fit'){
    registration.scanPoints.push(position);addRegistrationMarker(position,0x8b9cf0);
    if(registration.scanPoints.length===3){registration.step='ct-fit';updateRegistrationStep();}else updateRegistrationStep();
  }else if(registration.step==='ct-fit'){
    registration.ctPoints.push(position);addRegistrationMarker(position,0xe4d7b4);
    if(registration.ctPoints.length===3)finishInitialFit();else updateRegistrationStep();
  }else if(registration.step==='scan-check'){
    registration.scanCheck.push(position);addRegistrationMarker(position,0xb49cff);
    if(registration.scanCheck.length===3){registration.step='ct-check';updateRegistrationStep();}else updateRegistrationStep();
  }else if(registration.step==='ct-check'){
    registration.ctCheck.push(position);addRegistrationMarker(position,0x35d4c3);
    if(registration.ctCheck.length===3)finishValidation();else updateRegistrationStep();
  }
}
function cancelRegistration(){
  if(registration?.applied)window.protese3D?.setIntraoralWorldMatrix?.(registration.baselineWorld);
  registration=null;registrationPointerDown=null;showRegistrationDock(false);cancelRegistrationButton.hidden=true;confirmRegistrationButton.hidden=true;
  clearRegistrationMarkers();registrationGuide.textContent='Importe o STL da mesma arcada, confirme a unidade e marque três referências nas coroas do escaneamento e do DICOM; depois confira três pares diferentes.';
  setRegistrationStatus(lastRegistration?'Registro anterior mantido. Você pode iniciar outro para substituí-lo.':'Registro cancelado. Nenhuma transformação foi confirmada.');
  setRegistrationLayers(true,true);syncLayerControls();
}
function confirmRegistration(){
  if(registration?.step!=='review'||!registration.validation)return;
  automaticAlignment=null;
  const {mean,rms,maximum}=registration.validation;
  lastRegistration={matrix:window.protese3D.getIntraoralWorldMatrix(),validation:registration.validation,relativePoses:relativePoses(preview.mesh,window.protese3D.getIntraoralLayerObjects()),method:'manual-landmarks',landmarkFrame:'scene-at-registration',frames:{dicomWorld:preview.mesh.matrixWorld.toArray(),stlWorldBefore:registration.baselineWorld,stlWorldAfter:window.protese3D.getIntraoralWorldMatrix()},fitPoints:{stl:registration.scanPoints,dicom:registration.ctPoints},checkPoints:{stl:registration.scanCheck,dicom:registration.ctCheck}};
  registration=null;showRegistrationDock(false);cancelRegistrationButton.hidden=true;confirmRegistrationButton.hidden=true;
  registrationGuide.textContent='Alinhamento aplicado nesta sessão. Toda estrutura, marcação e medida precisa de revisão e conferência do profissional antes de uso clínico ou fabricação.';
  setRegistrationStatus(`Desvio nos pontos de conferência: RMS ${number.format(rms)} mm, máximo ${number.format(maximum)} mm. Não representa a precisão de toda a anatomia. Salve o planejamento para preservar o registro.`);
  setRegistrationLayers(true,true);syncLayerControls();
  focusSelectedPin();
}
function restoreScanBase(){if(scanOriginalWorld)window.protese3D?.setIntraoralWorldMatrix?.(scanOriginalWorld);}
function handleScanReady(){
  const api=window.protese3D;
  if(!api?.hasIntraoralScan?.())return;
  const objectKey=api.getIntraoralLayerObjects().map(entry=>entry.object.uuid).join('|');
  if(objectKey!==sourceObjectKey){sourceObjectKey=objectKey;cancelAutomaticAlignment();automaticAlignment=null;autoAttemptKey='';scanOriginalWorld=api.getIntraoralWorldMatrix();}
  const fingerprintRequest=++scanFingerprintRequest;
  scanFingerprints=null;
  Promise.all((api.getCaseFiles?.()||[]).map(async({file})=>{
    const digest=await crypto.subtle.digest('SHA-256',await file.arrayBuffer());
    return {name:file.name,size:file.size,sha256:Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('')};
  })).then(files=>{if(fingerprintRequest===scanFingerprintRequest){scanFingerprints=files;tryRestoreSpatialState();maybeStartAutomaticAlignment();}}).catch(()=>setRegistrationStatus('Não foi possível verificar a identidade dos STLs. Reimporte os arquivos antes de salvar o registro.','error'));
  registration=null;lastRegistration=null;clearRegistrationMarkers();
  boneLayerToggle.checked=true;
  modelLayerToggle.checked=true;
  if(volume){api.setAnatomyLayerVisible(true);syncDicomLayerVisibility();}
  syncLayerControls(api);
  setRegistrationStatus(api.isUnitScaleConfirmed?.()?'STL carregado e unidade em mm confirmada.':'STL carregado. Confirme a unidade do STL em mm para habilitar o registro.');
  api.fitDicomLayer?.(preview);
  tryRestoreSpatialState();
}
viewport.addEventListener('pointerdown',event=>{if(registration&&event.target===window.protese3D?.renderer.domElement&&event.button===0)registrationPointerDown={x:event.clientX,y:event.clientY,id:event.pointerId};},true);
viewport.addEventListener('pointerup',event=>{const down=registrationPointerDown;registrationPointerDown=null;if(down&&down.id===event.pointerId&&Math.hypot(event.clientX-down.x,event.clientY-down.y)<5)handleRegistrationPick(event);},true);
viewport.addEventListener('pointercancel',()=>{registrationPointerDown=null;},true);
registerFooter?.addEventListener('click',beginRegistration);
registerConfirmUnits?.addEventListener('click',()=>{const input=document.querySelector('#unitConfirm');if(!input||input.disabled)return;input.checked=true;input.dispatchEvent(new Event('change',{bubbles:true}));beginRegistration();});
registerConfirm?.addEventListener('click',confirmRegistration);
document.querySelector('#dicomRegisterCancel')?.addEventListener('click',cancelRegistration);
window.addEventListener('intraoral-scan-ready',handleScanReady);
document.querySelector('#openDicomExam').addEventListener('click',()=>{activateStage();fileInput.click();});
stageImport.addEventListener('click',()=>fileInput.click());
stageToggle?.addEventListener('click',()=>{
  const collapsed=stageControls.classList.toggle('is-collapsed');
  stageBody.hidden=collapsed;
  stageToggle.setAttribute('aria-expanded',String(!collapsed));
  stageToggle.textContent=collapsed?'Abrir':'Fechar';
  stageToggle.title=collapsed?'Abrir menu completo do exame DICOM':'Fechar menu do exame DICOM';
});
dicomFooterToggle?.addEventListener('click',()=>{
  if(!volume)return;
  stageControls.hidden=false;
  stageControls.classList.remove('is-collapsed');
  stageBody.hidden=false;
  stageToggle?.setAttribute('aria-expanded','true');
  if(stageToggle){stageToggle.textContent='Fechar';stageToggle.title='Fechar menu completo do exame DICOM';}
});
dicomSlicesFooterToggle?.addEventListener('click',()=>{
  if(!volume)return;
  if(sliceDock.hidden){
    stopNerveTrace();
    setExamView('composite');
    requestAnimationFrame(drawSlices);
  }else{
    sliceDock.hidden=true;
    syncViewportSplit();
    syncLayerControls();
  }
});
closeStage.addEventListener('click',closeExamStage);
function resetExam(){
  cancelAutomaticAlignment();automaticAlignment=null;autoAttemptKey='';
  pendingSpatialState=null;registrationPointerDown=null;showRegistrationDock(false);
  workbench.setVolume(null);
  clearDicomMarks();
  stopNerveTrace();
  restoreScanBase();
  registration=null;lastRegistration=null;clearRegistrationMarkers();
  cancelRegistrationButton.hidden=true;confirmRegistrationButton.hidden=true;
  sliceDock.hidden=true;
  currentExamView='3d';
  if(dicomViewPicker)dicomViewPicker.hidden=true;
  if(dicomSlicesFooterToggle){
    dicomSlicesFooterToggle.hidden=true;
    dicomSlicesFooterToggle.setAttribute('aria-pressed','false');
  }
  transformControls.hidden=true;
  selectionControls.hidden=true;selectionMode=false;moveSelectionMode=false;selectedLayerIds.clear();selectionDrag=null;updateSelectionUi();
  directDrag=null;suppressNextDirectClick=false;
  if(dialog.open)dialog.close();
  worker?.terminate();
  worker=undefined;
  activeArchiveFile=null;
  activeArchiveObjectPath=null;
  activeArchiveSeries=0;
  window.protese3D?.unmountDicomLayer();
  preview=undefined;
  dicomMarkGroup=null;
  clearDicomSegmentations();
  volume=undefined;
  if(dicomViewPicker)dicomViewPicker.hidden=true;
  nerveLayer=null;nervePoints.length=0;nerveLayerToggle.checked=false;
  boneLayerToggle.checked=true;softTissueLayerToggle.checked=false;softTissueOpacity.value='0.24';modelLayerToggle.checked=Boolean(window.protese3D?.hasIntraoralScan?.());nerveLayerToggle.checked=false;
  Object.assign(layerDisplay,{primaryOpacity:1,secondaryThreshold:-350,nerveOpacity:1,marksOpacity:1,segmentationOpacity:1,segmentationVisible:true,marksVisible:true});
  if(derivedControls.get('secondaryThreshold'))derivedControls.get('secondaryThreshold').value='-350';
  syncDerivedLayerControls();
  if(layerLockToggle){layerLockToggle.checked=true;layerLockToggle.dataset.locked='true';}
  if(dicomVisibleToggle)dicomVisibleToggle.checked=true;
  if(dicomOpacityRange)dicomOpacityRange.value='100';
  alignToggle.dataset.active='false';alignToggle.textContent='Alinhar';alignToggle.title='Ativar o alinhamento manual da camada selecionada';
  document.querySelector('#nervePointCount').textContent='0 pontos · clique no corte para marcar';
  seriesSelect.replaceChildren();
  seriesSelect.disabled=true;
  grid.hidden=true;
  status.dataset.error='false';
  request++;
}
function openArchive(file,seriesIndex=0,objectPath=null){
  if(!file)return;
  if(file.size>768*1024*1024){showError('Escolha um pacote DICOM menor que 768 MB.');return;}
  activateStage();
  resetExam();
  activeArchiveFile=file;
  activeArchiveObjectPath=objectPath;
  activeArchiveSeries=Math.max(0,Number(seriesIndex)||0);
  worker=new Worker('./dicom-worker.js');
  worker.onmessage=handleWorker;
  worker.onerror=()=>{cancelAutomaticAlignment();syncLayerControls();showError('O leitor DICOM foi interrompido. Tente reabrir o exame.');};
  status.textContent='Abrindo pacote local…';
  worker.postMessage({id:++request,file});
}
function spatialFiles(){return scanFingerprints||[];}
function getSpatialState(){
  const api=window.protese3D;if(!volume||!preview||!api?.hasIntraoralScan?.()||!scanFingerprints||autoAlignmentJob)return null;
  api.scene.updateMatrixWorld(true);
  return {version:1,seriesInstanceUid:volume.seriesInstanceUid,files:spatialFiles(),unitsConfirmed:api.isUnitScaleConfirmed(),dicomWorld:preview.mesh.matrixWorld.toArray(),stlWorld:api.getIntraoralWorldMatrix(),originalStlWorld:scanOriginalWorld,
    layers:api.getIntraoralLayerObjects().map(({id,object})=>({id,matrix:object.matrix.toArray()})),registration:registration?null:lastRegistration,automaticAlignment};
}
function restoreSpatialState(record){pendingSpatialState=record||null;tryRestoreSpatialState();}
function tryRestoreSpatialState(){
  const api=window.protese3D;if(!pendingSpatialState||!volume||!preview||!api?.hasIntraoralScan?.()||!scanFingerprints)return;
  const record=pendingSpatialState;pendingSpatialState=null;
  restoringSpatialState=true;
  try{
    if(!spatialRecordMatches(record,volume.seriesInstanceUid,spatialFiles()))throw Error('O registro salvo não corresponde à série DICOM ou aos STLs carregados.');
    rigidMatrix(record.dicomWorld);rigidMatrix(record.stlWorld);if(record.originalStlWorld)rigidMatrix(record.originalStlWorld);
    const entries=api.getIntraoralLayerObjects();
    if(!Array.isArray(record.layers)||record.layers.length!==entries.length||record.layers.some((item,i)=>item.id!==entries[i].id))throw Error('As camadas do registro salvo são diferentes das camadas atuais.');
    for(const item of record.layers)rigidMatrix(item.matrix);
    const unitInput=document.querySelector('#unitConfirm');
    if(record.unitsConfirmed===true&&unitInput&&!unitInput.disabled&&!unitInput.checked){unitInput.checked=true;unitInput.dispatchEvent(new Event('change'));}
    setObjectWorldMatrix(preview.mesh,record.dicomWorld);api.setIntraoralWorldMatrix(record.stlWorld);
    entries.forEach(({object},i)=>{new THREE.Matrix4().fromArray(record.layers[i].matrix).decompose(object.position,object.quaternion,object.scale);object.updateMatrix();object.updateWorldMatrix(false,true);});
    scanOriginalWorld=record.originalStlWorld||record.stlWorld;
    const candidate=record.registration;
    lastRegistration=candidate&&candidate.method==='manual-landmarks'&&Number.isFinite(candidate.validation?.rms)&&candidate.validation.rms>=0&&Number.isFinite(candidate.validation?.maximum)&&candidate.validation.maximum>=0&&relativePosesMatch(candidate.relativePoses,relativePoses(preview.mesh,entries))?candidate:null;
    const proposed=record.automaticAlignment;
    if(proposed?.baselineRelative)rigidMatrix(proposed.baselineRelative);
    automaticAlignment=proposed&&proposed.method==='native-intensity-rigid-icp'&&proposed.seriesInstanceUid===volume.seriesInstanceUid&&proposed.baselineRelative&&Number.isFinite(proposed.rms)&&proposed.rms>=0&&relativePosesMatch(proposed.relativePoses,relativePoses(preview.mesh,entries))?proposed:null;
    const identity=(m)=>m.every((n,i)=>Math.abs(n-(i%5===0?1:0))<1e-8);
    if(lastRegistration||automaticAlignment||!identity(record.stlWorld)||record.layers.some(entry=>!identity(entry.matrix)))autoAttemptKey=automaticKey();
    syncLayerControls();api.fitDicomLayer?.(preview);
    setRegistrationStatus(lastRegistration?`Alinhamento salvo restaurado. RMS de conferência ${number.format(lastRegistration.validation.rms)} mm; confira o resultado nos cortes.`:'Posições salvas restauradas. Alinhamento ainda precisa de conferência profissional.');
  }catch(error){setRegistrationStatus(error.message,'error');}
  finally{restoringSpatialState=false;}
  maybeStartAutomaticAlignment();
}
function getThicknessReferences(){
  if(!preview?.mesh||!volume)return [];
  preview.mesh.updateWorldMatrix(true,true);
  // A proposta automática ainda precisa ser conferida pelo profissional; só
  // o registro confirmado por pontos libera a medição como dado utilizável.
  const registrationConfirmed=Boolean(lastRegistration);
  const segmented=segmentationSegments.filter(segment=>isBoneThicknessSegment(segment.label)&&segment.boundaryPositions?.length).map(segment=>{
    const positions=new Float32Array(segment.boundaryPositions.length);
    const point=new THREE.Vector3();
    for(let index=0;index<segment.boundaryPositions.length;index+=3){
      point.set(segment.boundaryPositions[index],segment.boundaryPositions[index+1],segment.boundaryPositions[index+2]).applyMatrix4(preview.mesh.matrixWorld);
      positions[index]=point.x;positions[index+1]=point.y;positions[index+2]=point.z;
    }
    return {number:segment.number,label:segment.label,positions,voxelSpacingMm:volume.spacing.slice(),mappedFrames:segment.mappedFrames||0,registrationConfirmed,source:'DICOM SEG'};
  });
  if(segmented.length)return segmented;
  // Fallback uses the actual primary isosurface rendered from the DICOM
  // intensities. It is not an anatomical classification and is deliberately
  // exposed as a derived threshold source in the report/UI.
  let surface=null;
  preview.mesh.traverse(node=>{if(!surface&&node.userData?.dicomSurface&&node.geometry?.attributes?.position?.count)surface=node;});
  const attribute=surface?.geometry?.attributes?.position;
  if(!surface||!attribute?.count)return [];
  surface.updateWorldMatrix(true,false);
  const stride=Math.max(1,Math.ceil(attribute.count/12000));
  const positions=new Float32Array(Math.ceil(attribute.count/stride)*3),point=new THREE.Vector3();
  let offset=0;
  for(let index=0;index<attribute.count;index+=stride){
    point.fromBufferAttribute(attribute,index).applyMatrix4(surface.matrixWorld);
    positions[offset++]=point.x;positions[offset++]=point.y;positions[offset++]=point.z;
  }
  return [{number:null,label:'Contorno ósseo derivado do DICOM',positions:positions.slice(0,offset),voxelSpacingMm:volume.spacing.slice(),mappedFrames:0,registrationConfirmed,source:'DICOM derivado por limiar',thresholdHu:Number.isFinite(surface.userData.thresholdHu)?surface.userData.thresholdHu:650}];
}
function reviewGingivaSegment({outer,inner,thicknessMm,referenceLabel}){
  if(!volume||!preview?.mesh||!lastRegistration||!window.protese3D?.isUnitScaleConfirmed?.())return false;
  const toMm=world=>scenePointToVoxel(world).map((n,i)=>n*volume.spacing[i]);
  const a=toMm(outer),b=toMm(inner);
  const distance=Math.hypot(...a.map((n,i)=>n-b[i]));
  if(Math.abs(distance-thicknessMm)>Math.max(.01,thicknessMm*.001))return false;
  const frame=makeSegmentFrame(volume,a,b);
  if(!frame)return false;
  const image=renderGingivaReviewFrame(volume,frame,480,Math.max(1,Number(windowInput.value)),Number(levelInput.value));
  const dialog=document.createElement('dialog');
  const heading=document.createElement('h2');heading.textContent='Conferência da estimativa no corte DICOM';
  const summary=document.createElement('p');
  summary.textContent=thicknessMm.toLocaleString('pt-BR',{maximumFractionDigits:2})+' mm · '+referenceLabel+' · revisão profissional obrigatória.';
  const legend=document.createElement('p');legend.textContent='Branco: gengiva externa. Amarelo: referência interna. O corte contém os dois pontos.';
  const canvas=document.createElement('canvas');canvas.width=image.width;canvas.height=image.height;
  canvas.style.maxWidth='100%';canvas.setAttribute('role','img');canvas.setAttribute('aria-label',legend.textContent);
  const ctx=canvas.getContext('2d');if(!ctx)return false;
  ctx.putImageData(new ImageData(image.data,image.width,image.height),0,0);
  const [x1,x2]=frame.endpointFractions.map(n=>n*(canvas.width-1)),y=(canvas.height-1)/2;
  ctx.strokeStyle='#f5d04d';ctx.lineWidth=3;ctx.beginPath();ctx.moveTo(x1,y);ctx.lineTo(x2,y);ctx.stroke();
  for(const [x,color] of [[x1,'#fff'],[x2,'#f5d04d']]){ctx.fillStyle=color;ctx.beginPath();ctx.arc(x,y,5,0,2*Math.PI);ctx.fill();}
  const close=document.createElement('button');close.type='button';close.textContent='Fechar';close.onclick=()=>dialog.close();
  dialog.setAttribute('aria-label',heading.textContent);dialog.style.maxWidth='min(560px, 92vw)';
  dialog.append(heading,summary,canvas,legend,close);document.body.append(dialog);
  dialog.addEventListener('close',()=>dialog.remove(),{once:true});dialog.showModal();return true;
}
window.exoDicomPersistence={openArchive,reviewGingivaSegment,getArchiveFile:()=>activeArchiveFile,getArchiveObjectPath:()=>activeArchiveObjectPath,getSeriesIndex:()=>activeArchiveSeries,getSpatialState,restoreSpatialState,isRestoring:()=>restoringSpatialState,getThicknessReferences};
async function openCombinedFiles(files){
  if(!files.length)return;
  activateStage();
  const archives=files.filter(file=>/\.(zip|rar)$/i.test(file.name));
  const scans=files.filter(file=>/\.stl$/i.test(file.name));
  if(archives.length!==1||scans.length<1||archives.length+scans.length!==files.length){
    status.textContent='Selecione um pacote DICOM ZIP/RAR e pelo menos um STL. Outros tipos de arquivo não são aceitos.';
    status.dataset.error='true';
    return;
  }
  status.dataset.error='false';
  status.textContent=`Abrindo a tomografia e ${scans.length} STL${scans.length===1?'':'s'} no mesmo palco 3D…`;
  openArchive(archives[0]);
  const imported=await window.protese3D?.importSTLLayers?.(scans);
  if(!imported){
    status.textContent='A tomografia está sendo carregada, mas os STLs não foram importados. Tente novamente pelo botão de camadas STL.';
    status.dataset.error='true';
    return;
  }
  setExamView('3d');
  registrationGuide.textContent='Tomografia e escaneamentos estão no mesmo palco 3D. Confirme a unidade dos STLs e marque três pares de coroas para alinhá-los.';
  setRegistrationStatus(`Tomografia e ${scans.length} STL${scans.length===1?'':'s'} abertos no mesmo palco 3D. O alinhamento ainda precisa ser confirmado por pontos correspondentes.`);
}
openCombinedButton.addEventListener('click',()=>{combinedFilesInput.value='';combinedFilesInput.click();});
combinedFilesInput.addEventListener('change',event=>openCombinedFiles([...event.target.files]));
function showError(message){
  status.textContent=message;
  status.dataset.error='true';
}
function waitForStageApi(timeout=8000){
  if(window.protese3D?.mountDicomLayer)return Promise.resolve(window.protese3D);
  return new Promise(resolve=>{
    let settled=false;
    const finish=()=>{if(settled)return;settled=true;window.removeEventListener('protese3d-ready',finish);resolve(window.protese3D?.mountDicomLayer?window.protese3D:null);};
    window.addEventListener('protese3d-ready',finish,{once:true});
    setTimeout(finish,timeout);
  });
}
function handleWorker({data}){
  if(data.id!==request)return;
  if(data.alignmentId){receiveAutomaticAlignment(data);return;}
  if(data.error){seriesSelect.disabled=!seriesSelect.options.length;showError(data.error);return;}
  status.dataset.error='false';
  if(data.status){status.textContent=data.status;return;}
  if(data.series){
    for(const [i,item] of data.series.entries()){
      const [w,h,d]=item.dimensions;
      seriesSelect.add(new Option(`Série ${i+1} · ${w} × ${h} · ${d} cortes`,i));
    }
    loadSeries(Math.min(activeArchiveSeries,Math.max(0,data.series.length-1)));
  }else if(data.volume){
    showVolume(data.volume);
  }
}
function loadSeries(index){
  cancelAutomaticAlignment();automaticAlignment=null;autoAttemptKey='';
  restoreScanBase();registration=null;lastRegistration=null;clearRegistrationMarkers();showRegistrationDock(false);
  activeArchiveSeries=index;
  window.protese3D?.unmountDicomLayer();
  clearDicomSegmentations();
  nerveLayer=null;nervePoints.length=0;nerveLayerToggle.checked=false;
  alignToggle.dataset.active='false';alignToggle.textContent='Alinhar';alignToggle.title='Ativar o alinhamento manual da camada selecionada';
  document.querySelector('#nervePointCount').textContent='Traçado manual · não é detecção automática';
  preview=undefined;
  volume=undefined;
  grid.hidden=true;
  seriesSelect.disabled=true;
  status.textContent='Preparando a série selecionada…';
  worker.postMessage({id:++request,index});
}
fileInput.addEventListener('change',()=>openArchive(fileInput.files[0]));
fileInput.addEventListener('click',()=>{fileInput.value='';});
seriesSelect.addEventListener('change',()=>{pendingSpatialState=null;loadSeries(Number(seriesSelect.value));});
dialog.addEventListener('dragover',event=>event.preventDefault());
dialog.addEventListener('drop',event=>{event.preventDefault();openArchive(event.dataTransfer.files[0]);});

async function showVolume(next){
  workbench.setVolume(next);
  clearDicomMarks();
  dicomMarkGroup=null;
  const currentLayerRequest=++layerRequest;
  volume=next;
  const {dimensions,spacing}=volume;
  dimensions.forEach((n,i)=>point[i]=Math.floor(n/2));
  windowInput.value=volume.window;
  levelInput.value=volume.center;
  for(const p of planes){
    p.range.max=dimensions[p.axis]-1;
    p.canvas.width=dimensions[p.x];
    p.canvas.height=dimensions[p.y];
    p.canvas.style.setProperty('--slice-ratio',String(dimensions[p.x]*spacing[p.x]/(dimensions[p.y]*spacing[p.y])));
    p.image=p.context.createImageData(p.canvas.width,p.canvas.height);
  }
  seriesSelect.disabled=false;
  grid.hidden=true;
  const standard=volume.directions.every((axis,i)=>axis.every((component,j)=>Math.abs(component-(i===j?1:0))<.001));
  const labels=standard?['Axial','Coronal','Sagital']:['Plano de aquisição','Reconstrução X–Z','Reconstrução Y–Z'];
  for(const [i,plane] of planes.entries()){
    plane.panel.querySelector('h3 span').textContent=labels[i];
    plane.canvas.setAttribute('aria-label',labels[i]);
    plane.range.setAttribute('aria-label',`Posição · ${labels[i]}`);
  }
  status.textContent=`${dimensions.join(' × ')} voxels · ${spacing.map(v=>number.format(v)).join(' × ')} mm${standard?'':' · eixos da aquisição'}`;
  try{
    // Show the decoded slices before building the CPU-intensive 3D surface.
    // Yield one frame so the browser can paint them and the progress message.
    // Start on the uncluttered 3D view. The compact picker lets the user open
    // all cuts or just one plane without covering the model on load.
    setExamView('3d');
    status.textContent='Cortes carregados · preparando a superfície 3D…';
    drawSlices();
    await new Promise(resolve=>requestAnimationFrame(resolve));
    if(currentLayerRequest!==layerRequest)return;
    preview=createVolumeLayer(volume);
    nerveLayer=new THREE.Group();nerveLayer.name='dicom-nerve-trace';preview.mesh.add(nerveLayer);
    createDicomSegmentationLayers();
    const api=await waitForStageApi();
    if(currentLayerRequest!==layerRequest){preview.dispose();return;}
    if(!api)throw new Error('O palco 3D principal não pôde ser inicializado. Recarregue a página e tente novamente.');
    api.mountDicomLayer(preview);
    tryRestoreSpatialState();
    syncLayerControls(api);
    updatePreview();
    const hasScan=Boolean(api.hasIntraoralScan?.());
    document.querySelector('#caseName').textContent=hasScan?'Tomografia + escaneamento intraoral':'Tomografia DICOM';
    document.querySelector('#caseStatus').textContent=hasScan?(lastRegistration?'DICOM + STL · registro conferido':'DICOM + STL · alinhamento pendente'):'Prévia por limiar · cortes sincronizados';
    document.querySelector('#meshInfo').textContent=`${dimensions.join(' × ')} voxels originais · prévia 3D derivada${hasScan?' + STL':''} · revisão profissional`;
    focusSelectedPin();
    status.textContent=`${dimensions.join(' × ')} voxels originais · ${spacing.map(v=>number.format(v)).join(' × ')} mm · prévia derivada; confira origem e processamento nas camadas.`;
  }catch(error){
    showError(error?.message||'Renderização 3D indisponível neste navegador.');
  }
  drawSlices();
  maybeStartAutomaticAlignment();
}
function queueDraw(){
  if(!frame)frame=requestAnimationFrame(()=>{frame=0;drawSlices();});
}
function drawSlices(){
  if(!volume)return;
  const width=Math.max(1,Number(windowInput.value)),center=Number(levelInput.value);
  const low=center-width/2,coords=[...point];
  for(const p of planes){
    const {canvas,context,image}=p;
    coords[p.axis]=point[p.axis];
    let index=0;
    for(let row=0;row<canvas.height;row++){
      coords[p.y]=p.flip?canvas.height-1-row:row;
      for(let col=0;col<canvas.width;col++){
        coords[p.x]=col;
        const sample=sampleDicom(volume,coords[0],coords[1],coords[2]);
        const gray=Math.round(Math.max(0,Math.min(255,(sample-low)*255/width)));
        const value=volume.invert?255-gray:gray;
        image.data[index++]=value;image.data[index++]=value;image.data[index++]=value;image.data[index++]=255;
      }
    }
    context.putImageData(image,0,0);
    if(selectedPinTrajectory&&preview?.mesh&&lastRegistration){
      const entry=scenePointToVoxel(selectedPinTrajectory.entry),tip=scenePointToVoxel(selectedPinTrajectory.tip);
      const x=entry[p.x]+.5;
      const tipX=tip[p.x]+.5;
      const yRaw=entry[p.y];
      const tipYRaw=tip[p.y];
      const y=(p.flip?canvas.height-1-yRaw:yRaw)+.5;
      const tipY=(p.flip?canvas.height-1-tipYRaw:tipYRaw)+.5;
      context.save();
      context.lineCap='round';
      context.lineWidth=Math.max(3,canvas.width/170);
      context.setLineDash([Math.max(4,canvas.width/90),Math.max(3,canvas.width/150)]);
      context.strokeStyle='rgba(18,24,25,.85)';
      context.beginPath();context.moveTo(x,y);context.lineTo(tipX,tipY);context.stroke();
      context.lineWidth=Math.max(1.5,canvas.width/420);
      context.strokeStyle='#f2c66d';
      context.beginPath();context.moveTo(x,y);context.lineTo(tipX,tipY);context.stroke();
      context.setLineDash([]);
      context.beginPath();context.arc(x,y,Math.max(4,canvas.width/100),0,Math.PI*2);
      context.fillStyle='#f2c66d';context.fill();
      context.lineWidth=Math.max(1.5,canvas.width/400);context.strokeStyle='#182021';context.stroke();
      context.restore();
    }
    const x=point[p.x]+.5,y=(p.flip?canvas.height-1-point[p.y]:point[p.y])+.5;
    context.lineWidth=Math.max(1,canvas.width/350);
    context.strokeStyle=planes.find(other=>other.axis===p.x).color;
    context.beginPath();context.moveTo(x,0);context.lineTo(x,canvas.height);context.stroke();
    context.strokeStyle=planes.find(other=>other.axis===p.y).color;
    context.beginPath();context.moveTo(0,y);context.lineTo(canvas.width,y);context.stroke();
    for(const nervePoint of nervePoints){
      if(Math.abs(nervePoint[p.axis]-point[p.axis])>.75)continue;
      const nx=nervePoint[p.x]+.5,ny=(p.flip?canvas.height-1-nervePoint[p.y]:nervePoint[p.y])+.5;
      context.beginPath();context.arc(nx,ny,Math.max(3,canvas.width/150),0,Math.PI*2);
      context.fillStyle='#ff4f5e';context.fill();context.lineWidth=Math.max(1,canvas.width/500);context.strokeStyle='#fff1e7';context.stroke();
    }
    p.range.value=point[p.axis];
    p.counter.value=`${point[p.axis]+1}/${volume.dimensions[p.axis]}`;
  }
}
for(const p of planes){
  p.range.addEventListener('input',()=>{point[p.axis]=Number(p.range.value);queueDraw();});
  p.canvas.addEventListener('wheel',event=>{
    if(!volume||!event.deltaY)return;
    event.preventDefault();
    point[p.axis]=Math.max(0,Math.min(volume.dimensions[p.axis]-1,point[p.axis]+Math.sign(event.deltaY)));
    queueDraw();
  },{passive:false});
  p.canvas.addEventListener('click',event=>{
    if(!volume)return;
    const box=p.canvas.getBoundingClientRect();
    point[p.x]=Math.max(0,Math.min(p.canvas.width-1,Math.floor((event.clientX-box.left)*p.canvas.width/box.width)));
    const row=Math.max(0,Math.min(p.canvas.height-1,Math.floor((event.clientY-box.top)*p.canvas.height/box.height)));
    point[p.y]=p.flip?p.canvas.height-1-row:row;
    if(registration?.step==='ct-fit'||registration?.step==='ct-check'){
      recordRegistrationPoint(voxelScenePoint(point));queueDraw();return;
    }
    if(nerveTraceActive){
      const next=point.map(Number),last=nervePoints.at(-1);
      if(!last||Math.hypot(...next.map((value,index)=>(value-last[index])*volume.spacing[index]))>.5){nervePoints.push(next);updateNerveLayer();}
    }
    queueDraw();
  });
}
for(const input of [windowInput,levelInput])input.addEventListener('input',queueDraw);
function updatePreview(){preview?.update(Number(threshold.value),mode.value);syncDicomLayerVisibility();}
threshold.addEventListener('input',updatePreview);
mode.addEventListener('change',updatePreview);
function updateNerveLayer(){
  if(!nerveLayer||!volume)return;
  for(const child of [...nerveLayer.children]){
    child.geometry?.dispose();
    if(Array.isArray(child.material))child.material.forEach(material=>material.dispose());
    else child.material?.dispose();
    nerveLayer.remove(child);
  }
  if(nervePoints.length>=2){
    const positions=nervePoints.map(([x,y,z])=>new THREE.Vector3(
      x*volume.spacing[0]-volume.dimensions[0]*volume.spacing[0]/2,
      y*volume.spacing[1]-volume.dimensions[1]*volume.spacing[1]/2,
      z*volume.spacing[2]-volume.dimensions[2]*volume.spacing[2]/2
    ));
    const line=new THREE.Line(new THREE.BufferGeometry().setFromPoints(positions),new THREE.LineBasicMaterial({color:0x35d4c3,depthTest:true}));
    line.name='manual-nerve-canal-trace';line.userData={annotation:true,method:'manual-polyline',anatomyConfirmed:false};line.frustumCulled=false;line.renderOrder=7;nerveLayer.add(line);
  }
  nerveLayerToggle.checked=nervePoints.length>=2;
  nerveLayer.visible=nervePoints.length>=2&&nerveLayerToggle.checked;
  document.querySelector('#nervePointCount').textContent=`${nervePoints.length} ${nervePoints.length===1?'ponto':'pontos'} · traçado manual, não automático`;
  syncLayerControls();queueDraw();
}
function startNerveTrace(){
  if(!volume)return;
  nerveTraceActive=true;
  grid.hidden=false;setExamView('2d');
  traceNerveButton.classList.add('is-active');
  traceNerveButton.textContent='Marcação ativa · clique nas fatias';
  sliceDockHint.textContent='Marcação ativa · clique nas fatias para traçar o nervo. Arraste o canto inferior direito para redimensionar.';
  requestAnimationFrame(drawSlices);
}
function stopNerveTrace(){
  nerveTraceActive=false;
  traceNerveButton?.classList.remove('is-active');
  if(traceNerveButton)traceNerveButton.textContent='Traçar referência do canal · manual';
  if(sliceDockHint)sliceDockHint.textContent='Arraste o canto inferior direito para redimensionar.';
}
function undoNervePoint(){if(nervePoints.length){nervePoints.pop();updateNerveLayer();}}
function clearNervePoints(){nervePoints.length=0;updateNerveLayer();}
boneLayerToggle.addEventListener('change',()=>syncLayerControls());
softTissueLayerToggle.addEventListener('change',()=>{
  syncDicomLayerVisibility();
  if(softTissueLayerToggle.checked)setRegistrationStatus('Contorno adicional por limiar ligado. Não identifica tecido mole; ajuste o limiar e confira nos cortes.');
});
softTissueOpacity.addEventListener('input',syncDicomLayerVisibility);
dicomVisibleToggle?.addEventListener('change',()=>{
  const mesh=window.protese3D?.getDicomLayer?.()?.mesh||preview?.mesh;
  if(mesh)mesh.visible=dicomVisibleToggle.checked;
  syncLayerControls();
});
dicomOpacityRange?.addEventListener('input',()=>syncDicomLayerVisibility());
modelLayerToggle.addEventListener('change',()=>{
  const api=window.protese3D;
  if(!api?.setAnatomyLayerVisible?.(modelLayerToggle.checked)){modelLayerToggle.checked=false;layerHint.textContent='Importe o STL do escaneamento intraoral para ativar esta camada.';return;}
});
layerLockToggle?.addEventListener('change',()=>{
  const locked=layerLockToggle.checked;
  if(locked){
    window.protese3D?.setDicomAlignmentMode?.(false,alignMode.value,alignTarget?.value||'dicom');
    alignToggle.dataset.active='false';
    alignToggle.textContent='Alinhar';
  }
  syncLayerControls();
  layerHint.textContent=locked
    ? 'Camadas fixadas. Desmarque “Fixar camadas” para mover uma camada individual.'
    : 'Camadas destravadas. Ctrl+arraste uma camada para mover; arraste sobre ela para girar em 3D.';
});
nerveLayerToggle.addEventListener('change',syncDicomLayerVisibility);
alignToggle.addEventListener('click',()=>{
  const api=window.protese3D,enabled=alignToggle.dataset.active!=='true',target=alignTarget?.value||'dicom';
  if(!volume){layerHint.textContent='Abra uma tomografia antes de alinhar as camadas.';return;}
  if(enabled&&layerLockToggle?.checked!==false){layerHint.textContent='Desmarque “Fixar camadas” para movimentar uma camada individual.';return;}
  if(target!=='dicom'&&!api?.hasAnatomyLayer?.()){layerHint.textContent='Importe um STL antes de movimentar esta camada.';return;}
  if(api.setDicomAlignmentMode?.(enabled,alignMode.value,alignTarget?.value||'dicom')){
    alignToggle.dataset.active=String(enabled);
    alignToggle.textContent=enabled?'Concluir':'Alinhar';
    alignToggle.title=enabled?'Concluir o alinhamento manual da camada selecionada':'Ativar o alinhamento manual da camada selecionada';
    const selectedLabel=alignTarget?.selectedOptions?.[0]?.textContent||'Mover tomografia';
    const targetLabel=selectedLabel.replace(/^Mover\s+/,'');
    layerHint.textContent=enabled?`Movendo somente ${targetLabel}. Ctrl+arraste para mover ou arraste a superfície para girar em 3D.`:'Alinhamento manual concluído; confira a sobreposição nas fatias.';
    if(transformHint)transformHint.textContent=enabled?`Movimentando somente: ${targetLabel}. Os demais arquivos permanecem fixos.`:'Escolha uma camada para mover somente ela.';
    transformControls?.setAttribute('data-active',String(enabled));
  }
});
alignMode.addEventListener('change',()=>{if(alignToggle.dataset.active==='true')window.protese3D?.setDicomAlignmentMode?.(true,alignMode.value,alignTarget?.value||'dicom');});
alignTarget?.addEventListener('change',()=>{
  const selectedLabel=alignTarget.selectedOptions?.[0]?.textContent||'Mover tomografia';
  const targetLabel=selectedLabel.replace(/^Mover\s+/,'');
  if(alignToggle.dataset.active==='true')window.protese3D?.setDicomAlignmentMode?.(true,alignMode.value,alignTarget.value);
  if(transformHint&&alignToggle.dataset.active!=='true')transformHint.textContent=`Pronto para mover somente: ${targetLabel}.`;
});
function toggleSelectionTool(){
  selectionMode=!selectionMode;moveSelectionMode=false;
  layerHint.textContent=selectionMode?'Arraste um retângulo no editor 3D para selecionar camadas. Use Shift para adicionar à seleção.':'Seleção 3D desativada.';
  updateSelectionUi();
}
// Selecting from the layer rail is the quickest and least ambiguous way to
// prepare a layer for movement. Shift-click adds/removes a layer; controls
// inside the card keep their existing visibility/role/opacity behavior.
document.addEventListener('click',event=>{
  const card=event.target.closest?.('[data-layer-id],#dicomLayerControl');
  if(!card||event.target.closest('input,select,button,a,label,details,#dicomDerivedLayers'))return;
  const id=card.dataset.layerId||'dicom';
  if(event.shiftKey&&selectedLayerIds.has(id))selectedLayerIds.delete(id);
  else setLayerSelection([id],{add:event.shiftKey});
  selectionMode=false;
  moveSelectionMode=selectedLayerIds.size>0;
  layerHint.textContent=moveSelectionMode
    ? 'Seleção pronta: arraste para girar somente os itens selecionados; Ctrl + arraste para transladá-los.'
    : 'Nenhuma camada selecionada.';
  updateSelectionUi();
});
selectionModeButton?.addEventListener('click',toggleSelectionTool);
selectionQuickButton?.addEventListener('click',toggleSelectionTool);
moveSelectionButton?.addEventListener('click',()=>{
  if(!selectedLayerIds.size)return;
  selectionMode=false;moveSelectionMode=!moveSelectionMode;
  selectionModeButton?.setAttribute('aria-pressed','false');
  selectionModeButton&&(selectionModeButton.textContent='▧ Selecionar');
  moveSelectionButton.setAttribute('aria-pressed',String(moveSelectionMode));
  layerHint.textContent=moveSelectionMode?'Arraste no editor 3D para mover somente as camadas selecionadas.':'Movimentação da seleção concluída.';
  updateSelectionUi();
});
// A click selects a visible layer. With layers unlocked, Ctrl+drag moves only
// the hit layer and a normal drag over it rotates that layer in 3D. Outside
// both invisible hit areas, the same gestures move/rotate the DICOM + STL set.
window.addEventListener('pointerdown',beginDirectLayerDrag,true);
window.addEventListener('pointermove',moveSelectionMarquee,true);
window.addEventListener('pointerup',endSelectionMarquee,true);
window.addEventListener('pointercancel',event=>endSelectionMarquee(event),true);
window.protese3D?.renderer?.domElement?.addEventListener('pointermove',moveDirectLayer,true);
window.protese3D?.renderer?.domElement?.addEventListener('pointerup',event=>endDirectLayerDrag(event),true);
window.protese3D?.renderer?.domElement?.addEventListener('pointercancel',event=>endDirectLayerDrag(event,true),true);
window.protese3D?.renderer?.domElement?.addEventListener('click',pickDirectLayer);
document.addEventListener('keydown',event=>{
  if(!volume||alignToggle.dataset.active!=='true'||event.ctrlKey||event.metaKey||event.altKey)return;
  if(event.target instanceof Element&&event.target.closest('input,textarea,select,[contenteditable="true"]'))return;
  const key=event.key.toLowerCase();
  if(key!=='w'&&key!=='e')return;
  event.preventDefault();
  alignMode.value=key==='e'?'rotate':'translate';
  alignMode.dispatchEvent(new Event('change',{bubbles:true}));
  transformControls.title=key==='e'?'Rotação ativa · arraste a própria camada':'Movimento ativo · arraste a própria camada';
});
importScanButton.addEventListener('click',()=>{if(!stlInput)return;stlInput.value='';stlInput.click();});
confirmScanMmButton.addEventListener('click',()=>{
  const unitConfirm=document.querySelector('#unitConfirm');
  if(!unitConfirm||!window.protese3D?.hasIntraoralScan?.())return;
  unitConfirm.checked=true;unitConfirm.dispatchEvent(new Event('change',{bubbles:true}));
});
registerScanButton.addEventListener('click',beginRegistration);
cancelRegistrationButton.addEventListener('click',cancelRegistration);
confirmRegistrationButton.addEventListener('click',confirmRegistration);
traceNerveButton.addEventListener('click',()=>nerveTraceActive?stopNerveTrace():startNerveTrace());
openSlicesButton.addEventListener('click',()=>{if(!volume)return;grid.hidden=false;stopNerveTrace();setExamView('2d');requestAnimationFrame(drawSlices);});
closeSlicesButton.addEventListener('click',()=>{
  stopNerveTrace();
  setExamView('3d');
  syncLayerControls();
});
openDicomStage?.addEventListener('click',()=>{
  stageControls.hidden=false;
  stageControls.classList.remove('is-collapsed');
  stageBody.hidden=false;
  stageToggle?.setAttribute('aria-expanded','true');
  if(stageToggle){stageToggle.textContent='Fechar';stageToggle.title='Fechar menu do exame DICOM';}
});
closeDialog.addEventListener('click',()=>{stopNerveTrace();dialog.close();});
dialog.addEventListener('close',stopNerveTrace);
document.querySelector('#nerveUndo').addEventListener('click',undoNervePoint);
document.querySelector('#nerveClear').addEventListener('click',clearNervePoints);
