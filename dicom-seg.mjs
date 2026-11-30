const valueOf = (dataSet, tag) => {
  try { return dataSet?.string?.(tag) ?? null; } catch { return null; }
};
const numberOf = (dataSet, tag) => {
  const value = Number(valueOf(dataSet, tag));
  return Number.isFinite(value) ? value : null;
};
const itemDataSet = item => item?.dataSet || item || null;
const sequence = (dataSet, tag) => (dataSet?.elements?.[tag]?.items || []).map(itemDataSet).filter(Boolean);
const first = (dataSet, tag) => sequence(dataSet, tag)[0] || null;
const vector = (dataSet, tag, count) => {
  const values = valueOf(dataSet, tag)?.split('\\').map(Number);
  return values?.length === count && values.every(Number.isFinite) ? values : null;
};
const dot = (a, b) => a.reduce((sum, value, index) => sum + value * b[index], 0);
const sub = (a, b) => a.map((value, index) => value - b[index]);
const add = (a, b) => a.map((value, index) => value + b[index]);
const mul = (a, scalar) => a.map(value => value * scalar);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

function referencedSeriesUid(dataSet) {
  for (const item of sequence(dataSet, 'x00081115')) {
    const uid = valueOf(item, 'x0020000e');
    if (uid) return uid;
    for (const nested of sequence(item, 'x0008114a')) {
      const nestedUid = valueOf(nested, 'x0020000e');
      if (nestedUid) return nestedUid;
    }
  }
  return null;
}

function segmentDefinitions(dataSet) {
  return sequence(dataSet, 'x00620002').map(item => ({
    number: numberOf(item, 'x00620004'),
    label: valueOf(item, 'x00620005') || 'Segmento DICOM SEG',
    algorithmType: valueOf(item, 'x00620008') || null,
    algorithmName: valueOf(item, 'x00620009') || null,
    recommendedColor: valueOf(item, 'x0062000d')?.split('\\').map(Number) || null,
  })).filter(segment => Number.isInteger(segment.number) && segment.number > 0);
}

function frameRecords(dataSet, frameCount) {
  const shared = first(dataSet, 'x52009229');
  const sharedOrientation = vector(first(shared, 'x00209116'), 'x00200037', 6) || vector(dataSet, 'x00200037', 6);
  const sharedMeasures = first(shared, 'x00289110');
  const sharedSpacing = vector(sharedMeasures, 'x00280030', 2) || vector(dataSet, 'x00280030', 2);
  const frames = sequence(dataSet, 'x52009230');
  return Array.from({length:frameCount}, (_, index) => {
    const frame = frames[index];
    const identification = first(frame, 'x0062000a');
    const segmentNumber = numberOf(identification, 'x0062000b');
    const position = vector(first(frame, 'x00209113'), 'x00200032', 3) || vector(frame, 'x00200032', 3);
    const orientation = vector(first(frame, 'x00209116'), 'x00200037', 6) || sharedOrientation;
    const measures = first(frame, 'x00209111') || sharedMeasures;
    const spacing = vector(measures, 'x00280030', 2) || sharedSpacing;
    return {index,segmentNumber,position,orientation,spacing};
  });
}

/** Reads metadata and packed pixels from a DICOM SEG object without inventing labels. */
export function parseDicomSeg(dataSet, bytes) {
  const rows=Number(dataSet?.uint16?.('x00280010')),columns=Number(dataSet?.uint16?.('x00280011'));
  const frames=Number(valueOf(dataSet,'x00280008')||1),bits=Number(dataSet?.uint16?.('x00280100'));
  const pixel=dataSet?.elements?.x7fe00010;
  if(!rows||!columns||!frames||bits!==1||dataSet?.uint16?.('x00280002')!==1||!pixel)throw Error('DICOM SEG incompatível: máscara binária ou geometria ausente.');
  const sourceBytes=bytes.slice(pixel.dataOffset,pixel.dataOffset+pixel.length);
  const expected=Math.ceil(rows*columns/8)*frames;
  if(sourceBytes.length<expected)throw Error('DICOM SEG com dados de pixels incompletos.');
  const segments=segmentDefinitions(dataSet);
  if(!segments.length)throw Error('DICOM SEG sem definições de segmento.');
  return {seriesInstanceUid:valueOf(dataSet,'x0020000e')||'',referencedSeriesInstanceUid:referencedSeriesUid(dataSet),frameOfReferenceUid:valueOf(dataSet,'x00200052')||'',rows,columns,frames,segments,frameRecords:frameRecords(dataSet,frames),pixels:sourceBytes};
}

function framePixel(seg,frame,x,y){
  const bitIndex=y*seg.columns+x;
  const byteIndex=frame*Math.ceil(seg.rows*seg.columns/8)+Math.floor(bitIndex/8);
  return (seg.pixels[byteIndex]>>(bitIndex%8))&1;
}

/** Maps a SEG mask into the source CT voxel grid using patient coordinates. */
export function rasterizeDicomSeg(seg,volume){
  const [width,height,depth]=volume.dimensions;
  const masks=seg.segments.map(segment=>({...segment,mask:new Uint8Array(width*height*depth),mappedFrames:0}));
  const ctX=volume.directions[0],ctY=volume.directions[1],ctZ=volume.directions[2],origin=volume.origin;
  for(const frame of seg.frameRecords){
    const target=masks.find(item=>item.number===frame.segmentNumber);if(!target||!frame.position||!frame.orientation||!frame.spacing)continue;
    const sx=frame.orientation.slice(0,3),sy=frame.orientation.slice(3,6),position=frame.position;
    const distance=dot(sub(position,origin),ctZ)/volume.spacing[2],z=Math.round(distance);
    if(z<0||z>=depth)continue;
    let mapped=0;
    for(let y=0;y<seg.rows;y++)for(let x=0;x<seg.columns;x++)if(framePixel(seg,frame.index,x,y)){
      const patient=add(position,add(mul(sx,x*frame.spacing[1]),mul(sy,y*frame.spacing[0])));
      const relative=sub(patient,origin),ix=Math.round(dot(relative,ctX)/volume.spacing[0]),iy=Math.round(dot(relative,ctY)/volume.spacing[1]);
      if(ix>=0&&ix<width&&iy>=0&&iy<height){target.mask[(z*height+iy)*width+ix]=1;mapped++;}
    }
    if(mapped)target.mappedFrames++;
  }
  return masks.filter(segment=>segment.mask.some(Boolean)).map(({number,label,algorithmType,algorithmName,recommendedColor,mask,mappedFrames})=>({number,label,algorithmType,algorithmName,recommendedColor,mask,mappedFrames}));
}

export function isNerveSegment(label='') {
  return /nerv|nerve|mandibular canal|canal mandibular|inferior alveolar|alveolar canal/i.test(label);
}
