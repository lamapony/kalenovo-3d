import * as THREE from 'three/webgpu';
import { inBuilding } from './buildings.js';
import { createFenceIndex, stepMovement } from './playerMove.js';
import { createTouchControls } from './touchControls.js';

export function createWalkControls(camera, canvas, meta, ground, buildings, { onReset, inspect, fences = [], radius = .35, houseMargin = .45, dynamicBlockers } = {}) {
  const keys=new Set(), euler=new THREE.Euler(0,0,0,'YXZ');
  const spawn=meta.defaultSpawn, limit=meta.halfSizeM-12;
  let dragging=false, pointerId=null, yaw=0, pitch=0, eye=1.6; // walker eye height (m)
  function applyLook(){ euler.set(pitch,yaw,0); camera.quaternion.setFromEuler(euler); }
  function reset(){
    keys.clear();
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
  const touch=createTouchControls(canvas,{onLook:look});
  canvas.addEventListener('pointerdown',event=>{
    if(event.button!==0 || event.pointerType==='touch') return;
    canvas.focus();
    if(document.pointerLockElement===canvas) return;
    dragging=true; pointerId=event.pointerId; canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener('pointerup',()=>{dragging=false;pointerId=null;});
  canvas.addEventListener('pointercancel',()=>{dragging=false;pointerId=null;});
  canvas.addEventListener('lostpointercapture',()=>{dragging=false;pointerId=null;});
  document.addEventListener('pointermove',event=>{
    if(document.pointerLockElement===canvas || (dragging && event.pointerId===pointerId)) look(event.movementX,event.movementY);
  });
  document.addEventListener('pointerlockerror',()=>{
    document.querySelector('#look-hint').textContent='Удерживайте мышь и тяните, чтобы осмотреться';
  });
  document.addEventListener('pointerlockchange',()=>{
    dragging=false; keys.clear(); document.body.classList.toggle('locked',document.pointerLockElement===canvas);
    document.querySelector('#look-hint').textContent=document.pointerLockElement===canvas ? 'Esc освобождает курсор' : 'Можно зажать и тянуть мышью · Esc освобождает курсор';
  });
  document.addEventListener('keydown',event=>{
    if(event.target instanceof HTMLButtonElement && ['Enter','Space'].includes(event.code)) return;
    if(['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Space'].includes(event.code)) event.preventDefault();
    keys.add(event.code);
    if(event.code==='KeyR' && !event.repeat) reset();
  });
  document.addEventListener('keyup',event=>keys.delete(event.code));
  window.addEventListener('blur',()=>{keys.clear();dragging=false;});
  document.addEventListener('visibilitychange',()=>keys.clear());
  const fenceIndex=createFenceIndex(fences);
  const blockedPoint=(x,z,m)=>buildings.some(r=>inBuilding(x,z,r,m));
  reset();
  return {
    reset,
    async lock(){
      if(touch.enabled){ touch.start(); return; }
      canvas.focus();
      try {
        if(!canvas.requestPointerLock) throw new Error('Pointer lock unavailable');
        await canvas.requestPointerLock();
      } catch {
        document.querySelector('#look-hint').textContent='Удерживайте мышь и тяните, чтобы осмотреться';
      }
    },
    update(dt){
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
      camera.position.y=ground(camera.position.x,camera.position.z)+eye;
    }
  };
}
