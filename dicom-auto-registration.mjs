// Geometry-only registration. No anatomy is generated or classified.
// All distances are in the source acquisition's physical units (mm).
const I=()=>[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1];
const sub=(a,b)=>a.map((n,i)=>n-b[i]);
const dot=(a,b)=>a.reduce((s,n,i)=>s+n*b[i],0);
const norm=p=>Math.hypot(...p);
const center=points=>points.reduce((s,p)=>s.map((n,i)=>n+p[i]/points.length),[0,0,0]);
const sample=(points,n)=>points.length<=n?points: Array.from({length:n},(_,i)=>points[Math.floor(i*points.length/n)]);
export function transformPoint(p,m){return [m[0]*p[0]+m[4]*p[1]+m[8]*p[2]+m[12],m[1]*p[0]+m[5]*p[1]+m[9]*p[2]+m[13],m[2]*p[0]+m[6]*p[1]+m[10]*p[2]+m[14]];}
function multiply(a,b){const m=new Array(16).fill(0);for(let c=0;c<4;c++)for(let r=0;r<4;r++)for(let k=0;k<4;k++)m[c*4+r]+=a[k*4+r]*b[c*4+k];return m;}
function eigen(input){
  const n=input.length,a=input.map(r=>r.slice()),v=Array.from({length:n},(_,i)=>Array.from({length:n},(_,j)=>i===j?1:0));
  for(let iteration=0;iteration<100;iteration++){
    let p=0,q=1,max=0;for(let i=0;i<n;i++)for(let j=i+1;j<n;j++)if(Math.abs(a[i][j])>max){max=Math.abs(a[i][j]);p=i;q=j;}
    if(max<1e-10)break;
    const angle=.5*Math.atan2(2*a[p][q],a[q][q]-a[p][p]),c=Math.cos(angle),s=Math.sin(angle),app=a[p][p],aqq=a[q][q],apq=a[p][q];
    a[p][p]=c*c*app-2*s*c*apq+s*s*aqq;a[q][q]=s*s*app+2*s*c*apq+c*c*aqq;a[p][q]=a[q][p]=0;
    for(let k=0;k<n;k++)if(k!==p&&k!==q){const x=a[k][p],y=a[k][q];a[k][p]=a[p][k]=c*x-s*y;a[k][q]=a[q][k]=s*x+c*y;}
    for(let k=0;k<n;k++){const x=v[k][p],y=v[k][q];v[k][p]=c*x-s*y;v[k][q]=s*x+c*y;}
  }
  return Array.from({length:n},(_,i)=>({value:a[i][i],vector:v.map(row=>row[i])})).sort((a,b)=>b.value-a.value);
}
function principal(points){
  const c=center(points),cov=Array.from({length:3},()=>[0,0,0]);
  for(const point of points){const p=sub(point,c);for(let i=0;i<3;i++)for(let j=0;j<3;j++)cov[i][j]+=p[i]*p[j]/points.length;}
  const axes=eigen(cov);return {center:c,axes:axes.map(a=>a.vector),values:axes.map(a=>a.value)};
}
function rigidFit(source,target){
  const p=center(source),q=center(target),s=Array.from({length:3},()=>[0,0,0]);
  source.forEach((point,k)=>{const a=sub(point,p),b=sub(target[k],q);for(let i=0;i<3;i++)for(let j=0;j<3;j++)s[i][j]+=a[i]*b[j];});
  const [[xx,xy,xz],[yx,yy,yz],[zx,zy,zz]]=s;
  const [w,x,y,z]=eigen([[xx+yy+zz,yz-zy,zx-xz,xy-yx],[yz-zy,xx-yy-zz,xy+yx,zx+xz],[zx-xz,xy+yx,-xx+yy-zz,yz+zy],[xy-yx,zx+xz,yz+zy,-xx-yy+zz]])[0].vector;
  const m=[1-2*(y*y+z*z),2*(x*y+z*w),2*(x*z-y*w),0,2*(x*y-z*w),1-2*(x*x+z*z),2*(y*z+x*w),0,2*(x*z+y*w),2*(y*z-x*w),1-2*(x*x+y*y),0,0,0,0,1];
  const translated=transformPoint(p,m);for(let i=0;i<3;i++)m[12+i]=q[i]-translated[i];return m;
}
function tree(points,depth=0){if(!points.length)return null;const axis=depth%3;points.sort((a,b)=>a[axis]-b[axis]);const mid=points.length>>1;return {p:points[mid],axis,left:tree(points.slice(0,mid),depth+1),right:tree(points.slice(mid+1),depth+1)};}
function nearest(root,p,best={d:Infinity,p:null}){
  if(!root)return best;const distance=p.reduce((s,n,i)=>s+(n-root.p[i])**2,0);if(distance<best.d){best.d=distance;best.p=root.p;}
  const delta=p[root.axis]-root.p[root.axis],first=delta<0?root.left:root.right,second=delta<0?root.right:root.left;
  nearest(first,p,best);if(delta*delta<best.d)nearest(second,p,best);return best;
}
function evaluate(source,kd,m){
  const distances=source.map(p=>Math.sqrt(nearest(kd,transformPoint(p,m)).d)).sort((a,b)=>a-b);
  const selected=distances.slice(0,Math.max(3,Math.floor(distances.length*.7)));
  return {rms:Math.sqrt(selected.reduce((s,n)=>s+n*n,0)/selected.length),median:distances[Math.floor(distances.length*.5)],p90:distances[Math.floor(distances.length*.9)],overlap:distances.filter(n=>n<=2).length/distances.length};
}
function icp(source,kd,initial,iterations=20){
  let matrix=initial.slice(),previous=Infinity;
  for(let iteration=0;iteration<iterations;iteration++){
    const pairs=source.map(p=>{const moved=transformPoint(p,matrix),match=nearest(kd,moved);return {a:moved,b:match.p,d:match.d};}).sort((a,b)=>a.d-b.d);
    const fit=pairs.slice(0,Math.floor(pairs.length*.7));if(fit.length<10)break;
    const error=fit.reduce((s,p)=>s+p.d,0)/fit.length;
    matrix=multiply(rigidFit(fit.map(p=>p.a),fit.map(p=>p.b)),matrix);
    if(Math.abs(previous-error)<1e-7)break;previous=error;
  }
  return {matrix,...evaluate(source,kd,matrix)};
}
function seeds(source,target){
  const a=principal(source),b=principal(target),result=[];
  for(const order of [[0,1,2],[0,2,1],[1,0,2],[1,2,0],[2,0,1],[2,1,0]])for(const sx of [-1,1])for(const sy of [-1,1])for(const sz of [-1,1]){
    const signs=[sx,sy,sz],m=I();for(let c=0;c<3;c++)for(let r=0;r<3;r++)m[c*4+r]=[0,1,2].reduce((sum,k)=>sum+b.axes[order[k]][r]*signs[k]*a.axes[k][c],0);
    const det=m[0]*(m[5]*m[10]-m[9]*m[6])-m[4]*(m[1]*m[10]-m[9]*m[2])+m[8]*(m[1]*m[6]-m[5]*m[2]);if(det<.99)continue;
    const rotated=transformPoint(a.center,m);for(let i=0;i<3;i++)m[12+i]=b.center[i]-rotated[i];result.push(m);
  }return result;
}
export function alignClouds(source,target,{initialMatrices=null,coarsePoints=420,iterations=20,refinePoints=2200,refineIterations=45,refineCount=3,sourceUp=null,targetUp=null}={}){
  if(source.length<40||target.length<40||source.some(p=>p.length!==3||!p.every(Number.isFinite))||target.some(p=>p.length!==3||!p.every(Number.isFinite)))return {ok:false,reason:'Dados geométricos insuficientes.'};
  if(principal(source).values[1]<.05||principal(target).values[1]<.05)return {ok:false,reason:'Superfície degenerada.'};
  const kd=tree(sample(target,18000).slice()),coarse=sample(source,coarsePoints);
  const orientationOK=m=>!sourceUp||!targetUp||dot(sub(transformPoint(sourceUp,m),transformPoint([0,0,0],m)),targetUp)/(norm(sourceUp)*norm(targetUp))>.55;
  const candidates=(initialMatrices||seeds(coarse,target)).filter(orientationOK).map(m=>icp(coarse,kd,m,iterations)).filter(c=>orientationOK(c.matrix)).sort((a,b)=>a.rms-b.rms);
  if(!candidates.length)return {ok:false,reason:'Orientação incompatível com as referências de arcada e do DICOM.'};
  const refined=candidates.slice(0,refineCount).map(c=>icp(sample(source,refinePoints),kd,c.matrix,refineIterations)).sort((a,b)=>a.rms-b.rms);
  const result=refined[0];return {...result,ok:result.rms<=1.2&&result.overlap>=.65&&orientationOK(result.matrix),reason:'Comparação geométrica por ICP rígido; requer conferência profissional.',candidateCount:candidates.length};
}
export function voxelSampleMesh(positions,{cell=.8,maxPoints=6000}={}){
  const bins=new Map();for(let i=0;i<positions.length;i+=3){const p=[positions[i],positions[i+1],positions[i+2]];if(!p.every(Number.isFinite))throw Error('STL com coordenadas inválidas.');const key=p.map(n=>Math.floor(n/cell)).join(',');if(!bins.has(key))bins.set(key,p);}
  return sample([...bins.values()],maxPoints);
}
export function extractDenseCloud(v,{stride=2,threshold=null,maxPoints=60000,quantile=.9975}={}){
  const [w,h,d]=v.dimensions,spacing=v.spacing,offset=v.dimensions.map((n,i)=>n*spacing[i]/2),points=[];
  const value=(x,y,z)=>v.pixels[(z*h+y)*w+x]*v.slope[z]+v.intercept[z];
  if(threshold===null){const values=[];for(let z=0;z<d;z+=4)for(let y=0;y<h;y+=4)for(let x=0;x<w;x+=4)values.push(value(x,y,z));values.sort((a,b)=>a-b);threshold=values[Math.floor(values.length*quantile)];}
  for(let z=0;z<d-stride;z+=stride)for(let y=0;y<h-stride;y+=stride)for(let x=0;x<w-stride;x+=stride){
    const a=value(x,y,z);for(let axis=0;axis<3;axis++){
      const p=[x,y,z],q=p.slice();q[axis]+=stride;const b=value(...q);
      if((a<threshold)===(b<threshold)||a===b)continue;
      p[axis]+=(threshold-a)/(b-a)*stride;
      points.push(p.map((n,i)=>n*spacing[i]-offset[i]));
    }
  }
  return {points:sample(points,maxPoints),threshold,stride,method:'native-voxel-intensity-isocontour',quantile};
}
export function clusterCloud(points,{distance=5,minPoints=90}={}){
  const bins=new Map(),key=p=>p.map(n=>Math.floor(n/distance));
  points.forEach((p,i)=>{const k=key(p).join(',');if(!bins.has(k))bins.set(k,[]);bins.get(k).push(i);});
  const visited=new Uint8Array(points.length),groups=[];
  for(let start=0;start<points.length;start++){
    if(visited[start])continue;visited[start]=1;const ids=[start];
    for(let head=0;head<ids.length;head++){
      const i=ids[head],p=points[i],[x,y,z]=key(p);
      for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++)for(let dz=-1;dz<=1;dz++)for(const j of bins.get([x+dx,y+dy,z+dz].join(','))||[]){
        if(!visited[j]&&norm(sub(p,points[j]))<=distance){visited[j]=1;ids.push(j);}
      }
    }
    if(ids.length>=minPoints)groups.push(ids.map(i=>points[i]));
  }
  return groups.sort((a,b)=>b.length-a.length);
}
export function autoRegister(source,target,{progress=()=>{},sourceUp=null,targetUp=null}={}){
  if(source.length<40||!target?.points?.length)return {ok:false,reason:'Dados insuficientes para registro automático.'};
  const size=points=>[0,1,2].map(i=>Math.max(...points.map(p=>p[i]))-Math.min(...points.map(p=>p[i]))).sort((a,b)=>b-a);
  const sourceSize=size(source);
  const groups=[];
  const eligible=points=>{const dims=size(points);return points.length>150&&dims[0]>sourceSize[0]*.55&&dims[0]<sourceSize[0]*1.8&&dims[1]>sourceSize[1]*.45&&dims[1]<sourceSize[1]*1.9;};
  for(const base of clusterCloud(target.points).slice(0,5)){
    if(eligible(base))groups.push(base);
    const min=Math.min(...base.map(p=>p[2])),max=Math.max(...base.map(p=>p[2]));
    const height=Math.max(22,Math.min(42,sourceSize[2]*1.4));
    if(max-min>height)for(let bottom=min;bottom<max-height/2;bottom+=height*.4){
      const slab=base.filter(p=>p[2]>=bottom&&p[2]<=bottom+height);
      for(const region of clusterCloud(slab,{distance:4,minPoints:150}))if(eligible(region))groups.push(region);
    }
  }
  groups.sort((a,b)=>b.length-a.length);groups.splice(18);
  const results=[];
  for(const [i,group]of groups.entries()){progress(`Comparando regiões do DICOM · ${i+1}/${groups.length}`);results.push({...alignClouds(source,group,{coarsePoints:240,iterations:12,refinePoints:750,refineIterations:20,refineCount:1,sourceUp,targetUp}),group,targetPoints:group.length});}
  results.sort((a,b)=>(a.rms??Infinity)-(b.rms??Infinity));
  const refined=results.filter(c=>c.matrix).slice(0,3).map(candidate=>({...alignClouds(source,candidate.group,{initialMatrices:[candidate.matrix],sourceUp,targetUp}),targetPoints:candidate.targetPoints})).sort((a,b)=>a.rms-b.rms);
  return refined[0]?{...refined[0],targetThreshold:target.threshold,targetStride:target.stride,regionsCompared:groups.length}:{ok:false,reason:'Nenhuma região do DICOM apresentou geometria suficiente para propor um registro.'};
}
