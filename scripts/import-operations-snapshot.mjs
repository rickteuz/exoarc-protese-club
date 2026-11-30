import { randomUUID } from 'node:crypto';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { isOperationsSnapshot, operationsSnapshotPath } from './operations-local-data.mjs';

const chunks = [];
let length = 0;
for await (const chunk of process.stdin) {
  length += chunk.length;
  if (length > 16 * 1024 * 1024) throw new RangeError('Consulta administrativa muito grande.');
  chunks.push(chunk);
}

const snapshot = JSON.parse(Buffer.concat(chunks).toString('utf8').replace(/^\uFEFF/, ''));
if (!isOperationsSnapshot(snapshot)) throw new Error('Consulta inválida ou de outro projeto.');
await mkdir(dirname(operationsSnapshotPath), { recursive: true, mode: 0o700 });
const temporaryPath = operationsSnapshotPath + '.' + randomUUID() + '.tmp';
try {
  await writeFile(temporaryPath, JSON.stringify(snapshot), { flag: 'wx', mode: 0o600 });
  await rename(temporaryPath, operationsSnapshotPath);
} finally {
  await rm(temporaryPath, { force: true });
}
console.log('Consulta administrativa de ExoHG importada.');
