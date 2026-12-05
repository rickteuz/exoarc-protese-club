const add=(a,b)=>a.map((v,i)=>v+b[i]);
const mul=(a,s)=>a.map(v=>v*s);
export const length=a=>Math.hypot(...a);
export function sampleLinear(v,p){
  const q=p.map((n,i)=>n/v.spacing[i]);
  if(q.some((n,i)=>!Number.isFinite(n)||n< -1e-9||n>v.dimensions[i]-1+1e-9))return null;
  for(let i=0;i<3;i++)q[i]=Math.max(0,Math.min(v.dimensions[i]-1,q[i]));
  const lo=q.map(Math.floor),hi=lo.map((n,i)=>Math.min(n+1,v.dimensions[i]-1)),t=q.map((n,i)=>n-lo[i]);
  let sum=0;
  for(let z=0;z<2;z++)for(let y=0;y<2;y++)for(let x=0;x<2;x++){
    const iz=z?hi[2]:lo[2],iy=y?hi[1]:lo[1],ix=x?hi[0]:lo[0];
    const value=v.pixels[(iz*v.dimensions[1]+iy)*v.dimensions[0]+ix]*v.slope[iz]+v.intercept[iz];
    sum+=value*(x?t[0]:1-t[0])*(y?t[1]:1-t[1])*(z?t[2]:1-t[2]);
  }
  return sum;
}
export function arcAt(points,fraction){
  const segments=points.slice(1).map((p,i)=>length(p.map((n,j)=>n-points[i][j])));
  const total=segments.reduce((a,b)=>a+b,0);
  if(points.length<2||total<.001)throw Error('Trace uma curva com pontos distintos.');
  let distance=Math.max(0,Math.min(1,fraction))*total;
  for(let i=0;i<segments.length;i++){
    if(!segments[i])continue;
    if(distance<=segments[i]||i===segments.length-1){
      const tangent=points[i+1].map((n,j)=>(n-points[i][j])/segments[i]);
      return {point:add(points[i],mul(tangent,distance)),tangent,total};
    }
    distance-=segments[i];
  }
}
export function makeFrame(v,kind,fraction,curve=[],palate=[]){
  curve=curve.map(p=>[p[0],p[1],0]);
  const extent=v.dimensions.map((n,i)=>(n-1)*v.spacing[i]),center=extent.map(n=>n/2);
  let u=[1,0,0],w=[0,0,1],normal=[0,1,0],width=extent[0],height=extent[2];
  if(kind==='axial'){w=[0,1,0];normal=[0,0,1];height=extent[1];center[2]=fraction*extent[2];}
  else if(kind==='coronal'){center[1]=fraction*extent[1];}
  else if(kind==='sagittal'||kind==='telerx'){u=[0,1,0];normal=[1,0,0];width=extent[1];center[0]=fraction*extent[0];}
  else if(kind==='panoramic'){
    const {total}=arcAt(curve,0);
    return {width:total,height:extent[2],projection:false,curved:true,map:(x,y)=>{const p=arcAt(curve,x).point;return [p[0],p[1],(1-y)*extent[2]];}};
  }else if(kind==='transverse'){
    const a=arcAt(curve,fraction);center[0]=a.point[0];center[1]=a.point[1];
    u=[-a.tangent[1],a.tangent[0],0];normal=a.tangent;width=Math.max(extent[0],extent[1]);
  }else if(kind==='suture'){
    if(palate.length!==2)throw Error('Marque ENA e ENP na vista sagital para orientar o plano da sutura.');
    if(Math.abs(palate[0][0]-palate[1][0])>.001)throw Error('Marque ENA e ENP no mesmo corte sagital, sem mover a posição entre os dois pontos.');
    const delta=palate[1].map((n,i)=>n-palate[0][i]),distance=length(delta);
    if(distance<1)throw Error('As referências do palato precisam estar separadas por pelo menos 1 mm.');
    w=mul(delta,1/distance);u=[1,0,0];normal=[0,-w[2],w[1]];
    const mid=palate[0].map((n,i)=>(n+palate[1][i])/2);
    const shifted=add(mid,mul(normal,(fraction-.5)*40));center.splice(0,3,...shifted);
    height=Math.max(extent[1],extent[2]);
  }
  const result={width,height,normal,projection:kind==='telerx',depth:extent[0],map:(x,y)=>add(center,add(mul(u,(x-.5)*width),mul(w,(.5-y)*height)))};
  if(result.projection)result.projectionRay=(x,y)=>{const point=result.map(x,y);return [[0,point[1],point[2]],[result.depth,point[1],point[2]]];};
  return result;
}
export function makeSegmentFrame(volume, outer, inner) {
  if (outer?.length !== 3 || inner?.length !== 3 ||
      !volume?.spacing?.every(s=>Number.isFinite(s)&&s>0) ||
      ![outer,inner].every(p=>p.every((x,i)=>Number.isFinite(x)&&x>=-1e-9&&x<=(volume.dimensions[i]-1)*volume.spacing[i]+1e-9))) return null;
  const delta=inner.map((x,i)=>x-outer[i]), distance=length(delta);
  if (!(distance>1e-6)) return null;
  const u=mul(delta,1/distance);
  const axis=Math.abs(u[2])<.85?[0,0,1]:[0,1,0];
  const v0=axis.map((x,i)=>x-u[i]*axis.reduce((sum,value,j)=>sum+value*u[j],0));
  const v=mul(v0,1/length(v0));
  const center=mul(add(outer,inner),.5), width=distance+12, height=width*.72;
  return {
    width,height,
    endpointFractions:[.5-distance/(2*width),.5+distance/(2*width)],
    map:(x,y)=>add(center,add(mul(u,(x-.5)*width),mul(v,(.5-y)*height)))
  };
}
export function patientPoint(v,p){return v.origin.map((n,i)=>n+v.directions.reduce((sum,axis,j)=>sum+axis[i]*p[j],0));}
export function renderFrame(v,frame,size,windowWidth,level){
  const width=size,height=Math.max(2,Math.round(size*frame.height/frame.width));
  const data=new Uint8ClampedArray(width*height*4);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    let value=sampleLinear(v,frame.map(x/(width-1),y/(height-1)));
    if(frame.projection){
      let sum=0,count=0;
      // Mean intensity projection, explicitly labelled as a simulation.
      const p=frame.map(x/(width-1),y/(height-1));
      const steps=Math.max(2,Math.min(256,v.dimensions[0]));
      for(let s=0;s<steps;s++){const n=sampleLinear(v,[s*frame.depth/(steps-1),p[1],p[2]]);if(n!==null){sum+=n;count++;}}
      value=count?sum/count:null;
    }
    const gray=value===null?0:Math.max(0,Math.min(255,Math.round((value-level+windowWidth/2)*255/windowWidth)));
    const i=(y*width+x)*4;data[i]=data[i+1]=data[i+2]=value!==null&&v.invert?255-gray:gray;data[i+3]=255;
  }
  return {data,width,height};
}
