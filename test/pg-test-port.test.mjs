import test from 'node:test';
import assert from 'node:assert/strict';
import {pgTestPort} from '../lab/pg-test-port.mjs';
test('test-only PostgreSQL port supports GitHub dynamic binding and fails closed',()=>{
 assert.equal(pgTestPort({}),55432);
 assert.equal(pgTestPort({GITHUB_ACTIONS:'true',APOIS_PAY_PG_TEST_PORT:'43219'}),43219);
 assert.throws(()=>pgTestPort({GITHUB_ACTIONS:'true'}));
 for(const p of ['','0','01','65536','-1','5432.0','localhost:5432',' 5432',5432])assert.throws(()=>pgTestPort({APOIS_PAY_PG_TEST_PORT:p}));
});
