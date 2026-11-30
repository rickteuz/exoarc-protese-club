const normalizeKey = value => String(value || '')
  .normalize('NFKD')
  .replace(/[\u0300-\u036f]/g, '')
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, '');

const identityKey = value => {
  const key = normalizeKey(value);
  return key.length >= 3 ? key : '';
};

const likelyIdentityKey = key => /\d/.test(key) && key.length >= 3;

/**
 * Conservative patient matching: a match is only confirmed when an identifier
 * present in the DICOM/case context also appears in an STL filename. Generic
 * names such as gengiva.stl remain indeterminate instead of being guessed.
 */
export function matchPatientAssets({
  dicomPatientId = '',
  dicomPatientName = '',
  casePatientId = '',
  casePatientName = '',
  stlNames = [],
} = {}) {
  const dicomId = identityKey(dicomPatientId);
  const caseId = identityKey(casePatientId);
  const dicomName = identityKey(dicomPatientName);
  const caseName = identityKey(casePatientName);
  if (dicomId && caseId && dicomId !== caseId && !dicomId.includes(caseId) && !caseId.includes(dicomId)) {
    return { state: 'mismatch', label: 'Possível paciente diferente', detail: 'O identificador do DICOM não coincide com o identificador do caso.' };
  }

  const expected = [...new Set([dicomId, caseId, dicomName, caseName].filter(Boolean))];
  const files = stlNames.map(name => ({ name: String(name || ''), key: identityKey(String(name || '').replace(/\.stl$/i, '')) }));
  const matched = files.find(file => expected.some(key => file.key.includes(key) || key.includes(file.key)));
  if (matched && expected.length) {
    return { state: 'match', label: 'Identidade compatível', detail: `O identificador do caso aparece no nome de ${matched.name}.` };
  }

  const explicitFile = files.find(file => likelyIdentityKey(file.key));
  if (explicitFile && expected.length) {
    return { state: 'mismatch', label: 'Possível paciente diferente', detail: `O nome de ${explicitFile.name} contém um identificador que não coincide com o DICOM/caso.` };
  }

  return {
    state: 'unknown',
    label: 'Correspondência não confirmada',
    detail: expected.length
      ? 'Os STLs não carregam um identificador compatível no nome. Confirme manualmente que pertencem ao mesmo paciente.'
      : 'O DICOM e os STLs não fornecem identificadores suficientes para uma comparação automática.',
  };
}
