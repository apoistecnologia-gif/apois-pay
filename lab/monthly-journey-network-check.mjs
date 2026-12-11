// Fixed Linux procfs check: no socket creation, fail closed on unexpected rows.
export function assertLoopbackOnly(text){
 if(typeof text!=='string'||text.length>16384)throw Error('Inventário de rede inválido');
 const lines=text.trimEnd().split('\n');
 if(lines.length!==3||!/^Inter-\|/.test(lines[0].trimStart())||!/^face\s*\|/.test(lines[1].trimStart())||
    !/^\s*lo:\s+\d+(?:\s+\d+){15}\s*$/.test(lines[2]))
  throw Error('Namespace fictício não está restrito a loopback');
}
