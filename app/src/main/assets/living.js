'use strict';
// Only match-local memory. No persistent progression or changes to input.
window.LivingRink=(()=>{
 const keepers=[
   {name:'Positional',depth:-4,dive:-.09},
   {name:'Challenger',depth:5,dive:0},
   {name:'Acrobat',depth:-1,dive:.16}
 ];
 const keeper=g=>keepers[(g.person?.club??0)%3];
 let sample,passBias,wingBias,stakes,pulse,quiet,enabled;
 function reset(info={},active=true){
   enabled=active;
   sample=[];passBias=wingBias=quiet=0;
   stakes=info.isFinal ? .46 : info.isRivalry ? .32 : 0;
   pulse={event:'',eventSide:-1,eventAge:5,heat:0};
 }
 reset({},false);
 function observe(p,pass,height){
   if(!enabled||p.team!==0||p.role!=='skater')return;
   sample.push([pass?1:0,Math.sign(p.y-height/2)*(Math.abs(p.y-height/2)>35?1:0)]);
   if(sample.length>7)sample.shift();
   if(sample.length<3)return;
   const n=sample.length;
   passBias=Math.max(-1,Math.min(1,(sample.reduce((s,v)=>s+v[0],0)/n-.45)*2));
   wingBias=sample.reduce((s,v)=>s+v[1],0)/n;
 }
 function tick(dt,ot,time,gap,players){
   quiet=Math.max(0,quiet-dt);
   pulse.eventAge+=dt;
   pulse.heat=enabled?Math.min(1,stakes+(ot?1:gap<=1?Math.max(0,1-time/30)*.85:0)):0;
   for(const p of players){
     if(p.reactionLeft>0)p.reactionLeft=Math.max(0,p.reactionLeft-dt);
     if(p.scrum>0)p.scrum=Math.max(0,p.scrum-dt);
   }
 }
 function react(event,side,players,actor){
   if(!enabled)return;
   pulse.event=event;pulse.eventSide=side;pulse.eventAge=0;
   if(!quiet){
     window.PocketPuckAudio?.standReaction(event,pulse.heat);
     quiet=.62;
   }
   for(const p of players){
     if(p.status!=='normal')continue;
     let gesture='';
     if(event==='wide'||event==='post'){
       if(p===actor)gesture='miss';
     }else if(event==='hit'){
       if(p.team===side&&p!==actor&&p.role==='skater')gesture='pump';
     }else if(event==='save'){
       if(p.team===side)gesture='pump';
       else if(p===actor)gesture='miss';
     }
     if(gesture){p.gesture=gesture;p.reactionLeft=.68}
   }
 }
 // A board duel only delays possession when both teams have real contact.
 function duel(disc,candidates,dt,width,height,goalWidth){
   const x=Math.min(disc.x,width-disc.x),y=Math.min(disc.y,height-disc.y);
   if(!enabled||candidates.length<2||!(y<27||(x<27&&Math.abs(disc.y-height/2)>goalWidth/2+30))||
     (disc.state!=='LOOSE'&&disc.state!=='DEFLECTED')||Math.hypot(disc.vx,disc.vy)>145){
     disc.duelTime=0;return false;
   }
   const a=candidates[0],b=candidates.find(c=>c.p.team!==a.p.team);
   if(!b||b.score-a.score>11){disc.duelTime=0;return false}
   if(!disc.duelTime)window.PocketPuckAudio?.cue('drop');
   disc.duelTime=(disc.duelTime||0)+dt;
   for(const c of [a,b]){
     const p=c.p;
     p.scrum=.09;
     const d=Math.hypot(disc.x-p.x,disc.y-p.y)||1;
     const closing=(p.vx*(disc.x-p.x)+p.vy*(disc.y-p.y))/d;
     c.score-=Math.max(-2,Math.min(3,closing/52))+(p.person?.type===3?1.5:0)+p.stamina*.014;
   }
   if(disc.duelTime>=.20-1e-8){
     disc.duelTime=0;
     candidates.sort((l,r)=>l.score-r.score);
     return false;
   }
   const damp=Math.exp(-14*dt);
   disc.vx*=damp;disc.vy*=damp;
   disc.magnetTarget=null;
   return true;
 }
 return {reset,keeper,observe,tick,react,duel,get crowd(){return pulse},
   get lanes(){return passBias},get wing(){return wingBias}};
})();
