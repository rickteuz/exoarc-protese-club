/** Maps a DICOM voxel index to the local coordinates used by the 3D layer. */
export function voxelToDicomLayerPosition(voxel,dimensions,spacing){
  if(!Array.isArray(voxel)||!Array.isArray(dimensions)||!Array.isArray(spacing)||voxel.length!==3||dimensions.length!==3||spacing.length!==3)throw new Error('Coordenadas DICOM incompletas.');
  const position=voxel.map((value,index)=>Number(value)*Number(spacing[index])-Number(dimensions[index])*Number(spacing[index])/2);
  if(position.some(value=>!Number.isFinite(value)))throw new Error('Coordenadas DICOM inválidas.');
  return position;
}
/** Inverse mapping after converting a scene point into the DICOM group's local frame. */
export function dicomLayerPositionToVoxel(position,dimensions,spacing){
  if(position.length!==3||dimensions.length!==3||spacing.length!==3||spacing.some(n=>!Number.isFinite(n)||n<=0))throw new Error('Geometria DICOM inválida.');
  const voxel=position.map((n,i)=>(n+dimensions[i]*spacing[i]/2)/spacing[i]);
  if(voxel.some(n=>!Number.isFinite(n)))throw new Error('Coordenadas DICOM inválidas.');
  return voxel;
}
