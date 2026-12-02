// A mouse notch advances immediately; a touchpad gesture advances once even during inertia.
export function slideWheel(host,accept,turn){
  let total=0,lastTime=0,turned=false;
  host.addEventListener("wheel",event=>{
    if(event.ctrlKey || event.metaKey || !event.deltaY || Math.abs(event.deltaX)>Math.abs(event.deltaY))return;
    const direction=Math.sign(event.deltaY);
    if(!accept(event,direction))return;
    event.preventDefault();
    const now=performance.now();
    const delta=event.deltaY*(event.deltaMode===1?16:event.deltaMode===2?host.clientHeight:1);
    const detent=event.deltaMode===1 || event.deltaMode===0 && [100,120].includes(Math.abs(event.deltaY));
    if(detent || now-lastTime>180 || Math.sign(total)!==direction){total=0;turned=false;}
    total+=delta;lastTime=now;
    if(!turned && (detent || Math.abs(total)>=40)){turned=true;turn(direction);}
  },{passive:false});
}
