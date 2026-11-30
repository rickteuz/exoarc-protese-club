import { provisionLocalOperator } from './operations-local-auth.mjs';

const parts = [];
let length = 0;
for await (const chunk of process.stdin) {
  length += chunk.length;
  if (length > 1026) throw new Error('Senha local excede o tamanho aceito.');
  parts.push(chunk);
}
const secret = Buffer.concat(parts).toString('utf8').replace(/\r?\n$/, '');
try {
  await provisionLocalOperator(process.argv[2] || '', secret);
  console.log('Credencial local configurada.');
} catch (error) {
  console.error(error.code === 'EEXIST' ? 'Já existe uma credencial local.' : 'Não foi possível configurar a credencial local.');
  process.exitCode = 1;
}
