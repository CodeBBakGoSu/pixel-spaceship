import test from 'node:test';
import assert from 'node:assert/strict';
import { Matrix4 } from 'three';
import { WingVisuals } from '../src/wing-visuals.ts';

const point = (id, kind, x, z) => ({id,kind,hp:10,x,z,alt:120,yaw:0,bank:0});
const state = (tick, enemies) => ({tick, enemies, boss:null});
const batch = v => v.group.getObjectByName('Weapon ports and contact sparks');

test('warning attaches to the selected battery and changes sides with the aircraft heading', () => {
  const v = new WingVisuals(), gunship = point(2,'bomber',30,80);
  Object.assign(gunship,{batterySide:1,tell:{kind:'gun',started:10,until:50}});
  const sample = new Matrix4();
  for (const [yaw, side] of [[0,1],[Math.PI,-1]]) {
    gunship.yaw = yaw;
    v.update(state(30,[gunship]),undefined,false);
    assert.equal(batch(v).count,1);
    batch(v).getMatrixAt(0,sample);
    assert.ok((sample.elements[12]-gunship.x)*side>6);
  }
  delete gunship.tell;
  v.update(state(50,[gunship]),undefined,false);
  assert.equal(batch(v).count,0);
  v.dispose();
});

test('only a live electrode pair renders its single segment chain, with visible gaps before discharge', () => {
  const v = new WingVisuals(), a=point(1,'electrode',-12,0), b=point(2,'electrode',12,0);
  for (const [e,mate] of [[a,b],[b,a]]) e.wingAttack={phase:'approach',mateId:mate.id};
  v.update(state(1,[a,b]),undefined,false);
  assert.equal(batch(v).count,0);
  for (const phase of ['warning','active']) {
    a.wingAttack.phase=b.wingAttack.phase=phase;
    v.update(state(22,[a,b]),undefined,false);
    assert.equal(batch(v).count,4+(phase==='warning'?6:12));
  }
  b.hp=0;
  v.update(state(25,[a,b]),undefined,false);
  assert.equal(batch(v).count,2);
  v.dispose();
});

test('armor splits at the kill position and survives beyond the short spark', () => {
  const v=new WingVisuals(), pos={x:24,z:-18,alt:112};
  v.defeat(4,'aegis',20,pos,Math.PI/2);
  v.impact({kind:'hit',actorId:4,tick:20,position:pos});
  v.update(state(20,[]),undefined,false);
  const fragments=v.group.children.filter(c=>c.name==='aegis hull fragment');
  assert.equal(fragments.length,3);
  assert.ok(fragments.every(c=>c.count===1 && c.geometry.index.count>6));
  assert.equal(batch(v).count,3);
  const initial=new Matrix4();fragments[0].getMatrixAt(0,initial);
  assert.ok(Math.abs(initial.elements[12]-24)<12 && Math.abs(initial.elements[14]-18)<12);
  v.update(state(50,[]),undefined,false);
  assert.equal(batch(v).count,0);
  assert.ok(fragments.every(c=>c.count===1));
  v.update(state(90,[]),undefined,false);
  assert.ok(fragments.every(c=>!c.visible));
  v.dispose();
});
