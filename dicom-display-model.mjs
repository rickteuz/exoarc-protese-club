// Display transforms only. Source voxels, geometry and patient coordinates
// remain immutable; a derived contour is never an anatomical classification.
export function previewGrid(dimensions,spacing,limit=288){
  if(dimensions.length!==3||spacing.length!==3||dimensions.some(n=>!Number.isInteger(n)||n<2)||spacing.some(n=>!Number.isFinite(n)||n<=0))throw Error('Geometria DICOM inválida para a prévia.');
  const ratio=Math.min(1,limit/Math.max(...dimensions));
  const shape=dimensions.map(n=>Math.max(2,Math.round(n*ratio)));
  return {shape,start:dimensions.map((n,i)=>-n*spacing[i]/2),step:dimensions.map((n,i)=>(n-1)*spacing[i]/(shape[i]-1))};
}
export function marchingGridTransform(start,extent,resolution){
  const scale=extent.map(n=>n/2*resolution/(resolution-1));
  return {scale,position:start.map((n,i)=>n+scale[i])};
}
export function applyLayerOpacity(material,opacity,overall=1){
  if(!Number.isFinite(opacity)||!Number.isFinite(overall))throw Error('Opacidade inválida.');
  const value=Math.max(0,Math.min(1,opacity))*Math.max(0,Math.min(1,overall));
  material.opacity=value;material.transparent=value<1;
  material.depthWrite=value===1;
  if(material.uniforms?.u_opacity)material.uniforms.u_opacity.value=value;
  material.needsUpdate=true;
}
export function acquisitionSummary(volume,archive){
  return {
    archive:archive||'Arquivo não informado',
    series:volume.seriesInstanceUid||'Não informada',
    frame:volume.frameOfReferenceUid||'Não informado',
    units:volume.rescaleType||'Unidade de intensidade não informada',
    dimensions:volume.dimensions.join(' × '),
    spacing:volume.spacing.map(n=>Number(n.toFixed(6))).join(' × ')+' mm',
  };
}
