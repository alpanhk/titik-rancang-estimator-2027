import test from "node:test";
import assert from "node:assert/strict";
import data from "./mapping-cases.json";
import { resolvePrices } from "../../src/domain/catalogMatch";

const scope = { period:"2026", source:"test", version:data.version };
const catalog = {...data, observations:data.observations.map(o=>({...o,...scope}))};
for(const c of data.cases) test(c.id,()=>{
  const result = resolvePrices(catalog,{...scope,...c});
  assert.equal(result.state,c.expect);
  if(c.directPerUnit) assert.equal(result.rows[0].directPerUnit,c.directPerUnit);
  if(c.effective) assert.equal(result.decisions[0].effective,c.effective);
  if(c.expectedRangeDecisions){
    const ranges=result.decisions.filter(d=>d.reason==="Rentang harga");
    assert.equal(ranges.length,1);
    assert.deepEqual(ranges[0].rowIds,["SYN-A","SYN-B"]);
    assert.equal(result.rows[0].directPerUnit,null);
  }
});
const q={...scope,region:"A",verified:true,policy:"max",resource:"SYN-M"};
test("manual dan terkunci",()=>{
  assert.equal(resolvePrices(catalog,{...q,pin:7,override:8}).decisions[0].effective,8);
  assert.equal(resolvePrices(catalog,{...q,pin:7}).decisions[0].effective,7);
});
test("tolak konteks salah dan harga tidak sah",()=>{
  for(const change of [{source:"x"},{period:"x"},{version:"x"},{override:0},{verified:false},{spec:"T2"},{policy:"x"}])
    assert.notEqual(resolvePrices(catalog,{...q,...change}).state,"ready");
});
