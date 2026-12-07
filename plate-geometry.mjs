import Module from './geometry-deps/node_modules/manifold-3d/manifold.js';
import * as THREE from './vendor/three/build/three.module.js';
import {auditMesh} from './mesh-audit.mjs?v=3';
import {repairQuantizedDegenerateFaces} from './mesh-cleanup.mjs';
import {createSurfaceProjector} from './surface-projector.mjs?v=4';
import {validateMiniPillarSpec} from './mini-pillar.mjs';
import {interleaveMiniPillars} from './mini-pillar-route.mjs?v=2';
import {DEFAULT_BONE_SUPPORT, deriveBoneSupportDimensions, deriveBoneSupportHeight} from './bone-support.mjs';
import {pointInExemptRegion} from './distance-map.mjs?v=9';
// Patient-facing edges must have a generous, manufacturable radius.  This is
// deliberately kept in the geometry generator (rather than only in the UI) so
// every preview and exported candidate uses the same rounded-edge policy.
export const PATIENT_EDGE_RADIUS_MM=.30;
const routingRevision=new URL(import.meta.url).searchParams.get('rev')||'initial';
const {createPinRoute}=await import(`./curve-routing.mjs?rev=${encodeURIComponent(routingRevision)}&v=2`);
function shiftTriples(arr,delta){if(!arr?.length)return arr;const out=new Float32Array(arr.length);for(let i=0;i<arr.length;i+=3){out[i]=arr[i]+delta[0];out[i+1]=arr[i+1]+delta[1];out[i+2]=arr[i+2]+delta[2];}return out;}
let engine;
export async function generatePlate(input,options={}) {
  const candidate=await buildPlate(input,[],{},options);
  return candidate.result;
}

async function buildPlate({points,miniPillars=[],width,thickness,hole,offset,supportHeight,washerOuter=null,washerHeight=0,boneSupport=null,surface=null,boneSurface=null,surfaceFit=null,tolerance=.02,localReliefMm=0,localReliefSpan=null,spanBendsMm=null,spanVerticalMm=null,spanCenters=null,spanRanges=null,debugGeometry=false,debugLegacyRoute=false,debugHandleRatio=.15},_fitCorrection,scan,{onProgress}={}) {
  const reportProgress=(percent,stage)=>{if(typeof onProgress==='function')onProgress(percent,stage);};
  if(!Array.isArray(points)||points.length<2||points.length>24)throw Error('Escolha entre 2 e 24 pontos na mesma arcada.');
  const valid=(n,a,b)=>Number.isFinite(n)&&n>=a&&n<=b;
  const validationWarnings=[];
  if(spanBendsMm!==null&&(!Array.isArray(spanBendsMm)||spanBendsMm.length!==points.length-1||spanBendsMm.some(n=>!valid(n,-3,3))))throw Error('Confira o ajuste de curva entre os parafusos.');
  if(spanVerticalMm!==null&&(!Array.isArray(spanVerticalMm)||spanVerticalMm.length!==points.length-1||spanVerticalMm.some(n=>!valid(n,-3,3))))throw Error('Confira o ajuste vertical entre os parafusos.');
  if(spanCenters!==null&&(!Array.isArray(spanCenters)||spanCenters.length!==points.length-1||spanCenters.some(n=>!valid(n,.05,.95))))throw Error('Confira o ponto selecionado na estrutura.');
  if(spanRanges!==null&&(!Array.isArray(spanRanges)||spanRanges.length!==points.length-1||spanRanges.some(r=>r!==null&&(!Array.isArray(r)||r.length!==2||!valid(r[0],0,1)||!valid(r[1],0,1)||r[1]-r[0]<.03))))throw Error('Confira os dois pontos selecionados na estrutura.');
  const washerEnabled=Number.isFinite(washerOuter)&&Number.isFinite(washerHeight)&&washerHeight>0;
  if(!valid(width,2,12)||!valid(thickness,.5,6)||!valid(hole,1,8)||!valid(offset,0,8)||!valid(supportHeight,0,12)||(washerEnabled&&(!valid(washerOuter,hole+.4,16)||!valid(washerHeight,.2,4)))||hole>=width)throw Error('Confira as dimensões: o furo, a arruela e a largura precisam ser compatíveis.');
  if(!valid(localReliefMm,0,2.5))throw Error('O alívio estrutural local deve estar entre 0 e 2,5 mm.');
  const boneSupportInput={...DEFAULT_BONE_SUPPORT,...(boneSupport||{}),enabled:Boolean(boneSupport?.enabled)};
  if(typeof boneSupportInput.enabled!=='boolean'||!valid(boneSupportInput.clearanceMm,0,.5)||!valid(boneSupportInput.innerClearanceMm,0,.8)||!valid(boneSupportInput.outerMarginMm,.1,2)||!valid(boneSupportInput.mergeMm,0,.3))throw Error('Confira a folga do apoio cilíndrico ao osso.');
  if(localReliefSpan!==null&&(!Number.isInteger(localReliefSpan)||localReliefSpan<0||localReliefSpan>=points.length-1))throw Error('O trecho do alívio local não é válido.');
  if(!valid(tolerance,.005,.1))throw Error('O desvio de aproximação deve estar entre 0,005 e 0,1 mm.');
  if(!Array.isArray(miniPillars)||miniPillars.length>12||miniPillars.some(p=>!valid(p.height,.5,12)||!valid(p.baseDiameter,3.4,16)||!valid(p.topDiameter,3.4,16)||(!Array.isArray(p.position)&&!valid(p.t,.02,.98))||(Array.isArray(p.position)&&(p.position.length!==3||p.normal?.length!==3||![...p.position,...p.normal].every(Number.isFinite)||!valid(Math.hypot(...p.normal),.999,1.001)))))throw Error('Revise a posição e as medidas dos mini pilares.');
  if(miniPillars.length)validationWarnings.push('As medidas dos mini pilares são provisórias; confira a peça e a compatibilidade antes de fabricar.');
  if(surfaceFit?.enabled&&!surface)throw Error('A referência de superfície do STL não está disponível. Marque uma camada como Gengiva ou Arcada de referência antes de gerar.');
  for(const [index,p] of points.entries()){if(p.position?.length!==3||p.normal?.length!==3||![...p.position,...p.normal].every(Number.isFinite)||p.position.some(v=>Math.abs(v)>10000)||!valid(Math.hypot(...p.normal),.999,1.001)||!['fixation','support'].includes(p.role)|| (p.diameter!==undefined&&!valid(Number(p.diameter),.5,8)))throw Error('Coordenadas, unidade, função ou orientação inválidas.');const connector=p.prostheticConnector;if(connector&&(!valid(connector.height,.5,12)||!valid(connector.baseDiameter,hole+.4,16)||!valid(connector.topDiameter,hole+.4,16)))throw Error('Confira altura e diâmetros do Fixador do mini pilar. Os diâmetros precisam superar o furo.');if(connector?.miniPillar){const contract=validateMiniPillarSpec(connector.miniPillar);if(!contract.valid)validationWarnings.push(`Pino ${index+1}: ${contract.errors[0]}`);for(const warning of contract.warnings)validationWarnings.push(`Pino ${index+1}: ${warning}`);}}
  const anchoredMiniPillars=miniPillars.filter(p=>Array.isArray(p.position));
  const legacyMiniPillars=miniPillars.filter(p=>!Array.isArray(p.position));
  if(anchoredMiniPillars.length){
    const originalCount=points.length;
    const route=interleaveMiniPillars(points,anchoredMiniPillars);
    points=route.points;
    const expand=values=>values===null?null:route.spanSources.map(index=>values[index]);
    spanBendsMm=expand(spanBendsMm);
    spanVerticalMm=expand(spanVerticalMm);
    spanCenters=expand(spanCenters);
    spanRanges=expand(spanRanges);
    if(localReliefSpan!==null)localReliefSpan=route.spanSources.indexOf(localReliefSpan);
    if(points.length!==originalCount+anchoredMiniPillars.length)throw Error('Não foi possível ordenar os mini pilares no percurso.');
  }
  engine??=Module().then(m=>{m.setup();return m;});
  const {Manifold,Mesh}=await engine, owned=[];
  const keep=o=>(owned.push(o),o);
  reportProgress(8,'Preparando percurso e superfícies…');
  try{
    const origin=[0,1,2].map(k=>points.reduce((sum,p)=>sum+p.position[k],0)/points.length);
    const shift=Math.max(...origin.map(Math.abs))>10?origin:[0,0,0];
    const shifted=shift.some(Boolean);
    if(shifted)points=points.map(p=>({...p,position:[p.position[0]-shift[0],p.position[1]-shift[1],p.position[2]-shift[2]]}));
    const normals=points.map(p=>new THREE.Vector3(...p.normal).normalize());
    const negShift=[-shift[0],-shift[1],-shift[2]];
    const surfacePositions=shifted?shiftTriples(surface?.positions,negShift):surface?.positions, surfaceNormals=surface?.normals, surfaceCount=Math.min(Math.floor((surfacePositions?.length||0)/3),Math.floor((surfaceNormals?.length||0)/3)),effectiveOffset=offset;
    // The bar is fitted to the active planning surface (normally gingiva),
    // while the optional screw support is fitted independently to the bone
    // surface when one was imported. This keeps the sleeve anatomically
    // honest without changing the existing bar route.
    const boneTriangles=shifted?shiftTriples(boneSurface?.triangles,negShift):boneSurface?.triangles;
    const boneProjectTriangle=boneTriangles?.length?createSurfaceProjector(boneTriangles):null;
    if(surfaceFit?.enabled&&!surfaceCount)throw Error('A superfície do STL não tem pontos válidos para apoiar a estrutura. Revise a malha selecionada.');
    if(!('project' in scan))scan.project=createSurfaceProjector(shifted?shiftTriples(surface?.triangles,negShift):surface?.triangles);
    const projectTriangle=scan.project;
    function nearestSurface(point,fallback){
      if(projectTriangle)return projectTriangle(point,fallback);
      if(!surfaceCount)return {point:point.clone(),normal:fallback.clone()};
      // Project onto a local weighted tangent plane. Snapping to a single
      // sampled vertex caused lateral jumps and alternating disk orientations.
      const neighbors=[];
      for(let i=0;i<surfaceCount;i++){
        const candidate=new THREE.Vector3(surfacePositions[i*3],surfacePositions[i*3+1],surfacePositions[i*3+2]);
        const distance=candidate.distanceToSquared(point);
        if(neighbors.length<16||distance<neighbors[neighbors.length-1].distance){
          neighbors.push({candidate,distance,index:i});neighbors.sort((a,b)=>a.distance-b.distance);
          if(neighbors.length>16)neighbors.pop();
        }
      }
      const centroid=new THREE.Vector3(),normal=new THREE.Vector3();
      const bandwidth=1;let total=0;
      for(const item of neighbors){
        const weight=Math.exp(-(item.distance-neighbors[0].distance)/bandwidth),i=item.index;
        const n=new THREE.Vector3(surfaceNormals[i*3],surfaceNormals[i*3+1],surfaceNormals[i*3+2]).normalize();
        if(n.dot(fallback)<0)n.negate();
        centroid.addScaledVector(item.candidate,weight);normal.addScaledVector(n,weight);total+=weight;
      }
      centroid.divideScalar(total);normal.normalize();
      if(normal.lengthSq()<.5)normal.copy(fallback);
      return {point:point.clone().addScaledVector(normal,centroid.clone().sub(point).dot(normal)),normal};
    }
    const anchorSurface=points.map((p,i)=>{
      const point=new THREE.Vector3(...p.position);
      const directional=projectTriangle?.alongNormal(point,normals[i],12);
      if(directional)return directional;
      const nearest=nearestSurface(point,normals[i]);
      // Match the existing 12 mm projection search limit: a distant nearest
      // triangle must not silently pull a pin onto another area of the scan.
      if(projectTriangle&&nearest.distance>12)throw Error(`${points[i].role==='miniPillar'?'Mini pilar':'Pino'} ${points[i].id??i+1} fora da área de cobertura do STL. Reposicione na anatomia.`);
      return nearest;
    });
    const anchorNormals=normals;
    const surfaceSeatMarginMm=projectTriangle&&surfaceCount ? (effectiveOffset<.05 ? .045 : .005) : 0;
    const anchorOffsets=anchorSurface.map((anchor,i)=>{
      if(!projectTriangle||!surfaceCount)return effectiveOffset;
      const dot=Math.max(.75,Math.abs(anchor.normal.dot(anchorNormals[i])));
      // Rounded seats extend laterally beyond their nominal anchor. Preserve a
      // small, explicit margin along the insertion axis so tilted seat edges
      // do not dip below the requested scan clearance after tessellation.
      return (effectiveOffset+surfaceSeatMarginMm)/dot;
    });
    const positions=anchorSurface.map((anchor,i)=>anchor.point.clone().addScaledVector(anchorNormals[i],anchorOffsets[i]+thickness/2));
    const surfaceFitAnchors=surfaceCount?anchorSurface.map((anchor,i)=>({
      position:anchor.point.toArray().map((value,j)=>value+shift[j]),
      normal:anchorNormals[i].toArray(),
      projectionOffsetMm:anchorOffsets[i],
      role:points[i].role
    })):[];
    for(let i=1;i<positions.length;i++)if(positions[i].distanceTo(positions[i-1])<.25)throw Error('Pontos consecutivos próximos demais. Reposicione ou remova um deles.');
    const routePoints=surfaceCount?anchorSurface.map(a=>a.point):positions;
    const baseCurve=surfaceCount&&!debugLegacyRoute?createPinRoute(routePoints,debugHandleRatio):new THREE.CatmullRomCurve3(routePoints,false,'centripetal');
    const bends=routePoints.slice(1).map((point,i)=>{
      const chord=point.clone().sub(routePoints[i]),normal=anchorNormals[i].clone().add(anchorNormals[i+1]).normalize();
      const amount=THREE.MathUtils.clamp(spanBendsMm?.[i]??0,-chord.length()*.35,chord.length()*.35);
      return new THREE.Vector3().crossVectors(normal,chord).normalize().multiplyScalar(-amount);
    });
    function influence(u,i){const range=spanRanges?.[i];if(range){if(u<=range[0]||u>=range[1])return 0;const center=(range[0]+range[1])/2;const x=u<=center?(u-range[0])/(center-range[0]):(range[1]-u)/(range[1]-center);return THREE.MathUtils.smootherstep(x,0,1);}const center=spanCenters?.[i]??.5;const x=u<=center?u/center:(1-u)/(1-center);return THREE.MathUtils.smootherstep(x,0,1);}
    function baseRoutePoint(t){
      const s=t*bends.length,i=Math.min(bends.length-1,Math.floor(s)),u=s-i;
      // Zero displacement and zero derivative at both fixing points.
      return baseCurve.getPoint(t).addScaledVector(bends[i],influence(u,i));
    }
    const spanOffsets=bends.map((_,i)=>{
      const archAngle=anchorNormals[i].angleTo(anchorNormals[i+1]);
      const archWeight=THREE.MathUtils.smoothstep(archAngle,.15,.65);
      if(!surfaceCount||archWeight<=0)return null;
      const steps=20;
      const spanLen=routePoints[i].distanceTo(routePoints[i+1]);
      const reach=Math.max(14,width*3,spanLen*.6);
      const maxPull=Math.max(8,spanLen*.55);
      const deltas=[];
      for(let s=0;s<=steps;s++){
        if(s===0||s===steps){deltas.push(new THREE.Vector3());continue;}
        const u=s/steps,t=(i+u)/bends.length;
        const p0=baseRoutePoint(t);
        const n0=anchorNormals[i].clone().lerp(anchorNormals[i+1],u).normalize();
        let sp=projectTriangle?projectTriangle.alongNormal(p0,n0,reach):nearestSurface(p0,n0);
        if(!sp&&projectTriangle)sp=projectTriangle(p0,n0);
        const d=sp&&sp.point.distanceTo(p0)<=maxPull?sp.point.clone().sub(p0):new THREE.Vector3();
        deltas.push(d);
      }
      let smoothed=deltas.map(v=>v.clone());
      for(let pass=0;pass<3;pass++){
        smoothed=smoothed.map((v,idx)=>{
          if(idx===0||idx===steps)return new THREE.Vector3();
          return smoothed[idx-1].clone().multiplyScalar(.25)
            .addScaledVector(v,.5)
            .addScaledVector(smoothed[idx+1],.25);
        });
      }
      const taperDist=Math.min(3.2,spanLen*.35);
      for(let s=1;s<steps;s++){
        const edgeDist=Math.min(s/steps,1-s/steps)*spanLen;
        smoothed[s].multiplyScalar(THREE.MathUtils.smootherstep(edgeDist,0,taperDist)*archWeight);
      }
      const offsetCurve=new THREE.CatmullRomCurve3(smoothed,false,'centripetal');
      const boundaryRamp=Math.min(.24,taperDist/Math.max(spanLen,.25));
      return {getPoint(u){const edge=Math.min(u,1-u),blend=THREE.MathUtils.smootherstep(edge,0,boundaryRamp);return offsetCurve.getPoint(u).multiplyScalar(blend);}};
    });
    function routePoint(t){
      const base=baseRoutePoint(t);
      if(!surfaceCount)return base;
      const s=t*bends.length,i=Math.min(bends.length-1,Math.floor(s)),u=s-i;
      const offsetVec=spanOffsets[i]?.getPoint(u);
      return offsetVec?base.add(offsetVec):base;
    }
    for(let i=1;i<normals.length;i++)if(normals[i].dot(normals[i-1])<-.5)throw Error(`Inclinações opostas entre os pontos ${i} e ${i+1}. Ajuste a orientação dos pontos consecutivos.`);
    const radiusMax=Math.max(width*.65,hole/2,washerEnabled?washerOuter/2:0);
    // The washer has a small conical countersink at the upper bore mouth.  It
    // gives the screw head a predictable seating land while preserving a
    // cylindrical through-hole below it.  The dimensions are derived from the
    // selected washer/hole pair and are intentionally conservative: they are
    // an aid to planning, not a manufacturer-specific fit guarantee.
    const washerChamfer=washerEnabled?(()=>{
      const radial=Math.max(0,Math.min(.65,washerHeight*.75,(washerOuter-hole)/2-.18));
      return radial>.05?{radial,depth:Math.min(.32,Math.max(.12,washerHeight*.45))}:null;
    })():null;
    const circularSegments=Math.max(48,Math.ceil(Math.PI/Math.acos(1-tolerance/radiusMax)));
    const anchorRadius=surfaceCount?width/2+.15:width*.65;
    function roundedProfile(radius,height,rim=Math.min(PATIENT_EDGE_RADIUS_MM,height*.24,(radius-hole/2)*.48)) {
      const profile=[[0,-height/2]];
      for(const side of [-1,1]){
        for(let j=0;j<=6;j++){
          const angle=(side===-1?-6+j:j)*Math.PI/12;
          profile.push([radius-rim+rim*Math.cos(angle),side*(height/2-rim)+rim*Math.sin(angle)]);
        }
      }
      profile.push([0,height/2]);
      return profile;
    }
    // All fixation seats use one concentric footprint.  Previously the bar
    // radius (≈42% of its width) was blended into each washer independently;
    // that made every pin produce a different asymmetric shoulder.  The
    // washer radius is now the canonical connector radius, while support
    // posts without a washer keep the ordinary bar footprint.
    const seatBaseRadius=washerEnabled
      ? Math.max(hole/2+.5,washerOuter/2)
      : (surfaceCount?Math.min(anchorRadius,Math.max(hole/2+.5,width*.42)):anchorRadius);
    function seatProfile(support,baseRadius=seatBaseRadius,cupFootRadius=0) {
      const height=thickness+support;
      if(!washerEnabled){
        if(!cupFootRadius||cupFootRadius<=baseRadius)return roundedProfile(baseRadius,height);
        const rim=Math.min(PATIENT_EDGE_RADIUS_MM,height*.24,(baseRadius-hole/2)*.48),topRim=Math.min(PATIENT_EDGE_RADIUS_MM,height*.18,(cupFootRadius-hole/2)*.48);
        const profile=[[0,-height/2],[baseRadius-rim,-height/2]];
        for(let j=0;j<=6;j++){const a=(-6+j)*Math.PI/12;profile.push([baseRadius-rim+rim*Math.cos(a),-(height/2-rim)+rim*Math.sin(a)]);}
        const start=-(height/2-rim),end=height/2-topRim;
        for(let j=1;j<=16;j++){const t=j/16;profile.push([THREE.MathUtils.lerp(baseRadius,cupFootRadius,THREE.MathUtils.smootherstep(t,0,1)),THREE.MathUtils.lerp(start,end,t)]);}
        for(let j=1;j<=6;j++){const a=j*Math.PI/12;profile.push([cupFootRadius-topRim+topRim*Math.cos(a),end+topRim*Math.sin(a)]);}
        profile.push([0,height/2]);return profile;
      }
      const radius=Math.max(washerOuter/2,cupFootRadius), rise=washerHeight-Math.min(.6,washerHeight*.75);
      const rim=Math.min(PATIENT_EDGE_RADIUS_MM,washerHeight*.24,(radius-hole/2)*.48);
      const base=roundedProfile(baseRadius,height).slice(0,8);
      if(surfaceCount&&support===0){
        const innerR=Math.min(baseRadius-rim,hole/2+.10);
        const liftRim=Math.min(height*.28,.35);
        base.length=0;
        base.push([0,-height/2]);
        base.push([innerR,-height/2]);
        for(let j=1;j<=5;j++){
          const t=j/5;
          base.push([THREE.MathUtils.lerp(innerR,baseRadius,t),-height/2+liftRim*t]);
        }
        base.push([baseRadius,0]);
      }
      const top=height/2+rise;
      const blend=Math.min(height*.45,Math.max(.32,Math.abs(radius-baseRadius)));
      const start=height/2-blend;
      const end=top-rim;
      for(let j=0;j<=12;j++){
        const t=j/12;
        const weight=THREE.MathUtils.smootherstep(t,0,1);
        base.push([THREE.MathUtils.lerp(baseRadius,radius,weight),THREE.MathUtils.lerp(start,end,t)]);
      }
      for(let j=1;j<=6;j++){
        const angle=j*Math.PI/12;
        base.push([radius-rim+rim*Math.cos(angle),end+rim*Math.sin(angle)]);
      }
      base.push([0,top]);
      return base;
    }
    function sectionAxes(normal) {
      const q=new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,0,1),normal);
      return [new THREE.Vector3(1,0,0).applyQuaternion(q),new THREE.Vector3(0,1,0).applyQuaternion(q)];
    }
    // Every pin seat stays flush against the gum at effectiveOffset; local contours
    // are sculpted on the underside rather than lifting the pin off the ridge.
    const seatLifts=positions.map(()=>0);
    function correctionAt(){return 0;}
    const normalCurve=new THREE.CatmullRomCurve3(anchorNormals,false,'centripetal');
    function normalAt(t){return normalCurve.getPoint(THREE.MathUtils.clamp(t,0,1)).normalize();}
    const samples=[0];let sampledDeviation=0;
    function subdivide(a,b,depth=0){const pa=routePoint(a),pb=routePoint(b),line=new THREE.Line3(pa,pb);let error=0;for(const f of [.25,.5,.75]){const p=routePoint(a+(b-a)*f);error=Math.max(error,p.distanceTo(line.closestPointToPoint(p,true,new THREE.Vector3())));}
      if(error>tolerance||pa.distanceTo(pb)>(projectTriangle?.5:2)||normalAt(a).angleTo(normalAt(b))>THREE.MathUtils.degToRad(4)){
        if(depth>=16||samples.length>1600)throw Error('Curva muito complexa para esta resolução. Simplifique o percurso.');
        const m=(a+b)/2;subdivide(a,m,depth+1);subdivide(m,b,depth+1);
      }else{sampledDeviation=Math.max(sampledDeviation,error);samples.push(b);}
    }
    for(let i=0;i<points.length-1;i++){
      const range=spanRanges?.[i];
      const stops=range?[0,range[0],(range[0]+range[1])/2,range[1],1]:[0,1];
      for(let j=1;j<stops.length;j++)if(stops[j]>stops[j-1])subdivide((i+stops[j-1])/(points.length-1),(i+stops[j])/(points.length-1));
    }
    function revolvedProfile(pos,normal,profile) {
      const q=new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,0,1),normal);
      const matrix=new THREE.Matrix4().compose(pos,q,new THREE.Vector3(1,1,1));
      return keep(keep(Manifold.revolve([profile],circularSegments)).transform(matrix.elements));
    }
    function boneSupportSleeve(axisOrigin,anchor,normal,topCenter,dimensions,clearance,projector) {
      if(!projector)return null;
      const [u,v]=sectionAxes(normal),segments=Math.max(64,Math.min(128,circularSegments));
      const reach=Math.max(8,width*2,dimensions.outerRadius*3);
      const anchorAxial=anchor.clone().sub(axisOrigin).dot(normal);
      const topAxial=topCenter.clone().sub(axisOrigin).dot(normal);
      const probeBase=axisOrigin.clone().addScaledVector(normal,anchorAxial);
      const rInner=dimensions.innerRadius,rOuter=dimensions.outerRadius,wall=rOuter-rInner;
      if(wall<.12)return null;
      const baseRefZ=anchorAxial+clearance;
      // Prevent cliff-edge spikes when the screw sits near a thin cortical ridge.
      const maxDropMm=Math.min(1.8,rOuter*.95);
      const minAllowedZ=baseRefZ-maxDropMm;
      const maxAllowedZ=topAxial-.15;
      if(maxAllowedZ<=minAllowedZ-.05)return null;
      const sampleAxial=(radius,radial)=>{
        const probe=probeBase.clone().addScaledVector(radial,radius);
        const hit=projector.alongNormal(probe,normal,reach)||projector(probe,normal);
        if(!hit?.point)return null;
        const localNormal=(hit.normal?.clone()||normal.clone()).normalize();
        if(localNormal.dot(normal)<0)localNormal.negate();
        const slopeBoost=clearance/Math.max(.45,localNormal.dot(normal));
        const safeClearance=Math.min(clearance*2.2,slopeBoost);
        return hit.point.clone().sub(axisOrigin).dot(normal)+safeClearance;
      };
      const rawZ=new Array(segments);
      for(let k=0;k<segments;k++){
        const theta=2*Math.PI*k/segments,radial=u.clone().multiplyScalar(Math.cos(theta)).addScaledVector(v,Math.sin(theta));
        const zIn=sampleAxial(rInner,radial);
        if(zIn===null)return null;
        const zMid=sampleAxial((rInner+rOuter)/2,radial);
        const zOut=sampleAxial(rOuter,radial);
        // Take the conservative highest bone contact across the wall thickness
        // so the sleeve never penetrates the bone, and clamp cliff drops.
        const candidates=[zIn];
        if(zMid!==null)candidates.push(zMid);
        if(zOut!==null)candidates.push(zOut);
        const clamped=Math.max(minAllowedZ,...candidates);
        rawZ[k]=Math.min(maxAllowedZ,clamped);
      }
      // Conservative circular smoothing: lifts narrow V-notches/spikes upward
      // without ever pushing the sleeve downward into the bone.
      let zProfile=[...rawZ];
      for(let pass=0;pass<4;pass++){
        const next=new Array(segments);
        for(let k=0;k<segments;k++){
          const prev=zProfile[(k-1+segments)%segments],curr=zProfile[k],after=zProfile[(k+1)%segments];
          next[k]=Math.min(maxAllowedZ,Math.max(rawZ[k],prev*.25+curr*.5+after*.25));
        }
        zProfile=next;
      }
      // Enforce maximum circumferential slope (~38 deg) by raising the lower
      // neighbor: mathematically prevents sharp spikes or thin teeth.
      const arcStep=(2*Math.PI*rOuter)/segments,maxStepDz=arcStep*.78;
      for(let pass=0;pass<segments;pass++){
        let changed=false;
        for(let k=0;k<segments;k++){
          const nextIdx=(k+1)%segments;
          if(zProfile[k]<zProfile[nextIdx]-maxStepDz){zProfile[k]=Math.min(maxAllowedZ,zProfile[nextIdx]-maxStepDz);changed=true;}
          if(zProfile[nextIdx]<zProfile[k]-maxStepDz){zProfile[nextIdx]=Math.min(maxAllowedZ,zProfile[k]-maxStepDz);changed=true;}
        }
        if(!changed)break;
      }
      const minHeight=Math.min(...zProfile.map(z=>topAxial-z));
      if(minHeight<.12)return null;
      const fillet=Math.min(PATIENT_EDGE_RADIUS_MM,wall*.42,minHeight*.38);
      // 8-ring closed loop per angle: rounded U-profile on the bottom rim
      // (no 90 deg sharp edges) rising coaxially to the bar merge plane.
      const ringSpecs=fillet>=.05?[
        [rOuter,z=>z+fillet],
        [rOuter-fillet*.29,z=>z+fillet*.29],
        [rOuter-fillet,z=>z],
        [rInner+fillet,z=>z],
        [rInner+fillet*.29,z=>z+fillet*.29],
        [rInner,z=>z+fillet],
        [rInner,()=>topAxial],
        [rOuter,()=>topAxial]
      ]:[
        [rOuter,z=>z],
        [rInner,z=>z],
        [rInner,()=>topAxial],
        [rOuter,()=>topAxial]
      ];
      const rings=ringSpecs.length;
      const verts=new Float32Array(segments*rings*3);
      let minAxial=Infinity;
      for(let k=0;k<segments;k++){
        const theta=2*Math.PI*k/segments,cos=Math.cos(theta),sin=Math.sin(theta),zBase=zProfile[k];
        if(zBase<minAxial)minAxial=zBase;
        for(let r=0;r<rings;r++){
          const [rad,zFn]=ringSpecs[r],z=zFn(zBase);
          const idx=(r*segments+k)*3;
          verts[idx]=axisOrigin.x+u.x*(cos*rad)+v.x*(sin*rad)+normal.x*z;
          verts[idx+1]=axisOrigin.y+u.y*(cos*rad)+v.y*(sin*rad)+normal.y*z;
          verts[idx+2]=axisOrigin.z+u.z*(cos*rad)+v.z*(sin*rad)+normal.z*z;
        }
      }
      const tris=[];
      for(let k=0;k<segments;k++){
        const kn=(k+1)%segments;
        for(let r=0;r<rings;r++){
          const rn=(r+1)%rings;
          const a=r*segments+k,b=r*segments+kn,c=rn*segments+kn,d=rn*segments+k;
          tris.push(a,c,b,a,d,c);
        }
      }
      let solid=keep(new Manifold(new Mesh({numProp:3,vertProperties:verts,triVerts:new Uint32Array(tris)})));
      if(solid.status()==='NoError'&&!solid.isEmpty()&&solid.volume()<0){
        const flipped=new Uint32Array(tris.length);
        for(let i=0;i<tris.length;i+=3){flipped[i]=tris[i];flipped[i+1]=tris[i+2];flipped[i+2]=tris[i+1];}
        solid=keep(new Manifold(new Mesh({numProp:3,vertProperties:verts,triVerts:flipped})));
      }
      return solid.status()==='NoError'&&!solid.isEmpty()&&solid.volume()>0?{solid,minAxial,maxRadius:rOuter}:null;
    }
    function roundedCupProfile(baseDiameter,topDiameter,height,{innerDiameter=null,wallThickness=null}={}) {
      const rb=baseDiameter/2,rt=topDiameter/2;
      const requestedWall=Number.isFinite(Number(wallThickness))&&Number(wallThickness)>0?Number(wallThickness):null;
      const requestedInner=Number.isFinite(Number(innerDiameter))&&Number(innerDiameter)>0?Number(innerDiameter)/2:null;
      const outerR=requestedInner&&requestedWall?Math.max(rb,requestedInner+requestedWall):rb;
      const outerTopR=requestedInner&&requestedWall?Math.max(rt,requestedInner+requestedWall):rt;
      const wall=requestedWall?Math.min(requestedWall,outerTopR*.45,outerR*.45):Math.min(.8,outerTopR*.32,outerR*.32);
      const floor=Math.min(.8,height*.28);
      const rim=Math.min(.28,height*.12,(outerTopR-wall)*.32),bottomRound=Math.min(.3,height*.12,outerR*.25);
      const innerBottom=requestedInner?Math.max(.12,Math.min(requestedInner,outerR-.25)):Math.max(.12,outerR-wall);
      const innerTop=requestedInner?Math.max(.12,Math.min(requestedInner,outerTopR-.25)):Math.max(.12,outerTopR-wall);
      const innerRound=Math.min(.24,(height-floor)*.16,innerBottom*.35);
      const profile=[[0,0],[outerR-bottomRound,0]];
      const arc=(cr,cz,r,start,end,steps=6)=>{for(let j=1;j<=steps;j++){const a=start+(end-start)*j/steps;profile.push([cr+r*Math.cos(a),cz+r*Math.sin(a)]);}};
      arc(outerR-bottomRound,bottomRound,bottomRound,-Math.PI/2,0);
      profile.push([outerTopR,height-rim]);arc(outerTopR-rim,height-rim,rim,0,Math.PI/2);
      profile.push([innerTop+rim,height]);arc(innerTop+rim,height-rim,rim,Math.PI/2,Math.PI);
      profile.push([innerBottom,floor+innerRound]);
      arc(innerBottom-innerRound,floor+innerRound,innerRound,0,-Math.PI/2);
      profile.push([0,floor]);
      return profile;
    }
    function roundedBore(pos,normal,bottom,top,lip,blind=false,chamfer=null) {
      const radius=hole/2, mouth=radius+lip;
      const profile=[[0,bottom-4],[mouth,bottom-4]];
      for(let j=0;j<=8;j++){
        const angle=j*Math.PI/16;
        profile.push([mouth-lip*Math.sin(angle),bottom+lip*(1-Math.cos(angle))]);
      }
      const hasChamfer=Boolean(chamfer?.radial>0&&chamfer?.depth>0&&!blind);
      if(hasChamfer){
        const start=Math.max(bottom+lip,top-chamfer.depth);
        profile.push([radius,start],[radius+chamfer.radial,top],[radius+chamfer.radial,top+4],[0,top+4]);
      }else{
        for(let j=8;j>=0;j--){
          const angle=j*Math.PI/16;
          profile.push([mouth-lip*Math.sin(angle),top-lip*(1-Math.cos(angle))]);
        }
        if(blind)profile.push([0,top]);
        else profile.push([mouth,top+4],[0,top+4]);
      }
      return revolvedProfile(pos,normal,profile);
    }
    function roundedSection(pos,normal,radius,height) {
      const q=new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,0,1),normal);
      const matrix=new THREE.Matrix4().compose(pos,q,new THREE.Vector3(radius,radius,height/2));
      return keep(keep(Manifold.sphere(1,circularSegments)).transform(matrix.elements));
    }
    const disks=[];
    const reliefSegments=Math.min(20,Math.max(14,Math.floor(circularSegments/3)));
    function roundedRelief(pos,normal,radius,height) {
      const q=new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,0,1),normal);
      const matrix=new THREE.Matrix4().compose(pos,q,new THREE.Vector3(1,1,1));
      const rim=Math.min(.20,height*.20,radius*.25);
      return keep(keep(Manifold.revolve([roundedProfile(radius,height,rim)],reliefSegments)).transform(matrix.elements));
    }
    const rawFrames=samples.map(t=>{
      const normal=normalAt(t);
      if(normal.length()<.9)throw Error('Orientações opostas entre pontos. Ajuste a inclinação.');
      const rawPoint=routePoint(t);
      const tangent=routePoint(Math.min(1,t+.0001)).sub(routePoint(Math.max(0,t-.0001))).normalize();
      if(!surfaceCount)return {t,rawPoint,tangent,normal,elev:0,arcMm:0};
      const reach=Math.max(12,width*2);
      const sp=projectTriangle?(projectTriangle.alongNormal(rawPoint,normal,reach)??projectTriangle(rawPoint,normal)):nearestSurface(rawPoint,normal);
      return {t,rawPoint,tangent,normal,spPoint:sp?.point,elev:sp?sp.point.clone().sub(rawPoint).dot(normal):0,arcMm:0};
    });
    for(let i=1;i<rawFrames.length;i++)rawFrames[i].arcMm=rawFrames[i-1].arcMm+rawFrames[i].rawPoint.distanceTo(rawFrames[i-1].rawPoint);
    const seatStations=rawFrames.filter(f=>Math.abs(f.t*(points.length-1)-Math.round(f.t*(points.length-1)))<1e-8);
    const frames=rawFrames.map(f=>{
      if(!surfaceCount){
        const segment=f.t*(points.length-1),i=Math.min(points.length-2,Math.floor(segment));
        const from=seatStations[i].arcMm,to=seatStations[i+1].arcMm;
        const distFromPin=Math.min(Math.abs(f.arcMm-from),Math.abs(to-f.arcMm));
        const washerR=washerEnabled?washerOuter/2:seatBaseRadius;
        const startBlend=Math.min(washerR*.90,(to-from)*.28);
        const endBlend=Math.max(startBlend+.4,Math.min((to-from)*.46,washerR+2.0));
        const verticalBlend=THREE.MathUtils.smootherstep(distFromPin,washerR*2,endBlend+3);
        return {...f,smoothElev:0,pinBlend:1,verticalBlend};
      }
      let sum=0,weightSum=0;
      if(!projectTriangle){
        let mean=0,total=0;
        for(const sample of rawFrames){
          const distance=Math.abs(sample.arcMm-f.arcMm);
          if(distance>18)continue;
          const w=Math.exp(-distance*distance/84.5);
          mean+=sample.spPoint.clone().sub(f.rawPoint).dot(f.normal)*w;total+=w;
        }
        mean/=total||1;
        for(const sample of rawFrames){
          const distance=Math.abs(sample.arcMm-f.arcMm);
          if(distance>18)continue;
          const depth=sample.spPoint.clone().sub(f.rawPoint).dot(f.normal);
          const w=Math.exp(-distance*distance/84.5)*(depth>mean?.15:1);
          sum+=depth*w;weightSum+=w;
        }
        const segment=f.t*(points.length-1),blend=Math.min(1,Math.abs(segment-Math.round(segment))*3.5);
        return {...f,smoothElev:THREE.MathUtils.lerp(f.elev,sum/(weightSum||1),blend)};
      }
      for(let j=0;j<rawFrames.length;j++){
        const distMm=Math.abs(rawFrames[j].arcMm-f.arcMm);
        if(distMm>=10||!rawFrames[j].spPoint)continue;
        const w=(1-(distMm/10)**2)**2*Math.exp(-(distMm*distMm)/24);
        const step=(rawFrames[Math.min(rawFrames.length-1,j+1)].arcMm-rawFrames[Math.max(0,j-1)].arcMm)/2;
        sum+=rawFrames[j].elev*w*step;weightSum+=w*step;
      }
      const baseline=sum/(weightSum||1);
      const segPos=f.t*(points.length-1);
      const i=Math.min(points.length-2,Math.floor(segPos)), uSpan=segPos-i;
      const frameOffset=THREE.MathUtils.lerp(anchorOffsets[i],anchorOffsets[i+1],uSpan);
      const from=seatStations[i].arcMm,to=seatStations[i+1].arcMm;
      const distFromPin=Math.min(Math.abs(f.arcMm-from),Math.abs(to-f.arcMm));
      const washerR=washerEnabled?washerOuter/2:seatBaseRadius;
      const startBlend=Math.min(washerR*.90,(to-from)*.28);
      const endBlend=Math.max(startBlend+.4,Math.min((to-from)*.46,washerR+2.0));
      const pinBlend=THREE.MathUtils.smootherstep(distFromPin,startBlend,endBlend);
      // Keep a full washer-sized safety zone untouched while fading vertical
      // adjustments smoothly across the span so short spans never form a sharp bump.
      const spanLen=Math.max(1e-3,to-from);
      const vStart=Math.min(washerR*1.15,spanLen*.22);
      const vEnd=Math.max(vStart+1.2,Math.min(spanLen*.48,washerR*2.0+2.5));
      const verticalBlend=THREE.MathUtils.smootherstep(distFromPin,vStart,vEnd);
      return {...f,offset:frameOffset,pinBlend,verticalBlend,smoothElev:baseline*pinBlend};
    });
    for(const frame of frames){
      const s=frame.t*(points.length-1),i=Math.min(points.length-2,Math.floor(s)),u=s-i;
      // Vertical edits belong only to the selected interior of a span.  Fade
      // them through the same washer blend used by the anatomical baseline so
      // each fixing seat remains unchanged and no step is introduced beside
      // an arruela when the user bends a segment.
      const lift=(spanVerticalMm?.[i]??0)*influence(u,i)*(frame.verticalBlend??frame.pinBlend??1);
      if(surfaceCount)frame.verticalLift=lift;
      else frame.rawPoint.addScaledVector(frame.normal,lift);
    }
    const minTopWall=Math.max(.55,thickness*.42);
    const clearSeatRadius=hole*.5+.08;
    const clearSeatSq=clearSeatRadius*clearSeatRadius;
    const nearBore=(pt)=>{
      for(let i=0;i<anchorSurface.length;i++){
        if(points[i].role==='miniPillar')continue;
        const d=pt.clone().sub(anchorSurface[i].point);
        const axial=d.dot(anchorNormals[i]);
        if(d.lengthSq()-axial*axial<clearSeatSq)return true;
      }
      return false;
    };
    const washerZoneR=(washerEnabled?washerOuter/2:seatBaseRadius)+.15;
    const washerZoneSq=washerZoneR*washerZoneR;
    const nearWasher=(pt)=>{
      for(let i=0;i<anchorSurface.length;i++){
        if(points[i].role!=='fixation')continue;
        const d=pt.clone().sub(anchorSurface[i].point);
        const axial=d.dot(anchorNormals[i]);
        if(d.lengthSq()-axial*axial<washerZoneSq)return true;
      }
      return false;
    };
    const frameSideAxis=frame=>{
      const L=new THREE.Vector3().crossVectors(frame.normal,frame.tangent);
      if(L.lengthSq()<1e-6){
        const ref=Math.abs(frame.normal.x)<.9?new THREE.Vector3(1,0,0):new THREE.Vector3(0,1,0);
        L.crossVectors(frame.normal,ref);
      }
      return L.normalize();
    };
    const rawTopRaise=frames.map(()=>0);
    function localReliefAt(t){
      if(!localReliefMm)return 0;
      if(localReliefSpan===null)return localReliefMm;
      const segment=t*(points.length-1);
      const distance=Math.abs(segment-(localReliefSpan+.5));
      return localReliefMm*(1-THREE.MathUtils.smootherstep(distance,0,.85));
    }
    if(surfaceCount){
      const reach=Math.max(10,width*2);
      frames.forEach((frame,idx)=>{
        const fOff=frame.offset??effectiveOffset;
        const barBottomElev=frame.smoothElev+fOff;
        const defaultCap=barBottomElev+thickness-minTopWall;
        if(nearBore(frame.rawPoint)||nearWasher(frame.rawPoint))return;
        const query=frame.rawPoint.clone().addScaledVector(frame.normal,barBottomElev);
        const hit=projectTriangle?(projectTriangle.alongNormal(query,frame.normal,reach)??projectTriangle(query,frame.normal)):nearestSurface(query,frame.normal);
        if(!hit)return;
        const hitElev=hit.point.clone().sub(frame.rawPoint).dot(frame.normal);
        const needed=hitElev+fOff+(hitElev>=frame.smoothElev-.05?localReliefAt(frame.t):0);
        if(needed>defaultCap)rawTopRaise[idx]=Math.min(.45,needed-defaultCap);
      });
    }
    const smoothTopRaise=frames.map((frame,idx)=>{
      if(!surfaceCount)return 0;
      let sum=0,weightSum=0;
      for(let k=-4;k<=4;k++){
        const j=Math.max(0,Math.min(rawTopRaise.length-1,idx+k)),w=Math.exp(-(k*k)/6);
        sum+=rawTopRaise[j]*w;weightSum+=w;
      }
      return Math.max(rawTopRaise[idx],sum/weightSum)*(frame.pinBlend??1);
    });
    const bodies=[];
    let maxForwardCorrectionMm=0;
    const stageAudits=debugGeometry?[]:null;
    function recordStage(name,solid){
      if(!stageAudits)return;
      try{
        const mesh=solid.getMesh(),v=new Float32Array(mesh.numVert*3);
        for(let i=0;i<mesh.numVert;i++)v.set(mesh.vertProperties.slice(i*mesh.numProp,i*mesh.numProp+3),i*3);
        const indices=repairQuantizedDegenerateFaces(v,new Uint32Array(mesh.triVerts));
        const audit=auditMesh(v,indices);
        for(const key of ['pointMm','shortPointMm'])if(audit.sharpEdges[key])audit.sharpEdges[key]=audit.sharpEdges[key].map((value,i)=>value+shift[i]);
        stageAudits.push({name,sharpEdges:audit.sharpEdges,repairedTriangles:(mesh.triVerts.length-indices.length)/3});
      }catch(error){stageAudits.push({name,error:String(error?.message||error)});}
    }
    const buildContouredRibbon=()=>{
      const halfW=width/2;
      const latFracs=[-.92,-.80,-.68,-.56,-.44,-.32,-.20,-.10,0,.10,.20,.32,.44,.56,.68,.80,.92];
      const latN=latFracs.length;
      const capAngles=[Math.PI*.42,Math.PI*.30,Math.PI*.19,Math.PI*.09];
      // The ribbon ends at the pin stations; rounded end caps join it to the
      // terminal seats without a sharp planar burr.
      const ringSpecs=frames.map((frame,i)=>({
        frame,
        rawPoint:frame.rawPoint,
        scaleW:1,
        scaleT:1,
        arcShift:0,
        isCap:false,
        topRaise:smoothTopRaise[i]
      }));
      const R=ringSpecs.length;
      const arcPos=ringSpecs.map(spec=>spec.frame.arcMm+spec.arcShift);
      const reach=Math.max(10,width*2);
      const minLocalRoof=Math.max(.26,thickness*.18);
      const rawNeeds=ringSpecs.map(spec=>{
        const L=frameSideAxis(spec.frame);
        const fOff=Math.max(spec.frame.offset??effectiveOffset,surfaceSeatMarginMm);
        const baseElev=spec.frame.smoothElev+fOff;
        const maxBottom=baseElev+(thickness+(spec.topRaise||0))*spec.scaleT-minLocalRoof*spec.scaleT;
        return latFracs.map(f=>{
          const probe=spec.rawPoint.clone().addScaledVector(L,f*halfW*spec.scaleW);
          const query=probe.clone().addScaledVector(spec.frame.normal,baseElev);
          const hit=projectTriangle?(projectTriangle.alongNormal(query,spec.frame.normal,reach)??projectTriangle(query,spec.frame.normal)):nearestSurface(query,spec.frame.normal);
          if(!hit)return null;
          const hitElev=hit.point.clone().sub(spec.rawPoint).dot(spec.frame.normal);
          const seatZone=nearWasher(probe)||nearBore(probe);
          const relief=!seatZone&&hitElev>=spec.frame.smoothElev-.05?localReliefAt(spec.frame.t):0;
          let needed=hitElev+fOff+relief;
          if(projectTriangle&&!seatZone){
            const candidatePt=probe.clone().addScaledVector(spec.frame.normal,needed);
            const nearHit=projectTriangle(candidatePt,spec.frame.normal);
            if(nearHit&&nearHit.distance<.45){
              const cosA=nearHit.normal.dot(spec.frame.normal);
              if(cosA>=.45){
                const signed=candidatePt.clone().sub(nearHit.point).dot(nearHit.normal);
                const minGuard=Math.min(fOff,.03);
                if(signed<minGuard){
                  const extraLift=Math.min(1.5,(minGuard-signed)/cosA);
                  needed+=extraLift;
                }
              }
            }
          }
          // Keep the connection to fixed screw seats; elsewhere let the
          // section rise over tall anatomy rather than cutting into it.
          return seatZone?Math.min(needed,maxBottom):needed;
        });
      });
      // Rounded rolling-ball envelope keeps concave cavities smooth and prevents
      // any sharp edge ("quina") along anatomical ridges.
      const ballR=Math.min(.75,halfW*.35);
      const env=ringSpecs.map((spec,r)=>{
        const fOff=spec.frame.offset??effectiveOffset;
        const floor=spec.frame.smoothElev+fOff;
        const sw=halfW*spec.scaleW;
        return latFracs.map((f,c)=>{
          let val=floor;
          const uCoord=f*sw;
          const sCoord=arcPos[r];
          for(let rj=r;rj>=0&&sCoord-arcPos[rj]<ballR;rj--){
            const ds=arcPos[rj]-sCoord,swj=halfW*ringSpecs[rj].scaleW;
            for(let cj=0;cj<latN;cj++){
              const rawVal=rawNeeds[rj][cj];if(rawVal===null)continue;
              const dl=latFracs[cj]*swj-uCoord,dSq=ds*ds+dl*dl;
              if(dSq>=ballR*ballR)continue;
              const ballTop=rawVal-(ballR-Math.sqrt(ballR*ballR-dSq));
              if(ballTop>val)val=ballTop;
            }
          }
          for(let rj=r+1;rj<R&&arcPos[rj]-sCoord<ballR;rj++){
            const ds=arcPos[rj]-sCoord,swj=halfW*ringSpecs[rj].scaleW;
            for(let cj=0;cj<latN;cj++){
              const rawVal=rawNeeds[rj][cj];if(rawVal===null)continue;
              const dl=latFracs[cj]*swj-uCoord,dSq=ds*ds+dl*dl;
              if(dSq>=ballR*ballR)continue;
              const ballTop=rawVal-(ballR-Math.sqrt(ballR*ballR-dSq));
              if(ballTop>val)val=ballTop;
            }
          }
          return val;
        });
      });
      const botSmooth=env.map((row,r)=>row.map((val,c)=>{
        let sum=0,wSum=0;
        for(let dr=-1;dr<=1;dr++){
          const rr=Math.max(0,Math.min(R-1,r+dr));
          for(let dc=-1;dc<=1;dc++){
            const cc=Math.max(0,Math.min(latN-1,c+dc));
            const w=(dr===0?2:1)*(dc===0?2:1);
            sum+=env[rr][cc]*w;wSum+=w;
          }
        }
          return Math.max(val,sum/wSum,rawNeeds[r][c]??-Infinity);
      }));
      const topSmooth=ringSpecs.map((spec,r)=>{
        const fOff=spec.frame.offset??effectiveOffset;
        const baseTop=spec.frame.smoothElev+fOff+(thickness+(spec.topRaise||0))*spec.scaleT;
        return botSmooth[r].map(b=>Math.max(baseTop,b+minLocalRoof*spec.scaleT));
      });
      const sampleRow=(row,u)=>{
        const clamped=Math.max(latFracs[0],Math.min(latFracs[latN-1],u));
        for(let c=1;c<latN;c++){
          if(clamped<=latFracs[c]||c===latN-1){
            const x0=latFracs[c-1],x1=latFracs[c],h=x1-x0,t=(clamped-x0)/h;
            const slopeAt=i=>{
              if(i===0)return (row[1]-row[0])/(latFracs[1]-latFracs[0]);
              if(i===latN-1)return (row[i]-row[i-1])/(latFracs[i]-latFracs[i-1]);
              const h0=latFracs[i]-latFracs[i-1],h1=latFracs[i+1]-latFracs[i];
              const d0=(row[i]-row[i-1])/h0,d1=(row[i+1]-row[i])/h1;
              if(d0*d1<=0)return 0;
              const w0=2*h1+h0,w1=h1+2*h0;
              return (w0+w1)/(w0/d0+w1/d1);
            };
            const m0=slopeAt(c-1),m1=slopeAt(c),t2=t*t,t3=t2*t;
            return (2*t3-3*t2+1)*row[c-1]+(t3-2*t2+t)*h*m0+(-2*t3+3*t2)*row[c]+(t3-t2)*h*m1;
          }
        }
        return row[0];
      };
      const enforceSurfaceClearance=(vertex,N,required)=>{
        if(!projectTriangle||nearWasher(vertex))return 0;
        let lifted=0;
        const hit=projectTriangle.alongNormal(vertex,N,reach);
        if(hit){
          const clearance=vertex.clone().sub(hit.point).dot(N);
          if(clearance<required){
            const delta=required-clearance;
            vertex.addScaledVector(N,delta);
            lifted+=delta;
          }
        }
        const near=projectTriangle(vertex,N);
        const minGuard=Math.min(required,.03);
        if(near&&near.distance<.45){
          const signed=vertex.clone().sub(near.point).dot(near.normal);
          if(signed<minGuard){
            const push=minGuard-signed;
            const cosA=near.normal.dot(N);
            if(cosA>=.45){
              const delta=Math.min(1.5,push/cosA);
              vertex.addScaledVector(N,delta);
              lifted+=delta;
            }else if(cosA>-.2){
              vertex.addScaledVector(near.normal,Math.min(1.2,push));
              lifted+=Math.max(0,push*cosA);
            }
          }
        }
        return lifted;
      };
      // Keep the oval section dense enough that its triangulation cannot show
      // visible corners on the patient-facing surface.
      const ringSegs=96;
      const rings=ringSpecs.map((spec,r)=>{
        const L=frameSideAxis(spec.frame), N=spec.frame.normal;
        const w=halfW*spec.scaleW;
        const required=Math.max(spec.frame.offset??effectiveOffset,surfaceSeatMarginMm);
        const pts=[];
        const bottomLifts=new Float32Array(ringSegs);
        for(let k=0;k<ringSegs;k++){
          const theta=2*Math.PI*k/ringSegs;
          const u=Math.cos(theta), s=Math.sin(theta);
          const verticalLift=spec.frame.verticalLift??0;
          const b=sampleRow(botSmooth[r],u)+verticalLift*spec.scaleT;
          const topPeak=sampleRow(topSmooth[r],u)+verticalLift*spec.scaleT;
          // Oval section: the lateral wall is one C1-continuous profile,
          // instead of two line segments meeting at a crease.  The bottom
          // and top remain tied to the anatomical envelope while the side
          // naturally rounds into both faces.
          const halfHeight=Math.max(.01,(topPeak-b)/2);
          const y=b+halfHeight*(s+1);
          const x=u*w*Math.sqrt(Math.max(0,1-s*s));
          const vertex=spec.rawPoint.clone().addScaledVector(L,x).addScaledVector(N,y);
          // The lateral axis can shift a vertex over a different scan triangle
          // from the one sampled at the ring centre. Reproject the actual
          // vertex so a steep change of slope cannot pierce the anatomy.
          bottomLifts[k]=enforceSurfaceClearance(vertex,N,required);
          pts.push(vertex);
        }
        // Preserve minimum local roof thickness when a bottom vertex was lifted.
        for(let k=1;k<ringSegs/2;k++){
          const mirrorK=ringSegs-k;
          const lift=bottomLifts[mirrorK];
          if(lift>1e-4){
            const curThickness=pts[k].clone().sub(pts[mirrorK]).dot(N);
            const minSpan=minLocalRoof*spec.scaleT;
            if(curThickness<minSpan)pts[k].addScaledVector(N,minSpan-curThickness);
          }
        }
        return pts;
      });
      // Prevent self-intersection on extreme tight inner turns by clamping forward step.
      for(let r=1;r<R;r++){
        const tang=ringSpecs[r].frame.tangent;
        const N=ringSpecs[r].frame.normal;
        const required=Math.max(ringSpecs[r].frame.offset??effectiveOffset,surfaceSeatMarginMm);
        for(let k=0;k<ringSegs;k++){
          const delta=rings[r][k].clone().sub(rings[r-1][k]);
          const forward=delta.dot(tang);
          if(forward<0.005){
            const correction=0.005-forward;
            maxForwardCorrectionMm=Math.max(maxForwardCorrectionMm,correction);
            rings[r][k].addScaledVector(tang,correction);
            enforceSurfaceClearance(rings[r][k],N,required);
          }
        }
      }
      const totalVerts=R*ringSegs+2;
      const vertProperties=new Float32Array(totalVerts*3);
      for(let r=0;r<R;r++){
        for(let k=0;k<ringSegs;k++){
          const vIdx=(r*ringSegs+k)*3, p=rings[r][k];
          vertProperties[vIdx]=p.x;vertProperties[vIdx+1]=p.y;vertProperties[vIdx+2]=p.z;
        }
      }
      const startCenter=new THREE.Vector3(),endCenter=new THREE.Vector3();
      for(let k=0;k<ringSegs;k++){startCenter.add(rings[0][k]);endCenter.add(rings[R-1][k]);}
      startCenter.divideScalar(ringSegs);endCenter.divideScalar(ringSegs);
      const c0Idx=R*ringSegs, c1Idx=c0Idx+1;
      vertProperties[c0Idx*3]=startCenter.x;vertProperties[c0Idx*3+1]=startCenter.y;vertProperties[c0Idx*3+2]=startCenter.z;
      vertProperties[c1Idx*3]=endCenter.x;vertProperties[c1Idx*3+1]=endCenter.y;vertProperties[c1Idx*3+2]=endCenter.z;
      const triList=[];
      for(let r=0;r<R-1;r++){
        for(let k=0;k<ringSegs;k++){
          const kNext=(k+1)%ringSegs;
          const a=r*ringSegs+k, b=r*ringSegs+kNext;
          const c=(r+1)*ringSegs+kNext, d=(r+1)*ringSegs+k;
          triList.push(a,b,c,a,c,d);
        }
      }
      for(let k=0;k<ringSegs;k++){
        const kNext=(k+1)%ringSegs;
        triList.push(c0Idx,kNext,k);
        triList.push(c1Idx,(R-1)*ringSegs+k,(R-1)*ringSegs+kNext);
      }
      const mesh=new Mesh({numProp:3,vertProperties,triVerts:new Uint32Array(triList)});
      let solid=keep(new Manifold(mesh));
      if(solid.status()!=='NoError'||solid.isEmpty())return null;

      const endCap=(frame,topRaise=0)=>{
        const tangent=frame.tangent.clone().normalize();
        const side=frameSideAxis(frame),normal=frame.normal.clone().normalize();
        const q=new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(tangent,side,normal));
        const floor=frame.smoothElev+(frame.offset??effectiveOffset);
        const center=frame.rawPoint.clone().addScaledVector(normal,floor+(thickness+topRaise)/2);
        const scale=new THREE.Vector3(Math.max(.55,halfW*.78),Math.max(.55,halfW),Math.max(.28,(thickness+topRaise)/2));
        const projectedExtent=Math.hypot(
          scale.x*tangent.dot(new THREE.Vector3(0,1,0)),
          scale.y*side.dot(new THREE.Vector3(0,1,0)),
          scale.z*normal.dot(new THREE.Vector3(0,1,0))
        );
        if(Math.abs(normal.y)>.65)center.addScaledVector(normal,Math.max(0,(projectedExtent-scale.z*Math.abs(normal.y))/Math.abs(normal.y)));
        return keep(keep(Manifold.sphere(1,circularSegments)).transform(new THREE.Matrix4().compose(center,q,scale).elements));
      };
      solid=keep(Manifold.union([solid,endCap(frames[0],smoothTopRaise[0]),endCap(frames[frames.length-1],smoothTopRaise[smoothTopRaise.length-1])]));

      if(solid.status()!=='NoError'||solid.isEmpty())return null;
      return solid;
    };
    reportProgress(28,'Construindo barra contínua…');
    let ribbonBuilt=false, ribbonFailure=null;
    if(surfaceCount){
      try{
        const ribbon=buildContouredRibbon();
        if(ribbon){recordStage('barra',ribbon);bodies.push(ribbon);ribbonBuilt=true;}
        else ribbonFailure='A construção da superfície adaptada não produziu uma malha válida.';
      }catch(error){ribbonFailure=String(error?.message||error);}
    }
    // A generic hull does not preserve the intended anatomical fit. Never
    // silently substitute it when a reference scan is present.
    if(surfaceCount&&!ribbonBuilt)throw Error('Não foi possível gerar a estrutura adaptada ao STL. '+(ribbonFailure||'Revise o percurso e os pinos.'));
    if(!ribbonBuilt){
      frames.forEach((frame,idx)=>{
        const effectiveThickness=thickness+smoothTopRaise[idx];
        const barBottomElev=frame.smoothElev+effectiveOffset;
        const center=surfaceCount?frame.rawPoint.clone().addScaledVector(frame.normal,barBottomElev+effectiveThickness/2):frame.rawPoint;
        disks.push(roundedSection(center,frame.normal,width/2,effectiveThickness));
      });
      for(let i=1;i<disks.length;i++)bodies.push(keep(Manifold.hull([disks[i-1],disks[i]])));
    }
    const cutters=[];
    const screwSeats=[];
    const miniPillarSeats=[];
    const boneSupportSeats=[];
    positions.forEach((pos,i)=>{
      const h=points[i].role==='support'?supportHeight:0;
      const normal=anchorNormals[i];
      const connector=points[i].prostheticConnector;
      const isMiniPillar=points[i].role==='miniPillar';
      const explicitPillarLift=isMiniPillar&&Number.isFinite(Number(points[i].liftMm))?Math.max(0,Math.min(4,Number(points[i].liftMm))):0;
      pos=pos.clone().addScaledVector(normal,seatLifts[i]+explicitPillarLift);
      let seat=revolvedProfile(pos.clone().addScaledVector(normal,h/2),normal,seatProfile(h,seatBaseRadius,connector?connector.baseDiameter/2+.25:0));
      recordStage(`assento ${i+1} antes do alívio`,seat);
      if(!surfaceCount&&h===0&&washerEnabled&&disks.length){
        const station=seatStations[i].arcMm;
        const transitionEnd=Math.max(anchorRadius,washerOuter/2)+.5;
        for(const direction of [-1,1]){
          const neighbor=seatStations[i+direction];
          if(!neighbor)continue;
          const span=Math.abs(neighbor.arcMm-station);
          const reach=Math.min(transitionEnd,span*.36);
          if(reach<width/2)continue;
          let section=-1,bestDistance=Infinity;
          for(let j=0;j<frames.length;j++){
            const distance=(frames[j].arcMm-station)*direction;
            if(distance<=0||distance>span*.42)continue;
            if(Math.abs(distance-reach)<bestDistance){
              bestDistance=Math.abs(distance-reach);
              section=j;
            }
          }
          if(section>=0)bodies.push(keep(Manifold.hull([seat,disks[section]])));
        }
      }
      const washerEmbed=washerEnabled?Math.min(.6,washerHeight*.75):0;
      let top=thickness/2+h+(washerEnabled?washerHeight-washerEmbed:0);
      let boreTop=top;
      if(connector){
        const embedDepth=.8,collarBottom=top-embedDepth,collarTop=top+connector.height,collarHeight=collarTop-collarBottom;
        const cupFloor=Math.min(.8,collarHeight*.28);
        boreTop=collarBottom+cupFloor*.55;
        const centerOffset=collarBottom+collarHeight/2;
        const profile=roundedCupProfile(connector.baseDiameter,connector.topDiameter,collarHeight).map(([r,z])=>[r,z-collarHeight/2]);
        bodies.push(revolvedProfile(pos.clone().addScaledVector(normal,centerOffset),normal,profile));
        top=collarTop;
      }
      if(!isMiniPillar&&!surfaceCount&&washerEnabled&&h===0){
        const collar=washerOuter/2+.08, outer=collar+.45;
        const cutCeiling=top+Math.max(1.2,thickness*.9);
        cutters.push(revolvedProfile(pos,normal,[
          [0,top+.003],
          [collar,top+.003],
          [outer,cutCeiling],
          [0,cutCeiling]
        ]));
      }
      // Sculpt local underside of the seat flush to steep slopes or tooth cusps
      // before uniting with the bar ribbon so pins never float, intersect, or detach.
      if(surfaceCount&&h===0){
        const pinOff=anchorOffsets[i];
        const base=anchorSurface[i].point,[u,v]=sectionAxes(normal);
        const cutR=Math.max(anchorRadius,washerEnabled?washerOuter/2:0)+.35;
        const gridN=25, step=(cutR*2)/(gridN-1), cutterReach=Math.max(10,width*2);
        const seatCeiling=isMiniPillar
          ?pinOff+thickness+3.5
          :pinOff+thickness+(washerEnabled?washerHeight-washerEmbed:0)-Math.max(.20,thickness*.14);
        let maxNeed=-Infinity;
        const rawGrid=Array.from({length:gridN},(_,iy)=>Array.from({length:gridN},(_,ix)=>{
          const gx=-cutR+ix*step, gy=-cutR+iy*step;
          const probe=base.clone().addScaledVector(u,gx).addScaledVector(v,gy);
          const hit=projectTriangle?(projectTriangle.alongNormal(probe,normal,cutterReach)??projectTriangle(probe,normal)):nearestSurface(probe,normal);
          if(!hit)return pinOff-1;
          const axial=hit.point.clone().sub(probe).dot(normal)+pinOff+(isMiniPillar?.04:0);
          const clamped=Math.min(axial,seatCeiling);
          if(clamped>maxNeed)maxNeed=clamped;
          return clamped;
        }));
        if(maxNeed>pinOff-.03){
          const ballR=.38;
          const envGrid=Array.from({length:gridN},(_,iy)=>Array.from({length:gridN},(_,ix)=>{
            let best=pinOff-1;
            const y0=-cutR+iy*step, x0=-cutR+ix*step;
            for(let jy=Math.max(0,iy-2);jy<=Math.min(gridN-1,iy+2);jy++){
              const dy=(-cutR+jy*step)-y0;
              for(let jx=Math.max(0,ix-2);jx<=Math.min(gridN-1,ix+2);jx++){
                const dx=(-cutR+jx*step)-x0, dSq=dx*dx+dy*dy;
                if(dSq>=ballR*ballR)continue;
                const val=rawGrid[jy][jx]-(ballR-Math.sqrt(ballR*ballR-dSq));
                if(val>best)best=val;
              }
            }
            return best;
          }));
          const floorH=pinOff-4;
          const cVerts=new Float32Array(gridN*gridN*2*3);
          const putV=(idx,gx,gy,gz)=>{
            const wp=base.clone().addScaledVector(u,gx).addScaledVector(v,gy).addScaledVector(normal,gz);
            cVerts[idx*3]=wp.x;cVerts[idx*3+1]=wp.y;cVerts[idx*3+2]=wp.z;
          };
          for(let iy=0;iy<gridN;iy++)for(let ix=0;ix<gridN;ix++){
            const gx=-cutR+ix*step, gy=-cutR+iy*step;
            const flatIdx=iy*gridN+ix;
            putV(flatIdx,gx,gy,envGrid[iy][ix]);
            putV(gridN*gridN+flatIdx,gx,gy,floorH);
          }
          const cTris=[], botOff=gridN*gridN;
          for(let iy=0;iy<gridN-1;iy++)for(let ix=0;ix<gridN-1;ix++){
            const t0=iy*gridN+ix,t1=t0+1,t2=t0+gridN,t3=t2+1;
            cTris.push(t0,t1,t3,t0,t3,t2);
            const b0=botOff+t0,b1=botOff+t1,b2=botOff+t2,b3=botOff+t3;
            cTris.push(b0,b3,b1,b0,b2,b3);
          }
          const pushQuad=(a0,a1,b0,b1)=>{cTris.push(a0,b0,b1,a0,b1,a1);};
          for(let ix=0;ix<gridN-1;ix++){
            pushQuad(ix,ix+1,botOff+ix,botOff+ix+1);
            const rTop=(gridN-1)*gridN+ix;
            pushQuad(rTop+1,rTop,botOff+rTop+1,botOff+rTop);
          }
          for(let iy=0;iy<gridN-1;iy++){
            const l=iy*gridN, r=l+gridN-1;
            pushQuad(l+gridN,l,botOff+l+gridN,botOff+l);
            pushQuad(r,r+gridN,botOff+r,botOff+r+gridN);
          }
          const cutSolid=keep(new Manifold(new Mesh({numProp:3,vertProperties:cVerts,triVerts:new Uint32Array(cTris)})));
          if(cutSolid.status()==='NoError'&&!cutSolid.isEmpty()){
            const trimmed=keep(seat.subtract(cutSolid));
            if(trimmed.status()==='NoError'&&!trimmed.isEmpty()){
              const parts=trimmed.decompose();parts.forEach(keep);
              seat=parts.reduce((best,cur)=>cur.volume()>best.volume()?cur:best,parts[0]);
            }
          }
        }
      }
      recordStage(`assento ${i+1} depois do alívio`,seat);
      bodies.push(seat);
      const seatCenter=pos.clone().addScaledVector(normal,top);
      if(isMiniPillar){
        // The bar carries a coaxial hollow receiving cup ("panelinha") sized
        // for the prefabricated mini-pillar, aligned cleanly with the seat
        // axis. On steep ascending ramps (like posterior mandible), sample
        // the gingiva around the outer cup perimeter so the cup rim rises
        // clear of the mucosa while its sculpted pedestal stays seated on the bar.
        const pillar=points[i];
        const requestedCupH=Number(pillar.cupHeightMm);
        const cupHeight=Number.isFinite(requestedCupH)&&requestedCupH>=.4?Math.min(6,requestedCupH):Math.min(1.5,Math.max(.85,pillar.height*.32));
        const embed=Math.min(.45,thickness*.30);
        const cupOpts=(Number.isFinite(Number(pillar.cupInnerDiameterMm))&&Number.isFinite(Number(pillar.cupWallThicknessMm)))
          ?{innerDiameter:Number(pillar.cupInnerDiameterMm),wallThickness:Number(pillar.cupWallThicknessMm)}
          :{};
        const outerR=cupOpts.innerDiameter&&cupOpts.wallThickness
          ?Math.max(pillar.baseDiameter/2,cupOpts.innerDiameter/2+cupOpts.wallThickness)
          :pillar.baseDiameter/2;
        let rampLift=0;
        if(surfaceCount&&projectTriangle){
          const [uAx,vAx]=sectionAxes(normal);
          const pinOff=Math.max(anchorOffsets[i],surfaceSeatMarginMm);
          const cupBottomNominal=seatCenter.clone().addScaledVector(normal,-embed);
          const reachRim=Math.max(10,width*2);
          for(let a=0;a<24;a++){
            const ang=(2*Math.PI*a)/24;
            for(const rFrac of [.65,.90,1.06]){
              const probe=cupBottomNominal.clone().addScaledVector(uAx,Math.cos(ang)*outerR*rFrac).addScaledVector(vAx,Math.sin(ang)*outerR*rFrac);
              const hit=projectTriangle.alongNormal(probe,normal,reachRim)??projectTriangle(probe,normal);
              if(hit){
                const clearance=probe.clone().sub(hit.point).dot(normal);
                if(clearance<pinOff+.08){
                  rampLift=Math.max(rampLift,Math.min(3.5,(pinOff+.08)-clearance));
                }
              }
              const near=projectTriangle(probe,normal);
              if(near&&near.distance<1.5){
                const signed=probe.clone().sub(near.point).dot(near.normal);
                const cosA=near.normal.dot(normal);
                if(signed<pinOff+.06&&cosA>.35){
                  rampLift=Math.max(rampLift,Math.min(3.5,(pinOff+.06-signed)/cosA));
                }
              }
            }
          }
        }
        const liftedSeatCenter=seatCenter.clone().addScaledVector(normal,rampLift);
        const cupProfile=roundedCupProfile(pillar.baseDiameter,pillar.topDiameter,cupHeight+embed,cupOpts).map(([r,z])=>[r,z-(cupHeight+embed)/2]);
        const cupBottom=liftedSeatCenter.clone().addScaledVector(normal,-embed);
        const cupSolid=revolvedProfile(cupBottom.clone().addScaledVector(normal,(cupHeight+embed)/2),normal,cupProfile);
        bodies.push(cupSolid);
        if(rampLift>.05){
          // Pedestal connecting the lifted cup cleanly down into the bar seat
          // without extending below the gingival floor.
          const pedBottom=seatCenter.clone().addScaledVector(normal,-Math.min(.3,thickness*.25));
          const pedTop=cupBottom.clone().addScaledVector(normal,.25);
          const pedH=Math.max(.3,pedTop.clone().sub(pedBottom).dot(normal));
          const pedR=Math.min(seatBaseRadius,outerR*.78);
          const pedCenter=pedBottom.clone().addScaledVector(normal,pedH/2);
          let ped=revolvedProfile(pedCenter,normal,roundedProfile(pedR,pedH,Math.min(.22,pedH*.25)));
          if(surfaceCount&&projectTriangle){
            // Trim pedestal bottom against gingiva too so it never crosses mucosa
            const base=anchorSurface[i].point,[uAx,vAx]=sectionAxes(normal);
            const pinOff=Math.max(anchorOffsets[i],surfaceSeatMarginMm);
            const cutR=pedR+.35,gridN=17,step=(cutR*2)/(gridN-1),reachRim=Math.max(10,width*2);
            const cVerts=new Float32Array(gridN*gridN*2*3);
            const floorH=pinOff-4;
            const putV=(idx,gx,gy,gz)=>{const wp=base.clone().addScaledVector(uAx,gx).addScaledVector(vAx,gy).addScaledVector(normal,gz);cVerts[idx*3]=wp.x;cVerts[idx*3+1]=wp.y;cVerts[idx*3+2]=wp.z;};
            for(let iy=0;iy<gridN;iy++)for(let ix=0;ix<gridN;ix++){
              const gx=-cutR+ix*step,gy=-cutR+iy*step,probe=base.clone().addScaledVector(uAx,gx).addScaledVector(vAx,gy);
              const hit=projectTriangle.alongNormal(probe,normal,reachRim);
              const gz=hit?hit.point.clone().sub(probe).dot(normal)+pinOff+.03:pinOff-1;
              const flat=iy*gridN+ix;
              putV(flat,gx,gy,gz);putV(gridN*gridN+flat,gx,gy,floorH);
            }
            const cTris=[],botOff=gridN*gridN;
            for(let iy=0;iy<gridN-1;iy++)for(let ix=0;ix<gridN-1;ix++){
              const t0=iy*gridN+ix,t1=t0+1,t2=t0+gridN,t3=t2+1;
              cTris.push(t0,t1,t3,t0,t3,t2);
              const b0=botOff+t0,b1=botOff+t1,b2=botOff+t2,b3=botOff+t3;
              cTris.push(b0,b3,b1,b0,b2,b3);
            }
            const pushQ=(a0,a1,b0,b1)=>{cTris.push(a0,b0,b1,a0,b1,a1);};
            for(let ix=0;ix<gridN-1;ix++){pushQ(ix,ix+1,botOff+ix,botOff+ix+1);const rt=(gridN-1)*gridN+ix;pushQ(rt+1,rt,botOff+rt+1,botOff+rt);}
            for(let iy=0;iy<gridN-1;iy++){const l=iy*gridN,r=l+gridN-1;pushQ(l+gridN,l,botOff+l+gridN,botOff+l);pushQ(r,r+gridN,botOff+r,botOff+r+gridN);}
            const cutS=keep(new Manifold(new Mesh({numProp:3,vertProperties:cVerts,triVerts:new Uint32Array(cTris)})));
            if(cutS.status()==='NoError'&&!cutS.isEmpty()){
              const trimmed=keep(ped.subtract(cutS));
              if(trimmed.status()==='NoError'&&!trimmed.isEmpty()){const ps=trimmed.decompose();ps.forEach(keep);ped=ps.reduce((b,c)=>c.volume()>b.volume()?c:b,ps[0]);}
            }
          }
          bodies.push(ped);
        }
        const cupFloor=Math.min(.8,(cupHeight+embed)*.28);
        const seatInsideCup=cupBottom.clone().addScaledVector(normal,cupFloor);
        const cupTop=liftedSeatCenter.clone().addScaledVector(normal,cupHeight);
        miniPillarSeats.push({id:pillar.id,position:seatInsideCup.toArray().map((value,j)=>value+shift[j]),cupTopPosition:cupTop.toArray().map((value,j)=>value+shift[j]),anchorPosition:anchorSurface[i].point.toArray().map((value,j)=>value+shift[j]),normal:normal.toArray()});
      }else{
        let supportMeta=null;
        if(boneSupportInput.enabled&&surfaceCount&&points[i].role==='fixation'){
          const screwDiameter=Number.isFinite(Number(points[i].diameter))?Number(points[i].diameter):hole;
          const dimensions=deriveBoneSupportDimensions({screwDiameter,hole,clearanceMm:boneSupportInput.clearanceMm,innerClearanceMm:boneSupportInput.innerClearanceMm,outerMarginMm:boneSupportInput.outerMarginMm});
          const boneHit=boneProjectTriangle?.alongNormal(anchorSurface[i].point,normal,Math.max(12,anchorOffsets[i]+thickness+8))||boneProjectTriangle?.(anchorSurface[i].point,normal);
          const supportProjector=boneHit?boneProjectTriangle:projectTriangle;
          const supportHit=boneHit||supportProjector?.alongNormal(anchorSurface[i].point,normal,Math.max(12,anchorOffsets[i]+thickness+8))||supportProjector?.(anchorSurface[i].point,normal);
          const supportAnchor=supportHit?.point||anchorSurface[i].point;
          const barBottom=pos.clone().addScaledVector(normal,-thickness/2);
          const supportNormal=(supportHit?.normal?.clone()||normal.clone()).normalize();
          if(supportNormal.dot(normal)<0)supportNormal.negate();
          const basePoint=supportAnchor.clone().addScaledVector(supportNormal,boneSupportInput.clearanceMm);
          const sleeveHeight=Math.max(0,barBottom.clone().sub(basePoint).dot(normal)+boneSupportInput.mergeMm);
          const topCenter=barBottom.clone().addScaledVector(normal,boneSupportInput.mergeMm);
          const sleeveResult=boneSupportSleeve(pos,supportAnchor,normal,topCenter,dimensions,boneSupportInput.clearanceMm,supportProjector);
          if(sleeveResult){
            bodies.push(sleeveResult.solid);
            const centerBaseAxial=basePoint.clone().sub(pos).dot(normal);
            const lowestSleeveAxial=Math.min(centerBaseAxial,sleeveResult.minAxial);
            const boreBottom=lowestSleeveAxial-.01;
            // The gingiva exemption must remain strictly coaxial with the screw
            // axis and enclose the full sloped bone-fitted skirt down to its
            // lowest radial vertex, plus the local washer/seat shoulder.
            // Bone collision checks are never exempted.
            const connectorRadius=connector?Math.max(0,Number(connector.baseDiameter)/2):0;
            const supportRadiusMm=Math.max(sleeveResult.maxRadius+.15,dimensions.outerRadius+.15,anchorRadius+.12,washerEnabled?washerOuter/2+.12:0,connectorRadius+.35);
            const exemptBase=pos.clone().addScaledVector(normal,lowestSleeveAxial-.18);
            const supportTop=pos.clone().addScaledVector(normal,Math.max(-thickness/2+boneSupportInput.mergeMm,thickness/2+washerHeight+.35,top+.35));
            supportMeta={enabled:true,heightMm:sleeveHeight,clearanceMm:boneSupportInput.clearanceMm,innerDiameterMm:dimensions.innerDiameter,outerDiameterMm:dimensions.outerDiameter,outerRadiusMm:supportRadiusMm,basePosition:exemptBase.toArray().map((value,j)=>value+shift[j]),topPosition:supportTop.toArray().map((value,j)=>value+shift[j]),axis:normal.toArray(),surfaceSource:boneProjectTriangle?'bone STL':'active reference surface',baseFit:boneProjectTriangle?'radial local sampling of the bone topography':'radial local sampling of the active surface',sampleCount:Math.max(64,Math.min(128,circularSegments)),method:'projeção normal com base adaptada à topografia local'};
            // An imported bone mesh only grants the gingiva-contact exception
            // when the sleeve actually found a corresponding bone hit. If the
            // local bone surface has no coverage, keep the conservative active
            // surface classification and do not exempt that sleeve.
            if(!boneHit){supportMeta.surfaceSource='active reference surface';supportMeta.baseFit='radial local sampling of the active surface';}
            boneSupportSeats.push({pinIndex:i+1,...supportMeta});
            // Extend the same concentric bore through the sleeve. The lower
            // end is kept above the sampled surface by the explicit clearance.
            points[i].__boneSupportBoreBottom=boreBottom;
          }
        }
        // This plane belongs to the structure. Screw preview dimensions never
        // participate in the fit against the scan.
        screwSeats.push({position:seatCenter.toArray().map((value,j)=>value+shift[j]),normal:normal.toArray(),boneSupport:supportMeta});
        const lip=Math.min(.24,thickness*.24,(Math.min(anchorRadius,washerEnabled?washerOuter/2:anchorRadius)-hole/2)*.48);
        cutters.push(roundedBore(pos,normal,points[i].__boneSupportBoreBottom??-thickness/2,boreTop,lip,Boolean(connector),washerChamfer));
        delete points[i].__boneSupportBoreBottom;
      }
    });
    for(const pillar of legacyMiniPillars){
      let index=0;
      while(index<frames.length-2&&frames[index+1].t<pillar.t)index++;
      const before=frames[index],after=frames[index+1],fraction=THREE.MathUtils.clamp((pillar.t-before.t)/(after.t-before.t||1),0,1);
      const normal=before.normal.clone().lerp(after.normal,fraction).normalize();
      const rawPoint=before.rawPoint.clone().lerp(after.rawPoint,fraction);
      const raise=THREE.MathUtils.lerp(smoothTopRaise[index],smoothTopRaise[index+1],fraction);
      const elevation=THREE.MathUtils.lerp(before.smoothElev,after.smoothElev,fraction);
      const top=rawPoint.addScaledVector(normal,surfaceCount?elevation+effectiveOffset+thickness+raise:(thickness+raise)/2);
      // Legacy route entries use the same exposed-head convention as newly
      // placed pillars: only a short receiving cup is generated, never the
      // long implant/body below the gingiva.
      const cupHeight=Math.min(1.1,Math.max(.65,pillar.height*.28)),embed=Math.min(.45,thickness*.3),height=cupHeight+embed;
      const profile=roundedCupProfile(pillar.baseDiameter,pillar.topDiameter,height).map(([r,z])=>[r,z-height/2]);
      const bottom=top.clone().addScaledVector(normal,-embed);
      bodies.push(revolvedProfile(bottom.clone().addScaledVector(normal,height/2),normal,profile));
      miniPillarSeats.push({id:pillar.id,t:pillar.t,position:top.toArray().map((value,j)=>value+shift[j]),normal:normal.toArray()});
    }
    reportProgress(66,'Unindo sólidos e recortando furos…');
    const combined=keep(Manifold.union(bodies));
    recordStage('união antes dos furos',combined);
    const result=keep(combined.subtract(keep(Manifold.union(cutters))));
    if(result.status()!=='NoError'||result.isEmpty())throw Error('Não foi possível construir uma malha válida.');
    const components=result.decompose();components.forEach(keep);
    const solidComponents=components.filter(c=>c.volume()>=1e-3);
    if(solidComponents.length!==1){
      const preBore=combined.decompose();preBore.forEach(keep);
      const preBoreSolids=preBore.filter(c=>c.volume()>=1e-3);
      const splitByBores=preBoreSolids.length===1&&solidComponents.length>1;
      const ranked=solidComponents.map(c=>({solid:c,volume:c.volume(),box:c.boundingBox()})).sort((a,b)=>b.volume-a.volume);
      const detached=ranked[1]||ranked[0];
      const localCenter=[0,1,2].map(k=>(detached.box.min[k]+detached.box.max[k])/2);
      const focusPoint=localCenter.map((v,k)=>v+shift[k]);
      const pointLabel=(p,idx)=>p.role==='miniPillar'?`Mini pilar ${p.id??idx+1}`:(p.label||(p.number!==undefined?`Parafuso ${p.number}`:`Pino ${idx+1}`));
      let nearestLabel=null,nearestDistanceMm=Infinity,nearestRole=null;
      points.forEach((p,idx)=>{
        const d=Math.hypot(p.position[0]-localCenter[0],p.position[1]-localCenter[1],p.position[2]-localCenter[2]);
        if(d<nearestDistanceMm){nearestDistanceMm=d;nearestLabel=pointLabel(p,idx);nearestRole=p.role;}
      });
      const cause=splitByBores
        ?'a subtração dos furos partiu a barra'
        :'um componente ou trecho ficou solto antes dos furos';
      const where=nearestLabel?` próximo a ${nearestLabel} (${nearestDistanceMm.toFixed(1)} mm)`:'';
      const err=Error(`A estrutura ficou desconectada em ${solidComponents.length} partes (${cause}${where}). Volumes: ${ranked.map(r=>r.volume.toFixed(2)).join(', ')} mm³.`);
      err.diagnostics={
        kind:'disconnected',
        partCount:solidComponents.length,
        splitByBores,
        focusPoint,
        nearestLabel,
        nearestRole,
        nearestDistanceMm:Number(nearestDistanceMm.toFixed(2)),
        volumesMm3:ranked.map(r=>Number(r.volume.toFixed(2)))
      };
      throw err;
    }
    const mainSolid=shifted?keep(solidComponents[0].translate(shift)):solidComponents[0];
    const mesh=mainSolid.getMesh(), vertices=new Float32Array(mesh.numVert*3);
    for(let i=0;i<mesh.numVert;i++)vertices.set(mesh.vertProperties.slice(i*mesh.numProp,i*mesh.numProp+3),i*3);
    const indices=repairQuantizedDegenerateFaces(vertices,new Uint32Array(mesh.triVerts));
    reportProgress(78,'Auditando integridade da malha…');
    const audit=auditMesh(vertices,indices);
    // A sharp-edge result is never silently accepted.  Short triangulation
    // facets are retained as mesh diagnostics, but only true long corner
    // discontinuities block the patient-facing preview/export path.
    audit.edgeSafety={
      requiredRadiusMm:PATIENT_EDGE_RADIUS_MM,
      status:audit.sharpEdges.count?'blocked':'pass',
      sharpEdgesDetected:audit.sharpEdges.count,
      shortFacetDiagnostics:audit.sharpEdges.shortCount,
      policy:'arestas externas arredondadas; a base óssea mantém a topografia amostrada'
    };
    // A bone-fitted sleeve is allowed to pass through the external gingiva;
    // its own base is constrained to the bone STL with the declared clearance.
    // Keep this exemption local to each sleeve so the rest of the bar remains
    // subject to the gingiva contact check.
    const gingivaContactExemptions=boneSupportSeats.filter(seat=>seat.surfaceSource==='bone STL'&&Array.isArray(seat.basePosition)&&Array.isArray(seat.topPosition)&&Number.isFinite(seat.outerRadiusMm)).map(seat=>({basePosition:seat.basePosition,topPosition:seat.topPosition,outerRadiusMm:seat.outerRadiusMm,endToleranceMm:.12,pinIndex:seat.pinIndex}));
    const rawCrossings=projectTriangle?.crossingPoints(shifted?shiftTriples(vertices,negShift):vertices,indices)??[];
    const crossings=rawCrossings.map(point=>point.map((value,i)=>value+shift[i]))
      .filter(point=>!pointInExemptRegion(point,gingivaContactExemptions));
    const surfaceCrossingPoints=[];
    for(const pt of crossings){
      if(surfaceCrossingPoints.length>=80)break;
      if(surfaceCrossingPoints.every(existing=>Math.hypot(pt[0]-existing[0],pt[1]-existing[1],pt[2]-existing[2])>=.45))surfaceCrossingPoints.push(pt);
    }
    const surfaceCrossingPoint=surfaceCrossingPoints[0]??null;
    const curveSamples=samples.map(t=>({t,point:routePoint(t).toArray().map((value,i)=>value+shift[i])}));
    return {crossingCount:crossings.length,
      result:{vertices,indices,volume:mainSolid.volume(),triangles:indices.length/3,components:solidComponents.length,audit,surfaceCrossingPoint,surfaceCrossingPoints,screwSeats,miniPillarSeats,boneSupportSeats,gingivaContactExemptions,curveSamples,validationWarnings,
      surfaceFit:{enabled:Boolean(surfaceCount),source:surfaceFit?.source||'STL reference surface',method:surfaceCount?'nearest-triangle projection with local normal alignment':'not-available',anchors:surfaceFitAnchors,clinicallyValidated:false},
      construction:{method:ribbonBuilt?'contoured-ribbon':'section-hulls',fallback:Boolean(surfaceCount&&!ribbonBuilt),reason:ribbonFailure,maxForwardCorrectionMm:ribbonBuilt?maxForwardCorrectionMm:null,...(stageAudits?{stageAudits}:{})},
approximation:{targetMm:tolerance,circularSegments,curveSmoothing:{maxSegmentLengthMm:projectTriangle?.5:2,maxNormalStepDeg:4},anchorRadiusMm:anchorRadius,circleSagittaMaxMm:radiusMax*(1-Math.cos(Math.PI/circularSegments)),sampledCurveDeviationMm:sampledDeviation,curveSegments:samples.length-1,surfaceFit:Boolean(surfaceCount),surfaceSamples:surfaceCount,surfaceTriangles:(surface?.triangles?.length||0)/9,numericalRepair:{maxCollapseEdgeMm:.01,removedTriangles:(mesh.triVerts.length-indices.length)/3,discardedComponents:components.length-solidComponents.length,discardedVolumeMm3:components.filter(c=>c.volume()<1e-3).reduce((sum,c)=>sum+c.volume(),0)},clearanceMm:effectiveOffset,surfaceSeatMarginMm,washerOuterMm:washerEnabled?washerOuter:null,washerHeightMm:washerEnabled?washerHeight:null,boneSupport:{enabled:Boolean(boneSupportInput.enabled&&surfaceCount),clearanceMm:boneSupportInput.clearanceMm,innerClearanceMm:boneSupportInput.innerClearanceMm,outerMarginMm:boneSupportInput.outerMarginMm,mergeMm:boneSupportInput.mergeMm,count:boneSupportSeats.length,surfaceSource:boneProjectTriangle?'bone STL':'active reference surface',baseFit:boneProjectTriangle?'radial local sampling of bone topography':'radial local sampling of active surface',scope:'apoio nominal à superfície de referência; não confirma osso, tolerância de fabricação ou segurança clínica'},washerStandard:washerEnabled?{concentric:true,connectorRadiusMm:seatBaseRadius,transition:'oval-continuous',boreAxis:'pin-normal',countersink:washerChamfer?{radialMm:washerChamfer.radial,depthMm:washerChamfer.depth,profile:'conical screw-head seat'}:null}:null,scope:'Aproximação da curva amostrada, da superfície de referência e dos círculos; não representa tolerância da peça impressa, espessura mínima global ou encaixe clínico.'}}};
  }finally{for(const obj of owned.reverse())obj.delete();}
}
