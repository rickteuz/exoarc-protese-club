import test from 'node:test';
import assert from 'node:assert/strict';

test('accepts a generation request while its geometry module is loading',async()=>{
  const oldMessage=globalThis.onmessage,oldPost=globalThis.postMessage,oldSelf=globalThis.self;
  const listeners=new Map();
  let reply;
  try{
    globalThis.onmessage=null;
    globalThis.self={addEventListener:(name,handler)=>listeners.set(name,handler)};
    globalThis.postMessage=value=>{reply=value;};
    await import('./plate-worker.js?v=29&rev=worker-test');
    assert.equal(typeof globalThis.onmessage,'function');
    await globalThis.onmessage({data:{id:7,input:{points:[-15,0,15].map(x=>({position:[x,0,0],normal:[0,1,0],role:'fixation'})),width:5,thickness:2,hole:3,offset:1,supportHeight:4}}});
    assert.equal(reply.id,7);
    assert.equal(reply.error,undefined);
    assert(reply.result?.triangles>0);
  }finally{globalThis.onmessage=oldMessage;globalThis.postMessage=oldPost;if(oldSelf===undefined)delete globalThis.self;else globalThis.self=oldSelf;}
});
