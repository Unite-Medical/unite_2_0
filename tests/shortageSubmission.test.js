import test from 'node:test';
import assert from 'node:assert/strict';
import { shortageRequest, sendShortageRequest } from '../src/lib/shortageSubmission.js';
import { planSourcingRequest } from '../api/sourcing/request.js';
const fixture = {text:'12 boxes nitrile gloves large\nstrep A test x10', substitutes:'Only item ABC', email:'test@example.test', org:'Test facility',count:2};
test('public shortage submissions preserve the original list and approvals and create a sourced task in the server plan', async () => {
  const input = shortageRequest(fixture);
  const id = await sendShortageRequest(input, {}, async (url, options) => {
    assert.equal(url,'/api/sourcing/request');
    assert.equal(options.method,'POST');
    const plan = planSourcingRequest({input:JSON.parse(options.body)});
    assert.ok(plan.ok);
    assert.equal(plan.task.ref_id,plan.request.id);
    assert.equal(plan.outbox.ref_id,plan.request.id);
    assert.equal(plan.request.contact_email, fixture.email);
    assert.ok(plan.request.product_description.includes(fixture.text));
    assert.ok(plan.request.product_description.includes(fixture.substitutes));
    assert.ok(plan.request.product_description.includes('Contact email: ' + fixture.email));
    assert.ok(plan.outbox.body.includes(fixture.email));
    return Response.json({ok:true,request:{id:plan.request.id}},{status:201});
  });
  assert.match(id,/^src_/);
});
test('no success on failed responses, missing receipts or network errors', async () => {
  for (const send of [async()=>Response.json({ok:true}),async()=>Response.json({ok:false}),async()=>Response.json({ok:true,request:{id:'src_'+'1'.repeat(24)}},{status:500}),async()=>new Response('invalid'),async()=>{throw Error('offline');}])
    await assert.rejects(sendShortageRequest(shortageRequest(fixture),{},send));
});
test('a retry after failure keeps its key; fresh and changed requests use a fresh key', async () => {
  const attempt = {}, keys = [];
  let failOnce = true;
  const send = async (_, o) => {
    keys.push(JSON.parse(o.body).idempotency_key);
    if (failOnce) { failOnce = false; throw Error('lost response'); }
    return Response.json({ ok: true, request: { id: 'src_' + 'a'.repeat(24) } });
  };
  await assert.rejects(sendShortageRequest(shortageRequest(fixture), attempt, send));
  await sendShortageRequest(shortageRequest(fixture), attempt, send);
  await sendShortageRequest(shortageRequest(fixture), attempt, send);
  failOnce = true;
  await assert.rejects(sendShortageRequest(shortageRequest(fixture), attempt, send));
  await sendShortageRequest(shortageRequest({ ...fixture, text: 'new list' }), attempt, send);
  assert.equal(keys[0], keys[1]);
  assert.notEqual(keys[1], keys[2]);
  assert.notEqual(keys[3], keys[4]);
});
test('oversize submissions are rejected without dropping lines',()=>{
  for(const text of ['item\n'.repeat(201),'x'.repeat(20001)])assert.throws(()=>shortageRequest({...fixture,text}));
});
