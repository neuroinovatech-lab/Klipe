const test=require('node:test');
const assert=require('node:assert/strict');
const {command}=require('../public/klipe-delivery.js');
test('MIDI de transporte ignora soltura e outros eventos',()=>{
 assert.deepEqual([60,61,62,63].map(n=>command([0x93,n,100])),['home','play','prev','next']);
 for(const msg of [[0x90,60,0],[0x80,60,127],[0xb0,60,90],[0x90,70,45]])assert.equal(command(msg),null);
});
