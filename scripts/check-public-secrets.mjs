import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const execFileAsync = promisify(execFile);
const PLACEHOLDER = /(?:replace[-_ ]?this|your[-_ ]|example|placeholder|changeme|\$\{|<[^>]+>)/i;
const SECRET_PATTERNS = [
  { name: 'private-key', pattern: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
  { name: 'supabase-secret-key', pattern: /\bsb_secret_[A-Za-z0-9_-]{20,}\b/ },
  { name: 'stripe-live-key', pattern: /\bsk_live_[A-Za-z0-9]{16,}\b/ },
  { name: 'stripe-test-secret', pattern: /\bsk_test_[A-Za-z0-9]{16,}\b/ },
  { name: 'service-role-assignment', pattern: /\bSUPABASE_SERVICE_ROLE_KEY\s*=\s*(?!['"]?(?:$|\$\{|your|replace|example|placeholder))/i },
  { name: 'stripe-secret-assignment', pattern: /\bSTRIPE_SECRET_KEY\s*=\s*(?!['"]?(?:$|\$\{|your|replace|example|placeholder))/i },
  { name: 'r2-secret-assignment', pattern: /\bR2_(?:ACCOUNTING|RETENTION)_SECRET\s*=\s*(?!['"]?(?:$|\$\{|your|replace|example|placeholder))/i },
];

export async function trackedFiles(cwd = process.cwd()) {
  const { stdout } = await execFileAsync('git', ['ls-files', '-z'], { cwd, maxBuffer: 10 * 1024 * 1024 });
  return stdout.split('\0').filter(Boolean);
}

export async function scanTrackedFiles(cwd = process.cwd()) {
  const findings = [];
  for (const file of await trackedFiles(cwd)) {
    const base = path.basename(file);
    if (/^\.env(?:\.|$)/i.test(base) && base !== '.env.example') {
      findings.push({ file, reason: 'tracked-environment-file' });
      continue;
    }
    let content;
    try { content = await readFile(path.join(cwd, file), 'utf8'); } catch { continue; }
    for (const { name, pattern } of SECRET_PATTERNS) {
      if (pattern.test(content) && !(base === '.env.example' && PLACEHOLDER.test(content))) {
        findings.push({ file, reason: name });
      }
    }
  }
  return findings;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const findings = await scanTrackedFiles();
  if (findings.length) {
    console.error('Potential public secrets found in tracked files:');
    for (const finding of findings) console.error(`- ${finding.file}: ${finding.reason}`);
    process.exitCode = 1;
  } else {
    console.log('No tracked environment files or production secret patterns found.');
  }
}
