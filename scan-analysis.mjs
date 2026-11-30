export function analyzeScanGeometry(geometry,{maxSamples=100000}={}){
  const position=geometry?.attributes?.position;
  if(!position?.count||position.count%3)throw Error('O arquivo não contém uma superfície triangular completa.');
  const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
  let minArea=Infinity,totalArea=0,degenerate=0;
  for(let i=0;i<position.count;i+=3){
    const a=[position.getX(i),position.getY(i),position.getZ(i)],b=[position.getX(i+1),position.getY(i+1),position.getZ(i+1)],c=[position.getX(i+2),position.getY(i+2),position.getZ(i+2)];
    for(const p of [a,b,c]){if(!p.every(Number.isFinite))throw Error('O STL contém coordenadas não finitas.');for(let k=0;k<3;k++){min[k]=Math.min(min[k],p[k]);max[k]=Math.max(max[k],p[k]);}}
    const ab=b.map((v,k)=>v-a[k]),ac=c.map((v,k)=>v-a[k]);
    const cross=[ab[1]*ac[2]-ab[2]*ac[1],ab[2]*ac[0]-ab[0]*ac[2],ab[0]*ac[1]-ab[1]*ac[0]];
    const area=Math.hypot(...cross)/2;totalArea+=area;minArea=Math.min(minArea,area);if(area<=1e-10)degenerate++;
  }
  const size=max.map((v,i)=>v-min[i]),diagonal=Math.hypot(...size),triangles=position.count/3;
  if(!Number.isFinite(diagonal)||diagonal<=0)throw Error('Não foi possível determinar a escala geométrica do STL.');
  if(degenerate)throw Error(`Malha inválida: ${degenerate} triângulo(s) degenerado(s). Corrija o STL antes de continuar.`);
  const stride=Math.max(1,Math.ceil(position.count/maxSamples)),sampled=Math.ceil(position.count/stride);
  return {valid:true,triangles,vertices:position.count,boundsMm:{min,max,size},diagonalMm:diagonal,minTriangleAreaMm2:minArea,totalSurfaceAreaMm2:totalArea,referenceSamples:sampled,referenceWasSampled:stride>1,units:'mm (confirmar pelo usuário)'};
}
