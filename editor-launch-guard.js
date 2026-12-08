(() => {
  const patientId = new URLSearchParams(location.search).get('patient');
  let launch = null;
  try { launch = JSON.parse(sessionStorage.getItem('exoArcPatientLaunch') || 'null'); } catch {}
  const age = Date.now() - Number(launch?.issuedAt);
  const valid = patientId && launch?.patientId === patientId && Number.isFinite(age) && age >= 0 && age < 12 * 60 * 60 * 1000;
  if (!valid) {
    try { sessionStorage.removeItem('exoArcPatientLaunch'); } catch {}
    document.documentElement.style.display = 'none';
    location.replace('./portal.html');
  }
})();
