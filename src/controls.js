import * as THREE from 'three/webgpu';
import { inRect as inBuilding } from './village/plan.js'; // same test as buildings.js inBuilding
import { createFenceIndex, stepMovement } from './playerMove.js';
import { createTouchControls } from './touchControls.js';
import { helpGate } from './help.js';
import { createJumpState, requestJump, stepJump } from './life/dog/jump.js';

// Walker jump (Space): the dog's arc (life/dog/jump.js), lower; the eye dips a little on the
// crouch and the landing. Horizontal moves keep the same collision step in the air.
const WALKER_JUMP = Object.freeze({ height: .45, air: .5, crouch: .07, land: .18, cooldown: .25, minCarry: 0, airTurn: 1, pitchUp: 0, pitchDown: 0, crouchSquash: .5, landSquash: .8 });
const EYE_DIP = .12, STANDING = Object.freeze({ speed: 0, wantsMove: false });

export function createWalkControls(camera, canvas, meta, ground, buildings, { onReset, onLand, inspect, fences = [], radius = .35, houseMargin = .45, dynamicBlockers, doc = globalThis.document, win = globalThis.window } = {}) {
  const keys=new Set(), euler=new THREE.Euler(0,0,0,'YXZ'), helpOpen=helpGate({doc});
  const spawn=meta.defaultSpawn, limit=meta.halfSizeM-12;
  let dragging=false, pointerId=null, yaw=0, pitch=0, eye=1.6, jumpQueued=false; // walker eye height (m)
  const jump=createJumpState();
  const intent={vx:0,vz:0}; // the wanted way (m/s), see update
  let feet=NaN; // height of the feet (m): the ground, or the jump arc above it
  function applyLook(){ euler.set(pitch,yaw,0); camera.quaternion.setFromEuler(euler); }
  function reset(){
    keys.clear(); Object.assign(jump,createJumpState()); feet=NaN; jumpQueued=false;
    if(inspect){
      // ?cam= inspection view (debugging and screenshots only).
      eye=inspect.height; camera.position.set(inspect.x,ground(inspect.x,inspect.z)+eye,inspect.z);
      yaw=THREE.MathUtils.degToRad(inspect.yaw); pitch=THREE.MathUtils.degToRad(inspect.pitch); applyLook(); onReset?.();
      return;
    }
    camera.position.set(spawn.x,ground(spawn.x,spawn.z)+eye,spawn.z);
    // Look west along the street: the DEM hills rise beyond its end and to the
    // south-west (straight south-west, yaw 2.15, the nearest house hides them).
    yaw=1.75; pitch=.05; applyLook(); onReset?.();
  }
  function look(dx,dy){ yaw-=dx*.0022; pitch=THREE.MathUtils.clamp(pitch-dy*.0022,-Math.PI/2+.04,Math.PI/2-.04); applyLook(); }
  // Touch: stick and drag to look (touchControls.js); the mouse handlers below skip touch.
  const touch=createTouchControls(canvas,{onLook:look,paused:helpOpen,doc,win});
  canvas.addEventListener('pointerdown',event=>{
    if(event.button!==0 || event.pointerType==='touch') return;
    canvas.focus();
    if(doc.pointerLockElement===canvas) return;
    dragging=true; pointerId=event.pointerId; canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener('pointerup',()=>{dragging=false;pointerId=null;});
  canvas.addEventListener('pointercancel',()=>{dragging=false;pointerId=null;});
  canvas.addEventListener('lostpointercapture',()=>{dragging=false;pointerId=null;});
  doc.addEventListener('pointermove',event=>{
    if(doc.pointerLockElement===canvas || (dragging && event.pointerId===pointerId)) look(event.movementX,event.movementY);
  });
  doc.addEventListener('pointerlockchange',()=>{
    dragging=false; keys.clear(); doc.body.classList.toggle('locked',doc.pointerLockElement===canvas);
    if(doc.pointerLockElement===canvas) doc.body.classList.toggle('nolock',false);
  });
  // Lock refused (Esc a moment ago, iframe, browser policy): the mouse hint shows a press and drag.
  doc.addEventListener('pointerlockerror',()=>doc.body.classList.toggle('nolock',true));
  doc.addEventListener('keydown',event=>{
    if(helpOpen()) return; // the help panel keeps arrows and Space for scrolling
    if(event.target instanceof win.HTMLButtonElement && ['Enter','Space'].includes(event.code)) return;
    if(['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Space'].includes(event.code)) event.preventDefault();
    keys.add(event.code);
    if(event.code==='KeyR' && !event.repeat) reset();
    if(event.code==='Space' && !event.repeat) jumpQueued=true;
  });
  doc.addEventListener('keyup',event=>keys.delete(event.code));
  // Phone jump button (#jump; style.css shows it for the walker on touch in the bark button's corner):
  // the same jump as Space on the press itself, with the dog button's rules (life/dog/controller.js):
  // not part of the canvas, so its finger never reaches the stick or look tracker; preventDefault
  // keeps focus and emulated mouse events away; a click without a press (detail 0: keyboard,
  // assistive tech) jumps too; nothing while the help panel is open.
  const jumpButton=doc.querySelector?.('#jump');
  jumpButton?.addEventListener('pointerdown',event=>{
    if(event.button>0) return;
    event.preventDefault();
    if(!helpOpen()) jumpQueued=true;
  });
  jumpButton?.addEventListener('click',event=>{ if(event.detail===0 && !helpOpen()) jumpQueued=true; });
  jumpButton?.addEventListener('contextmenu',event=>event.preventDefault());
  win.addEventListener('blur',()=>{keys.clear();dragging=false;});
  doc.addEventListener('visibilitychange',()=>keys.clear());
  const fenceIndex=createFenceIndex(fences);
  const blockedPoint=(x,z,m)=>buildings.some(r=>inBuilding(x,z,r,m));
  reset();
  return {
    reset,
    async lock(){
      if(touch.startsTouch()){ touch.start(); return; }
      canvas.focus();
      try {
        if(!canvas.requestPointerLock) throw new Error('Pointer lock unavailable');
        await canvas.requestPointerLock();
      } catch {
        // No pointer lock: dragging with the mouse still looks, the hint shows a press and drag.
        doc.body.classList.toggle('nolock',true);
      }
    },
    update(dt){
      if(helpOpen()) keys.clear(); // keys held when the help panel opened (touch pauses itself)
      let forward=Number(keys.has('KeyW')||keys.has('ArrowUp'))-Number(keys.has('KeyS')||keys.has('ArrowDown'));
      let side=Number(keys.has('KeyD')||keys.has('ArrowRight'))-Number(keys.has('KeyA')||keys.has('ArrowLeft'));
      let length=Math.hypot(forward,side), speed=(keys.has('ShiftLeft')||keys.has('ShiftRight'))?8:3.4;
      if(!length && touch.enabled){
        // Analog stick: speed follows the deflection, full deflection sprints.
        const stick=touch.drive();
        forward=stick.forward; side=stick.side; length=stick.magnitude;
        speed=stick.sprint ? 8 : 3.4*Math.max(.25,length);
      }
      if(length){
        forward/=length; side/=length;
        const dx=(-Math.sin(yaw)*forward+Math.cos(yaw)*side)*speed*dt;
        const dz=(-Math.cos(yaw)*forward-Math.sin(yaw)*side)*speed*dt;
        const next=stepMovement(camera.position,dx,dz,{limit,radius,houseMargin,blockedPoint,fenceIndex,dynamicBlocked:dynamicBlockers});
        camera.position.x=next.x; camera.position.z=next.z;
      }
      // The wanted way (m/s, kept while a body blocks it): cows and horses step aside from a push.
      intent.vx=length&&dt>0?(-Math.sin(yaw)*forward+Math.cos(yaw)*side)*speed:0;
      intent.vz=length&&dt>0?(-Math.cos(yaw)*forward-Math.sin(yaw)*side)*speed:0;
      const g=ground(camera.position.x,camera.position.z);
      if(jumpQueued){ requestJump(jump); jumpQueued=false; }
      feet=stepJump(jump,dt,Number.isFinite(feet)?feet:g,g,STANDING,WALKER_JUMP);
      if(jump.phase!=='air') feet=g;
      if(jump.landed) onLand?.({fall:jump.fall,x:camera.position.x,z:camera.position.z});
      camera.position.y=Math.max(feet,g)+eye-jump.squash*EYE_DIP;
    },
    intent,
    // The feet's height above the ground in a jump (0 on the ground).
    get lift(){ return jump.lift; }
  };
}
