import {voxelToDicomLayerPosition} from './dicom-layer-coordinate.mjs';

/** Converts fractional voxel coordinates from the original volume to the
 * centered local coordinates used by the 3D DICOM layer. */
export function voxelPointsToLayerPoints(points,dimensions,spacing){
  if(!Array.isArray(points)||!Array.isArray(dimensions)||!Array.isArray(spacing))throw Error('Marcação DICOM incompleta.');
  return points.map(point=>{
    if(!Array.isArray(point)||point.length!==3||point.some(value=>!Number.isFinite(value)))throw Error('Marcação DICOM inválida.');
    return voxelToDicomLayerPosition(point,dimensions,spacing);
  });
}

/** Converts physical acquisition coordinates used by reslice frames to the
 * centered local coordinates used by the 3D DICOM layer. */
export function physicalPointsToLayerPoints(points,dimensions,spacing){
  if(!Array.isArray(points)||!Array.isArray(dimensions)||!Array.isArray(spacing))throw Error('Marcação DICOM incompleta.');
  return points.map(point=>{
    if(!Array.isArray(point)||point.length!==3||point.some(value=>!Number.isFinite(value)))throw Error('Marcação DICOM inválida.');
    return point.map((value,index)=>value-dimensions[index]*spacing[index]/2);
  });
}

/** Returns the 3D segments that represent a completed 2D tool. A projection
 * has no depth and is intentionally excluded by the caller. */
export function markingSegments(points,tool='point'){
  if(tool==='point'||points.length<2)return [];
  if(tool==='angle'&&points.length>=3)return [[points[0],points[1]],[points[1],points[2]]];
  return [[points[0],points[1]]];
}
