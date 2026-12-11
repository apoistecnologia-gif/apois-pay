import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
test('PAY165 installed-pilot probe syntax only; no VPS execution',()=>{
 const file=new URL('../scripts/probe-monthly-pilot-vps.sh',import.meta.url);
 const content=readFileSync(file,'utf8');
 const bash=spawnSync('bash',['-n',file.pathname],{encoding:'utf8'});
 assert.equal(bash.status,0,bash.stderr);
 const source=content.split("<<'PROBE_PY'\n")[1].split('\nPROBE_PY\n')[0];
 const py=spawnSync('python3',['-I','-c','import sys; compile(sys.stdin.read(), "<probe>", "exec")'],{input:source,encoding:'utf8'});
 assert.equal(py.status,0,py.stderr);
 assert.ok(content.includes('http.client.HTTPConnection("127.0.0.1",3216,timeout=5)'));
 assert.ok(content.includes('PAY165_PILOT_HTTP_PROBE_OK_NO_FINANCIAL_WRITES'));
});
