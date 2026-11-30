// Read-only local numerical investigation. No images or patient identifiers
// are logged, and original files are never changed.
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {readDicomArchive,decodeDicomVolume} from '../dicom-volume.mjs';
import {ZipReader,Uint8ArrayReader,Uint8ArrayWriter} from '../geometry-deps/node_modules/@zip.js/zip.js/index.js';
import {extractDenseCloud,voxelSampleMesh,autoRegister,clusterCloud} from '../dicom-auto-registration.mjs';
const parser=createRequire(import.meta.url)('../geometry-deps/node_modules/dicom-parser');
const bytes=await readFile(process.argv[2]);
const series=await readDicomArchive(new File([bytes],'examination.zip'),parser);
const v=decodeDicomVolume(series[0]),[w,h,d]=v.dimensions;
const histogram=[];
for(let z=0;z<d;z+=4){let count=0,minX=w,maxX=0,minY=h,maxY=0;for(let y=0;y<h;y+=2)for(let x=0;x<w;x+=2){const n=v.pixels[(z*h+y)*w+x]*v.slope[z]+v.intercept[z];if(n>=1700){count++;minX=Math.min(minX,x);maxX=Math.max(maxX,x);minY=Math.min(minY,y);maxY=Math.max(maxY,y);}}histogram.push({z:Math.round(z*v.spacing[2]),n:count,span:count?[(maxX-minX)*v.spacing[0],(maxY-minY)*v.spacing[1]]:[]});}
if(!process.argv.includes('--align'))console.log(JSON.stringify({dimensions:v.dimensions,spacing:v.spacing,histogram}));
else{
  const zip=new ZipReader(new Uint8ArrayReader(new Uint8Array(bytes)),{useWebWorkers:false});
  const entry=(await zip.getEntries()).find(e=>/MaxillaryAnatomy\.stl$/i.test(e.filename));
  const mesh=await entry.getData(new Uint8ArrayWriter()),view=new DataView(mesh.buffer,mesh.byteOffset,mesh.byteLength),count=view.getUint32(80,true),positions=new Float32Array(count*9);
  for(let i=0;i<count;i++)for(let j=0;j<9;j++)positions[i*9+j]=view.getFloat32(84+i*50+12+j*4,true);
  const lowerEntry=(await zip.getEntries()).find(e=>/MandibularAnatomy.*\.stl$/i.test(e.filename));
  const lowerBytes=await lowerEntry.getData(new Uint8ArrayWriter()),lowerView=new DataView(lowerBytes.buffer,lowerBytes.byteOffset,lowerBytes.byteLength),lowerCount=lowerView.getUint32(80,true);
  const boundsCenter=(get,count)=>{const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];for(let i=0;i<count;i++)for(let a=0;a<3;a++){const n=get(i,a);lo[a]=Math.min(lo[a],n);hi[a]=Math.max(hi[a],n);}return lo.map((n,i)=>(n+hi[i])/2);};
  const upperCenter=boundsCenter((i,a)=>positions[i*3+a],positions.length/3),lowerCenter=boundsCenter((i,a)=>lowerView.getFloat32(84+Math.floor(i/3)*50+12+(i%3)*12+a*4,true),lowerCount*3);
  const sourceUp=upperCenter.map((n,i)=>n-lowerCenter[i]),targetUp=v.directions.map(axis=>axis[2]);
  const allSource=voxelSampleMesh(positions),projections=allSource.map(p=>p.reduce((s,n,i)=>s+n*sourceUp[i],0)).sort((a,b)=>a-b),limit=projections[Math.floor(projections.length*.5)];
  const source=allSource.filter(p=>p.reduce((s,n,i)=>s+n*sourceUp[i],0)<=limit),target=extractDenseCloud(v);
  console.log(JSON.stringify({sourcePoints:source.length,targetPoints:target.points.length,threshold:target.threshold,clusters:clusterCloud(target.points).slice(0,8).map(points=>({count:points.length,center:[0,1,2].map(i=>points.reduce((s,p)=>s+p[i]/points.length,0)),span:[0,1,2].map(i=>Math.max(...points.map(p=>p[i]))-Math.min(...points.map(p=>p[i])))}))}));
  console.time('registration');console.log(JSON.stringify(autoRegister(source,target,{progress:console.log,sourceUp,targetUp})));console.timeEnd('registration');await zip.close();
}
