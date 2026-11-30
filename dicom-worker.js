importScripts('./geometry-deps/node_modules/dicom-parser/dist/dicomParser.min.js');

let series=[],denseTarget=null,denseTargetIndex=-1;
self.onmessage=async({data})=>{
  const {id,file,index}=data;
  try{
    const {readDicomArchive,decodeDicomVolume}=await import('./dicom-volume.mjs');
    if(data.align){
      const {extractDenseCloud,autoRegister}=await import('./dicom-auto-registration.mjs');
      if(!series[data.seriesIndex])throw Error('Série indisponível para o registro automático.');
      if(!denseTarget||denseTargetIndex!==data.seriesIndex){
        postMessage({id,alignmentId:data.alignmentId,alignmentStatus:'Comparando intensidades dos voxels originais…'});
        denseTarget=extractDenseCloud(decodeDicomVolume(series[data.seriesIndex]));denseTargetIndex=data.seriesIndex;
      }
      const result=autoRegister(data.source,denseTarget,{sourceUp:data.sourceUp,targetUp:data.targetUp,progress:message=>postMessage({id,alignmentId:data.alignmentId,alignmentStatus:message})});
      postMessage({id,alignmentId:data.alignmentId,alignment:result});return;
    }
    if(file){
      denseTarget=null;denseTargetIndex=-1;
      series=await readDicomArchive(file,self.dicomParser,count=>postMessage({id,status:`Lendo o pacote · ${count} arquivos`}));
      postMessage({id,series:series.map(({dimensions,spacing})=>({dimensions,spacing}))});
      return;
    }
    if(!series[index])throw Error('Selecione uma série do exame.');
    const volume=decodeDicomVolume(series[index],(slice,total)=>postMessage({id,status:`Decodificando cortes · ${slice}/${total}`}));
    postMessage({id,volume},[volume.pixels.buffer,volume.slope.buffer,volume.intercept.buffer]);
  }catch(error){
    const reason=error?.reason;
    const message=reason?.includes('PASSWORD')?'Extraia o arquivo protegido por senha antes de importar.':
      error?.message||'Não foi possível abrir o exame.';
    postMessage(data.align?{id,alignmentId:data.alignmentId,alignmentError:message}:{id,error:message});
  }
};
