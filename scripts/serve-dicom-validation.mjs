// Isolated local UI harness. It never loads patient accounts or the cloud
// persistence bundle. All non-document requests use the normal server's
// existing file allowlist; no additional filesystem routes are exposed.
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
const html=(await readFile(new URL('../index.html',import.meta.url),'utf8'))
  .replace(/<script>[\s\S]*?<\/script>/,'')
  .replace(/<script type="module" src="\.\/editor-case\.bundle\.js[^\"]*"><\/script>/,'')
  .replace('<title>','<title>VALIDAÇÃO LOCAL · ');
createServer(async(req,res)=>{
  if(!['GET','HEAD'].includes(req.method)){res.writeHead(405).end();return;}
  if(req.url==='/'||req.url==='/index.html'){
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'}).end(req.method==='HEAD'?'':html);return;
  }
  try{
    const upstream=await fetch('http://127.0.0.1:4175'+req.url,{redirect:'error'});
    res.writeHead(upstream.status,{'Content-Type':upstream.headers.get('content-type')||'application/octet-stream','Cache-Control':'no-store'});
    res.end(req.method==='HEAD'?undefined:Buffer.from(await upstream.arrayBuffer()));
  }catch{res.writeHead(502).end();}
}).listen(4183,'127.0.0.1',()=>console.log('Isolated DICOM validation: http://127.0.0.1:4183/'));
