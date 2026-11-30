import test from 'node:test';
import assert from 'node:assert/strict';
import {createWorkbenchHistory} from './workbench-history.mjs';
test('restores partial measurements, completed marks and their view without sharing mutable state',()=>{
  const h=createWorkbenchHistory(),before={kind:'axial',pending:[[.1,.2]],marks:[]},after={kind:'axial',pending:[],marks:[{points:[[.1,.2],[.3,.4]]}]};
  h.record(before,after);after.marks[0].points[0][0]=99;
  assert.deepEqual(h.undo(),before);
  const restored=h.redo();assert.equal(restored.marks[0].points[0][0],.1);
  restored.marks=[];h.undo();assert.equal(h.redo().marks.length,1);
});
test('new edits discard redo while no-op actions preserve it',()=>{
  const h=createWorkbenchHistory();h.record({n:0},{n:1});h.undo();
  h.record({n:0},{n:0});assert.ok(h.canRedo);
  h.record({n:0},{n:2});assert.equal(h.canRedo,false);assert.equal(h.redo(),null);
});
test('clearing an exam removes all undo and redo entries',()=>{
  const h=createWorkbenchHistory();h.record({curve:[]},{curve:[[1,2,3]]});h.undo();h.clear();
  assert.equal(h.canUndo,false);assert.equal(h.canRedo,false);assert.equal(h.undo(),null);
});
test('history is bounded and preserves the latest reference states',()=>{
  const h=createWorkbenchHistory(2);for(let i=0;i<3;i++)h.record({revision:i},{revision:i+1});
  assert.deepEqual(h.undo(),{revision:2});assert.deepEqual(h.undo(),{revision:1});assert.equal(h.undo(),null);
});
