// Uma GPU por vez. O fechamento do processo libera a próxima vaga.
const fs=require('node:fs'),crypto=require('node:crypto'),path=require('node:path');
module.exports=function queue(){
  const pending=[];
  let active;
  function cleanup(job){
    try{fs.unlinkSync(job.snapshot)}catch(e){console.warn('Snapshot do render',e.message)}
    delete job.start;delete job.childProcess;
  }
  function pump(){
    if(active||!pending.length)return;
    const job=active=pending.shift();
    job.status='running';job.startedAt=Date.now();
    const finish=()=>{
      if(active!==job)return;
      cleanup(job);active=null;pump();
    };
    const fail=e=>{job.error=e.message;job.status='error'};
    try{
      const child=job.childProcess=job.start(job.snapshot);
      child.once('error',fail);
      child.once('close',finish);
    }catch(e){fail(e);finish()}
  }
  return {
    position:j=>pending.indexOf(j)+1,
    get busy(){return !!active||pending.length>0},
    add(job,key,config,dest,start){
      const file=path.resolve(dest).toLowerCase();
      if([active,...pending].some(j=>j&&(j.key===key||j.file===file)))return false;
      const snapshot=path.join(path.dirname(config),'.forge-'+crypto.randomUUID()+'.json');
      fs.copyFileSync(config,snapshot,fs.constants.COPYFILE_EXCL);
      Object.assign(job,{key,file,snapshot,start,status:'queued',startedAt:null});
      pending.push(job);pump();return true;
    },
    cancel(job){
      if(!job)return false;
      const i=pending.indexOf(job);
      if(i>=0){pending.splice(i,1);cleanup(job)}
      else {
        if(job!==active||job.status!=='running')return false;
        const c=job.childProcess;
        if(process.platform==='win32'&&Number.isInteger(c.pid)){
          // Incluir os codificadores e workers da árvore deste render.
          const r=require('node:child_process').spawnSync('taskkill.exe',['/PID',String(c.pid),'/T','/F'],{windowsHide:true,timeout:8000});
          if(r.status!==0&&c.exitCode===null){
            try{process.kill(c.pid,0);return false}catch(e){if(e.code!=='ESRCH')return false}
          }
        }else if(!c.kill())return false;
      }
      job.status='cancelled';return true;
    }
  };
};
