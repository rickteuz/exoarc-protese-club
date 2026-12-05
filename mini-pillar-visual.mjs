// Visual assembly stations in millimetres. The 12.90 mm overall length and
// Ø4/Ø4.80 collars come from the supplied drawing. This is a preview profile,
// not a manufacturer CAD model or a printable replacement component.
export const MINI_PILLAR_VISUAL = Object.freeze({ overallLengthMm: 12.9, bodyDiameterMm: 4, collarDiameterMm: 4.8, tipDiameterMm: 1.8 });

export function miniPillarVisualProfiles({height=3,baseDiameter=4.8,topDiameter=4}={}) {
  const h=Math.max(.5,Math.min(12,Number(height)||3));
  const collarR=Math.max(1.7,Number(baseDiameter)/2||2.4);
  const bodyR=Math.min(collarR-.1,Math.max(1.5,Number(topDiameter)/2||2));
  const tipR=Math.min(bodyR*.55,Math.max(.55,MINI_PILLAR_VISUAL.tipDiameterMm/2));
  const below=Math.max(2,MINI_PILLAR_VISUAL.overallLengthMm-h);
  const body=[
    [0,-below],[bodyR*.85,-below],[bodyR,-below+.16],
    [bodyR,-Math.min(below-.2,5.3)],[bodyR*.94,-Math.min(below-.2,5.15)],
    [bodyR*.94,-1.15],[bodyR,-1.0],[collarR-.12,-.83],
    [collarR,-.68],[collarR,-.18],[collarR-.12,-.06],[bodyR,0],[0,0]
  ];
  const crown=[
    [0,0],[bodyR,0],[bodyR+.07,h*.045],[bodyR+.07,h*.12],
    [bodyR,h*.19],[bodyR*.9,h*.28],
    [tipR+.14,h*.88],[tipR,h*.96],[tipR,h],[0,h]
  ];
  return {body,crown,head:crown,headOnly:true,overallLengthMm:below+h,collarDiameterMm:collarR*2,bodyDiameterMm:bodyR*2,tipDiameterMm:tipR*2};
}
