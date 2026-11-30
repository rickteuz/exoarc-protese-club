export function createWorkbenchHistory(limit=100){
  let undo=[],redo=[];
  return {
    get canUndo(){return undo.length>0;},
    get canRedo(){return redo.length>0;},
    record(before,after){
      if(JSON.stringify(before)===JSON.stringify(after))return;
      undo.push(structuredClone({before,after}));
      if(undo.length>limit)undo.shift();
      redo=[];
    },
    undo(){const entry=undo.pop();if(!entry)return null;redo.push(entry);return structuredClone(entry.before);},
    redo(){const entry=redo.pop();if(!entry)return null;undo.push(entry);return structuredClone(entry.after);},
    clear(){undo=[];redo=[];}
  };
}
