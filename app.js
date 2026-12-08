import * as THREE from 'three';
import { TrackballControls } from 'three/addons/controls/TrackballControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { STLExporter } from 'three/addons/exporters/STLExporter.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { surfacePose } from './pin-positioning.mjs';
import { heightPosition } from './pin-height.mjs';
import { buildFailureGuidance } from './build-guidance.mjs?v=5';
import { buildPlacementGuideRoute, buildPlacementGuideGeometry } from './placement-guide.mjs?v=1';
import { ensureBoxProjectedUVs, computeWeldedStlNormals, applyRealisticStlMaterial, REALISTIC_STL_PROFILES } from './stl-materials.mjs?v=3';
import { diagnoseContactRemediation } from './contact-remediation.mjs?v=3';
import { measureCoaxialFeature } from './diameter-gauge.mjs?v=1';
import { shiftedBounds, placementStamp } from './structure-placement.mjs';
import { viewBasisFromSize } from './stl-view.mjs';
import { computeVertexDistanceMap, MAX_GINGIVA_PENETRATION_MM, pointInExemptRegion } from './distance-map.mjs?v=10';
import { buildSurgicalProtocolHtml } from './surgical-protocol.mjs?v=1';
import { alignSurfaceNormalsToPins, signedSurfaceClearance } from './surface-clearance.mjs?v=9';
import { createSurfaceProjector } from './surface-projector.mjs?v=4';
import { analyzeScanGeometry } from './scan-analysis.mjs';
import { pickRulerPoint, rulerDistance, rulerPointVisible } from './ruler.mjs';
import { decorateSidebars } from './sidebar-icons.mjs?v=4';
import { installCtrlPan } from './viewport-navigation.mjs';
import { findDicomSurface, fitDistanceForBox, dicomViewDirections } from './dicom-registration.mjs';
import { fitBmf24Geometry } from './screw-model.mjs';
import { createMiniPillarSpec, validateMiniPillarSpec } from './mini-pillar.mjs';
import { summarizeSurfaceFit } from './phase3-validation.mjs';
import { createReviewExportManifest } from './phase4-export.mjs';
import { summarizeMeshQuality } from './phase5-quality.mjs';
import { verifyExportedStl } from './phase6-export-verification.mjs';
import { buildReproducibilityRecord, createInputProvenance } from './phase7-reproducibility.mjs';
import { measureGingivaPoint, measureGingivaThickness, thicknessAvailabilityReason, pickGingivaBoundary } from './gingiva-thickness.mjs';
import { miniPillarVisualProfiles } from './mini-pillar-visual.mjs?v=4';
import { SUPERSTRUCTURE_BAR_MODELS } from './superstructure-geometry.mjs?v=7';
import { compactScrewNumbers, compactMiniPillarNumbers, remapCurveEdits } from './component-numbering.mjs';
import { DEFAULT_BONE_SUPPORT } from './bone-support.mjs';
import { resolveComponentDefinitions } from './component-catalog.mjs';
import { evaluateClinicalReadiness } from './clinical-readiness.mjs';
import { analyzeAutomaticPlanning } from './automatic-planning.mjs';
import { classifyStlLayer } from './surface-classification.mjs';

const $=s=>document.querySelector(s);
const viewport=$('#viewport'), scene=new THREE.Scene();
const camera=new THREE.PerspectiveCamera(35,1,.1,4000);
const renderer=new THREE.WebGLRenderer({antialias:true,alpha:true});
const isTouchDevice=Boolean(window.matchMedia?.('(pointer: coarse)')?.matches||navigator.maxTouchPoints>0);
const reviewPixelRatio=Math.min(devicePixelRatio,isTouchDevice?1.1:1.25);
renderer.setPixelRatio(reviewPixelRatio); renderer.outputColorSpace=THREE.SRGBColorSpace; renderer.toneMapping=THREE.ACESFilmicToneMapping; renderer.localClippingEnabled=true; renderer.domElement.style.touchAction='none'; viewport.append(renderer.domElement);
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
let navigationRenderMode=false;
let renderRequested=true;
let navigationPixelRatio=reviewPixelRatio;
let lastNavigationFrame=0;
let inputSinceNavigationFrame=false;
let slowNavigationFrames=0;
function requestViewportRender(){renderRequested=true;}
function setNavigationRenderMode(active){
  if(navigationRenderMode===active)return;
  navigationRenderMode=active;
  lastNavigationFrame=0;
  slowNavigationFrames=0;
  inputSinceNavigationFrame=false;
  if(!active&&renderer.getPixelRatio()!==reviewPixelRatio)renderer.setPixelRatio(reviewPixelRatio);
  requestViewportRender();
}
orbit.addEventListener('start',()=>setNavigationRenderMode(true));
orbit.addEventListener('end',()=>setNavigationRenderMode(false));
orbit.addEventListener('change',requestViewportRender);
window.addEventListener('pointermove',event=>{
  if(event.target!==renderer.domElement||!(event.buttons||navigationRenderMode))return;
  inputSinceNavigationFrame=true;
  requestViewportRender();
},true);
renderer.domElement.addEventListener('lostpointercapture',()=>setNavigationRenderMode(false));
window.addEventListener('pointerup',event=>{
  if(event.pointerType!=='touch'&&navigationRenderMode)setNavigationRenderMode(false);
});
window.addEventListener('pointercancel',()=>setNavigationRenderMode(false));
window.addEventListener('blur',()=>setNavigationRenderMode(false));
const transform=new TransformControls(camera,renderer.domElement);transform.setSize(.75);transform.setSpace('local');scene.add(transform);
// Keep TrackballControls enabled until pointerup so it can release its own
// pointer state after a gizmo drag, while suppressing camera movement.
transform.addEventListener('dragging-changed',e=>{orbit.noRotate=e.value;orbit.noPan=e.value;orbit.noZoom=e.value;setNavigationRenderMode(e.value);requestViewportRender();});transform.addEventListener('objectChange',()=>{requestViewportRender();if(transform.object===platePivot){platePlacement.copy(platePivot.position).sub(plateGeometryCenter);syncPlateControls();markPlacementDirty();}else {if(transform.object===selected){delete selected.userData.normalOverride;syncPinBase(selected);}syncFields();}});
installCtrlPan({element:renderer.domElement,camera,controls:orbit,transform});
const anatomy=new THREE.Group(), upper=new THREE.Group(), lower=new THREE.Group();
const miniPillarMarkers={upper:new THREE.Group(),lower:new THREE.Group()};
miniPillarMarkers.upper.name='upper-mini-pillars';miniPillarMarkers.lower.name='lower-mini-pillars';
upper.add(miniPillarMarkers.upper);lower.add(miniPillarMarkers.lower);
const tiBaseMarkers={upper:new THREE.Group(),lower:new THREE.Group()};
tiBaseMarkers.upper.name='upper-tibases';tiBaseMarkers.lower.name='lower-tibases';
upper.add(tiBaseMarkers.upper);lower.add(tiBaseMarkers.lower);
const upperToothLabels=new THREE.Group(), lowerToothLabels=new THREE.Group();
upperToothLabels.name='upper-tooth-labels';lowerToothLabels.name='lower-tooth-labels';
upper.add(upperToothLabels);lower.add(lowerToothLabels);scene.add(anatomy);anatomy.add(upper,lower);
let surfaces=[], pins=[], selected=null, tool='select', serial=0, epoch=0, loadId=0, articulated=true, unitsConfirmed=true, scanAudit=null, currentSTLProject=null, currentSTLLayers=[];
let miniPillars=[],selectedMiniPillar=null,miniPillarSerial=0;
let importedSTLLayers=[];
let viewBasis={front:[0,0,1],top:[0,1,0],side:[1,0,0]};
let surfaceReferenceByJaw={upper:null,lower:null},boneSurfaceReferenceByJaw={upper:null,lower:null},surfaceRevision=0;
let plate=null, platePivot=null, plateSignature='', buildId=0, plateVolume=0, plateBaseAudit=null, placementCheckTimer=0, contactMarker=null, contactOverlay=null, contactOverlayMask=null, gingivaThicknessOverlay=null, gingivaThicknessMapData=null, gingivaThicknessMapActive=false, gingivaHoverGuide=null, gingivaRaycastMeshes={lower:null,upper:null}, localReliefMm=0, localReliefSpan=null;
let superstructure=null, superstructurePivot=null, superstructureReport=null, superstructureStyle='square', superstructureBuildId=0, singularTiBaseGeometry=null, singularTiBaseName='';
let prosthesisFitGroup=null, prosthesisFitReport=null, prosthesisFitBuildId=0, explodedViewMm=0, generatedProsthesisGroup=null;
let automaticPlanningStamp='';
let planningReferenceCache={key:'',outer:null,bone:null};
let planningReviewStamp='';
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
function rulerTargetMeshes(){
  const meshes=[...surfaces];
  if(plate)meshes.push(plate);
  if(gingivaThicknessOverlay&&gingivaThicknessOverlay.visible)meshes.push(gingivaThicknessOverlay);
  return meshes.filter(visibleSurface);
}
function placeRulerPoint(ray){
  if(!unitsConfirmed){
    guideUnitConfirmation();
    return;
  }
  const point=pickRulerPoint(ray,rulerTargetMeshes());
  if(!point)return;
  if(rulerPoints.length===2)clearRuler();
  rulerPoints.push(point);
  updateRuler();
  requestViewportRender();
}
function updateRuler(){
  if(rulerPoints.some(({mesh})=>mesh!==plate&&mesh!==gingivaThicknessOverlay&&!surfaces.includes(mesh)))clearRuler();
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
const pinMaterial=new THREE.MeshPhysicalMaterial({color:0x164fd6,metalness:.86,roughness:.16,envMap:metalEnvironment,envMapIntensity:1.55,clearcoat:.45,clearcoatRoughness:.12});
// Materiais visuais aplicados somente no shader. A geometria, escala, relevo,
// normais e posições dos STL permanecem exatamente os mesmos dados importados.
const STL_MATERIAL_PROFILES=Object.freeze({
  reference:{color:0xd5c3ad,metalness:0,roughness:.72,clearcoat:.05,clearcoatRoughness:.52,sheen:.08,sheenColor:0xe8d5bf},
  variant:{color:0xbfb4a8,metalness:0,roughness:.7,clearcoat:.04,clearcoatRoughness:.56,sheen:.06,sheenColor:0xdccbbc},
  gingiva:{color:0xd88488,metalness:0,roughness:.57,clearcoat:.1,clearcoatRoughness:.34,sheen:.2,sheenColor:0xffaaa6},
  bone:{color:0xc9bda9,metalness:0,roughness:.78,clearcoat:.04,clearcoatRoughness:.56,sheen:.04,sheenColor:0xe6d6c2},
  prosthesis:{color:0xb9c0ca,metalness:.82,roughness:.2,clearcoat:.42,clearcoatRoughness:.16,sheen:0},
  fasteners:{color:0x2f6fd1,metalness:.88,roughness:.22,clearcoat:.48,clearcoatRoughness:.14,sheen:0},
  nerve:{color:0xb83f4b,metalness:0,roughness:.48,clearcoat:.08,clearcoatRoughness:.3,sheen:.14,sheenColor:0xf07b7d},
  other:{color:0xc2b8ab,metalness:0,roughness:.66,clearcoat:.03,clearcoatRoughness:.58,sheen:.05,sheenColor:0xe0d0be}
});
function styleStlMaterial(material,role='other'){
  return applyRealisticStlMaterial(material,role,{envMap:metalEnvironment,metalMicrotexture});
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
let distanceMapActive=true, wizardStep=1, crossSectionFocus=null;
function applyClippingPlanes(){const enabled=Boolean($('#crossSectionToggle')?.checked);const axis=$('#crossSectionAxis')?.value||'z';const offset=Number($('#crossSectionRange')?.value)||0;if(crossSectionFocus){clipPlane.normal.copy(crossSectionFocus.normal);clipPlane.constant=crossSectionFocus.constant;}else{clipPlane.normal.set(axis==='x'?-1:0,axis==='y'?-1:0,axis==='z'?-1:0);clipPlane.constant=offset;}const planes=enabled?[clipPlane]:[];for(const m of surfaces){m.material.clippingPlanes=planes;m.material.needsUpdate=true;}if(plate){plate.material.clippingPlanes=planes;plate.material.needsUpdate=true;}if($('#crossSectionValue'))$('#crossSectionValue').textContent=crossSectionFocus?'eixo selecionado':offset.toFixed(1).replace('.',',')+' mm';if($('#crossSectionBar'))$('#crossSectionBar').hidden=!enabled;if($('#pillCrossSection')){$('#pillCrossSection').classList.toggle('active',enabled);$('#pillCrossSection').setAttribute('aria-pressed',String(enabled));}}
 function clear({preserveDicom=false}={}){setRightPlanningContext?.('planning');showInspectorTab?.('planning');if(!preserveDicom)window.protese3D?.unmountDicomLayer();currentSTLProject=null;endSurfaceDrag(true);transform.detach();selected=null;selectedMiniPillar=null;miniPillars=[];miniPillarSerial=0;crossSectionFocus=null;removePlate();removeGingivaThicknessMap();renderImportedLayerList();platePlacement.set(0,0,0);syncPlateControls();if($('#cancelBuild').disabled===false)cancelCalculation();buildId++;clearTimeout(buildTimer);$('#buildPlate').disabled=false;$('#cancelBuild').disabled=true;$('#buildPlate').textContent='Gerar prévia';$('#footerState').textContent='Adicione pinos ou use o exemplo para começar.';$('#footerState').className='footer-state';$('#plateStatus').textContent='Nenhuma estrutura gerada.';$('#buildGuidance').textContent='A prévia aparece após posicionar pelo menos dois pinos na mesma arcada.';$('#buildGuidance').className='help';$('#buildGuidance').setAttribute('role','status');$('#sizeHint').textContent='As medidas são aplicadas automaticamente quando existe uma prévia.';$('#sizeHint').className='size-hint';for(const [id,value] of Object.entries({plateWidth:4,plateThickness:1.5,plateHole:3,plateOffset:0,supportHeight:4,washerOuter:5,washerHeight:.8,boneSupportEnabled:true,boneSupportClearance:DEFAULT_BONE_SUPPORT.clearanceMm,meshTolerance:.02,plateJaw:'lower'}))$('#'+id).type==='checkbox'?$('#'+id).checked=value:$('#'+id).value=value;syncDimensionControls();showInspectorTab('planning');$('#isolatePlate').checked=false;$('#showPins').checked=true;$('#showPinNumbers').checked=true;$('#showToothNames').checked=false;$('#anatomyOpacity').value=100;if($('#pillTransparency')){$('#pillTransparency').classList.remove('active');$('#pillTransparency').setAttribute('aria-pressed','false');}if($('#crossSectionToggle'))$('#crossSectionToggle').checked=false;if($('#distanceMapToggle'))$('#distanceMapToggle').checked=true;if($('#pillDistanceMap')){$('#pillDistanceMap').classList.add('active');$('#pillDistanceMap').setAttribute('aria-pressed','true');}if($('#gingivaThicknessFooterToggle')){$('#gingivaThicknessFooterToggle').setAttribute('aria-pressed','false');$('#gingivaThicknessFooterToggle').textContent='Mapa de espessura';}gingivaThicknessMapActive=false;distanceMapActive=true;applyClippingPlanes();for(const id of ['upperToggle','lowerToggle','bonesToggle'])$('#'+id).checked=true;if(typeof removeSuperstructure==='function')removeSuperstructure();
if(typeof clearProsthesisFitTest==='function')clearProsthesisFitTest();
for(const group of [upper,lower]){for(const child of [...group.children]){if(child===upperToothLabels||child===lowerToothLabels||child===miniPillarMarkers.upper||child===miniPillarMarkers.lower||child===tiBaseMarkers.upper||child===tiBaseMarkers.lower||child===placementGhost||child===placementGuideGroup)continue;disposeObject(child);group.remove(child);}group.visible=true;group.position.set(0,0,0);group.rotation.set(0,0,0);group.scale.set(1,1,1);}if(typeof hidePlacementGhost==='function')hidePlacementGhost();if(typeof clearPlacementGuideMesh==='function')clearPlacementGuideMesh();for(const group of [upperToothLabels,lowerToothLabels]){for(const child of [...group.children]){disposeObject(child);group.remove(child);}group.visible=true;}refreshMiniPillarMarkers();surfaces=[];surfaceReferenceByJaw={upper:null,lower:null};surfaceRevision++;localReliefMm=0;pins=[];serial=0;undoStates=[];undoIndex=-1;historyButtons();$('#jawOpening').value=0;$('#jawValue').textContent='0°';refreshList();syncFields();}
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
  requestViewportRender();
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
let restoredStructureAsset=null;
function serializeSavedStructureFile(){
  if(!plate?.geometry?.attributes?.position?.count)return null;
  const sig=plateSignature||signature();
  if(plate.userData.savedStlFile&&plate.userData.savedStlSignature===sig)return plate.userData.savedStlFile;
  const mesh=new THREE.Mesh(plate.geometry);
  mesh.updateMatrixWorld(true);
  const data=new STLExporter().parse(mesh,{binary:true});
  const bytes=data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength);
  const jawName=buildReport?.jaw||$('#plateJaw')?.value||'lower';
  const file=new File([bytes],`estrutura-salva-${jawName}.stl`,{type:'model/stl',lastModified:Date.now()});
  plate.userData.savedStlFile=file;
  plate.userData.savedStlSignature=sig;
  return file;
}
function serializeSavedStructureState(){
  if(!plate)return null;
  return {
    jaw:buildReport?.jaw||$('#plateJaw')?.value||'lower',
    placementMm:platePlacement.toArray(),
    volume:plateVolume||0,
    layerVisible:plate.userData.layerVisible!==false,
    layerOpacity:plate.userData.layerOpacity??.95,
    objectPath:plate.userData.objectPath||null,
    report:buildReport?{
      generatedAt:buildReport.generatedAt||new Date().toISOString(),
      jaw:buildReport.jaw||$('#plateJaw')?.value||'lower',
      geometry:buildReport.geometry||null,
      surfaceClearanceMm:buildReport.surfaceClearanceMm??null,
      surfaceClearanceWarning:Boolean(buildReport.surfaceClearanceWarning),
      boneSurfaceClearanceMm:buildReport.boneSurfaceClearanceMm??null,
      boneSurfaceClearanceWarning:Boolean(buildReport.boneSurfaceClearanceWarning),
      surfaceCrossingPoint:buildReport.surfaceCrossingPoint??null,
      surfaceCrossingPoints:Array.isArray(buildReport.surfaceCrossingPoints)?buildReport.surfaceCrossingPoints:[],
      surfaceFit:buildReport.surfaceFit??null,
      boneSupport:buildReport.boneSupport??null,
      boneSupportSeats:Array.isArray(buildReport.boneSupportSeats)?buildReport.boneSupportSeats:[],
      gingivaContactExemptions:Array.isArray(buildReport.gingivaContactExemptions)?buildReport.gingivaContactExemptions:[],
      approximation:buildReport.approximation??null,
      components:buildReport.components??1,
      validationWarnings:Array.isArray(buildReport.validationWarnings)?buildReport.validationWarnings:[],
      miniPillars:Array.isArray(buildReport.miniPillars)?buildReport.miniPillars:[],
      construction:buildReport.construction??null,
      screwSeats:plate.userData.screwSeats?[...plate.userData.screwSeats.entries()].map(([number,seat])=>({
        number,
        jaw:seat.jaw,
        anchor:seat.anchor?.toArray?.()||null,
        center:seat.center?.toArray?.()||null,
        axis:seat.axis?.toArray?.()||null,
        boneSupport:seat.boneSupport||null
      })):[],
      curveSamples:Array.isArray(plate.userData.curveSamples)?plate.userData.curveSamples:[]
    }:null
  };
}
async function restoreSavedStructureMesh(asset,savedStructure){
  if(!asset?.file)return false;
  let geometry;
  try{
    const buffer=await asset.file.arrayBuffer();
    geometry=new STLLoader().parse(buffer);
    const positions=geometry.attributes.position;
    if(!positions?.count||positions.count%3)throw Error('Malha salva da estrutura inválida.');
    computeWeldedStlNormals(geometry);
    geometry.computeBoundingBox();
    geometry.boundingBox.getCenter(plateGeometryCenter);
    if(platePivot){if(transform.object===platePivot)transform.detach();platePivot.parent?.remove(platePivot);disposeObject(platePivot);plate=null;platePivot=null;}
    const jawName=savedStructure?.jaw||savedStructure?.report?.jaw||$('#plateJaw')?.value||'lower';
    if($('#plateJaw'))$('#plateJaw').value=jawName;
    const savedPlacement=Array.isArray(savedStructure?.placementMm)&&savedStructure.placementMm.length===3?savedStructure.placementMm:[0,0,0];
    platePlacement.fromArray(savedPlacement);
    plate=new THREE.Mesh(geometry,new THREE.MeshPhysicalMaterial({color:0xdbe3ee,roughness:.11,metalness:.94,envMap:metalEnvironment,envMapIntensity:1.85,clearcoat:.35,clearcoatRoughness:.08,side:THREE.DoubleSide}));
    plate.userData.renderMaterial=plate.material;
    plate.name='generated-structure';
    plate.userData.layerRole='structure';
    plate.userData.layerVisible=savedStructure?.layerVisible!==false;
    plate.userData.layerOpacity=Number.isFinite(Number(savedStructure?.layerOpacity))?Number(savedStructure.layerOpacity):.95;
    plate.userData.objectPath=asset.objectPath||savedStructure?.objectPath||null;
    plate.userData.savedStlFile=asset.file;
    plate.position.copy(plateGeometryCenter).negate();
    platePivot=new THREE.Group();
    setPlateTranslation();
    platePivot.add(plate);
    (jawName==='lower'?lower:upper).add(platePivot);
    plateSignature=signature();
    plate.userData.savedStlSignature=plateSignature;
    plateVolume=Number(savedStructure?.volume)||0;
    const savedRep=savedStructure?.report||null;
    plateBaseAudit=savedRep?.geometry||null;
    const rawVertices=new Float32Array(positions.array);
    const rawIndices=new Uint32Array(positions.count);
    for(let i=0;i<positions.count;i++)rawIndices[i]=i;
    plate.userData.fitMesh={
      vertices:rawVertices,
      indices:rawIndices,
      placement:[...savedPlacement],
      crossing:savedRep?.surfaceCrossingPoint??null,
      crossings:Array.isArray(savedRep?.surfaceCrossingPoints)?savedRep.surfaceCrossingPoints:(savedRep?.surfaceCrossingPoint?[savedRep.surfaceCrossingPoint]:[])
    };
    plate.userData.curveSamples=Array.isArray(savedRep?.curveSamples)?savedRep.curveSamples:[];
    plate.userData.screwSeats=new Map();
    if(Array.isArray(savedRep?.screwSeats)){
      for(const seat of savedRep.screwSeats){
        if(!seat?.center||!seat?.axis||!seat?.anchor)continue;
        plate.userData.screwSeats.set(seat.number,{
          jaw:seat.jaw||jawName,
          anchor:new THREE.Vector3(...seat.anchor),
          center:new THREE.Vector3(...seat.center),
          axis:new THREE.Vector3(...seat.axis),
          boneSupport:seat.boneSupport||null
        });
      }
    }
    buildReport={
      schemaVersion:1,
      generatedAt:savedRep?.generatedAt||new Date().toISOString(),
      units:'mm',
      frame:'Referencial local da arcada, com abertura visual removida',
      jaw:jawName,
      parameters:structureParameters(),
      placementMm:[...savedPlacement],
      geometry:savedRep?.geometry||{triangles:positions.count/3,closed:true,volumeMm3:plateVolume,boundsMm:{min:geometry.boundingBox.min.toArray(),max:geometry.boundingBox.max.toArray()},sharpEdges:{count:0}},
      clearance:null,
      lastDistanceMap:null,
      surfaceClearanceMm:savedRep?.surfaceClearanceMm??null,
      surfaceClearanceWarning:Boolean(savedRep?.surfaceClearanceWarning),
      boneSurfaceClearanceMm:savedRep?.boneSurfaceClearanceMm??null,
      boneSurfaceClearanceWarning:Boolean(savedRep?.boneSurfaceClearanceWarning),
      surfaceCrossingPoint:savedRep?.surfaceCrossingPoint??null,
      surfaceCrossingPoints:plate.userData.fitMesh.crossings,
      surfaceFit:savedRep?.surfaceFit??null,
      boneSupport:savedRep?.boneSupport??null,
      boneSupportSeats:Array.isArray(savedRep?.boneSupportSeats)?savedRep.boneSupportSeats:[],
      gingivaContactExemptions:Array.isArray(savedRep?.gingivaContactExemptions)?savedRep.gingivaContactExemptions:[],
      approximation:savedRep?.approximation??null,
      components:savedRep?.components??1,
      validationWarnings:Array.isArray(savedRep?.validationWarnings)?savedRep.validationWarnings:[],
      miniPillars:Array.isArray(savedRep?.miniPillars)?savedRep.miniPillars:[],
      construction:savedRep?.construction??null,
      restoredFromSave:true,
      componentDefinitions:null,
      clinicalReadiness:null,
      manufacturing:{printer:null,material:null,requiredToleranceMm:null,validated:false,purpose:'digital-manufacturing-candidate'},
      limitations:['Estrutura restaurada do salvamento sem recálculo automático.']
    };
    for(const seat of buildReport.miniPillars||[]){
      const pillar=miniPillars.find(item=>item.id===seat.id&&item.jaw===jawName);
      if(pillar&&Array.isArray(seat.position)&&Array.isArray(seat.normal)){
        pillar.previewPosition=seat.position;
        pillar.previewNormal=seat.normal;
      }
    }
    refreshMiniPillarMarkers();
    refreshMiniPillarList();
    updateCurveAdjustmentMarkers();
    updatePlacementGuide();
    updateSurfaceFitStatus();
    layers();
    renderImportedLayerList();
    applyClippingPlanes();
    validatePlatePlacement('Estrutura restaurada exatamente como foi salva. ');
    $('#plateStatus').textContent='Estrutura salva restaurada sem recálculo automático.';
    $('#buildPlate').textContent='Atualizar prévia';
    requestViewportRender();
    return true;
  }catch(error){
    geometry?.dispose();
    console.error('Falha ao restaurar STL salvo da estrutura.',error);
    return false;
  }
}
window.protese3D={scene,camera,renderer,orbit,viewport,mountDicomLayer,unmountDicomLayer,fitDicomLayer,getDicomLayer:()=>dicomLayer,hasDicomLayer:()=>Boolean(dicomLayer),hasAnatomyLayer:hasIntraoralScan,hasIntraoralScan,isUnitScaleConfirmed:()=>unitsConfirmed,setAnatomyLayerVisible,setIntraoralWorldMatrix,getIntraoralRoot,getIntraoralWorldMatrix,importSTLFile:file=>importSTL(file),importSTLLayers:(files,options)=>importSTLLayers(files,options),getIntraoralLayerObjects, getIntraoralFileNames, setDicomAlignmentMode, getCaseFiles:()=>{const base=currentSTLLayers.length?importedSTLLayers.map(entry=>({kind:'stl-layer',file:entry.file,role:entry.role,visible:entry.visible,opacity:entry.opacity,objectPath:entry.objectPath||null})):currentSTLProject?[{kind:'stl-single',file:new File([currentSTLProject.bytes],currentSTLProject.name,{type:'model/stl',lastModified:Date.now()}),objectPath:currentSTLProject.objectPath||null}]:[];const structureFile=serializeSavedStructureFile();if(structureFile)base.push({kind:'generated-structure',file:structureFile,role:'structure',visible:plate.userData.layerVisible!==false,opacity:plate.userData.layerOpacity??.95,objectPath:plate.userData.objectPath||null});return base;},restoreCaseAssets:async assets=>{restoredStructureAsset=assets.find(asset=>asset.kind==='generated-structure')||null;const dicom=assets.find(asset=>asset.kind==='dicom');if(dicom)await window.exoDicomPersistence?.openArchive(dicom.file,dicom.seriesIndex||0);const layers=assets.filter(asset=>asset.kind==='stl-layer');if(layers.length)await importSTLLayers(layers.map(asset=>asset.file),{savedLayers:layers});else{const single=assets.find(asset=>asset.kind==='stl-single');if(single)await importSTL(single.file,{sourceObjectPath:single.objectPath||null});}},getCaseState:()=>({version:2,hasPreview:Boolean(plate),savedStructure:serializeSavedStructureState(),planning:JSON.parse(stateSnapshot()),camera:{position:camera.position.toArray(),up:camera.up.toArray(),target:orbit.target.toArray()},view:{upper:upper.visible,lower:lower.visible,bones:$('#bonesToggle').checked,anatomyOpacity:$('#anatomyOpacity').value}}),restoreCaseState:async saved=>{if(!saved?.planning)return;const target={...saved.planning,epoch};undoStates=[stateSnapshot(),JSON.stringify(target)];undoIndex=0;restoreHistory(1);if(saved.camera){camera.position.fromArray(saved.camera.position||camera.position.toArray());camera.up.fromArray(saved.camera.up||camera.up.toArray());orbit.target.fromArray(saved.camera.target||orbit.target.toArray());orbit.update();}if(saved.view){$('#upperToggle').checked=Boolean(saved.view.upper);$('#lowerToggle').checked=Boolean(saved.view.lower);$('#bonesToggle').checked=Boolean(saved.view.bones);$('#anatomyOpacity').value=saved.view.anatomyOpacity||100;layers();}if(restoredStructureAsset?.file){await restoreSavedStructureMesh(restoredStructureAsset,saved.savedStructure);restoredStructureAsset=null;}else if(saved.hasPreview){$('#plateStatus').textContent='Planejamento salvo carregado. Clique em "Atualizar estrutura" para gerar a malha 3D.';$('#footerState').textContent='Planejamento carregado · clique em Atualizar estrutura para gerar';}},setCaseAssetPaths:manifest=>{const layerPaths=manifest.filter(item=>item.kind==='stl-layer');if(currentSTLLayers.length)layerPaths.forEach((item,index)=>{if(importedSTLLayers[index])importedSTLLayers[index].objectPath=item.objectPath;});else if(currentSTLProject)currentSTLProject.objectPath=manifest.find(item=>item.kind==='stl-single')?.objectPath||currentSTLProject.objectPath;const structureItem=manifest.find(item=>item.kind==='generated-structure');if(structureItem&&plate)plate.userData.objectPath=structureItem.objectPath;},setPatientContext:(patient,caseRecord)=>{const label=patient?.preferred_name||patient?.full_name;if(label){$('#caseName').textContent=`Paciente · ${label}`;$('#caseName').title=label;$('#caseStatus').textContent=[patient.record_code,caseRecord?.title].filter(Boolean).join(' · ')||'Planejamento ExoArc';}document.body.dataset.patientId=patient?.id||'';document.body.dataset.caseId=caseRecord?.id||'';document.body.dataset.patientRecordCode=patient?.record_code||'';document.body.dataset.patientName=patient?.preferred_name||patient?.full_name||'';}};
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
  const q=pin.quaternion,p=pin.position,offset=expectedScrewSeatOffset(pin);
  const cached=model.userData.previewSyncState;
  const seatCenter=seat?.center,seatAxis=seat?.axis;
  if(cached&&cached.plate===plate&&cached.x===p.x&&cached.y===p.y&&cached.z===p.z&&cached.qx===q.x&&cached.qy===q.y&&cached.qz===q.z&&cached.qw===q.w&&cached.offset===offset&&cached.seatCenter?.x===seatCenter?.x&&cached.seatCenter?.y===seatCenter?.y&&cached.seatCenter?.z===seatCenter?.z&&cached.seatAxis?.x===seatAxis?.x&&cached.seatAxis?.y===seatAxis?.y&&cached.seatAxis?.z===seatAxis?.z)return;
  model.userData.previewSyncState={plate,x:p.x,y:p.y,z:p.z,qx:q.x,qy:q.y,qz:q.z,qw:q.w,offset,seatCenter:seatCenter?seatCenter.clone():null,seatAxis:seatAxis?seatAxis.clone():null};
  const plannedPosition=seat?.anchor;
  pinPreviewDirection.copy(pinPreviewAxis).applyQuaternion(pin.quaternion);
  if(pin.userData.normalOverride)pinPreviewDirection.fromArray(pin.userData.normalOverride).normalize();
  if(!seat||seat.jaw!==pin.userData.jaw||pin.position.distanceToSquared(plannedPosition)>1e-4||
     pinPreviewDirection.dot(seat.axis)<.7){
    // Keep the screw head outside the structure thickness rather than resting on the gum.
    model.position.set(0,offset,0);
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
  const isCurrentPreview=plate&&plateSignature===signature();
  const showTiBases=$('#showTiBasesToggle')?.checked!==false;
  for(const [jaw,group] of Object.entries(miniPillarMarkers)){
    if(group.children.includes(transform.object))transform.detach();
    for(const child of [...group.children]){group.remove(child);disposeObject(child);}
    group.position.set(0,0,0);
    const tbGroup=tiBaseMarkers[jaw];
    for(const child of [...tbGroup.children]){tbGroup.remove(child);disposeObject(child);}
    tbGroup.position.set(0,0,0);
    for(const pillar of miniPillars.filter(item=>item.jaw===jaw)){
      const normalArray=pillar.normal||pillar.previewNormal;
      if(!Array.isArray(pillar.position||pillar.previewPosition)||!Array.isArray(normalArray))continue;
      const marker=new THREE.Group();marker.userData.miniPillarId=pillar.id;
      // Keep the selected pillar in its editable anatomy pose.  A generated
      // seat is useful for review, but it is not a stable transform target:
      // moving/rotating from that seat would apply the plate offset twice.
      const hasBuiltSeat=Boolean(isCurrentPreview&&Array.isArray(pillar.previewPosition)&&buildReport?.miniPillars?.some(item=>item.id===pillar.id));
      const activelyRotating=pillar===selectedMiniPillar&&['rotate','miniPillarRotate'].includes(tool);
      const built=Boolean(hasBuiltSeat&&!activelyRotating);
      const upright=$('#miniPillarUprightToggle')?.checked!==false;
      const effectiveNormalArray=(built&&Array.isArray(pillar.previewNormal))
        ?pillar.previewNormal
        :(upright?uprightMiniPillarNormal(jaw,Array.isArray(normalArray)?new THREE.Vector3(...normalArray):null).toArray():normalArray);
      const normal=new THREE.Vector3(...effectiveNormalArray).normalize();
      const anchor=pillar.position||pillar.previewPosition;
      const washerRise=Math.max(0,(Number($('#washerHeight').value)||0)-Math.min(.6,(Number($('#washerHeight').value)||0)*.75));
      const rise=(Number($('#plateOffset').value)||0)+(Number($('#plateThickness').value)||1.5)+washerRise;
      const top=Array.isArray(pillar.position)?new THREE.Vector3(...anchor).addScaledVector(normal,rise):new THREE.Vector3(...anchor);
      // Only switch to the raw anatomy pivot when actively rotating the pillar;
      // mere selection must keep the mini pillar seated identically inside its cup.
      const editPose=!built&&activelyRotating;
      const seatPos=editPose?new THREE.Vector3(...anchor):built&&pillar.previewPosition?new THREE.Vector3(...pillar.previewPosition):top;
      marker.position.copy(seatPos);
      marker.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),normal);
      const visualRoot=editPose?new THREE.Group():marker;
      if(editPose){visualRoot.position.y=rise;marker.add(visualRoot);}
      const isSelectedPillar=pillar===selectedMiniPillar;
      const titanium=isSelectedPillar
        ?new THREE.MeshPhysicalMaterial({color:0xffb703,emissive:0xff6d00,emissiveIntensity:.65,metalness:.48,roughness:.22,clearcoat:.35})
        :new THREE.MeshPhysicalMaterial({color:0xd2dce8,metalness:.93,roughness:.14,roughnessMap:metalMicrotexture,envMap:metalEnvironment,envMapIntensity:1.65,clearcoat:.24});
      const brightTitanium=isSelectedPillar
        ?new THREE.MeshPhysicalMaterial({color:0xffca3a,emissive:0xff6d00,emissiveIntensity:.72,metalness:.45,roughness:.18,clearcoat:.42})
        :new THREE.MeshPhysicalMaterial({color:0xe8eff7,metalness:.94,roughness:.10,roughnessMap:metalMicrotexture,envMap:metalEnvironment,envMapIntensity:1.85,clearcoat:.30});
      const cupMaterial=new THREE.MeshPhysicalMaterial({color:0xc8d2df,metalness:.88,roughness:.18,roughnessMap:metalMicrotexture,envMap:metalEnvironment,envMapIntensity:1.45,side:THREE.DoubleSide});
      const visual=miniPillarVisualProfiles(pillar);
      const lathe=profile=>new THREE.LatheGeometry(profile.map(([radius,y])=>new THREE.Vector2(radius,y)),64);
      // Always render the complete prefabricated mini-pillar (Photo 1 + Drawing 2)
      // unchanged whether the structure is generated or selected:
      // flat anti-rotational lug (Ø4.00 / 3.40 mm) + neck (Ø2.50 mm) +
      // collar (Ø4.80 mm) + conical head + M1.4 central bore.
      const neckH=visual.neckHeightMm||.9;
      const lugH=visual.lugHeightMm||1.35;
      const footOffset=neckH+lugH;
      const pillarBody=new THREE.Group();
      pillarBody.position.y=footOffset;
      visualRoot.add(pillarBody);

      const cone=new THREE.Mesh(lathe(visual.crown),brightTitanium);cone.userData.miniPillarId=pillar.id;pillarBody.add(cone);
      const boreDark=new THREE.MeshStandardMaterial({color:0x1b2129,metalness:.35,roughness:.75});
      const boreCap=new THREE.Mesh(new THREE.CylinderGeometry(.68,.68,.35,24),boreDark);
      boreCap.position.y=(visual.exposedHeightMm||pillar.height)-.22;boreCap.userData.miniPillarId=pillar.id;pillarBody.add(boreCap);
      if(visual.neck){
        const neckMesh=new THREE.Mesh(lathe(visual.neck),titanium);
        neckMesh.userData.miniPillarId=pillar.id;
        pillarBody.add(neckMesh);
      }
      const cupInnerLimit=$('#miniPillarCupStandard')?.checked?1.90:1.78;
      const lugR=Math.min(cupInnerLimit,(visual.lugDiameterMm||4)/2-.12);
      const flatHalf=Math.min(lugR-.12,(visual.lugFlatWidthMm||3.4)/2-.08);
      const arcAngle=Math.acos(Math.min(1,flatHalf/lugR));
      const lugShape=new THREE.Shape();
      lugShape.absarc(0,0,lugR,-arcAngle,arcAngle,false);
      lugShape.absarc(0,0,lugR,Math.PI-arcAngle,Math.PI+arcAngle,false);
      lugShape.closePath();
      const lugGeo=new THREE.ExtrudeGeometry(lugShape,{depth:lugH,bevelEnabled:true,bevelThickness:.05,bevelSize:.05,bevelSegments:2,curveSegments:24});
      lugGeo.rotateX(Math.PI/2);
      const lugMesh=new THREE.Mesh(lugGeo,brightTitanium);
      lugMesh.position.y=-neckH;
      lugMesh.userData.miniPillarId=pillar.id;
      pillarBody.add(lugMesh);
      if(isSelectedPillar){
        const haloR=Math.max(2.6,(visual.collarDiameterMm||4.8)/2+.55);
        const halo=new THREE.Mesh(new THREE.TorusGeometry(haloR,.24,14,48),new THREE.MeshBasicMaterial({color:0xffd166,transparent:true,opacity:.95}));
        halo.rotation.x=Math.PI/2;
        halo.position.y=(visual.collarHeightMm||1.25)*.5;
        halo.userData.miniPillarId=pillar.id;
        halo.userData.selectionHalo=true;
        pillarBody.add(halo);
      }

      const canvas=document.createElement('canvas');canvas.width=192;canvas.height=96;
      const ctx=canvas.getContext('2d');ctx.fillStyle=isSelectedPillar?'rgba(255,176,32,.98)':'rgba(214,224,233,.88)';ctx.beginPath();ctx.roundRect(8,8,176,80,38);ctx.fill();
      ctx.strokeStyle=isSelectedPillar?'#fff8dc':'rgba(49,70,91,.8)';ctx.lineWidth=isSelectedPillar?5:3;ctx.stroke();ctx.fillStyle=isSelectedPillar?'#24100d':'#172b44';ctx.font='800 38px system-ui,sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(`MP ${pillar.id}`,96,51);
      const label=new THREE.Sprite(new THREE.SpriteMaterial({map:new THREE.CanvasTexture(canvas),transparent:true,depthTest:false,depthWrite:false}));
      label.position.y=footOffset+(visual.exposedHeightMm||pillar.height)+1.6;label.scale.set(2.6,1.3,1);label.renderOrder=37;label.userData.miniPillarId=pillar.id;label.userData.miniPillarNumberLabel=true;visualRoot.add(label);
      group.add(marker);
      // Photo 4 realistic TiBase seated on the mini-pillar conical head (or
      // official Singular STL if the user imported one).
      if(showTiBases){
        const tbHolder=new THREE.Group();
        tbHolder.position.copy(editPose?top:seatPos);
        tbHolder.quaternion.copy(marker.quaternion);
        const tbStartY=footOffset+(visual.collarHeightMm||1.25);
        const sandblastedTi=new THREE.MeshPhysicalMaterial({color:0x666e77,metalness:.72,roughness:.44,roughnessMap:metalMicrotexture,envMap:metalEnvironment,envMapIntensity:1.15,clearcoat:.06,side:THREE.DoubleSide});
        if(singularTiBaseGeometry){
          const customMesh=new THREE.Mesh(singularTiBaseGeometry.clone(),sandblastedTi);
          customMesh.position.y=tbStartY;
          tbHolder.add(customMesh);
        }else if(visual.tibase){
          const tbMesh=new THREE.Mesh(lathe(visual.tibase),sandblastedTi);
          tbMesh.position.y=tbStartY;
          tbHolder.add(tbMesh);
          const rimGeo=new THREE.TorusGeometry(Math.max(1.5,visual.tibaseDiameterMm/2-.18),.10,12,48);
          rimGeo.rotateX(Math.PI/2);
          const rimMesh=new THREE.Mesh(rimGeo,brightTitanium);
          rimMesh.position.y=tbStartY+.06;
          tbHolder.add(rimMesh);
        }
        tbGroup.add(tbHolder);
      }
    }
  }
  applyComponentLayers();
}
function refreshMiniPillarList(){
  const list=$('#miniPillarList');if(!list)return;list.replaceChildren();
  if(!miniPillars.length){list.textContent='Nenhum mini pilar posicionado.';}
  for(const pillar of miniPillars){const button=document.createElement('button');button.type='button';button.className='pin-row'+(pillar===selectedMiniPillar?' selected':'');button.textContent=`Mini pilar ${pillar.id} · ${pillar.jaw==='lower'?'inferior':'superior'} · ${pillar.height.toFixed(1).replace('.',',')} mm`;button.onclick=()=>selectMiniPillar(pillar);list.append(button);}
  const fields=$('#miniPillarFields');fields.hidden=!selectedMiniPillar;
  if(selectedMiniPillar){$('#miniPillarSelection').textContent=`Mini pilar ${selectedMiniPillar.id}`;$('#miniPillarHeight').value=selectedMiniPillar.height;$('#miniPillarBase').value=selectedMiniPillar.baseDiameter;$('#miniPillarTop').value=selectedMiniPillar.topDiameter;}
  syncSelectedComponentActions();
}
 function miniPillarMarkerFor(pillar=selectedMiniPillar){return pillar?miniPillarMarkers[pillar.jaw].children.find(item=>item.userData.miniPillarId===pillar.id):null;}
 function prepareMiniPillarEditing(){if(!selectedMiniPillar)return;selectedMiniPillar.previewPosition=null;selectedMiniPillar.previewNormal=null;refreshMiniPillarMarkers();}
function selectMiniPillar(pillar){selectPin(null);selectedMiniPillar=pillar;refreshMiniPillarList();refreshMiniPillarMarkers();syncSelectedComponentActions();if(['miniPillarRotate','rotate'].includes(tool)){const marker=miniPillarMarkerFor(pillar);if(marker){transform.setMode('rotate');transform.attach(marker);}}showInspectorTab('pins');safeRefreshPlanningReview();}
function markMiniPillarsPending(){
  if(platePlacement.lengthSq()>0){platePlacement.set(0,0,0);syncPlateControls();}
  if(buildReport)delete buildReport.export;
  for(const id of ['exportPlate','exportStudyPlate','exportReport','exportProtocol','exportReviewPackage'])if($('#'+id))$('#'+id).disabled=true;
  $('#buildPlate').textContent='Gerar estrutura';$('#plateStatus').textContent=miniPillars.length?'Mini pilares posicionados na anatomia. Gere a estrutura seguindo esses pontos.':'Mini pilar excluído. Gere a estrutura novamente para atualizar os encaixes.';
  $('#footerState').textContent=miniPillars.length?'Mini pilares pendentes de geração':'Estrutura pendente de nova geração';$('#footerState').classList.add('warning');
  if($('#surfaceFitStatus')){$('#surfaceFitStatus').textContent=miniPillars.length?'Gere a estrutura depois de posicionar os mini pilares.':'Gere a estrutura para atualizar os encaixes após a exclusão.';$('#surfaceFitStatus').className='geometry-status warning';}
  refreshMiniPillarMarkers();
  updatePlacementGuide();refreshMiniPillarList();checkpoint();
  // Keep the last valid mesh visible while the worker prepares the updated
  // geometry.  The debounced live build below replaces it atomically.
  scheduleLiveBuild();
}
function uprightMiniPillarNormal(jaw,fallback=null){
  // Compute the true occlusal plane normal of the dental arch using Newell's
  // method across all arch points (screws + mini pillars). This is invariant
  // to how the STL was oriented in the scanner and keeps every mini pillar
  // strictly parallel to one another and perpendicular to the arch plane.
  const jawPins=pins.filter(p=>p.userData.jaw===jaw);
  const jawPillars=miniPillars.filter(p=>p.jaw===jaw&&Array.isArray(p.position));
  const refNormal=new THREE.Vector3();
  for(const pin of jawPins){
    const axis=pin.userData.normalOverride
      ?new THREE.Vector3(...pin.userData.normalOverride).normalize()
      :new THREE.Vector3(0,1,0).applyQuaternion(pin.quaternion).normalize();
    refNormal.add(axis);
  }
  if(refNormal.lengthSq()<1e-4&&fallback)refNormal.copy(fallback);
  if(refNormal.lengthSq()<1e-4&&Array.isArray(viewBasis?.top))refNormal.fromArray(viewBasis.top);
  if(refNormal.lengthSq()<1e-4)refNormal.set(0,1,0);
  refNormal.normalize();

  const archPts=[
    ...jawPins.map(p=>p.position.clone()),
    ...jawPillars.map(p=>new THREE.Vector3(...p.position))
  ];
  if(archPts.length>=3){
    const centroid=new THREE.Vector3();
    for(const pt of archPts)centroid.add(pt);
    centroid.divideScalar(archPts.length);
    // Order points angularly around the arch centroid in the refNormal plane
    // so Newell's cross-product sum never cancels out.
    const tmp=Math.abs(refNormal.x)<.9?new THREE.Vector3(1,0,0):new THREE.Vector3(0,1,0);
    const u=new THREE.Vector3().crossVectors(refNormal,tmp).normalize();
    const v=new THREE.Vector3().crossVectors(refNormal,u).normalize();
    const ordered=archPts
      .map(pt=>({pt,angle:Math.atan2(pt.clone().sub(centroid).dot(v),pt.clone().sub(centroid).dot(u))}))
      .sort((a,b)=>a.angle-b.angle)
      .map(item=>item.pt);
    const planeNormal=new THREE.Vector3();
    for(let i=0;i<ordered.length;i++){
      const a=ordered[i].clone().sub(centroid);
      const b=ordered[(i+1)%ordered.length].clone().sub(centroid);
      planeNormal.add(new THREE.Vector3().crossVectors(a,b));
    }
    if(planeNormal.lengthSq()>1e-3){
      planeNormal.normalize();
      if(planeNormal.dot(refNormal)<0)planeNormal.negate();
      return planeNormal;
    }
  }
  return refNormal;
}
function placeMiniPillar(hit,ray){
  const jaw=hit.object.userData.jaw;
  const jawGroup=jaw==='upper'?upper:lower;
  const position=jawGroup.worldToLocal(hit.point.clone());
  const worldNormal=hit.face.normal.clone().applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(hit.object.matrixWorld)).normalize();
  if(worldNormal.dot(ray.ray.direction)>0)worldNormal.negate();
  const surfaceNormal=worldNormal.transformDirection(jawGroup.matrixWorld.clone().invert()).normalize();
  const normal=$('#miniPillarUprightToggle')?.checked!==false?uprightMiniPillarNormal(jaw,surfaceNormal):surfaceNormal;
  const location={position:position.toArray(),normal:normal.toArray()};
  if(tool==='miniPillarMove'&&selectedMiniPillar?.jaw!==jaw){toast('Reposicione o mini pilar na mesma arcada.');return;}
  const target=new THREE.Vector3(...location.position);
  if(miniPillars.some(item=>item.jaw===jaw&&item!==selectedMiniPillar&&item.position&&target.distanceTo(new THREE.Vector3(...item.position))<.3)){toast('Já existe um mini pilar neste ponto.');return;}
  if(pins.some(pin=>pin.userData.jaw===jaw&&target.distanceTo(pin.position)<.3)){toast('Já existe um parafuso neste ponto.');return;}
  if(tool==='miniPillarMove'&&selectedMiniPillar){Object.assign(selectedMiniPillar,location,{previewPosition:null,previewNormal:null});markMiniPillarsPending();setTool('select');toast('Mini pilar reposicionado. Atualizando a estrutura…');return;}
  if(miniPillars.filter(item=>item.jaw===jaw).length>=12){toast('Limite de 12 mini pilares por arcada.');return;}
  const pillar={id:++miniPillarSerial,jaw,...location,height:3,baseDiameter:4.8,topDiameter:4,previewPosition:null,previewNormal:null};
  miniPillars.push(pillar);selectMiniPillar(pillar);markMiniPillarsPending();setTool('miniPillar');toast(`Mini pilar ${pillar.id} marcado na anatomia. Atualizando a estrutura quando houver dois parafusos.`);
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
    const screw=new THREE.Mesh(fitted,pinMaterial.clone());screw.userData.bmf24Screw=true;model.add(screw);syncScrewPreview(pin);highlight();applyComponentLayers();requestViewportRender();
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
  const canvas=document.createElement('canvas');canvas.width=canvas.height=128;const context=canvas.getContext('2d');context.fillStyle='rgba(133,59,36,.86)';context.beginPath();context.arc(64,64,47,0,Math.PI*2);context.fill();context.strokeStyle='rgba(255,244,226,.72)';context.lineWidth=3;context.stroke();context.fillStyle='white';context.font='bold 52px sans-serif';context.textAlign='center';context.textBaseline='middle';context.fillText(String(pin.userData.number),64,67);const sprite=new THREE.Sprite(new THREE.SpriteMaterial({map:new THREE.CanvasTexture(canvas),depthTest:false,depthWrite:false,transparent:true}));sprite.scale.set(3.5,3.5,1);sprite.position.y=4.3;sprite.renderOrder=36;sprite.userData.pinNumberLabel=true;sprite.visible=$('#showPinNumbers')?.checked??true;pin.add(sprite);
  const specCanvas=document.createElement('canvas');specCanvas.width=640;specCanvas.height=96;const specContext=specCanvas.getContext('2d');specContext.fillStyle='rgba(22,12,10,.9)';specContext.beginPath();specContext.roundRect(4,8,632,80,16);specContext.fill();specContext.fillStyle='#fff7f2';specContext.font='700 30px Segoe UI,Arial,sans-serif';specContext.textAlign='center';specContext.textBaseline='middle';specContext.fillText(screwDisplayLabel(pin),320,48);const specSprite=new THREE.Sprite(new THREE.SpriteMaterial({map:new THREE.CanvasTexture(specCanvas),depthTest:false,transparent:true}));specSprite.scale.set(10,1.5,1);specSprite.position.set(0,7,0);specSprite.userData.pinSpecLabel=true;specSprite.visible=pin===selected;pin.add(specSprite);highlight();applyComponentLayers();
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
function applyScrewPreset(value){if(!selected||value==='custom')return;const preset=resolveScrewPreset(value);if(!preset)return;selected.userData.diameter=preset.diameter;selected.userData.length=preset.length;selected.userData.screwType='BMF24';selected.userData.screwPreset=value;selected.userData.screwCatalogCode=preset.entry?.code||null;pinGeometry(selected);syncFields();refreshList();scheduleLiveBuild();checkpoint();toast(preset.entry?`${preset.entry.label} selecionado.`:'Medida de parafuso atualizada.');}
function applyPinHeight(pin){const base=pin.userData.basePosition instanceof THREE.Vector3?pin.userData.basePosition:new THREE.Vector3().fromArray(pin.userData.basePosition||pin.position.toArray());pin.userData.basePosition=base.clone();pin.position.copy(heightPosition(base,pin.quaternion,pin.userData.heightOffset||0));}
function syncPinBase(pin){const offset=Number(pin.userData.heightOffset)||0;const axis=new THREE.Vector3(0,1,0).applyQuaternion(pin.quaternion).normalize();pin.userData.basePosition=pin.position.clone().sub(axis.multiplyScalar(offset));}
function addPin(hit,ray=null,{recordHistory=true}={}){if(!unitsConfirmed){guideUnitConfirmation();return;}const jaw=hit.object.userData.jaw==='lower'?lower:upper;const preset=resolveScrewPreset($('#screwInsertPreset')?.value||'catalog:2424034')||{entry:screwCatalogByCode.get('2424034'),diameter:2.4,length:12,value:'catalog:2424034'};const pin=new THREE.Group();pin.userData={number:++serial,length:preset.length,diameter:preset.diameter,jaw:hit.object.userData.jaw,heightOffset:0,screwType:'BMF24',screwPreset:preset.value,screwCatalogCode:preset.entry?.code||null};jaw.add(pin);pin.position.copy(jaw.worldToLocal(hit.point.clone()));pin.userData.basePosition=pin.position.clone();const normal=hit.face.normal.clone().applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(hit.object.matrixWorld)).normalize();if(ray&&normal.dot(ray.ray.direction)>0)normal.negate();const q=new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,1,0),normal);pin.quaternion.copy(jaw.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(q));pins.push(pin);pinGeometry(pin);selectPin(pin);showInspectorTab('pins');scheduleLiveBuild();if(recordHistory)checkpoint();toast('Parafuso '+pin.userData.number+' inserido · '+screwDisplayLabel(pin)+'.');}
function syncPinSpecLabels(){for(const p of pins){const label=p.children.find(child=>child.userData?.pinSpecLabel);if(label)label.visible=p===selected&&$('#showPinNumbers').checked&&!$('#isolatePlate').checked;}}
function highlight(){
  for(const p of pins){
    const isSel=p===selected;
    p.traverse(m=>{
      if(!m.isMesh||m.userData?.selectionHalo)return;
      const mat=m.material;
      if(!mat)return;
      if(mat.color){
        if(m.userData.baseColorHex===undefined)m.userData.baseColorHex=mat.color.getHex();
        mat.color.setHex(isSel?0xffb703:m.userData.baseColorHex);
      }
      if(mat.emissive){
        mat.emissive.setHex(isSel?0xff6d00:0x000000);
        if('emissiveIntensity' in mat)mat.emissiveIntensity=isSel?.65:0;
      }
    });
    let halo=p.children.find(c=>c.userData?.selectionHalo);
    if(isSel&&!halo){
      const radius=Math.max(1.8,((p.userData.diameter||2.4)/2)*1.35+.75);
      halo=new THREE.Mesh(new THREE.TorusGeometry(radius,.22,14,48),new THREE.MeshBasicMaterial({color:0xffd166,transparent:true,opacity:.95}));
      halo.rotation.x=Math.PI/2;
      halo.position.y=.18;
      halo.userData.selectionHalo=true;
      p.add(halo);
    }else if(!isSel&&halo){
      p.remove(halo);
      disposeObject(halo);
    }
    const numLabel=p.children.find(c=>c.userData?.pinNumberLabel);
    if(numLabel?.material?.color)numLabel.material.color.setHex(isSel?0xffe082:0xffffff);
  }
  syncPinSpecLabels();
  requestViewportRender();
}
function notifyPinSelection(){
 if(!selected){window.dispatchEvent(new CustomEvent('exo3d-pin-selection',{detail:null}));return;}
 scene.updateMatrixWorld(true);
 const entry=new THREE.Vector3();selected.getWorldPosition(entry);
 const orientation=new THREE.Quaternion();selected.getWorldQuaternion(orientation);
 const axis=new THREE.Vector3(0,-1,0).applyQuaternion(orientation).normalize();
 const tip=entry.clone().addScaledVector(axis,Number(selected.userData.length)||12);
 window.dispatchEvent(new CustomEvent('exo3d-pin-selection',{detail:{number:selected.userData.number,entry:entry.toArray(),tip:tip.toArray()}}));
}
 function selectPin(p){if(tool==='plateMove')setTool('select');const hadMiniPillar=Boolean(selectedMiniPillar);selected=p;selectedMiniPillar=null;transform.detach();if(p&&['move','rotate'].includes(tool)){transform.setMode(tool==='move'?'translate':'rotate');transform.attach(p);}highlight();if(hadMiniPillar)refreshMiniPillarMarkers();refreshList();refreshMiniPillarList();syncFields();syncSelectedComponentActions();safeRefreshPlanningReview();if(!p)notifyPinSelection();}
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
function syncSelectedComponentActions(){
  const card=$('#selectedComponentActions'),label=$('#selectedComponentLabel'),action=$('#deleteSelectedComponent');
  const component=selected||selectedMiniPillar;
  const toolbarDelete=$('#deleteSelectedTool');
  if(toolbarDelete){
    toolbarDelete.hidden=!component;
    const name=selected?'parafuso':'mini pilar';
    toolbarDelete.setAttribute('aria-label',`Excluir ${name} selecionado`);
    toolbarDelete.title=`Excluir ${name} selecionado`;
  }
  if(!card||!label||!action)return;
  card.hidden=!component;
  if(!component)return;
  const isPin=Boolean(selected);
  label.textContent=isPin?`Parafuso ${selected.userData.number}`:`Mini pilar ${selectedMiniPillar.id}`;
  action.textContent=isPin?'Excluir parafuso':'Excluir mini pilar';
  action.setAttribute('aria-label',`Excluir ${isPin?'parafuso':'mini pilar'} selecionado`);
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
   $('#viewportHint').textContent={select:'Clique em um parafuso ou mini pilar para selecionar · arraste para girar em 360°',screw:'Clique na superfície para inserir um parafuso',miniPillar:'Clique na anatomia para posicionar um mini pilar · repita para adicionar outros',miniPillarMove:'Clique na nova posição do mini pilar na anatomia',miniPillarRotate:'Arraste os arcos para inclinar o mini pilar; a estrutura será recalculada depois',move:'Arraste os eixos · ajuste fino nos campos X, Y, Z',rotate:editingMiniPillar?'Arraste os arcos para inclinar o mini pilar':'Arraste os arcos para inclinar o parafuso',reposition:editingMiniPillar?'Clique ou arraste na anatomia para mover o mini pilar':'Clique ou arraste sobre a mesma arcada · Esc cancela',plateMove:'Arraste os eixos da estrutura · ajuste fino nos campos X, Y, Z',ruler:'Clique no ponto A e no ponto B para medir distância linear',diameter:'Passe o mouse sobre qualquer parte circular (estrutura, parafuso, mini pilar ou TiBase) para medir o Ø'}[t]||'';
   if(t!=='diameter'&&typeof hideDiameterGauge==='function')hideDiameterGauge();
   if($('#diameterToolBtn'))$('#diameterToolBtn').setAttribute('aria-pressed',String(t==='diameter'));
   syncScrewInsertDock();
 }
const setEditingTool=setTool;
setTool=function(next){
  if(next==='move'&&selected&&hasManualCurveEdits()){
    confirmCurveResetIfNeeded(`mover o Parafuso ${selected.userData.number}`).then(ok=>{if(ok)setTool('move');});
    return;
  }
  if(tool==='curvePick'&&curvePickStart&&next!=='curvePick')clearCurveMarkers();
  setEditingTool(next);
  $('#pickCurvePoint')?.setAttribute('aria-pressed',String(next==='curvePick'));
  syncRulerMode();
  if(typeof syncPlacementGhostTool==='function')syncPlacementGhostTool();
  const hint=$('#viewportHint');
  if(hint){if(tool==='ruler')hint.textContent='Clique em dois pontos para medir';hint.textContent+=' · Ctrl + arraste para mover a visão';}
};
function visibleSurface(m){for(let n=m;n;n=n.parent)if(!n.visible)return false;return true;}
function planningSurfaces(){
  const list=[];
  if(gingivaThicknessMapActive&&gingivaThicknessOverlay?.visible)list.push(gingivaThicknessOverlay);
  if(importedSTLLayers.length){
    for(const entry of importedSTLLayers){
      if(!entry?.mesh)continue;
      if(['nerve','fasteners'].includes(entry.role))continue;
      if(gingivaThicknessMapActive&&gingivaThicknessOverlay?.visible&&gingivaThicknessMapData?.mesh===entry.mesh)continue;
      list.push(entry.mesh);
    }
    return list;
  }
  return list.length?list:surfaces.filter(mesh=>mesh.userData.planningSurface!==false);
}
let down=null;
let pointerRayEvent=null,pointerRayCached=null;
function pointerRay(e){if(pointerRayEvent===e&&pointerRayCached)return pointerRayCached;const rect=renderer.domElement.getBoundingClientRect();scene.updateMatrixWorld(true);const ray=new THREE.Raycaster();ray.setFromCamera(new THREE.Vector2((e.clientX-rect.left)/rect.width*2-1,-(e.clientY-rect.top)/rect.height*2+1),camera);pointerRayEvent=e;pointerRayCached=ray;return ray;}
function hideGingivaHoverGuide(){if(gingivaHoverGuide?.visible){gingivaHoverGuide.visible=false;requestViewportRender();}const readout=$('#gingivaHoverReadout');if(readout)readout.hidden=true;}
function gingivaRaycastMesh(jaw){
  const cached=gingivaRaycastMeshes[jaw];
  if(cached?.geometry?.attributes?.position?.count&&surfaces.includes(cached))return cached;
  const mesh=surfaces.find(candidate=>{
    if(candidate.userData.jaw!==jaw)return false;
    const role=String(candidate.userData.layerRole||'').toLowerCase(),name=String(candidate.name||'').toLowerCase();
    return candidate.userData.anatomyType==='gingiva'||role==='gingiva'||/gum|gingiv|gengiva|mucosa/.test(name);
  })||null;
  gingivaRaycastMeshes[jaw]=mesh;
  return mesh;
}
function raycastGingivaMesh(ray,mesh){
  if(!mesh?.geometry?.attributes?.position?.count)return null;
  const wasVisible=mesh.visible;
  // Hidden source meshes still define the registered surface; raycasting them
  // directly avoids falling back to a coarse nearest-vertex approximation.
  mesh.visible=true;
  mesh.updateWorldMatrix(true,false);
  const hit=ray.intersectObject(mesh,false)[0]||null;
  mesh.visible=wasVisible;
  return hit;
}
function raycastGingivaReference(ray,reference){
  return raycastGingivaMesh(ray,reference?.mesh);
}
function nearestGingivaPointToRay(ray,reference){
  if(!reference?.positions?.length)return null;
  let best=null,bestDistance=Infinity;
  const origin=ray.ray.origin,direction=ray.ray.direction;
  for(let index=0;index+2<reference.positions.length;index+=3){
    const point=new THREE.Vector3(reference.positions[index],reference.positions[index+1],reference.positions[index+2]);
    const along=Math.max(0,point.clone().sub(origin).dot(direction));
    const projected=origin.clone().addScaledVector(direction,along);
    const distance=point.distanceToSquared(projected);
    if(distance<bestDistance){bestDistance=distance;best={position:[point.x,point.y,point.z],normal:reference.normals?.length?[reference.normals[index],reference.normals[index+1],reference.normals[index+2]]:null};}
  }
  return best;
}
function updateGingivaHoverGuide(e){
  // Orbit rotation must stay on the fast path.  Raycasting the full gingiva
  // mesh while the pointer is held competes with TrackballControls and makes
  // the camera feel stuck on dense clinical scans.
  if(!gingivaThicknessMapActive||surfaceDrag||transform.dragging||e.buttons){hideGingivaHoverGuide();return;}
  const ray=pointerRay(e),targets=gingivaThicknessOverlay?.visible?[gingivaThicknessOverlay]:planningSurfaces().filter(visibleSurface);
  // Always resolve the cursor against the gingiva surface itself first. The
  // scene can contain DICOM, bone and other translucent layers that occlude
  // the regular target list; using that first hit made the yellow guide snap
  // to a nearby sampled vertex instead of the exact point under the pointer.
  const directCandidates=['lower','upper'].map(jaw=>{
    const overlay=gingivaThicknessOverlay?.visible&&gingivaThicknessOverlay.userData.jaw===jaw?gingivaThicknessOverlay:null;
    const sourceMesh=gingivaRaycastMesh(jaw);
    return {jaw,hit:overlay?ray.intersectObject(overlay,false)[0]||null:raycastGingivaMesh(ray,sourceMesh)};
  }).filter(candidate=>candidate.hit).sort((a,b)=>a.hit.distance-b.hit.distance);
  let direct=directCandidates[0]||null;
  const dicomSurface=dicomLayer?.mesh?findDicomSurface(dicomLayer.mesh):null;
  const dicomCursorHit=dicomLayer?.mesh?.visible&&dicomSurface
    ?ray.intersectObject(dicomSurface,true)[0]||null
    :null;
  let hit=direct?.hit||ray.intersectObjects(targets,false)[0],approximate=false,hitJaw=direct?.jaw||null;
  const measurementHit=direct?.hit||null;
  // In the DICOM-only view the visible surface is not the hidden STL mesh.
  // Keep the measured segment from the registered gingiva, but translate its
  // rendered endpoints by the exact DICOM hit so the marker sits under the
  // cursor instead of exposing the registration offset to the user.
  if(dicomCursorHit&&direct&&!gingivaThicknessOverlay?.visible&&!targets.some(visibleSurface)){
    // Preserve the actual registered endpoints rather than moving them to the cursor.
    hit=dicomCursorHit;
    hitJaw=direct.jaw;
  }
  // When the CT volume is drawn above the intraoral STL, the ray can hit the
  // DICOM mesh first even though the user is visibly pointing at the gingiva.
  // Keep the interaction predictable: first recover the real gingiva
  // intersection along the same cursor ray, without requiring layer toggles.
  // Only if that surface cannot be raycast do we use a sampled point on the
  // ray as an explicitly approximate fallback.
  if(!hit&&dicomLayer?.mesh?.visible){
    const dicomHit=dicomCursorHit||ray.intersectObject(dicomLayer.mesh,true)[0];
    if(dicomHit){
      if(!direct){hit=dicomHit;approximate=true;}
    }
  }
  if(!hit){hideGingivaHoverGuide();return;}
  let jawName=hitJaw||hit.object.userData.jaw||gingivaThicknessMapData?.jaw||$('#plateJaw')?.value||'lower';
  if(approximate&&!hit.object.userData.jaw&&!gingivaThicknessMapData?.jaw){
    const candidates=['lower','upper'].map(jaw=>({jaw,outer:externalGingivaReference(jaw)})).filter(candidate=>candidate.outer?.positions?.length);
    const closest=candidates.map(candidate=>({jaw:candidate.jaw,point:nearestPlanningOuter(candidate.outer,hit.point)})).filter(candidate=>candidate.point).sort((a,b)=>new THREE.Vector3(...a.point.position).distanceToSquared(hit.point)-new THREE.Vector3(...b.point.position).distanceToSquared(hit.point))[0];
    if(closest)jawName=closest.jaw;
  }
  const ref=planningReference(jawName);
  if(!ref.innerPositions.length||!ref.outer?.positions?.length){hideGingivaHoverGuide();return;}
  let outerPoint=(measurementHit||hit).point.clone(),normal;
  if(approximate){
    const nearest=nearestPlanningOuter(ref.outer,outerPoint);
    if(!nearest){hideGingivaHoverGuide();return;}
    outerPoint.fromArray(nearest.position);
    normal=nearest.normal?new THREE.Vector3(...nearest.normal).normalize():new THREE.Vector3(0,1,0);
  }else{
    const normalHit=measurementHit||hit;
    normal=normalHit.face.normal.clone().applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(normalHit.object.matrixWorld)).normalize();
  }
  if(approximate){
    const nearest=nearestGingivaPointToRay(ray,ref.outer);
    if(nearest){
      outerPoint.fromArray(nearest.position);
      normal=nearest.normal?new THREE.Vector3(...nearest.normal).normalize():normal;
    }
  }
  const exactMapSample=gingivaThicknessMapData?.jaw===jawName
    ? gingivaThicknessMapData.result.samples.find(({position:p})=>Math.hypot(p[0]-outerPoint.x,p[1]-outerPoint.y,p[2]-outerPoint.z)<1e-5)
    : null;
  const local=measureGingivaPoint({outerPosition:exactMapSample?.position||outerPoint.toArray(),outerNormal:exactMapSample?exactMapSample.outerNormal:normal.toArray(),innerPositions:ref.innerPositions});
  if(exactMapSample)outerPoint.fromArray(exactMapSample.position);
  if(local.status!=='measured'||!local.innerPosition){hideGingivaHoverGuide();return;}
  if(!gingivaHoverGuide){
    gingivaHoverGuide=new THREE.Group();gingivaHoverGuide.name='gingiva-thickness-hover';
    const line=new THREE.Line(new THREE.BufferGeometry(),new THREE.LineBasicMaterial({color:0xf5d04d,transparent:true,opacity:.98,depthTest:false}));line.userData.hoverLine=true;line.renderOrder=100;gingivaHoverGuide.add(line);
    const measure=new THREE.Mesh(new THREE.CylinderGeometry(.22,.22,1,12),new THREE.MeshBasicMaterial({color:0xf5d04d,transparent:true,opacity:.98,depthTest:false}));measure.userData.hoverMeasure=true;measure.renderOrder=101;gingivaHoverGuide.add(measure);
    const outerMarker=new THREE.Mesh(new THREE.SphereGeometry(.48,16,12),new THREE.MeshBasicMaterial({color:0xfff0a1,depthTest:false}));outerMarker.userData.hoverOuterMarker=true;outerMarker.renderOrder=102;gingivaHoverGuide.add(outerMarker);
    const innerMarker=new THREE.Mesh(new THREE.SphereGeometry(.52,16,12),new THREE.MeshBasicMaterial({color:0xf5d04d,depthTest:false}));innerMarker.userData.hoverMarker=true;innerMarker.renderOrder=102;gingivaHoverGuide.add(innerMarker);
    scene.add(gingivaHoverGuide);
  }
  const renderOuterPoint=outerPoint.clone();
  const inner=new THREE.Vector3(...local.innerPosition);
  const line=gingivaHoverGuide.children.find(child=>child.userData.hoverLine),measure=gingivaHoverGuide.children.find(child=>child.userData.hoverMeasure),outerMarker=gingivaHoverGuide.children.find(child=>child.userData.hoverOuterMarker),marker=gingivaHoverGuide.children.find(child=>child.userData.hoverMarker),segment=inner.clone().sub(renderOuterPoint),distance=segment.length();
  line.geometry.setAttribute('position',new THREE.Float32BufferAttribute([...renderOuterPoint.toArray(),...inner.toArray()],3));line.geometry.computeBoundingSphere();measure.position.copy(renderOuterPoint).add(inner).multiplyScalar(.5);measure.scale.set(1,Math.max(distance,.01),1);measure.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),segment.normalize());outerMarker.position.copy(renderOuterPoint);marker.position.copy(inner);gingivaHoverGuide.visible=true;
  const readout=$('#gingivaHoverReadout'),value=$('#gingivaHoverReadoutValue'),source=$('#gingivaHoverReadoutSource');if(readout&&value){const rect=renderer.domElement.getBoundingClientRect(),left=Math.max(10,Math.min(rect.width-230,e.clientX-rect.left)),top=Math.max(10,Math.min(rect.height-116,e.clientY-rect.top));readout.style.left=`${left}px`;readout.style.top=`${top}px`;value.textContent=`${local.thicknessMm.toFixed(2).replace('.',',')} mm`;if(source)source.textContent=`${approximate?'Ponto próximo na gengiva · ':''}Gengiva externa → ${thicknessTargetLabel(ref.source)}`;readout.hidden=false;}
  requestViewportRender();
  return {outer:outerPoint.toArray(),inner:local.innerPosition,thicknessMm:local.thicknessMm,source:ref.source,approximate,referenceLabel:ref.referenceLabel||thicknessTargetLabel(ref.source)};
}
function openGingivaReviewFromPointer(event){
  if(!event.shiftKey||event.button!==0||tool!=='select'||!gingivaThicknessMapActive)return;
  if(!down||down.transform||transform.dragging||Math.hypot(event.clientX-down.x,event.clientY-down.y)>5)return;
  const sample=updateGingivaHoverGuide(event);
  if(!sample)return;
  if(sample.approximate||sample.source!=='DICOM/SEG'||!window.exoDicomPersistence?.reviewGingivaSegment?.(sample)){
    toast('Corte DICOM indisponível para esta medida. Confira os pontos no 3D e revise o alinhamento e os limites do exame.');
  }
  down=null;
  event.stopImmediatePropagation();
}
renderer.domElement.addEventListener('pointerup',openGingivaReviewFromPointer,true);
function updateContactHover(e){
  if(!contactMarker&&!contactOverlay)return;
  if(contactTooltipHovered)return;
  let kind=null,hitPoint=null;
  if(!surfaceDrag&&!transform.dragging&&!down){
    const ray=pointerRay(e);
    if(contactMarker){
      const markerPoint=contactMarker.getWorldPosition(new THREE.Vector3());
      if(ray.intersectObject(contactMarker,false).length||ray.ray.distanceToPoint(markerPoint)<3.8){kind='marker';hitPoint=currentContactPoint();}
    }
    if(!kind&&contactOverlay&&contactOverlay.visible){
      const hits=ray.intersectObject(contactOverlay,false);
      if(hits.length){
        kind='overlay';
        const jaw=buildReport?.jaw==='upper'?upper:lower;
        hitPoint=jaw.worldToLocal(hits[0].point.clone()).toArray();
      }
    }
  }
  if(kind){
    clearTimeout(contactTooltipHideTimer);
    updateContactTooltip(e,kind,hitPoint);
    renderer.domElement.style.cursor='pointer';
  }else{
    scheduleHideContactTooltip();
  }
}
function updateCurveMarkerHover(e){const targets=curveMarkers.children.filter(child=>child.userData.curveHoverLabel);let hovered=null;if(targets.length&&!surfaceDrag&&tool!=='curvePick'&&!transform.dragging&&!down){const hit=pointerRay(e).intersectObjects(targets,false)[0];hovered=hit?.object.userData.curveHoverLabel||null;}for(const target of targets){const label=target.userData.curveHoverLabel;const visible=label===hovered;if(label.visible!==visible){label.visible=visible;requestViewportRender();}}renderer.domElement.style.cursor=hovered?'help':'';if(!down)updateContactHover(e);}
const placementGhost=new THREE.Group();placementGhost.name='placement-ghost';placementGhost.visible=false;placementGhost.renderOrder=25;
const placementGuideGroup=new THREE.Group();placementGuideGroup.name='placement-guide';placementGuideGroup.visible=false;placementGuideGroup.renderOrder=18;
let placementGhostKey='',placementGhostGeneration=0,placementGhostPose=null;
const ghostScrewMaterial=new THREE.MeshPhysicalMaterial({color:0x4ea3ff,metalness:.32,roughness:.26,transparent:true,opacity:.68,depthWrite:false,side:THREE.DoubleSide});
const ghostPillarMaterial=new THREE.MeshPhysicalMaterial({color:0xe2eef8,metalness:.55,roughness:.22,transparent:true,opacity:.72,depthWrite:false,side:THREE.DoubleSide});
const ghostRingMaterial=new THREE.MeshBasicMaterial({color:0xff9c6b,transparent:true,opacity:.9,depthTest:false,depthWrite:false});
const guideRibbonMaterial=new THREE.MeshBasicMaterial({color:0xe07b4f,transparent:true,opacity:.32,depthWrite:false,side:THREE.DoubleSide});
const guideLineMaterial=new THREE.LineBasicMaterial({color:0xffd8c2,transparent:true,opacity:.9,depthTest:false});
function disposeGeometryOnly(o){o.traverse(n=>{n.geometry?.dispose();});}
function clearPlacementGuideMesh(){
  for(const child of [...placementGuideGroup.children]){placementGuideGroup.remove(child);disposeGeometryOnly(child);}
  placementGuideGroup.visible=false;
}
function hidePlacementGhost(){
  const wasVisible=placementGhost.visible||Boolean(placementGhostPose);
  placementGhost.visible=false;
  placementGhostPose=null;
  if(wasVisible){updatePlacementGuide();requestViewportRender();}
}
function syncPlacementGhostModel(){
  if(!['screw','miniPillar','miniPillarMove'].includes(tool)){
    hidePlacementGhost();
    return;
  }
  if(tool==='screw'){
    const preset=resolveScrewPreset($('#screwInsertPreset')?.value||'catalog:2424034')||{entry:screwCatalogByCode.get('2424034'),diameter:2.4,length:12,value:'catalog:2424034'};
    const seatOffset=(Number($('#plateOffset')?.value)||0)+(Number($('#plateThickness')?.value)||1.5)+(Number($('#washerHeight')?.value)||0);
    const key=`screw:${preset.value}:${preset.diameter}:${preset.length}:${seatOffset.toFixed(2)}`;
    if(placementGhostKey===key&&placementGhost.children.length)return;
    placementGhostKey=key;
    for(const child of [...placementGhost.children]){placementGhost.remove(child);disposeGeometryOnly(child);}
    const length=Number(preset.length)||12,radius=(Number(preset.diameter)||2.4)/2;
    const holder=new THREE.Group();holder.position.y=seatOffset;placementGhost.add(holder);
    const fallback=new THREE.Mesh(new THREE.CylinderGeometry(radius,radius,length,32),ghostScrewMaterial);
    fallback.position.y=-length/2;holder.add(fallback);
    const ring=new THREE.Mesh(new THREE.TorusGeometry(radius*1.45,.14,10,36),ghostRingMaterial);
    ring.rotation.x=Math.PI/2;ring.position.y=.05;ring.renderOrder=28;placementGhost.add(ring);
    const generation=++placementGhostGeneration;
    loadBmf24Template(length).then(({geometry,sourceLength})=>{
      if(placementGhostGeneration!==generation||holder.parent!==placementGhost)return;
      const fitted=fitBmf24Geometry(geometry,length,preset.diameter,sourceLength);
      for(const child of [...holder.children]){holder.remove(child);disposeGeometryOnly(child);}
      const exactMesh=new THREE.Mesh(fitted,ghostScrewMaterial);
      exactMesh.renderOrder=26;
      holder.add(exactMesh);
      requestViewportRender();
    }).catch(()=>{});
    return;
  }
  const pillar=tool==='miniPillarMove'&&selectedMiniPillar?selectedMiniPillar:{height:3,baseDiameter:4.8,topDiameter:4};
  const washerRise=Math.max(0,(Number($('#washerHeight')?.value)||0)-Math.min(.6,(Number($('#washerHeight')?.value)||0)*.75));
  const rise=(Number($('#plateOffset')?.value)||0)+(Number($('#plateThickness')?.value)||1.5)+washerRise;
  const key=`mini:${pillar.height}:${pillar.baseDiameter}:${pillar.topDiameter}:${rise.toFixed(2)}`;
  if(placementGhostKey===key&&placementGhost.children.length)return;
  placementGhostKey=key;
  for(const child of [...placementGhost.children]){placementGhost.remove(child);disposeGeometryOnly(child);}
  const visualRoot=new THREE.Group();visualRoot.position.y=rise;placementGhost.add(visualRoot);
  const visual=miniPillarVisualProfiles(pillar);
  const lathe=profile=>new THREE.LatheGeometry(profile.map(([r,y])=>new THREE.Vector2(r,y)),48);
  visualRoot.add(new THREE.Mesh(lathe(visual.crown),ghostPillarMaterial));
  const collarHeight=Math.min(.42,Math.max(.22,pillar.height*.08));
  const collarProfile=[[0,0],[visual.collarDiameterMm/2,0],[visual.collarDiameterMm/2,collarHeight],[visual.bodyDiameterMm/2,collarHeight],[0,collarHeight]];
  const collar=new THREE.Mesh(lathe(collarProfile),ghostPillarMaterial);collar.position.y=-collarHeight;visualRoot.add(collar);
  const cupHeight=Math.min(1.1,Math.max(.65,pillar.height*.28));
  const cup=new THREE.Mesh(new THREE.LatheGeometry(prostheticCupProfile(pillar.baseDiameter,pillar.topDiameter,cupHeight),48),ghostPillarMaterial);cup.position.y=-.27;visualRoot.add(cup);
  const ring=new THREE.Mesh(new THREE.TorusGeometry(pillar.baseDiameter*.52,.14,10,36),ghostRingMaterial);
  ring.rotation.x=Math.PI/2;ring.position.y=.05;ring.renderOrder=28;placementGhost.add(ring);
}
function syncPlacementGhostTool(){
  syncPlacementGhostModel();
  updatePlacementGuide();
}
function updatePlacementGuide(){
  clearPlacementGuideMesh();
  if($('#isolatePlate')?.checked)return;
  const jawName=placementGhostPose?.jaw||$('#plateJaw')?.value||'lower';
  const jawGroup=jawName==='upper'?upper:lower;
  if(!jawGroup.visible)return;
  const inserting=['screw','miniPillar','miniPillarMove'].includes(tool);
  if(plate&&(!inserting||!placementGhostPose))return;
  const jawPins=pins.filter(pin=>pin.userData.jaw===jawName).map(pin=>({
    id:pin.userData.number,
    position:pin.position.toArray(),
    normal:new THREE.Vector3(0,1,0).applyQuaternion(pin.quaternion).toArray(),
    role:pin.userData.role||'fixation'
  }));
  const jawPillars=miniPillars.filter(item=>item.jaw===jawName&&Array.isArray(item.position));
  const ghostForJaw=placementGhostPose&&placementGhostPose.jaw===jawName?placementGhostPose:null;
  const route=buildPlacementGuideRoute({
    pins:jawPins,
    miniPillars:jawPillars,
    ghost:ghostForJaw,
    offset:Number($('#plateOffset')?.value)||0,
    thickness:Number($('#plateThickness')?.value)||1.5
  });
  if(!route)return;
  const width=Number($('#plateWidth')?.value)||4;
  const ribbonGeometry=buildPlacementGuideGeometry(route,width);
  if(ribbonGeometry){
    const ribbon=new THREE.Mesh(ribbonGeometry,guideRibbonMaterial);
    ribbon.renderOrder=18;
    placementGuideGroup.add(ribbon);
  }
  const linePoints=route.samples.map(sample=>sample.point.clone().addScaledVector(sample.normal,.06));
  const lineGeometry=new THREE.BufferGeometry().setFromPoints(linePoints);
  const line=new THREE.Line(lineGeometry,guideLineMaterial);
  line.renderOrder=19;
  placementGuideGroup.add(line);
  if(placementGuideGroup.parent!==jawGroup)jawGroup.add(placementGuideGroup);
  placementGuideGroup.visible=true;
}
function updatePlacementGhost(e){
  if(!['screw','miniPillar','miniPillarMove'].includes(tool)||!unitsConfirmed||surfaceDrag||transform.dragging||e.buttons){
    hidePlacementGhost();
    return;
  }
  const targets=planningSurfaces().filter(visibleSurface);
  if(!targets.length){hidePlacementGhost();return;}
  const ray=pointerRay(e);
  const hit=ray.intersectObjects(targets,false)[0];
  if(!hit){hidePlacementGhost();return;}
  const jawName=hit.object.userData.jaw==='upper'?'upper':'lower';
  if(tool==='miniPillarMove'&&selectedMiniPillar?.jaw!==jawName){hidePlacementGhost();return;}
  const jawGroup=jawName==='upper'?upper:lower;
  syncPlacementGhostModel();
  const localPos=jawGroup.worldToLocal(hit.point.clone());
  const worldNormal=hit.face.normal.clone().applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(hit.object.matrixWorld)).normalize();
  if(worldNormal.dot(ray.ray.direction)>0)worldNormal.negate();
  const qWorld=new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,1,0),worldNormal);
  const localQuat=jawGroup.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(qWorld);
  const localNormal=new THREE.Vector3(0,1,0).applyQuaternion(localQuat).normalize();
  if(placementGhost.parent!==jawGroup)jawGroup.add(placementGhost);
  placementGhost.position.copy(localPos);
  placementGhost.quaternion.copy(localQuat);
  placementGhost.visible=true;
  placementGhostPose={
    jaw:jawName,
    kind:tool==='screw'?'screw':'miniPillar',
    position:localPos.toArray(),
    normal:localNormal.toArray(),
    replaceId:tool==='miniPillarMove'?selectedMiniPillar?.id:null
  };
  updatePlacementGuide();
  requestViewportRender();
}
renderer.domElement.addEventListener('pointermove',updateCurveMarkerHover);
renderer.domElement.addEventListener('pointermove',updateGingivaHoverGuide);
renderer.domElement.addEventListener('pointermove',updatePlacementGhost);
renderer.domElement.addEventListener('pointerleave',()=>{for(const target of curveMarkers.children){const label=target.userData.curveHoverLabel;if(label)label.visible=false;}hidePlacementGhost();requestViewportRender();scheduleHideContactTooltip();hideGingivaHoverGuide();renderer.domElement.style.cursor='';});
function moveToSurface(e){if(!selected)return false;const ray=pointerRay(e),hit=ray.intersectObjects(planningSurfaces().filter(visibleSurface),false)[0];if(!hit||hit.object.userData.jaw!==selected.userData.jaw)return false;delete selected.userData.normalOverride;const normal=hit.face.normal.clone().applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(hit.object.matrixWorld)).normalize();if(normal.dot(ray.ray.direction)>0)normal.negate();const pose=surfacePose(selected.parent.matrixWorld,hit.point,normal);selected.userData.basePosition=pose.position.clone();if($('#alignSurface').checked)selected.quaternion.copy(pose.orientation);applyPinHeight(selected);syncFields();checkPlate();updatePlacementGuide();return true;}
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
  updatePlacementGuide();
  return true;
}
const activeTouchPointers=new Set();
let multiTouchGesture=false;
renderer.domElement.addEventListener('pointerdown',e=>{
  if(e.pointerType==='touch'){
    activeTouchPointers.add(e.pointerId);
    if(activeTouchPointers.size>1)multiTouchGesture=true;
  }
  down={x:e.clientX,y:e.clientY,transform:Boolean(transform.axis),pointerType:e.pointerType||'mouse'};
  if(tool==='reposition'&&e.button===0&&!multiTouchGesture&&(selected||selectedMiniPillar)){if(selected){surfaceDrag={pin:selected,position:selected.position.clone(),quaternion:selected.quaternion.clone(),pointer:e.pointerId};moveToSurface(e);}else{surfaceDrag={miniPillar:selectedMiniPillar,state:{...selectedMiniPillar,position:[...selectedMiniPillar.position],normal:[...selectedMiniPillar.normal]},pointer:e.pointerId};moveMiniPillarToSurface(e);}orbit.enabled=false;renderer.domElement.setPointerCapture(e.pointerId);e.stopImmediatePropagation();}
},true);
renderer.domElement.addEventListener('pointercancel',e=>{
  activeTouchPointers.delete(e.pointerId);
  if(activeTouchPointers.size===0)multiTouchGesture=false;
},true);
renderer.domElement.addEventListener('pointermove',e=>{if(surfaceDrag&&e.pointerId===surfaceDrag.pointer){if(surfaceDrag.miniPillar)moveMiniPillarToSurface(e);else moveToSurface(e);e.stopImmediatePropagation();}},true);
function hasManualCurveEdits(){
  return Object.entries(curveEdits||{}).some(([key,val])=>{
    if(key.startsWith('p:'))return Math.abs(Number(val)-.5)>1e-4;
    if(key.startsWith('r:'))return Array.isArray(val)&&val.length===2;
    return Math.abs(Number(val)||0)>1e-4;
  });
}
async function confirmCurveResetIfNeeded(actionLabel='alterar os parafusos'){
  if(!hasManualCurveEdits())return true;
  const confirmed=await openSystemConfirm({
    kicker:'ExoArc · Curvaturas manuais',
    title:'As curvaturas manuais serão perdidas',
    message:`Você aplicou curvaturas manuais na estrutura atual. Ao ${actionLabel}, uma nova estrutura será gerada e as curvaturas feitas anteriormente serão perdidas.`,
    detail:'Escolha "Continuar" para descartar as curvaturas e gerar a nova estrutura, ou "Cancelar" para manter suas correções.',
    confirmLabel:'Continuar e gerar nova estrutura',
    cancelLabel:'Cancelar'
  });
  if(!confirmed)return false;
  curveEdits={};
  localReliefMm=0;
  localReliefSpan=null;
  syncCurveControls();
  updateCurveAdjustmentMarkers();
  return true;
}
function endSurfaceDrag(cancel=false){if(!surfaceDrag)return;const d=surfaceDrag;if(cancel){if(d.miniPillar)Object.assign(d.miniPillar,d.state);else{d.pin.position.copy(d.position);d.pin.quaternion.copy(d.quaternion);}}if(renderer.domElement.hasPointerCapture(d.pointer))renderer.domElement.releasePointerCapture(d.pointer);surfaceDrag=null;down=null;setTool('select');syncFields();if(!cancel){if(d.miniPillar){markMiniPillarsPending();toast(`Mini pilar ${d.miniPillar.id} reposicionado. Gere a estrutura quando terminar.`);refreshMiniPillarMarkers();checkpoint();}else if(hasManualCurveEdits()){confirmCurveResetIfNeeded('mover este parafuso').then(ok=>{if(!ok){d.pin.position.copy(d.position);d.pin.quaternion.copy(d.quaternion);syncPinBase(d.pin);syncFields();updatePlacementGuide();requestViewportRender();toast('Movimentação cancelada. Curvaturas manuais mantidas.');return;}checkPlate();scheduleLiveBuild();refreshMiniPillarMarkers();checkpoint();});return;}else{checkPlate();scheduleLiveBuild();refreshMiniPillarMarkers();checkpoint();}}else{refreshMiniPillarMarkers();}}
renderer.domElement.addEventListener('pointercancel',()=>endSurfaceDrag(true),true);
 renderer.domElement.addEventListener('pointerup',e=>{if(e.pointerType==='touch'){activeTouchPointers.delete(e.pointerId);if(multiTouchGesture){if(activeTouchPointers.size===0)multiTouchGesture=false;down=null;return;}}if(surfaceDrag){if(surfaceDrag.miniPillar)moveMiniPillarToSurface(e);else moveToSurface(e);endSurfaceDrag();e.stopImmediatePropagation();return;}const press=down;down=null;requestViewportRender();const tapSlop=press?.pointerType==='touch'?12:5;if(!press||press.transform||transform.dragging||Math.hypot(e.clientX-press.x,e.clientY-press.y)>tapSlop||e.button!==0)return;const ray=pointerRay(e);if(tool==='plateMove')return;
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
 if(tool==='miniPillar'||tool==='miniPillarMove'){const hit=ray.intersectObjects(planningSurfaces().filter(visibleSurface),false)[0];if(hit){placeMiniPillar(hit,ray);updatePlacementGuide();}else toast('Clique na anatomia para posicionar o mini pilar.');return;}
 if(tool==='screw'){const hit=ray.intersectObjects(planningSurfaces().filter(visibleSurface),false)[0];if(hit){confirmCurveResetIfNeeded('adicionar um novo parafuso').then(ok=>{if(!ok)return;addPin(hit,ray);checkpoint();updatePlacementGuide();});}return;}
 const pillarHit=ray.intersectObjects(Object.values(miniPillarMarkers).filter(visibleSurface),true)[0];
 if(pillarHit){let marker=pillarHit.object;while(marker&&!marker.userData.miniPillarId)marker=marker.parent;const pillar=miniPillars.find(item=>item.id===marker?.userData.miniPillarId);if(pillar){selectMiniPillar(pillar);return;}}
 const hit=ray.intersectObjects(pins.filter(visibleSurface),true)[0];if(hit){let p=hit.object;while(p&&!pins.includes(p))p=p.parent;selectPin(p);showInspectorTab('pins');} },true);
function resize(){const r=viewport.getBoundingClientRect();camera.aspect=r.width/r.height;camera.updateProjectionMatrix();renderer.setSize(r.width,r.height,false);orbit.handleResize?.();requestViewportRender();}new ResizeObserver(resize).observe(viewport);
document.querySelectorAll('[data-tool]').forEach(b=>b.onclick=()=>setTool(b.dataset.tool));$('#jawOpening').oninput=e=>openJaw(e.target.value);$('#openJaw').onclick=()=>openJaw(28);$('#closeJaw').onclick=()=>openJaw(0);
const diameterGaugeGroup=new THREE.Group();
diameterGaugeGroup.name='diameter-gauge-indicator';
diameterGaugeGroup.visible=false;
scene.add(diameterGaugeGroup);
function hideDiameterGauge(){
  for(const child of [...diameterGaugeGroup.children]){diameterGaugeGroup.remove(child);disposeObject(child);}
  diameterGaugeGroup.visible=false;
  const readout=$('#diameterReadout');
  if(readout)readout.hidden=true;
  requestViewportRender();
}
function showDiameterRing3D(centerArr,axisArr,radiusMm){
  for(const child of [...diameterGaugeGroup.children]){diameterGaugeGroup.remove(child);disposeObject(child);}
  const center=new THREE.Vector3(...centerArr);
  const axis=new THREE.Vector3(...axisArr).normalize();
  const r=Math.max(.25,Number(radiusMm)||1);
  const ringPts=[];
  const segs=64;
  for(let i=0;i<=segs;i++){
    const a=(2*Math.PI*i)/segs;
    ringPts.push(new THREE.Vector3(Math.cos(a)*r,Math.sin(a)*r,0));
  }
  const ringGeo=new THREE.BufferGeometry().setFromPoints(ringPts);
  const ringLine=new THREE.Line(ringGeo,new THREE.LineBasicMaterial({color:0xf37a48,depthTest:false,transparent:true,opacity:.96}));
  ringLine.renderOrder=46;
  const diaGeo=new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(-r,0,0),new THREE.Vector3(r,0,0)]);
  const diaLine=new THREE.Line(diaGeo,new THREE.LineBasicMaterial({color:0xfff3ec,depthTest:false,transparent:true,opacity:.92}));
  diaLine.renderOrder=47;
  const holder=new THREE.Group();
  holder.position.copy(center);
  holder.quaternion.setFromUnitVectors(new THREE.Vector3(0,0,1),axis);
  holder.add(ringLine,diaLine);
  diameterGaugeGroup.add(holder);
  diameterGaugeGroup.visible=true;
  requestViewportRender();
}
function collectCoaxialStations(jawName,forSuperstructure=false){
  const jawGroup=jawName==='lower'?lower:upper;
  jawGroup.updateMatrixWorld(true);
  const toWorldPoint=arr=>jawGroup.localToWorld(new THREE.Vector3(...arr)).toArray();
  const toWorldDir=arr=>new THREE.Vector3(...arr).transformDirection(jawGroup.matrixWorld).normalize().toArray();
  const stations=[];
  if(forSuperstructure&&superstructureReport?.cylinders?.length){
    for(const cyl of superstructureReport.cylinders){
      stations.push({
        stationType:'upperCylinder',
        id:cyl.id,
        origin:toWorldPoint(cyl.basePosition),
        axis:toWorldDir(cyl.axis),
        maxRadiusMm:3.4,
        minAxialMm:-1,
        maxAxialMm:(Number(cyl.heightMm)||10)+2
      });
    }
    return stations;
  }
  const holeR=(Number($('#plateHole')?.value)||3)/2;
  const cupInnerR=$('#miniPillarCupStandard')?.checked?2.05:2.0;
  for(const pin of pins.filter(p=>p.userData.jaw===jawName)){
    const wp=pin.getWorldPosition(new THREE.Vector3()).add(platePlacement);
    const wa=new THREE.Vector3(0,1,0).applyQuaternion(pin.getWorldQuaternion(new THREE.Quaternion())).normalize();
    stations.push({
      stationType:'screwSeat',
      number:pin.userData.number,
      origin:wp.toArray(),
      axis:wa.toArray(),
      holeRadiusMm:holeR,
      maxRadiusMm:Math.max(3.6,(Number($('#washerOuter')?.value)||5)/2+1.0),
      minAxialMm:-12,
      maxAxialMm:8
    });
  }
  for(const pillar of miniPillars.filter(p=>p.jaw===jawName)){
    const pos=pillar.previewPosition||pillar.position;
    const norm=pillar.previewNormal||pillar.normal;
    if(!Array.isArray(pos)||!Array.isArray(norm))continue;
    stations.push({
      stationType:'miniPillarCup',
      id:pillar.id,
      origin:toWorldPoint(pos.map((v,i)=>v+platePlacement.getComponent(i))),
      axis:toWorldDir(norm),
      innerRadiusMm:cupInnerR,
      maxRadiusMm:4.4,
      minAxialMm:-5,
      maxAxialMm:8
    });
  }
  return stations;
}
function updateDiameterGaugeHover(event){
  if(tool!=='diameter'||surfaceDrag||transform.dragging){hideDiameterGauge();return;}
  const ray=pointerRay(event);
  const targets=[];
  if(plate&&visibleSurface(plate))targets.push(plate);
  if(superstructure&&visibleSurface(superstructure))targets.push(superstructure);
  for(const p of pins)if(visibleSurface(p))targets.push(p);
  for(const g of Object.values(miniPillarMarkers))if(visibleSurface(g))targets.push(g);
  for(const g of Object.values(tiBaseMarkers))if(visibleSurface(g))targets.push(g);
  const hits=ray.intersectObjects(targets,true).filter(h=>h.object?.isMesh&&visibleSurface(h.object));
  const hit=hits[0];
  if(!hit){hideDiameterGauge();return;}
  const hitPoint=hit.point.toArray();
  const hitNormal=hit.face?.normal
    ?hit.face.normal.clone().applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(hit.object.matrixWorld)).normalize().toArray()
    :null;
  let measurement=null;
  let obj=hit.object;
  if(obj===plate){
    const jawName=buildReport?.jaw||$('#plateJaw')?.value||'lower';
    measurement=measureCoaxialFeature({hitPoint,hitNormal,kind:'structure',stations:collectCoaxialStations(jawName,false)});
  }else if(obj===superstructure){
    const jawName=superstructureReport?.jaw||$('#plateJaw')?.value||'lower';
    measurement=measureCoaxialFeature({hitPoint,hitNormal,kind:'superstructure',stations:collectCoaxialStations(jawName,true)});
  }else{
    let root=obj;
    while(root&&!pins.includes(root)&&!root.userData?.miniPillarId&&root.parent!==tiBaseMarkers.lower&&root.parent!==tiBaseMarkers.upper)root=root.parent;
    if(root&&pins.includes(root)){
      const origin=root.getWorldPosition(new THREE.Vector3()).toArray();
      const axis=new THREE.Vector3(0,1,0).applyQuaternion(root.getWorldQuaternion(new THREE.Quaternion())).normalize().toArray();
      measurement=measureCoaxialFeature({hitPoint,hitNormal,kind:'screw',origin,axis,part:`Parafuso ${root.userData.number}`});
    }else if(root&&root.userData?.miniPillarId){
      const origin=root.getWorldPosition(new THREE.Vector3()).toArray();
      const axis=new THREE.Vector3(0,1,0).applyQuaternion(root.getWorldQuaternion(new THREE.Quaternion())).normalize().toArray();
      measurement=measureCoaxialFeature({hitPoint,hitNormal,kind:'miniPillar',origin,axis,part:`Mini pilar ${root.userData.miniPillarId}`});
    }else if(root&&(root.parent===tiBaseMarkers.lower||root.parent===tiBaseMarkers.upper)){
      const origin=root.getWorldPosition(new THREE.Vector3()).toArray();
      const axis=new THREE.Vector3(0,1,0).applyQuaternion(root.getWorldQuaternion(new THREE.Quaternion())).normalize().toArray();
      measurement=measureCoaxialFeature({hitPoint,hitNormal,kind:'tibase',origin,axis,part:'TiBase'});
    }
  }
  if(!measurement){hideDiameterGauge();return;}
  showDiameterRing3D(measurement.center,measurement.axis,measurement.radiusMm);
  const readout=$('#diameterReadout');
  if(readout){
    $('#diameterReadoutPart').textContent=measurement.part;
    $('#diameterReadoutValue').textContent=`Ø ${measurement.diameterMm.toFixed(2).replace('.',',')} mm`;
    $('#diameterReadoutDetail').textContent=`${measurement.label} · Raio ${measurement.radiusMm.toFixed(2).replace('.',',')} mm`;
    readout.hidden=false;
    const rect=renderer.domElement.getBoundingClientRect();
    const w=readout.offsetWidth||190,h=readout.offsetHeight||78;
    const left=Math.min(Math.max(10,rect.width-w-10),Math.max(10,event.clientX-rect.left+16));
    const top=Math.min(Math.max(10,rect.height-h-10),Math.max(10,event.clientY-rect.top-h-10));
    readout.style.left=`${left}px`;
    readout.style.top=`${top}px`;
  }
}
renderer.domElement.addEventListener('pointermove',e=>{if(tool==='diameter')updateDiameterGaugeHover(e);});
renderer.domElement.addEventListener('pointerleave',()=>{if(tool==='diameter')hideDiameterGauge();});
if($('#diameterToolBtn'))$('#diameterToolBtn').onclick=()=>setTool(tool==='diameter'?'select':'diameter');
rulerButton.onclick=()=>setTool(tool==='ruler'?'select':'ruler');
rulerClear.onclick=clearRuler;
async function deleteSelectedPin(){
  if(!selected)return;
  if(!(await confirmCurveResetIfNeeded(`excluir o Parafuso ${selected.userData.number}`)))return;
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
}
function deleteSelectedMiniPillar(){
  if(!selectedMiniPillar)return;
  checkpoint();
  const removedId=selectedMiniPillar.id;
  if(!$('#cancelBuild').disabled)cancelCalculation('Mini pilar removido; gere a estrutura novamente.');
  transform.detach();miniPillars=miniPillars.filter(item=>item!==selectedMiniPillar);selectedMiniPillar=null;
  compactMiniPillarNumbers(miniPillars);miniPillarSerial=miniPillars.length;
  markMiniPillarsPending();
  syncSelectedComponentActions();
  toast(`Mini pilar ${removedId} excluído. Os restantes foram renumerados. Gere a estrutura novamente.`);
}
$('#removePin').onclick=deleteSelectedPin;
$('#removeMiniPillar').onclick=deleteSelectedMiniPillar;
$('#deleteSelectedComponent').onclick=()=>selected?deleteSelectedPin():deleteSelectedMiniPillar();
$('#deleteSelectedTool').onclick=()=>selected?deleteSelectedPin():deleteSelectedMiniPillar();
document.addEventListener('keydown',event=>{
  if(!['Delete','Backspace'].includes(event.key)||event.defaultPrevented)return;
  const target=event.target;
  if(target instanceof HTMLElement&&(['INPUT','SELECT','TEXTAREA','BUTTON'].includes(target.tagName)||target.isContentEditable))return;
  if(!selected&&!selectedMiniPillar)return;
  event.preventDefault();
  if(selected)deleteSelectedPin();else deleteSelectedMiniPillar();
});
$('#repositionPin').onclick=()=>setTool('reposition');
$('#screwPreset').onchange=e=>applyScrewPreset(e.target.value);
$('#repositionMiniPillar').onclick=()=>{if(selectedMiniPillar)setTool('miniPillarMove');};
$('#rotateMiniPillar').onclick=()=>{if(selectedMiniPillar)setTool('miniPillarRotate');};
for(const [id,key] of [['miniPillarHeight','height'],['miniPillarBase','baseDiameter'],['miniPillarTop','topDiameter']])$('#'+id).addEventListener('change',event=>{const pillar=selectedMiniPillar,value=Number(event.target.value);if(!pillar||!Number.isFinite(value)||value<(key==='height'?.5:3.4)||value>(key==='height'?12:16)){refreshMiniPillarList();return;}pillar[key]=value;markMiniPillarsPending();});
$('#lengthInput').oninput=e=>{const v=Number(e.target.value);if(selected&&Number.isFinite(v)&&v>=4&&v<=40){selected.userData.length=v;selected.userData.screwPreset='custom';selected.userData.screwCatalogCode=null;pinGeometry(selected);syncScrewPreset();refreshList();notifyPinSelection();scheduleLiveBuild();}};$('#lengthInput').onblur=syncFields;
$('#diameterInput').oninput=e=>{const v=Number(e.target.value);if(selected&&Number.isFinite(v)&&v>=1.2&&v<=5){selected.userData.diameter=v;selected.userData.screwPreset='custom';selected.userData.screwCatalogCode=null;pinGeometry(selected);syncScrewPreset();refreshList();scheduleLiveBuild();}};$('#diameterInput').onblur=syncFields;
function setPinHeight(value){if(!selected)return;const v=THREE.MathUtils.clamp(Number(value)||0,-10,10);selected.userData.heightOffset=v;applyPinHeight(selected);syncFields();checkPlate();scheduleLiveBuild();}
$('#heightInput').oninput=e=>setPinHeight(e.target.value);$('#heightInput').onblur=syncFields;$('#heightRange').oninput=e=>setPinHeight(e.target.value);$('#heightDown').onclick=()=>setPinHeight((Number(selected?.userData.heightOffset)||0)-.1);$('#heightUp').onclick=()=>setPinHeight((Number(selected?.userData.heightOffset)||0)+.1);
for(const [id,key,min,max] of [['connectorHeight','height',.5,12],['connectorBaseDiameter','baseDiameter',3.4,16],['connectorTopDiameter','topDiameter',3.4,16]])$('#'+id).oninput=event=>{if(!selected?.userData.prostheticConnector)return;const value=Number(event.target.value),hole=Number($('#plateHole').value)||3;if(event.target.value===''||!Number.isFinite(value)||value<min||value>max||((key==='baseDiameter'||key==='topDiameter')&&value<hole+.4))return;selected.userData.prostheticConnector[key]=value;pinGeometry(selected);syncFields();checkPlate();scheduleLiveBuild();};
$('#toggleConnector').onclick=()=>{if(!selected)return;if(selected.userData.prostheticConnector)delete selected.userData.prostheticConnector;else{const hole=Number($('#plateHole').value)||3,base=Math.max(6,hole+1);selected.userData.prostheticConnector={height:3,baseDiameter:base,topDiameter:Math.min(base-.2,Math.max(5.4,hole+1)),miniPillar:createMiniPillarSpec()};}pinGeometry(selected);refreshList();syncFields();checkPlate();scheduleLiveBuild();checkpoint();toast(selected.userData.prostheticConnector?'Fixador do mini pilar adicionado ao pino selecionado.':'Fixador do mini pilar removido.');};
for(const [id,key] of [['connectorOuterDimension','outerDimensionMm'],['connectorOuterReference','outerDimensionReference'],['connectorCentralBore','centralBoreMm'],['connectorWallThickness','wallThicknessMm']])$('#'+id).oninput=event=>{const connector=selected?.userData.prostheticConnector;if(!connector)return;const spec=miniPillarSpecFor(connector);const value=id==='connectorOuterReference'?event.target.value:Number(event.target.value);if(id!=='connectorOuterReference'&&(event.target.value===''||!Number.isFinite(value)))return;connector.miniPillar=createMiniPillarSpec({...spec,[key]:value});syncMiniPillarSpecStatus(connector.miniPillar);checkpoint();scheduleLiveBuild();};
function setAnatomyOpacity(value){const pct=THREE.MathUtils.clamp(Number(value)||100,15,100);$('#anatomyOpacity').value=pct;const globalOpacity=pct/100;for(const mesh of surfaces){const opacity=globalOpacity*(mesh.userData.layerOpacity??1);mesh.material.transparent=opacity<1;mesh.material.opacity=opacity;mesh.material.depthWrite=opacity===1;mesh.material.needsUpdate=true;}if($('#pillTransparency')){$('#pillTransparency').classList.toggle('active',pct<100);$('#pillTransparency').setAttribute('aria-pressed',String(pct<100));}}
$('#anatomyOpacity').oninput=e=>setAnatomyOpacity(e.target.value);
if($('#pillTransparency'))$('#pillTransparency').onclick=()=>setAnatomyOpacity(Number($('#anatomyOpacity').value)<100?100:50);
if($('#pillCrossSection'))$('#pillCrossSection').onclick=()=>{if($('#crossSectionToggle')){$('#crossSectionToggle').checked=!$('#crossSectionToggle').checked;applyClippingPlanes();}};
 if($('#crossSectionToggle'))$('#crossSectionToggle').onchange=()=>{if(!$('#crossSectionToggle').checked)crossSectionFocus=null;applyClippingPlanes();};
 if($('#crossSectionAxis'))$('#crossSectionAxis').onchange=()=>{crossSectionFocus=null;applyClippingPlanes();};
 if($('#crossSectionRange'))$('#crossSectionRange').oninput=()=>{crossSectionFocus=null;applyClippingPlanes();};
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
$('#unitConfirm').onchange=e=>{unitsConfirmed=e.target.checked;if(!unitsConfirmed)gingivaStlAlignment.clear();$('#scaleStatus').textContent=unitsConfirmed?'Unidade STL: mm assumida pelo projeto':'Unidade não confirmada · revise a escala do STL';syncUnitConfirmationUi();window.dispatchEvent(new Event('intraoral-scan-ready'));};
async function importSTL(file,{sourceObjectPath=null}={}){if(!file)return false;const token=++loadId;let geometry;try{if(file.size>80*1024*1024)throw Error('Use um STL menor que 80 MB.');const buffer=await file.arrayBuffer();if(token!==loadId)return false;geometry=new STLLoader().parse(buffer);const positions=geometry.attributes.position;if(!positions?.count||positions.count%3||positions.array.some(v=>!Number.isFinite(v)))throw Error('STL inválido.');geometry.computeBoundingBox();const size=geometry.boundingBox.getSize(new THREE.Vector3());if(size.length()<=0||size.length()>20000)throw Error('Dimensões inválidas: verifique a escala do STL.');computeWeldedStlNormals(geometry);ensureBoxProjectedUVs(geometry,REALISTIC_STL_PROFILES.reference.uvScaleMm);const surfaceReference=surfaceReferenceFromGeometry(geometry);const preserveDicom=Boolean(window.protese3D?.hasDicomLayer?.());viewBasis=viewBasisFromSize(size.toArray());++epoch;clear({preserveDicom});currentSTLProject={name:file.name,bytes:buffer.slice(0),objectPath:sourceObjectPath};$('#plateOffset').value=.2;surfaceReferenceByJaw={upper:surfaceReference,lower:null};surfaceRevision++;camera.up.set(0,1,0);const m=new THREE.Mesh(geometry,createStlMaterial('reference'));m.userData.jaw='upper';m.userData.layerRole='reference';upper.add(m);surfaces=[m];articulated=false;unitsConfirmed=false;$('#jawOpening').disabled=true;$('#unitConfirm').disabled=false;$('#unitConfirm').checked=false;$('#caseName').textContent=preserveDicom?`Tomografia + ${file.name}`:file.name;$('#caseStatus').textContent=preserveDicom?'STL intraoral · alinhamento pendente':'STL único · sem articulação';$('#meshInfo').textContent=preserveDicom?'Escaneamento STL importado · confirme a unidade e registre os pontos correspondentes':'Modelo importado · superfície de contato ativa · folga inicial 0,2 mm';$('#scaleStatus').textContent='Unidade do STL não confirmada';syncUnitConfirmationUi();if(preserveDicom){setAnatomyLayerVisible(true);window.protese3D.fitDicomLayer(window.protese3D.getDicomLayer?.());}else fit();setTool('select');checkpoint();window.dispatchEvent(new Event('intraoral-scan-ready'));return true;}catch(e){geometry?.dispose();if(token===loadId)toast(e.message||'Falha ao abrir STL.');return false;}}
$('#stlInput').onchange=e=>importSTL(e.target.files[0]);$('#dropZone').ondragover=e=>e.preventDefault();$('#dropZone').ondrop=e=>{e.preventDefault();importSTL(e.dataTransfer.files[0]);};
const STL_LAYER_ROLES=[['reference','Arcada de referência'],['variant','Variante para comparar'],['gingiva','Gengiva · superfície externa'],['bone','Osso · superfície interna'],['prosthesis','Prótese'],['fasteners','Fixadores'],['nerve','Nervo'],['other','Outra camada']];
const STL_LAYER_COLORS={reference:0x91b8cf,variant:0x657789,gingiva:0xc58e70,bone:0xc9bda9,prosthesis:0x78a891,fasteners:0x2f6fd1,nerve:0xb493cc,other:0xb9b7b1};
function layerProfileForFiles(file,allFiles){
  return classifyStlLayer(file.name,{allNames:allFiles.map(item=>item.name)});
}
function applyImportedLayerOpacity(entry){const globalOpacity=(Number($('#anatomyOpacity')?.value)||100)/100,opacity=globalOpacity*entry.opacity;entry.material.opacity=opacity;entry.material.transparent=opacity<1;entry.material.depthWrite=opacity===1;entry.material.needsUpdate=true;}
function updateImportedReference(){
  boneSurfaceReferenceByJaw={upper:null,lower:null};
  const gingiva=importedSTLLayers.find(entry=>entry.role==='gingiva');
  const bone=importedSTLLayers.find(entry=>entry.role==='bone');
  const reference=gingiva||importedSTLLayers.find(entry=>entry.role==='reference');
  for(const entry of importedSTLLayers)entry.mesh.userData.planningSurface=entry===reference;
  surfaceReferenceByJaw={upper:null,lower:reference?surfaceReferenceFromGeometry(reference.geometry,Math.min(100000,reference.geometry.attributes.position.count)):null};
  if(bone)boneSurfaceReferenceByJaw.lower=surfaceReferenceFromGeometry(bone.geometry,Math.min(100000,bone.geometry.attributes.position.count));
  surfaceRevision++;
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
function createLayerCard({name,subtitle,role,color,visible,onVisible,opacity,onOpacity,onDelete=null,structure=false,layerId=null}){
  const card=document.createElement('article');
  card.className='imported-layer-card'+(structure?' layer-structure-card':'')+(visible?'':' is-layer-hidden');
  card.dataset.layerRole=role;
  card.style.setProperty('--layer-accent',color||'var(--accent)');
  if(layerId)card.dataset.layerId=layerId;
  const head=document.createElement('div');head.className='imported-layer-head';
  const eyeLabel=document.createElement('label');eyeLabel.className='layer-eye-toggle';eyeLabel.title=visible?'Ocultar camada':'Exibir camada';
  const toggle=document.createElement('input');toggle.type='checkbox';toggle.checked=visible;toggle.className='sr-only';toggle.setAttribute('aria-label',`Exibir ${name}`);
  const eyeIcon=document.createElement('span');eyeIcon.className='layer-eye-icon';eyeIcon.setAttribute('aria-hidden','true');
  const setEyeSvg=shown=>{
    eyeIcon.innerHTML=shown
      ?'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z"/><circle cx="12" cy="12" r="3"/></svg>'
      :'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9.9 4.2A10.9 10.9 0 0 1 12 4c6.5 0 10 8 10 8a18.5 18.5 0 0 1-3.2 4.3M6.6 6.6A18.3 18.3 0 0 0 2 12s3.5 8 10 8a9.8 9.8 0 0 0 5.4-1.6M2 2l20 20"/></svg>';
    eyeLabel.title=shown?'Ocultar camada':'Exibir camada';
    card.classList.toggle('is-layer-hidden',!shown);
  };
  setEyeSvg(visible);
  toggle.onchange=()=>{setEyeSvg(toggle.checked);onVisible(toggle.checked);};
  eyeLabel.append(toggle,eyeIcon);
  const swatch=document.createElement('span');swatch.className='layer-color-swatch';swatch.style.backgroundColor=color;swatch.setAttribute('aria-hidden','true');
  const cleanName=String(name||'').replace(/\.stl$/i,'');
  const copy=document.createElement('div');copy.className='layer-card-copy';
  const title=document.createElement('strong');title.className='imported-layer-name';title.title=name;title.textContent=cleanName||name;
  copy.append(title);
  if(structure&&subtitle){const detail=document.createElement('small');detail.className='layer-card-detail';detail.textContent=subtitle;copy.append(detail);}
  const pctBadge=document.createElement('span');pctBadge.className='layer-opacity-badge';pctBadge.textContent=`${Math.round(opacity*100)}%`;
  head.append(eyeLabel,swatch,copy,pctBadge);
  if(typeof onDelete==='function'){
    const delBtn=document.createElement('button');
    delBtn.type='button';
    delBtn.className='layer-delete-btn';
    delBtn.title=`Excluir camada ${cleanName||name}`;
    delBtn.setAttribute('aria-label',`Excluir camada ${name}`);
    delBtn.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6.4 7.5h11.2l-.9 11.4a1.8 1.8 0 0 1-1.8 1.6H9.1a1.8 1.8 0 0 1-1.8-1.6L6.4 7.5Z"/><path d="M4.5 7.5h15M9.5 7.5V5.2a1.2 1.2 0 0 1 1.2-1.2h2.6a1.2 1.2 0 0 1 1.2 1.2v2.3"/></svg>';
    delBtn.addEventListener('click',event=>{event.stopPropagation();onDelete();});
    head.append(delBtn);
  }
  card.append(head);
  const controls=document.createElement('div');controls.className='imported-layer-controls';
  if(!structure){
    const roleSelect=document.createElement('select');roleSelect.className='imported-layer-role';roleSelect.setAttribute('aria-label',`Tipo da camada ${name}`);
    for(const [value,labelText]of STL_LAYER_ROLES){const option=document.createElement('option');option.value=value;option.textContent=labelText;roleSelect.append(option);}
    roleSelect.value=role;roleSelect.dataset.roleSelect='true';
    controls.append(roleSelect);
    card._roleSelect=roleSelect;
  }
  const opacityWrap=document.createElement('div');opacityWrap.className='imported-layer-opacity';
  const opacityInput=document.createElement('input');opacityInput.type='range';opacityInput.min='15';opacityInput.max='100';opacityInput.step='5';opacityInput.value=String(Math.round(opacity*100));opacityInput.setAttribute('aria-label',`Opacidade ${name}`);
  opacityInput.oninput=()=>{pctBadge.textContent=`${opacityInput.value}%`;onOpacity(Number(opacityInput.value)/100);};
  opacityWrap.append(opacityInput);
  controls.append(opacityWrap);
  card.append(controls);
  return card;
}
async function deleteImportedLayer(entry){
  if(!entry||!importedSTLLayers.includes(entry))return;
  const displayName=String(entry.file?.name||'Camada').replace(/\.stl$/i,'');
  const confirmed=await openSystemConfirm({
    kicker:'ExoArc · Camadas STL',
    title:`Excluir camada “${displayName}”?`,
    message:'Esta malha será removida do planejamento atual. Salve o projeto em seguida para atualizar o caso do paciente.',
    detail:`Tipo atual: ${layerRoleLabels[entry.role]||'Outra camada'}`,
    confirmLabel:'Excluir camada',
    cancelLabel:'Cancelar'
  });
  if(!confirmed)return;
  if(gingivaThicknessMapData?.mesh===entry.mesh){
    gingivaThicknessMapActive=false;
    removeGingivaThicknessMap();
  }
  entry.mesh?.parent?.remove(entry.mesh);
  entry.geometry?.dispose();
  entry.material?.dispose();
  importedSTLLayers=importedSTLLayers.filter(item=>item!==entry);
  currentSTLLayers=importedSTLLayers;
  surfaces=surfaces.filter(mesh=>mesh!==entry.mesh);
  updateImportedReference();
  renderImportedLayerList();
  layers();
  updateGingivaThicknessStatus();
  updateSurfaceFitStatus();
  checkPlate();
  requestViewportRender();
  window.dispatchEvent(new Event('intraoral-scan-ready'));
  document.dispatchEvent(new Event('change'));
  toast(`Camada “${displayName}” excluída do planejamento.`);
}
function renderImportedLayerList(){
  const list=$('#importedLayerList'),summary=$('#layerSummary');if(!list)return;list.replaceChildren();
  const hasStructure=Boolean(plate),hasSuper=Boolean(superstructure),hasImported=importedSTLLayers.length>0,hasThicknessMap=Boolean(gingivaThicknessOverlay),hasEntries=hasStructure||hasSuper||hasImported||hasThicknessMap,total=(hasStructure?1:0)+(hasSuper?1:0)+importedSTLLayers.length+(hasThicknessMap?1:0);list.hidden=!hasEntries;if(summary){summary.hidden=!hasEntries;summary.textContent=hasEntries?`${total} ${total===1?'camada':'camadas'} no planejamento · use as caixas para exibir ou ocultar.`:'';}
  if(!hasEntries)return;
  const planCards=[];
  if(hasStructure){
    const jaw=buildReport?.jaw==='upper'?'superior':'inferior';
    planCards.push(createLayerCard({name:'Estrutura inferior',subtitle:`Arcada ${jaw} · base adaptada`,role:'structure',color:'var(--accent)',visible:plate.userData.layerVisible!==false,onVisible:checked=>{plate.userData.layerVisible=checked;plate.visible=checked;if(contactOverlay)contactOverlay.visible=checked;},opacity:plate.userData.layerOpacity??.95,onOpacity:value=>{plate.userData.layerOpacity=value;plate.material.opacity=value;plate.material.transparent=value<1;plate.material.depthWrite=value===1;plate.material.needsUpdate=true;if(contactOverlay&&contactOverlay.material){contactOverlay.material.opacity=.78*value;contactOverlay.material.needsUpdate=true;}},structure:true}));
  }
  if(hasSuper){
    const modelMeta=SUPERSTRUCTURE_BAR_MODELS.find(m=>m.id===superstructureReport?.style);
    planCards.push(createLayerCard({name:`Barra superior · ${modelMeta?.shortLabel||'Protocolo'}`,subtitle:`${superstructureReport?.cylinders?.length||0} cilindros nivelados · TiBase`,role:'superstructure',color:'#9cb8d9',visible:superstructure.userData.layerVisible!==false,onVisible:checked=>{superstructure.userData.layerVisible=checked;superstructure.visible=checked;requestViewportRender();},opacity:superstructure.userData.layerOpacity??.96,onOpacity:value=>{superstructure.userData.layerOpacity=value;superstructure.material.opacity=value;superstructure.material.transparent=value<1;superstructure.material.depthWrite=value===1;superstructure.material.needsUpdate=true;requestViewportRender();},onDelete:()=>{removeSuperstructure();toast('Barra superior removida da cena.');},structure:true}));
  }
  if(generatedProsthesisGroup){
    planCards.push(createLayerCard({name:'Prótese de prova (ExoArc)',subtitle:'Arcada dentária alinhada à estrutura',role:'prosthesis',color:'#f0e6cf',visible:generatedProsthesisGroup.visible,onVisible:checked=>{generatedProsthesisGroup.visible=checked;requestViewportRender();},opacity:generatedProsthesisGroup.userData.layerOpacity??.64,onOpacity:value=>{generatedProsthesisGroup.userData.layerOpacity=value;generatedProsthesisGroup.traverse(o=>{if(o.isMesh&&o.material){o.material.opacity=value;o.material.transparent=value<1;o.material.depthWrite=value===1;o.material.needsUpdate=true;}});requestViewportRender();},onDelete:()=>{clearProsthesisFitTest();toast('Prótese de prova removida.');},structure:true}));
  }
  if(planCards.length)appendLayerGroup(list,'Planejamento',`${planCards.length} ${planCards.length===1?'camada':'camadas'}`,planCards);
  if(hasThicknessMap){
    const mapCard=createLayerCard({name:'Mapa de espessura da gengiva',subtitle:'Análise · cores relativas em milímetros',role:'thickness-map',color:'#42c879',visible:gingivaThicknessOverlay.visible,onVisible:checked=>{gingivaThicknessMapActive=checked;gingivaThicknessOverlay.visible=checked;if(gingivaThicknessMapData?.mesh)gingivaThicknessMapData.mesh.visible=checked?false:gingivaThicknessMapData.originalVisible;if($('#gingivaThicknessFooterToggle')){$('#gingivaThicknessFooterToggle').setAttribute('aria-pressed',String(checked));$('#gingivaThicknessFooterToggle').textContent=checked?'Ocultar espessura':'Mapa de espessura';}if($('#gingivaThicknessLegend'))$('#gingivaThicknessLegend').hidden=!checked;layers();},opacity:gingivaThicknessOverlay.material.opacity??.98,onOpacity:value=>{gingivaThicknessOverlay.material.opacity=value;gingivaThicknessOverlay.material.transparent=value<1;gingivaThicknessOverlay.material.needsUpdate=true;requestViewportRender();},structure:true});
    appendLayerGroup(list,'Análise','1 camada',[mapCard]);
  }
  if(hasImported){
    const cards=importedSTLLayers.map(entry=>{
      const confidence=Number(entry.confidence??entry.mesh.userData.classificationConfidence);
      const mode=entry.classificationMode||entry.mesh.userData.classificationMode;
      const automaticLabel=mode==='manual'?' · confirmado manualmente':mode==='restored'?' · restaurado do caso':Number.isFinite(confidence)?(confidence>=.7?' · detectado automaticamente':' · confirme o tipo'):'';
      const card=createLayerCard({name:entry.file.name,subtitle:(layerRoleLabels[entry.role]||'Outra camada')+automaticLabel,role:entry.role,color:layerColorHex(STL_LAYER_COLORS[entry.role]),layerId:`stl-layer:${entry.mesh.userData.layerId}`,visible:entry.visible,onVisible:checked=>{entry.visible=checked;entry.mesh.userData.layerVisible=checked;entry.mesh.visible=checked;},opacity:entry.opacity,onOpacity:value=>{entry.opacity=value;entry.mesh.userData.layerOpacity=value;applyImportedLayerOpacity(entry);},onDelete:()=>deleteImportedLayer(entry)});
      const role=card._roleSelect;
      role.onchange=()=>{if(role.value==='reference'){for(const other of importedSTLLayers)if(other!==entry&&other.role==='reference'){other.role='variant';other.mesh.userData.layerRole='variant';styleStlMaterial(other.material,'variant');other.mesh.userData.planningSurface=false;}entry.visible=true;entry.mesh.userData.layerVisible=true;entry.mesh.visible=true;}if(['gingiva','bone'].includes(role.value)){entry.visible=true;entry.mesh.userData.layerVisible=true;entry.mesh.visible=true;}entry.role=role.value;entry.classificationMode='manual';entry.confidence=1;entry.classificationReason='tipo confirmado manualmente';entry.mesh.userData.layerRole=entry.role;entry.mesh.userData.classificationMode='manual';entry.mesh.userData.classificationConfidence=1;entry.mesh.userData.classificationReason=entry.classificationReason;styleStlMaterial(entry.material,entry.role);ensureBoxProjectedUVs(entry.geometry,(REALISTIC_STL_PROFILES[entry.role]||REALISTIC_STL_PROFILES.other).uvScaleMm);entry.mesh.name=entry.role==='gingiva'?'lower-gum':entry.file.name;updateImportedReference();renderImportedLayerList();layers();window.dispatchEvent(new Event('intraoral-scan-ready'));};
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
      const geometry=new STLLoader().parse(bytes),positions=geometry.attributes.position;if(!positions?.count||positions.count%3||positions.array.some(value=>!Number.isFinite(value)))throw Error(`STL inválido: ${file.name}`);geometry.computeBoundingBox();const size=geometry.boundingBox.getSize(new THREE.Vector3());if(size.length()<=0||size.length()>20000)throw Error(`Dimensões inválidas em ${file.name}; confira a escala.`);computeWeldedStlNormals(geometry);
      const saved=savedLayers?.[index],profile=saved?{role:saved.role,visible:saved.visible,opacity:saved.opacity,confidence:1,reason:'classificação restaurada do caso',mode:'restored'}:{...layerProfileForFiles(file,selectedFiles),mode:'automatic'};
      ensureBoxProjectedUVs(geometry,(REALISTIC_STL_PROFILES[profile.role]||REALISTIC_STL_PROFILES.other).uvScaleMm);
       const material=createStlMaterial(profile.role);const mesh=new THREE.Mesh(geometry,material);mesh.name=profile.role==='gingiva'?'lower-gum':file.name;mesh.userData={jaw:'lower',layerId:`layer-${index+1}`,layerRole:profile.role,layerVisible:profile.visible,layerOpacity:profile.opacity,planningSurface:false,classificationConfidence:profile.confidence,classificationReason:profile.reason,classificationMode:profile.mode};mesh.visible=profile.visible;staged.push({file,bytes,geometry,material,mesh,role:profile.role,visible:profile.visible,opacity:profile.opacity,confidence:profile.confidence,classificationReason:profile.reason,classificationMode:profile.mode,objectPath:saved?.objectPath||null});
    }
    if(token!==loadId){for(const entry of staged){entry.geometry.dispose();entry.material.dispose();}return false;}
    if(!savedLayers&&!staged.some(entry=>entry.role==='reference'||entry.role==='gingiva')){const candidate=staged.find(entry=>entry.role==='variant');if(candidate){candidate.role='reference';candidate.mesh.userData.layerRole='reference';candidate.mesh.userData.planningSurface=true;candidate.visible=true;candidate.mesh.userData.layerVisible=true;candidate.mesh.visible=true;}}
    const preserveDicom=Boolean(window.protese3D?.hasDicomLayer?.());++epoch;clear({preserveDicom});importedSTLLayers=staged;currentSTLLayers=staged;articulated=false;lower.visible=true;for(const entry of staged){lower.add(entry.mesh);surfaces.push(entry.mesh);applyImportedLayerOpacity(entry);}const reference=staged.find(entry=>entry.role==='gingiva')||staged.find(entry=>entry.role==='reference');
    if(reference){const size=reference.geometry.boundingBox.getSize(new THREE.Vector3());viewBasis=viewBasisFromSize(size.toArray());$('#plateJaw').value='lower';$('#plateOffset').value='0';$('#plateOffset').dispatchEvent(new Event('input',{bubbles:true}));}
    updateImportedReference();renderImportedLayerList();$('#jawOpening').disabled=true;$('#unitConfirm').disabled=false;$('#unitConfirm').checked=false;unitsConfirmed=false;$('#caseName').textContent='Projeção em camadas';$('#caseStatus').textContent=`${staged.length} camadas · arcada inferior`;$('#scaleStatus').textContent='Unidades STL não confirmadas';syncUnitConfirmationUi();$('#buildPlate').disabled=!scanAudit;setAnatomyLayerVisible(true);if(preserveDicom)window.protese3D.fitDicomLayer(window.protese3D.getDicomLayer?.());else fit();setTool('select');layers();if(!savedLayers){const layerAction=$('[data-side-action="layers"]');if(layerAction?.getAttribute('aria-expanded')!=='true')layerAction?.click();}checkpoint();window.dispatchEvent(new Event('intraoral-scan-ready'));toast(`${staged.length} camadas carregadas no visualizador 3D.`);return true;
  }catch(error){for(const entry of staged){entry.geometry.dispose();entry.material.dispose();}$('#buildPlate').disabled=!scanAudit;toast(error.message||'Falha ao montar as camadas STL.');return false;}
}
$('#importLayersBtn').onclick=()=>$('#layerFilesInput').click();$('#layerFilesInput').addEventListener('change',event=>{const files=[...event.target.files];event.target.value='';importSTLLayers(files);});
document.addEventListener('keydown',e=>{if(e.key==='Escape'){endSurfaceDrag(true);setTool('select');selectPin(null);}const key=e.key.toLowerCase(),shortcut=e.ctrlKey||e.metaKey;if(shortcut&&(key==='z'||key==='y')){if(e.target instanceof Element&&e.target.closest('input,textarea,select,[contenteditable="true"]'))return;e.preventDefault();restoreHistory(key==='y'||e.shiftKey?1:-1);}});
// Structure controls: the ordered pins define the route; geometry runs in a worker.
const panel=document.createElement('section');panel.className='structure-panel';
panel.innerHTML=`<div class="inspector-section-head compact"><h2>Estrutura</h2></div>
<div class="visual-section-card">
  <div class="structure-start"><label for="plateJaw">Arcada</label><select id="plateJaw"><option value="lower">Inferior</option><option value="upper">Superior</option></select><button id="samplePlate" class="text-button" title="Carregar exemplo com 9 pinos">Exemplo (9 pinos)</button></div>
</div>
<div class="section-rule"></div>
<div class="visual-section-card">
  <div class="dimension-intro"><div><h3>Perfil da barra inferior</h3></div><div class="profile-preview" aria-hidden="true"><span class="profile-bar" id="profileBar"></span><span class="profile-caption">seção</span></div></div>
  <div class="dimension-duo"><div class="dimension-control"><div class="dimension-top"><label for="plateWidth">↔ Largura</label><div class="dimension-value"><input id="plateWidth" type="number" min="2" max="12" step=".1" value="4"><span>mm</span></div></div><input id="plateWidthRange" aria-label="Ajustar largura da barra" type="range" min="2" max="12" step=".1" value="4"><div class="range-ends"><span>2</span><span>12 mm</span></div></div>
  <div class="dimension-control"><div class="dimension-top"><label for="plateThickness">↕ Espessura</label><div class="dimension-value"><input id="plateThickness" type="number" min=".5" max="6" step=".1" value="1.5"><span>mm</span></div></div><input id="plateThicknessRange" aria-label="Ajustar espessura" type="range" min=".5" max="6" step=".1" value="1.5"><div class="range-ends"><span>0,5</span><span>6 mm</span></div></div></div>
  <div id="sizeHint" class="size-hint" role="status">Atualização automática ativa.</div>
</div>
<div class="section-rule compact-rule"></div>
<div class="superstructure-card">
  <div class="visual-section-title">
    <h3>Barra superior · Superestrutura</h3>
    <span class="visual-pill-tag">Mini pilares</span>
  </div>
  <div class="bar-model-grid" id="barModelGrid" role="radiogroup" aria-label="Modelo da barra superior">
    <button type="button" class="bar-model-card active" data-bar-model="square" aria-pressed="true">
      <svg viewBox="0 0 88 24" aria-hidden="true"><rect x="4" y="7" width="80" height="10" rx="2.5" fill="currentColor" opacity=".88"/></svg>
      <strong>Quadrada lisa</strong>
      <span>3,5 × 3,5 mm</span>
    </button>
    <button type="button" class="bar-model-card" data-bar-model="serrated" aria-pressed="false">
      <svg viewBox="0 0 88 24" aria-hidden="true"><path d="M4 17V10h6V6h6v4h6V6h6v4h6V6h6v4h6V6h6v4h6V6h6v4h6V6h6v4h8v7Z" fill="currentColor" opacity=".88"/></svg>
      <strong>Serrilhada</strong>
      <span>Retenção serrote</span>
    </button>
    <button type="button" class="bar-model-card" data-bar-model="ringed" aria-pressed="false">
      <svg viewBox="0 0 88 24" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="2.6"><circle cx="13" cy="12" r="5.5"/><circle cx="26" cy="12" r="5.5"/><circle cx="39" cy="12" r="5.5"/><circle cx="52" cy="12" r="5.5"/><circle cx="65" cy="12" r="5.5"/><circle cx="77" cy="12" r="5.5"/></g></svg>
      <strong>Anelada</strong>
      <span>Anéis vazados</span>
    </button>
    <button type="button" class="bar-model-card" data-bar-model="hexagonal" aria-pressed="false">
      <svg viewBox="0 0 88 24" aria-hidden="true"><path d="M4 10h80v4H4Z" fill="currentColor" opacity=".55"/><g fill="currentColor"><polygon points="15,6 20,9 20,15 15,18 10,15 10,9"/><polygon points="31,6 36,9 36,15 31,18 26,15 26,9"/><polygon points="47,6 52,9 52,15 47,18 42,15 42,9"/><polygon points="63,6 68,9 68,15 63,18 58,15 58,9"/><polygon points="78,6 83,9 83,15 78,18 73,15 73,9"/></g></svg>
      <strong>Sextavada</strong>
      <span>Elos hexagonais</span>
    </button>
  </div>
  <div class="pair-fields">
    <label>↕ Plano <span class="input-with-unit"><input id="superPlaneHeight" type="number" min="3" max="12" step=".5" value="5.5"><em>mm</em></span></label>
    <label>↔ Largura <span class="input-with-unit"><input id="superBarWidth" type="number" min="2.4" max="5.5" step=".1" value="3.5"><em>mm</em></span></label>
  </div>
  <label class="simple-toggle"><input id="superTiBaseRecess" type="checkbox" checked><span>Alojamento TiBase + canal do parafuso</span></label>
  <div class="superstructure-actions">
    <button type="button" id="buildSuperstructure" class="review-button">Gerar barra superior</button>
    <button type="button" id="exportSuperstructure" class="secondary-button" disabled>↓ STL superior</button>
  </div>
  <div class="superstructure-secondary-actions">
    <label class="ghost-button singular-upload-btn"><input id="singularTiBaseInput" type="file" accept=".stl" hidden><span>↑ STL Singular (TiBase)</span></label>
    <button type="button" id="removeSuperstructureBtn" class="text-button" hidden>✕ Remover</button>
  </div>
  <p id="superstructureStatus" class="help" role="status">Selecione o modelo e gere sobre 2+ mini pilares.</p>
</div>
<div class="section-rule compact-rule"></div>
<div class="prosthesis-fit-card">
  <div class="visual-section-title">
    <h3>Teste de encaixe · Prótese</h3>
    <span id="prosthesisFitBadge" class="prosthesis-fit-badge">Pronto</span>
  </div>
  <div class="superstructure-actions">
    <button type="button" id="runProsthesisFitBtn" class="review-button">Testar prótese no 3D</button>
    <button type="button" id="clearProsthesisFitBtn" class="secondary-button" disabled>Limpar teste</button>
  </div>
  <div id="prosthesisFitMetrics" class="prosthesis-fit-metrics" hidden>
    <div class="prosthesis-fit-metric"><span>Canais OK</span><strong id="pfMetricChannels">—</strong></div>
    <div class="prosthesis-fit-metric"><span>Parede mín.</span><strong id="pfMetricWall">—</strong></div>
    <div class="prosthesis-fit-metric"><span>Invasão</span><strong id="pfMetricOut">—</strong></div>
  </div>
  <div id="prosthesisFitIssues" class="prosthesis-fit-issues" aria-live="polite"></div>
  <div class="exploded-view-control">
    <label for="explodedViewRange"><span>↕ Vista explodida (inspeção)</span><output id="explodedViewValue">0 mm</output></label>
    <input id="explodedViewRange" type="range" min="0" max="16" step="0.5" value="0" aria-label="Afastar camadas na vista explodida">
  </div>
  <p id="prosthesisFitStatus" class="help" role="status">Ativa a camada Prótese (PROTESE.stl) no lugar exato da arcada e verifica canais dos parafusos, parede mínima e invasões.</p>
</div>
<div class="section-rule"></div>
<div class="inspector-section-head compact"><h3>Curvas da estrutura</h3></div>
<div class="visual-section-card curve-control">
  <button type="button" id="pickCurvePoint" class="visual-action-hero" aria-pressed="false" title="Clique em dois pontos da barra entre os mesmos pinos para delimitar o trecho.">
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="5" cy="17" r="2.5" fill="currentColor"/><circle cx="19" cy="7" r="2.5" fill="currentColor"/><path d="M7 15.5c3-5.5 7-5.5 10-7" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
    <span><strong>Marcar 2 pontos no 3D</strong><small>Delimitar trecho da barra</small></span>
  </button>
  <label class="field-row"><span>Trecho</span><select id="curveSpan" disabled><option>Adicione dois pinos</option></select></label>
  <div class="curve-value"><label for="curveBend">↔ Desvio lateral</label><output id="curveValue" for="curveBend">Automática</output></div>
  <input id="curveBend" type="range" min="-3" max="3" step=".1" value="0" disabled>
  <div class="range-ends"><span>−3 mm</span><span>0</span><span>+3 mm</span></div>
  <div class="pair-fields"><label>↔ Lateral <span class="input-with-unit"><input id="curveNumber" type="number" min="-3" max="3" step=".1" value="0" disabled><em>mm</em></span></label><label>↕ Vertical <span class="input-with-unit"><input id="curveVertical" type="number" min="-3" max="3" step=".1" value="0" disabled><em>mm</em></span></label></div>
  <button type="button" id="resetCurve" class="secondary-button full-button" disabled>↺ Voltar à curva automática</button>
</div>
<div class="section-rule"></div>
<div class="inspector-section-head compact"><h3>Encaixe e furos</h3></div>
<div class="visual-section-card">
  <div class="visual-section-title"><h3>Furos &amp; Arruelas</h3><span class="visual-pill-tag">Concêntrico</span></div>
  <div class="triple-fields secondary-measures"><label>Ø Furo <input id="plateHole" type="number" min="1" max="8" step=".1" value="3"><small>mm</small></label><label>↕ Gengiva <input id="plateOffset" type="number" min="0" max="2" step=".01" value="0"><small>mm</small></label><label>↕ Apoio <input id="supportHeight" type="number" min="0" max="12" step=".1" value="4"><small>mm</small></label></div>
  <div class="pair-fields washer-fields"><label>Ø Arruela <span class="input-with-unit"><input id="washerOuter" type="number" min="3.4" max="12" step=".1" value="5"><em>mm</em></span></label><label>↕ Alt. arruela <span class="input-with-unit"><input id="washerHeight" type="number" min=".2" max="4" step=".1" value=".8"><em>mm</em></span></label></div>
</div>
<div class="section-rule compact-rule"></div>
<div class="visual-section-card">
  <div class="visual-section-title"><h3>Apoio cilíndrico ao osso</h3><span class="visual-pill-tag">Manga óssea</span></div>
  <label class="visual-toggle-tile visual-toggle-wide" title="Amostra a topografia local do STL ósseo ao redor de cada parafuso.">
    <input id="boneSupportEnabled" type="checkbox" checked>
    <span class="tile-body tile-body-row">
      <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="7" y="4" width="10" height="14" rx="2" fill="currentColor" fill-opacity=".18" stroke="currentColor" stroke-width="1.5"/><path d="M5 19c2.5-1.5 4.5-1.5 7 0s4.5 1.5 7 0" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>
      <span><strong>Gerar manga sob cada parafuso</strong><small>Acompanha a cortical óssea</small></span>
    </span>
  </label>
  <label class="field-row"><span>↕ Folga óssea</span><span class="input-with-unit"><input id="boneSupportClearance" type="number" min="0" max=".5" step=".01" value=".10"><em>mm</em></span></label>
  <p id="pointCount" class="point-count">Pontos na arcada inferior: 0 (mínimo 2)</p>
  <details class="advanced-settings"><summary>Nota técnica do apoio ósseo</summary><p class="clinical-note">Com STL marcado como Osso, o apoio usa a cortical automaticamente; sem ele, usa a superfície ativa. Confira sempre no corte 2D.</p></details>
</div>
<div class="section-rule"></div>
<div class="structure-placement visual-section-card">
  <div class="visual-section-title"><h3>Posição da estrutura</h3><span class="visual-pill-tag">0,1 mm</span></div>
  <button id="movePlate" class="visual-action-hero" disabled>
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 4v16M4 12h16M12 4l-2.5 3M12 4l2.5 3M12 20l-2.5-3M12 20l2.5-3M4 12l3-2.5M4 12l3 2.5M20 12l-3-2.5M20 12l-3 2.5" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/></svg>
    <span><strong>Mover no modelo 3D</strong><small>Arraste pelos eixos na cena</small></span>
  </button>
  <div class="nudge-grid">
    <div class="nudge-axis axis-x"><span>X</span><div class="nudge-row"><button type="button" class="nudge-btn" data-nudge-plate="x:-0.1" aria-label="Mover estrutura X -0,1 mm" disabled>−</button><input id="plateX" data-plate-axis="x" type="number" step=".1" value="0" aria-label="Estrutura X mm" disabled><button type="button" class="nudge-btn" data-nudge-plate="x:0.1" aria-label="Mover estrutura X +0,1 mm" disabled>+</button></div></div>
    <div class="nudge-axis axis-y"><span>Y</span><div class="nudge-row"><button type="button" class="nudge-btn" data-nudge-plate="y:-0.1" aria-label="Mover estrutura Y -0,1 mm" disabled>−</button><input id="plateY" data-plate-axis="y" type="number" step=".1" value="0" aria-label="Estrutura Y mm" disabled><button type="button" class="nudge-btn" data-nudge-plate="y:0.1" aria-label="Mover estrutura Y +0,1 mm" disabled>+</button></div></div>
    <div class="nudge-axis axis-z"><span>Z</span><div class="nudge-row"><button type="button" class="nudge-btn" data-nudge-plate="z:-0.1" aria-label="Mover estrutura Z -0,1 mm" disabled>−</button><input id="plateZ" data-plate-axis="z" type="number" step=".1" value="0" aria-label="Estrutura Z mm" disabled><button type="button" class="nudge-btn" data-nudge-plate="z:0.1" aria-label="Mover estrutura Z +0,1 mm" disabled>+</button></div></div>
  </div>
  <button id="resetPlatePosition" class="secondary-button full-button" disabled>↺ Zerar deslocamento</button>
</div>
<div class="section-rule"></div>
<div class="inspector-section-head compact"><h3>Revisão e Protocolo</h3></div>
<div class="visual-section-card">
  <div id="buildGuidance" class="help" role="status" aria-live="polite">A prévia aparece após posicionar pelo menos dois pinos na mesma arcada.</div>
  <div class="visual-toggle-grid">
    <label class="visual-toggle-tile" title="Destaca em vermelho invasões maiores que 0,05 mm">
      <input id="distanceMapToggle" type="checkbox" checked>
      <span class="tile-body">
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="7" fill="currentColor" fill-opacity=".18" stroke="currentColor" stroke-width="1.6"/><circle cx="12" cy="12" r="2.8" fill="currentColor"/></svg>
        <strong>Mapa contato</strong>
        <small>Invasão &gt; 0,05 mm</small>
      </span>
    </label>
    <label class="visual-toggle-tile" title="Oculta a anatomia e exibe somente a estrutura 3D">
      <input id="isolatePlate" type="checkbox">
      <span class="tile-body">
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 15c2.5-5 5.5-7 8-7s5.5 2 8 7" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="12" cy="8" r="2" fill="currentColor"/></svg>
        <strong>Só estrutura</strong>
        <small>Isolar peça 3D</small>
      </span>
    </label>
  </div>
  <div class="visual-export-grid review-tools">
    <button id="exportProtocol" type="button" class="visual-export-btn" disabled><strong>Ficha</strong><small>Protocolo</small></button>
    <button id="exportReport" type="button" class="visual-export-btn" disabled><strong>JSON</strong><small>Relatório</small></button>
    <button id="exportReviewPackage" type="button" class="visual-export-btn" disabled><strong>Pacote</strong><small>Revisão</small></button>
  </div>
  <button id="cancelBuild" class="ghost-button full-button" disabled>✕ Cancelar cálculo</button>
  <details class="advanced-settings" open>
    <summary>Diagnósticos da malha</summary>
    <p id="plateStatus" class="geometry-status" role="status">Nenhuma estrutura gerada.</p>
    <p id="surfaceFitStatus" class="geometry-status" role="status">Verificação STL pendente.</p>
    <p id="meshQualityStatus" class="geometry-status" role="status">Qualidade da malha pendente.</p>
    <p id="gingivaThicknessStatus" class="geometry-status" role="status">Espessura da gengiva pendente.</p>
  </details>
  <details class="advanced-settings">
    <summary>Resolução da malha</summary>
    <label class="field-row">Discretização <select id="meshTolerance"><option value="0.05">0,05 mm</option><option value="0.02" selected>0,02 mm</option><option value="0.01">0,01 mm</option><option value="0.005">0,005 mm</option></select></label>
  </details>
</div>`;
$('#structureView').append(panel);
// Group controls without moving or recreating inputs: listeners and values stay intact.
{
  const names=['structure','structure','curve','fit','position','review'];
  let group=document.createElement('div'),index=0;
  group.className='context-group';group.dataset.context=names[index];
  for(const node of [...panel.childNodes]){
    if(node.nodeType===1&&node.classList.contains('section-rule')&&!node.classList.contains('compact-rule')){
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
$('#screwInsertPreset').onchange=e=>{syncScrewInsertCards();syncPlacementGhostModel();if(tool==='screw'){setTool('screw');closeScrewInsertDock();}};
function setWizardStep(step){wizardStep=Number(step)||1;document.querySelectorAll('.wizard-step').forEach(b=>{const current=Number(b.dataset.wizardStep);b.classList.toggle('active',current===wizardStep);b.classList.toggle('complete',current<wizardStep);});document.body.dataset.wizardStep=wizardStep;const guide=[['Confira o exame','Importe o STL ou use a anatomia demonstrativa para começar.'],['Posicione os parafusos','Clique na arcada para inserir e use a lista para confirmar a sequência.'],['Ajuste a barra','Defina largura, espessura e afastamento; a prévia atualiza no mesmo lugar.'],['Revise e exporte','Confira a folga, o mapa de distância e só então baixe o STL de estudo.']][wizardStep-1];if($('#stepGuide')){$('#stepGuide').querySelector('.step-guide-kicker').textContent='Passo '+wizardStep+' de 4';$('#stepGuide').querySelector('strong').textContent=guide[0];$('#stepGuide').querySelector('span:last-child').textContent=guide[1];}if(wizardStep===1){setRightPlanningContext('planning');showInspectorTab('planning');setTool('select');fit();toast('Passo 1: Confira o exame.');}else if(wizardStep===2){setRightPlanningContext('pins');showInspectorTab('pins');setTool(pins.length?'select':'screw');toast('Passo 2: Posicione os parafusos.');}else if(wizardStep===3){setRightPlanningContext('structure');showInspectorTab('structure');setTool('select');$('#plateWidth').scrollIntoView({behavior:'smooth',block:'center'});toast('Passo 3: Ajuste a barra.');}else{setRightPlanningContext('review');showInspectorTab('structure');$('#buildGuidance').scrollIntoView({behavior:'smooth',block:'center'});if(plate)validatePlatePlacement();toast('Passo 4: Revise e exporte.');}}
document.querySelectorAll('.wizard-step').forEach(b=>b.onclick=()=>setWizardStep(b.dataset.wizardStep));
if($('#wizardNext'))$('#wizardNext').onclick=()=>setWizardStep(wizardStep>=4?1:wizardStep+1);
function setRightPlanningContext(action){const panel=$('#planningPanel');if(panel)panel.dataset.activeContext=action;const structureView=$('#structureView');if(structureView){if(['structure','curve','fit','position','review'].includes(action))structureView.dataset.activeContext=action;else delete structureView.dataset.activeContext;}const rightOpen=!$('.workspace')?.classList.contains('right-closed');document.querySelectorAll('[data-side-action][aria-controls="planningPanel"]').forEach(button=>{const active=rightOpen&&button.dataset.sideAction===action;button.classList.toggle('active',active);button.setAttribute('aria-expanded',String(active));});}
function showInspectorTab(name){const structure=name==='structure';$('#structureView').hidden=!structure;$('#pinsView').hidden=name!=='pins';for(const button of document.querySelectorAll('[data-panel-tab]'))button.setAttribute('aria-selected',String(button.dataset.panelTab===name));const current=$('#planningPanel')?.dataset.activeContext;if(name==='planning'||name==='pins')setRightPlanningContext(name);else if(name==='structure'&&!['review','position','curve','fit'].includes(current))setRightPlanningContext('structure');$('.inspector-scroll').scrollTop=0;}
const sideTargets={planning:['right',null],source:['left','.model-source'],layers:['left','#upperToggle'],views:['left','#fitBtn'],jaw:['left','#jawOpening'],pins:['right','#quickInsertPin'],structure:['right','#plateWidth'],curve:['right','#curveSpan'],fit:['right','#plateHole'],position:['right','#movePlate'],review:['right','#buildGuidance']};
document.querySelectorAll('[data-side-action]').forEach(button=>button.addEventListener('click',()=>{
  const action=button.dataset.sideAction;
  if(action==='dicom'){$('#openDicomExam').click();return;}
  const [side,selector]=sideTargets[action],workspace=$('.workspace');
  const isClosed=workspace.classList.contains(`${side}-closed`);
  const wasOpen=!isClosed&&button.getAttribute('aria-expanded')==='true';
  document.querySelectorAll(`[data-side-action][aria-controls="${button.getAttribute('aria-controls')}"]`).forEach(item=>{item.setAttribute('aria-expanded','false');item.classList.remove('active');});
  workspace.classList.toggle(`${side}-closed`,wasOpen);
  if(wasOpen){requestAnimationFrame(resize);return;}
  button.setAttribute('aria-expanded','true');button.classList.add('active');
  if(side==='right'){setRightPlanningContext(action);showInspectorTab(action==='pins'?'pins':action==='planning'?'planning':'structure');}
  const host=side==='left'?$('.left-panel'):$('#structureView');
  if(side==='left')host.dataset.activeContext=action;
  const target=$(selector);target?.scrollIntoView({block:'nearest',behavior:'smooth'});
  requestAnimationFrame(resize);
}));
document.querySelectorAll('[data-panel-tab]').forEach(button=>button.onclick=()=>{setRightPlanningContext(button.dataset.panelTab);showInspectorTab(button.dataset.panelTab);});
$('#quickInsertPin').onclick=()=>{setRightPlanningContext('pins');showInspectorTab('pins');setTool('screw');};
$('#quickInsertMiniPillar').onclick=()=>{setRightPlanningContext('pins');showInspectorTab('pins');setTool('miniPillar');};
setRightPlanningContext('planning');
showInspectorTab('planning');
document.querySelectorAll('[data-side-action]').forEach(button=>{
  const controls=button.getAttribute('aria-controls');
  const closed=controls==='planningPanel'?$('.workspace')?.classList.contains('right-closed'):$('.workspace')?.classList.contains('left-closed');
  if(closed){button.classList.remove('active');button.setAttribute('aria-expanded','false');}
});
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
const plateWorkerUrl='./plate-worker.js?v=69';
let buildStartedAt=0,lastBuildDurationMs=6000,buildProgressPercent=0,buildProgressStageText='',buildProgressInterval=0;
function formatEtaText(elapsedMs,percent){
  if(percent>=99)return 'Finalizando…';
  const elapsedSec=elapsedMs/1000;
  let remainingSec;
  if(percent>=15&&elapsedMs>=600){
    const estimatedTotal=(elapsedMs/(percent/100))*0.65+lastBuildDurationMs*0.35;
    remainingSec=Math.max(1,Math.ceil((estimatedTotal-elapsedMs)/1000));
  }else{
    remainingSec=Math.max(1,Math.ceil((lastBuildDurationMs-elapsedMs)/1000));
  }
  if(elapsedMs>lastBuildDurationMs*1.6&&percent<90)return `${Math.round(elapsedSec)} s decorridos · finalizando cálculo`;
  return `~${remainingSec} s restante${remainingSec===1?'':'s'}`;
}
function renderBuildProgress(){
  const pill=$('#buildProgressPill'),pctEl=$('#buildProgressPercent'),fillEl=$('#buildProgressFill'),barEl=$('#buildProgressBar'),stageEl=$('#buildProgressStage'),etaEl=$('#buildProgressEta');
  const shown=Math.max(0,Math.min(99,Math.round(buildProgressPercent)));
  if(pill)pill.hidden=false;
  if(pctEl)pctEl.textContent=`${shown}%`;
  if(fillEl)fillEl.style.width=`${shown}%`;
  if(barEl)barEl.setAttribute('aria-valuenow',String(shown));
  if(stageEl&&buildProgressStageText)stageEl.textContent=buildProgressStageText;
  if(etaEl)etaEl.textContent=formatEtaText(Date.now()-buildStartedAt,shown);
  const quick=$('#quickBuildPlate');
  if(quick&&quick.disabled)quick.textContent=`Calculando… ${shown}%`;
  const mainBtn=$('#buildPlate');
  if(mainBtn&&mainBtn.disabled)mainBtn.textContent=`Atualizando… ${shown}%`;
}
function startBuildProgress(live){
  clearInterval(buildProgressInterval);
  buildStartedAt=Date.now();
  buildProgressPercent=2;
  buildProgressStageText=live?'Atualizando estrutura…':'Iniciando geração da estrutura…';
  renderBuildProgress();
  buildProgressInterval=setInterval(()=>{
    if(!workerBusy){clearInterval(buildProgressInterval);return;}
    const cap=buildProgressPercent<28?26:buildProgressPercent<66?64:buildProgressPercent<78?76:buildProgressPercent<90?88:98;
    if(buildProgressPercent<cap)buildProgressPercent=Math.min(cap,buildProgressPercent+1);
    renderBuildProgress();
  },320);
}
function updateBuildProgress(percent,stage){
  if(Number.isFinite(percent)&&percent>buildProgressPercent)buildProgressPercent=Math.min(99,percent);
  if(stage)buildProgressStageText=stage;
  renderBuildProgress();
}
function finishBuildProgress(succeeded){
  clearInterval(buildProgressInterval);
  if(succeeded&&buildStartedAt>0){
    const elapsed=Date.now()-buildStartedAt;
    if(elapsed>=200&&elapsed<90000)lastBuildDurationMs=Math.round(lastBuildDurationMs*0.4+elapsed*0.6);
  }
  const pill=$('#buildProgressPill');
  if(pill)pill.hidden=true;
}
let worker=new Worker(plateWorkerUrl,{type:'module'}),buildTimer,liveBuildTimer=0,liveBuildRequested=false,liveBuildDirty=false;
const inputIds=['plateWidth','plateThickness','plateHole','plateOffset','supportHeight','washerOuter','washerHeight','boneSupportEnabled','boneSupportClearance','meshTolerance','plateJaw'];
function structureInput(){const jaw=$('#plateJaw').value,reference=surfaceReferenceByJaw[jaw],boneSurface=boneSurfaceReferenceByJaw[jaw];return {points:pins.filter(p=>p.userData.jaw===jaw).map(p=>{const position=p.position.toArray(),override=p.userData.normalOverride,raw=override||new THREE.Vector3(0,1,0).applyQuaternion(p.quaternion).toArray(),normal=override?new THREE.Vector3(...override).normalize().toArray():surfaceAlignedPinNormal(position,raw,reference);return {position,normal,role:p.userData.role||'fixation',number:p.userData.number,label:`Parafuso ${p.userData.number}`,diameter:Number.isFinite(Number(p.userData.diameter))?Number(p.userData.diameter):undefined,length:Number.isFinite(Number(p.userData.length))?Number(p.userData.length):undefined,prostheticConnector:p.userData.prostheticConnector?{...p.userData.prostheticConnector}:null};}),miniPillars:miniPillars.filter(p=>p.jaw===jaw).map(({id,t,position,normal,height,baseDiameter,topDiameter,liftMm})=>{
  const upright=$('#miniPillarUprightToggle')?.checked!==false;
  const cupHeightMm=THREE.MathUtils.clamp(Number($('#miniPillarCupHeight')?.value)||1.5,.6,4.5);
  const occlusalAxis=upright?uprightMiniPillarNormal(jaw,Array.isArray(normal)?new THREE.Vector3(...normal):null).toArray():normal;
  return {id,t,position,normal:occlusalAxis,height,baseDiameter,topDiameter,liftMm:Number(liftMm)||0,cupHeightMm,cupAxis:occlusalAxis,...($('#miniPillarCupStandard')?.checked?{cupInnerDiameterMm:4.1,cupWallThicknessMm:.45}:{})};
}),width:Number($('#plateWidth').value),thickness:Number($('#plateThickness').value),hole:Number($('#plateHole').value),offset:Number($('#plateOffset').value),supportHeight:Number($('#supportHeight').value),washerOuter:Number($('#washerOuter').value),washerHeight:Number($('#washerHeight').value),boneSupport:{...DEFAULT_BONE_SUPPORT,enabled:$('#boneSupportEnabled')?.checked!==false,clearanceMm:Number($('#boneSupportClearance')?.value??DEFAULT_BONE_SUPPORT.clearanceMm)},tolerance:Number($('#meshTolerance').value),localReliefMm,surface:reference,boneSurface,surfaceFit:reference?{enabled:true,source:'STL reference surface'}:null};}
const structureInputBoneGuard=structureInput;
structureInput=function(){const input=structureInputBoneGuard();if(!importedSTLLayers.some(entry=>entry.role==='bone'&&surfaces.includes(entry.mesh)))input.boneSurface=null;return input;};
function structureParameters(){const {surface,boneSurface,...parameters}=structureInput();return parameters;}
function startBuild({live=false}={}){clearTimeout(liveBuildTimer);liveBuildDirty=false;if(!unitsConfirmed){guideUnitConfirmation();return false;}const input=structureInput();input.placementMm=platePlacement.toArray();if(input.points.length<2){$('#plateStatus').textContent='A arcada selecionada tem '+input.points.length+' pino(s).';showBuildFailure('Escolha entre 2 e 24 pontos na mesma arcada.');return false;}if(!live)removePlate();if(workerBusy)restartWorker();input.surfaceRevision=surfaceRevision;input.hasSurface=Boolean(input.surface);if(workerSurfaceRevision===surfaceRevision)input.surface=null;else workerSurfaceRevision=surfaceRevision;liveBuildRequested=live;pendingSignature=signature();const id=++buildId;$('#buildPlate').disabled=true;$('#exportStudyPlate').disabled=true;$('#buildPlate').textContent=live?'Atualizando…':'Gerando prévia…';$('#footerState').textContent=live?'Atualizando estrutura em tempo real':'Calculando e verificando a malha';$('#footerState').classList.toggle('warning',false);$('#cancelBuild').disabled=false;$('#plateStatus').textContent=live?'Atualizando a malha com as novas medidas…':'Construindo e verificando a malha…';$('#buildGuidance').textContent=live?'A prévia anterior permanece visível até a nova malha ficar pronta.':'Verificando percurso e tentando ajustes próximos de afastamento…';$('#buildGuidance').className='help';clearTimeout(buildTimer);buildTimer=setTimeout(()=>cancelCalculation('Cálculo excedeu 90 segundos. Simplifique o percurso ou reduza a resolução.'),90000);workerBusy=true;startBuildProgress(live);worker.postMessage({id,input});return true;}
const startBuildBase=startBuild;
startBuild=function(options={}){
  if(!unitsConfirmed){guideUnitConfirmation();return false;}
  return startBuildBase(options);
};
function scheduleLiveBuild(){
  const jaw=$('#plateJaw')?.value||'lower';
  const eligiblePins=pins.filter(pin=>pin.userData.jaw===jaw).length>=2;
  // A first preview is now automatic as soon as the selected arch has two
  // screws.  A mini pillar can be added before or after that point; it joins
  // the same debounced queue instead of forcing a manual rebuild.
  if(!eligiblePins)return;
  liveBuildDirty=true;
  clearTimeout(liveBuildTimer);
  $('#buildPlate').disabled=true;
  $('#exportPlate').disabled=true;
  $('#exportStudyPlate').disabled=true;
  $('#exportReport').disabled=true;
  if($('#exportProtocol'))$('#exportProtocol').disabled=true;
  if($('#exportReviewPackage'))$('#exportReviewPackage').disabled=true;
  $('#buildPlate').textContent='Atualizando…';
  $('#footerState').textContent='Atualizando estrutura em tempo real…';
  $('#footerState').classList.remove('warning');
  $('#plateStatus').textContent='A prévia será atualizada automaticamente após a última alteração.';
  $('#buildGuidance').textContent='A prévia anterior permanece visível enquanto a nova geometria é calculada.';
  $('#buildGuidance').className='help';
  liveBuildTimer=setTimeout(()=>{
    // Never terminate an in-flight geometry calculation just because the
    // user made another edit.  receiveBuild() will consume this dirty flag
    // and schedule the newest snapshot after the current worker finishes.
    if(workerBusy)return;
    liveBuildDirty=false;
    startBuild({live:true});
  },350);
}
function checkGumClearance(vertices,jawName,translation=[0,0,0]){const jaw=jawName==='lower'?lower:upper,gums=surfaces.filter(m=>m.userData.jaw===jawName&&m.name.toLowerCase().includes('gum')),reference=surfaceReferenceByJaw[jawName];scene.updateMatrixWorld(true);const gap=.1,point=new THREE.Vector3(),a=new THREE.Vector3(),b=new THREE.Vector3(),c=new THREE.Vector3(),closest=new THREE.Vector3(),triangle=new THREE.Triangle();let sampled=0,min=Infinity;if(!gums.length&&reference?.count){for(let i=0;i<vertices.length/3;i+=Math.max(1,Math.floor(vertices.length/3/500))){point.set(vertices[i*3]+translation[0],vertices[i*3+1]+translation[1],vertices[i*3+2]+translation[2]);sampled++;for(let j=0;j<reference.count;j++){const dx=point.x-reference.positions[j*3],dy=point.y-reference.positions[j*3+1],dz=point.z-reference.positions[j*3+2];min=Math.min(min,Math.hypot(dx,dy,dz));}if(min<gap)return {verified:false,reason:'Contato com a superfície do STL detectado. Aumente o afastamento ou revise os pinos.',sampledVertices:sampled,minDistanceMm:min};}return {verified:false,reason:'Superfície do STL usada como referência; a folga total ainda não foi comprovada.',sampledVertices:sampled,minDistanceMm:min};}if(!gums.length)return {verified:false,reason:'Modelo sem gengiva separada para verificar.'};for(let i=0;i<vertices.length/3;i+=Math.max(1,Math.floor(vertices.length/3/1200))){point.set(vertices[i*3]+translation[0],vertices[i*3+1]+translation[1],vertices[i*3+2]+translation[2]);sampled++;for(const gum of gums){const attr=gum.geometry.attributes.position,index=gum.geometry.index,matrix=jaw.matrixWorld.clone().invert().multiply(gum.matrixWorld);for(let j=0;j<(index?index.count:attr.count);j+=3){a.fromBufferAttribute(attr,index?index.getX(j):j).applyMatrix4(matrix);b.fromBufferAttribute(attr,index?index.getX(j+1):j+1).applyMatrix4(matrix);c.fromBufferAttribute(attr,index?index.getX(j+2):j+2).applyMatrix4(matrix);if(Math.abs(point.x-a.x)>20&&Math.abs(point.x-b.x)>20&&Math.abs(point.x-c.x)>20)continue;triangle.set(a,b,c).closestPointToPoint(point,closest);const d=closest.distanceTo(point);min=Math.min(min,d);if(d<gap)return {verified:false,reason:'Contato com a gengiva detectado. Mova a estrutura para fora da gengiva.',sampledVertices:sampled,minDistanceMm:d};}}}return {verified:false,reason:'Amostragem sem contato detectado; a folga total ainda não foi comprovada.',sampledVertices:sampled,minDistanceMm:min};}
function signature(){
  // Both reference meshes are tracked by surfaceRevision. Serializing their
  // vertex buffers here stalled the UI on every status and export check.
  const input=structureParameters();
  return JSON.stringify({input,surfaceRevision,epoch,unitsConfirmed});
}
function removeContactMarker(){if(contactMarker){contactMarker.parent?.remove(contactMarker);disposeObject(contactMarker);contactMarker=null;}}
function nonExemptContactPoint(...candidates){
  const regions=buildReport?.gingivaContactExemptions;
  const placement=platePlacement.toArray();
  return candidates.find(point=>Array.isArray(point)&&(!Array.isArray(regions)||!pointInExemptRegion(point,regions,.08,placement)))||null;
}
function currentContactPoint(){return nonExemptContactPoint(buildReport?.surfaceCrossingPoint,buildReport?.lastDistanceMap?.worstPoint);}
function showContactMarker(jawName,point){
  removeContactMarker();
  if(!point)return;
  if(plate&&platePivot){
    updateContactOverlay(plate.userData.distanceContactMask||buildReport?.lastDistanceMap?.contactMask||null,[point]);
    requestViewportRender();
    return;
  }
  const jaw=jawName==='lower'?lower:upper;
  contactMarker=new THREE.Mesh(new THREE.SphereGeometry(.9,16,12),new THREE.MeshBasicMaterial({color:0xe82a2a,depthTest:false,transparent:true,opacity:.88}));
  contactMarker.position.set(point[0],point[1],point[2]);
  contactMarker.renderOrder=19;
  jaw.add(contactMarker);
  requestViewportRender();
}
function contactSpanForPoint(point,jawName){const ordered=pins.filter(pin=>pin.userData.jaw===jawName),pin=nearestPinToPoint(point,jawName);if(!pin)return null;const index=ordered.indexOf(pin),candidates=[ordered[index-1],ordered[index+1]].filter(Boolean);if(!candidates.length)return {pin,other:null};const target=new THREE.Vector3(...point);const other=candidates.sort((a,b)=>a.position.distanceToSquared(target)-b.position.distanceToSquared(target))[0];return {pin,other};}
let contactTooltipHideTimer=0,contactTooltipHovered=false,contactTooltipKey='';
{
  const tip=$('#contactTooltip');
  if(tip){
    tip.addEventListener('pointerenter',()=>{contactTooltipHovered=true;clearTimeout(contactTooltipHideTimer);});
    tip.addEventListener('pointerleave',()=>{contactTooltipHovered=false;scheduleHideContactTooltip();});
  }
}
function scheduleHideContactTooltip(){
  clearTimeout(contactTooltipHideTimer);
  contactTooltipHideTimer=setTimeout(()=>{if(!contactTooltipHovered)hideContactTooltip(true);},550);
}
function hideContactTooltip(immediate=true){
  if(!immediate&&contactTooltipHovered)return;
  clearTimeout(contactTooltipHideTimer);
  contactTooltipKey='';
  const tooltip=$('#contactTooltip');
  if(tooltip){tooltip.hidden=true;tooltip.replaceChildren();}
  if(renderer?.domElement&&!renderer.domElement.matches(':hover'))renderer.domElement.style.cursor='';
}
function executeContactRemediation(action){
  if(!action)return;
  const jaw=buildReport?.jaw||$('#plateJaw')?.value||'lower';
  hideContactTooltip(true);
  if(action.type==='spanVertical'||action.type==='spanBend'){
    const [numA,numB]=String(action.spanKey||'').split('-').map(Number);
    const spans=curveSpans();
    const span=spans.find(s=>s.key===action.spanKey||s.reverse===action.spanKey||(Number.isFinite(numA)&&Number.isFinite(numB)&&((s.a.userData.number===numA&&s.b.userData.number===numB)||(s.a.userData.number===numB&&s.b.userData.number===numA))));
    if(!span){toast('Trecho não encontrado. Revise os pinos da arcada.');return;}
    syncCurveControls();
    const select=$('#curveSpan');
    if(select)select.value=span.key;
    if(action.type==='spanVertical'){
      const next=THREE.MathUtils.clamp(Number(((span.vertical||0)+action.delta).toFixed(2)),-3,3);
      applyVerticalCurve(next);
      syncCurveControls();
      toast(`Trecho ${span.a.userData.number} → ${span.b.userData.number} ajustado para ${next>=0?'+':''}${next.toFixed(1).replace('.',',')} mm vertical.`);
    }else{
      const next=THREE.MathUtils.clamp(Number(((span.value||0)+action.delta).toFixed(2)),-3,3);
      applyCurveEdit(next);
      syncCurveControls();
      toast(`Curva ${span.a.userData.number} → ${span.b.userData.number} desviada para ${next>=0?'+':''}${next.toFixed(1).replace('.',',')} mm.`);
    }
    return;
  }
  if(action.type==='miniPillarLift'){
    const pillar=miniPillars.find(item=>item.id===action.pillarId);
    if(!pillar){toast('Mini pilar não encontrado.');return;}
    pillar.liftMm=THREE.MathUtils.clamp(Number(((Number(pillar.liftMm)||0)+action.delta).toFixed(2)),0,4);
    selectMiniPillar(pillar);
    markMiniPillarsPending();
    checkpoint();
    toast(`Mini pilar ${pillar.id} elevado em +${pillar.liftMm.toFixed(1).replace('.',',')} mm. Atualizando estrutura…`);
    return;
  }
  if(action.type==='pinHeight'){
    const pin=pins.find(p=>p.userData.jaw===jaw&&p.userData.number===action.pinNumber);
    if(!pin){toast('Parafuso não encontrado.');return;}
    selectPin(pin);
    const next=Number(((Number(pin.userData.heightOffset)||0)+action.delta).toFixed(2));
    setPinHeight(next);
    checkpoint();
    toast(`Parafuso ${pin.userData.number} elevado para ${next.toFixed(1).replace('.',',')} mm.`);
    return;
  }
  if(action.type==='plateOffset'){
    const input=$('#plateOffset');
    if(!input)return;
    const next=THREE.MathUtils.clamp(Number(((Number(input.value)||0)+action.delta).toFixed(2)),0,2);
    input.value=String(next);
    input.dispatchEvent(new Event('input',{bubbles:true}));
    checkpoint();
    scheduleLiveBuild();
    toast(`Afastamento da gengiva ajustado para ${next.toFixed(2).replace('.',',')} mm.`);
    return;
  }
  if(action.type==='boneClearance'){
    const input=$('#boneSupportClearance');
    if(!input)return;
    const next=THREE.MathUtils.clamp(Number(((Number(input.value)||0)+action.delta).toFixed(2)),0,.5);
    input.value=String(next);
    input.dispatchEvent(new Event('input',{bubbles:true}));
    checkpoint();
    scheduleLiveBuild();
    toast(`Folga ao osso ajustada para ${next.toFixed(2).replace('.',',')} mm.`);
    return;
  }
  if(action.type==='moveMiniPillar'){
    const pillar=miniPillars.find(p=>p.jaw===jaw&&p.id===action.pillarId);
    if(!pillar)return;
    selectMiniPillar(pillar);
    setTool('miniPillarMove');
    toast(`Clique na nova posição do Mini pilar ${pillar.id} na anatomia.`);
    return;
  }
  if(action.type==='movePin'){
    const pin=pins.find(p=>p.userData.jaw===jaw&&p.userData.number===action.pinNumber);
    if(!pin)return;
    selectPin(pin);
    setTool('reposition');
    toast(`Clique ou arraste o Parafuso ${pin.userData.number} para a nova posição.`);
    return;
  }
  if(action.type==='crossSection'){
    $('#pillCrossSection')?.click();
  }
}
function updateContactTooltip(e,kind,hitPoint=null){
  const tooltip=$('#contactTooltip');
  if(!tooltip)return;
  const jaw=buildReport?.jaw||$('#plateJaw')?.value||'lower';
  const point=hitPoint||currentContactPoint();
  if(!point){hideContactTooltip(true);return;}
  const dmMin=buildReport?.lastDistanceMap?.minDistanceMm;
  const depthMm=Number.isFinite(dmMin)&&dmMin<0?Math.abs(dmMin):0.18;
  const jawPins=pins.filter(p=>p.userData.jaw===jaw).map(p=>({number:p.userData.number,position:p.position.toArray()}));
  const jawPillars=miniPillars.filter(p=>p.jaw===jaw&&Array.isArray(p.position)).map(p=>({id:p.id,position:p.position}));
  const exemptRegions=Array.isArray(buildReport?.gingivaContactExemptions)?buildReport.gingivaContactExemptions:[];
  const placementArr=platePlacement.toArray();
  const matchedSleeve=exemptRegions.find(region=>pointInExemptRegion(point,[region],.08,placementArr))||null;
  const inBoneSleeve=Boolean(matchedSleeve);
  const targetSurface=inBoneSleeve?'bone':'gingiva';
  const plan=diagnoseContactRemediation({
    point,
    pins:jawPins,
    miniPillars:jawPillars,
    depthMm,
    targetSurface,
    inBoneSleeve,
    sleevePinIndex:matchedSleeve?.pinIndex??null
  });
  if(!plan){hideContactTooltip(true);return;}
  const nextKey=`${plan.kind}:${plan.title}:${plan.kicker}`;
  if(tooltip.hidden||contactTooltipKey!==nextKey){
    contactTooltipKey=nextKey;
    const kicker=document.createElement('span');kicker.className='contact-tooltip-kicker';kicker.textContent=plan.kicker;
    const title=document.createElement('strong');title.textContent=plan.title;
    const detail=document.createElement('span');detail.textContent=plan.cause;
    const actionsRow=document.createElement('div');actionsRow.className='contact-fix-actions';
    for(const act of plan.actions){
      const btn=document.createElement('button');
      btn.type='button';
      btn.className='contact-fix-btn'+(act.primary?' is-primary':'');
      btn.textContent=act.label;
      btn.addEventListener('click',ev=>{ev.stopPropagation();executeContactRemediation(act);});
      actionsRow.append(btn);
    }
    const note=document.createElement('p');note.className='contact-tooltip-note';note.textContent='Você aplica o ajuste · Ctrl+Z desfaz.';
    tooltip.replaceChildren(kicker,title,detail,actionsRow,note);
    tooltip.hidden=false;
    const rect=renderer.domElement.getBoundingClientRect();
    const w=tooltip.offsetWidth||310,h=tooltip.offsetHeight||150;
    const left=Math.min(Math.max(10,rect.width-w-10),Math.max(10,e.clientX-rect.left+6));
    const top=Math.min(Math.max(10,rect.height-h-10),Math.max(10,e.clientY-rect.top-12));
    tooltip.style.left=`${left}px`;
    tooltip.style.top=`${top}px`;
  }
}
function removeContactOverlay(){if(contactOverlay){contactOverlay.parent?.remove(contactOverlay);disposeObject(contactOverlay);contactOverlay=null;}contactOverlayMask=null;}
function updateContactOverlay(mask,extraPoints=[]){
  if(!plate||!platePivot){removeContactOverlay();return;}
  const crossingList=[
    ...(Array.isArray(buildReport?.surfaceCrossingPoints)?buildReport.surfaceCrossingPoints:[]),
    ...(buildReport?.surfaceCrossingPoint?[buildReport.surfaceCrossingPoint]:[]),
    ...(Array.isArray(extraPoints)?extraPoints:[])
  ].filter(pt=>Array.isArray(pt)&&pt.length===3);
  const hasMask=Boolean(distanceMapActive&&mask?.some(Boolean));
  const hasCrossings=crossingList.length>0;
  if(!hasMask&&!hasCrossings){removeContactOverlay();return;}
  const cacheKey=`${hasMask?1:0}:${crossingList.length}:${platePlacement.x.toFixed(3)},${platePlacement.y.toFixed(3)},${platePlacement.z.toFixed(3)}`;
  if(contactOverlay&&contactOverlayMask===mask&&contactOverlay.userData.cacheKey===cacheKey){contactOverlay.visible=plate.visible;return;}
  removeContactOverlay();
  const source=plate.geometry,position=source.attributes.position,index=source.index;
  const px=platePlacement.x,py=platePlacement.y,pz=platePlacement.z;
  const localCrossings=crossingList.map(pt=>[pt[0]-px,pt[1]-py,pt[2]-pz]);
  const hitRadiusSq=.95*.95;
  const nearCrossing=(x,y,z)=>{
    for(let k=0;k<localCrossings.length;k++){
      const c=localCrossings[k],dx=x-c[0],dy=y-c[1],dz=z-c[2];
      if(dx*dx+dy*dy+dz*dz<=hitRadiusSq)return true;
    }
    return false;
  };
  const triCount=index?Math.floor(index.count/3):Math.floor(position.count/3);
  const directHit=new Uint8Array(triCount);
  const contactSeeds=[];
  const pushSeed=(x,y,z)=>{
    if(contactSeeds.length>=160)return;
    for(let k=0;k<contactSeeds.length;k++){
      const s=contactSeeds[k],dx=x-s[0],dy=y-s[1],dz=z-s[2];
      if(dx*dx+dy*dy+dz*dz<.25)return;
    }
    contactSeeds.push([x,y,z]);
  };
  for(const c of localCrossings)pushSeed(c[0],c[1],c[2]);
  for(let t=0;t<triCount;t++){
    const a=index?index.getX(t*3):t*3,b=index?index.getX(t*3+1):t*3+1,c=index?index.getX(t*3+2):t*3+2;
    let hit=Boolean(hasMask&&(mask[a]||mask[b]||mask[c]));
    const ax=position.getX(a),ay=position.getY(a),az=position.getZ(a);
    const bx=position.getX(b),by=position.getY(b),bz=position.getZ(b);
    const cx=position.getX(c),cy=position.getY(c),cz=position.getZ(c);
    const mx=(ax+bx+cx)/3,my=(ay+by+cy)/3,mz=(az+bz+cz)/3;
    if(!hit&&localCrossings.length){
      hit=nearCrossing(mx,my,mz)||nearCrossing(ax,ay,az)||nearCrossing(bx,by,bz)||nearCrossing(cx,cy,cz);
    }
    if(hit){directHit[t]=1;pushSeed(mx,my,mz);}
  }
  // Mirror underside contact onto the visible top face of the bar directly above
  // each contact point so the dentist sees every invasion clearly from above.
  const barThickness=Math.max(1.2,Number($('#plateThickness')?.value)||1.5);
  const mirrorRadius=barThickness+.45;
  const mirrorRadiusSq=mirrorRadius*mirrorRadius;
  const vertices=[];
  for(let t=0;t<triCount;t++){
    const a=index?index.getX(t*3):t*3,b=index?index.getX(t*3+1):t*3+1,c=index?index.getX(t*3+2):t*3+2;
    const ax=position.getX(a),ay=position.getY(a),az=position.getZ(a);
    const bx=position.getX(b),by=position.getY(b),bz=position.getZ(b);
    const cx=position.getX(c),cy=position.getY(c),cz=position.getZ(c);
    let show=Boolean(directHit[t]);
    if(!show&&contactSeeds.length){
      const mx=(ax+bx+cx)/3,my=(ay+by+cy)/3,mz=(az+bz+cz)/3;
      for(let k=0;k<contactSeeds.length;k++){
        const s=contactSeeds[k],dx=mx-s[0],dy=my-s[1],dz=mz-s[2];
        if(dx*dx+dy*dy+dz*dz<=mirrorRadiusSq){show=true;break;}
      }
    }
    if(show)vertices.push(ax,ay,az,bx,by,bz,cx,cy,cz);
  }
  if(!vertices.length)return;
  const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));geometry.computeVertexNormals();
  contactOverlay=new THREE.Mesh(geometry,new THREE.MeshBasicMaterial({color:0xe82a2a,transparent:true,opacity:.78*(plate.material.opacity??1),depthWrite:false,polygonOffset:true,polygonOffsetFactor:-2,polygonOffsetUnits:-2,side:THREE.DoubleSide}));
  contactOverlay.visible=plate.visible;contactOverlayMask=mask;contactOverlay.userData.contactMask=mask;contactOverlay.userData.cacheKey=cacheKey;contactOverlay.position.copy(plate.position);contactOverlay.renderOrder=plate.renderOrder+2;platePivot.add(contactOverlay);
  requestViewportRender();
}
function removePlate(){clearTimeout(placementCheckTimer);removeContactMarker();removeContactOverlay();if(platePivot){if(transform.object===platePivot)transform.detach();platePivot.parent?.remove(platePivot);disposeObject(platePivot);plate=null;platePivot=null;}requestViewportRender();plateBaseAudit=null;buildReport=null;$('#exportPlate').disabled=true;$('#exportStudyPlate').disabled=true;$('#exportReport').disabled=true;if($('#exportProtocol'))$('#exportProtocol').disabled=true;if($('#exportReviewPackage'))$('#exportReviewPackage').disabled=true;if($('#distanceLegend'))$('#distanceLegend').hidden=true;if(['plateMove','miniPillar','miniPillarMove'].includes(tool))setTool('select');syncPlateControls();updateSurfaceFitStatus();renderImportedLayerList();}
function checkPlate(){if(liveBuildRequested||liveBuildDirty)return;if(plate&&signature()!==plateSignature){const pillarsChanged=JSON.stringify(structureInput().miniPillars)!==JSON.stringify(buildReport?.miniPillars?.map(({dimensions})=>dimensions)||[]);$('#plateStatus').textContent=pillarsChanged?'Mini pilares alterados. A atualização automática será iniciada.':'Medidas ou percurso alterados. A atualização automática será iniciada.';$('#footerState').textContent='Atualização automática pendente';$('#footerState').classList.add('warning');$('#buildPlate').textContent='Atualizar prévia';}}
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
  return {positions:new Float32Array(positions),normals:new Float32Array(normals),source:mesh.name,mesh};
}
function internalBoneReference(jaw){
  const candidates=surfaces.filter(mesh=>{
    if(mesh.userData.jaw!==jaw)return false;
    const role=String(mesh.userData.layerRole||'').toLowerCase();
    const name=String(mesh.name||'').toLowerCase();
    return role==='bone'||/bone|osso|mandible|mandibula|maxilla|maxilar|cortical|alveolar/.test(name);
  });
  const mesh=candidates.find(candidate=>candidate.visible!==false)||candidates[0];
  if(!mesh?.geometry?.attributes?.position?.count)return null;
  mesh.updateWorldMatrix(true,false);
  if(!mesh.geometry.attributes.normal)mesh.geometry.computeVertexNormals();
  const position=mesh.geometry.attributes.position,normal=mesh.geometry.attributes.normal;
  const normalMatrix=new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld);
  const stride=Math.max(1,Math.ceil(position.count/12000));
  const positions=[],normals=[],point=new THREE.Vector3(),vector=new THREE.Vector3();
  for(let i=0;i<position.count;i+=stride){
    point.fromBufferAttribute(position,i).applyMatrix4(mesh.matrixWorld);
    vector.fromBufferAttribute(normal,i).applyNormalMatrix(normalMatrix).normalize();
    positions.push(point.x,point.y,point.z);normals.push(vector.x,vector.y,vector.z);
  }
  return {positions:new Float32Array(positions),normals:new Float32Array(normals),source:'STL ósseo',mesh};
}
function removeGingivaThicknessMap(){
  if(gingivaThicknessMapData?.mesh)gingivaThicknessMapData.mesh.visible=gingivaThicknessMapData.originalVisible;
  if(gingivaThicknessOverlay){gingivaThicknessOverlay.parent?.remove(gingivaThicknessOverlay);disposeObject(gingivaThicknessOverlay);gingivaThicknessOverlay=null;}
  gingivaThicknessMapData=null;
  if(gingivaHoverGuide){gingivaHoverGuide.parent?.remove(gingivaHoverGuide);disposeObject(gingivaHoverGuide);gingivaHoverGuide=null;}
  if($('#gingivaThicknessLegend'))$('#gingivaThicknessLegend').hidden=true;
  requestViewportRender();
}
function thicknessMapColor(value,min,max){
  const stops=[[0x2b63d9,0],[0x16b8d1,.25],[0x42c879,.5],[0xf2c744,.75],[0xe34d4d,1]];
  const span=Math.max(.001,max-min),t=Math.max(0,Math.min(1,(value-min)/span));
  for(let i=1;i<stops.length;i++)if(t<=stops[i][1]){const [a,ta]=stops[i-1],[b,tb]=stops[i],mix=(t-ta)/(tb-ta),color=new THREE.Color(a).lerp(new THREE.Color(b),mix);return color;}
  return new THREE.Color(stops.at(-1)[0]);
}
function updateGingivaThicknessLegend(result){
  const legend=$('#gingivaThicknessLegend');
  if(!legend)return;
  const min=$('#gingivaThicknessLegendMin'),max=$('#gingivaThicknessLegendMax'),coverage=$('#gingivaThicknessLegendCoverage');
  if(min)min.textContent=`${Number(result.minMm).toFixed(2).replace('.',',')} mm`;
  if(max)max.textContent=`${Number(result.maxMm).toFixed(2).replace('.',',')} mm`;
  if(coverage)coverage.textContent=result.status==='review'?'Passe o mouse sobre a gengiva para medir um ponto; áreas sem correspondência ficam sem cor.':'Passe o mouse sobre a gengiva para ver a espessura local; cores relativas à faixa medida. Shift + clique para conferir no DICOM.';
  legend.hidden=!gingivaThicknessMapActive;
}
function createThicknessVertexColors(mesh,samples,min,max){
  const position=mesh.geometry.attributes.position,colors=new Float32Array(position.count*3),cell=3,grid=new Map(),key=(x,y,z)=>`${x}:${y}:${z}`;
  for(const sample of samples){const p=sample.position,k=[Math.floor(p[0]/cell),Math.floor(p[1]/cell),Math.floor(p[2]/cell)],bucket=grid.get(key(...k))||[];bucket.push(sample);grid.set(key(...k),bucket);}
  const world=new THREE.Vector3(),bestColor=new THREE.Color();
  for(let index=0;index<position.count;index++){
    world.fromBufferAttribute(position,index).applyMatrix4(mesh.matrixWorld);const base=[Math.floor(world.x/cell),Math.floor(world.y/cell),Math.floor(world.z/cell)];let best=null,bestDistance=Infinity;
    ringSearch: for(let ring=0;ring<=5;ring++)for(let x=base[0]-ring;x<=base[0]+ring;x++)for(let y=base[1]-ring;y<=base[1]+ring;y++)for(let z=base[2]-ring;z<=base[2]+ring;z++){
      if(Math.max(Math.abs(x-base[0]),Math.abs(y-base[1]),Math.abs(z-base[2]))!==ring)continue;
      for(const sample of grid.get(key(x,y,z))||[]){const p=sample.position,d=(p[0]-world.x)**2+(p[1]-world.y)**2+(p[2]-world.z)**2;if(d<bestDistance){bestDistance=d;best=sample;}}
      if(best)break ringSearch;
    }
    if(!best||bestDistance>9){bestColor.setHex(0x878f99);colors.set([bestColor.r,bestColor.g,bestColor.b],index*3);continue;}
    bestColor.copy(thicknessMapColor(best.thicknessMm,min,max));colors.set([bestColor.r,bestColor.g,bestColor.b],index*3);
  }
  return colors;
}
function updateGingivaThicknessMap(){
  const toggle=$('#gingivaThicknessFooterToggle');
  if(!gingivaThicknessMapActive){
    if(gingivaThicknessOverlay){gingivaThicknessOverlay.visible=false;if(gingivaThicknessMapData?.mesh)gingivaThicknessMapData.mesh.visible=gingivaThicknessMapData.originalVisible;}
    if($('#gingivaThicknessLegend'))$('#gingivaThicknessLegend').hidden=true;
    if(toggle){toggle.disabled=false;toggle.hidden=false;toggle.setAttribute('aria-pressed','false');toggle.textContent='Mapa de espessura';}
    renderImportedLayerList();
    requestViewportRender();
    return;
  }
  const jawName=$('#plateJaw')?.value||'lower',jaw=jawName==='lower'?lower:upper;
  const ref=planningReference(jawName),outer=ref.outer,innerPositions=ref.innerPositions;
  if(!outer||!innerPositions.length){gingivaThicknessMapActive=false;removeGingivaThicknessMap();if(toggle){toggle.disabled=false;toggle.hidden=false;toggle.setAttribute('aria-pressed','false');toggle.textContent='Mapa de espessura';}renderImportedLayerList();return {reason:ref.reason||'não há superfícies alinhadas para a medição'};}
  const result=measureGingivaThickness({outerPositions:outer.positions,outerNormals:outer.normals,innerPositions,innerSource:ref.source,maxSamples:6000,returnSamples:true});
  if(!ref.registrationConfirmed&&result.status==='measured')result.status='review';
  if(!result.samples?.length||!Number.isFinite(result.minMm)||!Number.isFinite(result.maxMm)){gingivaThicknessMapActive=false;removeGingivaThicknessMap();if(toggle){toggle.disabled=false;toggle.setAttribute('aria-pressed','false');toggle.textContent='Mapa de espessura';}renderImportedLayerList();return {reason:result.reason||'não foi possível relacionar a gengiva à superfície interna'};}
  removeGingivaThicknessMap();
  const sourceMesh=outer.mesh;
  sourceMesh.updateWorldMatrix(true,false);
  const geometry=sourceMesh.geometry.clone();geometry.setAttribute('color',new THREE.BufferAttribute(createThicknessVertexColors(sourceMesh,result.samples,result.minMm,result.maxMm),3));
  const sourceMaterial=Array.isArray(sourceMesh.material)?sourceMesh.material[0]:sourceMesh.material;
  const material=new THREE.MeshPhysicalMaterial({color:0xffffff,vertexColors:true,roughness:.62,metalness:0,clearcoat:.08,clearcoatRoughness:.36,transparent:true,opacity:.98,depthWrite:true,side:THREE.DoubleSide,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1,clippingPlanes:sourceMaterial?.clippingPlanes||[]});
  gingivaThicknessOverlay=new THREE.Mesh(geometry,material);gingivaThicknessOverlay.name='gingiva-thickness-map';gingivaThicknessOverlay.userData.jaw=jawName;gingivaThicknessOverlay.renderOrder=24;gingivaThicknessOverlay.position.copy(sourceMesh.position);gingivaThicknessOverlay.quaternion.copy(sourceMesh.quaternion);gingivaThicknessOverlay.scale.copy(sourceMesh.scale);jaw.add(gingivaThicknessOverlay);
  gingivaThicknessMapData={jaw:jawName,result,mesh:sourceMesh,originalVisible:sourceMesh.visible};sourceMesh.visible=false;
  if(toggle){toggle.disabled=false;toggle.hidden=false;toggle.setAttribute('aria-pressed','true');toggle.textContent='Ocultar espessura';}
  updateGingivaThicknessLegend(result);
  renderImportedLayerList();
  layers();
}
function setGingivaThicknessMap(enabled){gingivaThicknessMapActive=Boolean(enabled);const result=updateGingivaThicknessMap();updateGingivaThicknessStatus({skipMap:true});requestViewportRender();if(enabled&&result?.reason)toast(`Mapa de espessura indisponível: ${result.reason}`);}
function updateGingivaThicknessStatus({skipMap=false}={}){
  const element=$('#gingivaThicknessStatus');
  if(!element)return;
  const quick=$('#gingivaThicknessQuickStatus'),quickCard=$('#gingivaThicknessQuickCard');
  const publish=(message,kind='warning')=>{
    element.textContent=message;element.className=`geometry-status ${kind}`;
    if(quick){quick.textContent=message.replace(/^Espessura digital da gengiva\s*·\s*/,'');quickCard?.classList.toggle('is-available',kind!=='warning');quickCard?.classList.toggle('is-warning',kind==='warning');}
  };
  const jaw=$('#plateJaw')?.value||'lower';
  const ref=planningReference(jaw),outer=ref.outer,innerPositions=ref.innerPositions,innerSource=ref.source;
  const confirmButton=$('#gingivaStlConfirm');
  if(confirmButton)confirmButton.hidden=!(outer&&innerSource==='STL ósseo'&&!ref.registrationConfirmed);
  const setUnavailable=(message)=>{publish('Espessura da gengiva indisponível: '+message,'warning');if(buildReport){buildReport.gingivaThickness={status:'unavailable',reason:message,source:innerSource||null};syncClinicalReadiness();}};
  if(!outer||!innerPositions.length){setUnavailable(ref.reason);if(!skipMap)updateGingivaThicknessMap();refreshAutomaticPlanning();return;}
  const result=measureGingivaThickness({outerPositions:outer.positions,outerNormals:outer.normals,innerPositions,innerSource,maxSamples:6000,voxelSpacingMm:ref.voxelSpacingMm});
  if(!ref.registrationConfirmed&&result.status==='measured')result.status='review';
  const segmentLabel=ref.referenceLabel,sourceLabel=innerSource;
  const report={...result,source:sourceLabel,segment:segmentLabel,registrationConfirmed:ref.registrationConfirmed===true,outerSource:outer.source};
  if(buildReport)buildReport.gingivaThickness=report;
  if(result.status==='unavailable'){setUnavailable(result.reason||'não foi possível relacionar as superfícies.');if(!skipMap)updateGingivaThicknessMap();refreshAutomaticPlanning();return;}
  const summary=`mediana ${result.medianMm.toFixed(2)} mm · média ${result.meanMm.toFixed(2)} mm · faixa ${result.minMm.toFixed(2)}–${result.maxMm.toFixed(2)} mm · ${result.measuredSamples} pontos`;
  const qualifier=(result.measuredSamples<result.outerSamples?' Cobertura parcial ou pontos incertos; revise no corte 2D.':'')+(!ref.registrationConfirmed?' Alinhamento dos STLs ainda não confirmado; medidas provisórias.':'');
  const method=sourceLabel==='DICOM/SEG'?'segmentação DICOM SEG':sourceLabel.includes('DICOM')?'superfície DICOM derivada pelo limiar de intensidade':'superfície óssea do STL';
  publish(`Espessura digital da gengiva · gengiva externa → ${method} · ${summary}.${qualifier} Revisão profissional obrigatória.`,result.status==='review'?'review':'review');
  if(!skipMap)updateGingivaThicknessMap();
  if(buildReport)syncClinicalReadiness();
  refreshAutomaticPlanning();
 }

function thicknessTargetLabel(source){if(source==='STL ósseo')return 'osso (STL)';if(source==='DICOM/SEG')return 'limite interno (DICOM/SEG)';return 'superfície interna';}
function planningMetricText(value, decimals=2){return Number.isFinite(Number(value))?`${Number(value).toFixed(decimals).replace('.',',')} mm`:'—';}
function planningAngleText(value){return Number.isFinite(Number(value))?`${Number(value).toFixed(1).replace('.',',')}°`:'—';}
const gingivaStlAlignment=new Map();
function gingivaStlStamp(outer,bone){
  return [outer.mesh.uuid,outer.mesh.geometry.uuid,bone.mesh.uuid,bone.mesh.geometry.uuid,
    ...outer.mesh.matrixWorld.elements,...bone.mesh.matrixWorld.elements].map(n=>typeof n==='number'?Number(n.toFixed(6)):n).join('|');
}
function planningReference(jawName){
  const outer=externalGingivaReference(jawName),empty=(reason)=>({outer,innerPositions:[],source:null,reason});
  if(!outer)return empty('marque a superfície externa como Gengiva.');
  if(!unitsConfirmed)return empty('confirme a escala STL em milímetros.');
  const refs=window.exoDicomPersistence?.getThicknessReferences?.()||[];
  const chosen=pickGingivaBoundary(refs,jawName);
  if(chosen){
    const p=chosen.positions,count=Math.floor(p.length/3),stride=Math.max(1,Math.ceil(count/12000));
    const points=new Float32Array(Math.ceil(count/stride)*3);
    for(let i=0,j=0;i<count;i+=stride,j+=3){points[j]=p[i*3];points[j+1]=p[i*3+1];points[j+2]=p[i*3+2];}
    return {outer,innerPositions:points,source:'DICOM/SEG',referenceLabel:chosen.label,voxelSpacingMm:chosen.voxelSpacingMm,registrationConfirmed:true};
  }
  const bone=internalBoneReference(jawName);
  if(bone?.mesh){
    const registrationConfirmed=gingivaStlAlignment.get(jawName)===gingivaStlStamp(outer,bone);
    return {outer,innerPositions:bone.positions,source:'STL ósseo',referenceLabel:bone.mesh.name||'STL ósseo',registrationConfirmed};
  }
  return empty('importe ou classifique um STL ósseo da mesma arcada ou um segmento ósseo DICOM alinhado.');
}
let activeConfirmClose=null;
function openSystemConfirm({kicker='ExoArc · Confirmação',title='Confirmar ação',message='',detail='',confirmLabel='Confirmar',cancelLabel='Cancelar'}={}){
  const overlay=$('#systemConfirmOverlay'),titleEl=$('#systemConfirmTitle'),kickerEl=$('#systemConfirmKicker'),msgEl=$('#systemConfirmMessage'),detailEl=$('#systemConfirmDetail'),okBtn=$('#systemConfirmOk'),cancelBtn=$('#systemConfirmCancel');
  if(!overlay||!okBtn||!cancelBtn)return Promise.resolve(false);
  activeConfirmClose?.(false);
  const previousFocus=document.activeElement;
  kickerEl.textContent=kicker;
  titleEl.textContent=title;
  msgEl.textContent=message;
  detailEl.textContent=detail;
  detailEl.hidden=!detail;
  okBtn.textContent=confirmLabel;
  cancelBtn.textContent=cancelLabel;
  overlay.hidden=false;
  return new Promise(resolve=>{
    const cleanup=answer=>{
      overlay.hidden=true;
      okBtn.removeEventListener('click',onOk);
      cancelBtn.removeEventListener('click',onCancel);
      overlay.removeEventListener('click',onBackdrop);
      document.removeEventListener('keydown',onKey,true);
      activeConfirmClose=null;
      if(previousFocus&&typeof previousFocus.focus==='function')previousFocus.focus({preventScroll:true});
      resolve(answer);
    };
    const onOk=()=>cleanup(true);
    const onCancel=()=>cleanup(false);
    const onBackdrop=event=>{if(event.target===overlay)cleanup(false);};
    const onKey=event=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();cleanup(false);}};
    activeConfirmClose=cleanup;
    okBtn.addEventListener('click',onOk);
    cancelBtn.addEventListener('click',onCancel);
    overlay.addEventListener('click',onBackdrop);
    document.addEventListener('keydown',onKey,true);
    okBtn.focus({preventScroll:true});
  });
}
async function confirmGingivaStlAlignment(){
  const jawName=$('#plateJaw')?.value||'lower',outer=externalGingivaReference(jawName),bone=internalBoneReference(jawName);
  if(!unitsConfirmed||!outer||!bone?.mesh){toast('Importe a gengiva e o osso da mesma arcada e confirme a escala em milímetros.');return;}
  const confirmed=await openSystemConfirm({
    kicker:'ExoArc · Alinhamento anatômico',
    title:'Confirmar alinhamento dos STLs',
    message:'Você conferiu que os dois STLs estão alinhados entre si e correspondem à mesma arcada?',
    detail:`Arcada ${jawName==='upper'?'superior':'inferior'} · ${outer.mesh?.name||'Gengiva'} + ${bone.mesh?.name||'Osso'}`,
    confirmLabel:'Confirmar alinhamento',
    cancelLabel:'Cancelar'
  });
  if(!confirmed)return;
  gingivaStlAlignment.set(jawName,gingivaStlStamp(outer,bone));
  updateGingivaThicknessStatus();
  toast('Alinhamento dos STLs confirmado para esta arcada.');
}

function planningItemDescriptor(item){
  if(!item)return null;
  const isMini=Boolean(item.id&&item.position&&item.normal&&miniPillars.includes(item));
  const jawName=isMini?item.jaw:item.userData?.jaw;
  if(!jawName)return null;
  const jaw=jawName==='lower'?lower:upper;
  const position=isMini?jaw.localToWorld(new THREE.Vector3(...item.position)):item.getWorldPosition(new THREE.Vector3());
  const axis=isMini?new THREE.Vector3(...(item.normal||[0,1,0])).transformDirection(jaw.matrixWorld).normalize():new THREE.Vector3(0,1,0).applyQuaternion(item.getWorldQuaternion(new THREE.Quaternion())).normalize();
  return {kind:isMini?'miniPillar':'pin',item,number:isMini?item.id:item.userData.number,label:isMini?`Mini pilar ${item.id}`:`Parafuso ${item.userData.number}`,jawName,position,axis};
}
function nearestPlanningOuter(outer,target){
  if(!outer?.positions?.length)return null;
  let best=null,distance=Infinity;
  for(let i=0;i+2<outer.positions.length;i+=3){const p=new THREE.Vector3(outer.positions[i],outer.positions[i+1],outer.positions[i+2]);const d=p.distanceToSquared(target);if(d<distance){distance=d;best={position:[p.x,p.y,p.z],normal:outer.normals?.length?[outer.normals[i],outer.normals[i+1],outer.normals[i+2]]:null};}}
  return best;
}
function planningMetricFor(item){
  const descriptor=planningItemDescriptor(item);if(!descriptor)return null;
  const ref=planningReference(descriptor.jawName),outerPoint=nearestPlanningOuter(ref.outer,descriptor.position);
  const local=outerPoint&&ref.innerPositions.length?measureGingivaPoint({outerPosition:outerPoint.position,outerNormal:outerPoint.normal,innerPositions:ref.innerPositions}):{status:'unavailable'};
  const angle=outerPoint?.normal?.length?THREE.MathUtils.radToDeg(Math.acos(THREE.MathUtils.clamp(Math.abs(descriptor.axis.dot(new THREE.Vector3(...outerPoint.normal))),-1,1))):null;
  const depth=local.innerPosition?descriptor.position.distanceTo(new THREE.Vector3(...local.innerPosition)):null;
  const nominal=descriptor.kind==='pin'?Number(descriptor.item.userData.length):Number(descriptor.item.height);
  const status=local.status!=='measured'?'unavailable':(!ref.registrationConfirmed||Number.isFinite(local.thicknessMm)&&local.thicknessMm<2?'review':'measured');
  return {...descriptor,thicknessMm:local.thicknessMm,innerPosition:local.innerPosition,depthMm:depth,angleDeg:angle,nominalMm:nominal,status,source:ref.source};
}
function planningStatusColor(status){return status==='measured'?0x3fa878:status==='review'?0xe2a449:0x89939d;}
function planningStatusLabel(status){return status==='measured'?'Medido':status==='review'?'Conferir':'Sem medição';}
function planningReviewItems(jawName=$('#plateJaw')?.value||'lower'){return [...pins.filter(pin=>pin.userData.jaw===jawName),...miniPillars.filter(pillar=>pillar.jaw===jawName)].map(planningMetricFor).filter(Boolean);}
function refreshPlanningMarkerColors(){
  for(const pin of pins){const label=pin.children.find(child=>child.userData?.pinNumberLabel);if(!label?.material?.map)continue;const canvas=label.material.map.image,ctx=canvas?.getContext?.('2d');if(!ctx)continue;const metric=planningMetricFor(pin);ctx.clearRect(0,0,canvas.width,canvas.height);ctx.fillStyle=metric?`rgba(${(planningStatusColor(metric.status)>>16)&255},${(planningStatusColor(metric.status)>>8)&255},${planningStatusColor(metric.status)&255},.86)`:'rgba(137,147,157,.84)';ctx.beginPath();ctx.arc(64,64,47,0,Math.PI*2);ctx.fill();ctx.strokeStyle='rgba(255,244,226,.72)';ctx.lineWidth=3;ctx.stroke();ctx.fillStyle='white';ctx.font='bold 52px sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(String(pin.userData.number),64,67);label.material.map.needsUpdate=true;}
  for(const pillar of miniPillars){const marker=miniPillarMarkerFor(pillar);const label=marker?.getObjectByProperty('type','Sprite');if(!label?.material?.map)continue;const canvas=label.material.map.image,ctx=canvas?.getContext?.('2d');if(!ctx)continue;const metric=planningMetricFor(pillar);const color=metric?planningStatusColor(metric.status):0x89939d;ctx.fillStyle=`rgba(${(color>>16)&255},${(color>>8)&255},${color&255},.88)`;ctx.beginPath();ctx.roundRect(8,8,176,80,38);ctx.fill();ctx.strokeStyle='rgba(49,70,91,.8)';ctx.lineWidth=3;ctx.stroke();ctx.fillStyle='#172b44';ctx.font='700 38px system-ui,sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(`MP ${pillar.id}`,96,51);label.material.map.needsUpdate=true;}
}
function focusPlanningCut(metric){
  if(!metric)return;
  crossSectionFocus={normal:metric.axis.clone().normalize().negate(),constant:metric.axis.dot(metric.position)};
  if($('#crossSectionToggle'))$('#crossSectionToggle').checked=true;
  applyClippingPlanes();
  // Mantém a orientação atual, mas desloca câmera e alvo juntos para trazer o
  // componente ao centro sem alterar zoom, posição anatômica ou transformação.
  const delta=metric.position.clone().sub(orbit.target);
  orbit.target.add(delta);camera.position.add(delta);orbit.update();
  toast(`Corte 2D alinhado e centralizado no eixo do ${metric.label}.`);
}
function refreshPlanningReview(){
  const card=$('#selectedPlanningCard'),table=$('#planningReviewTable'),items=planningReviewItems(),selectedMetric=planningMetricFor(selected||selectedMiniPillar);
  if(card){card.hidden=!selectedMetric;card.replaceChildren();if(selectedMetric){const title=document.createElement('strong');title.textContent=selectedMetric.label;const target=thicknessTargetLabel(selectedMetric.source);const summary=document.createElement('p');summary.textContent=`Espessura: ${planningMetricText(selectedMetric.thicknessMm)} (gengiva externa → ${target}) · ponto externo → ${target}: ${planningMetricText(selectedMetric.depthMm)} · ângulo ${planningAngleText(selectedMetric.angleDeg)} · profundidade nominal ${planningMetricText(selectedMetric.nominalMm)}`;const source=document.createElement('small');source.textContent=selectedMetric.source?`Superfície de referência: ${selectedMetric.source}. Medição local para conferência; não substitui validação clínica.`:'Não há duas superfícies alinhadas para medir neste ponto.';const button=document.createElement('button');button.type='button';button.className='secondary-button';button.textContent='Ver corte 2D no eixo selecionado';button.onclick=()=>focusPlanningCut(selectedMetric);card.append(title,summary,source,button);}}
  if(table){table.replaceChildren();const heading=document.createElement('div');heading.className='planning-review-heading';const headingTitle=document.createElement('strong');headingTitle.textContent='Revisão por ponto';const headingHint=document.createElement('span');headingHint.textContent='Selecione uma linha para abrir a ficha';heading.append(headingTitle,headingHint);table.append(heading);if(!items.length){const empty=document.createElement('p');empty.className='help';empty.textContent='Posicione um parafuso ou mini pilar para ver a revisão local.';table.append(empty);}else{const grid=document.createElement('div');grid.className='planning-review-grid';for(const metric of items){const row=document.createElement('button');row.type='button';row.className='planning-review-row';const labelSpan=document.createElement('span');const dot=document.createElement('i');dot.className=`planning-status-dot ${metric.status}`;labelSpan.append(dot,document.createTextNode(String(metric.label??'')));const thicknessSpan=document.createElement('span');thicknessSpan.textContent=planningMetricText(metric.thicknessMm);const angleSpan=document.createElement('span');angleSpan.textContent=planningAngleText(metric.angleDeg);const statusEm=document.createElement('em');statusEm.textContent=planningStatusLabel(metric.status);row.append(labelSpan,thicknessSpan,angleSpan,statusEm);row.onclick=()=>metric.kind==='pin'?selectPin(metric.item):selectMiniPillar(metric.item);grid.append(row);}table.append(grid);}}
  refreshPlanningMarkerColors();
  if(buildReport)buildReport.planningReview={items:items.map(metric=>({kind:metric.kind,number:metric.number,label:metric.label,jaw:metric.jawName,gingivaThicknessMm:metric.thicknessMm,distanceToBoneMm:metric.depthMm,angleDeg:metric.angleDeg,estimatedDepthMm:metric.depthMm,nominalMm:metric.nominalMm,status:metric.status,source:metric.source}))};
}
function planningReviewStateStamp(){
  const jaw=$('#plateJaw')?.value||'lower';
  const selectedKey=selected?.uuid||`mp:${selectedMiniPillar?.id||''}`;
  const pinStamp=pins.filter(pin=>pin.userData.jaw===jaw).map(pin=>[
    pin.uuid,pin.position.x.toFixed(3),pin.position.y.toFixed(3),pin.position.z.toFixed(3),
    pin.quaternion.x.toFixed(4),pin.quaternion.y.toFixed(4),pin.quaternion.z.toFixed(4),pin.quaternion.w.toFixed(4)
  ].join(',')).join(';');
  const pillarStamp=miniPillars.filter(pillar=>pillar.jaw===jaw).map(pillar=>[
    pillar.id,...(pillar.position||[]).map(value=>Number(value).toFixed(3)),...(pillar.normal||[]).map(value=>Number(value).toFixed(4))
  ].join(',')).join(';');
  const thickness=buildReport?.gingivaThickness;
  return [jaw,selectedKey,surfaceRevision,buildReport?.generatedAt||'',platePlacement.x.toFixed(3),platePlacement.y.toFixed(3),platePlacement.z.toFixed(3),
    buildReport?.surfaceClearanceMm??'',thickness?.medianMm??'',thickness?.status??'',pinStamp,pillarStamp].join('|');
}
function safeRefreshPlanningReview(force=false){
  const stamp=planningReviewStateStamp();
  if(!force&&stamp===planningReviewStamp)return;
  planningReviewStamp=stamp;
  try{refreshPlanningReview();}catch(error){console.warn('Revisão local indisponível nesta atualização.',error);}
}
function cachedPlanningReferences(jaw){
  const visibility=surfaces.filter(mesh=>mesh.userData.jaw===jaw).map(mesh=>`${mesh.uuid}:${mesh.visible!==false}`).join(',');
  const refs=window.exoDicomPersistence?.getThicknessReferences?.()||[];
  const refsStamp=refs.map(ref=>`${ref.source||''}:${ref.positions?.length||0}:${ref.registrationConfirmed===true}`).join(',');
  const key=[jaw,surfaceRevision,visibility,refsStamp].join('|');
  if(key!==planningReferenceCache.key){
    planningReferenceCache={key,outer:externalGingivaReference(jaw),bone:internalBoneReference(jaw)};
  }
  return planningReferenceCache;
}
function refreshAutomaticPlanning(){
  const card=$('#automaticPlanningCard');
  if(!card)return;
  const jaw=$('#plateJaw')?.value||'lower';
  const {outer,bone}=cachedPlanningReferences(jaw);
  const refs=window.exoDicomPersistence?.getThicknessReferences?.()||[];
  const usable=refs.filter(ref=>ref.positions?.length);
  const alignmentConfirmed=Boolean(outer&&bone&&gingivaStlAlignment.get(jaw)===gingivaStlStamp(outer,bone))||(usable.length>0&&usable.every(ref=>ref.registrationConfirmed===true));
  const thicknessStatus=buildReport?.gingivaThickness?.status||($('#gingivaThicknessQuickCard')?.classList.contains('is-available')?'review':'pending');
  const classificationStamp=importedSTLLayers.map(entry=>[entry.file?.name||'',entry.role,entry.classificationMode||entry.mesh?.userData?.classificationMode||'',entry.confidence??entry.mesh?.userData?.classificationConfidence??''].join(':')).join('|');
  const stamp=[Boolean(window.protese3D?.hasDicomLayer?.()),Boolean(outer),Boolean(bone),usable.some(ref=>String(ref.source||'').includes('SEG')),alignmentConfirmed,unitsConfirmed,pins.filter(pin=>pin.userData.jaw===jaw).length,miniPillars.filter(pillar=>pillar.jaw===jaw).length,Boolean(plate),thicknessStatus,classificationStamp].join('|');
  if(stamp===automaticPlanningStamp&&card.dataset.status&&(!buildReport||buildReport.automaticPlanning))return;
  automaticPlanningStamp=stamp;
  const result=analyzeAutomaticPlanning({
    hasDicom:Boolean(window.protese3D?.hasDicomLayer?.()),
    hasGingiva:Boolean(outer),
    hasBone:Boolean(bone),
    hasDicomSeg:usable.some(ref=>String(ref.source||'').includes('SEG')),
    registrationConfirmed:alignmentConfirmed,
    unitsConfirmed,
    componentCount:pins.filter(pin=>pin.userData.jaw===jaw).length+miniPillars.filter(pillar=>pillar.jaw===jaw).length,
    previewReady:Boolean(plate),
    thicknessStatus,
  });
  const badge=$('#automaticPlanningBadge'),summary=$('#automaticPlanningSummary'),checks=$('#automaticPlanningChecks'),next=$('#automaticPlanningNext');
  card.dataset.status=result.status;
  if(badge){badge.textContent=result.label;badge.className=`automatic-planning-badge ${result.status}`;}
  if(summary)summary.textContent=result.summary;
  if(checks){checks.replaceChildren();for(const item of result.checks){const row=document.createElement('div');row.className=`automatic-planning-check ${item.status}`;const mark=document.createElement('span');mark.className='automatic-planning-check-mark';mark.textContent=item.status==='ready'?'✓':item.status==='review'?'!':'•';const text=document.createElement('span');const labelEl=document.createElement('strong');labelEl.textContent=String(item.label??'');const detailEl=document.createElement('small');detailEl.textContent=String(item.detail??'');text.append(labelEl,detailEl);row.append(mark,text);checks.append(row);}}
  if(next)next.textContent=`Próximo passo: ${result.nextAction}`;
  if(buildReport)buildReport.automaticPlanning={status:result.status,label:result.label,summary:result.summary,nextAction:result.nextAction,checks:result.checks.map(item=>({key:item.key,label:item.label,status:item.status,detail:item.detail,action:item.action||null})),surfaceClassification:importedSTLLayers.map(entry=>({file:entry.file?.name||null,role:entry.role,confidence:Number.isFinite(Number(entry.confidence))?Number(entry.confidence):null,mode:entry.classificationMode||entry.mesh.userData.classificationMode||null,reason:entry.classificationReason||entry.mesh.userData.classificationReason||null}))};
}
function updateSurfaceFitStatus(){
  const element=$('#surfaceFitStatus');
  if(!element)return;
  safeRefreshPlanningReview();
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
function applyPlateDistanceMap(){if(!plate||!buildReport)return;const ref=surfaceReferenceByJaw[buildReport.jaw],active=Boolean(ref?.count),cached=plate.userData.distanceMap,cachePosition=plate.userData.distanceMapPlacement;let dm=null;if(active&&cached&&cachePosition?.every((value,i)=>Math.abs(value-platePlacement.toArray()[i])<1e-9)){dm=cached;buildReport.lastDistanceMap=dm;}else if(active){const jawPins=pins.filter(p=>p.userData.jaw===buildReport.jaw).map(p=>({position:p.position.toArray(),normal:effectivePinNormal(p,ref).toArray()}));const aligned=alignSurfaceNormalsToPins(ref,jawPins);dm=computeVertexDistanceMap(plate.geometry.attributes.position.array,aligned,platePlacement.toArray(),plate.geometry.attributes.normal?.array);buildReport.lastDistanceMap={minDistanceMm:dm.minDistanceMm,worstPoint:dm.worstPoint,counts:dm.counts,contactMask:dm.contactMask};plate.userData.distanceMap=dm;plate.userData.distanceContactMask=dm.contactMask;plate.userData.distanceMapPlacement=[...platePlacement];}plate.geometry.deleteAttribute('color');plate.material.vertexColors=false;plate.material.color.setHex(0xdbe3ee);plate.material.needsUpdate=true;updateContactOverlay(dm?.contactMask||plate.userData.distanceContactMask);if($('#distanceLegend'))$('#distanceLegend').hidden=!(distanceMapActive&&active);}
function setDistanceMap(enabled){distanceMapActive=Boolean(enabled);if($('#distanceMapToggle'))$('#distanceMapToggle').checked=distanceMapActive;if($('#pillDistanceMap')){$('#pillDistanceMap').classList.toggle('active',distanceMapActive);$('#pillDistanceMap').setAttribute('aria-pressed',String(distanceMapActive));}applyPlateDistanceMap();}
if($('#distanceMapToggle'))$('#distanceMapToggle').onchange=e=>setDistanceMap(e.target.checked);
if($('#pillDistanceMap'))$('#pillDistanceMap').onclick=()=>setDistanceMap(!distanceMapActive);
if($('#gingivaThicknessFooterToggle'))$('#gingivaThicknessFooterToggle').onclick=()=>setGingivaThicknessMap(!gingivaThicknessMapActive);
if($('#gingivaStlConfirm'))$('#gingivaStlConfirm').onclick=confirmGingivaStlAlignment;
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
function renderClashGuidance(box,note,surfaceRisk,clearance){const dm=buildReport?.lastDistanceMap;const point=currentContactPoint();const worstMm=Math.min(buildReport?.surfaceClearanceMm??Infinity,dm?.minDistanceMm??Infinity,clearance?.minDistanceMm??Infinity);const contactPin=nearestPinToPoint(point,buildReport.jaw);const atReliefCap=localReliefMm>=1.5;if(point)showContactMarker(buildReport.jaw,point);else removeContactMarker();box.replaceChildren();const title=document.createElement('strong');title.textContent=contactPin?`Contato próximo ao Pino ${contactPin.userData.number}`:'Contato localizado na face interna';const detail=document.createElement('p');const gapText=Number.isFinite(worstMm)?` (folga mínima estimada: ${worstMm.toFixed(2).replace('.',',')} mm)`:'';detail.textContent=note+(atReliefCap?`O vão estrutural já atingiu 1,50 mm${gapText}. Mantenha a barra rente à gengiva e aumente a espessura ou ajuste a posição do pino marcado.`:surfaceRisk?`A imperfeição da gengiva invade a face interna da barra${gapText}. O ponto crítico foi marcado em laranja no 3D.`:`Contato pontual com a gengiva detectado${gapText}. O ponto crítico foi marcado em laranja no 3D.`);const next=document.createElement('span');next.className='guide-next';next.textContent='Corrigir na estrutura (sem desencostar os pinos)';const actions=document.createElement('div');actions.className='guide-actions';if(!atReliefCap){const autoBtn=document.createElement('button');autoBtn.type='button';autoBtn.className='guide-auto';autoBtn.textContent='Adaptar vão na estrutura (+0,25 mm)';autoBtn.onclick=()=>adaptStructureRelief();actions.append(autoBtn);}if(contactPin){const pinBtn=document.createElement('button');pinBtn.type='button';pinBtn.textContent=`Ir ao Pino ${contactPin.userData.number} (ajustar no rebordo)`;pinBtn.onclick=()=>{showInspectorTab('pins');selectPin(contactPin);setTool('move');$('#heightInput').scrollIntoView({behavior:'smooth',block:'center'});$('#heightInput').classList.add('guide-focus');setTimeout(()=>$('#heightInput').classList.remove('guide-focus'),2400);};actions.append(pinBtn);}const thickBtn=document.createElement('button');thickBtn.type='button';thickBtn.textContent='Ajustar espessura da barra';thickBtn.onclick=()=>guideTo('thickness');actions.append(thickBtn);box.append(title,detail,next,actions);}
function validatePlatePlacement(note=''){clearTimeout(placementCheckTimer);if(!plate||!buildReport||transform.dragging)return;const translation=platePlacement.toArray(),cachedMin=buildReport.surfaceClearanceMm,cachedPlacement=plate.userData.surfaceClearancePlacement,cachedClearance=Number.isFinite(cachedMin)&&cachedPlacement?.every((value,i)=>Math.abs(value-translation[i])<1e-9),clearance=cachedClearance?{verified:false,reason:cachedMin<.1?'Contato com a superfície de referência detectado.':'Amostragem sem contato detectado; folga mínima calculada no worker.',sampledVertices:400,minDistanceMm:cachedMin}:checkGumClearance(plate.geometry.attributes.position.array,buildReport.jaw,translation);applyPlateDistanceMap();const dm=buildReport.lastDistanceMap,surfaceRisk=Boolean(buildReport.surfaceClearanceWarning)||(Number.isFinite(buildReport.surfaceClearanceMm)&&buildReport.surfaceClearanceMm<.1)||(Number.isFinite(dm?.minDistanceMm)&&dm.minDistanceMm<.1),clash=clearance.reason.startsWith('Contato')||surfaceRisk;if(!clash)removeContactMarker();buildReport.clearance=clearance;buildReport.placementMm=translation;buildReport.geometry.boundsMm=shiftedBounds(plateBaseAudit.boundsMm,translation);const size=buildReport.geometry.boundsMm.size.map(n=>n.toFixed(3)).join(' × '),surfaceNote=buildReport.approximation?.surfaceFit?' Superfície do STL acompanhada; arruelas concêntricas aplicadas.':'';const signedNote=Number.isFinite(buildReport.surfaceClearanceMm)?` Folga mínima estimada na malha: ${buildReport.surfaceClearanceMm.toFixed(2)} mm.`:'';const riskNote=surfaceRisk&&!clearance.reason.startsWith('Contato')?' Ajuste o afastamento antes de exportar.':'';$('#plateStatus').textContent=(clash?'Prévia com interferência · ':'Malha fechada · ')+buildReport.geometry.triangles.toLocaleString('pt-BR')+' faces · '+size+' mm. '+clearance.reason+surfaceNote+signedNote+riskNote+' STL de estudo; não validado para fabricação.';$('#exportPlate').disabled=clash||!gumsAvailable();$('#exportReport').disabled=false;if($('#exportProtocol'))$('#exportProtocol').disabled=false;const box=$('#buildGuidance');box.setAttribute('role',clash?'alert':'status');box.className='help '+(clash?'issue':'ready');if(clash)renderClashGuidance(box,note,surfaceRisk,clearance);else box.textContent=note+'Folga sem contato detectado na amostragem. Confira o mapa de cores e o corte 2D antes de exportar.';$('#footerState').textContent=clash?'Folga não liberada · corrija o contato':'Prévia liberada · confira o corte 2D e exporte';$('#footerState').classList.toggle('warning',clash);$('#buildPlate').textContent='Atualizar prévia';$('#sizeHint').textContent='Medidas aplicadas na prévia atual.';$('#sizeHint').classList.remove('dirty');syncPlateControls();}
function componentOpacity(id){return THREE.MathUtils.clamp((Number($('#'+id)?.value)||100)/100,.15,1);}
function setPreviewOpacity(material,opacity){
  for(const item of Array.isArray(material)?material:[material]){
    if(!item)continue;
    const base=item.userData.componentLayerBase??={opacity:item.opacity,transparent:item.transparent,depthWrite:item.depthWrite};
    const nextOpacity=base.opacity*opacity,transparent=base.transparent||opacity<1,depthWrite=base.depthWrite&&opacity===1;
    if(item.opacity===nextOpacity&&item.transparent===transparent&&item.depthWrite===depthWrite)continue;
    item.opacity=nextOpacity;item.transparent=transparent;item.depthWrite=depthWrite;item.needsUpdate=true;
  }
}
function applyComponentLayers(isolate=$('#isolatePlate').checked){
  const screwsVisible=$('#showPins').checked,miniVisible=$('#showMiniPillars').checked;
  const screwNumbersVisible=$('#showPinNumbers').checked,miniNumbersVisible=$('#showMiniPillarNumbers').checked;
  const screwsOpacity=componentOpacity('pinsOpacity'),miniOpacity=componentOpacity('miniPillarsOpacity');
  const screwNumbersOpacity=componentOpacity('pinNumbersOpacity'),miniNumbersOpacity=componentOpacity('miniPillarNumbersOpacity');
  for(const pin of pins){
    pin.visible=!isolate&&(screwsVisible||screwNumbersVisible);
    for(const child of pin.children){
      if(child.userData?.pinNumberLabel||child.userData?.pinSpecLabel){
        child.visible=!isolate&&screwNumbersVisible&&(child.userData.pinNumberLabel||pin===selected);
        setPreviewOpacity(child.material,screwNumbersOpacity);
      }else{
        child.visible=!isolate&&screwsVisible;
        child.traverse(object=>{if(object.isMesh)setPreviewOpacity(object.material,screwsOpacity);});
      }
    }
  }
  for(const group of Object.values(miniPillarMarkers)){
    group.visible=!isolate&&(miniVisible||miniNumbersVisible);
    for(const marker of group.children){
      marker.traverse(object=>{
        if(object.isMesh){object.visible=miniVisible;setPreviewOpacity(object.material,miniOpacity);}
        else if(object.isSprite&&object.userData.miniPillarNumberLabel){object.visible=miniNumbersVisible;setPreviewOpacity(object.material,miniNumbersOpacity);}
      });
    }
  }
  for(const group of Object.values(tiBaseMarkers)){
    const tbVisible=!isolate&&($('#showTiBasesToggle')?.checked!==false);
    group.visible=tbVisible;
  }
  if(superstructure)superstructure.visible=superstructure.userData.layerVisible!==false;
}
function removeSuperstructure(){
  if(superstructurePivot){
    if(transform.object===superstructurePivot)transform.detach();
    superstructurePivot.parent?.remove(superstructurePivot);
    disposeObject(superstructurePivot);
    superstructure=null;superstructurePivot=null;
  }
  superstructureReport=null;
  if($('#exportSuperstructure'))$('#exportSuperstructure').disabled=true;
  if($('#removeSuperstructureBtn'))$('#removeSuperstructureBtn').hidden=true;
  if($('#superstructureStatus'))$('#superstructureStatus').textContent='Posicione ao menos 2 mini pilares na arcada e escolha o modelo desejado.';
  renderImportedLayerList();
  requestViewportRender();
}
function startSuperstructureBuild(){
  const jaw=$('#plateJaw')?.value||'lower';
  const jawPillars=miniPillars.filter(p=>p.jaw===jaw);
  if(jawPillars.length<2){
    toast('Posicione pelo menos 2 mini pilares na arcada para gerar a barra superior.');
    if($('#superstructureStatus'))$('#superstructureStatus').textContent=`Arcada atual tem ${jawPillars.length} mini pilar(es). Adicione pelo menos 2.`;
    return;
  }
  const modelMeta=SUPERSTRUCTURE_BAR_MODELS.find(m=>m.id===superstructureStyle)||SUPERSTRUCTURE_BAR_MODELS[0];
  const barWidthMm=Number($('#superBarWidth')?.value)||modelMeta.defaultWidthMm;
  const barHeightMm=modelMeta.defaultHeightMm;
  const planeOffsetMm=Number($('#superPlaneHeight')?.value)||5.5;
  const tibaseRecess=$('#superTiBaseRecess')?.checked!==false;
  const reqId=++superstructureBuildId;
  const payload=jawPillars.map(p=>{
    const washerRise=Math.max(0,(Number($('#washerHeight')?.value)||0)-Math.min(.6,(Number($('#washerHeight')?.value)||0)*.75));
    const rise=(Number($('#plateOffset')?.value)||0)+(Number($('#plateThickness')?.value)||1.5)+washerRise;
    const baseNormal=Array.isArray(p.previewNormal)?p.previewNormal:p.normal;
    const nVec=new THREE.Vector3(...(baseNormal||[0,1,0])).normalize();
    const seat=Array.isArray(p.previewPosition)
      ?new THREE.Vector3(...p.previewPosition)
      :new THREE.Vector3(...p.position).addScaledVector(nVec,rise);
    // Seat the cylinder collar right over the mini-pillar cone base
    const collarOrigin=seat.clone().addScaledVector(nVec,Math.max(.35,(Number(p.height)||3)*.22));
    return {id:p.id,position:collarOrigin.toArray(),normal:nVec.toArray(),height:p.height,baseDiameter:p.baseDiameter,topDiameter:p.topDiameter};
  });
  if($('#buildSuperstructure')){$('#buildSuperstructure').disabled=true;$('#buildSuperstructure').textContent='Gerando barra…';}
  if($('#superstructureStatus'))$('#superstructureStatus').textContent=`Construindo barra superior (${modelMeta.name}) com cilindros nivelados…`;
  worker.postMessage({type:'superstructure',id:reqId,input:{miniPillars:payload,style:superstructureStyle,barWidthMm,barHeightMm,planeOffsetMm,tibaseRecess,tolerance:Number($('#meshTolerance')?.value)||.03}});
}
let superstructureFinish='metal';
let castMetalMapsCache=null;
function getCastMetalMaps(){
  if(castMetalMapsCache)return castMetalMapsCache;
  const size=512;
  const roughCanvas=document.createElement('canvas');roughCanvas.width=roughCanvas.height=size;
  const rctx=roughCanvas.getContext('2d');
  rctx.fillStyle='#5c5c5c';rctx.fillRect(0,0,size,size);
  // Procedural cast/milled chrome-cobalt micro-grain & fine directional lab polishing streaks
  for(let y=0;y<size;y+=2){
    const tone=76+Math.round(Math.sin(y*.19)*12+Math.cos(y*.07)*8);
    rctx.fillStyle=`rgba(${tone},${tone},${tone},0.22)`;
    rctx.fillRect(0,y,size,2);
  }
  for(let i=0;i<6500;i++){
    const x=(i*73)%size, y=((i*197)+(i>>4)*31)%size;
    const v=64+((i*37)%118);
    rctx.fillStyle=`rgba(${v},${v},${v},0.34)`;
    rctx.fillRect(x,y,2+(i%3),1+(i%2));
  }
  for(let i=0;i<900;i++){
    const x=(i*131)%size, y=(i*89)%size, len=14+(i%44);
    const v=110+((i*29)%80);
    rctx.fillStyle=`rgba(${v},${v},${v},0.16)`;
    rctx.fillRect(x,y,len,1);
  }
  const roughTex=new THREE.CanvasTexture(roughCanvas);
  roughTex.wrapS=roughTex.wrapT=THREE.RepeatWrapping;
  roughTex.repeat.set(3,3);
  const bumpTex=new THREE.CanvasTexture(roughCanvas);
  bumpTex.wrapS=bumpTex.wrapT=THREE.RepeatWrapping;
  bumpTex.repeat.set(3,3);
  castMetalMapsCache={roughTex,bumpTex};
  return castMetalMapsCache;
}
function createSuperstructureMaterial(finish=superstructureFinish){
  if(finish==='zirconia'){
    return new THREE.MeshPhysicalMaterial({
      color:0xf3f1ea,
      metalness:.03,
      roughness:.24,
      clearcoat:.46,
      clearcoatRoughness:.16,
      envMap:metalEnvironment,
      envMapIntensity:.85,
      side:THREE.DoubleSide
    });
  }
  const {roughTex,bumpTex}=getCastMetalMaps();
  return new THREE.MeshPhysicalMaterial({
    color:0xeef3f8,
    emissive:0x36404c,
    emissiveIntensity:.42,
    metalness:.74,
    roughness:.18,
    roughnessMap:roughTex,
    bumpMap:bumpTex,
    bumpScale:.024,
    envMap:metalEnvironment,
    envMapIntensity:2.65,
    clearcoat:.42,
    clearcoatRoughness:.14,
    side:THREE.DoubleSide
  });
}
function receiveSuperstructure(data){
  if(data.id!==superstructureBuildId)return;
  if($('#buildSuperstructure')){$('#buildSuperstructure').disabled=false;$('#buildSuperstructure').textContent='Gerar barra superior';}
  if(data.error){
    if($('#superstructureStatus'))$('#superstructureStatus').textContent='Erro ao gerar barra superior: '+data.error;
    toast(data.error);
    return;
  }
  const r=data.result;
  if(superstructurePivot){superstructurePivot.parent?.remove(superstructurePivot);disposeObject(superstructurePivot);superstructure=null;superstructurePivot=null;}
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.BufferAttribute(r.vertices,3));
  g.setIndex(new THREE.BufferAttribute(r.indices,1));
  if(r.renderNormals)g.setAttribute('normal',new THREE.BufferAttribute(r.renderNormals,3));
  else g.computeVertexNormals();
  // Generate triplanar-like spherical/box UVs so the cast metal micro-grain renders seamlessly on every tooth & collar
  const posAttr=g.attributes.position,uvs=new Float32Array(posAttr.count*2);
  for(let i=0;i<posAttr.count;i++){
    const x=posAttr.getX(i),y=posAttr.getY(i),z=posAttr.getZ(i);
    uvs[i*2]=(x+z)*.085;
    uvs[i*2+1]=(y+z*.35)*.085;
  }
  g.setAttribute('uv',new THREE.BufferAttribute(uvs,2));
  const mat=createSuperstructureMaterial(superstructureFinish);
  superstructure=new THREE.Mesh(g,mat);
  superstructure.name='generated-superstructure';
  superstructure.userData.layerRole='superstructure';
  superstructure.userData.layerVisible=true;
  superstructure.userData.layerOpacity=.96;
  const jawName=$('#plateJaw')?.value||'lower';
  superstructurePivot=new THREE.Group();
  superstructurePivot.add(superstructure);
  (jawName==='lower'?lower:upper).add(superstructurePivot);
  superstructureReport={...r,jaw:jawName,generatedAt:new Date().toISOString()};
  const modelMeta=SUPERSTRUCTURE_BAR_MODELS.find(m=>m.id===r.style)||SUPERSTRUCTURE_BAR_MODELS[0];
  if($('#exportSuperstructure'))$('#exportSuperstructure').disabled=false;
  if($('#removeSuperstructureBtn'))$('#removeSuperstructureBtn').hidden=false;
  if($('#superstructureStatus'))$('#superstructureStatus').textContent=`Barra superior (${modelMeta.name}) gerada · ${r.cylinders.length} cilindros nivelados · ${(r.volume).toFixed(0)} mm³ · malha fechada.`;
  renderImportedLayerList();
  applyClippingPlanes();
  requestViewportRender();
  toast(`Barra superior (${modelMeta.name}) gerada sobre os ${r.cylinders.length} mini pilares.`);
}
function exportSuperstructureStl(){
  if(!superstructure?.geometry){toast('Gere a barra superior antes de baixar o STL.');return;}
  const mesh=new THREE.Mesh(superstructure.geometry);
  mesh.updateMatrixWorld(true);
  const data=new STLExporter().parse(mesh,{binary:true});
  const buffer=data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength);
  const style=superstructureReport?.style||'quadrada';
  const jaw=superstructureReport?.jaw||'lower';
  download(buffer,`barra-superior-${style}-${jaw}-mm.stl`,'model/stl');
  toast('STL da barra superior exportado.');
}
document.querySelectorAll('#barModelGrid [data-bar-model]').forEach(btn=>{
  btn.addEventListener('click',()=>{
    superstructureStyle=btn.dataset.barModel||'square';
    document.querySelectorAll('#barModelGrid [data-bar-model]').forEach(item=>{
      const active=item===btn;
      item.classList.toggle('active',active);
      item.setAttribute('aria-pressed',String(active));
    });
    const meta=SUPERSTRUCTURE_BAR_MODELS.find(m=>m.id===superstructureStyle);
    if(meta&&$('#superBarWidth'))$('#superBarWidth').value=String(meta.defaultWidthMm);
    if(superstructure)startSuperstructureBuild();
  });
});
if($('#buildSuperstructure'))$('#buildSuperstructure').onclick=startSuperstructureBuild;
if($('#exportSuperstructure'))$('#exportSuperstructure').onclick=exportSuperstructureStl;
if($('#removeSuperstructureBtn'))$('#removeSuperstructureBtn').onclick=()=>{removeSuperstructure();toast('Barra superior removida.');};
for(const id of ['superPlaneHeight','superBarWidth','superTiBaseRecess']){
  const el=$('#'+id);
  if(el)el.addEventListener('change',()=>{if(superstructure)startSuperstructureBuild();});
}
if($('#miniPillarShowToggle')){
  $('#miniPillarShowToggle').addEventListener('change',e=>{
    if($('#showMiniPillars'))$('#showMiniPillars').checked=e.target.checked;
    layers();
  });
}
if($('#showMiniPillars')){
  $('#showMiniPillars').addEventListener('change',e=>{
    if($('#miniPillarShowToggle'))$('#miniPillarShowToggle').checked=e.target.checked;
  });
}
if($('#showTiBasesToggle')){
  $('#showTiBasesToggle').addEventListener('change',()=>{refreshMiniPillarMarkers();requestViewportRender();});
}
if($('#miniPillarCupStandard')){
  $('#miniPillarCupStandard').addEventListener('change',()=>{if(plate&&miniPillars.length)scheduleLiveBuild();});
}
if($('#miniPillarUprightToggle')){
  $('#miniPillarUprightToggle').addEventListener('change',()=>{
    refreshMiniPillarMarkers();
    if(plate&&miniPillars.length)scheduleLiveBuild();
  });
}
if($('#miniPillarCupHeight')&&$('#miniPillarCupHeightRange')){
  const cupNum=$('#miniPillarCupHeight'),cupRange=$('#miniPillarCupHeightRange');
  const applyCupHeight=(val)=>{
    const v=THREE.MathUtils.clamp(Number(val)||1.5,.6,4.5);
    cupNum.value=String(v);cupRange.value=String(v);
    refreshMiniPillarMarkers();
    if(plate&&miniPillars.length)scheduleLiveBuild();
  };
  cupNum.addEventListener('input',e=>{if(e.target.value!=='')applyCupHeight(e.target.value);});
  cupRange.addEventListener('input',e=>applyCupHeight(e.target.value));
}
if($('#singularTiBaseInput')){
  $('#singularTiBaseInput').addEventListener('change',async e=>{
    const file=e.target.files?.[0];
    if(!file)return;
    if(file.size>50*1024*1024){toast('Use um STL de biblioteca menor que 50 MB.');return;}
    try{
      const geo=new STLLoader().parse(await file.arrayBuffer());
      const pos=geo.attributes.position;
      if(!pos?.count||pos.count%3||pos.array.some(v=>!Number.isFinite(v)))throw Error('STL Singular inválido.');
      geo.computeBoundingBox();
      const box=geo.boundingBox;
      const center=box.getCenter(new THREE.Vector3());
      // Seat base at y = 0 centered on X/Z
      geo.translate(-center.x,-box.min.y,-center.z);
      computeWeldedStlNormals(geo);
      if(singularTiBaseGeometry)singularTiBaseGeometry.dispose();
      singularTiBaseGeometry=geo;
      singularTiBaseName=file.name;
      if($('#showTiBasesToggle'))$('#showTiBasesToggle').checked=true;
      refreshMiniPillarMarkers();
      if($('#superstructureStatus'))$('#superstructureStatus').textContent=`STL Singular carregado (${file.name}) e aplicado sobre os mini pilares.`;
      toast(`Biblioteca Singular aplicada: ${file.name}`);
    }catch(err){
      toast('Não foi possível ler o STL Singular selecionado.');
    }finally{e.target.value='';}
  });
}
function findProsthesisEntry(){
  return importedSTLLayers.find(entry=>entry.role==='prosthesis')
    ||importedSTLLayers.find(entry=>/protese|pr[oó]tese|dent|arch|wax/i.test(entry.file?.name||''));
}
async function buildSystemProsthesisForArch(jawName){
  if(generatedProsthesisGroup){
    generatedProsthesisGroup.parent?.remove(generatedProsthesisGroup);
    disposeObject(generatedProsthesisGroup);
    generatedProsthesisGroup=null;
  }
  const jawGroup=jawName==='lower'?lower:upper;
  const jawPins=pins.filter(p=>p.userData.jaw===jawName);
  const jawPillars=miniPillars.filter(p=>p.jaw===jawName);
  const anchorPts=[
    ...jawPins.map(p=>p.position.clone()),
    ...jawPillars.map(p=>new THREE.Vector3(...(p.previewPosition||p.position)))
  ];
  if(anchorPts.length<2)throw Error('Posicione ao menos 2 parafusos ou mini pilares para gerar a prótese de prova.');

  // Load ONLY the anatomical tooth crowns from teeth.glb (exclude the tall
  // BodyParts3D jaw-gum shell that rises behind the molars).
  const gltf=await new GLTFLoader().loadAsync('./teeth.glb');
  gltf.scene.updateMatrixWorld(true);
  const teethMeshes=[];
  gltf.scene.traverse(m=>{
    if(!m.isMesh)return;
    const name=String(m.name||'').toLowerCase();
    const isLower=name.startsWith('lower-');
    const isUpper=name.startsWith('upper-');
    const isBone=name.includes('mandible')||name.includes('maxilla');
    const isGum=name.includes('gum');
    if(isBone||isGum)return;
    if((jawName==='lower'&&isLower)||(jawName==='upper'&&isUpper)){
      teethMeshes.push(m);
    }
  });
  if(!teethMeshes.length){disposeObject(gltf.scene);throw Error('Biblioteca de dentes indisponível.');}

  // Compute source arch geometry in mm (×40 from manifest)
  const srcGroup=new THREE.Group();
  const srcBox=new THREE.Box3();
  const toothMat=new THREE.MeshPhysicalMaterial({color:0xf4ecdc,roughness:.24,metalness:0,clearcoat:.38,transparent:true,opacity:.66,depthWrite:false,side:THREE.DoubleSide});
  for(const mesh of teethMeshes){
    const g=mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
    g.scale(40,40,40);
    g.computeVertexNormals();
    const m=new THREE.Mesh(g,toothMat.clone());
    srcGroup.add(m);
    g.computeBoundingBox();
    srcBox.union(g.boundingBox);
  }
  disposeObject(gltf.scene);

  const srcCenter=srcBox.getCenter(new THREE.Vector3());
  const srcSize=srcBox.getSize(new THREE.Vector3());
  // Seat the cervical third of the crowns near y=0 (root tips extend below y=0
  // in BodyParts3D, so shift up by 38% of tooth height so the crowns sit right
  // above the bar/mini-pillars rather than floating high on the roots).
  const crownBaseY=srcBox.min.y+srcSize.y*.38;
  for(const m of srcGroup.children){
    m.geometry.translate(-srcCenter.x,-crownBaseY,-srcCenter.z);
    m.geometry.computeBoundingBox();
  }

  // Compute true arch frame from the ORDERED screws (endpoints = posterior
  // left/right; middle screw = anterior symphysis).
  const upAxis=uprightMiniPillarNormal(jawName);
  const orderedPins=jawPins.length>=2?jawPins.map(p=>p.position.clone()):anchorPts;
  const pStart=orderedPins[0], pEnd=orderedPins[orderedPins.length-1];
  const pMid=orderedPins[Math.floor(orderedPins.length/2)];
  const backMid=pStart.clone().add(pEnd).multiplyScalar(.5);
  let frontAxis=pMid.clone().sub(backMid);
  frontAxis.addScaledVector(upAxis,-frontAxis.dot(upAxis));
  if(frontAxis.lengthSq()<1e-4)frontAxis.set(0,0,1);
  else frontAxis.normalize();
  // Ensure right-handed basis (sideAxis = up × front -> +X right, +Y up, +Z front)
  const sideAxis=new THREE.Vector3().crossVectors(upAxis,frontAxis).normalize();
  frontAxis=new THREE.Vector3().crossVectors(sideAxis,upAxis).normalize();

  const archCenter=new THREE.Vector3();
  for(const pt of anchorPts)archCenter.add(pt);
  archCenter.divideScalar(anchorPts.length);

  let minS=Infinity,maxS=-Infinity,minF=Infinity,maxF=-Infinity,avgU=0;
  for(const pt of anchorPts){
    const d=pt.clone().sub(archCenter);
    const s=d.dot(sideAxis),f=d.dot(frontAxis),u=d.dot(upAxis);
    if(s<minS)minS=s;if(s>maxS)maxS=s;
    if(f<minF)minF=f;if(f>maxF)maxF=f;
    avgU+=u;
  }
  avgU/=anchorPts.length;
  const targetWidth=Math.max(38,(maxS-minS)+10);
  const targetDepth=Math.max(30,(maxF-minF)+10);
  const scaleX=THREE.MathUtils.clamp(targetWidth/(srcSize.x||54),.72,1.35);
  const scaleZ=THREE.MathUtils.clamp(targetDepth/(srcSize.z||44),.72,1.35);
  const scaleY=THREE.MathUtils.clamp((scaleX+scaleZ)*.5,.80,1.25);

  const basis=new THREE.Matrix4().makeBasis(sideAxis,upAxis,frontAxis);
  const q=new THREE.Quaternion().setFromRotationMatrix(basis);
  const baseOrigin=archCenter.clone()
    .addScaledVector(sideAxis,(minS+maxS)*.5)
    .addScaledVector(frontAxis,(minF+maxF)*.5)
    .addScaledVector(upAxis,avgU+1.5);

  generatedProsthesisGroup=new THREE.Group();
  generatedProsthesisGroup.name='exoarc-generated-prosthesis';
  generatedProsthesisGroup.userData.layerOpacity=.64;
  generatedProsthesisGroup.userData.basePosition=baseOrigin.clone();
  generatedProsthesisGroup.position.copy(baseOrigin);
  generatedProsthesisGroup.quaternion.copy(q);
  generatedProsthesisGroup.scale.set(scaleX,scaleY,scaleZ);
  for(const m of [...srcGroup.children])generatedProsthesisGroup.add(m);
  jawGroup.add(generatedProsthesisGroup);
  generatedProsthesisGroup.updateMatrixWorld(true);

  // Extract world-in-jaw triangles for exact geometric fit analysis
  const jawInv=jawGroup.matrixWorld.clone().invert();
  const triParts=[];
  let totalFloats=0;
  generatedProsthesisGroup.traverse(m=>{
    if(!m.isMesh||!m.geometry?.attributes?.position)return;
    const raw=m.geometry.index?m.geometry.toNonIndexed():m.geometry.clone();
    raw.applyMatrix4(m.matrixWorld).applyMatrix4(jawInv);
    const arr=new Float32Array(raw.attributes.position.array);
    triParts.push(arr);totalFloats+=arr.length;
    raw.dispose();
  });
  const combined=new Float32Array(totalFloats);
  let off=0;
  for(const part of triParts){combined.set(part,off);off+=part.length;}
  return {triangles:combined,sourceLabel:'Prótese de prova gerada pelo ExoArc'};
}
function applyExplodedView(mm=0){
  explodedViewMm=Math.max(0,Math.min(16,Number(mm)||0));
  if($('#explodedViewValue'))$('#explodedViewValue').textContent=`${explodedViewMm.toFixed(1).replace('.',',')} mm`;
  const jawName=$('#plateJaw')?.value||'lower';
  const axis=uprightMiniPillarNormal(jawName);
  const prosth=findProsthesisEntry();
  if(prosth?.mesh)prosth.mesh.position.copy(axis).multiplyScalar(explodedViewMm);
  if(generatedProsthesisGroup&&generatedProsthesisGroup.userData.basePosition){
    generatedProsthesisGroup.position.copy(generatedProsthesisGroup.userData.basePosition).addScaledVector(axis,explodedViewMm);
  }
  if(superstructurePivot)superstructurePivot.position.copy(axis).multiplyScalar(explodedViewMm*.55);
  if(tiBaseMarkers[jawName])tiBaseMarkers[jawName].position.copy(axis).multiplyScalar(explodedViewMm*.32);
  if(prosthesisFitGroup)prosthesisFitGroup.position.copy(axis).multiplyScalar(explodedViewMm*.55);
  requestViewportRender();
}
function clearProsthesisFitTest(){
  if(prosthesisFitGroup){
    prosthesisFitGroup.parent?.remove(prosthesisFitGroup);
    disposeObject(prosthesisFitGroup);
    prosthesisFitGroup=null;
  }
  if(generatedProsthesisGroup){
    generatedProsthesisGroup.parent?.remove(generatedProsthesisGroup);
    disposeObject(generatedProsthesisGroup);
    generatedProsthesisGroup=null;
  }
  prosthesisFitReport=null;
  if($('#explodedViewRange'))$('#explodedViewRange').value='0';
  applyExplodedView(0);
  if($('#clearProsthesisFitBtn'))$('#clearProsthesisFitBtn').disabled=true;
  if($('#prosthesisFitMetrics'))$('#prosthesisFitMetrics').hidden=true;
  if($('#prosthesisFitIssues'))$('#prosthesisFitIssues').replaceChildren();
  const badge=$('#prosthesisFitBadge');
  if(badge){badge.className='prosthesis-fit-badge';badge.textContent='Pronto';}
  if($('#prosthesisFitStatus'))$('#prosthesisFitStatus').textContent='Aplica a prótese (PROTESE.stl do caso ou prótese de prova ExoArc) no lugar exato da arcada e verifica canais, parede mínima e invasões.';
  renderImportedLayerList();
  requestViewportRender();
}
async function runProsthesisFitTest(){
  const jawName=$('#plateJaw')?.value||'lower';
  const jawPillars=miniPillars.filter(p=>p.jaw===jawName);
  if(!superstructure&&!jawPillars.length){
    toast('Posicione os mini pilares ou gere a barra superior antes de testar o encaixe da prótese.');
    return;
  }
  const prosth=findProsthesisEntry();
  let prosthesisTriangles=null;
  let sourceLabel='';
  if($('#runProsthesisFitBtn')){$('#runProsthesisFitBtn').disabled=true;$('#runProsthesisFitBtn').textContent='Analisando…';}
  try{
    if(prosth?.geometry?.attributes?.position?.count){
      prosth.visible=true;
      prosth.mesh.userData.layerVisible=true;
      prosth.mesh.visible=true;
      prosth.opacity=Math.min(prosth.opacity||1,.62);
      prosth.mesh.userData.layerOpacity=prosth.opacity;
      applyImportedLayerOpacity(prosth);
      const rawGeo=prosth.geometry.index?prosth.geometry.toNonIndexed():prosth.geometry;
      prosthesisTriangles=new Float32Array(rawGeo.attributes.position.array);
      if(rawGeo!==prosth.geometry)rawGeo.dispose();
      sourceLabel=prosth.file?.name||'PROTESE.stl';
    }else{
      if($('#prosthesisFitStatus'))$('#prosthesisFitStatus').textContent='Montando prótese de prova ExoArc alinhada à arcada…';
      const built=await buildSystemProsthesisForArch(jawName);
      prosthesisTriangles=built.triangles;
      sourceLabel=built.sourceLabel;
    }
    renderImportedLayerList();
  }catch(err){
    if($('#runProsthesisFitBtn')){$('#runProsthesisFitBtn').disabled=false;$('#runProsthesisFitBtn').textContent='Testar prótese no 3D';}
    toast(err?.message||'Falha ao preparar a prótese.');
    return;
  }

  const cylinders=superstructureReport?.cylinders?.length
    ?superstructureReport.cylinders
    :jawPillars.map(p=>{
      const washerRise=Math.max(0,(Number($('#washerHeight')?.value)||0)-Math.min(.6,(Number($('#washerHeight')?.value)||0)*.75));
      const rise=(Number($('#plateOffset')?.value)||0)+(Number($('#plateThickness')?.value)||1.5)+washerRise;
      const nVec=new THREE.Vector3(...(p.previewNormal||p.normal||[0,1,0])).normalize();
      const base=Array.isArray(p.previewPosition)?p.previewPosition:new THREE.Vector3(...p.position).addScaledVector(nVec,rise).toArray();
      const h=Number($('#superPlaneHeight')?.value)||5.5;
      return {id:p.id,basePosition:base,topPosition:new THREE.Vector3(...base).addScaledVector(nVec,h).toArray(),axis:nVec.toArray(),heightMm:h};
    });

  const superstructureVertices=superstructure?.geometry?.attributes?.position?.array
    ?new Float32Array(superstructure.geometry.attributes.position.array)
    :null;

  const reqId=++prosthesisFitBuildId;
  if($('#prosthesisFitStatus'))$('#prosthesisFitStatus').textContent=`Verificando encaixe em ${sourceLabel}…`;
  worker.postMessage({
    type:'prosthesis-fit',
    id:reqId,
    input:{prosthesisTriangles,superstructureVertices,cylinders,minWallMm:1.0}
  });
}
function receiveProsthesisFit(data){
  if(data.id!==prosthesisFitBuildId)return;
  if($('#runProsthesisFitBtn')){$('#runProsthesisFitBtn').disabled=false;$('#runProsthesisFitBtn').textContent='Testar prótese no 3D';}
  if(data.error){
    toast(data.error);
    if($('#prosthesisFitStatus'))$('#prosthesisFitStatus').textContent='Erro ao analisar prótese: '+data.error;
    return;
  }
  const rep=data.result;
  prosthesisFitReport=rep;
  if(prosthesisFitGroup){prosthesisFitGroup.parent?.remove(prosthesisFitGroup);disposeObject(prosthesisFitGroup);prosthesisFitGroup=null;}
  const jawName=$('#plateJaw')?.value||'lower';
  const jawGroup=jawName==='lower'?lower:upper;
  prosthesisFitGroup=new THREE.Group();
  prosthesisFitGroup.name='prosthesis-fit-overlay';

  // Render screw-access channels (green = ideal occlusal, amber = angled/thin, red = error)
  for(const ch of rep.channels||[]){
    const color=ch.status==='error'?0xe82a2a:ch.status==='warning'?0xf0a030:0x2ec773;
    const base=new THREE.Vector3(...ch.basePosition);
    const exit=new THREE.Vector3(...ch.exitPoint);
    const axis=new THREE.Vector3(...ch.axis).normalize();
    const len=Math.max(2.5,exit.clone().sub(base).dot(axis)+1.2);
    const tube=new THREE.Mesh(
      new THREE.CylinderGeometry(1.15,1.15,len,24,1,false),
      new THREE.MeshBasicMaterial({color,transparent:true,opacity:.48,depthWrite:false})
    );
    tube.position.copy(base).addScaledVector(axis,len/2);
    tube.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),axis);
    tube.renderOrder=35;
    prosthesisFitGroup.add(tube);

    const exitRing=new THREE.Mesh(
      new THREE.TorusGeometry(1.35,.22,12,32),
      new THREE.MeshBasicMaterial({color,depthTest:false,transparent:true,opacity:.95})
    );
    exitRing.position.copy(exit);
    exitRing.quaternion.setFromUnitVectors(new THREE.Vector3(0,0,1),axis);
    exitRing.renderOrder=42;
    prosthesisFitGroup.add(exitRing);
  }
  // Render exact 3D error / thin-wall markers
  for(const pt of rep.errorPoints||[]){
    const dot=new THREE.Mesh(new THREE.SphereGeometry(.75,16,12),new THREE.MeshBasicMaterial({color:0xe82a2a,depthTest:false,transparent:true,opacity:.92}));
    dot.position.set(pt[0],pt[1],pt[2]);dot.renderOrder=43;prosthesisFitGroup.add(dot);
  }
  for(const pt of rep.warningPoints||[]){
    const dot=new THREE.Mesh(new THREE.SphereGeometry(.55,14,10),new THREE.MeshBasicMaterial({color:0xf0a030,depthTest:false,transparent:true,opacity:.85}));
    dot.position.set(pt[0],pt[1],pt[2]);dot.renderOrder=41;prosthesisFitGroup.add(dot);
  }
  jawGroup.add(prosthesisFitGroup);
  applyExplodedView(explodedViewMm);

  const badge=$('#prosthesisFitBadge');
  if(badge){
    badge.className='prosthesis-fit-badge is-'+rep.overallStatus;
    badge.textContent=rep.overallStatus==='pass'
      ?'✓ Encaixe aprovado'
      :rep.overallStatus==='error'
        ?`✕ ${rep.errorCount} erro${rep.errorCount===1?'':'s'}`
        :`⚠ ${rep.warningCount} alerta${rep.warningCount===1?'':'s'}`;
  }
  const okCh=(rep.channels||[]).filter(c=>c.status==='ok').length;
  if($('#prosthesisFitMetrics'))$('#prosthesisFitMetrics').hidden=false;
  if($('#pfMetricChannels'))$('#pfMetricChannels').textContent=`${okCh}/${(rep.channels||[]).length}`;
  if($('#pfMetricWall'))$('#pfMetricWall').textContent=rep.minWallFoundMm!==null?`${rep.minWallFoundMm.toFixed(2).replace('.',',')} mm`:'—';
  if($('#pfMetricOut'))$('#pfMetricOut').textContent=rep.worstProtrusionMm>0?`+${rep.worstProtrusionMm.toFixed(2).replace('.',',')} mm`:'0 mm';

  const list=$('#prosthesisFitIssues');
  if(list){
    list.replaceChildren();
    if(!rep.issues.length){
      const okItem=document.createElement('div');
      okItem.className='prosthesis-issue-btn is-ok';
      okItem.innerHTML='<strong>✓ Estrutura e canais 100% dentro da prótese</strong><small>Todas as saídas de parafuso estão em posição oclusal e com espessura mínima respeitada.</small>';
      list.append(okItem);
    }else{
      for(const issue of rep.issues){
        const btn=document.createElement('button');
        btn.type='button';
        btn.className='prosthesis-issue-btn is-'+issue.severity;
        const t=document.createElement('strong');t.textContent=(issue.severity==='error'?'✕ ':'⚠ ')+issue.title;
        const d=document.createElement('small');d.textContent=issue.detail;
        btn.append(t,d);
        if(Array.isArray(issue.point)){
          btn.onclick=()=>{
            const worldPt=jawGroup.localToWorld(new THREE.Vector3(...issue.point));
            orbit.target.copy(worldPt);
            const offset=camera.position.clone().sub(orbit.target).normalize().multiplyScalar(32);
            camera.position.copy(worldPt).add(offset);
            orbit.update();
            requestViewportRender();
          };
        }
        list.append(btn);
      }
    }
  }
  if($('#clearProsthesisFitBtn'))$('#clearProsthesisFitBtn').disabled=false;
  if($('#prosthesisFitStatus'))$('#prosthesisFitStatus').textContent=rep.overallStatus==='pass'
    ?'Encaixe verificado sem invasões ou paredes finas. Use a vista explodida ou Corte 2D para inspeção final.'
    :'Clique em qualquer item acima para focar a câmera 3D exatamente no ponto do erro.';
  requestViewportRender();
  toast(rep.overallStatus==='pass'?'Teste da prótese aprovado sem erros!':`Teste da prótese concluído com ${rep.errorCount} erro(s) e ${rep.warningCount} alerta(s).`);
}
if($('#runProsthesisFitBtn'))$('#runProsthesisFitBtn').onclick=runProsthesisFitTest;
if($('#clearProsthesisFitBtn'))$('#clearProsthesisFitBtn').onclick=clearProsthesisFitTest;
if($('#explodedViewRange'))$('#explodedViewRange').addEventListener('input',e=>applyExplodedView(e.target.value));
function layers(){const isolate=$('#isolatePlate').checked;for(const m of surfaces){const imported=m.userData.layerId!==undefined;m.visible=!isolate&&(imported?m.userData.layerVisible!==false:(!['mandible','right-maxilla','left-maxilla'].includes(m.name)||$('#bonesToggle').checked));}if(gingivaThicknessOverlay){gingivaThicknessOverlay.visible=!isolate&&gingivaThicknessMapActive;if(gingivaThicknessMapData?.mesh&&gingivaThicknessOverlay.visible)gingivaThicknessMapData.mesh.visible=false;}if(plate)plate.visible=plate.userData.layerVisible!==false;applyComponentLayers(isolate);for(const [group,jaw] of [[upperToothLabels,upper],[lowerToothLabels,lower]])group.visible=!isolate&&$('#showToothNames').checked&&jaw.visible;transform.visible=!isolate&&Boolean(transform.object)&&visibleSurface(transform.object);if(isolate)transform.detach();if(typeof updatePlacementGuide==='function')updatePlacementGuide();requestViewportRender();}
$('#isolatePlate').onchange=()=>{if($('#isolatePlate').checked&&tool==='plateMove')setTool('select');layers();fit();};
for(const id of ['showPins','showMiniPillars','showPinNumbers','showMiniPillarNumbers'])$('#'+id).onchange=layers;
for(const [id,outputId] of [['pinsOpacity','pinsOpacityValue'],['miniPillarsOpacity','miniPillarsOpacityValue'],['pinNumbersOpacity','pinNumbersOpacityValue'],['miniPillarNumbersOpacity','miniPillarNumbersOpacityValue']]){
  $('#'+id).oninput=()=>{$('#'+outputId).textContent=$('#'+id).value+'%';applyComponentLayers();requestViewportRender();};
}
$('#showToothNames').onchange=layers;$('#bonesToggle').onchange=layers;
$('#pointRole').onchange=e=>{if(selected){selected.userData.role=e.target.value;if(selected.userData.prostheticConnector)pinGeometry(selected);checkPlate();scheduleLiveBuild();checkpoint();}};
$('#plateJaw').onchange=()=>{updatePointCount();syncCurveControls();checkPlate();scheduleLiveBuild();updateGingivaThicknessStatus();if(gingivaThicknessMapActive)updateGingivaThicknessMap();};
async function reorder(delta){if(!selected)return;const relevant=pins.filter(p=>p.userData.jaw===selected.userData.jaw),i=relevant.indexOf(selected),other=relevant[i+delta];if(!other)return;if(!(await confirmCurveResetIfNeeded('alterar a ordem dos parafusos')))return;const a=pins.indexOf(selected),b=pins.indexOf(other);[pins[a],pins[b]]=[pins[b],pins[a]];refreshList();checkPlate();updatePlacementGuide();scheduleLiveBuild();checkpoint();}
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
function showBuildFailure(error,attempts=[],diagnostics=null){showInspectorTab('structure');const guidance=buildFailureGuidance(error,attempts,diagnostics),box=$('#buildGuidance');box.replaceChildren();box.className='help issue';box.setAttribute('role','alert');if(Array.isArray(diagnostics?.focusPoint)&&diagnostics.focusPoint.length===3){showContactMarker($('#plateJaw').value,diagnostics.focusPoint);}else{removeContactMarker();}const title=document.createElement('strong');title.textContent=guidance.title;const detail=document.createElement('p');detail.textContent=guidance.detail;box.append(title,detail);if(guidance.why||error){const why=document.createElement('p');why.className='guide-why';why.textContent=guidance.why?'Por que aconteceu: '+guidance.why:'Motivo técnico: '+error;box.append(why);}if(guidance.steps?.length){const steps=document.createElement('ol');steps.className='guide-steps';for(const step of guidance.steps){const item=document.createElement('li');item.textContent=step;steps.append(item);}box.append(steps);}const next=document.createElement('span');next.className='guide-next';next.textContent='Próximo passo';const actions=document.createElement('div');actions.className='guide-actions';for(const [label,target] of guidance.actions){const button=document.createElement('button');button.type='button';button.textContent=label;if(target==='autoOrientation')button.className='guide-auto';button.onclick=()=>guideTo(target);actions.append(button);}box.append(next,actions);const footerDetail=diagnostics?.nearestLabel?` · próximo a ${diagnostics.nearestLabel}`:'';$('#footerState').textContent='Prévia não gerada · '+guidance.title+footerDetail;$('#footerState').classList.add('warning');$('#buildPlate').textContent='Tentar novamente';box.scrollIntoView({behavior:'smooth',block:'nearest'});}
const guideToBase=guideTo;
guideTo=function(target){
  const action=target==='pins'||target==='orientation'?'pins':target==='hole'||target==='offset'?'fit':'structure';
  if(target!=='autoOrientation'){
    $('.workspace').classList.remove('right-closed');
    setRightPlanningContext(action);
    requestAnimationFrame(resize);
  }
  guideToBase(target);
};
const showBuildFailureBase=showBuildFailure;
showBuildFailure=function(error,attempts=[],diagnostics=null){
  const workspace=$('.workspace');
  workspace.classList.remove('right-closed');
  setRightPlanningContext('review');
  showBuildFailureBase(error,attempts,diagnostics);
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
  quickBuild.textContent=$('#buildPlate').disabled?'Calculando estrutura…':plate?'Atualizar estrutura':miniPillars.length?'Gerar estrutura com mini pilares':'Gerar estrutura';
  quickBuild.title=!unitsConfirmed?'Confirme as coordenadas em milímetros no painel de modelo.':'';
  syncJawControls();
}
quickBuild.onclick=()=>{
  const current=$('#plateJaw').value,other=current==='upper'?'lower':'upper';
  if(pins.filter(p=>p.userData.jaw===current).length<2&&pins.filter(p=>p.userData.jaw===other).length>=2){
    $('#plateJaw').value=other;updatePointCount();
    toast(`Gerando para a arcada ${other==='upper'?'superior':'inferior'}.`);
  }
  if(window.matchMedia('(min-width: 851px)').matches)setRightPlanningContext('review');
  showInspectorTab('structure');
  startBuild();syncQuickBuild();
};
function clinicalPatientContextConfirmed(){
  return Boolean(document.body.dataset.patientId&&document.body.dataset.caseId);
}
function registrationConfirmedForClinicalGate(){
  const refs=window.exoDicomPersistence?.getThicknessReferences?.()||[];
  if(refs.length)return refs.every(ref=>ref.registrationConfirmed===true);
  const jaw=$('#plateJaw')?.value||'lower';
  return planningReference(jaw).registrationConfirmed===true;
}
const TERMS_OF_USE_VERSION='2026-12-v1';
function manufacturingAcknowledgements(){
  const professionalReview=Boolean($('#professionalReviewAcknowledged')?.checked);
  const riskAccepted=Boolean($('#manufacturingRiskAccepted')?.checked);
  const termsAccepted=Boolean($('#termsOfUseAccepted')?.checked);
  return {
    professionalReview,
    riskAccepted,
    termsAccepted,
    allAccepted:professionalReview&&riskAccepted&&termsAccepted,
    missingCount:[professionalReview,riskAccepted,termsAccepted].filter(v=>!v).length
  };
}
function renderClinicalReadinessGate(gate){
  const status=$('#clinicalGateStatus'),button=$('#exportManufacturingPlate');
  if(!status)return;
  const ack=manufacturingAcknowledgements();
  const readyToExport=Boolean(plate&&buildReport&&signature()===plateSignature&&gate?.clinicalReleaseEligible&&ack.allAccepted);
  const advisoryText=gate?.blockers?.length?` Avisos técnicos registrados: ${gate.blockers.slice(0,2).join(' ')}`:'';
  if(!gate?.clinicalReleaseEligible){
    status.textContent='STL para fabricação indisponível: validação clínica pendente e regularização do software não comprovada. Use o STL de estudo apenas para revisão.';
    status.className='clinical-gate-status blocked';
  }else if(readyToExport){
    status.textContent=gate?.blockers?.length
      ? `STL de fabricação liberado sob responsabilidade profissional.${advisoryText}`
      : 'Revisão, ciência de riscos e Termos de Uso confirmados · STL de fabricação liberado.';
    status.className='clinical-gate-status ready';
  }else{
    status.textContent=`Marque as 3 confirmações acima para liberar o STL de fabricação (${3-ack.missingCount}/3).${advisoryText}`;
    status.className='clinical-gate-status blocked';
  }
  if(button){
    button.disabled=!readyToExport;
    button.title=readyToExport
      ? 'Baixar STL para fabricação sob responsabilidade profissional'
      : 'A fabricação exige liberação clínica e regulatória, prévia atualizada e revisão profissional.';
  }
}
function syncClinicalReadiness(){
  if(!buildReport){
    const status=$('#clinicalGateStatus'),button=$('#exportManufacturingPlate');
    if(status){status.textContent='STL para fabricação indisponível: validação clínica pendente e regularização do software não comprovada.';status.className='clinical-gate-status blocked';}
    if(button)button.disabled=true;
    return null;
  }
  const components=resolveComponentDefinitions({
    pins:pins.filter(pin=>pin.userData.jaw===buildReport.jaw).map(pin=>({screwCatalogCode:pin.userData.screwCatalogCode})),
    miniPillars:miniPillars.filter(pillar=>pillar.jaw===buildReport.jaw)
  });
  buildReport.componentDefinitions=components;
  const ack=manufacturingAcknowledgements();
  const gate=evaluateClinicalReadiness({
    unitsConfirmed,
    patientContextConfirmed:clinicalPatientContextConfirmed(),
    registrationConfirmed:registrationConfirmedForClinicalGate(),
    geometryAudit:buildReport.geometry,
    surfaceFitSummary:buildReport.surfaceFitSummary,
    clearance:buildReport.clearance,
    gingivaThickness:buildReport.gingivaThickness,
    componentDefinitions:components,
    stalePreview:signature()!==plateSignature,
    professionalReviewAcknowledged:ack.professionalReview,
    clinicalValidationCompleted:false
  });
  buildReport.clinicalReadiness=gate;
  renderClinicalReadinessGate(gate);
  return gate;
}
function receiveBuild({data}){if(data.type==='superstructure'){receiveSuperstructure(data);return;}if(data.type==='prosthesis-fit'){receiveProsthesisFit(data);return;}if(data.id!==buildId)return;if(data.type==='progress'){updateBuildProgress(data.percent,data.stage);return;}workerBusy=false;clearTimeout(buildTimer);finishBuildProgress(!data.error);const wasLive=liveBuildRequested;liveBuildRequested=false;$('#buildPlate').disabled=false;$('#cancelBuild').disabled=true;if(data.error){if(wasLive)removePlate();$('#plateStatus').textContent='Motivo técnico: '+data.error;showBuildFailure(data.error,data.attempts,data.diagnostics||null);return;}if(signature()!==pendingSignature){$('#plateStatus').textContent='Os pontos mudaram durante o cálculo. A nova prévia será atualizada automaticamente.';$('#buildPlate').textContent='Atualizando…';$('#footerState').textContent='Alterações pendentes · recalculando';$('#footerState').classList.add('warning');if(wasLive||liveBuildDirty)scheduleLiveBuild();return;}const originalOffset=Number($('#plateOffset').value);if(data.result.appliedOffset!==originalOffset){$('#plateOffset').value=data.result.appliedOffset;checkpoint();}pendingSignature=signature();if(platePivot){if(transform.object===platePivot)transform.detach();platePivot.parent?.remove(platePivot);disposeObject(platePivot);plate=null;platePivot=null;}const g=new THREE.BufferGeometry(),renderVertices=data.result.renderVertices??data.result.vertices,renderIndices=data.result.renderIndices??data.result.indices;g.setAttribute('position',new THREE.BufferAttribute(renderVertices,3));if(renderIndices)g.setIndex(new THREE.BufferAttribute(renderIndices,1));if(data.result.renderNormals)g.setAttribute('normal',new THREE.BufferAttribute(data.result.renderNormals,3));else g.computeVertexNormals();g.computeBoundingBox();g.boundingBox.getCenter(plateGeometryCenter);plate=new THREE.Mesh(g,new THREE.MeshPhysicalMaterial({color:0xdbe3ee,roughness:.11,metalness:.94,envMap:metalEnvironment,envMapIntensity:1.85,clearcoat:.35,clearcoatRoughness:.08,side:THREE.DoubleSide}));plate.userData.renderMaterial=plate.material;plate.position.copy(plateGeometryCenter).negate();platePivot=new THREE.Group();setPlateTranslation();platePivot.add(plate);($('#plateJaw').value==='lower'?lower:upper).add(platePivot);plateSignature=pendingSignature;plateVolume=data.result.volume;plateBaseAudit=data.result.audit;
  buildReport={schemaVersion:1,generatedAt:new Date().toISOString(),units:'mm',frame:'Referencial local da arcada, com abertura visual removida',jaw:$('#plateJaw').value,parameters:structureParameters(),placementMm:platePlacement.toArray(),geometry:{...data.result.audit,boundsMm:shiftedBounds(data.result.audit.boundsMm,platePlacement.toArray())},clearance:null,lastDistanceMap:data.result.distanceMap?{minDistanceMm:data.result.distanceMap.minDistanceMm,worstPoint:data.result.distanceMap.worstPoint,counts:data.result.distanceMap.counts,contactMask:data.result.distanceMap.contactMask}:null,surfaceClearanceMm:data.result.surfaceClearanceMm??null,surfaceClearanceWarning:Boolean(data.result.surfaceClearanceWarning),surfaceCrossingPoint:data.result.surfaceCrossingPoint??null,surfaceFit:data.result.surfaceFit??null,boneSupport:data.result.approximation?.boneSupport??null,boneSupportSeats:data.result.boneSupportSeats??[],gingivaContactExemptions:data.result.gingivaContactExemptions??[],approximation:data.result.approximation,components:data.result.components,validationWarnings:data.result.validationWarnings??[],componentDefinitions:null,clinicalReadiness:null,manufacturing:{printer:null,material:null,requiredToleranceMm:null,validated:false,purpose:'digital-manufacturing-candidate'},limitations:['Encaixe anatômico e colisões não verificados por análise volumétrica integral','Espessura mínima global e resistência não verificadas','A superfície STL é uma referência geométrica; não confirma osso ou gengiva sem segmentação validada','O apoio cilíndrico acompanha a superfície geométrica ativa; confirme que ela é osso segmentado antes de usar essa função','Fixador do mini pilar com geometria paramétrica de fundo fechado; medidas e compatibilidade de fabricante não verificadas','Sem validação clínica ou de fabricação']};
 buildReport.boneSurfaceClearanceMm=data.result.boneSurfaceClearanceMm??null;
 buildReport.boneSurfaceClearanceWarning=Boolean(data.result.boneSurfaceClearanceWarning);
 buildReport.miniPillars=(data.result.miniPillarSeats||[]).map(seat=>({...seat,dimensions:structureInput().miniPillars.find(p=>p.id===seat.id)||null,provisional:true}));
 for(const seat of data.result.miniPillarSeats||[]){const pillar=miniPillars.find(item=>item.id===seat.id&&item.jaw===buildReport.jaw);if(pillar){pillar.previewPosition=seat.position;pillar.previewNormal=seat.normal;}}
 refreshMiniPillarMarkers();refreshMiniPillarList();
 updateSurfaceFitStatus();
 // The worker already computed this expensive map. Keep its exemption state so
 // the first validation can reuse it instead of repeating the full projection.
 plate.userData.distanceMap=buildReport.lastDistanceMap;plate.userData.distanceContactMask=data.result.distanceMap?.contactMask??null;plate.userData.distanceMapPlacement=data.result.distanceMap?.placement??platePlacement.toArray();plate.userData.distanceMapUsesExemptions=Boolean(data.result.gingivaContactExemptions?.length&&data.result.distanceMap);plate.userData.surfaceClearancePlacement=platePlacement.toArray();
 buildReport.construction=data.result.construction??null;
 plate.name='generated-structure';plate.userData.layerRole='structure';plate.userData.layerVisible=true;plate.userData.layerOpacity=.95;
 plate.userData.fitMesh={vertices:data.result.vertices,indices:data.result.indices,
  placement:[0,0,0],crossing:data.result.surfaceCrossingPoint,crossings:data.result.surfaceCrossingPoints??(data.result.surfaceCrossingPoint?[data.result.surfaceCrossingPoint]:[])};
 buildReport.surfaceCrossingPoints=plate.userData.fitMesh.crossings;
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
 const validationNote=(data.result.appliedOffset!==originalOffset?'Afastamento ajustado automaticamente para '+data.result.appliedOffset.toFixed(1)+' mm. ':'')+supportText+warningText;
 // Publish the finished mesh and restore all layer visibility before running
 // the expensive clearance/distance-map audit. This keeps the viewport
 // interactive immediately after generation instead of blocking on validation.
 const generatedPlate=plate;
 layers();renderImportedLayerList();requestViewportRender();
 const finishValidation=()=>{if(plate!==generatedPlate)return;validatePlatePlacement(validationNote);applyClippingPlanes();layers();renderImportedLayerList();requestViewportRender();if(liveBuildDirty)scheduleLiveBuild();};
 if(typeof requestIdleCallback==='function')requestIdleCallback(finishValidation,{timeout:1200});else setTimeout(finishValidation,0);
}
function gumsAvailable(){const jaw=$('#plateJaw').value;return surfaces.some(m=>m.userData.jaw===jaw&&m.name.toLowerCase().includes('gum'))||Boolean(surfaceReferenceByJaw[jaw]?.count);}
function workerError(){clearTimeout(buildTimer);finishBuildProgress(false);liveBuildRequested=false;liveBuildDirty=false;$('#buildPlate').disabled=false;$('#buildPlate').textContent='Tentar novamente';$('#cancelBuild').disabled=true;$('#plateStatus').textContent='Falha no motor geométrico. Tente gerar novamente.';$('#footerState').textContent='Falha no cálculo · tente novamente';$('#footerState').classList.add('warning');restartWorker();}
let workerRevision=0,workerBusy=false,workerSurfaceRevision=-1;
function restartWorker(){worker.terminate();worker=new Worker(`${plateWorkerUrl}&rev=${Date.now()}-${++workerRevision}`,{type:'module'});worker.onmessage=receiveBuild;worker.onerror=workerError;workerBusy=false;workerSurfaceRevision=-1;}
function cancelCalculation(message='Cálculo cancelado.'){buildId++;clearTimeout(buildTimer);clearTimeout(liveBuildTimer);finishBuildProgress(false);liveBuildRequested=false;liveBuildDirty=false;if(workerBusy)restartWorker();$('#buildPlate').disabled=false;$('#buildPlate').textContent='Tentar novamente';$('#cancelBuild').disabled=true;$('#plateStatus').textContent=message;$('#footerState').textContent=message;$('#footerState').classList.add('warning');}
worker.onmessage=receiveBuild;worker.onerror=workerError;$('#cancelBuild').onclick=()=>cancelCalculation();
function download(data,name,type){const url=URL.createObjectURL(new Blob([data],{type}));const link=document.createElement('a');link.href=url;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(url),2000);}
function inputProvenanceEntries(){const entries=(window.protese3D?.getCaseFiles?.()||[]).filter(entry=>entry.kind!=='generated-structure');const dicom=window.exoDicomPersistence?.getArchiveFile?.();if(dicom)entries.unshift({kind:'dicom',file:dicom});return entries;}
async function attachReproducibility(report){const provenance=await createInputProvenance(inputProvenanceEntries());report.inputProvenance=provenance;report.reproducibility=buildReproducibilityRecord({report,inputProvenance:provenance});}
async function exportPlateStl({study=false,manufacturing=false}={}){checkPlate();if(!plate||!unitsConfirmed||!buildReport){toast('Gere a prévia da estrutura antes de baixar.');return;}if(signature()!==plateSignature){toast('Os mini pilares ou a barra mudaram. Gere a estrutura novamente antes de exportar.');return;}const gate=manufacturing?syncClinicalReadiness():null;if(manufacturing&&!gate?.clinicalReleaseEligible){toast('STL para fabricacao indisponivel: validacao clinica e regularizacao pendentes.');return;}const ack=manufacturingAcknowledgements();if(manufacturing&&!ack.allAccepted){toast('Marque a revisão profissional, a ciência de riscos e os Termos de Uso para baixar o STL de fabricação.');return;}const validated=Boolean(buildReport.clearance?.verified&&!buildReport.clearance?.warning);if(!validated&&!manufacturing){const reason=buildReport.clearance?.reason||'verificação anatômica incompleta';const confirmed=await openSystemConfirm({kicker:'ExoArc · Exportação de estudo',title:'Baixar STL de estudo com aviso?',message:'A estrutura foi gerada, mas ainda há um alerta pendente. O arquivo será marcado como STL de estudo e não deve ser enviado para fabricação sem revisão profissional.',detail:reason,confirmLabel:'Baixar STL de estudo',cancelLabel:'Cancelar'});if(!confirmed)return;}const report=buildReport,stamp=placementStamp(plateSignature,platePlacement.toArray());await attachReproducibility(report);const mesh=new THREE.Mesh(plate.geometry);mesh.position.copy(platePlacement);mesh.updateMatrixWorld(true);const data=new STLExporter().parse(mesh,{binary:true});const buffer=data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength);const verification=verifyExportedStl(buffer,{expectedTriangles:report.geometry?.triangles});report.exportVerification=verification;if(!verification.valid){updateSurfaceFitStatus();syncClinicalReadiness();toast('Exportação bloqueada: o STL final não passou na verificação independente.');return;}const digest=await crypto.subtle.digest('SHA-256',buffer);if(!plate||placementStamp(signature(),platePlacement.toArray())!==stamp){toast('A peça mudou. Gere novamente antes de exportar.');return;}const suffix=manufacturing?'fabricacao':'estudo';const name=`estrutura-${suffix}-${report.jaw}-mm.stl`;report.legalAcknowledgment=manufacturing?{termsVersion:TERMS_OF_USE_VERSION,acceptedAt:new Date().toISOString(),professionalReviewAcknowledged:ack.professionalReview,manufacturingRiskAccepted:ack.riskAccepted,termsOfUseAccepted:ack.termsAccepted,technicalAdvisoriesAtExport:gate?.blockers||[]}:null;report.export={file:name,sha256:Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join(''),bytes:buffer.byteLength,validated:Boolean(validated&&gate?.clinicalReleaseEligible),digitalManufacturingCandidate:Boolean(manufacturing),verification};delete report.exportVerification;updateSurfaceFitStatus();syncClinicalReadiness();download(buffer,name,'model/stl');toast(manufacturing?'STL de fabricação exportado sob responsabilidade profissional.':'STL de estudo exportado com aviso.');}
 function surgicalProtocolForReport(report){const jawPins=pins.filter(p=>p.userData.jaw===report.jaw).map(p=>({number:p.userData.number,diameter:p.userData.diameter||2.4,length:p.userData.length,heightOffset:p.userData.heightOffset||0,role:p.userData.role||'fixation'}));return buildSurgicalProtocolHtml({caseName:$('#caseName').textContent,jaw:report.jaw,generatedAt:report.generatedAt,parameters:report.parameters,pins:jawPins,clearance:report.clearance,planningReview:report.planningReview?.items||[],exportInfo:report.export||null});}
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
if($('#exportManufacturingPlate'))$('#exportManufacturingPlate').onclick=()=>exportPlateStl({manufacturing:true});
for(const id of ['professionalReviewAcknowledged','manufacturingRiskAccepted','termsOfUseAccepted']){
  if($('#'+id))$('#'+id).onchange=()=>syncClinicalReadiness();
}
function setTermsModalOpen(open){
  const overlay=$('#termsOfUseOverlay');
  if(!overlay)return;
  overlay.hidden=!open;
  if(open)overlay.querySelector('.terms-modal-body')?.focus();
}
if($('#openTermsOfUse'))$('#openTermsOfUse').onclick=e=>{e.preventDefault();e.stopPropagation();setTermsModalOpen(true);};
if($('#closeTermsOfUse'))$('#closeTermsOfUse').onclick=()=>setTermsModalOpen(false);
if($('#declineTermsOfUse'))$('#declineTermsOfUse').onclick=()=>setTermsModalOpen(false);
if($('#acceptTermsOfUseBtn'))$('#acceptTermsOfUseBtn').onclick=()=>{if($('#termsOfUseAccepted'))$('#termsOfUseAccepted').checked=true;setTermsModalOpen(false);syncClinicalReadiness();};
if($('#termsOfUseOverlay'))$('#termsOfUseOverlay').onclick=e=>{if(e.target===$('#termsOfUseOverlay'))setTermsModalOpen(false);};
const textScaleBtn=$('#textScaleToggle');
function applyTextScale(large){
  document.documentElement.dataset.textScale=large?'large':'normal';
  if(textScaleBtn){textScaleBtn.setAttribute('aria-pressed',String(large));textScaleBtn.title=large?'Voltar ao tamanho padrão de texto e ícones':'Aumentar letras e ícones (modo leitura fácil)';}
  try{localStorage.setItem('exoarc:textScale',large?'large':'normal');}catch{}
}
if(textScaleBtn){
  let initialLarge=false;
  try{initialLarge=localStorage.getItem('exoarc:textScale')==='large';}catch{}
  applyTextScale(initialLarge);
  textScaleBtn.onclick=()=>{const next=document.documentElement.dataset.textScale!=='large';applyTextScale(next);toast(next?'Modo texto e ícones grandes ativado.':'Tamanho padrão restaurado.');};
}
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
document.addEventListener('click',requestViewportRender,true);
document.addEventListener('change',requestViewportRender,true);
document.addEventListener('input',requestViewportRender,true);
transform.addEventListener('mouseUp',()=>setTimeout(()=>{
  if(['miniPillarRotate','rotate'].includes(tool)&&selectedMiniPillar&&!selected&&transform.object?.userData?.miniPillarId===selectedMiniPillar.id){
    selectedMiniPillar.normal=new THREE.Vector3(0,1,0).applyQuaternion(transform.object.quaternion).normalize().toArray();
    selectedMiniPillar.previewPosition=null;selectedMiniPillar.previewNormal=null;
    markMiniPillarsPending();setTool('rotate');toast(`Mini pilar ${selectedMiniPillar.id} girado. Ajuste a inclinação ou gere a estrutura quando terminar.`);
  }
  if(plate&&tool==='plateMove')validatePlatePlacement();
  if(plate&&selected&&['move','rotate'].includes(tool)){checkPlate();scheduleLiveBuild();}
  checkpoint();
},0));
 setInterval(()=>{if(navigationRenderMode||surfaceDrag)return;checkPlate();syncQuickBuild();refreshAutomaticPlanning();if(!pins.length&&undoIndex<0)checkpoint();$('#pointRole').disabled=!selected;if(selected&&document.activeElement!==$('#pointRole'))$('#pointRole').value=selected.userData.role||'fixation';if($('#exportStudyPlate'))$('#exportStudyPlate').disabled=!plate||!buildReport||signature()!==plateSignature||!$('#cancelBuild').disabled;if(selected||selectedMiniPillar)safeRefreshPlanningReview();},250);
window.addEventListener('intraoral-scan-ready',()=>{updateGingivaThicknessStatus();refreshAutomaticPlanning();});
window.addEventListener('exo-dicom-thickness-reference-ready',()=>{updateGingivaThicknessStatus();refreshAutomaticPlanning();});
window.addEventListener('protese3d-ready',refreshAutomaticPlanning);
function animate(now=performance.now()){
  requestAnimationFrame(animate);
  if(!renderRequested)return;
  // Apply the last pointer delta and wheel zoom even if the gesture already ended.
  orbit.update();
  renderRequested=false;
  if(!navigationRenderMode)for(const pin of pins)syncScrewPreview(pin);
  if(navigationRenderMode&&inputSinceNavigationFrame){
    // Reduce pixel work on slower GPUs while keeping the original materials
    // and geometry. Idle frames use the full review resolution.
    if(lastNavigationFrame){
      const frameMs=now-lastNavigationFrame;
      slowNavigationFrames=frameMs>26?slowNavigationFrames+1:0;
      if(slowNavigationFrames>=2){
        navigationPixelRatio=Math.max(reviewPixelRatio*.7,navigationPixelRatio*.85);
        slowNavigationFrames=0;
      }
    }
    lastNavigationFrame=now;
    if(renderer.getPixelRatio()!==navigationPixelRatio)renderer.setPixelRatio(navigationPixelRatio);
  }
  inputSinceNavigationFrame=false;
  camera.updateMatrixWorld();
  updateRuler();
  renderer.render(scene,camera);
}
resize();animate();demo();refreshAutomaticPlanning();

const validatePlatePlacementBase=validatePlatePlacement;
showContactMarker=function(jawName,point){removeContactMarker();if(!point)return;if(plate&&platePivot){if(!nonExemptContactPoint(point))return;updateContactOverlay(plate.userData.distanceContactMask||buildReport?.lastDistanceMap?.contactMask||null,[point]);requestViewportRender();return;}const jaw=jawName==='lower'?lower:upper;contactMarker=new THREE.Mesh(new THREE.SphereGeometry(.9,16,12),new THREE.MeshBasicMaterial({color:0xe82a2a,depthTest:false,transparent:true,opacity:.88}));contactMarker.position.set(point[0],point[1],point[2]);contactMarker.renderOrder=30;jaw.add(contactMarker);requestViewportRender();};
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
clear=function(){clearRuler();clearCurveMarkers();curveEdits={};localReliefMm=0;localReliefSpan=null;automaticPlanningStamp='';clearFlushBase();syncFlushControls(true);syncCurveControls();refreshAutomaticPlanning();};
const structureInputFlushBase=structureInput;
structureInput=function(){const input=structureInputFlushBase();input.offset=Math.max(0,Number($('#plateOffset')?.value)||0);input.spanBendsMm=curveSpans().map(span=>span.value);input.spanVerticalMm=curveSpans().map(span=>span.vertical);input.spanCenters=curveSpans().map(span=>span.center);input.spanRanges=curveSpans().map(span=>span.range);input.localReliefSpan=localReliefSpan;return input;};
const applyFlushMapBase=applyPlateDistanceMap;
applyPlateDistanceMap=function(){if(!plate||!buildReport)return;const ref=surfaceReferenceByJaw[buildReport.jaw],placement=platePlacement.toArray(),cachedPosition=plate.userData.distanceMapPlacement;if(!ref?.count){buildReport.lastDistanceMap=null;plate.material.vertexColors=false;plate.material.color.setHex(0xdbe3ee);plate.material.needsUpdate=true;removeContactOverlay();return;}let dm;if(plate.userData.distanceMap&&cachedPosition?.every((value,i)=>Math.abs(value-placement[i])<1e-9)){dm=plate.userData.distanceMap;}else{if(!plate.geometry.attributes.normal)plate.geometry.computeVertexNormals();const jawPins=pins.filter(p=>p.userData.jaw===buildReport.jaw).map(p=>({position:p.position.toArray(),normal:effectivePinNormal(p,ref).toArray()}));const aligned=alignSurfaceNormalsToPins(ref,jawPins);dm=computeVertexDistanceMap(plate.geometry.attributes.position.array,aligned,placement,plate.geometry.attributes.normal?.array);plate.userData.distanceMap=dm;plate.userData.distanceContactMask=dm.contactMask;plate.userData.distanceMapPlacement=[...placement];}buildReport.lastDistanceMap={minDistanceMm:dm.minDistanceMm,worstPoint:dm.worstPoint,counts:dm.counts,contactMask:dm.contactMask};plate.geometry.deleteAttribute('color');plate.material.vertexColors=false;plate.material.color.setHex(0xdbe3ee);plate.material.needsUpdate=true;updateContactOverlay(dm.contactMask);}
const validateFlushBase=validatePlatePlacementBase;
validatePlatePlacement=function(note=''){if(transform.dragging||!plate||!buildReport)return;const ref=surfaceReferenceByJaw[buildReport.jaw],jawPins=pins.filter(p=>p.userData.jaw===buildReport.jaw).map(p=>({position:p.position.toArray(),normal:effectivePinNormal(p,ref).toArray()}));const fit=plate.userData.fitMesh,placement=platePlacement.toArray();if(fit&&ref?.triangles?.length&&(!fit.placement||fit.placement.some((value,i)=>Math.abs(value-placement[i])>1e-9))){fit.crossing=createSurfaceProjector(ref.triangles)?.firstCrossing(fit.vertices,fit.indices,placement)??null;fit.placement=placement;}if(fit)buildReport.surfaceCrossingPoint=fit.crossing??null;if(ref?.count){const aligned=alignSurfaceNormalsToPins(ref,jawPins);buildReport.surfaceClearanceMm=signedSurfaceClearance(plate.geometry.attributes.position.array,aligned,400,platePlacement.toArray());buildReport.surfaceClearanceWarning=buildReport.surfaceClearanceMm < -MAX_GINGIVA_PENETRATION_MM;}applyPlateDistanceMap();const dm=buildReport.lastDistanceMap,minimum=Number.isFinite(dm?.minDistanceMm)?dm.minDistanceMm:(buildReport.surfaceClearanceMm??Infinity),depth=Math.max(0,-minimum),hasReference=Boolean(ref?.count),penetration=hasReference&&(minimum < -MAX_GINGIVA_PENETRATION_MM||Boolean(buildReport.surfaceCrossingPoint));const point=buildReport.surfaceCrossingPoint||dm?.worstPoint;const originPin=point?nearestPinToPoint(point,buildReport.jaw):null;const origin=`Arcada ${buildReport.jaw==='upper'?'superior':'inferior'}${originPin?` · ponto crítico próximo ao Pino ${originPin.userData.number}`:''}. `;buildReport.clearance={verified:hasReference&&!penetration,warning:penetration||!hasReference,reason:penetration?(buildReport.surfaceCrossingPoint?`A estrutura cruza a superfície da gengiva no ponto marcado. Folga amostrada: ${minimum.toFixed(3)} mm.`:`Invasão estimada da superfície: ${depth.toFixed(3)} mm.`):hasReference?'Nenhuma invasão acima de 0,05 mm detectada pela amostragem.':'Superfície de referência indisponível; invasão não avaliada.',sampledVertices:400,minDistanceMm:minimum};const box=$('#buildGuidance');if(penetration){if(point)showContactMarker(buildReport.jaw,point);$('#exportPlate').disabled=true;$('#exportPlate').textContent='Baixar STL de estudo';box.className='help issue';box.setAttribute('role','alert');renderClashGuidance(box,origin+note,true,buildReport.clearance);$('#footerState').textContent='Folga não liberada · corrija o contato';$('#footerState').classList.add('warning');}else{removeContactMarker();$('#exportPlate').disabled=!hasReference||signature()!==plateSignature;$('#exportPlate').textContent='Baixar STL de estudo';box.className=hasReference?'help ready':'help issue';box.setAttribute('role',hasReference?'status':'alert');box.textContent=hasReference?origin+note+'Nenhuma invasão acima de 0,05 mm foi detectada pela amostragem. Confira o corte 2D.':origin+'A prévia foi gerada, mas a superfície anatômica não está disponível para medir a invasão. Revise antes de fabricar.';$('#footerState').textContent=hasReference?'Prévia gerada · confira o corte 2D':'Prévia gerada com verificação incompleta';$('#footerState').classList.toggle('warning',!hasReference);}if($('#exportReport'))$('#exportReport').disabled=signature()!==plateSignature;if($('#exportProtocol'))$('#exportProtocol').disabled=signature()!==plateSignature;syncPlateControls();syncFlushControls();syncClinicalReadiness();}
// Reapply the distance-map calculation with the local bone-sleeve exemptions.
// The legacy implementation above remains intact; this additive wrapper keeps
// the exemption narrowly scoped to sleeves whose bases were fitted to bone.
const applyPlateDistanceMapBoneExemptionsBase=applyPlateDistanceMap;
applyPlateDistanceMap=function(){
  if(!plate||!buildReport){applyPlateDistanceMapBoneExemptionsBase();return;}
  const regions=buildReport.gingivaContactExemptions;
  if(!Array.isArray(regions)||!regions.length){applyPlateDistanceMapBoneExemptionsBase();return;}
  const ref=surfaceReferenceByJaw[buildReport.jaw],placement=platePlacement.toArray();
  if(!ref?.count){applyPlateDistanceMapBoneExemptionsBase();return;}
  const cached=plate.userData.distanceMap,cachePosition=plate.userData.distanceMapPlacement;
  const cacheValid=Boolean(cached&&plate.userData.distanceMapUsesExemptions&&cachePosition?.every((value,i)=>Math.abs(value-placement[i])<1e-9));
  let dm=cached;
  if(!cacheValid){
    if(!plate.geometry.attributes.normal)plate.geometry.computeVertexNormals();
    const jawPins=pins.filter(p=>p.userData.jaw===buildReport.jaw).map(p=>({position:p.position.toArray(),normal:effectivePinNormal(p,ref).toArray()}));
    const aligned=alignSurfaceNormalsToPins(ref,jawPins);
    dm=computeVertexDistanceMap(plate.geometry.attributes.position.array,aligned,placement,plate.geometry.attributes.normal?.array,null,regions);
    plate.userData.distanceMap=dm;
    plate.userData.distanceContactMask=dm.contactMask;
    plate.userData.distanceMapPlacement=[...placement];
    plate.userData.distanceMapUsesExemptions=true;
  }
  buildReport.lastDistanceMap={minDistanceMm:dm.minDistanceMm,worstPoint:dm.worstPoint,counts:dm.counts,contactMask:dm.contactMask};
  plate.geometry.deleteAttribute('color');plate.material.vertexColors=false;plate.material.color.setHex(0xdbe3ee);plate.material.needsUpdate=true;
  updateContactOverlay(dm.contactMask);
  if($('#distanceLegend'))$('#distanceLegend').hidden=!(distanceMapActive&&Boolean(ref.count));
};

// Prevent a previously cached crossing on a bone-fitted sleeve from being
// reintroduced by the placement validator. Other crossings are still checked.
const validatePlatePlacementBoneExemptionsBase=validatePlatePlacement;
validatePlatePlacement=function(note=''){
  const fit=plate?.userData?.fitMesh,regions=buildReport?.gingivaContactExemptions;
  const placement=platePlacement.toArray();
  const ref=buildReport&&surfaceReferenceByJaw[buildReport.jaw];
  if(fit&&Array.isArray(regions)&&regions.length&&ref?.triangles?.length){
    if(!fit.placement||fit.placement.some((value,i)=>Math.abs(value-placement[i])>1e-9)){
      fit.crossing=createSurfaceProjector(ref.triangles)?.crossingPoints(fit.vertices,fit.indices,placement,1,
        point=>!pointInExemptRegion(point,regions,.08,placement))[0]??null;
      fit.placement=[...placement];
    }else if(fit.crossing&&pointInExemptRegion(fit.crossing,regions,.08,placement)){
      fit.crossing=null;
    }
  }
  const result=validatePlatePlacementBoneExemptionsBase(note);
  if(!plate||!buildReport)return result;
  const gumRef=surfaceReferenceByJaw[buildReport.jaw];
  if(gumRef?.count){
    const jawPins=pins.filter(p=>p.userData.jaw===buildReport.jaw).map(p=>({position:p.position.toArray(),normal:effectivePinNormal(p,gumRef).toArray()}));
    const alignedGum=alignSurfaceNormalsToPins(gumRef,jawPins);
    buildReport.surfaceClearanceMm=signedSurfaceClearance(plate.geometry.attributes.position.array,alignedGum,1200,platePlacement.toArray(),regions);
    buildReport.surfaceClearanceWarning=buildReport.surfaceClearanceMm < -MAX_GINGIVA_PENETRATION_MM;
  }
  const boneRef=boneSurfaceReferenceByJaw[buildReport.jaw];
  if(boneRef?.count){
    const jawPins=pins.filter(p=>p.userData.jaw===buildReport.jaw).map(p=>({position:p.position.toArray(),normal:effectivePinNormal(p,boneRef).toArray()}));
    const alignedBone=alignSurfaceNormalsToPins(boneRef,jawPins);
    const boneClearance=signedSurfaceClearance(plate.geometry.attributes.position.array,alignedBone,1200,platePlacement.toArray());
    buildReport.boneSurfaceClearanceMm=boneClearance;
    buildReport.boneSurfaceClearanceWarning=boneClearance < -MAX_GINGIVA_PENETRATION_MM;
    if(buildReport.boneSurfaceClearanceWarning){
      buildReport.clearance={...(buildReport.clearance||{}),verified:false,warning:true,reason:`A estrutura invade a superfície óssea em ${Math.abs(boneClearance).toFixed(3)} mm. Ajuste a posição e confira o corte 2D.`};
      $('#exportPlate').disabled=true;
      $('#exportPlate').textContent='Baixar STL de estudo';
      const box=$('#buildGuidance');
      if(box){box.className='help issue';box.setAttribute('role','alert');box.textContent='Contato ósseo detectado. A base do apoio deve acompanhar a topografia do osso sem ultrapassá-la. '+note+'Confira o corte 2D antes de exportar.';}
      $('#footerState').textContent='Contato ósseo detectado · corrija a posição';
      $('#footerState').classList.add('warning');
      syncClinicalReadiness();
    }
  }
  // A bone-only clash must never leave the previous gum marker/tooltip on
  // screen.  Re-evaluate the visible point after the exempt distance map has
  // been applied so the UI and the export gate describe the same condition.
  if(!currentContactPoint()){
    removeContactMarker();
    hideContactTooltip();
  }
  return result;
};

const importFlushBase=importSTL;
importSTL=async file=>{await importFlushBase(file);if(file){$('#plateOffset').value='0';syncFlushControls();}};
// Binary STL has no unit field. The project keeps the existing mm convention
// as an explicit default, while leaving the checkbox available for a scanner
// that was exported in another unit.
function assumeProjectMillimeters(){
  unitsConfirmed=true;
  const input=$('#unitConfirm');
  if(input&&!input.disabled)input.checked=true;
  $('#scaleStatus').textContent='Unidade STL: mm assumida pelo projeto';
  syncUnitConfirmationUi();
  window.dispatchEvent(new Event('intraoral-scan-ready'));
}
const importWithMmDefault=importSTL;
importSTL=async file=>{const result=await importWithMmDefault(file);if(result)assumeProjectMillimeters();return result;};
const importLayersWithMmDefault=importSTLLayers;
importSTLLayers=async(...args)=>{const result=await importLayersWithMmDefault(...args);if(result)assumeProjectMillimeters();return result;};
syncFlushControls(true);
// The legacy validator runs before the additive bone-sleeve wrapper and can
// briefly classify the sleeve's gingiva intersection as a global bar clash.
// Normalize that decision after all validation passes: only the local sleeve
// is exempt, while a real non-exempt gingiva clash or any bone clash remains.
function normalizeSleeveGingivaContact(){
  if(!plate||!buildReport)return;
  const regions=buildReport.gingivaContactExemptions;
  if(!Array.isArray(regions)||!regions.length)return;
  const ref=surfaceReferenceByJaw[buildReport.jaw];
  if(!ref?.count)return;
  const fit=plate.userData.fitMesh;
  const currentPlacement=platePlacement.toArray();
  if(fit?.crossing&&pointInExemptRegion(fit.crossing,regions,.08,currentPlacement)){
    fit.crossing=null;
    fit.placement=[...currentPlacement];
    buildReport.surfaceCrossingPoint=null;
  }else if(fit){
    buildReport.surfaceCrossingPoint=fit.crossing??null;
  }
  const jawPins=pins.filter(pin=>pin.userData.jaw===buildReport.jaw).map(pin=>({position:pin.position.toArray(),normal:effectivePinNormal(pin,ref).toArray()}));
  const aligned=alignSurfaceNormalsToPins(ref,jawPins);
  const gumClearance=signedSurfaceClearance(plate.geometry.attributes.position.array,aligned,1200,currentPlacement,regions);
  buildReport.surfaceClearanceMm=gumClearance;
  buildReport.surfaceClearanceWarning=gumClearance < -MAX_GINGIVA_PENETRATION_MM;
  const dm=buildReport.lastDistanceMap;
  const mapRisk=Number.isFinite(dm?.minDistanceMm)&&dm.minDistanceMm < -MAX_GINGIVA_PENETRATION_MM;
  const gumRisk=gumClearance < -MAX_GINGIVA_PENETRATION_MM||mapRisk||Boolean(buildReport.surfaceCrossingPoint);
  const boneRisk=Boolean(buildReport.boneSurfaceClearanceWarning);
  if(boneRisk&&!currentContactPoint()){
    removeContactMarker();
    hideContactTooltip();
  }
  if(gumRisk||boneRisk)return;
  const minimum=Number.isFinite(dm?.minDistanceMm)?dm.minDistanceMm:gumClearance;
  buildReport.clearance={verified:true,warning:false,reason:'Nenhuma invasão da gengiva acima de 0,05 mm detectada fora das mangas ósseas.',sampledVertices:400,minDistanceMm:minimum};
  removeContactMarker();
  const box=$('#buildGuidance');
  if(box){box.className='help ready';box.setAttribute('role','status');box.textContent='Mangas ao redor dos parafusos desconsideradas na verificação da gengiva; a verificação de contato com o osso permanece ativa. '+ 'Nenhuma invasão da gengiva foi detectada no restante da estrutura.';}
  $('#exportPlate').disabled=!gumsAvailable()||signature()!==plateSignature;
  $('#footerState').textContent='Prévia gerada · confira o contato ósseo e o corte 2D';
  $('#footerState').classList.remove('warning');
  syncClinicalReadiness();
}
 // Patient-facing edge safety is a hard generation gate.  The geometry worker
 // applies rounded profiles and reports the independent mesh audit here; an
 // actual long sharp discontinuity must never reach an export action.
 function enforcePatientEdgeSafety(){
   if(!plate||!buildReport)return;
   const safety=buildReport.geometry?.edgeSafety;
   if(!safety)return;
   buildReport.edgeSafety={...safety};
   if(safety.status!=='blocked')return;
   const reason=`Aresta viva detectada na estrutura (${safety.sharpEdgesDetected||1} trecho(s)); a prévia/exportação foi bloqueada até o arredondamento obrigatório.`;
   buildReport.clearance={...(buildReport.clearance||{}),verified:false,warning:true,reason};
   for(const id of ['exportPlate','exportStudyPlate','exportProtocol','exportReviewPackage'])if($('#'+id))$('#'+id).disabled=true;
   const box=$('#buildGuidance');
   if(box){box.className='help issue';box.setAttribute('role','alert');box.textContent=reason+' Gere novamente após corrigir os parâmetros de espessura/largura e confira a inspeção geométrica.';}
   $('#footerState').textContent='Segurança de borda não liberada · arredondamento obrigatório';
   $('#footerState').classList.add('warning');
   syncClinicalReadiness();
 }
const validateSampledFit=validatePlatePlacement;
validatePlatePlacement=function(note=''){
  if(transform.dragging)return;
  validateSampledFit(note);
  normalizeSleeveGingivaContact();
   enforcePatientEdgeSafety();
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
  const point=currentContactPoint();
  const contactPin=nearestPinToPoint(point,buildReport?.jaw);
  if(point&&contactPin){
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
clear=function(...args){
  clearImportedLayersBase(...args);currentSTLLayers=[];importedSTLLayers=[];
  for(const id of ['showPins','showMiniPillars','showPinNumbers','showMiniPillarNumbers'])$('#'+id).checked=true;
  for(const [id,output] of [['pinsOpacity','pinsOpacityValue'],['miniPillarsOpacity','miniPillarsOpacityValue'],['pinNumbersOpacity','pinNumbersOpacityValue'],['miniPillarNumbersOpacity','miniPillarNumbersOpacityValue']]){$('#'+id).value='100';$('#'+output).textContent='100%';}
  renderImportedLayerList();layers();
};

const getCaseStateWithComponentLayers=window.protese3D.getCaseState;
window.protese3D.getCaseState=()=>{
  const state=getCaseStateWithComponentLayers();
  state.view.components=Object.fromEntries(['showPins','showMiniPillars','showPinNumbers','showMiniPillarNumbers','pinsOpacity','miniPillarsOpacity','pinNumbersOpacity','miniPillarNumbersOpacity'].map(id=>[id,$('#'+id).type==='checkbox'?$('#'+id).checked:$('#'+id).value]));
  return state;
};
const restoreCaseStateWithComponentLayers=window.protese3D.restoreCaseState;
window.protese3D.restoreCaseState=saved=>{
  restoreCaseStateWithComponentLayers(saved);
  const components=saved?.view?.components;
  if(!components)return;
  for(const id of ['showPins','showMiniPillars','showPinNumbers','showMiniPillarNumbers'])if(typeof components[id]==='boolean')$('#'+id).checked=components[id];
  for(const [id,output] of [['pinsOpacity','pinsOpacityValue'],['miniPillarsOpacity','miniPillarsOpacityValue'],['pinNumbersOpacity','pinNumbersOpacityValue'],['miniPillarNumbersOpacity','miniPillarNumbersOpacityValue']]){
    const value=Number(components[id]);if(Number.isFinite(value)&&value>=15&&value<=100){$('#'+id).value=String(value);$('#'+output).textContent=$('#'+id).value+'%';}
  }
  layers();
};

// The billing/case bundle writes this status asynchronously. Keep the compact
// header readable while exposing the complete message on hover/focus.
const caseSaveStatus=document.querySelector('#caseSaveStatus');
if(caseSaveStatus){
  const syncCaseSaveTitle=()=>{const message=caseSaveStatus.textContent.trim();if(message)caseSaveStatus.title=message;else caseSaveStatus.removeAttribute('title');};
  syncCaseSaveTitle();
  new MutationObserver(syncCaseSaveTitle).observe(caseSaveStatus,{childList:true,characterData:true,subtree:true});
}
