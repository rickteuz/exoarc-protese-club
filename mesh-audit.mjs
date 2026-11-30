export function auditMesh(vertices,indices) {
  if(!vertices.length||vertices.length%3||!indices.length||indices.length%3)throw Error('Malha vazia ou incompleta.');
  const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity],edges=new Map();
  for(let i=0;i<vertices.length;i++){const v=vertices[i];if(!Number.isFinite(v))throw Error('Coordenada não finita.');const a=i%3;min[a]=Math.min(min[a],v);max[a]=Math.max(max[a],v);}
  let volume=0,degenerate=0;
  // A tessellated rounded surface legitimately has face-to-face changes well
  // above 60°.  Reserve the user-facing “sharp” flag for a true near-corner
  // discontinuity (90° or more); short facets remain counted separately for
  // mesh-quality diagnostics.
  const sharpEdges={count:0,pointMm:null,longestEdgeMm:0,shortCount:0,shortPointMm:null,minLengthMm:.6,minAngleDeg:90};
  const sharpCosine=Math.cos(sharpEdges.minAngleDeg*Math.PI/180);
  for(let i=0;i<indices.length;i+=3){
    const ids=[indices[i],indices[i+1],indices[i+2]];
    if(ids.some(n=>!Number.isInteger(n)||n<0||n>=vertices.length/3))throw Error('Índice de triângulo inválido.');
    const [a,b,c]=ids.map(n=>Array.from(vertices.slice(n*3,n*3+3)));
    const ab=b.map((v,j)=>v-a[j]),ac=c.map((v,j)=>v-a[j]);
    const cross=[ab[1]*ac[2]-ab[2]*ac[1],ab[2]*ac[0]-ab[0]*ac[2],ab[0]*ac[1]-ab[1]*ac[0]];
    const magnitude=Math.hypot(...cross);
    if(magnitude<=1e-12)degenerate++;
    const normal=cross.map(v=>v/magnitude);
    volume+=(a[0]*(b[1]*c[2]-b[2]*c[1])+a[1]*(b[2]*c[0]-b[0]*c[2])+a[2]*(b[0]*c[1]-b[1]*c[0]))/6;
    for(let j=0;j<3;j++){
      const u=ids[j],v=ids[(j+1)%3],key=Math.min(u,v)+':'+Math.max(u,v);
      const edge=edges.get(key);
      if(!edge){edges.set(key,[1,u<v?1:-1,normal]);continue;}
      edge[0]++;
      edge[1]+=u<v?1:-1;
      if(edge[0]!==2||normal.reduce((dot,n,k)=>dot+n*edge[2][k],0)>sharpCosine)continue;
      const p=[a,b,c][j],q=[a,b,c][(j+1)%3];
      const length=Math.hypot(p[0]-q[0],p[1]-q[1],p[2]-q[2]);
      if(length<sharpEdges.minLengthMm){
        sharpEdges.shortCount++;
        sharpEdges.shortPointMm??=p.map((coord,k)=>(coord+q[k])/2);
        continue;
      }
      sharpEdges.count++;
      if(length<=sharpEdges.longestEdgeMm)continue;
      sharpEdges.longestEdgeMm=length;
      sharpEdges.pointMm=p.map((coord,k)=>(coord+q[k])/2);
    }
  }
  const invalidEdges=[...edges.values()].filter(([count,direction])=>count!==2||direction!==0).length;
  if(degenerate||invalidEdges||!Number.isFinite(volume)||volume<=0)throw Error('Falha de integridade: '+degenerate+' faces degeneradas, '+invalidEdges+' arestas inválidas.');
  return {closed:true,consistentWinding:true,degenerateTriangles:degenerate,invalidEdges,signedVolumeMm3:volume,boundsMm:{min,max,size:max.map((v,i)=>v-min[i])},triangles:indices.length/3,sharpEdges};
}
