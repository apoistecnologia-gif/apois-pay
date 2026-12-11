// Canonical JSON for synthetic inputs; legacy rows retain the old exact-order hash.
import {createHash} from 'node:crypto';
const hash=s=>createHash('sha256').update(s).digest('hex');
export const legacyFingerprint=v=>hash(JSON.stringify(v));
function canonical(v){if(v===null||typeof v!=='object')return v;if(Array.isArray(v))return v.map(canonical);return Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])]));}
export const canonicalFingerprint=v=>hash(JSON.stringify(canonical(JSON.parse(JSON.stringify(v)))));
export const fingerprintMatches=(stored,input,legacy=false)=>stored===(legacy?legacyFingerprint(input):canonicalFingerprint(input));
export const policyKeys=['version','graceMs','waitMs','centsPerKm','centsPerMinute','capCents','reviewMs'];
export function policySnapshot(p){return Object.fromEntries(policyKeys.map(k=>[k,p[k]]));}
// Old rows have no recorded parameters. Use the explicitly documented HML transition
// fallback for new deadlines only, not a fabricated historical policy.
export function reviewWindow(o){return o.policySnapshot?.reviewMs??86400000;}
