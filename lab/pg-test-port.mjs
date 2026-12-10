// Test-only configuration. Never accepts a database URL or hostname.
export function pgTestPort(env=process.env){
 const v=env.APOIS_PAY_PG_TEST_PORT;
 if(v===undefined){
  if(env.GITHUB_ACTIONS==='true')throw Error('Missing disposable PostgreSQL runner port');
  return 55432;
 }
 if(typeof v!=='string'||! /^(?:[1-9][0-9]{0,4})$/.test(v)||Number(v)>65535)throw Error('Invalid disposable PostgreSQL runner port');
 return Number(v);
}
