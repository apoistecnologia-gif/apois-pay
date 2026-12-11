// Optional local-only scheduler; retries atomic simulator drain, never external financial calls.
export function createSimulatorWorker({store,intervalMs=1000,maxBackoffMs=30000,onFailure=()=>{}}={}){
  if(typeof store?.drain!=='function'||!Number.isInteger(intervalMs)||intervalMs<100||intervalMs>30000||!Number.isInteger(maxBackoffMs)||maxBackoffMs<intervalMs||maxBackoffMs>120000)throw new Error('Configuração de worker inválida');
  let timer=null,running=false,stopped=true,active=null,failures=0,processed=0,lastFailureAt=null;
  const schedule=ms=>{if(!stopped){timer=setTimeout(()=>{timer=null;void tick();},ms);timer.unref?.();}};
  async function tick(){
    if(stopped||running)return;
    running=true;
    active=(async()=>{
      let delay=intervalMs;
      try{const job=await store.drain();if(job)processed++;failures=0;}
      catch{failures++;lastFailureAt=new Date().toISOString();delay=Math.min(maxBackoffMs,intervalMs*2**Math.min(failures,16));try{onFailure();}catch{}}
      finally{running=false;schedule(delay);}
    })();
    await active;
  }
  return Object.freeze({
    start(){if(!stopped)return;stopped=false;schedule(intervalMs);},
    async stop(){stopped=true;if(timer)clearTimeout(timer);timer=null;await active;},
    status(){return {enabled:!stopped,running,consecutiveFailures:failures,processed,lastFailureAt,mode:'simulation_only'};}
  });
}
