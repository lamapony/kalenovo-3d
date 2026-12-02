import { test } from 'node:test';
import assert from 'node:assert/strict';

function distanceSq(x, z, a, b) {
  const dx=b[0]-a[0], dz=b[1]-a[1], length=dx*dx+dz*dz;
  const t=length ? Math.max(0,Math.min(1,((x-a[0])*dx+(z-a[1])*dz)/length)) : 0;
  return (x-a[0]-t*dx)**2+(z-a[1]-t*dz)**2;
}

function oldRule(ox, oz, x, z, fences, radius=.35) {
  return fences.some(({a,b})=>{
    const d=distanceSq(x,z,a,b);
    return d<radius*radius && d<distanceSq(ox,oz,a,b);
  });
}

function random(seed) {
  return ()=>{ seed=(Math.imul(seed,1664525)+1013904223)>>>0; return seed/4294967296; };
}

function oldMove(pos, dx, dz, fences, radius=.35, maxStep=.4) {
  let {x,z}=pos;
  const steps=Math.max(1,Math.ceil(Math.hypot(dx,dz)/maxStep));
  for(let i=0;i<steps;i++){
    const nx=x+dx/steps;
    if(!oldRule(x,z,nx,z,fences,radius)) x=nx;
    const nz=z+dz/steps;
    if(!oldRule(x,z,x,nz,fences,radius)) z=nz;
  }
  return {x,z};
}

const fence=[{a:[0,-10],b:[0,10]}];

test('old rule: seeded sprint movements with 0.4 m substeps', t=>{
  const rng=random(247); let crosses=0, outsideCrosses=0;
  for(let i=0;i<10000;i++){
    const pos={x:.001+rng()*2,z:(rng()-.5)*8};
    const angle=(rng()-.5)*Math.PI, distance=.5+rng()*4;
    const end=oldMove(pos,-Math.cos(angle)*distance,Math.sin(angle)*distance,fence);
    if(end.x<0){ crosses++; if(pos.x>=.35) outsideCrosses++; }
  }
  t.diagnostic(`old rule crossed ${crosses}/10000; ${outsideCrosses} started outside the radius`);
  assert.ok(crosses>0);
  assert.equal(outsideCrosses,0);
});

import { createFenceIndex, stepMovement } from '../src/playerMove.js';

const index=createFenceIndex(fence);
const move=(pos,dx,dz,options={})=>stepMovement(pos,dx,dz,{limit:100,fenceIndex:index,...options});

test('zero and free movement preserve the input', ()=>{
  const pos={x:2,z:3};
  assert.deepEqual(move(pos,0,0),pos);
  const free=stepMovement(pos,1,-2,{limit:100});
  assert.ok(Math.abs(free.x-3)<1e-12 && Math.abs(free.z-1)<1e-12);
  assert.deepEqual(pos,{x:2,z:3});
});

test('slides along a fence and moves away from inside its radius', ()=>{
  const result=move({x:.5,z:0},-1,2);
  assert.ok(result.x>=.35 && result.x<.5);
  assert.ok(Math.abs(result.z-2)<1e-12);
  assert.deepEqual(move({x:.1,z:0},.2,0),{x:.30000000000000004,z:0});
  assert.equal(index.blockedMove(.1,0,-.3,0,.35),true);
  assert.equal(oldRule(.1,0,-.3,0,fence),false);
});

test('touching, endpoints, corners, and long grid-spanning moves are blocked', ()=>{
  const corner=createFenceIndex([{a:[0,0],b:[0,12]},{a:[0,0],b:[12,0]}],2);
  assert.equal(corner.blockedMove(-8,6,8,6,.35),true);
  assert.equal(corner.blockedMove(-1,0,0,0,.35),true);
  assert.equal(corner.blockedMove(-1,-1,1,1,.35),true);
  assert.equal(corner.blockedMove(5,-1,5,1,.35),true);
  const near=createFenceIndex([{a:[6,6],b:[6,7]}],6);
  assert.equal(near.blockedMove(4,5.9,5.8,5.9,.35),true);
  const result=stepMovement({x:-1,z:-1},3,3,{limit:100,fenceIndex:corner,maxStep:2});
  assert.ok(result.x<0 || result.z<0);
});

test('seeded sprint paths do not cross a fence, including inside the radius', ()=>{
  const rng=random(247);
  for(let i=0;i<10000;i++){
    const pos={x:.001+rng()*2,z:(rng()-.5)*8};
    const angle=(rng()-.5)*Math.PI, distance=.5+rng()*4;
    const result=move(pos,-Math.cos(angle)*distance,Math.sin(angle)*distance);
    assert.ok(result.x>0,`crossed in case ${i}`);
  }
});

test('clamps to world limits and blocks buildings with the supplied margin', ()=>{
  assert.deepEqual(stepMovement({x:0,z:0},20,-20,{limit:2}),{x:2,z:-2});
  const margins=[];
  const blockedPoint=(x,z,m)=>{ margins.push(m); return x>=1-m && z>=-1-m && z<=1+m; };
  const result=stepMovement({x:0,z:0},2,1,{limit:10,houseMargin:.2,blockedPoint});
  assert.ok(result.x<.8);
  assert.ok(result.z>0);
  assert.ok(margins.every(m=>m===.2));
});

test('small radius and large explicit substeps still prevent crossing', ()=>{
  const small=move({x:.1,z:0},-.4,0,{radius:.28,maxStep:1});
  assert.equal(small.x,.1);
  assert.equal(oldRule(.1,0,-.3,0,fence,.28),false);
  const away=move({x:.1,z:0},.1,0,{radius:.28});
  assert.equal(away.x,.2);
  const near=move({x:.5,z:0},-.5,0,{radius:.28});
  assert.ok(near.x>=.28);
});

test('movement is deterministic', ()=>{
  const input={x:1,z:2}, options={limit:10,fenceIndex:index};
  assert.deepEqual(stepMovement(input,-2,3,options),stepMovement(input,-2,3,options));
});

const circle=(x,z)=>x*x+z*z<1;

test('dynamic circle blocks entry', ()=>{
  const result=stepMovement({x:-2,z:0},2,0,{limit:10,dynamicBlocked:circle});
  assert.ok(result.x<=-1);
  assert.equal(result.z,0);
});

test('dynamic circle permits movement outside it', ()=>{
  const result=stepMovement({x:-2,z:2},4,0,{limit:10,dynamicBlocked:circle});
  assert.ok(Math.abs(result.x-2)<1e-12);
  assert.equal(result.z,2);
});

test('player can leave a dynamic blocker and cannot reenter', ()=>{
  const options={limit:10,dynamicBlocked:circle};
  const out=stepMovement({x:0,z:0},2,0,options);
  assert.ok(Math.abs(out.x-2)<1e-12);
  const back=stepMovement(out,-2,0,options);
  assert.ok(back.x>=1);
});

test('dynamic blockers work with fences and buildings', ()=>{
  const fenceIndex=createFenceIndex([{a:[-3,-2],b:[-3,2]}]);
  const blockedPoint=(x,z)=>x>=2 && Math.abs(z)<1;
  const options={limit:10,fenceIndex,blockedPoint,dynamicBlocked:circle};
  assert.ok(stepMovement({x:-2,z:0},2,0,options).x<=-1);
  assert.ok(stepMovement({x:-2,z:0},-2,0,options).x>-3);
  assert.ok(stepMovement({x:1.5,z:0},2,0,options).x<2);
});

test('slides along a dynamic blocker', ()=>{
  const result=stepMovement({x:-1.1,z:0},1,2,{limit:10,dynamicBlocked:circle});
  assert.ok(result.z>1.9);
  assert.ok(result.x<-.1);
  assert.equal(circle(result.x,result.z),false);
});

test('omitting dynamic blocker preserves movement', ()=>{
  const options={limit:10,fenceIndex:index,blockedPoint:(x,z)=>x>5 && z>5};
  const pos={x:2,z:1};
  assert.deepEqual(stepMovement(pos,-1,2,options),
    stepMovement(pos,-1,2,{...options,dynamicBlocked:()=>false}));
});
