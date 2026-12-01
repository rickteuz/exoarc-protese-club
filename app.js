import * as THREE from 'three';
import { TrackballControls } from 'three/addons/controls/TrackballControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { STLExporter } from 'three/addons/exporters/STLExporter.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { surfacePose } from './pin-positioning.mjs';
import { heightPosition } from './pin-height.mjs';
import { buildFailureGuidance } from './build-guidance.mjs?v=4';
import { shiftedBounds, placementStamp } from './structure-placement.mjs';
import { viewBasisFromSize } from './stl-view.mjs';
import { computeVertexDistanceMap, MAX_GINGIVA_PENETRATION_MM } from './distance-map.mjs?v=7';
import { buildSurgicalProtocolHtml } from './surgical-protocol.mjs?v=1';
import { alignSurfaceNormalsToPins, signedSurfaceClearance } from './surface-clearance.mjs?v=5';
import { createSurfaceProjector } from './surface-projector.mjs';
import { analyzeScanGeometry } from './scan-analysis.mjs';
import { pickRulerPoint, rulerDistance, rulerPointVisible } from './ruler.mjs';
import { decorateSidebars } from './sidebar-icons.mjs';
import { installCtrlPan } from './viewport-navigation.mjs';
import { findDicomSurface, fitDistanceForBox, dicomViewDirections } from './dicom-registration.mjs';
import { fitBmf24Geometry } from './screw-model.mjs';
import { createMiniPillarSpec, validateMiniPillarSpec } from './mini-pillar.mjs';
import { summarizeSurfaceFit } from './phase3-validation.mjs';
import { createReviewExportManifest } from './phase4-export.mjs';
import { summarizeMeshQuality } from './phase5-quality.mjs';
import { verifyExportedStl } from './phase6-export-verification.mjs';
import { buildReproducibilityRecord, createInputProvenance } from './phase7-reproducibility.mjs';
import { measureGingivaThickness, thicknessAvailabilityReason } from './gingiva-thickness.mjs';
import { miniPillarVisualProfiles } from './mini-pillar-visual.mjs';
import { compactScrewNumbers, compactMiniPillarNumbers, remapCurveEdits } from './component-numbering.mjs';
import { DEFAULT_BONE_SUPPORT } from './bone-support.mjs';

const $=s=>document.querySelector(s);
const viewport=$('#viewport'), scene=new THREE.Scene();
const camera=new THREE.PerspectiveCamera(35,1,.1,4000);
const renderer=new THREE.WebGLRenderer({antialias:true,alpha:true}); renderer.setPixelRatio(Math.min(devicePixelRatio,2)); renderer.outputColorSpace=THREE.SRGBColorSpace; renderer.toneMapping=THREE.ACESFilmicToneMapping; renderer.localClippingEnabled=true; viewport.append(renderer.domElement);
const metalEnvironmentGenerator=new THREE.PMREMGenerator(renderer);
const metalEnvironmentScene=new RoomEnvironment();
const metalEnvironment=metalEnvironmentGenerator.fromScene(metalEnvironmentScene).texture;
metalEnvironmentScene.dispose();metalEnvironmentGenerator.dispose();
const microPixels=new Uint8Array(64*64*4);
for(let i=0;i<64*64;i++){
  const noise=((i*1103515245+12345)>>>16)&31;
  microPixels.set([220+noise,220+noise,220+noise,255],i*4);
}
const metalMicrotexture=new THREE.DataTexture(microPixels,64,64,THREE.RGBAFormat);
metalMicrotexture.wrapS=metalMicrotexture.wrapT=THREE.RepeatWrapping;
metalMicrotexture.repeat.set(5,3);metalMicrotexture.needsUpdate=true;
scene.add(new THREE.HemisphereLight(0xffffff,0x8b9696,2));
for(const [x,y,z,power] of [[80,150,100,2.5],[-100,40,-60,1.5]]){const l=new THREE.DirectionalLight(0xffffff,power);l.position.set(x,y,z);scene.add(l);}
// TrackballControls keeps the full-sphere gesture available. OrbitControls
// clamps the polar angle at the poles, which makes the DICOM view feel locked
// when the user tries to continue rotating past the top or bottom.
const orbit=new TrackballControls(camera,renderer.domElement);
orbit.rotateSpeed=1.15;
orbit.zoomSpeed=1.1;
orbit.panSpeed=.28;
orbit.dynamicDampingFactor=.14;
orbit.staticMoving=true;
const transform=new TransformControls(camera,renderer.domElement);transform.setSize(.75);transform.setSpace('local');scene.add(transform);
// Keep TrackballControls enabled until pointerup so it can release its own
// pointer state after a gizmo drag, while suppressing camera movement.
transform.addEventListener('dragging-changed',e=>{orbit.noRotate=e.value;orbit.noPan=e.value;orbit.noZoom=e.value;});transform.addEventListener('objectChange',()=>{if(transform.object===platePivot){platePlacement.copy(platePivot.position).sub(plateGeometryCenter);syncPlateControls();markPlacementDirty();}else {if(transform.object===selected){delete selected.userData.normalOverride;syncPinBase(selected);}syncFields();}});
installCtrlPan({element:renderer.domElement,camera,controls:orbit,transform});
const anatomy=new THREE.Group(), upper=new THREE.Group(), lower=new THREE.Group();
const miniPillarMarkers={upper:new THREE.Group(),lower:new THREE.Group()};
miniPillarMarkers.upper.name='upper-mini-pillars';miniPillarMarkers.lower.name='lower-mini-pillars';
upper.add(miniPillarMarkers.upper);lower.add(miniPillarMarkers.lower);
const upperToothLabels=new THREE.Group(), lowerToothLabels=new THREE.Group();
upperToothLabels.name='upper-tooth-labels';lowerToothLabels.name='lower-tooth-labels';
upper.add(upperToothLabels);lower.add(lowerToothLabels);scene.add(anatomy);anatomy.add(upper,lower);
let surfaces=[], pins=[], selected=null, tool='select', serial=0, epoch=0, loadId=0, articulated=true, unitsConfirmed=true, scanAudit=null, currentSTLProject=null, currentSTLLayers=[];
let miniPillars=[],selectedMiniPillar=null,miniPillarSerial=0;
let importedSTLLayers=[];
let viewBasis={front:[0,0,1],top:[0,1,0],side:[1,0,0]};
let surfaceReferenceByJaw={upper:null,lower:null},surfaceRevision=0;
let plate=null, platePivot=null, plateSignature='', buildId=0, plateVolume=0, plateBaseAudit=null, placementCheckTimer=0, contactMarker=null, contactOverlay=null, localReliefMm=0, localReliefSpan=null;
const platePlacement=new THREE.Vector3(),plateGeometryCenter=new THREE.Vector3();
const pinPreviewAxis=new THREE.Vector3(0,1,0);
const pinPreviewDirection=new THREE.Vector3();
const pinPreviewInverse=new THREE.Quaternion();
let buildReport=null, undoStates=[], undoIndex=-1, replaying=false, surfaceDrag=null, historyTimer;
let curveEdits={};
let curvePickStart=null;
let curveInputTimer=0;
const curveMarkers=new THREE.Group();curveMarkers.name='curve-selection-markers';
function clearCurveMarkers(){curvePickStart=null;curveMarkers.parent?.remove(curveMarkers);for(const child of [...curveMarkers.children]){curveMarkers.remove(child);disposeObject(child);}}
function addCurveMarker(jaw,worldPoint,label){const pos=jaw.worldToLocal(worldPoint.clone());const marker=new THREE.Mesh(new THREE.SphereGeometry(.28,16,10),new THREE.MeshBasicMaterial({color:label===1?0x83c9d8:0xd9ad72,depthTest:false}));marker.position.copy(pos);marker.renderOrder=35;curveMarkers.add(marker);if(curveMarkers.parent!==jaw)jaw.add(curveMarkers);}
function updateCurveAdjustmentMarkers(){
  for(const child of [...curveMarkers.children]){curveMarkers.remove(child);disposeObject(child);}
  const spans=curveSpans(),samples=plate?.userData.curveSamples||[];
  const pointAt=(spanIndex,u,span)=>{if(samples.length<2)return span.a.position.clone().lerp(span.b.position,u);const t=(spanIndex+u)/spans.length;let i=0;while(i<samples.length-2&&samples[i+1].t<t)i++;const a=samples[i],b=samples[i+1],f=(t-a.t)/Math.max(1e-9,b.t-a.t);return new THREE.Vector3(...a.point).lerp(new THREE.Vector3(...b.point),THREE.MathUtils.clamp(f,0,1));};
  for(const [spanIndex,span] of spans.entries()){
    if(!span.range)continue;
    const jaw=span.a.parent, start=pointAt(spanIndex,span.range[0],span), end=pointAt(spanIndex,span.range[1],span);
    for(const [point,color] of [[start,0x83c9d8],[end,0xd9ad72]]){const marker=new THREE.Mesh(new THREE.SphereGeometry(.24,12,8),new THREE.MeshBasicMaterial({color,depthTest:false}));marker.position.copy(point);marker.renderOrder=35;curveMarkers.add(marker);}
    const canvas=document.createElement('canvas');canvas.width=512;canvas.height=96;const ctx=canvas.getContext('2d');
    ctx.fillStyle='rgba(35,17,14,.94)';ctx.beginPath();ctx.roundRect(4,4,504,88,22);ctx.fill();ctx.strokeStyle='#ffbd74';ctx.lineWidth=3;ctx.stroke();
    const fmt=n=>(n>0?'+':'')+n.toLocaleString('pt-BR',{minimumFractionDigits:1,maximumFractionDigits:1});
    ctx.fillStyle='#fff';ctx.font='bold 28px Arial';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(`Pinos ${span.a.userData.number}–${span.b.userData.number} · L ${fmt(span.value)} / V ${fmt(span.vertical)} mm`,256,48);
    const texture=new THREE.CanvasTexture(canvas);texture.colorSpace=THREE.SRGBColorSpace;const label=new THREE.Sprite(new THREE.SpriteMaterial({map:texture,transparent:true,depthTest:false,depthWrite:false}));label.position.copy(start).lerp(end,.5);label.position.y+=1.4;label.scale.set(12,2.25,1);label.renderOrder=36;label.visible=false;curveMarkers.add(label);
    const hoverTarget=new THREE.Mesh(new THREE.SphereGeometry(1.15,12,8),new THREE.MeshBasicMaterial({transparent:true,opacity:0,depthTest:false,depthWrite:false,colorWrite:false}));hoverTarget.position.copy(start).lerp(end,.5);hoverTarget.userData.curveHoverLabel=label;curveMarkers.add(hoverTarget);
    if(curveMarkers.parent!==jaw)jaw.add(curveMarkers);
  }
}
const rulerPoints=[];
const rulerPanel=$('#rulerPanel'), rulerReadout=$('#rulerReadout'), rulerClear=$('#clearRuler');
const rulerButton=$('[data-tool="ruler"]'), rulerMarkers=[$('#rulerPointA'),$('#rulerPointB')];
const rulerCoordinates=[new THREE.Vector3(),new THREE.Vector3()], rulerProjection=new THREE.Vector3();
const rulerFormat=new Intl.NumberFormat('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2});
const rulerLineGeometry=new THREE.BufferGeometry();
const rulerLinePositions=new THREE.BufferAttribute(new Float32Array(6),3);
rulerLinePositions.setUsage(THREE.DynamicDrawUsage);
rulerLineGeometry.setAttribute('position',rulerLinePositions);
const rulerLine=new THREE.Line(rulerLineGeometry,new THREE.LineBasicMaterial({
  color:0xc1edff,depthTest:false,depthWrite:false,toneMapped:false
}));
rulerLine.frustumCulled=false;
rulerLine.visible=false;
rulerLine.renderOrder=40;
scene.add(rulerLine);

function syncRulerMode(){
  const active=tool==='ruler';
  viewport.parentElement.classList.toggle('is-measuring',active);
  rulerButton.setAttribute('aria-pressed',String(active));
  rulerPanel.hidden=!active;
  if(!active)hideRulerDrawing();
}
function hideRulerDrawing(){
  rulerLine.visible=false;
  for(const marker of rulerMarkers)marker.hidden=true;
}
function clearRuler(){
  rulerPoints.length=0;
  hideRulerDrawing();
}
function placeRulerPoint(ray){
  if(!unitsConfirmed){
    guideUnitConfirmation();
    return;
  }
  const meshes=plate?[...surfaces,plate]:surfaces;
  const point=pickRulerPoint(ray,meshes.filter(visibleSurface));
  if(!point)return;
  if(rulerPoints.length===2)clearRuler();
  rulerPoints.push(point);
}
function updateRuler(){
  if(rulerPoints.some(({mesh})=>mesh!==plate&&!surfaces.includes(mesh)))clearRuler();
  if(tool!=='ruler')return;
  const [first,second]=rulerPoints,[a,b]=rulerCoordinates;
  rulerClear.disabled=!first;
  let message='Clique no primeiro ponto (A).';
  if(second){
    const distance=rulerDistance(first,second,a,b);
    message=distance>0&&distance<.01?'A–B · < 0,01 mm':`A–B · ${rulerFormat.format(distance)} mm`;
  }else if(first){
    first.mesh.localToWorld(a.copy(first.local));
    message='Clique no segundo ponto (B).';
  }
  if(!unitsConfirmed)message='Confirme “Coordenadas em mm” para medir.';
  if(rulerReadout.value!==message)rulerReadout.value=message;

  let lineVisible=rulerPoints.length===2;
  for(let i=0;i<rulerMarkers.length;i++){
    const marker=rulerMarkers[i],point=rulerPoints[i],world=rulerCoordinates[i];
    if(!point||!rulerPointVisible(point.mesh,world)){
      marker.hidden=true;
      lineVisible=false;
      continue;
    }
    rulerProjection.copy(world).project(camera);
    const {x,y,z}=rulerProjection;
    marker.hidden=Math.abs(z)>1||Math.abs(x)>1||Math.abs(y)>1;
    if(!marker.hidden){
      marker.style.left=`${(x+1)*50}%`;
      marker.style.top=`${(1-y)*50}%`;
    }
    rulerLinePositions.setXYZ(i,world.x,world.y,world.z);
  }
  rulerLine.visible=lineVisible;
  if(lineVisible)rulerLinePositions.needsUpdate=true;
}
const curveKey=(a,b)=>a.userData.number+':'+b.userData.number;
function curveSpans(){
  const jaw=$('#plateJaw').value, ordered=pins.filter(p=>p.userData.jaw===jaw);
  return ordered.slice(1).map((b,i)=>{
    const a=ordered[i],key=curveKey(a,b),reverse=curveKey(b,a);
    const range=curveEdits['r:'+key]??(curveEdits['r:'+reverse]?.map(v=>1-v).reverse())??null;
    return {a,b,key,reverse,value:curveEdits[key]??-(curveEdits[reverse]??0),vertical:curveEdits['v:'+key]??curveEdits['v:'+reverse]??0,center:curveEdits['p:'+key]??(curveEdits['p:'+reverse]!==undefined?1-curveEdits['p:'+reverse]:.5),range};
  });
}
function syncCurveControls(){
  const select=$('#curveSpan');
  if(!select)return;
  const old=select.value,spans=curveSpans();
  select.replaceChildren();
  for(const {a,b,key} of spans)select.add(new Option('Pino '+a.userData.number+' → '+b.userData.number,key));
  if(!spans.length)select.add(new Option('Adicione dois pinos na mesma arcada',''));
  else if(spans.some(s=>s.key===old))select.value=old;
  const span=spans.find(s=>s.key===select.value),value=span?.value??0;
  select.disabled=$('#curveBend').disabled=!span;
  $('#resetCurve').disabled=!span||(value===0&&span.vertical===0&&!span.range);
  $('#curveBend').value=String(value);
  $('#curveNumber').disabled=$('#curveVertical').disabled=!span;
  $('#curveNumber').value=String(value);$('#curveVertical').value=String(span?.vertical??0);
  showCurveValue(value);
  updateCurveAdjustmentMarkers();
}
function showCurveValue(value){
  const label=(value===0?'Automática':(value>0?'+':'−')+Math.abs(value).toLocaleString('pt-BR')+' mm');
  $('#curveValue').textContent=label;
  $('#curveBend').setAttribute('aria-valuetext',label);
}
function applyCurveEdit(value,{record=true}={}){
  const span=curveSpans().find(s=>s.key===$('#curveSpan').value);
  if(!span||!Number.isFinite(value)||value< -3||value>3)return;
  if(value===span.value){if(record)checkpoint();return;}
  delete curveEdits[span.reverse];
  if(value===0)delete curveEdits[span.key];
  else curveEdits[span.key]=value;
  syncCurveControls();
  if(record)checkpoint();
  if(plate||liveBuildRequested||!$('#cancelBuild').disabled){
    $('#exportPlate').disabled=true;
    $('#exportReport').disabled=true;
    $('#exportProtocol').disabled=true;
    $('#footerState').textContent='Recalculando a curva…';
    if(!$('#cancelBuild').disabled)cancelCalculation('Recalculando a curva…');
    scheduleLiveBuild();
  }
}
function applyVerticalCurve(value,{record=true}={}){
  const span=curveSpans().find(s=>s.key===$('#curveSpan').value);
  if(!span||!Number.isFinite(value)||value< -3||value>3)return;
  if(value===span.vertical){if(record)checkpoint();return;}
  delete curveEdits['v:'+span.reverse];
  if(value===0)delete curveEdits['v:'+span.key];else curveEdits['v:'+span.key]=value;
  syncCurveControls();if(record)checkpoint();
  if(plate||liveBuildRequested||!$('#cancelBuild').disabled){if(!$('#cancelBuild').disabled)cancelCalculation('Recalculando a curva…');scheduleLiveBuild();}
}
const pinMaterial=new THREE.MeshStandardMaterial({color:0x2f6fd1,metalness:.72,roughness:.24});
// Materiais visuais aplicados somente no shader. A geometria, escala, relevo,
// normais e posições dos STL permanecem exatamente os mesmos dados importados.
const STL_MATERIAL_PROFILES=Object.freeze({
  reference:{color:0xd5c3ad,metalness:0,roughness:.72,clearcoat:.05,clearcoatRoughness:.52,sheen:.08,sheenColor:0xe8d5bf},
  variant:{color:0xbfb4a8,metalness:0,roughness:.7,clearcoat:.04,clearcoatRoughness:.56,sheen:.06,sheenColor:0xdccbbc},
  gingiva:{color:0xd88488,metalness:0,roughness:.57,clearcoat:.1,clearcoatRoughness:.34,sheen:.2,sheenColor:0xffaaa6},
  prosthesis:{color:0xb9c0ca,metalness:.82,roughness:.2,clearcoat:.42,clearcoatRoughness:.16,sheen:0},
  fasteners:{color:0x2f6fd1,metalness:.88,roughness:.22,clearcoat:.48,clearcoatRoughness:.14,sheen:0},
  nerve:{color:0xb83f4b,metalness:0,roughness:.48,clearcoat:.08,clearcoatRoughness:.3,sheen:.14,sheenColor:0xf07b7d},
  other:{color:0xc2b8ab,metalness:0,roughness:.66,clearcoat:.03,clearcoatRoughness:.58,sheen:.05,sheenColor:0xe0d0be}
});
function styleStlMaterial(material,role='other'){
  const profile=STL_MATERIAL_PROFILES[role]||STL_MATERIAL_PROFILES.other;
  material.color.setHex(profile.color);
  material.metalness=profile.metalness;
  material.roughness=profile.roughness;
  material.clearcoat=profile.clearcoat;
  material.clearcoatRoughness=profile.clearcoatRoughness;
  material.sheen=profile.sheen;
  if('sheenColor' in material)material.sheenColor.setHex(profile.sheenColor||0xffffff);
  material.side=THREE.DoubleSide;
  material.needsUpdate=true;
  return material;
}
function createStlMaterial(role='other'){return styleStlMaterial(new THREE.MeshPhysicalMaterial(),role);}
const bmf24TemplateLengths=[6,8,10,12];
const bmf24TemplateCache=new Map();
let bmf24TemplateWarningShown=false;
function loadBmf24Template(length){
  const sourceLength=bmf24TemplateLengths.reduce((best,value)=>Math.abs(value-length)<Math.abs(best-length)?value:best,12);
  if(!bmf24TemplateCache.has(sourceLength))bmf24TemplateCache.set(sourceLength,(async()=>{
    const response=await fetch(new URL(`./assets/pin-models/bmf24-${sourceLength}mm.bin`,import.meta.url));
    if(!response.ok)throw new Error(`Não foi possível carregar o modelo BMF24 (${response.status}).`);
    const geometry=new STLLoader().parse(await response.arrayBuffer());
    geometry.computeVertexNormals();
    return geometry;
  })());
  return bmf24TemplateCache.get(sourceLength).then(geometry=>({geometry,sourceLength}));
}
const screwPresets={
  '1.2':[5,6,7,8,9],
  '2.0':[8,10,12,14,16,18,20],
  '2.3':[4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20],
  '2.4':[4,6,8,10,12,14,16,18,20,22,24,26,28,30,32,34,36,38,40],
  '2.7':[6,8,10,12,14,16,18,20,22]
};
// Catálogo informado pelo fabricante. O modelo BMF24 de 2,4 mm × 12 mm
// continua sendo o padrão atual; estas variantes só aparecem como escolhas
// explícitas quando o profissional quiser outro comprimento.
const screwCatalog=[
  {code:'2424022',diameter:2.4,length:6,label:'2424022 · Parafuso 2,4 autorrosqueante H6 mm'},
  {code:'2424026',diameter:2.4,length:8,label:'2424026 · Parafuso 2,4 autorrosqueante H8 mm'},
  {code:'2424030',diameter:2.4,length:10,label:'2424030 · Parafuso 2,4 autorrosqueante H10 mm'},
  {code:'2424034',diameter:2.4,length:12,label:'2424034 · Parafuso 2,4 autorrosqueante H12 mm'}
];
const screwCatalogByCode=new Map(screwCatalog.map(entry=>[entry.code,entry]));
const toothCatalog={
  'upper-right-central-incisor':['11','Incisivo central'],'upper-right-lateral-incisor':['12','Incisivo lateral'],'upper-right-canine':['13','Canino'],'upper-right-first-premolar':['14','1º pré-molar'],'upper-right-second-premolar':['15','2º pré-molar'],'upper-right-first-molar':['16','1º molar'],'upper-right-second-molar':['17','2º molar'],
  'upper-left-central-incisor':['21','Incisivo central'],'upper-left-lateral-incisor':['22','Incisivo lateral'],'upper-left-canine':['23','Canino'],'upper-left-first-premolar':['24','1º pré-molar'],'upper-left-second-premolar':['25','2º pré-molar'],'upper-left-first-molar':['26','1º molar'],'upper-left-second-molar':['27','2º molar'],
  'lower-left-central-incisor':['31','Incisivo central'],'lower-left-lateral-incisor':['32','Incisivo lateral'],'lower-left-canine':['33','Canino'],'lower-left-first-premolar':['34','1º pré-molar'],'lower-left-second-premolar':['35','2º pré-molar'],'lower-left-first-molar':['36','1º molar'],'lower-left-second-molar':['37','2º molar'],
  'lower-right-central-incisor':['41','Incisivo central'],'lower-right-lateral-incisor':['42','Incisivo lateral'],'lower-right-canine':['43','Canino'],'lower-right-first-premolar':['44','1º pré-molar'],'lower-right-second-premolar':['45','2º pré-molar'],'lower-right-first-molar':['46','1º molar'],'lower-right-second-molar':['47','2º molar']
};
let toastTimer;
function toast(s){$('#toast').textContent=s;$('#toast').classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('#toast').classList.remove('show'),3500);}
function disposeObject(o){o.traverse(n=>{n.geometry?.dispose();for(const material of (Array.isArray(n.material)?n.material:[n.material])){if(!material)continue;if(n.isSprite)material.map?.dispose();material.dispose();}});}
const clipPlane=new THREE.Plane(new THREE.Vector3(0,0,-1),0);
let distanceMapActive=true, wizardStep=1;
function applyClippingPlanes(){const enabled=Boolean($('#crossSectionToggle')?.checked);const axis=$('#crossSectionAxis')?.value||'z';const offset=Number($('#crossSectionRange')?.value)||0;clipPlane.normal.set(axis==='x'?-1:0,axis==='y'?-1:0,axis==='z'?-1:0);clipPlane.constant=offset;const planes=enabled?[clipPlane]:[];for(const m of surfaces){m.material.clippingPlanes=planes;m.material.needsUpdate=true;}if(plate){plate.material.clippingPlanes=planes;plate.material.needsUpdate=true;}if($('#crossSectionValue'))$('#crossSectionValue').textContent=offset.toFixed(1).replace('.',',')+' mm';if($('#crossSectionBar'))$('#crossSectionBar').hidden=!enabled;if($('#pillCrossSection')){$('#pillCrossSection').classList.toggle('active',enabled);$('#pillCrossSection').setAttribute('aria-pressed',String(enabled));}}
function clear({preserveDicom=false}={}){if(!preserveDicom)window.protese3D?.unmountDicomLayer();currentSTLProject=null;endSurfaceDrag(true);transform.detach();selected=null;selectedMiniPillar=null;miniPillars=[];miniPillarSerial=0;removePlate();platePlacement.set(0,0,0);syncPlateControls();if($('#cancelBuild').disabled===false)cancelCalculation();buildId++;clearTimeout(buildTimer);$('#buildPlate').disabled=false;$('#cancelBuild').disabled=true;$('#buildPlate').textContent='Gerar prévia';$('#footerState').textContent='Adicione pinos ou use o exemplo para começar.';$('#footerState').className='footer-state';$('#plateStatus').textContent='Nenhuma estrutura gerada.';$('#buildGuidance').textContent='A prévia aparece após posicionar pelo menos dois pinos na mesma arcada.';$('#buildGuidance').className='help';$('#buildGuidance').setAttribute('role','status');$('#sizeHint').textContent='As medidas são aplicadas automaticamente quando existe uma prévia.';$('#sizeHint').className='size-hint';for(const [id,value] of Object.entries({plateWidth:4,plateThickness:1.5,plateHole:3,plateOffset:0,supportHeight:4,washerOuter:5,washerHeight:.8,boneSupportEnabled:true,boneSupportClearance:DEFAULT_BONE_SUPPORT.clearanceMm,meshTolerance:.02,plateJaw:'lower'}))$('#'+id).type==='checkbox'?$('#'+id).checked=value:$('#'+id).value=value;syncDimensionControls();showInspectorTab('structure');$('#isolatePlate').checked=false;$('#showPins').checked=true;$('#showPinNumbers').checked=true;$('#showToothNames').checked=false;$('#anatomyOpacity').value=100;if($('#pillTransparency')){$('#pillTransparency').classList.remove('active');$('#pillTransparency').setAttribute('aria-pressed','false');}if($('#crossSectionToggle'))$('#crossSectionToggle').checked=false;if($('#distanceMapToggle'))$('#distanceMapToggle').checked=true;if($('#pillDistanceMap')){$('#pillDistanceMap').classList.add('active');$('#pillDistanceMap').setAttribute('aria-pressed','true');}distanceMapActive=true;applyClippingPlanes();for(const id of ['upperToggle','lowerToggle','bonesToggle'])$('#'+id).checked=true;for(const group of [upper,lower]){for(const child of [...group.children]){if(child===upperToothLabels||child===lowerToothLabels||child===miniPillarMarkers.upper||child===miniPillarMarkers.lower)continue;disposeObject(child);group.remove(child);}group.visible=true;group.position.set(0,0,0);group.rotation.set(0,0,0);group.scale.set(1,1,1);}for(const group of [upperToothLabels,lowerToothLabels]){for(const child of [...group.children]){disposeObject(child);group.remove(child);}group.visible=true;}refreshMiniPillarMarkers();surfaces=[];surfaceReferenceByJaw={upper:null,lower:null};surfaceRevision++;localReliefMm=0;pins=[];serial=0;undoStates=[];undoIndex=-1;historyButtons();$('#jawOpening').value=0;$('#jawValue').textContent='0°';refreshList();syncFields();}
function fit(){if(dicomLayer){fitDicomLayer(dicomLayer);return;}anatomy.updateMatrixWorld(true);const b=new THREE.Box3();if(plate&&$('#isolatePlate')?.checked)b.expandByObject(plate);else surfaces.filter(visibleSurface).forEach(m=>b.expandByObject(m));if(b.isEmpty())return;const c=b.getCenter(new THREE.Vector3()),s=b.getSize(new THREE.Vector3());const d=Math.max(s.x,s.y,s.z)*1.8;orbit.target.copy(c);camera.position.copy(c).add(new THREE.Vector3(d*.35,d*.5,d));orbit.minDistance=5;orbit.maxDistance=d*8;camera.far=d*20;camera.updateProjectionMatrix();orbit.update();}
let dicomLayer=null,dicomCameraState=null;
function fitDicomLayer(layer){
  if(!layer?.mesh)return;
  scene.updateMatrixWorld(true);
  const dicomSurface=findDicomSurface(layer.mesh);
  const box=new THREE.Box3().setFromObject(dicomSurface||layer.mesh);
  if(anatomy.visible&&surfaces.length&&!articulated){anatomy.updateMatrixWorld(true);box.expandByObject(anatomy);}
  const center=box.getCenter(new THREE.Vector3()),size=box.getSize(new THREE.Vector3());
  const rect=viewport.getBoundingClientRect();
  camera.aspect=Math.max(.01,rect.width/Math.max(1,rect.height));
  const distance=fitDistanceForBox(size,camera.fov,camera.aspect),directions=dicomViewDirections(layer.mesh);
  orbit.target.copy(center);
  camera.position.copy(center).add(directions.front.clone().addScaledVector(directions.side,.22).addScaledVector(directions.top,.12).normalize().multiplyScalar(distance));
  camera.up.copy(directions.top);
  orbit.minDistance=Math.max(1,distance*.12);
  orbit.maxDistance=Math.max(100,distance*8);
  camera.near=Math.max(.01,distance/1000);
  camera.far=Math.max(4000,distance*20);
  camera.updateProjectionMatrix();
  orbit.update();
}
function mountDicomLayer(layer){
  if(!layer?.mesh)return;
  if(!renderer.capabilities.isWebGL2)throw new Error('Este navegador precisa de WebGL2 para exibir a tomografia 3D.');
  if(dicomLayer)unmountDicomLayer();
  dicomCameraState={position:camera.position.clone(),target:orbit.target.clone(),up:camera.up.clone(),near:camera.near,far:camera.far};
  dicomLayer=layer;
  scene.add(layer.mesh);
  anatomy.visible=surfaces.length>0&&!articulated;
  transform.detach();
  // DICOM/STL alignment uses invisible hit areas and direct gestures;
  // never show the regular directional gizmo in the clinical workspace.
  transform.visible=false;
  orbit.enabled=true;
  rulerLine.visible=false;
  fitDicomLayer(layer);
}
function setAnatomyLayerVisible(visible){
  const available=surfaces.length>0;
  if(available){for(const mesh of surfaces)mesh.visible=mesh.userData.layerId!==undefined?mesh.userData.layerVisible!==false:true;upperToothLabels.visible=true;lowerToothLabels.visible=true;}
  anatomy.visible=Boolean(visible)&&available;
  return available;
}
function setIntraoralWorldMatrix(elements){
  if(!hasIntraoralScan()||!Array.isArray(elements)||elements.length!==16)return false;
  scene.updateMatrixWorld(true);
  const world=new THREE.Matrix4().fromArray(elements);
  const root=getIntraoralRoot();
  const local=anatomy.matrixWorld.clone().invert().multiply(world);
  root.matrixAutoUpdate=false;
  root.matrix.copy(local);
  root.matrix.decompose(root.position,root.quaternion,root.scale);
  root.matrixAutoUpdate=true;
  root.updateMatrix();
  scene.updateMatrixWorld(true);
  return true;
}
function getIntraoralRoot(){return currentSTLLayers.length?lower:upper;}
function getIntraoralWorldMatrix(){scene.updateMatrixWorld(true);return getIntraoralRoot().matrixWorld.toArray();}
function hasIntraoralScan(){return surfaces.length>0&&!articulated;}
function getIntraoralLayerObjects(){
  if(!hasIntraoralScan())return [];
  if(currentSTLLayers.length)return currentSTLLayers.map((entry,index)=>({id:entry.mesh.userData.layerId||`layer-${index+1}`,name:entry.file.name,role:entry.role,visible:entry.visible,object:entry.mesh}));
  const mesh=surfaces[0];
  return mesh?[{id:'stl-single',name:currentSTLProject?.name||mesh.name||'STL intraoral',role:mesh.userData?.layerRole||null,visible:mesh.visible,object:mesh}]:[];
}
function getIntraoralFileNames(){return getIntraoralLayerObjects().map(entry=>entry.name);}
function setGingivaLayerVisible(visible){
  const gingiva=surfaces.filter(mesh=>mesh.userData.anatomyType==='gingiva'||mesh.userData.layerRole==='gingiva');
  const available=gingiva.length>0;
  if(!available)return false;
  for(const mesh of surfaces)mesh.visible=Boolean(visible)&&(mesh.userData.anatomyType==='gingiva'||mesh.userData.layerRole==='gingiva')&&(mesh.userData.layerVisible!==false);
  upperToothLabels.visible=false;lowerToothLabels.visible=false;
  anatomy.visible=Boolean(visible);
  return true;
}
function setDicomAlignmentMode(enabled,mode='translate',target='dicom'){
  if(!dicomLayer)return false;
  const stlRoot=getIntraoralRoot();
  const layerTarget=target==='stl-group'?stlRoot:target.startsWith('stl-layer:')
    ?getIntraoralLayerObjects().find(entry=>entry.id===target.slice('stl-layer:'.length))?.object
    :dicomLayer.mesh;
  if(!enabled){if(transform.object)transform.detach();transform.visible=!dicomLayer;return true;}
  if(!layerTarget)return false;
  setTool('select');
  transform.detach();
  // DICOM/STL alignment uses direct manipulation on the selected surface.
  // Keep TransformControls for the regular pin/structure editor, but do not
  // render its directional gizmo over the clinical volume.
  transform.visible=false;
  return true;
}
function unmountDicomLayer(){
  if(!dicomLayer)return;
  if(transform.object)transform.detach();
  transform.visible=true;
  scene.remove(dicomLayer.mesh);
  dicomLayer.dispose?.();
  dicomLayer=null;
  setAnatomyLayerVisible(true);
  if(dicomCameraState){
    camera.position.copy(dicomCameraState.position);
    orbit.target.copy(dicomCameraState.target);
    camera.up.copy(dicomCameraState.up);
    camera.near=dicomCameraState.near;
    camera.far=dicomCameraState.far;
    camera.updateProjectionMatrix();
    orbit.update();
  }else fit();
  dicomCameraState=null;
}
window.protese3D={scene,camera,renderer,orbit,viewport,mountDicomLayer,unmountDicomLayer,fitDicomLayer,getDicomLayer:()=>dicomLayer,hasDicomLayer:()=>Boolean(dicomLayer),hasAnatomyLayer:hasIntraoralScan,hasIntraoralScan,isUnitScaleConfirmed:()=>unitsConfirmed,setAnatomyLayerVisible,setIntraoralWorldMatrix,getIntraoralRoot,getIntraoralWorldMatrix,importSTLFile:file=>importSTL(file),importSTLLayers:(files,options)=>importSTLLayers(files,options),getIntraoralLayerObjects, getIntraoralFileNames, setDicomAlignmentMode, getCaseFiles:()=>currentSTLLayers.length?importedSTLLayers.map(entry=>({kind:'stl-layer',file:entry.file,role:entry.role,visible:entry.visible,opacity:entry.opacity,objectPath:entry.objectPath||null})):currentSTLProject?[{kind:'stl-single',file:new File([currentSTLProject.bytes],currentSTLProject.name,{type:'model/stl',lastModified:Date.now()}),objectPath:currentSTLProject.objectPath||null}]:[],restoreCaseAssets:async assets=>{const dicom=assets.find(asset=>asset.kind==='dicom');if(dicom)await window.exoDicomPersistence?.openArchive(dicom.file,dicom.seriesIndex||0);const layers=assets.filter(asset=>asset.kind==='stl-layer');if(layers.length)await importSTLLayers(layers.map(asset=>asset.file),{savedLayers:layers});else{const single=assets.find(asset=>asset.kind==='stl-single');if(single)await importSTL(single.file,{sourceObjectPath:single.objectPath||null});}},getCaseState:()=>({version:1,hasPreview:Boolean(plate),planning:JSON.parse(stateSnapshot()),camera:{position:camera.position.toArray(),up:camera.up.toArray(),target:orbit.target.toArray()},view:{upper:upper.visible,lower:lower.visible,bones:$('#bonesToggle').checked,anatomyOpacity:$('#anatomyOpacity').value}}),restoreCaseState:saved=>{if(!saved?.planning)return;const target={...saved.planning,epoch};undoStates=[stateSnapshot(),JSON.stringify(target)];undoIndex=0;restoreHistory(1);if(saved.camera){camera.position.fromArray(saved.camera.position||camera.position.toArray());camera.up.fromArray(saved.camera.up||camera.up.toArray());orbit.target.fromArray(saved.camera.target||orbit.target.toArray());orbit.update();}if(saved.view){$('#upperToggle').checked=Boolean(saved.view.upper);$('#lowerToggle').checked=Boolean(saved.view.lower);$('#bonesToggle').checked=Boolean(saved.view.bones);$('#anatomyOpacity').value=saved.view.anatomyOpacity||100;layers();}if(saved.hasPreview)setTimeout(()=>startBuild(),150);},setCaseAssetPaths:manifest=>{const layerPaths=manifest.filter(item=>item.kind==='stl-layer');if(currentSTLLayers.length)layerPaths.forEach((item,index)=>{if(importedSTLLayers[index])importedSTLLayers[index].objectPath=item.objectPath;});else if(currentSTLProject)currentSTLProject.objectPath=manifest.find(item=>item.kind==='stl-single')?.objectPath||currentSTLProject.objectPath;},setPatientContext:(patient,caseRecord)=>{const label=patient?.preferred_name||patient?.full_name;if(label){$('#caseName').textContent=`Paciente · ${label}`;$('#caseName').title=label;$('#caseStatus').textContent=[patient.record_code,caseRecord?.title].filter(Boolean).join(' · ')||'Planejamento ExoArc';}document.body.dataset.patientId=patient?.id||'';document.body.dataset.caseId=caseRecord?.id||'';document.body.dataset.patientRecordCode=patient?.record_code||'';document.body.dataset.patientName=patient?.preferred_name||patient?.full_name||'';}};
window.dispatchEvent(new Event('protese3d-ready'));
function surfaceReferenceFromGeometry(geometry,maxSamples=6000){const position=geometry?.attributes?.position;if(!position?.count)return null;if(!geometry.attributes.normal)geometry.computeVertexNormals();const normal=geometry.attributes.normal;const box=new THREE.Box3().setFromBufferAttribute(position),center=box.getCenter(new THREE.Vector3()),stride=Math.max(1,Math.ceil(position.count/maxSamples));const positions=[],normals=[];for(let i=0;i<position.count;i+=stride){const p=new THREE.Vector3(position.getX(i),position.getY(i),position.getZ(i)),n=new THREE.Vector3(normal.getX(i),normal.getY(i),normal.getZ(i)).normalize();positions.push(p.x,p.y,p.z);normals.push(n.x,n.y,n.z);}const raw=geometry.index?geometry.toNonIndexed():geometry;const triangles=new Float32Array(raw.attributes.position.array);if(raw!==geometry)raw.dispose();return {triangles,positions:new Float32Array(positions),normals:new Float32Array(normals),count:positions.length/3};}
function surfaceAlignedPinNormal(position,normal){return new THREE.Vector3(...normal).normalize().toArray();}
async function demo(){const token=++loadId;$('#meshInfo').textContent='Carregando anatomia…';try{const gltf=await new GLTFLoader().loadAsync('./teeth.glb');if(token!==loadId){disposeObject(gltf.scene);return;}++epoch;clear();viewBasis={front:[0,0,1],top:[0,1,0],side:[1,0,0]};camera.up.set(0,1,0);articulated=true;unitsConfirmed=true;$('#jawOpening').disabled=false;$('#unitConfirm').checked=true;$('#unitConfirm').disabled=true;
 // Manifest: source millimetres were multiplied by 0.025; restore them without normalising the mesh.
 gltf.scene.updateMatrixWorld(true);const meshes=[];gltf.scene.traverse(m=>{if(m.isMesh)meshes.push(m);});for(const source of meshes){const g=source.geometry.clone().applyMatrix4(source.matrixWorld);g.scale(40,40,40);g.computeVertexNormals();const name=source.name.toLowerCase(),gum=name.includes('gum'),bone=name.includes('maxilla')||name==='mandible';const material=new THREE.MeshPhysicalMaterial({color:gum?0xc98185:bone?0xb7b7ad:0xf0e6cf,roughness:gum?.67:bone?.88:.27,metalness:0,clearcoat:gum?.18:bone?0:.32,clearcoatRoughness:.24,side:THREE.DoubleSide});const m=new THREE.Mesh(g,material);m.name=source.name;m.userData.anatomyType=gum?'gingiva':bone?'bone':'teeth';m.userData.jaw=m.name.startsWith('lower-')||m.name==='mandible'?'lower':'upper';surfaces.push(m);upper.add(m);}
 const mandible=surfaces.find(m=>m.name==='mandible');const b=new THREE.Box3().setFromObject(mandible);lower.position.set(0,b.max.y-5,b.min.z+8);lower.updateMatrixWorld(true);for(const m of surfaces.filter(m=>m.userData.jaw==='lower'))lower.attach(m);
 for(const jawName of ['upper','lower']){const gum=surfaces.find(m=>m.name===jawName+'-gum');if(gum){gum.updateMatrix();const localGeometry=gum.geometry.clone().applyMatrix4(gum.matrix);surfaceReferenceByJaw[jawName]=surfaceReferenceFromGeometry(localGeometry);localGeometry.dispose();}}surfaceRevision++;
 disposeObject(gltf.scene);buildToothLabels();$('#caseName').textContent='Anatomia de demonstração';$('#caseStatus').textContent='Articulação ilustrativa';$('#meshInfo').textContent='BodyParts3D · dimensões recuperadas do manifesto';$('#scaleStatus').textContent='Unidades do modelo: mm · sem validação clínica';setTool('select');fit();checkpoint();}catch(e){if(token===loadId)toast('Falha ao carregar a anatomia.');console.error(e);}}

function textSprite(text){const cvs=document.createElement('canvas');cvs.width=512;cvs.height=112;const ctx=cvs.getContext('2d');ctx.fillStyle='rgba(255,255,255,.94)';ctx.strokeStyle='#9ab2aa';ctx.lineWidth=4;ctx.beginPath();ctx.roundRect(4,4,504,104,18);ctx.fill();ctx.stroke();ctx.fillStyle='#16483d';ctx.font='700 30px system-ui, sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(text,256,57);const sprite=new THREE.Sprite(new THREE.SpriteMaterial({map:new THREE.CanvasTexture(cvs),depthTest:false,transparent:true}));sprite.scale.set(8.5,1.85,1);sprite.renderOrder=20;sprite.userData.toothLabel=true;return sprite;}
function buildToothLabels(){for(const group of [upperToothLabels,lowerToothLabels]){for(const child of [...group.children]){disposeObject(child);group.remove(child);}}scene.updateMatrixWorld(true);for(const mesh of surfaces){const meta=toothCatalog[mesh.name.toLowerCase()];if(!meta)continue;const jaw=mesh.userData.jaw==='lower'?lower:upper;const group=jaw===lower?lowerToothLabels:upperToothLabels;const box=new THREE.Box3().setFromObject(mesh);const center=box.getCenter(new THREE.Vector3());const position=jaw.worldToLocal(center);position.y+=jaw===lower?-5:5;const label=textSprite(`${meta[0]} · ${meta[1]}`);label.position.copy(position);group.add(label);}layers();}
function openJaw(value){if(!articulated)return;const v=THREE.MathUtils.clamp(Number(value),0,35);lower.rotation.x=THREE.MathUtils.degToRad(v);$('#jawOpening').value=v;$('#jawValue').textContent=v+'°';lower.updateMatrixWorld(true);}
function expectedScrewSeatOffset(pin,includeConnector=true){
  const offsetMm=Math.max(0,Number($('#plateOffset')?.value)||0);
  const thickMm=Math.max(.5,Number($('#plateThickness')?.value)||1.5);
  const supportMm=pin.userData.role==='support'?(Number($('#supportHeight')?.value)||0):0;
  const wOuter=Number($('#washerOuter')?.value)||0;
  const wHeight=Number($('#washerHeight')?.value)||0;
  const wRise=wOuter>0&&wHeight>0?wHeight-Math.min(.6,wHeight*.75):0;
  const connectorHeight=includeConnector?(Number(pin.userData.prostheticConnector?.height)||0):0;
  return offsetMm+thickMm+supportMm+wRise+connectorHeight;
}
function syncScrewPreview(pin){
  const model=pin.children.find(child=>child.userData.screwPreview);
  if(!model)return;
  const seat=plate?.userData.screwSeats?.get(pin.userData.number);
  const plannedPosition=seat?.anchor;
  pinPreviewDirection.copy(pinPreviewAxis).applyQuaternion(pin.quaternion);
  if(pin.userData.normalOverride)pinPreviewDirection.fromArray(pin.userData.normalOverride).normalize();
  if(!seat||seat.jaw!==pin.userData.jaw||pin.position.distanceToSquared(plannedPosition)>1e-4||
     pinPreviewDirection.dot(seat.axis)<.7){
    // Keep the screw head outside the structure thickness rather than resting on the gum.
    model.position.set(0,expectedScrewSeatOffset(pin),0);
    model.quaternion.identity();
    return;
  }
  pinPreviewInverse.copy(pin.quaternion).invert();
  model.position.copy(seat.center).add(platePlacement).sub(pin.position).applyQuaternion(pinPreviewInverse);
  model.quaternion.setFromUnitVectors(pinPreviewAxis,seat.axis).premultiply(pinPreviewInverse);
}
function syncConnectorPreview(pin){
  const connector=pin.children.find(child=>child.userData.prostheticConnectorPreview);
  if(connector)connector.position.y=expectedScrewSeatOffset(pin,false)-.18;
}
function miniPillarSpecFor(connector){
  if(!connector)return null;
  const spec=createMiniPillarSpec(connector.miniPillar||connector);
  connector.miniPillar=spec;
  return spec;
}
function syncMiniPillarSpecStatus(spec){
  const status=$('#connectorSpecStatus');
  if(!status)return;
  const result=validateMiniPillarSpec(spec);
  status.className='help'+(result.warnings.length||result.errors.length?' warning-note':'');
  status.textContent=result.errors.length
    ? `Aviso técnico (a prévia continuará): ${result.errors[0]}`
    : result.warnings.length
      ? `Pendente: ${result.warnings[0]}`
      : 'Dimensões confirmadas no desenho técnico.';
}
function prostheticCupProfile(baseDiameter,topDiameter,height){
  const rb=baseDiameter/2,rt=topDiameter/2,h=height+.18,wall=Math.min(.8,rt*.32,rb*.32),floor=Math.min(.8,h*.28);
  const rim=Math.min(.28,h*.12,(rt-wall)*.32),bottomRound=Math.min(.3,h*.12,rb*.25),innerBottom=Math.max(.12,rb-wall),innerRound=Math.min(.24,(h-floor)*.16,innerBottom*.35);
  const innerTop=rt-wall,profile=[new THREE.Vector2(0,0),new THREE.Vector2(rb-bottomRound,0)];
  const arc=(cr,cz,r,start,end,steps=6)=>{for(let j=1;j<=steps;j++){const a=start+(end-start)*j/steps;profile.push(new THREE.Vector2(cr+r*Math.cos(a),cz+r*Math.sin(a)));}};
  arc(rb-bottomRound,bottomRound,bottomRound,-Math.PI/2,0);profile.push(new THREE.Vector2(rt,h-rim));arc(rt-rim,h-rim,rim,0,Math.PI/2);
  profile.push(new THREE.Vector2(innerTop+rim,h));arc(innerTop+rim,h-rim,rim,Math.PI/2,Math.PI);
  profile.push(new THREE.Vector2(innerBottom,floor+innerRound));arc(innerBottom-innerRound,floor+innerRound,innerRound,0,-Math.PI/2);profile.push(new THREE.Vector2(0,floor));
  return profile;
}
function refreshMiniPillarMarkers(){
  for(const [jaw,group] of Object.entries(miniPillarMarkers)){
    if(group.children.includes(transform.object))transform.detach();
    for(const child of [...group.children]){group.remove(child);disposeObject(child);}
    group.position.set(0,0,0);
    for(const pillar of miniPillars.filter(item=>item.jaw===jaw)){
      const normalArray=pillar.normal||pillar.previewNormal;
      if(!Array.isArray(pillar.position||pillar.previewPosition)||!Array.isArray(normalArray))continue;
      const marker=new THREE.Group();marker.userData.miniPillarId=pillar.id;
      // Keep the selected pillar in its editable anatomy pose.  A generated
      // seat is useful for review, but it is not a stable transform target:
      // moving/rotating from that seat would apply the plate offset twice.
      const built=Boolean(plate&&pillar!==selectedMiniPillar&&plateSignature===signature()&&buildReport?.miniPillars?.some(item=>item.id===pillar.id));
      const normal=new THREE.Vector3(...normalArray).normalize();
      const anchor=pillar.position||pillar.previewPosition;
      const washerRise=Math.max(0,(Number($('#washerHeight').value)||0)-Math.min(.6,(Number($('#washerHeight').value)||0)*.75));
      const top=Array.isArray(pillar.position)?new THREE.Vector3(...anchor).addScaledVector(normal,(Number($('#plateOffset').value)||0)+(Number($('#plateThickness').value)||1.5)+washerRise):new THREE.Vector3(...anchor);
      marker.position.copy(built&&pillar.previewPosition?new THREE.Vector3(...pillar.previewPosition):top);
      marker.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),normal);
      const titanium=new THREE.MeshPhysicalMaterial({color:0xc7d1df,metalness:.9,roughness:.18,roughnessMap:metalMicrotexture,envMap:metalEnvironment,envMapIntensity:1.45,clearcoat:.18});
      const brightTitanium=new THREE.MeshPhysicalMaterial({color:0xe0e8f2,metalness:.88,roughness:.14,roughnessMap:metalMicrotexture,envMap:metalEnvironment,envMapIntensity:1.7,clearcoat:.2});
      const cupMaterial=new THREE.MeshPhysicalMaterial({color:0xc5cedb,metalness:.85,roughness:.19,roughnessMap:metalMicrotexture,envMap:metalEnvironment,envMapIntensity:1.4,side:THREE.DoubleSide});
      const visual=miniPillarVisualProfiles(pillar);
      const lathe=profile=>new THREE.LatheGeometry(profile.map(([radius,y])=>new THREE.Vector2(radius,y)),64);
      const shaft=new THREE.Mesh(lathe(visual.body),titanium);shaft.userData.miniPillarId=pillar.id;marker.add(shaft);
      const cone=new THREE.Mesh(lathe(visual.crown),brightTitanium);cone.userData.miniPillarId=pillar.id;marker.add(cone);
      const cupHeight=Math.min(1.1,Math.max(.65,pillar.height*.28));
      if(!built){const cup=new THREE.Mesh(new THREE.LatheGeometry(prostheticCupProfile(pillar.baseDiameter,pillar.topDiameter,cupHeight),64),cupMaterial);cup.position.y=-.27;cup.userData.miniPillarId=pillar.id;marker.add(cup);}
      const canvas=document.createElement('canvas');canvas.width=192;canvas.height=96;
      const ctx=canvas.getContext('2d');ctx.fillStyle=pillar===selectedMiniPillar?'#f1a070':'#d6e0e9';ctx.beginPath();ctx.roundRect(5,5,182,86,42);ctx.fill();
      ctx.strokeStyle='#31465b';ctx.lineWidth=5;ctx.stroke();ctx.fillStyle='#172b44';ctx.font='700 40px system-ui,sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(`MP ${pillar.id}`,96,51);
      const label=new THREE.Sprite(new THREE.SpriteMaterial({map:new THREE.CanvasTexture(canvas),transparent:true,depthTest:false,depthWrite:false}));
      label.position.y=pillar.height+1.05;label.scale.set(2.2,1.1,1);label.renderOrder=37;label.userData.miniPillarId=pillar.id;marker.add(label);
      group.add(marker);
    }
  }
}
function refreshMiniPillarList(){
  const list=$('#miniPillarList');if(!list)return;list.replaceChildren();
  if(!miniPillars.length){list.textContent='Nenhum mini pilar posicionado.';}
  for(const pillar of miniPillars){const button=document.createElement('button');button.type='button';button.className='pin-row'+(pillar===selectedMiniPillar?' selected':'');button.textContent=`Mini pilar ${pillar.id} · ${pillar.jaw==='lower'?'inferior':'superior'} · ${pillar.height.toFixed(1).replace('.',',')} mm`;button.onclick=()=>selectMiniPillar(pillar);list.append(button);}
  const fields=$('#miniPillarFields');fields.hidden=!selectedMiniPillar;
  if(selectedMiniPillar){$('#miniPillarSelection').textContent=`Mini pilar ${selectedMiniPillar.id}`;$('#miniPillarHeight').value=selectedMiniPillar.height;$('#miniPillarBase').value=selectedMiniPillar.baseDiameter;$('#miniPillarTop').value=selectedMiniPillar.topDiameter;}
}
 function miniPillarMarkerFor(pillar=selectedMiniPillar){return pillar?miniPillarMarkers[pillar.jaw].children.find(item=>item.userData.miniPillarId===pillar.id):null;}
 function prepareMiniPillarEditing(){if(!selectedMiniPillar)return;selectedMiniPillar.previewPosition=null;selectedMiniPillar.previewNormal=null;refreshMiniPillarMarkers();}
 function selectMiniPillar(pillar){selectPin(null);selectedMiniPillar=pillar;refreshMiniPillarList();refreshMiniPillarMarkers();if(['miniPillarRotate','rotate'].includes(tool)){const marker=miniPillarMarkerFor(pillar);if(marker){transform.setMode('rotate');transform.attach(marker);}}showInspectorTab('pins');}
function markMiniPillarsPending(){
  if(plate)removePlate();
  if(platePlacement.lengthSq()>0){platePlacement.set(0,0,0);syncPlateControls();}
  if(buildReport)delete buildReport.export;
  for(const id of ['exportPlate','exportStudyPlate','exportReport','exportProtocol','exportReviewPackage'])if($('#'+id))$('#'+id).disabled=true;
  $('#buildPlate').textContent='Gerar estrutura';$('#plateStatus').textContent=miniPillars.length?'Mini pilares posicionados na anatomia. Gere a estrutura seguindo esses pontos.':'Mini pilar excluído. Gere a estrutura novamente para atualizar os encaixes.';
  $('#footerState').textContent=miniPillars.length?'Mini pilares pendentes de geração':'Estrutura pendente de nova geração';$('#footerState').classList.add('warning');
  if($('#surfaceFitStatus')){$('#surfaceFitStatus').textContent=miniPillars.length?'Gere a estrutura depois de posicionar os mini pilares.':'Gere a estrutura para atualizar os encaixes após a exclusão.';$('#surfaceFitStatus').className='geometry-status warning';}
  refreshMiniPillarMarkers();refreshMiniPillarList();checkpoint();
}
function placeMiniPillar(hit,ray){
  const jaw=hit.object.userData.jaw;
  const jawGroup=jaw==='upper'?upper:lower;
  const position=jawGroup.worldToLocal(hit.point.clone());
  const worldNormal=hit.face.normal.clone().applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(hit.object.matrixWorld)).normalize();
  if(worldNormal.dot(ray.ray.direction)>0)worldNormal.negate();
  const normal=worldNormal.transformDirection(jawGroup.matrixWorld.clone().invert()).normalize();
  const location={position:position.toArray(),normal:normal.toArray()};
  if(tool==='miniPillarMove'&&selectedMiniPillar?.jaw!==jaw){toast('Reposicione o mini pilar na mesma arcada.');return;}
  const target=new THREE.Vector3(...location.position);
  if(miniPillars.some(item=>item.jaw===jaw&&item!==selectedMiniPillar&&item.position&&target.distanceTo(new THREE.Vector3(...item.position))<.3)){toast('Já existe um mini pilar neste ponto.');return;}
  if(pins.some(pin=>pin.userData.jaw===jaw&&target.distanceTo(pin.position)<.3)){toast('Já existe um parafuso neste ponto.');return;}
  if(tool==='miniPillarMove'&&selectedMiniPillar){Object.assign(selectedMiniPillar,location,{previewPosition:null,previewNormal:null});markMiniPillarsPending();setTool('select');toast('Mini pilar reposicionado. Gere a estrutura quando terminar.');return;}
  if(miniPillars.filter(item=>item.jaw===jaw).length>=12){toast('Limite de 12 mini pilares por arcada.');return;}
  const pillar={id:++miniPillarSerial,jaw,...location,height:3,baseDiameter:4.8,topDiameter:4,previewPosition:null,previewNormal:null};
  miniPillars.push(pillar);selectMiniPillar(pillar);markMiniPillarsPending();setTool('miniPillar');toast(`Mini pilar ${pillar.id} marcado na anatomia. Clique em outro local para adicionar mais.`);
}
function pinGeometry(pin){
  for(const child of [...pin.children]){disposeObject(child);pin.remove(child);}
  const model=new THREE.Group();model.userData.screwPreview=true;pin.add(model);
  const length=Number(pin.userData.length)||12,radius=(pin.userData.diameter||2.4)/2;
  const shaft=new THREE.Mesh(new THREE.CylinderGeometry(radius,radius,length,48),pinMaterial.clone());shaft.position.y=-length/2;model.add(shaft);
  // The fallback uses the same seat convention as the manufacturer mesh:
  // the top of the head is exactly on the washer plane (Y = 0).
  const head=new THREE.Mesh(new THREE.CylinderGeometry(radius*1.35,radius*1.35,.85,64),pinMaterial.clone());head.position.y=-.425;model.add(head);
  for(let y=-.8;y>-length+.4;y-=.8){const ring=new THREE.Mesh(new THREE.TorusGeometry(radius*.9,radius*.1,8,32),pinMaterial.clone());ring.rotation.x=Math.PI/2;ring.position.y=y;model.add(ring);}
  const slot=new THREE.Mesh(new THREE.BoxGeometry(2.5,.04,.35),new THREE.MeshStandardMaterial({color:0x44484b}));slot.position.y=-.02;model.add(slot);
  const generation=(pin.userData.screwModelGeneration||0)+1;pin.userData.screwModelGeneration=generation;
  loadBmf24Template(length).then(({geometry,sourceLength})=>{
    if(pin.userData.screwModelGeneration!==generation||model.parent!==pin)return;
    const fitted=fitBmf24Geometry(geometry,length,pin.userData.diameter,sourceLength);
    for(const child of [...model.children]){model.remove(child);disposeObject(child);}
    const screw=new THREE.Mesh(fitted,pinMaterial.clone());screw.userData.bmf24Screw=true;model.add(screw);syncScrewPreview(pin);highlight();
  }).catch(error=>{
    if(!bmf24TemplateWarningShown){bmf24TemplateWarningShown=true;console.warn('Modelo BMF24 não carregado; usando a representação simplificada.',error);toast('Modelo BMF24 indisponível. Verifique a conexão local.');}
  });
  const connector=pin.userData.prostheticConnector;
  if(connector){
    const spec=miniPillarSpecFor(connector);
    const profile=prostheticCupProfile(connector.baseDiameter,connector.topDiameter,connector.height);
    const geometry=new THREE.LatheGeometry(profile,64);geometry.computeVertexNormals();
    const material=new THREE.MeshPhysicalMaterial({color:0x4d9b86,metalness:.62,roughness:.24,clearcoat:.42,clearcoatRoughness:.16,side:THREE.DoubleSide});
    const component=new THREE.Mesh(geometry,material);component.userData.miniPillarSurface=true;
    const preview=new THREE.Group();preview.userData.prostheticConnectorPreview=true;preview.userData.miniPillarSpec=spec;preview.userData.renderedMiniPillar=true;preview.add(component);
    // Contrasting rim: the hollow mini-pillar remains unambiguous in 3D
    // without changing any parametric dimension used by the generated part.
    const rimRadius=Math.max(.08,Number(connector.topDiameter)/2-.12);
    const rim=new THREE.Mesh(new THREE.TorusGeometry(rimRadius,.1,16,64),material.clone());
    rim.rotation.x=Math.PI/2;rim.position.y=Number(connector.height)+.18;rim.userData.miniPillarRim=true;preview.add(rim);
    pin.add(preview);syncConnectorPreview(pin);
  }
  syncScrewPreview(pin);
  const canvas=document.createElement('canvas');canvas.width=canvas.height=128;const context=canvas.getContext('2d');context.fillStyle='#853b24';context.beginPath();context.arc(64,64,55,0,Math.PI*2);context.fill();context.fillStyle='white';context.font='bold 64px sans-serif';context.textAlign='center';context.textBaseline='middle';context.fillText(String(pin.userData.number),64,68);const sprite=new THREE.Sprite(new THREE.SpriteMaterial({map:new THREE.CanvasTexture(canvas),depthTest:false}));sprite.scale.set(5,5,1);sprite.position.y=5;sprite.userData.pinNumberLabel=true;sprite.visible=$('#showPinNumbers')?.checked??true;pin.add(sprite);
  const specCanvas=document.createElement('canvas');specCanvas.width=640;specCanvas.height=96;const specContext=specCanvas.getContext('2d');specContext.fillStyle='rgba(22,12,10,.9)';specContext.beginPath();specContext.roundRect(4,8,632,80,16);specContext.fill();specContext.fillStyle='#fff7f2';specContext.font='700 30px Segoe UI,Arial,sans-serif';specContext.textAlign='center';specContext.textBaseline='middle';specContext.fillText(screwDisplayLabel(pin),320,48);const specSprite=new THREE.Sprite(new THREE.SpriteMaterial({map:new THREE.CanvasTexture(specCanvas),depthTest:false,transparent:true}));specSprite.scale.set(10,1.5,1);specSprite.position.set(0,7,0);specSprite.userData.pinSpecLabel=true;specSprite.visible=pin===selected;pin.add(specSprite);highlight();
}
function screwCatalogEntry(pin){const code=pin?.userData?.screwCatalogCode;return code?screwCatalogByCode.get(code)||null:null;}
function screwDisplayLabel(pin){const entry=screwCatalogEntry(pin);if(entry)return `${entry.code} · Ø${entry.diameter.toFixed(1).replace('.',',')} × ${entry.length} mm`;return `Parafuso · Ø${Number(pin?.userData?.diameter||2.4).toFixed(1).replace('.',',')} × ${Number(pin?.userData?.length||12).toFixed(1).replace('.',',')} mm`;}
function resolveScrewPreset(value){const catalogCode=value?.startsWith('catalog:')?value.slice(8):null;const entry=catalogCode?screwCatalogByCode.get(catalogCode):null;if(entry)return {entry,diameter:entry.diameter,length:entry.length,value};const [diameter,length]=String(value||'').split('x').map(Number);return Number.isFinite(diameter)&&Number.isFinite(length)?{entry:null,diameter,length,value}:null;}
function presetKey(pin){const entry=screwCatalogEntry(pin);if(entry)return `catalog:${entry.code}`;const d=Number(pin?.userData?.diameter),l=Number(pin?.userData?.length);return Number.isFinite(d)&&Number.isFinite(l)?`${Number(d.toFixed(1))}x${Number(l.toFixed(1))}`:'';}
function populateScrewPresets(){for(const select of [$('#screwPreset'),$('#screwInsertPreset')]){if(!select)continue;select.replaceChildren(new Option('Personalizado','custom'));const catalogGroup=document.createElement('optgroup');catalogGroup.label='Catálogo · autorrosqueante 2,4 mm';for(const entry of screwCatalog){catalogGroup.append(new Option(entry.label,`catalog:${entry.code}`));}select.append(catalogGroup);for(const [diameter,lengths] of Object.entries(screwPresets)){const group=document.createElement('optgroup');group.label=`Medidas genéricas · Ø ${diameter} mm`;for(const length of lengths){const value=`${diameter}x${length}`;group.append(new Option(`Ø ${diameter.replace('.',',')} × ${length} mm`,value));}select.append(group);}select.value='catalog:2424034';}}
function screwCatalogThumb(entry){const shaft=24+(entry.length-6)*5.5,headX=22+shaft,toothCount=Math.max(3,Math.floor(shaft/6)),threadMarks=Array.from({length:toothCount},(_,index)=>{const x=12+index*((shaft-10)/Math.max(1,toothCount-1));return `<path d="M${x.toFixed(1)} -4l4 8"/>`;}).join('');return `<svg viewBox="0 0 126 42" role="img" aria-label="Parafuso autorrosqueante H${entry.length} mm"><g transform="translate(8 21) rotate(-8)"><path d="M8 0H${headX-8}" stroke="currentColor" stroke-width="5" stroke-linecap="round"/><path d="M${headX-8} -7h8a7 7 0 0 1 0 14h-8z" fill="currentColor" opacity=".9"/><path d="M${headX-4} -4v8M${headX-8} 0h8" stroke="var(--canvas)" stroke-width="2" stroke-linecap="round"/><g stroke="currentColor" stroke-width="1.5" opacity=".8">${threadMarks}</g></g></svg>`;}
function syncScrewInsertCards(){const select=$('#screwInsertPreset'),key=select?.value||'catalog:2424034';for(const card of document.querySelectorAll('[data-screw-insert]')){const selected=card.dataset.screwInsert===key;card.classList.toggle('selected',selected);card.setAttribute('aria-pressed',String(selected));}}
function closeScrewInsertDock(){const dock=$('#screwInsertDock');if(dock)dock.hidden=true;viewport.parentElement.classList.remove('is-screw-insert');}
function renderScrewInsertCards(){const container=$('#screwInsertCards');if(!container)return;container.replaceChildren();for(const entry of screwCatalog){const key=`catalog:${entry.code}`,card=document.createElement('button');card.type='button';card.className='screw-insert-card';card.dataset.screwInsert=key;card.setAttribute('aria-pressed','false');card.title=entry.label;card.innerHTML=`${screwCatalogThumb(entry)}<span class="screw-code">${entry.code}</span><span class="screw-size">H${entry.length} · Ø${entry.diameter.toFixed(1).replace('.',',')} mm</span>`;card.addEventListener('click',()=>{const select=$('#screwInsertPreset');if(select)select.value=key;syncScrewInsertCards();setTool('screw');closeScrewInsertDock();toast(`${entry.label} selecionado para as próximas inserções.`);});container.append(card);}syncScrewInsertCards();}
function syncScrewInsertDock(){const active=tool==='screw';viewport.parentElement.classList.toggle('is-screw-insert',active);const dock=$('#screwInsertDock');if(dock)dock.hidden=!active;syncScrewInsertCards();}
function syncScrewPreset(){const select=$('#screwPreset');if(!select||!selected)return;const key=presetKey(selected);select.value=[...select.options].some(option=>option.value===key)?key:'custom';}
function applyScrewPreset(value){if(!selected||value==='custom')return;const preset=resolveScrewPreset(value);if(!preset)return;selected.userData.diameter=preset.diameter;selected.userData.length=preset.length;selected.userData.screwType='BMF24';selected.userData.screwPreset=value;selected.userData.screwCatalogCode=preset.entry?.code||null;pinGeometry(selected);syncFields();refreshList();checkpoint();toast(preset.entry?`${preset.entry.label} selecionado.`:'Medida de parafuso atualizada.');}
function applyPinHeight(pin){const base=pin.userData.basePosition instanceof THREE.Vector3?pin.userData.basePosition:new THREE.Vector3().fromArray(pin.userData.basePosition||pin.position.toArray());pin.userData.basePosition=base.clone();pin.position.copy(heightPosition(base,pin.quaternion,pin.userData.heightOffset||0));}
function syncPinBase(pin){const offset=Number(pin.userData.heightOffset)||0;const axis=new THREE.Vector3(0,1,0).applyQuaternion(pin.quaternion).normalize();pin.userData.basePosition=pin.position.clone().sub(axis.multiplyScalar(offset));}
function addPin(hit,ray=null,{recordHistory=true}={}){if(!unitsConfirmed){guideUnitConfirmation();return;}const jaw=hit.object.userData.jaw==='lower'?lower:upper;const preset=resolveScrewPreset($('#screwInsertPreset')?.value||'catalog:2424034')||{entry:screwCatalogByCode.get('2424034'),diameter:2.4,length:12,value:'catalog:2424034'};const pin=new THREE.Group();pin.userData={number:++serial,length:preset.length,diameter:preset.diameter,jaw:hit.object.userData.jaw,heightOffset:0,screwType:'BMF24',screwPreset:preset.value,screwCatalogCode:preset.entry?.code||null};jaw.add(pin);pin.position.copy(jaw.worldToLocal(hit.point.clone()));pin.userData.basePosition=pin.position.clone();const normal=hit.face.normal.clone().applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(hit.object.matrixWorld)).normalize();if(ray&&normal.dot(ray.ray.direction)>0)normal.negate();const q=new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,1,0),normal);pin.quaternion.copy(jaw.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(q));pins.push(pin);pinGeometry(pin);selectPin(pin);showInspectorTab('pins');scheduleLiveBuild();if(recordHistory)checkpoint();toast('Parafuso '+pin.userData.number+' inserido · '+screwDisplayLabel(pin)+'.');}
function syncPinSpecLabels(){for(const p of pins){const label=p.children.find(child=>child.userData?.pinSpecLabel);if(label)label.visible=p===selected;}}
function highlight(){for(const p of pins)p.traverse(m=>{if(m.isMesh&&m.material.emissive)m.material.emissive.set(p===selected?0x244e42:0x000000);});syncPinSpecLabels();}
function notifyPinSelection(){
 if(!selected){window.dispatchEvent(new CustomEvent('exo3d-pin-selection',{detail:null}));return;}
 scene.updateMatrixWorld(true);
 const entry=new THREE.Vector3();selected.getWorldPosition(entry);
 const orientation=new THREE.Quaternion();selected.getWorldQuaternion(orientation);
 const axis=new THREE.Vector3(0,-1,0).applyQuaternion(orientation).normalize();
 const tip=entry.clone().addScaledVector(axis,Number(selected.userData.length)||12);
 window.dispatchEvent(new CustomEvent('exo3d-pin-selection',{detail:{number:selected.userData.number,entry:entry.toArray(),tip:tip.toArray()}}));
}
function selectPin(p){if(tool==='plateMove')setTool('select');selected=p;selectedMiniPillar=null;transform.detach();if(p&&['move','rotate'].includes(tool)){transform.setMode(tool==='move'?'translate':'rotate');transform.attach(p);}highlight();refreshList();refreshMiniPillarList();syncFields();if(!p)notifyPinSelection();}
function updatePointCount(){const el=$('#pointCount');if(!el)return;const jaw=$('#plateJaw')?.value||'lower';const count=pins.filter(p=>p.userData.jaw===jaw).length;el.textContent='Pontos na arcada '+(jaw==='lower'?'inferior':'superior')+': '+count+' (mínimo 2). Percurso: '+pins.filter(p=>p.userData.jaw===jaw).map(p=>p.userData.number).join(' → ');el.classList.toggle('warning',count<2);syncJawControls();syncCurveControls();}
function refreshList(){const list=$('#pinList');list.replaceChildren();if(!pins.length){list.textContent='Nenhum parafuso ainda. Clique em “Inserir pino na arcada” e escolha uma posição no modelo.';updatePointCount();return;}for(const p of pins){const b=document.createElement('button');b.className='pin-row'+(p===selected?' selected':'');const catalog=screwCatalogEntry(p);const spec=catalog?`${catalog.code} · H${catalog.length} mm`:`Ø${String(p.userData.diameter||2.4).replace('.',',')} × ${p.userData.length} mm`;b.textContent='Etapa '+(pins.filter(q=>q.userData.jaw===p.userData.jaw).indexOf(p)+1)+' · Parafuso '+p.userData.number+' · '+spec+(p.userData.prostheticConnector?' · Fixador do mini pilar':'');b.onclick=()=>{setTool('select');selectPin(p);};list.append(b);}updatePointCount();}
function syncFields(){
  const pin=selected;$('#selectionTitle').textContent=pin?'Parafuso '+pin.userData.number+' · '+screwDisplayLabel(pin)+(pin.userData.prostheticConnector?' · Fixador do mini pilar':''):'Selecione um pino';
  for(const element of document.querySelectorAll('[data-coordinate], [data-rotation], [data-nudge-pin], [data-nudge-rot], #lengthInput, #diameterInput, #screwPreset, #heightInput, #heightRange, #heightDown, #heightUp, #removePin, #repositionPin'))element.disabled=!pin;
  for(const element of document.querySelectorAll('#connectorOuterDimension, #connectorOuterReference, #connectorCentralBore, #connectorWallThickness'))element.disabled=!pin?.userData.prostheticConnector;
  $('#toggleConnector').disabled=!pin;
  const connector=pin?.userData.prostheticConnector||null;
  $('#toggleConnector').hidden=!connector;$('#legacyConnectorHelp').hidden=!connector;
  $('#toggleConnector').textContent='Remover fixador antigo deste parafuso';
  $('#connectorFields').hidden=!connector;$('#connectorFitNote').hidden=!connector;if($('#connectorSpecStatus'))$('#connectorSpecStatus').hidden=!connector;
  for(const [id,key] of [['connectorHeight','height'],['connectorBaseDiameter','baseDiameter'],['connectorTopDiameter','topDiameter']]){const field=$('#'+id);field.disabled=!connector;if(connector)field.value=connector[key];}
  const spec=connector?miniPillarSpecFor(connector):null;
  if(spec){
    $('#connectorOuterDimension').value=spec.outerDimensionMm;
    $('#connectorOuterReference').value=spec.outerDimensionReference;
    $('#connectorCentralBore').value=spec.centralBoreMm;
    $('#connectorWallThickness').value=spec.wallThicknessMm;
    syncMiniPillarSpecStatus(spec);
  }else if($('#connectorSpecStatus')){
    $('#connectorSpecStatus').textContent='As medidas dimensionais aparecem quando o mini pilar é adicionado.';
    $('#connectorSpecStatus').className='help';
  }
  if(!pin){document.querySelectorAll('[data-coordinate], [data-rotation]').forEach(element=>element.value='');$('#heightInput').value='0';$('#heightRange').value='0';if($('#screwPreset'))$('#screwPreset').value='custom';return;}
  $('#lengthInput').value=pin.userData.length;$('#diameterInput').value=pin.userData.diameter||2.4;syncScrewPreset();const height=Number(pin.userData.heightOffset)||0;$('#heightInput').value=height.toFixed(1);$('#heightRange').value=height;
  for(const axis of ['x','y','z']){$('#pos'+axis).value=pin.position[axis].toFixed(6);$('#rot'+axis).value=THREE.MathUtils.radToDeg(pin.rotation[axis]).toFixed(4);}
  notifyPinSelection();
}
function revealSelected(){if(!selected)return;$('#isolatePlate').checked=false;$('#showPins').checked=true;selected.parent.visible=true;$('#'+(selected.userData.jaw==='lower'?'lowerToggle':'upperToggle')).checked=true;layers();}
 function setTool(t){
   const editingMiniPillar=Boolean(selectedMiniPillar&&!selected);
   if(t==='reposition'&&!selected&&!selectedMiniPillar){toast('Selecione um parafuso ou mini pilar na lista ou no modelo.');return;}
   if(['miniPillar','miniPillarMove'].includes(t)&&!planningSurfaces().length){toast('Importe ou mostre uma arcada para posicionar os mini pilares.');return;}
   if(t==='plateMove'&&!plate){toast('Gere primeiro a estrutura.');return;}
   if(t==='miniPillarRotate'&&!selectedMiniPillar){toast('Selecione um mini pilar no 3D ou na lista.');return;}
   if(editingMiniPillar&&(t==='reposition'||t==='rotate'))prepareMiniPillarEditing();
   tool=t;orbit.enabled=true;transform.detach();
   if(selected&&['move','rotate','reposition'].includes(t))revealSelected();
   if(selected&&['move','rotate'].includes(t)){transform.setMode(t==='move'?'translate':'rotate');transform.attach(selected);}
   if(selectedMiniPillar&&!selected&&t==='rotate'){
     const marker=miniPillarMarkerFor();
     if(marker){transform.setMode('rotate');transform.attach(marker);}
   }
   if(t==='miniPillarRotate'&&selectedMiniPillar){const marker=miniPillarMarkerFor();if(marker){transform.setMode('rotate');transform.attach(marker);}}
   if(t==='plateMove'){const jaw=$('#plateJaw').value;$('#isolatePlate').checked=false;$('#'+(jaw==='lower'?'lowerToggle':'upperToggle')).checked=true;(jaw==='lower'?lower:upper).visible=true;transform.setMode('translate');transform.attach(platePivot);layers();}
   const miniTransformTool=Boolean(selectedMiniPillar&&!selected&&['rotate','miniPillarRotate'].includes(t));
   if(dicomLayer&&!miniTransformTool&&t!=='miniPillarRotate'){transform.detach();transform.visible=false;}
   else if(miniTransformTool||t==='miniPillarRotate')transform.visible=Boolean(transform.object);
   document.querySelectorAll('[data-tool]').forEach(b=>b.classList.toggle('active',b.dataset.tool===t));
   $('#movePlate')?.classList.toggle('active',t==='plateMove');
   $('#viewportHint').textContent={select:'Clique em um parafuso ou mini pilar para selecionar · arraste para girar em 360°',screw:'Clique na superfície para inserir um parafuso',miniPillar:'Clique na anatomia para posicionar um mini pilar · repita para adicionar outros',miniPillarMove:'Clique na nova posição do mini pilar na anatomia',miniPillarRotate:'Arraste os arcos para inclinar o mini pilar; a estrutura será recalculada depois',move:'Arraste os eixos · ajuste fino nos campos X, Y, Z',rotate:editingMiniPillar?'Arraste os arcos para inclinar o mini pilar':'Arraste os arcos para inclinar o parafuso',reposition:editingMiniPillar?'Clique ou arraste na anatomia para mover o mini pilar':'Clique ou arraste sobre a mesma arcada · Esc cancela',plateMove:'Arraste os eixos da estrutura · ajuste fino nos campos X, Y, Z'}[t];
   syncScrewInsertDock();
 }
const setEditingTool=setTool;
setTool=function(next){
  if(tool==='curvePick'&&curvePickStart&&next!=='curvePick')clearCurveMarkers();
  setEditingTool(next);
  $('#pickCurvePoint')?.setAttribute('aria-pressed',String(next==='curvePick'));
  syncRulerMode();
  const hint=$('#viewportHint');
  if(hint){if(tool==='ruler')hint.textContent='Clique em dois pontos para medir';hint.textContent+=' · Ctrl + arraste para mover a visão';}
};
function visibleSurface(m){for(let n=m;n;n=n.parent)if(!n.visible)return false;return true;}
function planningSurfaces(){if(importedSTLLayers.length){const gingiva=importedSTLLayers.find(entry=>entry.role==='gingiva');const base=gingiva||importedSTLLayers.find(entry=>entry.role==='reference');return base?[base.mesh]:[];}return surfaces.filter(mesh=>mesh.userData.planningSurface!==false);}
let down=null;
function pointerRay(e){const rect=renderer.domElement.getBoundingClientRect();scene.updateMatrixWorld(true);const ray=new THREE.Raycaster();ray.setFromCamera(new THREE.Vector2((e.clientX-rect.left)/rect.width*2-1,-(e.clientY-rect.top)/rect.height*2+1),camera);return ray;}
function updateContactHover(e){let kind=null;if(!surfaceDrag&&!transform.dragging){const ray=pointerRay(e);if(contactMarker){const markerPoint=contactMarker.getWorldPosition(new THREE.Vector3());if(ray.intersectObject(contactMarker,false).length||ray.ray.distanceToPoint(markerPoint)<3.8)kind='marker';}if(!kind&&contactOverlay&&contactOverlay.visible&&ray.intersectObject(contactOverlay,false).length)kind='overlay';}if(kind){updateContactTooltip(e,kind);renderer.domElement.style.cursor='help';}else hideContactTooltip();}
function updateCurveMarkerHover(e){const targets=curveMarkers.children.filter(child=>child.userData.curveHoverLabel);let hovered=null;if(targets.length&&!surfaceDrag&&tool!=='curvePick'&&!transform.dragging){const hit=pointerRay(e).intersectObjects(targets,false)[0];hovered=hit?.object.userData.curveHoverLabel||null;}for(const target of targets){const label=target.userData.curveHoverLabel;label.visible=label===hovered;}renderer.domElement.style.cursor=hovered?'help':'';updateContactHover(e);}
renderer.domElement.addEventListener('pointermove',updateCurveMarkerHover);
renderer.domElement.addEventListener('pointerleave',()=>{for(const target of curveMarkers.children){const label=target.userData.curveHoverLabel;if(label)label.visible=false;}hideContactTooltip();renderer.domElement.style.cursor='';});
function moveToSurface(e){if(!selected)return false;const ray=pointerRay(e),hit=ray.intersectObjects(planningSurfaces().filter(visibleSurface),false)[0];if(!hit||hit.object.userData.jaw!==selected.userData.jaw)return false;delete selected.userData.normalOverride;const normal=hit.face.normal.clone().applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(hit.object.matrixWorld)).normalize();if(normal.dot(ray.ray.direction)>0)normal.negate();const pose=surfacePose(selected.parent.matrixWorld,hit.point,normal);selected.userData.basePosition=pose.position.clone();if($('#alignSurface').checked)selected.quaternion.copy(pose.orientation);applyPinHeight(selected);syncFields();checkPlate();return true;}
function moveMiniPillarToSurface(e){
  if(!selectedMiniPillar)return false;
  const ray=pointerRay(e),hit=ray.intersectObjects(planningSurfaces().filter(visibleSurface),false)[0];
  if(!hit||hit.object.userData.jaw!==selectedMiniPillar.jaw)return false;
  const jawGroup=selectedMiniPillar.jaw==='lower'?lower:upper;
  const worldNormal=hit.face.normal.clone().applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(hit.object.matrixWorld)).normalize();
  if(worldNormal.dot(ray.ray.direction)>0)worldNormal.negate();
  const normal=worldNormal.transformDirection(jawGroup.matrixWorld.clone().invert()).normalize();
  const position=jawGroup.worldToLocal(hit.point.clone());
  const target=position.clone();
  if(miniPillars.some(item=>item!==selectedMiniPillar&&item.jaw===selectedMiniPillar.jaw&&Array.isArray(item.position)&&target.distanceTo(new THREE.Vector3(...item.position))<.3))return false;
  if(pins.some(pin=>pin.userData.jaw===selectedMiniPillar.jaw&&target.distanceTo(pin.position)<.3))return false;
  Object.assign(selectedMiniPillar,{position:position.toArray(),normal:normal.toArray(),previewPosition:null,previewNormal:null});
  refreshMiniPillarMarkers();
  return true;
}
renderer.domElement.addEventListener('pointerdown',e=>{down={x:e.clientX,y:e.clientY,transform:Boolean(transform.axis)};if(tool==='reposition'&&e.button===0&&(selected||selectedMiniPillar)){if(selected){surfaceDrag={pin:selected,position:selected.position.clone(),quaternion:selected.quaternion.clone(),pointer:e.pointerId};moveToSurface(e);}else{surfaceDrag={miniPillar:selectedMiniPillar,state:{...selectedMiniPillar,position:[...selectedMiniPillar.position],normal:[...selectedMiniPillar.normal]},pointer:e.pointerId};moveMiniPillarToSurface(e);}orbit.enabled=false;renderer.domElement.setPointerCapture(e.pointerId);e.stopImmediatePropagation();}},true);
renderer.domElement.addEventListener('pointermove',e=>{if(surfaceDrag&&e.pointerId===surfaceDrag.pointer){if(surfaceDrag.miniPillar)moveMiniPillarToSurface(e);else moveToSurface(e);e.stopImmediatePropagation();}},true);
function endSurfaceDrag(cancel=false){if(!surfaceDrag)return;const d=surfaceDrag;if(cancel){if(d.miniPillar)Object.assign(d.miniPillar,d.state);else{d.pin.position.copy(d.position);d.pin.quaternion.copy(d.quaternion);}}if(renderer.domElement.hasPointerCapture(d.pointer))renderer.domElement.releasePointerCapture(d.pointer);surfaceDrag=null;down=null;setTool('select');syncFields();if(!cancel){if(d.miniPillar){markMiniPillarsPending();toast(`Mini pilar ${d.miniPillar.id} reposicionado. Gere a estrutura quando terminar.`);}else{checkPlate();scheduleLiveBuild();}}refreshMiniPillarMarkers();checkpoint();}
renderer.domElement.addEventListener('pointercancel',()=>endSurfaceDrag(true),true);
 renderer.domElement.addEventListener('pointerup',e=>{if(surfaceDrag){if(surfaceDrag.miniPillar)moveMiniPillarToSurface(e);else moveToSurface(e);endSurfaceDrag();e.stopImmediatePropagation();return;}if(!down||down.transform||transform.dragging||Math.hypot(e.clientX-down.x,e.clientY-down.y)>5||e.button!==0)return;const ray=pointerRay(e);down=null;if(tool==='plateMove')return;
 if(tool==='curvePick'){
   const hit=plate&&visibleSurface(plate)?ray.intersectObject(plate,false)[0]:null;
   if(!hit){toast('Clique diretamente na superfície da estrutura.');return;}
   const jaw=buildReport?.jaw==='lower'?lower:upper,point=jaw.worldToLocal(hit.point.clone()).sub(platePlacement),spans=curveSpans(),samples=plate.userData.curveSamples||[];
   let best=null,distance=Infinity;
   if(samples.length>1){
     for(let i=0;i<samples.length-1;i++){
       const t0=samples[i].t,t1=samples[i+1].t,spanIndex=Math.min(spans.length-1,Math.floor((t0+t1)*.5*spans.length)),span=spans[spanIndex];
       if(!span)continue;
       const line=new THREE.Line3(new THREE.Vector3(...samples[i].point),new THREE.Vector3(...samples[i+1].point)),fraction=line.closestPointToPointParameter(point,true),u=THREE.MathUtils.clamp(THREE.MathUtils.lerp(t0*spans.length-spanIndex,t1*spans.length-spanIndex,fraction),.001,.999),d=line.at(fraction,new THREE.Vector3()).distanceToSquared(point);
       if(d<distance){distance=d;best={span,u};}
     }
   }else for(const span of spans){const line=new THREE.Line3(span.a.position,span.b.position),u=THREE.MathUtils.clamp(line.closestPointToPointParameter(point,true),.05,.95),d=line.at(u,new THREE.Vector3()).distanceToSquared(point);if(d<distance){distance=d;best={span,u};}}
   if(!best){toast('Adicione pelo menos dois pinos na mesma arcada.');return;}
   if(distance>(Number($('#plateWidth').value)/2+3)**2){toast('Clique mais próximo do centro da barra para marcar esse ajuste.');return;}
   if(!curvePickStart){curvePickStart={key:best.span.key,u:best.u};addCurveMarker(jaw,hit.point,1);$('#viewportHint').textContent='Primeiro ponto marcado · clique no segundo ponto da mesma seção';toast('Primeiro ponto marcado. Clique no segundo ponto da mesma seção.');return;}
   if(curvePickStart.key!==best.span.key){toast('Escolha o segundo ponto entre os mesmos pinos.');return;}
   const range=[curvePickStart.u,best.u].sort((a,b)=>a-b);
   if(range[1]-range[0]<.03){toast('Escolha o segundo ponto mais distante do primeiro.');return;}
   addCurveMarker(jaw,hit.point,2);curvePickStart=null;
   delete curveEdits['r:'+best.span.reverse];curveEdits['r:'+best.span.key]=range;
   $('#curveSpan').value=best.span.key;syncCurveControls();checkpoint();setTool('select');
   if(plate)scheduleLiveBuild();
   toast(`Dois pontos marcados entre os pinos ${best.span.a.userData.number} e ${best.span.b.userData.number}. Ajuste os deslocamentos.`);
   return;
 }
 if(tool==='ruler'){if(e.isPrimary)placeRulerPoint(ray);return;}
 if(tool==='miniPillar'||tool==='miniPillarMove'){const hit=ray.intersectObjects(planningSurfaces().filter(visibleSurface),false)[0];if(hit)placeMiniPillar(hit,ray);else toast('Clique na anatomia para posicionar o mini pilar.');return;}
 if(tool==='screw'){const hit=ray.intersectObjects(planningSurfaces().filter(visibleSurface),false)[0];if(hit){addPin(hit,ray);checkpoint();}return;}
 const pillarHit=ray.intersectObjects(Object.values(miniPillarMarkers).filter(visibleSurface),true)[0];
 if(pillarHit){let marker=pillarHit.object;while(marker&&!marker.userData.miniPillarId)marker=marker.parent;const pillar=miniPillars.find(item=>item.id===marker?.userData.miniPillarId);if(pillar){selectMiniPillar(pillar);return;}}
 const hit=ray.intersectObjects(pins.filter(visibleSurface),true)[0];if(hit){let p=hit.object;while(p&&!pins.includes(p))p=p.parent;selectPin(p);showInspectorTab('pins');} },true);
function resize(){const r=viewport.getBoundingClientRect();camera.aspect=r.width/r.height;camera.updateProjectionMatrix();renderer.setSize(r.width,r.height,false);orbit.handleResize?.();}new ResizeObserver(resize).observe(viewport);
document.querySelectorAll('[data-tool]').forEach(b=>b.onclick=()=>setTool(b.dataset.tool));$('#jawOpening').oninput=e=>openJaw(e.target.value);$('#openJaw').onclick=()=>openJaw(28);$('#closeJaw').onclick=()=>openJaw(0);
rulerButton.onclick=()=>setTool(tool==='ruler'?'select':'ruler');
rulerClear.onclick=clearRuler;
$('#removePin').onclick=()=>{
  if(!selected)return;
  checkpoint();
  const pin=selected,removedNumber=pin.userData.number,hadPreview=Boolean(plate||liveBuildRequested);
  if(!$('#cancelBuild').disabled)cancelCalculation('Parafuso removido; atualizando a estrutura…');
  transform.detach();pin.parent.remove(pin);pins=pins.filter(item=>item!==pin);disposeObject(pin);
  if(plate){removePlate();refreshMiniPillarMarkers();}
  const {changes,numberMap}=compactScrewNumbers(pins);
  serial=pins.length;
  curveEdits=remapCurveEdits(curveEdits,numberMap);
  localReliefMm=0;localReliefSpan=null;
  selectPin(null);
  for(const changed of changes)pinGeometry(changed);
  syncCurveControls();
  const enoughPoints=pins.filter(item=>item.userData.jaw===$('#plateJaw').value).length>=2;
  if(hadPreview&&enoughPoints)startBuild({live:true});
  else checkPlate();
  checkpoint();
  toast(`Parafuso ${removedNumber} excluído. Os restantes foram renumerados.`);
};$('#repositionPin').onclick=()=>setTool('reposition');
$('#screwPreset').onchange=e=>applyScrewPreset(e.target.value);
$('#repositionMiniPillar').onclick=()=>{if(selectedMiniPillar)setTool('miniPillarMove');};
$('#rotateMiniPillar').onclick=()=>{if(selectedMiniPillar)setTool('miniPillarRotate');};
$('#removeMiniPillar').onclick=()=>{
  if(!selectedMiniPillar)return;
  checkpoint();
  const removedId=selectedMiniPillar.id;
  if(!$('#cancelBuild').disabled)cancelCalculation('Mini pilar removido; gere a estrutura novamente.');
  transform.detach();miniPillars=miniPillars.filter(item=>item!==selectedMiniPillar);selectedMiniPillar=null;
  compactMiniPillarNumbers(miniPillars);miniPillarSerial=miniPillars.length;
  markMiniPillarsPending();
  toast(`Mini pilar ${removedId} excluído. Os restantes foram renumerados. Gere a estrutura novamente.`);
};
for(const [id,key] of [['miniPillarHeight','height'],['miniPillarBase','baseDiameter'],['miniPillarTop','topDiameter']])$('#'+id).addEventListener('change',event=>{const pillar=selectedMiniPillar,value=Number(event.target.value);if(!pillar||!Number.isFinite(value)||value<(key==='height'?.5:3.4)||value>(key==='height'?12:16)){refreshMiniPillarList();return;}pillar[key]=value;markMiniPillarsPending();});
$('#lengthInput').oninput=e=>{const v=Number(e.target.value);if(selected&&Number.isFinite(v)&&v>=4&&v<=40){selected.userData.length=v;selected.userData.screwPreset='custom';selected.userData.screwCatalogCode=null;pinGeometry(selected);syncScrewPreset();refreshList();notifyPinSelection();}};$('#lengthInput').onblur=syncFields;
$('#diameterInput').oninput=e=>{const v=Number(e.target.value);if(selected&&Number.isFinite(v)&&v>=1.2&&v<=5){selected.userData.diameter=v;selected.userData.screwPreset='custom';selected.userData.screwCatalogCode=null;pinGeometry(selected);syncScrewPreset();refreshList();}};$('#diameterInput').onblur=syncFields;
function setPinHeight(value){if(!selected)return;const v=THREE.MathUtils.clamp(Number(value)||0,-10,10);selected.userData.heightOffset=v;applyPinHeight(selected);syncFields();checkPlate();scheduleLiveBuild();}
$('#heightInput').oninput=e=>setPinHeight(e.target.value);$('#heightInput').onblur=syncFields;$('#heightRange').oninput=e=>setPinHeight(e.target.value);$('#heightDown').onclick=()=>setPinHeight((Number(selected?.userData.heightOffset)||0)-.1);$('#heightUp').onclick=()=>setPinHeight((Number(selected?.userData.heightOffset)||0)+.1);
for(const [id,key,min,max] of [['connectorHeight','height',.5,12],['connectorBaseDiameter','baseDiameter',3.4,16],['connectorTopDiameter','topDiameter',3.4,16]])$('#'+id).oninput=event=>{if(!selected?.userData.prostheticConnector)return;const value=Number(event.target.value),hole=Number($('#plateHole').value)||3;if(event.target.value===''||!Number.isFinite(value)||value<min||value>max||((key==='baseDiameter'||key==='topDiameter')&&value<hole+.4))return;selected.userData.prostheticConnector[key]=value;pinGeometry(selected);syncFields();checkPlate();scheduleLiveBuild();};
$('#toggleConnector').onclick=()=>{if(!selected)return;if(selected.userData.prostheticConnector)delete selected.userData.prostheticConnector;else{const hole=Number($('#plateHole').value)||3,base=Math.max(6,hole+1);selected.userData.prostheticConnector={height:3,baseDiameter:base,topDiameter:Math.min(base-.2,Math.max(5.4,hole+1)),miniPillar:createMiniPillarSpec()};}pinGeometry(selected);refreshList();syncFields();checkPlate();scheduleLiveBuild();checkpoint();toast(selected.userData.prostheticConnector?'Fixador do mini pilar adicionado ao pino selecionado.':'Fixador do mini pilar removido.');};
for(const [id,key] of [['connectorOuterDimension','outerDimensionMm'],['connectorOuterReference','outerDimensionReference'],['connectorCentralBore','centralBoreMm'],['connectorWallThickness','wallThicknessMm']])$('#'+id).oninput=event=>{const connector=selected?.userData.prostheticConnector;if(!connector)return;const spec=miniPillarSpecFor(connector);const value=id==='connectorOuterReference'?event.target.value:Number(event.target.value);if(id!=='connectorOuterReference'&&(event.target.value===''||!Number.isFinite(value)))return;connector.miniPillar=createMiniPillarSpec({...spec,[key]:value});syncMiniPillarSpecStatus(connector.miniPillar);checkpoint();};
function setAnatomyOpacity(value){const pct=THREE.MathUtils.clamp(Number(value)||100,15,100);$('#anatomyOpacity').value=pct;const globalOpacity=pct/100;for(const mesh of surfaces){const opacity=globalOpacity*(mesh.userData.layerOpacity??1);mesh.material.transparent=opacity<1;mesh.material.opacity=opacity;mesh.material.depthWrite=opacity===1;mesh.material.needsUpdate=true;}if($('#pillTransparency')){$('#pillTransparency').classList.toggle('active',pct<100);$('#pillTransparency').setAttribute('aria-pressed',String(pct<100));}}
$('#anatomyOpacity').oninput=e=>setAnatomyOpacity(e.target.value);
if($('#pillTransparency'))$('#pillTransparency').onclick=()=>setAnatomyOpacity(Number($('#anatomyOpacity').value)<100?100:50);
if($('#pillCrossSection'))$('#pillCrossSection').onclick=()=>{if($('#crossSectionToggle')){$('#crossSectionToggle').checked=!$('#crossSectionToggle').checked;applyClippingPlanes();}};
if($('#crossSectionToggle'))$('#crossSectionToggle').onchange=applyClippingPlanes;
if($('#crossSectionAxis'))$('#crossSectionAxis').onchange=applyClippingPlanes;
if($('#crossSectionRange'))$('#crossSectionRange').oninput=applyClippingPlanes;
for(const btn of document.querySelectorAll('[data-nudge-pin]')){btn.onclick=()=>{if(!selected)return;const [axis,step]=btn.dataset.nudgePin.split(':');delete selected.userData.normalOverride;selected.position[axis]+=Number(step);syncPinBase(selected);syncFields();checkPlate();scheduleLiveBuild();checkpoint();};}
for(const btn of document.querySelectorAll('[data-nudge-rot]')){btn.onclick=()=>{if(!selected)return;const [axis,step]=btn.dataset.nudgeRot.split(':');delete selected.userData.normalOverride;selected.rotation[axis]+=THREE.MathUtils.degToRad(Number(step));syncPinBase(selected);syncFields();checkPlate();scheduleLiveBuild();checkpoint();};}
for(const el of document.querySelectorAll('[data-coordinate]')){el.oninput=()=>{const v=Number(el.value);if(selected&&el.value!==''&&Number.isFinite(v)&&Math.abs(v)<10000){delete selected.userData.normalOverride;selected.position[el.dataset.coordinate]=v;syncPinBase(selected);checkPlate();scheduleLiveBuild();notifyPinSelection();}};el.onchange=()=>{el.oninput();syncFields();};el.onblur=syncFields;}
for(const el of document.querySelectorAll('[data-rotation]')){el.oninput=()=>{const v=Number(el.value);if(selected&&el.value!==''&&Number.isFinite(v)){delete selected.userData.normalOverride;selected.rotation[el.dataset.rotation]=THREE.MathUtils.degToRad(v);syncPinBase(selected);checkPlate();scheduleLiveBuild();notifyPinSelection();}};el.onchange=()=>{el.oninput();syncFields();};el.onblur=syncFields;}
$('#upperToggle').onchange=e=>{upper.visible=e.target.checked;layers();};$('#lowerToggle').onchange=e=>{lower.visible=e.target.checked;layers();};
document.querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>{const d=camera.position.distanceTo(orbit.target);let direction;if(dicomLayer){const axes=dicomViewDirections(dicomLayer.mesh);direction=b.dataset.view==='iso'?axes.front.clone().addScaledVector(axes.side,.4).addScaledVector(axes.top,.2).normalize():axes[b.dataset.view];if(!direction)return;camera.up.copy(b.dataset.view==='top'?axes.front.clone().negate():axes.top);}else{const v=b.dataset.view==='iso'?[.5,.3,1]:viewBasis[b.dataset.view];if(!v)return;direction=new THREE.Vector3(...v).normalize();camera.up.copy(Math.abs(direction.dot(new THREE.Vector3(0,1,0)))>.92?new THREE.Vector3(0,0,1):new THREE.Vector3(0,1,0));}camera.position.copy(orbit.target).add(direction.multiplyScalar(d));orbit.update();});
$('#resetBtn').onclick=demo;$('#fitBtn').onclick=fit;
function guideUnitConfirmation(){
  const workspace=$('.workspace'),sourceButton=$('[data-side-action="source"]'),panel=$('.left-panel'),row=$('#unitConfirmRow'),input=$('#unitConfirm'),hint=$('#unitConfirmHint');
  workspace?.classList.remove('left-closed');
  if(sourceButton?.getAttribute('aria-expanded')!=='true')sourceButton?.click();
  else if(panel)panel.dataset.activeContext='source';
  if(hint)hint.hidden=false;
  row?.classList.add('unit-confirm-required');
  input?.classList.add('guide-focus');
  requestAnimationFrame(()=>input?.scrollIntoView({behavior:'smooth',block:'center'}));
  clearTimeout(guideUnitConfirmation.timer);
  guideUnitConfirmation.timer=setTimeout(()=>{input?.classList.remove('guide-focus');row?.classList.remove('unit-confirm-required');},3200);
  toast('Vá ao painel esquerdo → Modelo de origem → marque “Coordenadas em mm”.');
}
guideUnitConfirmation.timer=0;
function syncUnitConfirmationUi(){
  const confirmed=Boolean($('#unitConfirm')?.checked),hint=$('#unitConfirmHint');
  if(hint)hint.hidden=confirmed;
  $('#unitConfirmRow')?.classList.toggle('unit-confirm-required',!confirmed&&Boolean($('#unitConfirm')&&!$('#unitConfirm').disabled));
  const guidance=$('#buildGuidance');
  if(guidance&&!confirmed&&!$('#buildPlate').disabled){
    guidance.textContent='Antes de gerar: painel esquerdo → Modelo de origem → marque “Coordenadas em mm”.';
    guidance.className='help issue';
    guidance.setAttribute('role','alert');
  }
}
$('#unitConfirm').onchange=e=>{unitsConfirmed=e.target.checked;$('#scaleStatus').textContent=unitsConfirmed?'Unidade STL: mm assumida pelo projeto · confirme a exportação do scanner':'Unidade não confirmada · revise a escala do STL';syncUnitConfirmationUi();window.dispatchEvent(new Event('intraoral-scan-ready'));};
async function importSTL(file,{sourceObjectPath=null}={}){if(!file)return false;const token=++loadId;let geometry;try{if(file.size>80*1024*1024)throw Error('Use um STL menor que 80 MB.');const buffer=await file.arrayBuffer();if(token!==loadId)return false;geometry=new STLLoader().parse(buffer);const positions=geometry.attributes.position;if(!positions?.count||positions.count%3||positions.array.some(v=>!Number.isFinite(v)))throw Error('STL inválido.');geometry.computeBoundingBox();const size=geometry.boundingBox.getSize(new THREE.Vector3());if(size.length()<=0||size.length()>20000)throw Error('Dimensões inválidas: verifique a escala do STL.');geometry.computeVertexNormals();const surfaceReference=surfaceReferenceFromGeometry(geometry);const preserveDicom=Boolean(window.protese3D?.hasDicomLayer?.());viewBasis=viewBasisFromSize(size.toArray());++epoch;clear({preserveDicom});currentSTLProject={name:file.name,bytes:buffer.slice(0),objectPath:sourceObjectPath};$('#plateOffset').value=.2;surfaceReferenceByJaw={upper:surfaceReference,lower:null};surfaceRevision++;camera.up.set(0,1,0);const m=new THREE.Mesh(geometry,createStlMaterial('reference'));m.userData.jaw='upper';m.userData.layerRole='reference';upper.add(m);surfaces=[m];articulated=false;unitsConfirmed=false;$('#jawOpening').disabled=true;$('#unitConfirm').disabled=false;$('#unitConfirm').checked=false;$('#caseName').textContent=preserveDicom?`Tomografia + ${file.name}`:file.name;$('#caseStatus').textContent=preserveDicom?'STL intraoral · alinhamento pendente':'STL único · sem articulação';$('#meshInfo').textContent=preserveDicom?'Escaneamento STL importado · confirme a unidade e registre os pontos correspondentes':'Modelo importado · superfície de contato ativa · folga inicial 0,2 mm';$('#scaleStatus').textContent='Unidade do STL não confirmada';syncUnitConfirmationUi();if(preserveDicom){setAnatomyLayerVisible(true);window.protese3D.fitDicomLayer(window.protese3D.getDicomLayer?.());}else fit();setTool('select');checkpoint();window.dispatchEvent(new Event('intraoral-scan-ready'));return true;}catch(e){geometry?.dispose();if(token===loadId)toast(e.message||'Falha ao abrir STL.');return false;}}
$('#stlInput').onchange=e=>importSTL(e.target.files[0]);$('#dropZone').ondragover=e=>e.preventDefault();$('#dropZone').ondrop=e=>{e.preventDefault();importSTL(e.dataTransfer.files[0]);};
const STL_LAYER_ROLES=[['reference','Arcada de referência'],['variant','Variante para comparar'],['gingiva','Gengiva · base da estrutura'],['prosthesis','Prótese'],['fasteners','Fixadores'],['nerve','Nervo'],['other','Outra camada']];
const STL_LAYER_COLORS={reference:0x91b8cf,variant:0x657789,gingiva:0xc58e70,prosthesis:0x78a891,fasteners:0x2f6fd1,nerve:0xb493cc,other:0xb9b7b1};
function layerProfileForFiles(file,allFiles){
  const name=file.name.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase(),names=allFiles.map(item=>item.name.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase());
  if(/gengiv|gingiv|\bgum\b|mucosa|rebordo|soft[\s._-]*tissue/.test(name))return {role:'gingiva',visible:true,opacity:.72};
  if(name==='mandibula enviar.stl')return {role:'reference',visible:true,opacity:1};
  if(name==='md.stl')return {role:names.includes('mandibula enviar.stl')?'variant':'reference',visible:!names.includes('mandibula enviar.stl'),opacity:1};
  if(name==='nervo.stl')return {role:names.includes('nervo 1.stl')||names.includes('nervo 2.stl')?'variant':'nerve',visible:!names.includes('nervo 1.stl')&&!names.includes('nervo 2.stl'),opacity:1};
  if(name==='nervo 1.stl'||name==='nervo 2.stl')return {role:'nerve',visible:true,opacity:1};
  if(name.startsWith('gengiva'))return {role:'gingiva',visible:true,opacity:.42};
  if(name.startsWith('protese'))return {role:'prosthesis',visible:true,opacity:.82};
  if(name.startsWith('parafusos'))return {role:'fasteners',visible:true,opacity:1};
  return {role:'other',visible:true,opacity:1};
}
function applyImportedLayerOpacity(entry){const globalOpacity=(Number($('#anatomyOpacity')?.value)||100)/100,opacity=globalOpacity*entry.opacity;entry.material.opacity=opacity;entry.material.transparent=opacity<1;entry.material.depthWrite=opacity===1;entry.material.needsUpdate=true;}
function updateImportedReference(){
  const gingiva=importedSTLLayers.find(entry=>entry.role==='gingiva');
  const reference=gingiva||importedSTLLayers.find(entry=>entry.role==='reference');
  for(const entry of importedSTLLayers)entry.mesh.userData.planningSurface=entry===reference;
  surfaceReferenceByJaw={upper:null,lower:reference?surfaceReferenceFromGeometry(reference.geometry,Math.min(100000,reference.geometry.attributes.position.count)):null};surfaceRevision++;
  if(reference){try{scanAudit=analyzeScanGeometry(reference.geometry);const source=gingiva?'Gengiva usada como base da estrutura':'Arcada de referência usada como base';$('#meshInfo').textContent=`${source} · ${reference.file.name} · ${scanAudit.triangles.toLocaleString('pt-BR')} triângulos · ${scanAudit.referenceSamples.toLocaleString('pt-BR')} pontos`;$('#meshInfo').classList.toggle('gingiva-reference-active',Boolean(gingiva));}catch(error){scanAudit=null;$('#meshInfo').textContent='Não foi possível analisar a superfície selecionada.';toast(error.message||'Falha ao analisar a superfície.');}}
  else{scanAudit=null;$('#meshInfo').textContent='Marque uma camada como Gengiva ou Arcada de referência para habilitar o planejamento.';$('#meshInfo').classList.remove('gingiva-reference-active');}
  $('#buildPlate').disabled=!scanAudit;
}
const layerRoleLabels=Object.fromEntries(STL_LAYER_ROLES);
function layerColorHex(value){return '#'+Number(value??STL_LAYER_COLORS.other).toString(16).padStart(6,'0');}
function appendLayerGroup(list,title,meta,entries){
  const group=document.createElement('section');group.className='layer-group';group.setAttribute('aria-label',title);
  const heading=document.createElement('div');heading.className='layer-group-heading';
  const label=document.createElement('strong');label.textContent=title;const count=document.createElement('span');count.textContent=meta;heading.append(label,count);group.append(heading);
  for(const entry of entries)group.append(entry);list.append(group);
}
function createLayerCard({name,subtitle,role,color,visible,onVisible,opacity,onOpacity,structure=false,layerId=null}){
  const card=document.createElement('article');card.className='imported-layer-card'+(structure?' layer-structure-card':'');card.dataset.layerRole=role;if(layerId)card.dataset.layerId=layerId;
  const head=document.createElement('div');head.className='imported-layer-head';
  const toggle=document.createElement('input');toggle.type='checkbox';toggle.checked=visible;toggle.setAttribute('aria-label',`Exibir ${name}`);toggle.onchange=()=>onVisible(toggle.checked);
  const swatch=document.createElement('span');swatch.className='layer-color-swatch';swatch.style.backgroundColor=color;swatch.setAttribute('aria-hidden','true');
  const copy=document.createElement('div');copy.className='layer-card-copy';const title=document.createElement('strong');title.className='imported-layer-name';title.title=name;title.textContent=name;const detail=document.createElement('small');detail.className='layer-card-detail';detail.textContent=subtitle;copy.append(title,detail);head.append(toggle,swatch,copy);card.append(head);
  if(!structure){const roleSelect=document.createElement('select');roleSelect.className='imported-layer-role';roleSelect.setAttribute('aria-label',`Tipo da camada ${name}`);for(const [value,labelText]of STL_LAYER_ROLES){const option=document.createElement('option');option.value=value;option.textContent=labelText;roleSelect.append(option);}roleSelect.value=role;roleSelect.dataset.roleSelect='true';card.append(roleSelect);card._roleSelect=roleSelect;}
  const opacityLabel=document.createElement('label');opacityLabel.className='imported-layer-opacity';const opacityText=document.createElement('span');opacityText.textContent='Opacidade';const opacityInput=document.createElement('input');opacityInput.type='range';opacityInput.min='15';opacityInput.max='100';opacityInput.step='5';opacityInput.value=String(Math.round(opacity*100));opacityInput.setAttribute('aria-label',`Opacidade ${name}`);opacityInput.oninput=()=>onOpacity(Number(opacityInput.value)/100);opacityLabel.append(opacityText,opacityInput);card.append(opacityLabel);
  return card;
}
function renderImportedLayerList(){
  const list=$('#importedLayerList'),summary=$('#layerSummary');if(!list)return;list.replaceChildren();
  const hasStructure=Boolean(plate),hasImported=importedSTLLayers.length>0,hasEntries=hasStructure||hasImported,total=(hasStructure?1:0)+importedSTLLayers.length;list.hidden=!hasEntries;if(summary){summary.hidden=!hasEntries;summary.textContent=hasEntries?`${total} ${total===1?'camada':'camadas'} no planejamento · use as caixas para exibir ou ocultar.`:'';}
  if(!hasEntries)return;
  if(hasStructure){
    const jaw=buildReport?.jaw==='upper'?'superior':'inferior';
    const card=createLayerCard({name:'Estrutura gerada',subtitle:`Arcada ${jaw} · prévia atual`,role:'structure',color:'var(--accent)',visible:plate.userData.layerVisible!==false,onVisible:checked=>{plate.userData.layerVisible=checked;plate.visible=checked;if(contactOverlay)contactOverlay.visible=checked;},opacity:plate.userData.layerOpacity??.95,onOpacity:value=>{plate.userData.layerOpacity=value;plate.material.opacity=value;plate.material.transparent=value<1;plate.material.depthWrite=value===1;plate.material.needsUpdate=true;if(contactOverlay&&contactOverlay.material){contactOverlay.material.opacity=.34*value;contactOverlay.material.needsUpdate=true;}},structure:true});
    appendLayerGroup(list,'Planejamento','1 camada',[card]);
  }
  if(hasImported){
    const cards=importedSTLLayers.map(entry=>{
      const card=createLayerCard({name:entry.file.name,subtitle:layerRoleLabels[entry.role]||'Outra camada',role:entry.role,color:layerColorHex(STL_LAYER_COLORS[entry.role]),layerId:`stl-layer:${entry.mesh.userData.layerId}`,visible:entry.visible,onVisible:checked=>{entry.visible=checked;entry.mesh.userData.layerVisible=checked;entry.mesh.visible=checked;},opacity:entry.opacity,onOpacity:value=>{entry.opacity=value;entry.mesh.userData.layerOpacity=value;applyImportedLayerOpacity(entry);}});
      const role=card._roleSelect;
      role.onchange=()=>{if(role.value==='reference'){for(const other of importedSTLLayers)if(other!==entry&&other.role==='reference'){other.role='variant';other.mesh.userData.layerRole='variant';styleStlMaterial(other.material,'variant');other.mesh.userData.planningSurface=false;}entry.visible=true;entry.mesh.userData.layerVisible=true;entry.mesh.visible=true;}if(role.value==='gingiva'){entry.visible=true;entry.mesh.userData.layerVisible=true;entry.mesh.visible=true;}entry.role=role.value;entry.mesh.userData.layerRole=entry.role;styleStlMaterial(entry.material,entry.role);entry.mesh.userData.planningSurface=false;entry.mesh.name=entry.role==='gingiva'?'lower-gum':entry.file.name;updateImportedReference();renderImportedLayerList();layers();};
      return card;
    });
    appendLayerGroup(list,'Camadas STL',`${importedSTLLayers.length} ${importedSTLLayers.length===1?'camada':'camadas'}`,cards);
  }
}
async function importSTLLayers(files,{savedLayers=null}={}){
  const selectedFiles=[...files].filter(file=>/\.stl$/i.test(file.name));if(!selectedFiles.length)return false;if(selectedFiles.length>12){toast('Selecione até 12 malhas por projeto.');return false;}if(selectedFiles.some(file=>file.size>80*1024*1024)){toast('Cada STL deve ter menos de 80 MB.');return false;}if(selectedFiles.reduce((sum,file)=>sum+file.size,0)>400*1024*1024){toast('O conjunto de STL excede o limite local de 400 MB.');return false;}
  const token=++loadId,staged=[];$('#buildPlate').disabled=true;$('#meshInfo').textContent=`Carregando ${selectedFiles.length} camadas STL…`;
  try{
    for(let index=0;index<selectedFiles.length;index++){
      const file=selectedFiles[index];$('#meshInfo').textContent=`Lendo camada ${index+1}/${selectedFiles.length}: ${file.name}`;const bytes=await file.arrayBuffer();if(token!==loadId)return false;
      const geometry=new STLLoader().parse(bytes),positions=geometry.attributes.position;if(!positions?.count||positions.count%3||positions.array.some(value=>!Number.isFinite(value)))throw Error(`STL inválido: ${file.name}`);geometry.computeBoundingBox();const size=geometry.boundingBox.getSize(new THREE.Vector3());if(size.length()<=0||size.length()>20000)throw Error(`Dimensões inválidas em ${file.name}; confira a escala.`);if(!geometry.attributes.normal)geometry.computeVertexNormals();
      const saved=savedLayers?.[index],profile=saved?{role:saved.role,visible:saved.visible,opacity:saved.opacity}:layerProfileForFiles(file,selectedFiles);
       const material=createStlMaterial(profile.role);const mesh=new THREE.Mesh(geometry,material);mesh.name=profile.role==='gingiva'?'lower-gum':file.name;mesh.userData={jaw:'lower',layerId:`layer-${index+1}`,layerRole:profile.role,layerVisible:profile.visible,layerOpacity:profile.opacity,planningSurface:false};mesh.visible=profile.visible;staged.push({file,bytes,geometry,material,mesh,role:profile.role,visible:profile.visible,opacity:profile.opacity,objectPath:saved?.objectPath||null});
    }
    if(token!==loadId){for(const entry of staged){entry.geometry.dispose();entry.material.dispose();}return false;}
    if(!savedLayers&&!staged.some(entry=>entry.role==='reference'||entry.role==='gingiva')){const candidate=staged.find(entry=>entry.role==='variant');if(candidate){candidate.role='reference';candidate.mesh.userData.layerRole='reference';candidate.mesh.userData.planningSurface=true;candidate.visible=true;candidate.mesh.userData.layerVisible=true;candidate.mesh.visible=true;}}
    const preserveDicom=Boolean(window.protese3D?.hasDicomLayer?.());++epoch;clear({preserveDicom});importedSTLLayers=staged;currentSTLLayers=staged;articulated=false;lower.visible=true;for(const entry of staged){lower.add(entry.mesh);surfaces.push(entry.mesh);applyImportedLayerOpacity(entry);}const reference=staged.find(entry=>entry.role==='gingiva')||staged.find(entry=>entry.role==='reference');
    if(reference){const size=reference.geometry.boundingBox.getSize(new THREE.Vector3());viewBasis=viewBasisFromSize(size.toArray());$('#plateJaw').value='lower';$('#plateOffset').value='0';$('#plateOffset').dispatchEvent(new Event('input',{bubbles:true}));}
    updateImportedReference();renderImportedLayerList();$('#jawOpening').disabled=true;$('#unitConfirm').disabled=false;$('#unitConfirm').checked=false;unitsConfirmed=false;$('#caseName').textContent='Projeção em camadas';$('#caseStatus').textContent=`${staged.length} camadas · arcada inferior`;$('#scaleStatus').textContent='Unidades STL não confirmadas';syncUnitConfirmationUi();$('#buildPlate').disabled=!scanAudit;setAnatomyLayerVisible(true);if(preserveDicom)window.protese3D.fitDicomLayer(window.protese3D.getDicomLayer?.());else fit();setTool('select');layers();const layerAction=$('[data-side-action="layers"]');if(layerAction?.getAttribute('aria-expanded')!=='true')layerAction?.click();checkpoint();window.dispatchEvent(new Event('intraoral-scan-ready'));toast(`${staged.length} camadas carregadas no visualizador 3D.`);return true;
  }catch(error){for(const entry of staged){entry.geometry.dispose();entry.material.dispose();}$('#buildPlate').disabled=!scanAudit;toast(error.message||'Falha ao montar as camadas STL.');return false;}
}
$('#importLayersBtn').onclick=()=>$('#layerFilesInput').click();$('#layerFilesInput').addEventListener('change',event=>{const files=[...event.target.files];event.target.value='';importSTLLayers(files);});
document.addEventListener('keydown',e=>{if(e.key==='Escape'){endSurfaceDrag(true);setTool('select');selectPin(null);}const key=e.key.toLowerCase(),shortcut=e.ctrlKey||e.metaKey;if(shortcut&&(key==='z'||key==='y')){if(e.target instanceof Element&&e.target.closest('input,textarea,select,[contenteditable="true"]'))return;e.preventDefault();restoreHistory(key==='y'||e.shiftKey?1:-1);}});
// Structure controls: the ordered pins define the route; geometry runs in a worker.
const panel=document.createElement('section');panel.className='structure-panel';
panel.innerHTML=`<div class="inspector-section-head"><h2>Estrutura</h2><p>Ajuste a peça e confira o resultado no modelo.</p></div>
<div class="structure-start"><label for="plateJaw">Arcada da estrutura</label><select id="plateJaw"><option value="lower">Inferior</option><option value="upper">Superior</option></select><button id="samplePlate" class="text-button">Usar exemplo com 9 pinos</button></div>
<div class="section-rule"></div>
<div class="dimension-intro"><div><h3>Tamanho da estrutura</h3><p>Medidas iniciais: 4,0 mm × 1,5 mm. Com uma prévia existente, a malha atualiza automaticamente.</p></div><div class="profile-preview" aria-hidden="true"><span class="profile-bar" id="profileBar"></span><span class="profile-caption">perfil</span></div></div>
<div class="dimension-duo"><div class="dimension-control"><div class="dimension-top"><label for="plateWidth">Largura da barra</label><div class="dimension-value"><input id="plateWidth" type="number" min="2" max="12" step=".1" value="4"><span>mm</span></div></div><input id="plateWidthRange" aria-label="Ajustar largura da barra" type="range" min="2" max="12" step=".1" value="4"><div class="range-ends"><span>2 mm</span><span>12 mm</span></div></div>
<div class="dimension-control"><div class="dimension-top"><label for="plateThickness">Espessura</label><div class="dimension-value"><input id="plateThickness" type="number" min=".5" max="6" step=".1" value="1.5"><span>mm</span></div></div><input id="plateThicknessRange" aria-label="Ajustar espessura" type="range" min=".5" max="6" step=".1" value="1.5"><div class="range-ends"><span>0,5 mm</span><span>6 mm</span></div></div></div>
<div id="sizeHint" class="size-hint" role="status">As medidas são aplicadas automaticamente quando existe uma prévia.</div>
<div class="section-rule"></div>
<div class="inspector-section-head compact"><h3>Curvas da estrutura</h3><p>Ajuste o contorno entre dois pinos. A curva muda de lado sem deslocar os furos.</p></div>
<div class="dimension-control curve-control">
  <button type="button" id="pickCurvePoint" class="secondary-button full-button" aria-pressed="false">Selecionar dois pontos na estrutura 3D</button>
  <p class="help">Clique em dois pontos da barra entre os mesmos pinos; as marcas delimitam o trecho aproximado do ajuste.</p>
  <label for="curveSpan">Trecho</label><select id="curveSpan" disabled><option>Adicione dois pinos na mesma arcada</option></select>
  <div class="curve-value"><label for="curveBend">Curvatura lateral</label><output id="curveValue" for="curveBend">Automática</output></div>
  <input id="curveBend" type="range" min="-3" max="3" step=".1" value="0" disabled>
  <div class="range-ends"><span>−3 mm</span><span>Automática</span><span>+3 mm</span></div>
  <div class="pair-fields"><label>Deslocamento lateral <span class="input-with-unit"><input id="curveNumber" type="number" min="-3" max="3" step=".1" value="0" disabled><em>mm</em></span></label><label>Deslocamento vertical <span class="input-with-unit"><input id="curveVertical" type="number" min="-3" max="3" step=".1" value="0" disabled><em>mm</em></span></label></div>
  <p class="help">O ajuste vertical segue a direção local dos pinos; revise a folga após cada mudança.</p>
  <button type="button" id="resetCurve" class="text-button" disabled>Voltar à curva automática</button>
</div>
<div class="section-rule"></div>
<div class="inspector-section-head compact"><h3>Encaixe e furos</h3><p>Ajustes adicionais da estrutura.</p></div>
<div class="triple-fields secondary-measures"><label>Diâmetro do furo <input id="plateHole" type="number" min="1" max="8" step=".1" value="3"><small>mm</small></label><label>Afastamento da gengiva <input id="plateOffset" type="number" min="0" max="2" step=".01" value="0"><small>mm · opcional</small></label><label>Altura do apoio <input id="supportHeight" type="number" min="0" max="12" step=".1" value="4"><small>mm</small></label></div>
<div class="pair-fields washer-fields"><label>Ø externo da arruela <span class="input-with-unit"><input id="washerOuter" type="number" min="3.4" max="12" step=".1" value="5"><em>mm</em></span></label><label>Altura da arruela <span class="input-with-unit"><input id="washerHeight" type="number" min=".2" max="4" step=".1" value=".8"><em>mm</em></span></label></div>
<p class="help">A arruela de 5 mm é criada concentricamente em cada furo, com chanfro cônico automático para apoiar a cabeça do parafuso. Com STL importado, a estrutura projeta o percurso na superfície.</p>
<div class="section-rule compact-rule"></div>
<div class="inspector-section-head compact"><h3>Apoio cilíndrico ao osso</h3><p>Base acompanhando a superfície de referência.</p></div>
<label class="simple-toggle"><input id="boneSupportEnabled" type="checkbox" checked><span>Gerar apoio sob cada parafuso</span></label>
<label class="field-row">Folga da superfície <span class="input-with-unit"><input id="boneSupportClearance" type="number" min="0" max=".5" step=".01" value=".10"><em>mm</em></span></label>
<p class="help">O apoio usa o diâmetro do parafuso selecionado, deixa a folga informada e só preenche o afastamento medido. Com afastamento zero, nenhum cilindro é estendido para dentro do osso.</p>
<p class="clinical-note">A superfície ativa pode ser gengiva ou outro STL de referência. Para apoio ósseo, importe/segmente o STL do osso e confira o corte 2D; esta medida nominal não substitui validação clínica, fabricação ou conferência profissional.</p>
<p id="pointCount" class="point-count">Pontos na arcada inferior: 0 (mínimo 2)</p>
<div class="section-rule"></div>
<div class="structure-placement"><div class="inspector-section-head compact"><h3>Posição da estrutura</h3><p>Mova pelos eixos ou use os botões táteis de 0,1 mm.</p></div><button id="movePlate" class="secondary-button full-button" disabled>Mover no modelo 3D</button>
<div class="nudge-grid">
  <div class="nudge-axis"><span>X</span><div class="nudge-row"><button type="button" class="nudge-btn" data-nudge-plate="x:-0.1" aria-label="Mover estrutura X -0,1 mm" disabled>−</button><input id="plateX" data-plate-axis="x" type="number" step=".1" value="0" aria-label="Estrutura X mm" disabled><button type="button" class="nudge-btn" data-nudge-plate="x:0.1" aria-label="Mover estrutura X +0,1 mm" disabled>+</button></div></div>
  <div class="nudge-axis"><span>Y</span><div class="nudge-row"><button type="button" class="nudge-btn" data-nudge-plate="y:-0.1" aria-label="Mover estrutura Y -0,1 mm" disabled>−</button><input id="plateY" data-plate-axis="y" type="number" step=".1" value="0" aria-label="Estrutura Y mm" disabled><button type="button" class="nudge-btn" data-nudge-plate="y:0.1" aria-label="Mover estrutura Y +0,1 mm" disabled>+</button></div></div>
  <div class="nudge-axis"><span>Z</span><div class="nudge-row"><button type="button" class="nudge-btn" data-nudge-plate="z:-0.1" aria-label="Mover estrutura Z -0,1 mm" disabled>−</button><input id="plateZ" data-plate-axis="z" type="number" step=".1" value="0" aria-label="Estrutura Z mm" disabled><button type="button" class="nudge-btn" data-nudge-plate="z:0.1" aria-label="Mover estrutura Z +0,1 mm" disabled>+</button></div></div>
</div>
<button id="resetPlatePosition" class="text-button" disabled>Zerar deslocamento</button></div>
<div class="section-rule"></div>
<div class="inspector-section-head compact"><h3>Revisão e Protocolo</h3><p>Confira mapa de distância, corte 2D e baixe a ficha.</p></div>
<div id="buildGuidance" class="help" role="status" aria-live="polite">A prévia aparece após posicionar pelo menos dois pinos na mesma arcada.</div>
<p id="plateStatus" class="geometry-status" role="status">Nenhuma estrutura gerada.</p>
<p id="surfaceFitStatus" class="geometry-status" role="status">A verificação do encaixe no STL aparece após gerar a prévia.</p>
<p id="meshQualityStatus" class="geometry-status" role="status">A qualidade digital da malha aparece após gerar a prévia.</p>
<p id="gingivaThicknessStatus" class="geometry-status" role="status">Espessura da gengiva: indisponível até existir STL de gengiva, superfície óssea DICOM e alinhamento conferido.</p>
<div class="view-grid review-tools"><button id="exportProtocol" disabled>Ficha cirúrgica</button><button id="exportReport" disabled>Relatório JSON</button><button id="exportReviewPackage" disabled>Pacote de revisão</button></div>
<button id="cancelBuild" class="ghost-button full-button" style="margin-bottom:10px" disabled>Cancelar cálculo</button>
<label class="simple-toggle"><input id="distanceMapToggle" type="checkbox" checked><span>Mapa de contato: vermelho = interseção · âmbar = folga abaixo de 0,12 mm</span></label>
<label class="simple-toggle"><input id="isolatePlate" type="checkbox"><span>Ver somente a estrutura</span></label>
<label class="simple-toggle"><input id="showPins" type="checkbox" checked><span>Mostrar pinos</span></label>
<label class="simple-toggle"><input id="showPinNumbers" type="checkbox" checked><span>Mostrar números dos pinos</span></label>
<details class="advanced-settings"><summary>Resolução da curva</summary><label class="field-row">Discretização (alvo) <select id="meshTolerance"><option value="0.05">0,05 mm</option><option value="0.02" selected>0,02 mm</option><option value="0.01">0,01 mm</option><option value="0.005">0,005 mm</option></select></label><p class="help">É um alvo de amostragem, não a tolerância final da impressão.</p></details>
<p class="clinical-note">O mapa de cores é uma estimativa por pontos e pode não mostrar uma interseção detectada em outra parte da malha. A checagem não constitui validação clínica ou de fabricação.</p>`;
$('#structureView').append(panel);
// Group controls without moving or recreating inputs: listeners and values stay intact.
{
  const names=['structure','structure','curve','fit','position','review'];
  let group=document.createElement('div'),index=0;
  group.className='context-group';group.dataset.context=names[index];
  for(const node of [...panel.childNodes]){
    if(node.nodeType===1&&node.classList.contains('section-rule')){
      if(group.childNodes.length)panel.append(group);
      node.remove();group=document.createElement('div');group.className='context-group';group.dataset.context=names[++index];
    }else group.append(node);
  }
  if(group.childNodes.length)panel.append(group);
  document.querySelectorAll('.left-panel .section-block').forEach((section,i)=>section.dataset.context=['jaw','layers','views','source'][i]);
}
decorateSidebars();
$('#curveSpan').onchange=syncCurveControls;
$('#pickCurvePoint').onclick=()=>{if(!plate){toast('Gere a prévia para selecionar os pontos.');return;}clearCurveMarkers();setTool('select');tool='curvePick';$('#pickCurvePoint').setAttribute('aria-pressed','true');$('#viewportHint').textContent='Clique no primeiro ponto da estrutura';toast('Clique no primeiro ponto da barra.');};
$('#curveBend').oninput=e=>{showCurveValue(Number(e.target.value));applyCurveEdit(Number(e.target.value),{record:false});};
$('#curveBend').onchange=e=>applyCurveEdit(Number(e.target.value));
for(const [id,apply] of [['curveNumber',applyCurveEdit],['curveVertical',applyVerticalCurve]]){
  $('#'+id).oninput=e=>{clearTimeout(curveInputTimer);if(e.target.value==='')return;const value=Number(e.target.value);curveInputTimer=setTimeout(()=>{apply(value,{record:false});syncCurveControls();},400);};
  $('#'+id).onchange=e=>{clearTimeout(curveInputTimer);if(e.target.value!=='')apply(Number(e.target.value));syncCurveControls();};
}
$('#resetCurve').onclick=()=>{
  const span=curveSpans().find(s=>s.key===$('#curveSpan').value);
  if(!span)return;
  const hadRange=Boolean(span.range);
  applyCurveEdit(0);applyVerticalCurve(0);
  delete curveEdits['r:'+span.key];delete curveEdits['r:'+span.reverse];
  delete curveEdits['p:'+span.key];delete curveEdits['p:'+span.reverse];
  clearCurveMarkers();syncCurveControls();checkpoint();
  if(hadRange&&(plate||liveBuildRequested||!$('#cancelBuild').disabled)){if(!$('#cancelBuild').disabled)cancelCalculation('Recalculando a curva…');scheduleLiveBuild();}
};
$('.top-actions').insertAdjacentHTML('afterbegin','<button class="ghost-button history-button icon-button" id="undoBtn" type="button" aria-label="Desfazer última alteração" title="Desfazer última alteração (Ctrl+Z)" disabled><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 14 4 9l5-5M4 9h9a7 7 0 0 1 0 14h-2"/></svg><span class="sr-only">Desfazer</span></button><button class="ghost-button history-button icon-button" id="redoBtn" type="button" aria-label="Refazer alteração" title="Refazer alteração (Ctrl+Shift+Z)" disabled><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 14 5-5-5-5m5 5h-9a7 7 0 0 0 0 14h2"/></svg><span class="sr-only">Refazer</span></button>');
populateScrewPresets();
renderScrewInsertCards();
$('#screwInsertPreset').onchange=e=>{syncScrewInsertCards();if(tool==='screw'){setTool('screw');closeScrewInsertDock();}};
function setWizardStep(step){wizardStep=Number(step)||1;document.querySelectorAll('.wizard-step').forEach(b=>{const current=Number(b.dataset.wizardStep);b.classList.toggle('active',current===wizardStep);b.classList.toggle('complete',current<wizardStep);});document.body.dataset.wizardStep=wizardStep;const guide=[['Confira o exame','Importe o STL ou use a anatomia demonstrativa para começar.'],['Posicione os parafusos','Clique na arcada para inserir e use a lista para confirmar a sequência.'],['Ajuste a barra','Defina largura, espessura e afastamento; a prévia atualiza no mesmo lugar.'],['Revise e exporte','Confira a folga, o mapa de distância e só então baixe o STL de estudo.']][wizardStep-1];if($('#stepGuide')){$('#stepGuide').querySelector('.step-guide-kicker').textContent='Passo '+wizardStep+' de 4';$('#stepGuide').querySelector('strong').textContent=guide[0];$('#stepGuide').querySelector('span:last-child').textContent=guide[1];}if(wizardStep===1){showInspectorTab('structure');setTool('select');fit();toast('Passo 1: Confira o exame.');}else if(wizardStep===2){showInspectorTab('pins');setTool(pins.length?'select':'screw');toast('Passo 2: Posicione os parafusos.');}else if(wizardStep===3){showInspectorTab('structure');setTool('select');$('#plateWidth').scrollIntoView({behavior:'smooth',block:'center'});toast('Passo 3: Ajuste a barra.');}else{showInspectorTab('structure');$('#buildGuidance').scrollIntoView({behavior:'smooth',block:'center'});if(plate)validatePlatePlacement();toast('Passo 4: Revise e exporte.');}}
document.querySelectorAll('.wizard-step').forEach(b=>b.onclick=()=>setWizardStep(b.dataset.wizardStep));
if($('#wizardNext'))$('#wizardNext').onclick=()=>setWizardStep(wizardStep>=4?1:wizardStep+1);
function showInspectorTab(name){const structure=name==='structure';$('#structureView').hidden=!structure;$('#pinsView').hidden=structure;for(const button of document.querySelectorAll('[data-panel-tab]'))button.setAttribute('aria-selected',String(button.dataset.panelTab===name));$('.inspector-scroll').scrollTop=0;}
const sideTargets={source:['left','.model-source'],layers:['left','#upperToggle'],views:['left','#fitBtn'],jaw:['left','#jawOpening'],pins:['right','#quickInsertPin'],structure:['right','#plateWidth'],curve:['right','#curveSpan'],fit:['right','#plateHole'],position:['right','#movePlate'],review:['right','#buildGuidance']};
document.querySelectorAll('[data-side-action]').forEach(button=>button.addEventListener('click',()=>{
  const action=button.dataset.sideAction;
  if(action==='dicom'){$('#openDicomExam').click();return;}
  const [side,selector]=sideTargets[action],workspace=$('.workspace');
  const wasOpen=button.getAttribute('aria-expanded')==='true';
  document.querySelectorAll(`[data-side-action][aria-controls="${button.getAttribute('aria-controls')}"]`).forEach(item=>{item.setAttribute('aria-expanded','false');item.classList.remove('active');});
  workspace.classList.toggle(`${side}-closed`,wasOpen);
  if(wasOpen){requestAnimationFrame(resize);return;}
  button.setAttribute('aria-expanded','true');button.classList.add('active');
  if(side==='right')showInspectorTab(action==='pins'?'pins':'structure');
  const host=side==='left'?$('.left-panel'):$('#structureView');
  host.dataset.activeContext=action;
  const target=$(selector);target?.scrollIntoView({block:'nearest',behavior:'smooth'});
  requestAnimationFrame(resize);
}));
document.querySelectorAll('[data-panel-tab]').forEach(button=>button.onclick=()=>{delete $('#structureView').dataset.activeContext;showInspectorTab(button.dataset.panelTab);});
$('#quickInsertPin').onclick=()=>{showInspectorTab('pins');setTool('screw');};
$('#quickInsertMiniPillar').onclick=()=>{showInspectorTab('pins');setTool('miniPillar');};
$('#mobileSizeJump').onclick=()=>{showInspectorTab('structure');$('#plateWidth').scrollIntoView({behavior:'smooth',block:'center'});$('#plateWidth').focus({preventScroll:true});};
$('#mobileModelJump').onclick=()=>{$('.left-panel').scrollIntoView({behavior:'smooth',block:'start'});$('#jawOpening').focus({preventScroll:true});};
function syncDimensionControls(){for(const [numberId,rangeId] of [['plateWidth','plateWidthRange'],['plateThickness','plateThicknessRange']]){const number=$('#'+numberId),range=$('#'+rangeId),value=Number(number.value);if(Number.isFinite(value)&&number.value!==''&&value>=Number(range.min)&&value<=Number(range.max))range.value=String(value);}const width=Number($('#plateWidth').value),thickness=Number($('#plateThickness').value);$('#profileBar').style.width=Math.max(24,Math.min(54,width*5))+'px';$('#profileBar').style.height=Math.max(8,Math.min(33,thickness*6))+'px';$('#mobileWidthValue').textContent=Number.isFinite(width)?width.toLocaleString('pt-BR')+' mm':'—';$('#mobileThicknessValue').textContent=Number.isFinite(thickness)?thickness.toLocaleString('pt-BR')+' mm':'—';}
function markSizeEdited(){syncDimensionControls();const width=Number($('#plateWidth').value),thickness=Number($('#plateThickness').value),valid=$('#plateWidth').value!==''&&$('#plateThickness').value!==''&&width>=2&&width<=12&&thickness>=.5&&thickness<=6;const hint=$('#sizeHint');hint.classList.add('dirty');hint.textContent=valid?(plate?'Atualizando a estrutura…':'Medidas prontas para a primeira prévia.'):'Confira largura (2–12 mm) e espessura (0,5–6 mm).';if(plate&&valid)scheduleLiveBuild();$('#buildPlate').textContent=plate?'Atualizar prévia':'Gerar prévia';$('#footerState').textContent=valid?(plate?'Atualizando estrutura em tempo real':'Medidas prontas para gerar'):'Corrija as medidas antes de gerar a prévia';$('#footerState').classList.toggle('warning',!valid);}
for(const [numberId,rangeId] of [['plateWidth','plateWidthRange'],['plateThickness','plateThicknessRange']]){const number=$('#'+numberId),range=$('#'+rangeId);number.addEventListener('input',markSizeEdited);range.addEventListener('input',()=>{number.value=range.value;number.dispatchEvent(new Event('input',{bubbles:true}));});}
for(const id of ['plateHole','plateOffset','supportHeight','washerOuter','washerHeight','boneSupportEnabled','boneSupportClearance']){$('#'+id).addEventListener('input',()=>{for(const pin of pins)if(pin.userData.prostheticConnector){syncConnectorPreview(pin);syncScrewPreview(pin);}const control=$('#'+id),valid=control.type==='checkbox'||Number.isFinite(Number(control.value));if(plate&&valid)scheduleLiveBuild();$('#footerState').textContent=plate?'Atualizando a estrutura…':'Parâmetros prontos para gerar';});$('#'+id).addEventListener('blur',()=>checkPlate());}
document.addEventListener('input',event=>{if(event.target?.id==='plateOffset'){const value=Number(event.target.value);if(Number.isFinite(value)&&value<0){event.target.value='0';toast('O afastamento não pode ser negativo.');}}},true);
syncDimensionControls();
$('#movePlate').onclick=()=>setTool(tool==='plateMove'?'select':'plateMove');
$('#resetPlatePosition').onclick=()=>{if(!plate)return;platePlacement.set(0,0,0);setPlateTranslation();syncPlateControls();markPlacementDirty();};
for(const btn of document.querySelectorAll('[data-nudge-plate]')){btn.onclick=()=>{if(!plate)return;const [axis,step]=btn.dataset.nudgePlate.split(':');platePlacement[axis]+=Number(step);setPlateTranslation();syncPlateControls();markPlacementDirty();checkpoint();};}
for(const input of document.querySelectorAll('[data-plate-axis]')){input.oninput=()=>{const value=Number(input.value);if(!plate||input.value===''||!Number.isFinite(value)||Math.abs(value)>=10000)return;platePlacement[input.dataset.plateAxis]=value;setPlateTranslation();markPlacementDirty();};input.onchange=()=>{input.oninput();validatePlatePlacement();};input.onblur=syncPlateControls;}
$('#moveStep').onchange=e=>{const step=Number(e.target.value);transform.setTranslationSnap(step||null);document.querySelectorAll('[data-coordinate],[data-plate-axis]').forEach(el=>el.step=step||'any');};$('#moveStep').dispatchEvent(new Event('change'));
transform.setRotationSnap(THREE.MathUtils.degToRad(.1));
const plateWorkerUrl='./plate-worker.js?v=42';
let worker=new Worker(plateWorkerUrl,{type:'module'}),buildTimer,liveBuildTimer=0,liveBuildRequested=false;
const inputIds=['plateWidth','plateThickness','plateHole','plateOffset','supportHeight','washerOuter','washerHeight','boneSupportEnabled','boneSupportClearance','meshTolerance','plateJaw'];
function structureInput(){const jaw=$('#plateJaw').value,reference=surfaceReferenceByJaw[jaw];return {points:pins.filter(p=>p.userData.jaw===jaw).map(p=>{const position=p.position.toArray(),override=p.userData.normalOverride,raw=override||new THREE.Vector3(0,1,0).applyQuaternion(p.quaternion).toArray(),normal=override?new THREE.Vector3(...override).normalize().toArray():surfaceAlignedPinNormal(position,raw,reference);return {position,normal,role:p.userData.role||'fixation',diameter:Number.isFinite(Number(p.userData.diameter))?Number(p.userData.diameter):undefined,length:Number.isFinite(Number(p.userData.length))?Number(p.userData.length):undefined,prostheticConnector:p.userData.prostheticConnector?{...p.userData.prostheticConnector}:null};}),miniPillars:miniPillars.filter(p=>p.jaw===jaw).map(({id,t,position,normal,height,baseDiameter,topDiameter})=>({id,t,position,normal,height,baseDiameter,topDiameter})),width:Number($('#plateWidth').value),thickness:Number($('#plateThickness').value),hole:Number($('#plateHole').value),offset:Number($('#plateOffset').value),supportHeight:Number($('#supportHeight').value),washerOuter:Number($('#washerOuter').value),washerHeight:Number($('#washerHeight').value),boneSupport:{...DEFAULT_BONE_SUPPORT,enabled:$('#boneSupportEnabled')?.checked!==false,clearanceMm:Number($('#boneSupportClearance')?.value??DEFAULT_BONE_SUPPORT.clearanceMm)},tolerance:Number($('#meshTolerance').value),localReliefMm,surface:reference,surfaceFit:reference?{enabled:true,source:'STL reference surface'}:null};}
function structureParameters(){const {surface,...parameters}=structureInput();return parameters;}
function startBuild({live=false}={}){clearTimeout(liveBuildTimer);if(!unitsConfirmed){guideUnitConfirmation();return false;}const input=structureInput();input.placementMm=platePlacement.toArray();if(input.points.length<2){$('#plateStatus').textContent='A arcada selecionada tem '+input.points.length+' pino(s).';showBuildFailure('Escolha entre 2 e 24 pontos na mesma arcada.');return false;}if(!live)removePlate();if(workerBusy)restartWorker();input.surfaceRevision=surfaceRevision;input.hasSurface=Boolean(input.surface);if(workerSurfaceRevision===surfaceRevision)input.surface=null;else workerSurfaceRevision=surfaceRevision;liveBuildRequested=live;pendingSignature=signature();const id=++buildId;$('#buildPlate').disabled=true;$('#exportStudyPlate').disabled=true;$('#buildPlate').textContent=live?'Atualizando…':'Gerando prévia…';$('#footerState').textContent=live?'Atualizando estrutura em tempo real':'Calculando e verificando a malha';$('#footerState').classList.toggle('warning',false);$('#cancelBuild').disabled=false;$('#plateStatus').textContent=live?'Atualizando a malha com as novas medidas…':'Construindo e verificando a malha…';$('#buildGuidance').textContent=live?'A prévia anterior permanece visível até a nova malha ficar pronta.':'Verificando percurso e tentando ajustes próximos de afastamento…';$('#buildGuidance').className='help';clearTimeout(buildTimer);buildTimer=setTimeout(()=>cancelCalculation('Cálculo excedeu 90 segundos. Simplifique o percurso ou reduza a resolução.'),90000);workerBusy=true;worker.postMessage({id,input});return true;}
const startBuildBase=startBuild;
startBuild=function(options={}){
  if(!unitsConfirmed){guideUnitConfirmation();return false;}
  return startBuildBase(options);
};
function scheduleLiveBuild(){
  if(!plate&&!liveBuildRequested)return;
  clearTimeout(liveBuildTimer);
  $('#exportPlate').disabled=true;
  $('#exportStudyPlate').disabled=true;
  $('#exportReport').disabled=true;
  if($('#exportProtocol'))$('#exportProtocol').disabled=true;
  if($('#exportReviewPackage'))$('#exportReviewPackage').disabled=true;
  $('#buildPlate').textContent='Atualizando…';
  $('#footerState').textContent='Atualizando estrutura em tempo real…';
  $('#footerState').classList.remove('warning');
  liveBuildTimer=setTimeout(()=>startBuild({live:true}),350);
}
function checkGumClearance(vertices,jawName,translation=[0,0,0]){const jaw=jawName==='lower'?lower:upper,gums=surfaces.filter(m=>m.userData.jaw===jawName&&m.name.toLowerCase().includes('gum')),reference=surfaceReferenceByJaw[jawName];scene.updateMatrixWorld(true);const gap=.1,point=new THREE.Vector3(),a=new THREE.Vector3(),b=new THREE.Vector3(),c=new THREE.Vector3(),closest=new THREE.Vector3(),triangle=new THREE.Triangle();let sampled=0,min=Infinity;if(!gums.length&&reference?.count){for(let i=0;i<vertices.length/3;i+=Math.max(1,Math.floor(vertices.length/3/500))){point.set(vertices[i*3]+translation[0],vertices[i*3+1]+translation[1],vertices[i*3+2]+translation[2]);sampled++;for(let j=0;j<reference.count;j++){const dx=point.x-reference.positions[j*3],dy=point.y-reference.positions[j*3+1],dz=point.z-reference.positions[j*3+2];min=Math.min(min,Math.hypot(dx,dy,dz));}if(min<gap)return {verified:false,reason:'Contato com a superfície do STL detectado. Aumente o afastamento ou revise os pinos.',sampledVertices:sampled,minDistanceMm:min};}return {verified:false,reason:'Superfície do STL usada como referência; a folga total ainda não foi comprovada.',sampledVertices:sampled,minDistanceMm:min};}if(!gums.length)return {verified:false,reason:'Modelo sem gengiva separada para verificar.'};for(let i=0;i<vertices.length/3;i+=Math.max(1,Math.floor(vertices.length/3/1200))){point.set(vertices[i*3]+translation[0],vertices[i*3+1]+translation[1],vertices[i*3+2]+translation[2]);sampled++;for(const gum of gums){const attr=gum.geometry.attributes.position,index=gum.geometry.index,matrix=jaw.matrixWorld.clone().invert().multiply(gum.matrixWorld);for(let j=0;j<(index?index.count:attr.count);j+=3){a.fromBufferAttribute(attr,index?index.getX(j):j).applyMatrix4(matrix);b.fromBufferAttribute(attr,index?index.getX(j+1):j+1).applyMatrix4(matrix);c.fromBufferAttribute(attr,index?index.getX(j+2):j+2).applyMatrix4(matrix);if(Math.abs(point.x-a.x)>20&&Math.abs(point.x-b.x)>20&&Math.abs(point.x-c.x)>20)continue;triangle.set(a,b,c).closestPointToPoint(point,closest);const d=closest.distanceTo(point);min=Math.min(min,d);if(d<gap)return {verified:false,reason:'Contato com a gengiva detectado. Mova a estrutura para fora da gengiva.',sampledVertices:sampled,minDistanceMm:d};}}}return {verified:false,reason:'Amostragem sem contato detectado; a folga total ainda não foi comprovada.',sampledVertices:sampled,minDistanceMm:min};}
function signature(){const {surface,...input}=structureInput();return JSON.stringify({jaw:$('#plateJaw').value,input,surfaceRevision,epoch,unitsConfirmed});}
function removeContactMarker(){if(contactMarker){contactMarker.parent?.remove(contactMarker);disposeObject(contactMarker);contactMarker=null;}}
function showContactMarker(jawName,point){removeContactMarker();if(!point)return;const jaw=jawName==='lower'?lower:upper;contactMarker=new THREE.Mesh(new THREE.TorusGeometry(2.2,.24,14,40),new THREE.MeshBasicMaterial({color:0xff5a36,depthTest:false,transparent:true,opacity:.95}));contactMarker.position.set(point[0],point[1],point[2]);contactMarker.renderOrder=19;jaw.add(contactMarker);}
function contactSpanForPoint(point,jawName){const ordered=pins.filter(pin=>pin.userData.jaw===jawName),pin=nearestPinToPoint(point,jawName);if(!pin)return null;const index=ordered.indexOf(pin),candidates=[ordered[index-1],ordered[index+1]].filter(Boolean);if(!candidates.length)return {pin,other:null};const target=new THREE.Vector3(...point);const other=candidates.sort((a,b)=>a.position.distanceToSquared(target)-b.position.distanceToSquared(target))[0];return {pin,other};}
function hideContactTooltip(){const tooltip=$('#contactTooltip');if(tooltip){tooltip.hidden=true;tooltip.replaceChildren();}if(renderer?.domElement&&!renderer.domElement.matches(':hover'))renderer.domElement.style.cursor='';}
function updateContactTooltip(e,kind){const tooltip=$('#contactTooltip');if(!tooltip)return;const point=buildReport?.lastDistanceMap?.worstPoint||buildReport?.surfaceCrossingPoint,span=point?contactSpanForPoint(point,buildReport?.jaw):null;if(!span){hideContactTooltip();return;}const title=document.createElement('strong'),detail=document.createElement('span');const first=span.pin?.userData.number,second=span.other?.userData.number; if(kind==='marker'){title.textContent=`Ponto de maior contato · Pino ${first}`;detail.textContent=second?`A barra está tocando a gengiva aqui. Abra “Curvas da estrutura” e ajuste o trecho entre os pinos ${first} e ${second}, ou corrija a altura do pino.`:'A barra está tocando a gengiva aqui. Confira a altura deste pino para afastá-la da gengiva.';}else{title.textContent=second?`Contato com a gengiva · Pinos ${first} e ${second}`:'Contato com a gengiva';detail.textContent=second?`A barra está entrando na gengiva nesta área. Use “Curvas da estrutura” e aumente o deslocamento vertical desse trecho para levantar o ponto vermelho.`:'A barra está entrando na gengiva nesta área. Use “Curvas da estrutura” para levantar o trecho marcado.';}tooltip.replaceChildren(title,detail);tooltip.hidden=false;const rect=renderer.domElement.getBoundingClientRect(),maxX=Math.max(8,rect.width-tooltip.offsetWidth-8),maxY=Math.max(8,rect.height-tooltip.offsetHeight-8);tooltip.style.left=`${Math.min(maxX,Math.max(8,e.clientX-rect.left+16))}px`;tooltip.style.top=`${Math.min(maxY,Math.max(8,e.clientY-rect.top+16))}px`;}
function removeContactOverlay(){if(contactOverlay){contactOverlay.parent?.remove(contactOverlay);disposeObject(contactOverlay);contactOverlay=null;}}
function updateContactOverlay(mask){
  removeContactOverlay();
  if(!plate||!platePivot||!distanceMapActive||!mask?.some(Boolean))return;
  const source=plate.geometry,position=source.attributes.position,index=source.index;
  const vertices=[];
  const addTriangle=(a,b,c)=>{if(!mask[a]&&!mask[b]&&!mask[c])return;for(const i of [a,b,c])vertices.push(position.getX(i),position.getY(i),position.getZ(i));};
  if(index){for(let i=0;i<index.count;i+=3)addTriangle(index.getX(i),index.getX(i+1),index.getX(i+2));}
  else{for(let i=0;i<position.count;i+=3)addTriangle(i,i+1,i+2);}
  if(!vertices.length)return;
  const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));geometry.computeVertexNormals();
  contactOverlay=new THREE.Mesh(geometry,new THREE.MeshBasicMaterial({color:0xff4f42,transparent:true,opacity:.34*(plate.material.opacity??1),depthWrite:false,side:THREE.DoubleSide}));
  contactOverlay.visible=plate.visible;contactOverlay.position.copy(plate.position);contactOverlay.renderOrder=plate.renderOrder+1;platePivot.add(contactOverlay);
}
function removePlate(){clearTimeout(placementCheckTimer);removeContactMarker();removeContactOverlay();if(platePivot){if(transform.object===platePivot)transform.detach();platePivot.parent?.remove(platePivot);disposeObject(platePivot);plate=null;platePivot=null;}plateBaseAudit=null;buildReport=null;$('#exportPlate').disabled=true;$('#exportStudyPlate').disabled=true;$('#exportReport').disabled=true;if($('#exportProtocol'))$('#exportProtocol').disabled=true;if($('#exportReviewPackage'))$('#exportReviewPackage').disabled=true;if($('#distanceLegend'))$('#distanceLegend').hidden=true;if(['plateMove','miniPillar','miniPillarMove'].includes(tool))setTool('select');syncPlateControls();updateSurfaceFitStatus();renderImportedLayerList();}
function checkPlate(){if(liveBuildRequested)return;if(plate&&signature()!==plateSignature){const pillarsChanged=JSON.stringify(structureInput().miniPillars)!==JSON.stringify(buildReport?.miniPillars?.map(({dimensions})=>dimensions)||[]);$('#plateStatus').textContent=pillarsChanged?'Mini pilares alterados. Gere a estrutura novamente.':'Medidas ou percurso alterados. Gere a prévia novamente.';$('#footerState').textContent='Prévia pendente de geração';$('#footerState').classList.add('warning');$('#buildPlate').textContent='Atualizar prévia';}}
function externalGingivaReference(jaw){
  const candidates=surfaces.filter(mesh=>{
    if(mesh.userData.jaw!==jaw)return false;
    const role=String(mesh.userData.layerRole||'').toLowerCase();
    const name=String(mesh.name||'').toLowerCase();
    return mesh.userData.anatomyType==='gingiva'||role==='gingiva'||/gum|gingiv|gengiva|mucosa/.test(name);
  });
  const mesh=candidates.find(candidate=>candidate.visible!==false)||candidates[0];
  if(!mesh?.geometry?.attributes?.position?.count)return null;
  mesh.updateWorldMatrix(true,false);
  if(!mesh.geometry.attributes.normal)mesh.geometry.computeVertexNormals();
  const position=mesh.geometry.attributes.position,normal=mesh.geometry.attributes.normal;
  const normalMatrix=new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld);
  const stride=Math.max(1,Math.ceil(position.count/6000));
  const positions=[],normals=[],point=new THREE.Vector3(),vector=new THREE.Vector3();
  for(let i=0;i<position.count;i+=stride){
    point.fromBufferAttribute(position,i).applyMatrix4(mesh.matrixWorld);
    vector.fromBufferAttribute(normal,i).applyNormalMatrix(normalMatrix).normalize();
    positions.push(point.x,point.y,point.z);normals.push(vector.x,vector.y,vector.z);
  }
  return {positions:new Float32Array(positions),normals:new Float32Array(normals),source:mesh.name};
}
function updateGingivaThicknessStatus(){
  const element=$('#gingivaThicknessStatus');
  if(!element)return;
  const quick=$('#gingivaThicknessQuickStatus'),quickCard=$('#gingivaThicknessQuickCard');
  const publish=(message,kind='warning')=>{
    element.textContent=message;element.className=`geometry-status ${kind}`;
    if(quick){quick.textContent=message.replace(/^Espessura digital da gengiva\s*·\s*/,'');quickCard?.classList.toggle('is-available',kind!=='warning');quickCard?.classList.toggle('is-warning',kind==='warning');}
  };
  const jaw=$('#plateJaw')?.value||'lower';
  const outer=externalGingivaReference(jaw);
  const refs=window.exoDicomPersistence?.getThicknessReferences?.()||[];
  const usable=refs.filter(ref=>ref.registrationConfirmed&&ref.positions?.length);
  const setUnavailable=(message)=>{publish(`Espessura da gengiva indisponível: ${message}`,'warning');if(buildReport)buildReport.gingivaThickness={status:'unavailable',reason:message,source:'DICOM/SEG'};};
  const reason=thicknessAvailabilityReason({hasOuter:Boolean(outer),hasDicom:Boolean(window.protese3D?.hasDicomLayer?.()),hasReferences:usable.length>0,registrationConfirmed:usable.length>0});
  if(reason){setUnavailable(reason);return;}
  const innerPositions=usable.reduce((all,ref)=>{all.push(...ref.positions);return all;},[]);
  const result=measureGingivaThickness({outerPositions:outer.positions,outerNormals:outer.normals,innerPositions,voxelSpacingMm:usable[0].voxelSpacingMm});
  const segmentLabel=usable.map(ref=>ref.label).filter(Boolean).join(', ')||'superfície óssea derivada do DICOM';
  const sourceLabel=[...new Set(usable.map(ref=>ref.source).filter(Boolean))].join(' + ')||'DICOM/SEG';
  const report={...result,source:sourceLabel,segment:segmentLabel,registrationConfirmed:true,outerSource:outer.source};
  if(buildReport)buildReport.gingivaThickness=report;
  if(result.status==='unavailable'){setUnavailable(result.reason||'não foi possível relacionar as superfícies.');return;}
  const summary=`média ${result.meanMm.toFixed(2)} mm · mediana ${result.medianMm.toFixed(2)} mm · faixa ${result.minMm.toFixed(2)}–${result.maxMm.toFixed(2)} mm · ${result.measuredSamples} pontos`;
  const qualifier=result.status==='review'?' Cobertura parcial ou pontos incertos; revise no corte 2D.':'';
  const method=sourceLabel.includes('DICOM SEG')?'segmentação DICOM SEG':'superfície DICOM derivada pelo limiar de intensidade';
  publish(`Espessura digital da gengiva · ${summary}.${qualifier} Calculada a partir da ${method}; revisão profissional obrigatória.`,result.status==='review'?'review':'review');
}
function updateSurfaceFitStatus(){
  const element=$('#surfaceFitStatus');
  if(!element)return;
  updateGingivaThicknessStatus();
  if(!buildReport){
    element.textContent='A verificação do encaixe no STL aparece após gerar a prévia.';
    element.className='geometry-status';
    if($('#meshQualityStatus')){
      $('#meshQualityStatus').textContent='A qualidade digital da malha aparece após gerar a prévia.';
      $('#meshQualityStatus').className='geometry-status';
    }
    return;
  }
  const summary=summarizeSurfaceFit({
    surfaceFit:buildReport.surfaceFit,
    surfaceClearanceMm:buildReport.surfaceClearanceMm,
    surfaceClearanceWarning:buildReport.surfaceClearanceWarning,
    clearance:buildReport.clearance,
    audit:buildReport.geometry
  });
  buildReport.surfaceFitSummary=summary;
  const clearance=summary.surfaceClearanceMm===null?'folga não calculada':`folga mínima estimada ${summary.surfaceClearanceMm.toFixed(2)} mm`;
  const anchors=summary.anchorCount?`${summary.anchorCount} pinos projetados no STL`:'nenhum pino projetado no STL';
  element.textContent=summary.status==='blocked'
    ? `Verificação STL bloqueada: ${summary.issues.join('; ')}.`
    : `STL: ${anchors}; ${clearance}. Revisão profissional obrigatória; não é validação clínica.`;
  element.className=`geometry-status ${summary.status==='blocked'?'warning':'review'}`;
  const quality=summarizeMeshQuality({audit:buildReport.geometry,surfaceFitSummary:summary,clearance:buildReport.clearance,exportInfo:buildReport.export??(buildReport.exportVerification?{verification:buildReport.exportVerification}:null)});
  buildReport.qualitySummary=quality;
  const qualityElement=$('#meshQualityStatus');
  if(qualityElement){
    const passed=quality.checks.filter(check=>check.status==='pass').length;
    qualityElement.textContent=`${quality.label} · ${passed}/${quality.checks.length} verificações objetivas concluídas.`;
    qualityElement.className=`geometry-status ${quality.status==='blocked'?'warning':quality.status==='pending'?'review':'review'}`;
  }
}
function setPlateTranslation(){if(platePivot)platePivot.position.copy(plateGeometryCenter).add(platePlacement);}
function syncPlateControls(){for(const axis of ['x','y','z']){const input=$('#plate'+axis.toUpperCase());if(!input)continue;input.disabled=!plate;input.value=platePlacement[axis].toFixed(3);}for(const btn of document.querySelectorAll('[data-nudge-plate]'))btn.disabled=!plate;const move=$('#movePlate'),reset=$('#resetPlatePosition');if(move){move.disabled=!plate;move.classList.toggle('active',tool==='plateMove'&&Boolean(plate));}if(reset)reset.disabled=!plate;updateSurfaceFitStatus();}
function applyPlateDistanceMap(){if(!plate||!buildReport)return;const ref=surfaceReferenceByJaw[buildReport.jaw],active=Boolean(ref?.count),cached=plate.userData.distanceMap,cachePosition=plate.userData.distanceMapPlacement;let dm=null;if(active&&cached&&cachePosition?.every((value,i)=>Math.abs(value-platePlacement.toArray()[i])<1e-9)){dm=cached;buildReport.lastDistanceMap=dm;}else if(active){const jawPins=pins.filter(p=>p.userData.jaw===buildReport.jaw).map(p=>({position:p.position.toArray(),normal:effectivePinNormal(p,ref).toArray()}));const aligned=alignSurfaceNormalsToPins(ref,jawPins);dm=computeVertexDistanceMap(plate.geometry.attributes.position.array,aligned,platePlacement.toArray(),plate.geometry.attributes.normal?.array);buildReport.lastDistanceMap={minDistanceMm:dm.minDistanceMm,worstPoint:dm.worstPoint,counts:dm.counts,contactMask:dm.contactMask};plate.userData.distanceMap=dm;plate.userData.distanceContactMask=dm.contactMask;plate.userData.distanceMapPlacement=[...platePlacement];}plate.geometry.deleteAttribute('color');plate.material.vertexColors=false;plate.material.color.setHex(0x59636d);plate.material.needsUpdate=true;updateContactOverlay(dm?.contactMask||plate.userData.distanceContactMask);if($('#distanceLegend'))$('#distanceLegend').hidden=!(distanceMapActive&&active);}
function setDistanceMap(enabled){distanceMapActive=Boolean(enabled);if($('#distanceMapToggle'))$('#distanceMapToggle').checked=distanceMapActive;if($('#pillDistanceMap')){$('#pillDistanceMap').classList.toggle('active',distanceMapActive);$('#pillDistanceMap').setAttribute('aria-pressed',String(distanceMapActive));}applyPlateDistanceMap();}
if($('#distanceMapToggle'))$('#distanceMapToggle').onchange=e=>setDistanceMap(e.target.checked);
if($('#pillDistanceMap'))$('#pillDistanceMap').onclick=()=>setDistanceMap(!distanceMapActive);
function markPlacementDirty(){if(!plate)return;clearTimeout(placementCheckTimer);if(buildReport)delete buildReport.export;$('#exportPlate').disabled=true;$('#exportStudyPlate').disabled=true;$('#exportReport').disabled=true;if($('#exportProtocol'))$('#exportProtocol').disabled=true;if($('#exportReviewPackage'))$('#exportReviewPackage').disabled=true;$('#plateStatus').textContent=transform.dragging?'Posição alterada. Solte os eixos para verificar o contato.':'Posição alterada. Verificando contato com a gengiva…';if(!transform.dragging)placementCheckTimer=setTimeout(validatePlatePlacement,250);}
function nearestPinToPoint(point,jawName){const list=pins.filter(p=>p.userData.jaw===jawName);if(!point||!list.length)return null;const target=new THREE.Vector3(...point);let best=list[0],dist=Infinity;for(const p of list){const d=p.position.distanceToSquared(target);if(d<dist){dist=d;best=p;}}return best;}
function adaptStructureRelief(){
  if(!buildReport)return;
  const point=buildReport.surfaceCrossingPoint??buildReport.lastDistanceMap?.worstPoint;
  const ordered=pins.filter(p=>p.userData.jaw===buildReport.jaw);
  if(point){
    const target=new THREE.Vector3(...point);
    const washerRadius=(Number($('#washerOuter').value)||0)/2+.15;
    const nearby=ordered.find(p=>p.position.distanceTo(target)<washerRadius);
    if(nearby){toast(`O contato está junto à arruela do pino ${nearby.userData.number}. O alívio automático não modifica essa região; ajuste o pino ou a curva e confira novamente.`);return;}
  }
  if(point&&ordered.length>1){
    const target=new THREE.Vector3(...point);let nearest=0,best=Infinity;
    for(let i=0;i<ordered.length-1;i++){
      const midpoint=ordered[i].position.clone().add(ordered[i+1].position).multiplyScalar(.5),d=midpoint.distanceToSquared(target);
      if(d<best){best=d;nearest=i;}
    }
    localReliefSpan=nearest;
  }
  const next=Math.min(1.5,Number((localReliefMm+.25).toFixed(2)));
  if(next===localReliefMm){toast('Vão local no limite estrutural (1,50 mm). Ajuste a espessura ou o pino marcado.');return;}
  localReliefMm=next;
  toast(`Ajustando somente o trecho ${localReliefSpan===null?'crítico':localReliefSpan+1} (+${localReliefMm.toFixed(2).replace('.',',')} mm), sem alterar a altura do restante…`);
  startBuild();
}
function renderClashGuidance(box,note,surfaceRisk,clearance){const dm=buildReport?.lastDistanceMap;const worstMm=Math.min(buildReport?.surfaceClearanceMm??Infinity,dm?.minDistanceMm??Infinity,clearance?.minDistanceMm??Infinity);const contactPin=nearestPinToPoint(dm?.worstPoint,buildReport.jaw);const atReliefCap=localReliefMm>=1.5;if(dm?.worstPoint)showContactMarker(buildReport.jaw,dm.worstPoint);else removeContactMarker();box.replaceChildren();const title=document.createElement('strong');title.textContent=contactPin?`Contato próximo ao Pino ${contactPin.userData.number}`:'Contato localizado na face interna';const detail=document.createElement('p');const gapText=Number.isFinite(worstMm)?` (folga mínima estimada: ${worstMm.toFixed(2).replace('.',',')} mm)`:'';detail.textContent=note+(atReliefCap?`O vão estrutural já atingiu 1,50 mm${gapText}. Mantenha a barra rente à gengiva e aumente a espessura ou ajuste a posição do pino marcado.`:surfaceRisk?`A imperfeição da gengiva invade a face interna da barra${gapText}. O ponto crítico foi marcado em laranja no 3D.`:`Contato pontual com a gengiva detectado${gapText}. O ponto crítico foi marcado em laranja no 3D.`);const next=document.createElement('span');next.className='guide-next';next.textContent='Corrigir na estrutura (sem desencostar os pinos)';const actions=document.createElement('div');actions.className='guide-actions';if(!atReliefCap){const autoBtn=document.createElement('button');autoBtn.type='button';autoBtn.className='guide-auto';autoBtn.textContent='Adaptar vão na estrutura (+0,25 mm)';autoBtn.onclick=()=>adaptStructureRelief();actions.append(autoBtn);}if(contactPin){const pinBtn=document.createElement('button');pinBtn.type='button';pinBtn.textContent=`Ir ao Pino ${contactPin.userData.number} (ajustar no rebordo)`;pinBtn.onclick=()=>{showInspectorTab('pins');selectPin(contactPin);setTool('move');$('#heightInput').scrollIntoView({behavior:'smooth',block:'center'});$('#heightInput').classList.add('guide-focus');setTimeout(()=>$('#heightInput').classList.remove('guide-focus'),2400);};actions.append(pinBtn);}const thickBtn=document.createElement('button');thickBtn.type='button';thickBtn.textContent='Ajustar espessura da barra';thickBtn.onclick=()=>guideTo('thickness');actions.append(thickBtn);box.append(title,detail,next,actions);}
function validatePlatePlacement(note=''){clearTimeout(placementCheckTimer);if(!plate||!buildReport||transform.dragging)return;const translation=platePlacement.toArray(),cachedMin=buildReport.surfaceClearanceMm,cachedPlacement=plate.userData.surfaceClearancePlacement,cachedClearance=Number.isFinite(cachedMin)&&cachedPlacement?.every((value,i)=>Math.abs(value-translation[i])<1e-9),clearance=cachedClearance?{verified:false,reason:cachedMin<.1?'Contato com a superfície de referência detectado.':'Amostragem sem contato detectado; folga mínima calculada no worker.',sampledVertices:400,minDistanceMm:cachedMin}:checkGumClearance(plate.geometry.attributes.position.array,buildReport.jaw,translation);applyPlateDistanceMap();const dm=buildReport.lastDistanceMap,surfaceRisk=Boolean(buildReport.surfaceClearanceWarning)||(Number.isFinite(buildReport.surfaceClearanceMm)&&buildReport.surfaceClearanceMm<.1)||(Number.isFinite(dm?.minDistanceMm)&&dm.minDistanceMm<.1),clash=clearance.reason.startsWith('Contato')||surfaceRisk;if(!clash)removeContactMarker();buildReport.clearance=clearance;buildReport.placementMm=translation;buildReport.geometry.boundsMm=shiftedBounds(plateBaseAudit.boundsMm,translation);const size=buildReport.geometry.boundsMm.size.map(n=>n.toFixed(3)).join(' × '),surfaceNote=buildReport.approximation?.surfaceFit?' Superfície do STL acompanhada; arruelas concêntricas aplicadas.':'';const signedNote=Number.isFinite(buildReport.surfaceClearanceMm)?` Folga mínima estimada na malha: ${buildReport.surfaceClearanceMm.toFixed(2)} mm.`:'';const riskNote=surfaceRisk&&!clearance.reason.startsWith('Contato')?' Ajuste o afastamento antes de exportar.':'';$('#plateStatus').textContent=(clash?'Prévia com interferência · ':'Malha fechada · ')+buildReport.geometry.triangles.toLocaleString('pt-BR')+' faces · '+size+' mm. '+clearance.reason+surfaceNote+signedNote+riskNote+' STL de estudo; não validado para fabricação.';$('#exportPlate').disabled=clash||!gumsAvailable();$('#exportReport').disabled=false;if($('#exportProtocol'))$('#exportProtocol').disabled=false;const box=$('#buildGuidance');box.setAttribute('role',clash?'alert':'status');box.className='help '+(clash?'issue':'ready');if(clash)renderClashGuidance(box,note,surfaceRisk,clearance);else box.textContent=note+'Folga sem contato detectado na amostragem. Confira o mapa de cores e o corte 2D antes de exportar.';$('#footerState').textContent=clash?'Folga não liberada · corrija o contato':'Prévia liberada · confira o corte 2D e exporte';$('#footerState').classList.toggle('warning',clash);$('#buildPlate').textContent='Atualizar prévia';$('#sizeHint').textContent='Medidas aplicadas na prévia atual.';$('#sizeHint').classList.remove('dirty');syncPlateControls();}
function layers(){const isolate=$('#isolatePlate').checked;for(const m of surfaces){const imported=m.userData.layerId!==undefined;m.visible=!isolate&&(imported?m.userData.layerVisible!==false:(!['mandible','right-maxilla','left-maxilla'].includes(m.name)||$('#bonesToggle').checked));}for(const p of pins){p.visible=!isolate&&$('#showPins').checked;const numberLabel=p.children.find(child=>child.userData?.pinNumberLabel);if(numberLabel)numberLabel.visible=!isolate&&$('#showPins').checked&&$('#showPinNumbers').checked;}for(const [group,jaw] of [[upperToothLabels,upper],[lowerToothLabels,lower]])group.visible=!isolate&&$('#showToothNames').checked&&jaw.visible;transform.visible=!isolate&&Boolean(transform.object);if(isolate)transform.detach();}
$('#isolatePlate').onchange=()=>{if($('#isolatePlate').checked&&tool==='plateMove')setTool('select');layers();fit();};$('#showPins').onchange=layers;$('#showPinNumbers').onchange=layers;$('#showToothNames').onchange=layers;$('#bonesToggle').onchange=layers;
$('#pointRole').onchange=e=>{if(selected){selected.userData.role=e.target.value;if(selected.userData.prostheticConnector)pinGeometry(selected);checkPlate();scheduleLiveBuild();checkpoint();}};
$('#plateJaw').onchange=()=>{updatePointCount();syncCurveControls();checkPlate();scheduleLiveBuild();updateGingivaThicknessStatus();};
function reorder(delta){if(!selected)return;const relevant=pins.filter(p=>p.userData.jaw===selected.userData.jaw),i=relevant.indexOf(selected),other=relevant[i+delta];if(!other)return;const a=pins.indexOf(selected),b=pins.indexOf(other);[pins[a],pins[b]]=[pins[b],pins[a]];refreshList();checkPlate();scheduleLiveBuild();checkpoint();}
$('#earlierPoint').onclick=()=>reorder(-1);$('#laterPoint').onclick=()=>reorder(1);
let pendingSignature='';
function effectivePinNormal(pin,reference){if(pin.userData.normalOverride)return new THREE.Vector3(...pin.userData.normalOverride).normalize();const raw=new THREE.Vector3(0,1,0).applyQuaternion(pin.quaternion).normalize().toArray();return new THREE.Vector3(...surfaceAlignedPinNormal(pin.position.toArray(),raw,reference)).normalize();}
function autoCorrectOrientation(){
 const jaw=$('#plateJaw').value, relevant=pins.filter(p=>p.userData.jaw===jaw), reference=surfaceReferenceByJaw[jaw], corrected=[];
 if(relevant.length<2){toast('Adicione pelo menos dois parafusos na mesma arcada antes de corrigir.');return;}
 let previous=effectivePinNormal(relevant[0],reference);
 for(let i=1;i<relevant.length;i++){
  const pin=relevant[i], current=effectivePinNormal(pin,reference);
  if(current.dot(previous)<-.5){
   const raw=new THREE.Vector3(0,1,0).applyQuaternion(pin.quaternion).normalize();
   pin.quaternion.premultiply(new THREE.Quaternion().setFromUnitVectors(raw,previous));
   pin.userData.normalOverride=previous.toArray();
   syncPinBase(pin); corrected.push(pin); previous=effectivePinNormal(pin,reference);
  } else previous=current;
 }
 if(!corrected.length){toast('Nenhuma orientação oposta foi encontrada. Se o erro continuar, use “Revisar ordem dos pinos”.');return;}
 refreshList();selectPin(corrected[0]);setTool('select');checkPlate();checkpoint();
 toast(`${corrected.length} orientação${corrected.length===1?'':'ões'} corrigida${corrected.length===1?'':'s'}. Gerando a prévia novamente…`);
 startBuild();
}
function guideTo(target){const jaw=$('#plateJaw').value;if(target==='autoOrientation'){autoCorrectOrientation();return;}if(target==='pins'||target==='orientation'){showInspectorTab('pins');const pin=selected?.userData.jaw===jaw?selected:pins.find(p=>p.userData.jaw===jaw);if(pin){setTool(target==='orientation'?'rotate':'select');selectPin(pin);}const control=target==='orientation'?$('#rotx'):(pin?$('#earlierPoint'):$('#quickInsertPin'));control.scrollIntoView({behavior:'smooth',block:'center'});control.focus?.({preventScroll:true});control.classList.add('guide-focus');setTimeout(()=>control.classList.remove('guide-focus'),2400);return;}showInspectorTab('structure');const control=target==='width'?$('#plateWidth'):target==='thickness'?$('#plateThickness'):target==='hole'?$('#plateHole'):$('#plateOffset');control.scrollIntoView({behavior:'smooth',block:'center'});control.focus({preventScroll:true});control.select();control.classList.add('guide-focus');setTimeout(()=>control.classList.remove('guide-focus'),2400);}
function showBuildFailure(error,attempts=[]){showInspectorTab('structure');const guidance=buildFailureGuidance(error,attempts),box=$('#buildGuidance');box.replaceChildren();box.className='help issue';box.setAttribute('role','alert');const title=document.createElement('strong');title.textContent=guidance.title;const detail=document.createElement('p');detail.textContent=guidance.detail;box.append(title,detail);if(guidance.why||error){const why=document.createElement('p');why.className='guide-why';why.textContent=guidance.why?'Por que aconteceu: '+guidance.why:'Motivo técnico: '+error;box.append(why);}if(guidance.steps?.length){const steps=document.createElement('ol');steps.className='guide-steps';for(const step of guidance.steps){const item=document.createElement('li');item.textContent=step;steps.append(item);}box.append(steps);}const next=document.createElement('span');next.className='guide-next';next.textContent='Próximo passo';const actions=document.createElement('div');actions.className='guide-actions';for(const [label,target] of guidance.actions){const button=document.createElement('button');button.type='button';button.textContent=label;if(target==='autoOrientation')button.className='guide-auto';button.onclick=()=>guideTo(target);actions.append(button);}box.append(next,actions);$('#footerState').textContent='Prévia não gerada · '+guidance.title;$('#footerState').classList.add('warning');$('#buildPlate').textContent='Tentar novamente';box.scrollIntoView({behavior:'smooth',block:'nearest'});}
const guideToBase=guideTo;
guideTo=function(target){
  const action=target==='pins'||target==='orientation'?'pins':target==='hole'||target==='offset'?'fit':'structure';
  if(target!=='autoOrientation'){
    $('.workspace').classList.remove('right-closed');
    $('#structureView').dataset.activeContext=action;
    const selectedButton=$(`[data-side-action="${action}"]`);
    document.querySelectorAll('[aria-controls="planningPanel"][data-side-action]').forEach(button=>{const active=button===selectedButton;button.classList.toggle('active',active);button.setAttribute('aria-expanded',String(active));});
    requestAnimationFrame(resize);
  }
  guideToBase(target);
};
const showBuildFailureBase=showBuildFailure;
showBuildFailure=function(error,attempts=[]){
  const workspace=$('.workspace'),review=$('[data-side-action="review"]');
  workspace.classList.remove('right-closed');
  document.querySelectorAll('[aria-controls="planningPanel"][data-side-action]').forEach(button=>{const active=button===review;button.classList.toggle('active',active);button.setAttribute('aria-expanded',String(active));});
  $('#structureView').dataset.activeContext='review';
  showBuildFailureBase(error,attempts);
  requestAnimationFrame(resize);
};
$('#buildPlate').onclick=()=>startBuild();
const quickBuild=$('#quickBuildPlate');
const quickStructureControls=$('#quickStructureControls');
const quickPlateJaw=$('#quickPlateJaw');
function syncJawControls(){
  const main=$('#plateJaw');
  if(!main||!quickPlateJaw)return;
  quickPlateJaw.value=main.value;
  if(quickStructureControls)quickStructureControls.hidden=false;
}
quickPlateJaw?.addEventListener('change',()=>{
  const main=$('#plateJaw');
  if(!main)return;
  main.value=quickPlateJaw.value;
  main.dispatchEvent(new Event('change',{bubbles:true}));
  toast(`Arcada selecionada: ${quickPlateJaw.value==='upper'?'superior':'inferior'}.`);
});
function syncQuickBuild(){
  const counts={upper:pins.filter(p=>p.userData.jaw==='upper').length,lower:pins.filter(p=>p.userData.jaw==='lower').length};
  const eligible=counts.upper>=2||counts.lower>=2;
  quickBuild.hidden=!eligible;
  quickBuild.disabled=$('#buildPlate').disabled||!unitsConfirmed;
  quickBuild.textContent=$('#buildPlate').disabled?'Calculando prévia…':plate?'Atualizar prévia da estrutura':miniPillars.length?'Gerar estrutura com mini pilares':'Gerar prévia da estrutura';
  quickBuild.title=!unitsConfirmed?'Confirme as coordenadas em milímetros no painel de modelo.':'';
  syncJawControls();
}
quickBuild.onclick=()=>{
  const current=$('#plateJaw').value,other=current==='upper'?'lower':'upper';
  if(pins.filter(p=>p.userData.jaw===current).length<2&&pins.filter(p=>p.userData.jaw===other).length>=2){
    $('#plateJaw').value=other;updatePointCount();
    toast(`Gerando para a arcada ${other==='upper'?'superior':'inferior'}.`);
  }
  const review=$('[data-side-action="review"]');
  if(window.matchMedia('(min-width: 851px)').matches&&review?.getAttribute('aria-expanded')!=='true')review?.click();
  startBuild();syncQuickBuild();
};
function receiveBuild({data}){if(data.id!==buildId)return;workerBusy=false;clearTimeout(buildTimer);const wasLive=liveBuildRequested;liveBuildRequested=false;$('#buildPlate').disabled=false;$('#cancelBuild').disabled=true;if(data.error){if(wasLive)removePlate();$('#plateStatus').textContent='Motivo técnico: '+data.error;showBuildFailure(data.error,data.attempts);return;}if(signature()!==pendingSignature){$('#plateStatus').textContent='Os pontos mudaram durante o cálculo. Gere novamente.';$('#buildPlate').textContent='Atualizar prévia';$('#footerState').textContent='Pinos alterados · atualize a prévia';$('#footerState').classList.add('warning');return;}const originalOffset=Number($('#plateOffset').value);if(data.result.appliedOffset!==originalOffset){$('#plateOffset').value=data.result.appliedOffset;checkpoint();}pendingSignature=signature();if(platePivot){if(transform.object===platePivot)transform.detach();platePivot.parent?.remove(platePivot);disposeObject(platePivot);plate=null;platePivot=null;}const g=new THREE.BufferGeometry(),renderVertices=data.result.renderVertices??data.result.vertices,renderIndices=data.result.renderIndices??data.result.indices;g.setAttribute('position',new THREE.BufferAttribute(renderVertices,3));if(renderIndices)g.setIndex(new THREE.BufferAttribute(renderIndices,1));if(data.result.renderNormals)g.setAttribute('normal',new THREE.BufferAttribute(data.result.renderNormals,3));else g.computeVertexNormals();g.computeBoundingBox();g.boundingBox.getCenter(plateGeometryCenter);plate=new THREE.Mesh(g,new THREE.MeshPhysicalMaterial({color:0xc5ceda,roughness:.19,metalness:.88,envMap:metalEnvironment,envMapIntensity:1.5,clearcoat:.2,clearcoatRoughness:.17,side:THREE.DoubleSide}));plate.position.copy(plateGeometryCenter).negate();platePivot=new THREE.Group();setPlateTranslation();platePivot.add(plate);($('#plateJaw').value==='lower'?lower:upper).add(platePivot);plateSignature=pendingSignature;plateVolume=data.result.volume;plateBaseAudit=data.result.audit;
 buildReport={schemaVersion:1,generatedAt:new Date().toISOString(),units:'mm',frame:'Referencial local da arcada, com abertura visual removida',jaw:$('#plateJaw').value,parameters:structureParameters(),placementMm:platePlacement.toArray(),geometry:{...data.result.audit,boundsMm:shiftedBounds(data.result.audit.boundsMm,platePlacement.toArray())},clearance:null,lastDistanceMap:data.result.distanceMap?{minDistanceMm:data.result.distanceMap.minDistanceMm,worstPoint:data.result.distanceMap.worstPoint,counts:data.result.distanceMap.counts,contactMask:data.result.distanceMap.contactMask}:null,surfaceClearanceMm:data.result.surfaceClearanceMm??null,surfaceClearanceWarning:Boolean(data.result.surfaceClearanceWarning),surfaceCrossingPoint:data.result.surfaceCrossingPoint??null,surfaceFit:data.result.surfaceFit??null,boneSupport:data.result.approximation?.boneSupport??null,boneSupportSeats:data.result.boneSupportSeats??[],approximation:data.result.approximation,components:data.result.components,validationWarnings:data.result.validationWarnings??[],manufacturing:{printer:null,material:null,requiredToleranceMm:null,validated:false},limitations:['Encaixe anatômico e colisões não verificados por análise volumétrica integral','Espessura mínima global e resistência não verificadas','A superfície STL é uma referência geométrica; não confirma osso ou gengiva sem segmentação validada','O apoio cilíndrico acompanha a superfície geométrica ativa; confirme que ela é osso segmentado antes de usar essa função','Fixador do mini pilar com geometria paramétrica de fundo fechado; medidas e compatibilidade de fabricante não verificadas','Sem validação clínica ou de fabricação']};
 buildReport.miniPillars=(data.result.miniPillarSeats||[]).map(seat=>({...seat,dimensions:structureInput().miniPillars.find(p=>p.id===seat.id)||null,provisional:true}));
 for(const seat of data.result.miniPillarSeats||[]){const pillar=miniPillars.find(item=>item.id===seat.id&&item.jaw===buildReport.jaw);if(pillar){pillar.previewPosition=seat.position;pillar.previewNormal=seat.normal;}}
 refreshMiniPillarMarkers();refreshMiniPillarList();
 updateSurfaceFitStatus();
 plate.userData.distanceMap=buildReport.lastDistanceMap;plate.userData.distanceContactMask=data.result.distanceMap?.contactMask??null;plate.userData.distanceMapPlacement=data.result.distanceMap?.placement??platePlacement.toArray();plate.userData.surfaceClearancePlacement=platePlacement.toArray();
 buildReport.construction=data.result.construction??null;
 plate.name='generated-structure';plate.userData.layerRole='structure';plate.userData.layerVisible=true;plate.userData.layerOpacity=.95;
 plate.userData.fitMesh={vertices:data.result.vertices,indices:data.result.indices,
  placement:[0,0,0],crossing:data.result.surfaceCrossingPoint};
 plate.userData.curveSamples=data.result.curveSamples??[];updateCurveAdjustmentMarkers();
 plate.userData.screwSeats=new Map();
 const orderedPins=pins.filter(pin=>pin.userData.jaw===buildReport.jaw);
 data.result.screwSeats?.forEach(({position,normal,boneSupport},i)=>{
   const pin=orderedPins[i];
   if(!pin)return;
   plate.userData.screwSeats.set(pin.userData.number,{
     jaw:buildReport.jaw,anchor:pin.position.clone(),
     center:new THREE.Vector3(...position),axis:new THREE.Vector3(...normal),boneSupport:boneSupport||null
   });
 });
 const warningText=buildReport.validationWarnings.length?`Aviso técnico do mini pilar: ${buildReport.validationWarnings.join(' ')} A prévia foi gerada para revisão. `:'';
 const supportText=buildReport.boneSupport?.count?`Apoios cilíndricos: ${buildReport.boneSupport.count} · folga nominal ${buildReport.boneSupport.clearanceMm.toFixed(2)} mm. Confira o corte 2D e a referência óssea. `:buildReport.parameters.boneSupport?.enabled?(buildReport.surfaceFit?.enabled?'Apoio cilíndrico habilitado, mas o afastamento medido não gerou altura positiva. ':'Apoio cilíndrico habilitado, mas não há superfície de referência para acompanhar. '):'';
 validatePlatePlacement((data.result.appliedOffset!==originalOffset?'Afastamento ajustado automaticamente para '+data.result.appliedOffset.toFixed(1)+' mm. ':'')+supportText+warningText);applyClippingPlanes();layers();renderImportedLayerList();}
function gumsAvailable(){const jaw=$('#plateJaw').value;return surfaces.some(m=>m.userData.jaw===jaw&&m.name.toLowerCase().includes('gum'))||Boolean(surfaceReferenceByJaw[jaw]?.count);}
function workerError(){clearTimeout(buildTimer);liveBuildRequested=false;$('#buildPlate').disabled=false;$('#buildPlate').textContent='Tentar novamente';$('#cancelBuild').disabled=true;$('#plateStatus').textContent='Falha no motor geométrico. Tente gerar novamente.';$('#footerState').textContent='Falha no cálculo · tente novamente';$('#footerState').classList.add('warning');restartWorker();}
let workerRevision=0,workerBusy=false,workerSurfaceRevision=-1;
function restartWorker(){worker.terminate();worker=new Worker(`${plateWorkerUrl}&rev=${Date.now()}-${++workerRevision}`,{type:'module'});worker.onmessage=receiveBuild;worker.onerror=workerError;workerBusy=false;workerSurfaceRevision=-1;}
function cancelCalculation(message='Cálculo cancelado.'){buildId++;clearTimeout(buildTimer);clearTimeout(liveBuildTimer);liveBuildRequested=false;if(workerBusy)restartWorker();$('#buildPlate').disabled=false;$('#buildPlate').textContent='Tentar novamente';$('#cancelBuild').disabled=true;$('#plateStatus').textContent=message;$('#footerState').textContent=message;$('#footerState').classList.add('warning');}
worker.onmessage=receiveBuild;worker.onerror=workerError;$('#cancelBuild').onclick=()=>cancelCalculation();
function download(data,name,type){const url=URL.createObjectURL(new Blob([data],{type}));const link=document.createElement('a');link.href=url;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(url),2000);}
function inputProvenanceEntries(){const entries=[...(window.protese3D?.getCaseFiles?.()||[])];const dicom=window.exoDicomPersistence?.getArchiveFile?.();if(dicom)entries.unshift({kind:'dicom',file:dicom});return entries;}
async function attachReproducibility(report){const provenance=await createInputProvenance(inputProvenanceEntries());report.inputProvenance=provenance;report.reproducibility=buildReproducibilityRecord({report,inputProvenance:provenance});}
async function exportPlateStl({study=false}={}){checkPlate();if(!plate||!unitsConfirmed||!buildReport){toast('Gere a prévia da estrutura antes de baixar.');return;}if(signature()!==plateSignature){toast('Os mini pilares ou a barra mudaram. Gere a estrutura novamente antes de exportar.');return;}const validated=Boolean(buildReport.clearance?.verified&&!buildReport.clearance?.warning);if(!validated){const reason=buildReport.clearance?.reason||'verificação anatômica incompleta';const confirmed=window.confirm(`A estrutura foi gerada, mas há um alerta (${reason}). O arquivo será marcado como STL de estudo e não deve ser enviado para fabricação sem revisão e conferência profissional. Deseja baixar mesmo assim?`);if(!confirmed)return;}const report=buildReport,stamp=placementStamp(plateSignature,platePlacement.toArray());await attachReproducibility(report);const mesh=new THREE.Mesh(plate.geometry);mesh.position.copy(platePlacement);mesh.updateMatrixWorld(true);const data=new STLExporter().parse(mesh,{binary:true});const buffer=data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength);const verification=verifyExportedStl(buffer,{expectedTriangles:report.geometry?.triangles});report.exportVerification=verification;if(!verification.valid){updateSurfaceFitStatus();toast('Exportação bloqueada: o STL final não passou na verificação independente.');return;}const digest=await crypto.subtle.digest('SHA-256',buffer);if(!plate||placementStamp(signature(),platePlacement.toArray())!==stamp){toast('A peça mudou. Gere novamente antes de exportar.');return;}const suffix=validated?'validado':'estudo-nao-validado';const name=`estrutura-${suffix}-${report.jaw}-mm.stl`;report.export={file:name,sha256:Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join(''),bytes:buffer.byteLength,validated,verification};delete report.exportVerification;updateSurfaceFitStatus();download(buffer,name,'model/stl');toast(validated?'STL exportado após verificação.':'STL de estudo exportado com aviso.');}
function surgicalProtocolForReport(report){const jawPins=pins.filter(p=>p.userData.jaw===report.jaw).map(p=>({number:p.userData.number,diameter:p.userData.diameter||2.4,length:p.userData.length,heightOffset:p.userData.heightOffset||0,role:p.userData.role||'fixation'}));return buildSurgicalProtocolHtml({caseName:$('#caseName').textContent,jaw:report.jaw,generatedAt:report.generatedAt,parameters:report.parameters,pins:jawPins,clearance:report.clearance,exportInfo:report.export||null});}
async function exportReviewPackage(){
  checkPlate();
  if(!plate||!unitsConfirmed||!buildReport){toast('Gere a prévia da estrutura antes de exportar o pacote.');return;}
  delete buildReport.export;
  await exportPlateStl({study:true});
  if(!buildReport?.export)return;
  updateSurfaceFitStatus();
  const report=buildReport,jaw=report.jaw;
  download(JSON.stringify(report,null,2),`relatorio-geometrico-${jaw}.json`,'application/json');
  download(surgicalProtocolForReport(report),`ficha-cirurgica-${jaw}.html`,'text/html;charset=utf-8');
  const manifest=createReviewExportManifest({report,stlFile:report.export.file,stlSha256:report.export.sha256,stlBytes:report.export.bytes});
  download(JSON.stringify(manifest,null,2),manifest.files.manifest,'application/json');
  toast(manifest.validated?'Pacote de revisão exportado após verificação.':'Pacote de revisão exportado como estudo; confira antes de fabricar.');
}
$('#exportPlate').onclick=()=>exportPlateStl();
$('#exportStudyPlate').onclick=()=>exportPlateStl({study:true});
$('#exportReport').onclick=()=>{checkPlate();if(buildReport)download(JSON.stringify(buildReport,null,2),'relatorio-geometrico-'+buildReport.jaw+'.json','application/json');};
if($('#exportProtocol'))$('#exportProtocol').onclick=()=>{checkPlate();if(!buildReport)return;const html=surgicalProtocolForReport(buildReport),url=URL.createObjectURL(new Blob([html],{type:'text/html;charset=utf-8'})),win=window.open(url,'_blank','noopener');if(!win)download(html,'ficha-cirurgica-'+buildReport.jaw+'.html','text/html;charset=utf-8');else setTimeout(()=>URL.revokeObjectURL(url),60000);toast('Ficha cirúrgica gerada.');};
if($('#exportReviewPackage'))$('#exportReviewPackage').onclick=exportReviewPackage;
$('#samplePlate').onclick=()=>{if(!articulated||!unitsConfirmed){toast('Use a anatomia demonstrativa para este exemplo.');return;}if(pins.length){toast('Restaure a demonstração antes de criar um novo exemplo.');return;}openJaw(0);lower.visible=true;upper.visible=false;$('#lowerToggle').checked=true;$('#upperToggle').checked=false;$('#plateJaw').value='lower';const gum=surfaces.find(m=>m.name==='lower-gum');scene.updateMatrixWorld(true);const box=new THREE.Box3().setFromObject(gum),center=box.getCenter(new THREE.Vector3()),size=box.getSize(new THREE.Vector3());const vertices=gum.geometry.attributes.position;
for(let i=0;i<9;i++){const t=-Math.PI*.46+i*Math.PI*.92/8;const target=new THREE.Vector3(center.x+Math.sin(t)*size.x*.46,center.y-size.y*.15,box.min.z+size.z*(.1+.86*Math.cos(t)));let best=null,dist=Infinity;for(let j=0;j<vertices.count;j++){const p=new THREE.Vector3().fromBufferAttribute(vertices,j).applyMatrix4(gum.matrixWorld);const d=p.distanceToSquared(target);if(d<dist){dist=d;best=p;}}const normal=new THREE.Vector3(Math.sin(t),0,Math.cos(t)).normalize().transformDirection(gum.matrixWorld.clone().invert());addPin({object:gum,point:best,face:{normal}},null,{recordHistory:false});selected.userData.role=[2,3,5,6].includes(i)?'support':'fixation';}checkpoint();setTool('select');showInspectorTab('structure');fit();camera.position.copy(orbit.target).add(new THREE.Vector3(0,110,120));orbit.update();$('#plateStatus').textContent='Exemplo ilustrativo criado. Clique em Gerar prévia.';$('#footerState').textContent='9 pinos no exemplo · prévia pronta para gerar';$('#footerState').classList.remove('warning');toast('Nove pontos de exemplo criados. Ajuste as medidas e gere a prévia.');};
function stateSnapshot(){return JSON.stringify({epoch,curveEdits,localReliefMm,localReliefSpan,pins:pins.map(p=>({number:p.userData.number,length:p.userData.length,diameter:p.userData.diameter||2.4,screwType:p.userData.screwType||'BMF24',screwPreset:p.userData.screwPreset||'custom',screwCatalogCode:p.userData.screwCatalogCode||null,jaw:p.userData.jaw,role:p.userData.role||'fixation',heightOffset:p.userData.heightOffset||0,prostheticConnector:p.userData.prostheticConnector?{...p.userData.prostheticConnector}:null,normalOverride:p.userData.normalOverride||null,basePosition:(p.userData.basePosition instanceof THREE.Vector3?p.userData.basePosition:p.position).toArray(),position:p.position.toArray(),quaternion:p.quaternion.toArray()})),miniPillars:miniPillars.map(item=>({...item})),parameters:Object.fromEntries(inputIds.map(id=>{const control=$('#'+id);return [id,control.type==='checkbox'?control.checked:control.value];})),placementMm:platePlacement.toArray()});}
function checkpoint(){clearTimeout(historyTimer);if(replaying||surfaceDrag||transform.dragging)return;const state=stateSnapshot();if(undoIndex>=0&&JSON.parse(undoStates[undoIndex]).epoch!==epoch){undoStates=[];undoIndex=-1;}if(undoStates[undoIndex]===state)return;undoStates=undoStates.slice(0,undoIndex+1);undoStates.push(state);if(undoStates.length>50)undoStates.shift();undoIndex=undoStates.length-1;historyButtons();}
function historyButtons(){$('#undoBtn').disabled=undoIndex<=0;$('#redoBtn').disabled=undoIndex>=undoStates.length-1;}
function restoreHistory(delta){if(surfaceDrag)return;checkpoint();const next=undoIndex+delta;if(next<0||next>=undoStates.length)return;const state=JSON.parse(undoStates[next]);if(state.epoch!==epoch)return;const curveChanged=JSON.stringify(curveEdits)!==JSON.stringify(state.curveEdits??{});const pillarsChanged=JSON.stringify(miniPillars)!==JSON.stringify(state.miniPillars??[]);const pinsChanged=JSON.stringify(pins.map(pin=>pin.userData.number))!==JSON.stringify((state.pins||[]).map(pin=>pin.number));const rebuildCurve=(curveChanged||pillarsChanged||pinsChanged)&&Boolean(plate||!$('#cancelBuild').disabled);if(rebuildCurve&&!$('#cancelBuild').disabled)cancelCalculation('Recalculando a curva…');curveEdits=state.curveEdits??{};localReliefMm=Number(state.localReliefMm)||0;localReliefSpan=state.localReliefSpan==null?null:Number(state.localReliefSpan);replaying=true;transform.detach();selected=null;for(const p of pins){p.parent.remove(p);disposeObject(p);}pins=[];miniPillars=(state.miniPillars||[]).map(item=>({...item}));miniPillarSerial=Math.max(0,...miniPillars.map(item=>item.id));selectedMiniPillar=null;for(const p of state.pins){const g=new THREE.Group();g.userData={number:p.number,length:p.length,diameter:p.diameter||2.4,screwType:p.screwType||'BMF24',screwPreset:p.screwPreset||'custom',screwCatalogCode:p.screwCatalogCode||null,jaw:p.jaw,role:p.role,heightOffset:p.heightOffset||0,prostheticConnector:p.prostheticConnector?{...p.prostheticConnector}:null,normalOverride:p.normalOverride||null,basePosition:new THREE.Vector3().fromArray(p.basePosition||p.position)};g.position.fromArray(p.position);g.quaternion.fromArray(p.quaternion);applyPinHeight(g);(p.jaw==='lower'?lower:upper).add(g);pins.push(g);pinGeometry(g);}serial=Math.max(0,...pins.map(p=>p.userData.number));for(const [id,v]of Object.entries(state.parameters))$('#'+id).value=v;syncDimensionControls();syncCurveControls();platePlacement.fromArray(state.placementMm||[0,0,0]);setPlateTranslation();refreshMiniPillarMarkers();refreshMiniPillarList();undoIndex=next;setTool('select');selectPin(pins.at(-1)||null);if(rebuildCurve){$('#exportPlate').disabled=$('#exportReport').disabled=$('#exportProtocol').disabled=true;if(plate)scheduleLiveBuild();else if(pins.filter(pin=>pin.userData.jaw===$('#plateJaw').value).length>=2)startBuild({live:true});}else{checkPlate();if(plate)validatePlatePlacement();}syncPlateControls();layers();replaying=false;historyButtons();}
$('#undoBtn').onclick=()=>restoreHistory(-1);$('#redoBtn').onclick=()=>restoreHistory(1);
document.addEventListener('click',e=>{if(!e.target.closest('#undoBtn,#redoBtn'))setTimeout(checkpoint,0);});
document.addEventListener('change',()=>setTimeout(checkpoint,0));
document.addEventListener('input',()=>{clearTimeout(historyTimer);historyTimer=setTimeout(checkpoint,300);});
transform.addEventListener('mouseUp',()=>setTimeout(()=>{
  if(['miniPillarRotate','rotate'].includes(tool)&&selectedMiniPillar&&!selected&&transform.object?.userData?.miniPillarId===selectedMiniPillar.id){
    selectedMiniPillar.normal=new THREE.Vector3(0,1,0).applyQuaternion(transform.object.quaternion).normalize().toArray();
    selectedMiniPillar.previewPosition=null;selectedMiniPillar.previewNormal=null;
    markMiniPillarsPending();setTool('select');toast(`Mini pilar ${selectedMiniPillar.id} girado. Gere a estrutura para acompanhar a nova orientação.`);
  }
  if(plate&&tool==='plateMove')validatePlatePlacement();
  if(plate&&selected&&['move','rotate'].includes(tool)){checkPlate();scheduleLiveBuild();}
  checkpoint();
},0));
setInterval(()=>{checkPlate();syncQuickBuild();if(!pins.length&&undoIndex<0)checkpoint();$('#pointRole').disabled=!selected;if(selected&&document.activeElement!==$('#pointRole'))$('#pointRole').value=selected.userData.role||'fixation';if($('#exportStudyPlate'))$('#exportStudyPlate').disabled=!plate||!buildReport||signature()!==plateSignature||!$('#cancelBuild').disabled;},250);
window.addEventListener('intraoral-scan-ready',updateGingivaThicknessStatus);
window.addEventListener('exo-dicom-thickness-reference-ready',updateGingivaThicknessStatus);
function animate(){
  requestAnimationFrame(animate);
  orbit.update();
  for(const pin of pins)syncScrewPreview(pin);
  renderer.render(scene,camera);
  updateRuler();
}
resize();animate();demo();

const validatePlatePlacementBase=validatePlatePlacement;
showContactMarker=function(jawName,point){removeContactMarker();if(!point)return;const jaw=jawName==='lower'?lower:upper;const isPenetration=Boolean(buildReport?.surfaceCrossingPoint)||(Number.isFinite(buildReport?.lastDistanceMap?.minDistanceMm)&&buildReport.lastDistanceMap.minDistanceMm<0);const markerColor=isPenetration?0xff3b30:0xffa51f;contactMarker=new THREE.Mesh(new THREE.TorusGeometry(2.2,.24,14,40),new THREE.MeshBasicMaterial({color:markerColor,depthTest:false,transparent:true,opacity:.98}));const local=new THREE.Vector3(point[0],point[1],point[2]).sub(platePlacement);if(plate)plate.localToWorld(local);jaw.worldToLocal(local);contactMarker.position.copy(local);contactMarker.renderOrder=30;jaw.add(contactMarker);};
const importSTLBase=importSTL;
importSTL=async file=>{await importSTLBase(file);if(!file)return;try{scanAudit=analyzeScanGeometry(surfaces.find(m=>m.userData.jaw==='upper')?.geometry);$('#plateOffset').value=0;$('#meshInfo').textContent=`Mapeamento automático concluído · ${scanAudit.triangles.toLocaleString('pt-BR')} triângulos · ${scanAudit.referenceSamples.toLocaleString('pt-BR')} pontos de referência`;$('#scaleStatus').textContent='Unidade mm pendente de confirmação do usuário';}catch(error){scanAudit=null;toast(error.message||'Falha na análise geométrica do STL.');}}
const mappedImportSTL=importSTL;
importSTL=async file=>{await mappedImportSTL(file);if(!file||!scanAudit)return;const mesh=surfaces.find(m=>m.userData.jaw==='upper');if(mesh){const count=mesh.geometry.attributes.position.count;surfaceReferenceByJaw.upper=surfaceReferenceFromGeometry(mesh.geometry,Math.min(100000,count));surfaceRevision++;scanAudit.referenceSamples=Math.min(100000,count);scanAudit.referenceWasSampled=count>100000;$('#meshInfo').textContent=`STL carregado · ${scanAudit.triangles.toLocaleString('pt-BR')} triângulos originais para projeção · ${scanAudit.referenceSamples.toLocaleString('pt-BR')} pontos de referência amostrados`;}}
const scanningImportSTL=importSTL;
importSTL=async file=>{if(file){$('#meshInfo').textContent='Escaneando STL · analisando escala, malha e superfície…';$('#footerState').textContent='Mapeando a superfície antes do planejamento…';$('#buildPlate').disabled=true;}try{await scanningImportSTL(file);}finally{if(file)$('#buildPlate').disabled=!scanAudit;}}

// Flush-fit mode: the previous 1 mm global lift is intentionally removed.
// The bar is generated against a small technical epsilon so it follows the scan
// without mathematically intersecting the scanned surface.
function syncFlushControls(force=false){const field=$('#plateOffset');if(!field)return;field.min='0';field.max='2';field.step='.01';field.value=force?'0':String(Math.max(0,Number(field.value)||0));const label=field.closest('label');if(label){const small=label.querySelector('small');if(small)small.textContent='mm · opcional';}const map=$('#distanceMapToggle')?.closest('label')?.querySelector('span');if(map)map.textContent='Mapa de contato: vermelho = invasão da gengiva acima de 0,05 mm';if($('#pillDistanceMap'))$('#pillDistanceMap').textContent='Mapa de cores · vermelho = invasão > 0,05 mm';const legend=$('#distanceLegend');if(legend){const items=legend.querySelectorAll('span');if(items[0])items[0].innerHTML='<i class="dot safe"></i>Sem invasão acima de 0,05 mm';if(items[1])items[1].innerHTML='<i class="dot contact"></i>Invasão maior que 0,05 mm';}}
const clearFlushBase=clear;
clear=function(){clearRuler();clearCurveMarkers();curveEdits={};localReliefMm=0;localReliefSpan=null;clearFlushBase();syncFlushControls(true);syncCurveControls();};
const structureInputFlushBase=structureInput;
structureInput=function(){const input=structureInputFlushBase();input.offset=Math.max(0,Number($('#plateOffset')?.value)||0);input.spanBendsMm=curveSpans().map(span=>span.value);input.spanVerticalMm=curveSpans().map(span=>span.vertical);input.spanCenters=curveSpans().map(span=>span.center);input.spanRanges=curveSpans().map(span=>span.range);input.localReliefSpan=localReliefSpan;return input;};
const applyFlushMapBase=applyPlateDistanceMap;
applyPlateDistanceMap=function(){if(!plate||!buildReport)return;const ref=surfaceReferenceByJaw[buildReport.jaw],placement=platePlacement.toArray(),cachedPosition=plate.userData.distanceMapPlacement;if(!ref?.count){buildReport.lastDistanceMap=null;plate.material.vertexColors=false;plate.material.color.setHex(0x59636d);plate.material.needsUpdate=true;removeContactOverlay();return;}let dm;if(plate.userData.distanceMap&&cachedPosition?.every((value,i)=>Math.abs(value-placement[i])<1e-9)){dm=plate.userData.distanceMap;}else{if(!plate.geometry.attributes.normal)plate.geometry.computeVertexNormals();const jawPins=pins.filter(p=>p.userData.jaw===buildReport.jaw).map(p=>({position:p.position.toArray(),normal:effectivePinNormal(p,ref).toArray()}));const aligned=alignSurfaceNormalsToPins(ref,jawPins);dm=computeVertexDistanceMap(plate.geometry.attributes.position.array,aligned,placement,plate.geometry.attributes.normal?.array);plate.userData.distanceMap=dm;plate.userData.distanceContactMask=dm.contactMask;plate.userData.distanceMapPlacement=[...placement];}buildReport.lastDistanceMap={minDistanceMm:dm.minDistanceMm,worstPoint:dm.worstPoint,counts:dm.counts,contactMask:dm.contactMask};plate.geometry.deleteAttribute('color');plate.material.vertexColors=false;plate.material.color.setHex(0x59636d);plate.material.needsUpdate=true;updateContactOverlay(dm.contactMask);}
const validateFlushBase=validatePlatePlacementBase;
validatePlatePlacement=function(note=''){if(transform.dragging||!plate||!buildReport)return;const ref=surfaceReferenceByJaw[buildReport.jaw],jawPins=pins.filter(p=>p.userData.jaw===buildReport.jaw).map(p=>({position:p.position.toArray(),normal:effectivePinNormal(p,ref).toArray()}));const fit=plate.userData.fitMesh,placement=platePlacement.toArray();if(fit&&ref?.triangles?.length&&(!fit.placement||fit.placement.some((value,i)=>Math.abs(value-placement[i])>1e-9))){fit.crossing=createSurfaceProjector(ref.triangles)?.firstCrossing(fit.vertices,fit.indices,placement)??null;fit.placement=placement;}if(fit)buildReport.surfaceCrossingPoint=fit.crossing??null;if(ref?.count){const aligned=alignSurfaceNormalsToPins(ref,jawPins);buildReport.surfaceClearanceMm=signedSurfaceClearance(plate.geometry.attributes.position.array,aligned,400,platePlacement.toArray());buildReport.surfaceClearanceWarning=buildReport.surfaceClearanceMm < -MAX_GINGIVA_PENETRATION_MM;}applyPlateDistanceMap();const dm=buildReport.lastDistanceMap,minimum=Number.isFinite(dm?.minDistanceMm)?dm.minDistanceMm:(buildReport.surfaceClearanceMm??Infinity),depth=Math.max(0,-minimum),hasReference=Boolean(ref?.count),penetration=hasReference&&(minimum < -MAX_GINGIVA_PENETRATION_MM||Boolean(buildReport.surfaceCrossingPoint));const point=buildReport.surfaceCrossingPoint||dm?.worstPoint;const originPin=point?nearestPinToPoint(point,buildReport.jaw):null;const origin=`Arcada ${buildReport.jaw==='upper'?'superior':'inferior'}${originPin?` · ponto crítico próximo ao Pino ${originPin.userData.number}`:''}. `;buildReport.clearance={verified:hasReference&&!penetration,warning:penetration||!hasReference,reason:penetration?(buildReport.surfaceCrossingPoint?`A estrutura cruza a superfície da gengiva no ponto marcado. Folga amostrada: ${minimum.toFixed(3)} mm.`:`Invasão estimada da superfície: ${depth.toFixed(3)} mm.`):hasReference?'Nenhuma invasão acima de 0,05 mm detectada pela amostragem.':'Superfície de referência indisponível; invasão não avaliada.',sampledVertices:400,minDistanceMm:minimum};const box=$('#buildGuidance');if(penetration){if(point)showContactMarker(buildReport.jaw,point);$('#exportPlate').disabled=true;$('#exportPlate').textContent='Baixar STL de estudo';box.className='help issue';box.setAttribute('role','alert');renderClashGuidance(box,origin+note,true,buildReport.clearance);$('#footerState').textContent='Folga não liberada · corrija o contato';$('#footerState').classList.add('warning');}else{removeContactMarker();$('#exportPlate').disabled=!hasReference||signature()!==plateSignature;$('#exportPlate').textContent='Baixar STL de estudo';box.className=hasReference?'help ready':'help issue';box.setAttribute('role',hasReference?'status':'alert');box.textContent=hasReference?origin+note+'Nenhuma invasão acima de 0,05 mm foi detectada pela amostragem. Confira o corte 2D.':origin+'A prévia foi gerada, mas a superfície anatômica não está disponível para medir a invasão. Revise antes de fabricar.';$('#footerState').textContent=hasReference?'Prévia gerada · confira o corte 2D':'Prévia gerada com verificação incompleta';$('#footerState').classList.toggle('warning',!hasReference);}if($('#exportReport'))$('#exportReport').disabled=signature()!==plateSignature;if($('#exportProtocol'))$('#exportProtocol').disabled=signature()!==plateSignature;syncPlateControls();syncFlushControls();}
const importFlushBase=importSTL;
importSTL=async file=>{await importFlushBase(file);if(file){$('#plateOffset').value='0';syncFlushControls();}};
// Binary STL has no unit field. The project keeps the existing mm convention
// as an explicit default, while leaving the checkbox available for a scanner
// that was exported in another unit.
function assumeProjectMillimeters(){
  unitsConfirmed=true;
  const input=$('#unitConfirm');
  if(input&&!input.disabled)input.checked=true;
  $('#scaleStatus').textContent='Unidade STL: mm assumida pelo projeto · confirme a exportação do scanner';
  syncUnitConfirmationUi();
  window.dispatchEvent(new Event('intraoral-scan-ready'));
}
const importWithMmDefault=importSTL;
importSTL=async file=>{const result=await importWithMmDefault(file);if(result)assumeProjectMillimeters();return result;};
const importLayersWithMmDefault=importSTLLayers;
importSTLLayers=async(...args)=>{const result=await importLayersWithMmDefault(...args);if(result)assumeProjectMillimeters();return result;};
syncFlushControls(true);
const validateSampledFit=validatePlatePlacement;
validatePlatePlacement=function(note=''){
  if(transform.dragging)return;
  validateSampledFit(note);
  if(plate&&!workerBusy&&!liveBuildRequested){
    $('#buildPlate').disabled=false;
    $('#buildPlate').textContent='Atualizar prévia';
  }
  if($('#exportReviewPackage'))$('#exportReviewPackage').disabled=!plate||!buildReport;
};

// Tornar o erro de contato acionável: o dentista não precisa procurar a origem
// do ponto vermelho. O alerta abre a aba correta, seleciona o parafuso e leva
// diretamente ao controle de altura; quando aplicável, também abre o trecho de
// curva responsável pela interferência.
const renderClashGuidanceBase=renderClashGuidance;
renderClashGuidance=function(box,note,surfaceRisk,clearance){
  renderClashGuidanceBase(box,note,surfaceRisk,clearance);
  const dm=buildReport?.lastDistanceMap;
  const contactPin=nearestPinToPoint(buildReport?.surfaceCrossingPoint??dm?.worstPoint,buildReport?.jaw);
  if(buildReport?.surfaceCrossingPoint&&contactPin){
    box.querySelector('strong').textContent=`Interseção próxima ao Pino ${contactPin.userData.number}`;
    const pinButton=[...box.querySelectorAll('button')].find(button=>button.textContent.startsWith('Ir ao Pino'));
    if(pinButton){
      pinButton.textContent=`Ir ao Pino ${contactPin.userData.number} (ajustar no rebordo)`;
      pinButton.onclick=()=>{showInspectorTab('pins');selectPin(contactPin);setTool('move');$('#heightInput').scrollIntoView({block:'center'});$('#heightInput').focus({preventScroll:true});};
    }
  }
  if(!contactPin)return;
  const actions=box.querySelector('.guide-actions');
  if(!actions)return;
  const ordered=pins.filter(p=>p.userData.jaw===buildReport.jaw);
  const index=ordered.indexOf(contactPin);
  const end=index>=0&&index<ordered.length-1?ordered[index+1]:ordered[index-1];
  if(!end)return;
  const curveButton=document.createElement('button');
  curveButton.type='button';
  curveButton.textContent=`Ajustar curva entre Pinos ${contactPin.userData.number} e ${end.userData.number}`;
  curveButton.onclick=()=>{
    showInspectorTab('structure');
    syncCurveControls();
    const select=$('#curveSpan');
    if(select){
      const key=curveKey(contactPin,end);
      select.value=[...select.options].some(option=>option.value===key)?key:curveKey(end,contactPin);
      syncCurveControls();
      select.scrollIntoView({behavior:'smooth',block:'center'});
      select.focus({preventScroll:true});
      select.classList.add('guide-focus');
      setTimeout(()=>select.classList.remove('guide-focus'),2400);
    }
  };
  actions.append(curveButton);
  const pinButton=[...actions.querySelectorAll('button')].find(button=>button.textContent.startsWith('Ir ao Pino'));
  if(pinButton)pinButton.title='Abre a aba Pinos e leva ao campo Altura do pino para subir ou descer o parafuso.';
};

const clearImportedLayersBase=clear;
clear=function(...args){clearImportedLayersBase(...args);currentSTLLayers=[];importedSTLLayers=[];renderImportedLayerList();};

// The billing/case bundle writes this status asynchronously. Keep the compact
// header readable while exposing the complete message on hover/focus.
const caseSaveStatus=document.querySelector('#caseSaveStatus');
if(caseSaveStatus){
  const syncCaseSaveTitle=()=>{const message=caseSaveStatus.textContent.trim();if(message)caseSaveStatus.title=message;else caseSaveStatus.removeAttribute('title');};
  syncCaseSaveTitle();
  new MutationObserver(syncCaseSaveTitle).observe(caseSaveStatus,{childList:true,characterData:true,subtree:true});
}
