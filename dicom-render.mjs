import * as THREE from 'three';
import {VolumeRenderShader1} from 'three/addons/shaders/VolumeShader.js';
import {MarchingCubes} from 'three/addons/objects/MarchingCubes.js';
import {previewGrid,marchingGridTransform,applyLayerOpacity} from './dicom-display-model.mjs';
import {sampleLinear} from './dicom-reslice.mjs';

const MAX_PREVIEW_VOXELS=288;
const DISPLAY_HU_MIN=-1000;
const DISPLAY_HU_MAX=3000;
const CROP_HU=-650;
const SURFACE_RESOLUTION=144;
// Keep enough headroom for high-resolution CBCTs. Truncating this buffer
// produces visibly missing strips when the bone threshold is lowered.
const SURFACE_MAX_POLYGONS=1500000;

function createPreviewTexture(volume){
  const limit=Math.min(MAX_PREVIEW_VOXELS,volume.maxTextureSize||MAX_PREVIEW_VOXELS);
  const [width,height,depth]=volume.dimensions;
  const {shape,start,step}=previewGrid(volume.dimensions,volume.spacing,limit);
  const [w,h,d]=shape;
  const data=new Uint8Array(w*h*d);
  const cropMin=[w,h,d],cropMax=[-1,-1,-1];
  for(let z=0,i=0;z<d;z++){
    for(let y=0;y<h;y++){
      for(let x=0;x<w;x++){
        const value=sampleLinear(volume,[Math.min((width-1)*volume.spacing[0],x*step[0]),Math.min((height-1)*volume.spacing[1],y*step[1]),Math.min((depth-1)*volume.spacing[2],z*step[2])]);
        data[i++]=THREE.MathUtils.clamp(Math.round((value-DISPLAY_HU_MIN)*255/(DISPLAY_HU_MAX-DISPLAY_HU_MIN)),0,255);
        if(value>CROP_HU){
          cropMin[0]=Math.min(cropMin[0],x);cropMin[1]=Math.min(cropMin[1],y);cropMin[2]=Math.min(cropMin[2],z);
          cropMax[0]=Math.max(cropMax[0],x);cropMax[1]=Math.max(cropMax[1],y);cropMax[2]=Math.max(cropMax[2],z);
        }
      }
    }
  }
  if(cropMax[0]<cropMin[0])return {data,w,h,d,offset:[0,0,0],start,step,shape};
  const pad=3;
  const min=cropMin.map((value,i)=>Math.max(0,value-pad));
  const max=cropMax.map((value,i)=>Math.min([w,h,d][i]-1,value+pad));
  const cropped={w:max[0]-min[0]+1,h:max[1]-min[1]+1,d:max[2]-min[2]+1};
  if(cropped.w===w&&cropped.h===h&&cropped.d===d)return {data,w,h,d,offset:[0,0,0],start,step,shape};
  const trimmed=new Uint8Array(cropped.w*cropped.h*cropped.d);
  let target=0;
  for(let z=min[2];z<=max[2];z++)for(let y=min[1];y<=max[1];y++){
    const start=(z*h+y)*w+min[0];
    trimmed.set(data.subarray(start,start+cropped.w),target);
    target+=cropped.w;
  }
  return {data:trimmed,w:cropped.w,h:cropped.h,d:cropped.d,offset:min,start,step,shape};
}

function samplePreview(data,w,h,d,x,y,z){
  const x0=Math.max(0,Math.min(w-1,Math.floor(x))),y0=Math.max(0,Math.min(h-1,Math.floor(y))),z0=Math.max(0,Math.min(d-1,Math.floor(z)));
  const x1=Math.min(w-1,x0+1),y1=Math.min(h-1,y0+1),z1=Math.min(d-1,z0+1);
  const tx=x-x0,ty=y-y0,tz=z-z0;
  const at=(ix,iy,iz)=>data[(iz*h+iy)*w+ix]/255;
  const c000=at(x0,y0,z0),c100=at(x1,y0,z0),c010=at(x0,y1,z0),c110=at(x1,y1,z0);
  const c001=at(x0,y0,z1),c101=at(x1,y0,z1),c011=at(x0,y1,z1),c111=at(x1,y1,z1);
  const c00=c000+(c100-c000)*tx,c10=c010+(c110-c010)*tx,c01=c001+(c101-c001)*tx,c11=c011+(c111-c011)*tx;
  return (c00+(c10-c00)*ty)+((c01+(c11-c01)*ty)-(c00+(c10-c00)*ty))*tz;
}

function createSurfaceLayer(data,w,h,d,physicalSize,threshold,{color=0xe4d7b4,resolutionLimit=SURFACE_RESOLUTION,maxPolygons=SURFACE_MAX_POLYGONS,softTissue=false,thresholdHu=null}={}){
  const resolution=Math.max(64,Math.min(resolutionLimit,Math.max(w,h,d)));
  const material=new THREE.MeshStandardMaterial({
    color,
    roughness:.78,
    metalness:0,
    emissive:0x171513,
    emissiveIntensity:.08,
    transparent:softTissue,
    opacity:softTissue?.24:1,
    depthWrite:!softTissue,
    side:THREE.DoubleSide
  });
  const surface=new MarchingCubes(resolution,material,false,false,maxPolygons);
  surface.frustumCulled=false;
  surface.renderOrder=3;
  surface.userData[softTissue?'dicomSoftTissue':'dicomSurface']=true;
  if(Number.isFinite(thresholdHu))surface.userData.thresholdHu=thresholdHu;
  const field=surface.field;
  const sx=Math.max(1,w-1),sy=Math.max(1,h-1),sz=Math.max(1,d-1);
  const rx=Math.max(1,resolution-1),ry=rx,rz=rx;
  const fillField=()=>{
    let index=0;
    for(let z=0;z<resolution;z++){
      const pz=z*sz/rz;
      for(let y=0;y<resolution;y++){
        const py=y*sy/ry;
        for(let x=0;x<resolution;x++){
          const px=x*sx/rx;
          const center=samplePreview(data,w,h,d,px,py,pz);
          // Do not smooth, fill holes or fabricate an air border. The contour
          // may be open where the acquisition ends; retain that limitation.
          field[index++]=center;
        }
      }
    }
  };
  fillField();
  const update=(nextThreshold,nextThresholdHu=thresholdHu)=>{
    surface.isolation=THREE.MathUtils.clamp(nextThreshold,0,1);
    if(Number.isFinite(nextThresholdHu))surface.userData.thresholdHu=nextThresholdHu;
    surface.update();
    surface.geometry.computeBoundingSphere();
  };
  surface.userData.gridResolution=resolution;
  update(threshold);
  return {surface,material,update};
}

/** Creates a volume layer for the application's existing scene/renderer. */
export function createVolumeLayer(volume){
  const {data,w,h,d,offset,start,step,shape}=createPreviewTexture(volume);
  const texture=new THREE.Data3DTexture(data,w,h,d);
  texture.format=THREE.RedFormat;
  texture.minFilter=texture.magFilter=THREE.LinearFilter;
  texture.unpackAlignment=1;
  texture.needsUpdate=true;

  const colors=new Uint8Array(256*4);
  for(let i=0;i<256;i++){
    const tone=Math.round(142+106*Math.pow(i/255,.72));
    colors.set([tone,tone,tone,255],i*4);
  }
  const palette=new THREE.DataTexture(colors,256,1);
  palette.needsUpdate=true;
  palette.minFilter=palette.magFilter=THREE.LinearFilter;

  const shader=VolumeRenderShader1;
  const uniforms=THREE.UniformsUtils.clone(shader.uniforms);
  uniforms.u_data.value=texture;
  uniforms.u_cmdata.value=palette;
  uniforms.u_size.value.set(w,h,d);
  uniforms.u_clim.value.set(.20,.92);
  uniforms.u_renderstyle.value=1;
  uniforms.u_opacity={value:1};
  const material=new THREE.ShaderMaterial({
    uniforms,
    vertexShader:shader.vertexShader,
    fragmentShader:'uniform float u_opacity;\n'+shader.fragmentShader.replace('if (gl_FragColor.a < 0.05)','gl_FragColor.a *= u_opacity;\n if (gl_FragColor.a < 0.05)'),
    side:THREE.BackSide,
    transparent:true,
    depthWrite:false
  });
  const geometry=new THREE.BoxGeometry(w,h,d).translate(w/2-.5,h/2-.5,d/2-.5);
  const mesh=new THREE.Mesh(geometry,material);
  const cropStart=start.map((n,i)=>n+offset[i]*step[i]);
  const mm=[w-1,h-1,d-1].map((n,i)=>n*step[i]);
  mesh.scale.fromArray(step);
  mesh.position.fromArray(cropStart);
  mesh.frustumCulled=false;
  mesh.renderOrder=2;
  mesh.userData={dicomVolume:true,dimensions:volume.dimensions.slice(),spacing:volume.spacing.slice(),physicalSize:mm,cropOffset:offset};

  const thresholdNorm=THREE.MathUtils.clamp((650-DISPLAY_HU_MIN)/(DISPLAY_HU_MAX-DISPLAY_HU_MIN),0,1);
  const placeSurface=entry=>{
    const transform=marchingGridTransform(cropStart,mm,entry.surface.userData.gridResolution);
    entry.surface.scale.fromArray(transform.scale);
    entry.surface.position.fromArray(transform.position);
  };
  const surfaceLayer=createSurfaceLayer(data,w,h,d,mm,thresholdNorm,{thresholdHu:650});
  placeSurface(surfaceLayer);
  surfaceLayer.surface.visible=true;
  let softTissueLayer=null;
  const softTissueNorm=THREE.MathUtils.clamp((-350-DISPLAY_HU_MIN)/(DISPLAY_HU_MAX-DISPLAY_HU_MIN),0,1);
  mesh.visible=false;
  const layer=new THREE.Group();
  layer.name='dicom-volume-layer';
  layer.add(surfaceLayer.surface,mesh);
  // DICOM stores the voxel axes in patient coordinates. Keep the local box
  // centered for alignment, then rotate the complete layer (surface, MIP,
  // nerves and 3D marks) by the same direction-cosine basis. Previously the
  // volume was always rendered as X/Y/Z, which made oblique acquisitions look
  // distorted or appear unrelated to their synchronized cuts.
  const directions=volume.directions||[[1,0,0],[0,1,0],[0,0,1]];
  const basis=new THREE.Matrix4().makeBasis(
    new THREE.Vector3(...directions[0]),
    new THREE.Vector3(...directions[1]),
    new THREE.Vector3(...directions[2])
  );
  layer.quaternion.setFromRotationMatrix(basis);
  layer.userData={dicomVolume:true,dimensions:volume.dimensions.slice(),spacing:volume.spacing.slice(),physicalSize:mm,cropOffset:offset,directions:directions.map(axis=>axis.slice())};

  return {
    mesh:layer,
    physicalSize:mm,
    provenance:{processingVersion:2,previewDimensions:shape,croppedDimensions:[w,h,d],cropOffset:offset,previewSpacing:step,surfaceResolution:surfaceLayer.surface.userData.gridResolution,secondarySurfaceResolution:Math.max(64,Math.min(100,Math.max(w,h,d))),quantizationBits:8,intensityRange:[DISPLAY_HU_MIN,DISPLAY_HU_MAX],interpolation:'trilinear',smoothing:false,cropThreshold:CROP_HU},
    setDisplay({visible=true,secondaryVisible=false,primaryOpacity=1,secondaryOpacity=.24,overall=1,secondaryThreshold=-350,primaryVisible=true}={}){
      layer.visible=visible;
      this.setSoftTissue(secondaryVisible,secondaryOpacity,secondaryThreshold);
      surfaceLayer.surface.visible=primaryVisible&&uniforms.u_renderstyle.value!==0;
      mesh.visible=primaryVisible&&uniforms.u_renderstyle.value===0;
      applyLayerOpacity(surfaceLayer.material,primaryOpacity,overall);
      applyLayerOpacity(material,primaryOpacity,overall);
      if(softTissueLayer)applyLayerOpacity(softTissueLayer.material,secondaryOpacity,overall);
    },
    setSoftTissue(visible,opacity=.24,threshold=-350){
      if(visible&&!softTissueLayer){
        softTissueLayer=createSurfaceLayer(data,w,h,d,mm,softTissueNorm,{color:0xc98982,resolutionLimit:100,maxPolygons:650000,softTissue:true});
        placeSurface(softTissueLayer);
        layer.add(softTissueLayer.surface);
      }
      if(softTissueLayer){
        if(visible&&softTissueLayer.surface.userData.thresholdHu!==threshold){softTissueLayer.update(THREE.MathUtils.clamp((threshold-DISPLAY_HU_MIN)/(DISPLAY_HU_MAX-DISPLAY_HU_MIN),0,1),threshold);softTissueLayer.surface.userData.thresholdHu=threshold;}
        softTissueLayer.surface.visible=Boolean(visible);
        softTissueLayer.material.opacity=THREE.MathUtils.clamp(opacity,0,1);
        softTissueLayer.material.needsUpdate=true;
      }
    },
    update(threshold,mode){
      const normalized=THREE.MathUtils.clamp((threshold-DISPLAY_HU_MIN)/(DISPLAY_HU_MAX-DISPLAY_HU_MIN),0,1);
      uniforms.u_renderthreshold.value=normalized;
      uniforms.u_clim.value.set(Math.max(0,normalized-.04),Math.min(1,normalized+.48));
      uniforms.u_renderstyle.value=mode==='mip'?0:1;
      material.needsUpdate=true;
      surfaceLayer.update(normalized,threshold);
      surfaceLayer.surface.visible=mode!=='mip';
      mesh.visible=mode==='mip';
    },
    dispose(){
      surfaceLayer.material.dispose();
      surfaceLayer.surface.geometry.dispose();
      if(softTissueLayer){softTissueLayer.material.dispose();softTissueLayer.surface.geometry.dispose();}
      texture.dispose();
      palette.dispose();
      geometry.dispose();
      material.dispose();
    }
  };
}
