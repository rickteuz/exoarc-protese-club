import {ZipReader, BlobReader, Uint8ArrayWriter} from './geometry-deps/node_modules/@zip.js/zip.js/index.js';
import {Decoder} from './geometry-deps/node_modules/@cornerstonejs/jpeg-lossless-decoder-js/release/lossless.js';
import {parseDicomSeg,rasterizeDicomSeg} from './dicom-seg.mjs';

const maxFile = 768 * 1024 ** 2;
const maxEntry = 48 * 1024 ** 2;
const native = new Set(['1.2.840.10008.1.2','1.2.840.10008.1.2.1','1.2.840.10008.1.2.2']);
const lossless = new Set(['1.2.840.10008.1.2.4.57','1.2.840.10008.1.2.4.70']);
const vector = (value,count) => {
  const values=value?.split('\\').map(Number);
  return values?.length===count&&values.every(Number.isFinite)?values:null;
};
const dot = (a,b) => a.reduce((sum,n,i)=>sum+n*b[i],0);
const close = (a,b,epsilon) => a.every((value,i)=>Math.abs(value-b[i])<=epsilon);

function candidate(name){
  const leaf=name.split(/[\\/]/).at(-1);
  return leaf&&!leaf.startsWith('.')&&leaf.toUpperCase()!=='DICOMDIR'&&(/\.(dcm|dicom|ima)$/i.test(leaf)||!leaf.includes('.'));
}
function checkSize(size){
  if(!Number.isSafeInteger(size)||size<0||size>maxEntry)throw Error('O pacote contém uma entrada DICOM acima de 48 MB.');
}
async function* archiveFiles(file){
  if(file.size>maxFile)throw Error('Escolha um pacote menor que 768 MB.');
  const header=new Uint8Array(await file.slice(0,8).arrayBuffer());
  if(header[0]===80&&header[1]===75){
    const zip=new ZipReader(new BlobReader(file),{useWebWorkers:false});
    try{
      const entries=await zip.getEntries();
      if(entries.length>12000)throw Error('O pacote contém arquivos demais.');
      let totalUncompressed=0;
      for(const entry of entries){
        if(entry.directory||!candidate(entry.filename))continue;
        checkSize(entry.uncompressedSize);
        totalUncompressed+=entry.uncompressedSize;
        if(totalUncompressed>maxFile)throw Error('O conteúdo DICOM ultrapassa o limite de importação.');
        if(entry.encrypted)throw Error('Extraia o ZIP protegido por senha antes de importar.');
        yield {name:entry.filename,bytes:await entry.getData(new Uint8ArrayWriter(),{checkSignature:true})};
      }
    }finally{await zip.close();}
  }else if([82,97,114,33,26,7].every((v,i)=>header[i]===v)){
    const {createExtractorFromData}=await import('./dicom-unrar.bundle.mjs');
    const response=await fetch(new URL('./geometry-deps/node_modules/node-unrar-js/esm/js/unrar.wasm',import.meta.url));
    if(!response.ok)throw Error('Não foi possível carregar o leitor local de RAR.');
    const extractor=await createExtractorFromData({data:await file.arrayBuffer(),wasmBinary:await response.arrayBuffer()});
    const files=[];
    let total=0;
    for(const entry of extractor.getFileList().fileHeaders){
      if(entry.flags.directory||!candidate(entry.name))continue;
      checkSize(entry.unpSize);
      total+=entry.unpSize;
      if(total>maxFile||files.length>=12000)throw Error('O conteúdo DICOM ultrapassa o limite de importação.');
      if(entry.flags.encrypted)throw Error('Extraia o RAR protegido por senha antes de importar.');
      files.push(entry.name);
    }
    const selected=new Set(files);
    for(const entry of extractor.extract({files:header=>selected.has(header.name)}).files){
      if(entry.extraction)yield {name:entry.fileHeader.name,bytes:entry.extraction};
    }
  }else{
    throw Error('Selecione um pacote ZIP ou RAR válido.');
  }
}

export async function readDicomArchive(file,parser,progress=()=>{}){
  const groups=new Map(),skipped=new Set(),segmentations=[];
  let count=0,bytesRead=0;
  for await(const {name,bytes} of archiveFiles(file)){
    count++;
    bytesRead+=bytes.length;
    if(count>12000||bytesRead>maxFile)throw Error('O conteúdo DICOM ultrapassa o limite de importação.');
    if(count%24===0)progress(count);
    if(bytes.length<132||String.fromCharCode(...bytes.subarray(128,132))!=='DICM'){
      if(/\.(dcm|dicom|ima)$/i.test(name))throw Error('O pacote contém um DICOM sem cabeçalho Part 10.');
      continue;
    }
    const d=parser.parseDicom(bytes);
    const modality=d.string('x00080060');
    if(modality==='SEG'){
      try{segmentations.push(parseDicomSeg(d,bytes));}catch{ /* Ignore incompatible non-image SEG objects without blocking CT import. */ }
      continue;
    }
    if(modality!=='CT')continue;
    const uid=d.string('x0020000e');
    if(!uid)throw Error('Um corte CT está sem identificação de série.');
    const syntax=d.string('x00020010');
    if(!native.has(syntax)&&!lossless.has(syntax)){skipped.add(uid);continue;}
    const pixel=d.elements.x7fe00010;
    const orientation=vector(d.string('x00200037'),6);
    const position=vector(d.string('x00200032'),3);
    const spacing=vector(d.string('x00280030'),2);
    const width=d.uint16('x00280011'),height=d.uint16('x00280010');
    const bits=d.uint16('x00280100'),stored=d.uint16('x00280101')??bits;
    const high=d.uint16('x00280102')??stored-1;
    const signed=d.uint16('x00280103')===1;
    const frames=Number(d.string('x00280008')??1);
    if(!pixel||!orientation||!position||!spacing?.every(v=>v>0)||
       !width||!height||width>4096||height>4096||![8,16].includes(bits)||stored<1||stored>bits||
       high<stored-1||high>=bits||d.uint16('x00280002')!==1||frames!==1){
      skipped.add(uid);
      continue;
    }
    const slope=Number(d.string('x00281053')??1),intercept=Number(d.string('x00281052')??0);
    if(!Number.isFinite(slope)||slope===0||!Number.isFinite(intercept)){skipped.add(uid);continue;}
    const compressed=lossless.has(syntax);
    const data=compressed
      ?parser.readEncapsulatedPixelDataFromFragments(d,pixel,0).slice()
      :bytes.slice(pixel.dataOffset,pixel.dataOffset+pixel.length);
    if(!groups.has(uid))groups.set(uid,[]);
    groups.get(uid).push({width,height,spacing,position,orientation,bits,stored,high,signed,slope,intercept,syntax,compressed,data,
      sourceFilename:name,sopInstanceUid:d.string('x00080018')||'',seriesInstanceUid:uid,frameOfReferenceUid:d.string('x00200052')||'',rescaleType:d.string('x00281054')||'',
      patientId:d.string('x00100020')||'',patientName:d.string('x00100010')||'',studyInstanceUid:d.string('x0020000d')||'',seriesDescription:d.string('x0008103e')||'',
      center:Number(d.string('x00281050')?.split('\\')[0]),window:Number(d.string('x00281051')?.split('\\')[0]),
      invert:d.string('x00280004')==='MONOCHROME1'});
  }
  const series=[];
  for(const [uid,slices] of groups){
    if(skipped.has(uid)||slices.length<2)continue;
    try{series.push(orderDicomSeries(slices));}catch{skipped.add(uid);}
  }
  if(!series.length)throw Error(skipped.size?'Nenhuma série CT compatível. Use cortes individuais, regulares, sem compressão ou com JPEG sem perdas.':'O pacote não contém uma série de tomografia CT com dois ou mais cortes.');
  for(const item of series){
    const related=segmentations.filter(seg=>seg.referencedSeriesInstanceUid===item.seriesInstanceUid||(!seg.referencedSeriesInstanceUid&&seg.frameOfReferenceUid&&seg.frameOfReferenceUid===item.frameOfReferenceUid));
    item.segmentations=related.map(seg=>{try{const {pixels,frameRecords,...metadata}=seg;return {...metadata,segments:rasterizeDicomSeg(seg,item)};}catch{return null;}}).filter(Boolean);
  }
  return series;
}

export function orderDicomSeries(slices){
  const {width,height,spacing,position,orientation,invert}=slices[0];
  const [a,b,c,d,e,f]=orientation;
  const x=[a,b,c],y=[d,e,f],z=[b*f-c*e,c*d-a*f,a*e-b*d];
  if(Math.abs(dot(x,y))>.001||[x,y,z].some(v=>Math.abs(Math.hypot(...v)-1)>.001))throw Error('Orientação inválida.');
  for(const s of slices){
    if(s.width!==width||s.height!==height||s.invert!==invert||!close(s.spacing,spacing,.0001)||
       !close(s.orientation,orientation,.001)||Math.abs(dot(x,s.position)-dot(x,position))>.025||
       Math.abs(dot(y,s.position)-dot(y,position))>.025)throw Error('Geometria inconsistente entre cortes.');
  }
  const ordered=slices.map(slice=>({slice,location:dot(slice.position,z)})).sort((a,b)=>a.location-b.location);
  const depth=ordered.length;
  const step=(ordered.at(-1).location-ordered[0].location)/(depth-1);
  if(step<=0||ordered.some((s,i)=>i&&(s.location<=ordered[i-1].location||
     Math.abs(s.location-ordered[i-1].location-step)>Math.max(.015,step*.04))))throw Error('Espaçamento irregular ou cortes duplicados.');
  if(width*height*depth>205e6)throw Error('Volume acima do limite de memória.');
  return {slices:ordered.map(s=>s.slice),dimensions:[width,height,depth],
    spacing:[spacing[1],spacing[0],step],directions:[x,y,z],origin:ordered[0].slice.position,invert,
    sourceFiles:ordered.map(s=>({name:s.slice.sourceFilename||'',sopInstanceUid:s.slice.sopInstanceUid||''})),
    sourceRescale:ordered.map(s=>({slope:s.slice.slope,intercept:s.slice.intercept,type:s.slice.rescaleType||null})),
    seriesInstanceUid:ordered[0].slice.seriesInstanceUid||'',frameOfReferenceUid:ordered[0].slice.frameOfReferenceUid||'',
    rescaleType:slices.every(s=>s.rescaleType===slices[0].rescaleType)?(slices[0].rescaleType||''):'',
    patientId:ordered[0].slice.patientId||'',patientName:ordered[0].slice.patientName||'',studyInstanceUid:ordered[0].slice.studyInstanceUid||'',seriesDescription:ordered[0].slice.seriesDescription||''};
}

export function decodeDicomVolume(series,progress=()=>{}){
  const [width,height,depth]=series.dimensions,count=width*height;
  // Preserve native pixel values and apply each slice's rescale at display time.
  const pixels=new Uint16Array(count*depth);
  const slope=new Float32Array(depth),intercept=new Float32Array(depth);
  for(let z=0;z<depth;z++){
    const s=series.slices[z];
    const raw=s.compressed?new Decoder().decompress(s.data.buffer,s.data.byteOffset,s.data.byteLength):s.data;
    const view=raw instanceof ArrayBuffer?new DataView(raw):new DataView(raw.buffer,raw.byteOffset,raw.byteLength);
    const size=s.bits/8;
    if(view.byteLength<count*size||view.byteLength>count*size+(s.compressed?0:1))throw Error('Tamanho de pixels DICOM inconsistente.');
    const mask=2**s.stored-1,sign=2**(s.stored-1),shift=s.high+1-s.stored;
    const little=s.compressed||s.syntax!=='1.2.840.10008.1.2.2';
    for(let i=0;i<count;i++){
      const rawValue=size===1?view.getUint8(i):view.getUint16(i*2,little);
      const value=(rawValue>>>shift)&mask;
      pixels[z*count+i]=s.signed?value^sign:value;
    }
    slope[z]=s.slope;
    intercept[z]=s.intercept-(s.signed?sign*s.slope:0);
    if(z%12===0)progress(z+1,depth);
  }
  const first=series.slices[0];
  const {slices,...metadata}=series;
  return {...metadata,pixels,slope,intercept,center:Number.isFinite(first.center)?first.center:500,
    window:Number.isFinite(first.window)&&first.window>1?first.window:3000};
}

export function sampleDicom(volume,x,y,z){
  const [w,h]=volume.dimensions;
  return volume.pixels[(z*h+y)*w+x]*volume.slope[z]+volume.intercept[z];
}
