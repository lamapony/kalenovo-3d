function distanceSq(x,z,a,b){
  const dx=b[0]-a[0], dz=b[1]-a[1], length=dx*dx+dz*dz;
  const t=length ? Math.max(0,Math.min(1,((x-a[0])*dx+(z-a[1])*dz)/length)) : 0;
  return (x-a[0]-t*dx)**2+(z-a[1]-t*dz)**2;
}

function intersects(a,b,c,d){
  const cross=(p,q,r)=>(q[0]-p[0])*(r[1]-p[1])-(q[1]-p[1])*(r[0]-p[0]);
  const on=(p,q,r)=>q[0]>=Math.min(p[0],r[0]) && q[0]<=Math.max(p[0],r[0]) &&
    q[1]>=Math.min(p[1],r[1]) && q[1]<=Math.max(p[1],r[1]);
  const abC=cross(a,b,c), abD=cross(a,b,d), cdA=cross(c,d,a), cdB=cross(c,d,b);
  return ((abC>0 && abD<0)||(abC<0 && abD>0)) && ((cdA>0 && cdB<0)||(cdA<0 && cdB>0)) ||
    (abC===0 && on(a,c,b)) || (abD===0 && on(a,d,b)) ||
    (cdA===0 && on(c,a,d)) || (cdB===0 && on(c,b,d));
}

export function createFenceIndex(fences,cell=6){
  const grid=new Map();
  for(const fence of fences){
    const {a,b}=fence;
    for(let gx=Math.floor(Math.min(a[0],b[0])/cell);gx<=Math.floor(Math.max(a[0],b[0])/cell);gx++)
      for(let gz=Math.floor(Math.min(a[1],b[1])/cell);gz<=Math.floor(Math.max(a[1],b[1])/cell);gz++){
        const key=`${gx},${gz}`;
        if(!grid.has(key)) grid.set(key,[]);
        grid.get(key).push(fence);
      }
  }
  return {
    blockedMove(ox,oz,x,z,radius){
      if(ox===x && oz===z) return false;
      const seen=new Set();
      for(let gx=Math.floor((Math.min(ox,x)-radius)/cell);gx<=Math.floor((Math.max(ox,x)+radius)/cell);gx++)
        for(let gz=Math.floor((Math.min(oz,z)-radius)/cell);gz<=Math.floor((Math.max(oz,z)+radius)/cell);gz++)
          for(const fence of grid.get(`${gx},${gz}`)||[]){
            if(seen.has(fence)) continue;
            seen.add(fence);
            const {a,b}=fence, end=distanceSq(x,z,a,b);
            if(intersects([ox,oz],[x,z],a,b) || (end<radius*radius && end<distanceSq(ox,oz,a,b))) return true;
          }
      return false;
    }
  };
}

export function stepMovement(pos,dx,dz,{limit,radius=.35,houseMargin=.45,blockedPoint,fenceIndex,dynamicBlocked,maxStep=Math.min(.4,radius)}){
  let {x,z}=pos;
  const steps=Math.max(1,Math.ceil(Math.hypot(dx,dz)/maxStep));
  const clamp=value=>Math.max(-limit,Math.min(limit,value));
  function allowed(nx,nz){
    return !blockedPoint?.(nx,nz,houseMargin) && !fenceIndex?.blockedMove(x,z,nx,nz,radius) &&
      !(dynamicBlocked?.(nx,nz) && !dynamicBlocked(x,z));
  }
  for(let i=0;i<steps;i++){
    const nx=clamp(x+dx/steps);
    if(allowed(nx,z)) x=nx;
    const nz=clamp(z+dz/steps);
    if(allowed(x,nz)) z=nz;
  }
  return {x,z};
}
