function dist3(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function fmtMm(value) {
  return Number(value).toFixed(1).replace('.', ',');
}

/**
 * Classifies both the structural part at `point` (miniPillar, sleeve, screwSeat,
 * barSpan, structureGeneral) and the exact anatomical surface contacted at that
 * point (`gingiva` vs `bone`), returning targeted dentist-controlled actions.
 */
export function diagnoseContactRemediation({
  point,
  pins = [],
  miniPillars = [],
  depthMm = 0,
  targetSurface = 'gingiva',
  inBoneSleeve = false,
  sleevePinIndex = null,
} = {}) {
  if (!Array.isArray(point) || point.length !== 3) return null;

  const validPins = pins.filter((p) => Array.isArray(p.position) && p.position.length === 3);
  const validPillars = miniPillars.filter((p) => Array.isArray(p.position) && p.position.length === 3);

  let nearestPin = null;
  let pinDist = Infinity;
  let nearestPinIndex = -1;
  validPins.forEach((pin, index) => {
    const d = dist3(point, pin.position);
    if (d < pinDist) {
      pinDist = d;
      nearestPin = pin;
      nearestPinIndex = index;
    }
  });

  let secondPin = null;
  if (nearestPinIndex >= 0 && validPins.length >= 2) {
    const neighbors = [validPins[nearestPinIndex - 1], validPins[nearestPinIndex + 1]].filter(Boolean);
    if (neighbors.length) {
      secondPin = neighbors.sort((a, b) => dist3(point, a.position) - dist3(point, b.position))[0];
    }
  }

  let spanKey = null;
  let spanLabel = '';
  if (nearestPin && secondPin) {
    const idxA = validPins.indexOf(nearestPin);
    const idxB = validPins.indexOf(secondPin);
    const first = idxA < idxB ? nearestPin : secondPin;
    const second = idxA < idxB ? secondPin : nearestPin;
    spanKey = `${first.number}-${second.number}`;
    spanLabel = ` · Trecho ${first.number} → ${second.number}`;
  }

  let nearestPillar = null;
  let pillarDist = Infinity;
  validPillars.forEach((pillar) => {
    const d = dist3(point, pillar.position);
    if (d < pillarDist) {
      pillarDist = d;
      nearestPillar = pillar;
    }
  });

  const depth = Number.isFinite(Number(depthMm)) && Number(depthMm) > 0 ? Number(depthMm) : 0.15;
  const stepSmall = Math.min(0.8, Math.max(0.2, Math.ceil((depth + 0.08) * 10) / 10));
  const stepLarge = Math.min(1.2, Number((stepSmall + 0.3).toFixed(1)));
  const depthText = depth > 0.05 ? `Invasão ~${depth.toFixed(2).replace('.', ',')} mm` : 'Contato detectado';

  // 1. Bone-contact sleeve around a fixation screw (only bone matters here; gingiva crossing is expected)
  if (inBoneSleeve || targetSurface === 'bone') {
    const pinBySleeve = Number.isInteger(sleevePinIndex) ? validPins[sleevePinIndex - 1] : null;
    const refPin = pinBySleeve || nearestPin;
    const partLabel = inBoneSleeve && refPin
      ? `Apoio ao redor do Parafuso ${refPin.number}`
      : (refPin && pinDist <= 4.0 ? `Estrutura ao redor do Parafuso ${refPin.number}` : 'Estrutura geral');
    const actions = [
      { label: '+0,05 mm folga óssea', type: 'boneClearance', delta: 0.05, primary: true },
      { label: '+0,10 mm folga óssea', type: 'boneClearance', delta: 0.10 },
    ];
    if (refPin) {
      actions.push({ label: `+${fmtMm(stepSmall)} mm subir Parafuso ${refPin.number}`, type: 'pinHeight', pinNumber: refPin.number, delta: stepSmall });
    } else {
      actions.push({ label: `+0,2 mm afastamento`, type: 'plateOffset', delta: 0.2 });
    }
    actions.push({ label: 'Corte 2D', type: 'crossSection' });
    return {
      kind: 'sleeve',
      surface: 'bone',
      kicker: `Osso · ${partLabel}`,
      title: `${partLabel} tocando o osso`,
      cause: 'A base do apoio ou da estrutura está ultrapassando a cortical óssea neste ponto. Aumente a folga ao osso ou eleve o parafuso.',
      actions,
    };
  }

  // 2. Structure under/around a Mini Pillar (contacts gingiva only, never has a bone sleeve)
  if (nearestPillar && pillarDist <= 4.5 && pillarDist <= pinDist + 1.0) {
    const actions = [];
    if (spanKey) {
      actions.push({ label: `+${fmtMm(stepSmall)} mm levantar trecho`, type: 'spanVertical', spanKey, delta: stepSmall, primary: true });
    }
    actions.push({ label: `+${fmtMm(stepSmall)} mm afastamento`, type: 'plateOffset', delta: stepSmall, primary: !spanKey });
    actions.push({ label: `Mover MP ${nearestPillar.id}`, type: 'moveMiniPillar', pillarId: nearestPillar.id });
    actions.push({ label: 'Corte 2D', type: 'crossSection' });
    return {
      kind: 'miniPillar',
      surface: 'gingiva',
      kicker: `Gengiva · Mini pilar ${nearestPillar.id} · ${depthText}`,
      title: `Estrutura sob Mini pilar ${nearestPillar.id} tocando a gengiva`,
      cause: `A base da barra sob o Mini pilar ${nearestPillar.id}${spanLabel} está entrando na gengiva. Levante o trecho, aumente o afastamento ou reposicione o mini pilar.`,
      actions,
    };
  }

  // 3. Upper collar / washer region around a screw (outside bone sleeve, touching gingiva)
  if (nearestPin && pinDist <= 3.8) {
    const actions = [
      { label: `+${fmtMm(stepSmall)} mm subir Parafuso ${nearestPin.number}`, type: 'pinHeight', pinNumber: nearestPin.number, delta: stepSmall, primary: true },
    ];
    if (spanKey) {
      actions.push({ label: `+${fmtMm(stepSmall)} mm levantar trecho`, type: 'spanVertical', spanKey, delta: stepSmall });
    }
    actions.push({ label: `+${fmtMm(stepSmall)} mm afastamento`, type: 'plateOffset', delta: stepSmall });
    actions.push({ label: `Mover Parafuso ${nearestPin.number}`, type: 'movePin', pinNumber: nearestPin.number });
    return {
      kind: 'screwSeat',
      surface: 'gingiva',
      kicker: `Gengiva · Estrutura ao redor do Parafuso ${nearestPin.number} · ${depthText}`,
      title: `Estrutura ao redor do Parafuso ${nearestPin.number} tocando a gengiva`,
      cause: `A transição da barra/arruela junto ao Parafuso ${nearestPin.number}${spanLabel} está pressionando a gengiva. Suba o parafuso ou levante o trecho.`,
      actions,
    };
  }

  // 4. Mid-span bar touching gingiva
  if (spanKey) {
    return {
      kind: 'barSpan',
      surface: 'gingiva',
      kicker: `Gengiva · Estrutura (${spanLabel.replace(' · ', '')}) · ${depthText}`,
      title: `Barra tocando a gengiva${spanLabel}`,
      cause: 'Este trecho da estrutura geral está atravessando uma saliência da gengiva. Levante o trecho ou desvie a curva lateralmente.',
      actions: [
        { label: `+${fmtMm(stepSmall)} mm levantar trecho`, type: 'spanVertical', spanKey, delta: stepSmall, primary: true },
        { label: `+${fmtMm(stepLarge)} mm levantar trecho`, type: 'spanVertical', spanKey, delta: stepLarge },
        { label: 'Desviar −0,3 mm', type: 'spanBend', spanKey, delta: -0.3 },
        { label: 'Desviar +0,3 mm', type: 'spanBend', spanKey, delta: 0.3 },
        { label: `+${fmtMm(stepSmall)} mm afastamento`, type: 'plateOffset', delta: stepSmall },
      ],
    };
  }

  // 5. General structure fallback
  return {
    kind: 'structureGeneral',
    surface: 'gingiva',
    kicker: `Gengiva · Estrutura geral · ${depthText}`,
    title: 'Estrutura geral tocando a gengiva',
    cause: 'A estrutura está invadindo a gengiva neste local. Aumente o afastamento da gengiva ou inspecione no corte 2D.',
    actions: [
      { label: `+${fmtMm(stepSmall)} mm afastamento`, type: 'plateOffset', delta: stepSmall, primary: true },
      { label: 'Corte 2D', type: 'crossSection' },
    ],
  };
}
