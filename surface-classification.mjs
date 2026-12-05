const normalize = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/**
 * Classifica nomes de camadas STL sem olhar o conteúdo anatômico.
 * A classificação é uma sugestão de interface; nunca substitui a confirmação
 * do profissional no seletor de camadas.
 */
export function classifyStlLayer(fileName, { allNames = [] } = {}) {
  const name = normalize(fileName);
  const names = (allNames.length ? allNames : [fileName]).map(normalize);
  const has = pattern => pattern.test(name);
  if (has(/gengiv|gingiv|\bgum\b|mucosa|rebordo|soft[\s._-]*tissue/)) {
    return { role: 'gingiva', confidence: .98, reason: 'nome contém marcador de gengiva/mucosa', visible: true, opacity: .72 };
  }
  if (has(/mandibula|mandible|maxila|maxilla|osso|bone|cortical|alveolar/) && !name.includes('nervo')) {
    return { role: 'bone', confidence: .94, reason: 'nome contém marcador de osso/arcada', visible: true, opacity: 1 };
  }
  if (name === 'md.stl') {
    const pairedReference = names.includes('mandibula enviar.stl');
    return { role: pairedReference ? 'variant' : 'bone', confidence: .82, reason: pairedReference ? 'MD.stl pareado com a arcada enviada' : 'MD.stl tratado como referência óssea', visible: !pairedReference, opacity: 1 };
  }
  if (name === 'nervo.stl') {
    const pairedNerve = names.includes('nervo 1.stl') || names.includes('nervo 2.stl');
    return { role: pairedNerve ? 'variant' : 'nerve', confidence: .92, reason: pairedNerve ? 'nervo de comparação pareado' : 'nome corresponde a nervo', visible: !pairedNerve, opacity: 1 };
  }
  if (name === 'nervo 1.stl' || name === 'nervo 2.stl') return { role: 'nerve', confidence: .98, reason: 'nome corresponde à camada de nervo', visible: true, opacity: 1 };
  if (name.startsWith('gengiva')) return { role: 'gingiva', confidence: .9, reason: 'prefixo do arquivo corresponde à gengiva', visible: true, opacity: .42 };
  if (name.startsWith('protese')) return { role: 'prosthesis', confidence: .9, reason: 'prefixo do arquivo corresponde à prótese', visible: true, opacity: .82 };
  if (name.startsWith('parafusos')) return { role: 'fasteners', confidence: .9, reason: 'prefixo do arquivo corresponde aos fixadores', visible: true, opacity: 1 };
  if (has(/arcada|arch|scan|intraoral|referencia|reference/)) return { role: 'reference', confidence: .72, reason: 'nome sugere uma arcada de referência', visible: true, opacity: 1 };
  if (names.length === 1) return { role: 'reference', confidence: .45, reason: 'única malha válida disponível; confirme se é a arcada de referência', visible: true, opacity: 1 };
  return { role: 'other', confidence: .15, reason: 'nome sem marcador anatômico; confirme o tipo', visible: true, opacity: 1 };
}
