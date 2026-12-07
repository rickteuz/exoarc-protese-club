// Exact visual geometry stations in millimetres derived from Ricardo's photo
// and technical drawing (12.90 mm reference drawing, Ø4.80 mm collar, Ø4.00 mm
// cone base -> Ø2.50 mm over 1.80 mm -> Ø1.80 mm tip over 0.30 mm, M1.4x0.3
// central bore, reduced neck, and Ø4.00 mm / 3.40 mm flat anti-rotational lug).
export const MINI_PILLAR_VISUAL = Object.freeze({
  overallLengthMm: 12.9,
  bodyDiameterMm: 4.0,
  collarDiameterMm: 4.8,
  coneBaseDiameterMm: 4.0,
  coneTopDiameterMm: 2.5,
  tipDiameterMm: 1.8,
  threadBoreDiameterMm: 1.4,
  collarHeightMm: 1.25,
  coneHeightMm: 1.8,
  tipChamferHeightMm: 0.3,
  neckDiameterMm: 2.5,
  neckHeightMm: 0.9,
  lugDiameterMm: 4.0,
  lugFlatWidthMm: 3.4,
  lugHeightMm: 1.35
});

export function miniPillarVisualProfiles({height=3,baseDiameter=4.8,topDiameter=4}={}) {
  const h=Math.max(.5,Math.min(12,Number(height)||3));
  const collarR=Math.max(1.7,Number(baseDiameter)/2||2.4);
  const bodyR=Math.min(collarR-.08,Math.max(1.5,Number(topDiameter)/2||2.0));
  const coneTopR=Math.min(bodyR*.72,Math.max(.85,MINI_PILLAR_VISUAL.coneTopDiameterMm/2));
  const tipR=Math.min(coneTopR-.18,Math.max(.65,MINI_PILLAR_VISUAL.tipDiameterMm/2));
  const boreR=Math.min(tipR-.15,MINI_PILLAR_VISUAL.threadBoreDiameterMm/2);

  const collarH=h*(MINI_PILLAR_VISUAL.collarHeightMm/3.35);
  const coneH=h*(MINI_PILLAR_VISUAL.coneHeightMm/3.35);
  const tipH=h-collarH-coneH;
  const exposedH=h;
  const below=Math.max(2,MINI_PILLAR_VISUAL.overallLengthMm-exposedH);

  const body=[
    [0,-below],[bodyR*.85,-below],[bodyR,-below+.16],
    [bodyR,-Math.min(below-.2,5.3)],[bodyR*.94,-Math.min(below-.2,5.15)],
    [bodyR*.94,-1.15],[bodyR,-1.0],[collarR-.12,-.83],
    [collarR,-.68],[collarR,-.18],[collarR-.12,-.06],[bodyR,0],[0,0]
  ];

  // Exact prefabricated mini-pillar upper profile (Photo 1 + Drawing 2):
  // Wide Ø4.80 mm cylindrical collar -> step inward to Ø4.00 mm cone base ->
  // 1.80 mm taper to Ø2.50 mm -> 0.30 mm chamfer to Ø1.80 mm -> M1.4 bore lip.
  const crown=[
    [0,0],
    [collarR-.10,0],
    [collarR,.10],
    [collarR,collarH-.10],
    [collarR-.08,collarH],
    [bodyR,collarH],
    [coneTopR,collarH+coneH],
    [tipR,exposedH],
    [boreR,exposedH],
    [boreR,Math.max(collarH,exposedH-1.8)],
    [0,Math.max(collarH,exposedH-1.8)]
  ];

  // Lower retention neck below the Ø4.80 mm collar (Photo 1)
  const neckR=Math.min(bodyR*.68,MINI_PILLAR_VISUAL.neckDiameterMm/2);
  const neckH=MINI_PILLAR_VISUAL.neckHeightMm;
  const neck=[
    [0,-neckH],
    [neckR,-neckH],
    [neckR,-.08],
    [neckR+.18,0],
    [0,0]
  ];

  // Exact hollow TiBase profile matching the video & prosthesis photo:
  // Wide flared conical mouth at the bottom (seating flush on the mini-pillar
  // cone, with polished female conical interior + through screw hole) tapering
  // upward into the cylindrical bonding chimney that slides INTO the upper bar.
  const tibaseH=Math.max(3.6,Math.min(4.8,coneH+tipH+1.8));
  const tibaseOuterR=Math.max(2.35,collarR);
  const tibaseChimneyR=Math.max(1.80,tibaseOuterR-.48);
  const tibaseBoreR=Math.max(.85,tibaseChimneyR-.55);
  const tibase=[
    [tibaseOuterR-.28,0],
    [tibaseOuterR,0],
    [tibaseOuterR,.22],
    [tibaseChimneyR+.20,tibaseH*.42],
    [tibaseChimneyR,tibaseH*.50],
    [tibaseChimneyR,tibaseH-.12],
    [tibaseChimneyR-.12,tibaseH],
    [tibaseBoreR,tibaseH],
    [tibaseBoreR,tibaseH*.46],
    [tibaseOuterR-.28,0]
  ];

  return {
    body,crown,head:crown,neck,tibase,headOnly:true,
    overallLengthMm:below+exposedH,
    exposedHeightMm:exposedH,
    collarDiameterMm:collarR*2,
    collarHeightMm:collarH,
    bodyDiameterMm:bodyR*2,
    tipDiameterMm:tipR*2,
    neckHeightMm:neckH,
    lugDiameterMm:Math.min(bodyR*2,MINI_PILLAR_VISUAL.lugDiameterMm),
    lugFlatWidthMm:Math.min(bodyR*1.72,MINI_PILLAR_VISUAL.lugFlatWidthMm),
    lugHeightMm:MINI_PILLAR_VISUAL.lugHeightMm,
    tibaseHeightMm:tibaseH,
    tibaseDiameterMm:tibaseOuterR*2
  };
}
