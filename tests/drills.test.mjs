import test from 'node:test';
import assert from 'node:assert/strict';
import {calculationItem,isCalculationCorrect} from '../dist/drills.mjs';
test('calculation drills use exact arithmetic including zero random boundary',()=>{for(const random of [()=>0,()=>0.999999,()=>0.5]){for(const kind of ['add','subtract','multiply','divide','percent']){const q=calculationItem(kind,random);assert.ok(Number.isFinite(q.answer));assert.ok(isCalculationCorrect(String(q.answer),q.answer));assert.ok(!isCalculationCorrect('',q.answer));assert.ok(!isCalculationCorrect(String(q.answer+1),q.answer));}}assert.equal(calculationItem('add',()=>0).answer,200);assert.equal(calculationItem('divide',()=>0).answer,12);assert.equal(calculationItem('percent',()=>0).answer,50);});
