'use strict';
window.Squad=(()=>{
 const el=id=>document.getElementById(id),key='pocketpuck.squad.v1';
 const names=[
  ['Finn Alder','Maya Brooks','Ollie Moss','Nell Pike','Kit Rowan'],
  ['Tess Flint','Juno Ash','Ben Russet','Zara Swift','Leo Reed'],
  ['Sol Berg','Ava Frost','Noah Vale','Max Stone','Ida North'],
  ['Bea Moon','Jett Cole','Ezra Grey','Luna Holt','Rory Black'],
  ['Ivy Snow','Kian Lowe','Nico Birch','Skye Bell','Pip Ward'],
  ['Eli Banks','Jade Oak','Arlo Dean','Rae Timber','Bo Lake'],
  ['Mia Dash','Remy Fox','Kai Hart','Ada Rose','Hugo White'],
  ['Rio Cruz','Nia Sands','Lex Cove','Otis Blue','Sam Tide']
 ];
 const roles=['Playmaker','Sniper','Defender','Enforcer','Keeper'];
 const skills=[[5,3,2,2],[3,5,2,2],[3,2,5,2],[2,3,2,5],[3,3,3,3]];
 const numbers=[[9,17,42,88,31],[12,91,6,24,1],[14,23,55,44,30],[77,8,3,26,35],[16,11,4,19,33],[27,18,7,64,39],[10,13,52,21,32],[22,81,5,46,40]];
 const tones=['#ffcc99','#975737','#e59967','#743e2c','#cc8058','#ffdbbe'];
 const cuts=['#4e2921','#e99b46','#2d2531','#874526','#dfc375','#392d21'];
 const roster=names.map((row,club)=>row.map((name,i)=>{
   const type=i===4?4:(i+club)%4;
   return {club,i,name,no:numbers[club][i],type,role:roles[type],skills:skills[type].slice(),uid:club*5+i,
    skin:tones[(club*2+i*5)%6],hair:cuts[(club*5+i)%6],cut:(club+i)%4};
 }));
 const lineups=names.map(()=>[0,1]);
 const totals=names.map(row=>row.map(()=>[0,0,0,0])); // appearances, goals, assists, saves
 const originals=roster.flat();
 let traded='', live=null, picking=false, played=new Set(), fatigue=new Map(), energy=new Map(), report=[], customPairs=null;
 function arrange(ids){
  ids.forEach((id,k)=>{
   const c=Math.floor(k/5),i=k%5,p=originals[id];
   roster[c][i]=p;p.club=c;p.i=i;p.no=numbers[c][i];
  });
 }
 let saved=true;
 try{
   const d=JSON.parse(localStorage.getItem(key));
   if(Array.isArray(d?.ids)&&d.ids.length===40&&new Set(d.ids).size===40&&d.ids.every((v,k)=>Number.isInteger(v)&&v>=0&&v<40&&(k%5===4?v===k:v%5!==4))){
    arrange(d.ids);traded=d.traded;
   }
   for(let i=0;i<8;i++){
    const pair=d?.lineups?.[i];
    if(Array.isArray(pair)&&pair.length===2&&pair[0]!==pair[1]&&pair.every(n=>Number.isInteger(n)&&n>=0&&n<4))lineups[i]=pair;
    for(let j=0;j<5;j++){
      const v=d?.totals?.[i]?.[j];
      if(Array.isArray(v)&&v.length===4&&v.every(n=>Number.isSafeInteger(n)&&n>=0))totals[i][j]=v;
    }
   }
 }catch{saved=false}
 function develop(p){
  if(p.i===4)return;
  p.skills=skills[p.type].slice();
  const level=Math.min(3,Math.floor(totals[p.club][p.i][0]/5));
  for(let n=0;n<level;n++)p.skills[p.skills.indexOf(Math.min(...p.skills))]++;
  const boost=window.SlapshotV43?.getCampBoost?.(p.uid);
  if(Array.isArray(boost)){
   for(let s=0;s<4;s++)p.skills[s]=Math.min(5,p.skills[s]+(boost[s]|0));
  }
 }
 originals.forEach(develop);
 function save(){
   try{localStorage.setItem(key,JSON.stringify({lineups,totals,ids:roster.flat().map(p=>p.uid),traded}));saved=true}catch{saved=false}
 }
 let club=0,focus=0,goals=[],finished=false;
 function open(id=League.clubs.indexOf(League.club(0))){
  club=id;focus=(picking?live:lineups[club])[0];
  el('squadTeam').disabled=picking;
  el('squadHeading').textContent=picking?'Next face-off':'Squads';el('squadOverlay').classList.remove('hidden');paint();
 }
 const active=()=>!el('squadOverlay').classList.contains('hidden');
 function close(){picking=false;el('squadOverlay').classList.add('hidden')}
 function paint(){
  const player=roster[club][focus],pair=picking?live:lineups[club];
  el('squadTeam').value=String(club);
  el('squadName').textContent='#'+player.no+' '+player.name;
  const gp=totals[club][focus][0];
  el('squadRole').textContent=(focus===4?LivingRink.keeper({person:player}).name+' keeper':player.role)+(focus===4?'':picking?' · '+Math.round(100-100*(fatigue.get(player)||0))+'% fresh':gp>=15?' · Max level':' · '+(5-gp%5)+' GP to upgrade');
  el('playerRows').innerHTML=roster[club].map((p,j)=>{
    const [gp,g,a,sv]=totals[club][j];
    const pos=j===4?'GK':j===pair[0]?'C':j===pair[1]?'W':'Sub';
    const fresh=picking&&j<4?' <em class="v44-fresh">'+Math.round(100-100*(fatigue.get(p)||0))+'%</em>':'';
    return '<button aria-pressed="'+(j===focus)+'"><b>'+pos+'</b><span>'+p.name+fresh+'</span><i>'+gp+'</i><i>'+g+'</i><i>'+a+'</i><i>'+(j===4?sv:g+a)+'</i></button>';
  }).join('');
  el('playerRows').querySelectorAll('button').forEach((b,j)=>b.onclick=()=>{focus=j;paint()});
  el('playerSkills').style.display=focus===4?'block':'grid';el('playerSkills').innerHTML=focus===4?'Keeper · '+totals[club][4][3]+' saves':player.skills.map((v,j)=>'<span>'+['Speed','Shot','Defence','Power'][j]+' <b>'+v+'</b></span>').join('');
  el('squadTip').textContent=!saved?'Storage unavailable':focus===4?'Fixed keeper · Last column shows saves':picking?'Changes apply at next restart':'Centre takes face-offs · Ratings out of 5';
  for(let slot=0;slot<2;slot++)el('assign'+slot).disabled=focus===4||pair[slot]===focus;
  window.SlapshotV43?.onSquadPaint?.(club,focus,player,totals[club][focus].slice());
  window.SlapshotV44?.onSquadPaint?.(club,focus,picking,pair.slice());
 }
 function assign(slot){
   const pair=picking?live:lineups[club];if(focus===4)return;
   if(pair[1-slot]===focus)pair[1-slot]=pair[slot];
   pair[slot]=focus;if(!picking)save();paint();
 }
 function swapFreshPair(){
  if(!picking||!live)return null;
  const order=[0,1,2,3].sort((a,b)=>{
   const fa=fatigue.get(roster[club][a])||0,fb=fatigue.get(roster[club][b])||0;
   if(Math.abs(fa-fb)>0.015)return fa-fb;
   return (live.includes(a)?1:0)-(live.includes(b)?1:0);
  });
  live[0]=order[0];live[1]=order[1];
  focus=live[0];
  paint();
  return [roster[club][live[0]].name,roster[club][live[1]].name];
 }
 function init(){
   League.clubs.forEach((c,i)=>el('squadTeam').add(new window.Option(c.town+' '+c.name,String(i))));
   el('squadTeam').onchange=e=>open(Number(e.target.value));
   el('squadBack').onclick=close;el('squadBtn').onclick=()=>open();
   el('assign0').onclick=()=>assign(0);el('assign1').onclick=()=>assign(1);
 }
 function bind(p,slot){
  const id=League.clubs.indexOf(League.club(p.team));
  // All-Star exhibition dream duo override (never alters saved club lineups)
  if(customPairs && slot<2 && customPairs[p.team] && customPairs[p.team][slot] != null){
   const uid=customPairs[p.team][slot];
   const found=originals.find(o=>o.uid===uid);
   p.person=found||roster[id][slot];
  }else{
   // Opponents use their own default pair, independent of the user's choices.
   p.person=roster[id][slot===2?4:p.team===0?(live||lineups[id])[slot]:slot];
  }
  if(live){
   if(p.id===0)onIce.clear();onIce.add(p.person);played.add(p.person);
   if(!p.team&&slot<2)p.stamina=energy.get(p.person)??window.GAME_CONFIG.stamina.max;
  }
 }
 function preview(base,keeper){
  return {...(focus===4?keeper:base),person:roster[club][focus],previewKit:League.clubs[club].kits[0]};
 }
 function begin(){
  goals=[];finished=false;played.clear();energy.clear();fatigue.clear();
  live=lineups[League.clubs.indexOf(League.club(0))].slice();
 }
 function bench(){picking=true;open(League.clubs.indexOf(League.club(0)))}
 function stop(players){for(const p of players.slice(0,2))energy.set(p.person,p.stamina)}
 function shift(p,dt){
  if(!live)return 1;
  if(p.id===0)for(const q of roster[p.person.club].slice(0,4)){
   if(energy.has(q)&&!onIce.has(q)){
    fatigue.set(q,Math.max(0,(fatigue.get(q)||0)-dt/35));
    energy.set(q,Math.min(window.GAME_CONFIG.stamina.max,energy.get(q)+dt*4));
   }
  }
  const amount=Math.min(1,(fatigue.get(p.person)||0)+dt*(p.sprinting?2:1)/150);
  fatigue.set(p.person,amount);return 1-.045*amount;
 }
 const onIce=new Set();
 function market(id,token){
  if(token===traded)return '<p>Trade complete · Squad saved for next season</p>';
  const options=ps=>ps.map(p=>'<option value="'+p.uid+'">'+p.name+' · '+p.role+' · '+League.clubs[p.club].name+'</option>').join('');
  return '<h3>Off-season trade</h3><p>One permanent swap across all modes. Players keep their records and take the new shirt number.</p><label>Send <select id="sendPlayer">'+options(roster[id].slice(0,4))+'</select></label><label>Receive <select id="getPlayer">'+options(originals.filter(p=>p.club!==id&&p.i!==4))+'</select></label><button id="swapPlayer">Review trade</button>';
 }
 function trade(id,token){
  const btn=el('swapPlayer');if(!btn)return;
  const a=el('sendPlayer'),b=el('getPlayer');
  let confirmed=false;
  a.onchange=b.onchange=()=>{confirmed=false;btn.textContent='Review trade'};
  btn.onclick=()=>{
   const x=originals[+a.value],y=originals[+b.value];
   if(x.club!==id||y.club===id||token===traded)return;
   if(!confirmed){confirmed=true;btn.textContent='Confirm '+x.name+' for '+y.name;return}
   const c=y.club,i=x.i,j=y.i;
   function swap(){
    [totals[id][i],totals[c][j]]=[totals[c][j],totals[id][i]];
    [roster[id][i],roster[c][j]]=[roster[c][j],roster[id][i]];
    arrange(roster.flat().map(p=>p.uid));
   }
   const old=traded;swap();traded=token;save();
   if(!saved){swap();traded=old;btn.textContent='Save failed · Retry';return}
   a.disabled=b.disabled=btn.disabled=true;btn.textContent=y.name+' joins '+League.clubs[id].name;
  };
 }
 function credit(side,puck,players){
   const scorer=puck.touches[side];
   const chain=puck.assistChain;
   const assist=chain&&chain.team===side&&chain.shotTimer>0&&chain.receiverId===scorer?.id?players[chain.passerId]:null;
   const helper=assist&&assist.team===side&&assist!==scorer?assist:null;
   goals.push({side,scorer:scorer?.person,assist:helper?.person});
   return {scorer,helper};
 }
 function finish(players,goalieStats){
  if(finished)return;
  finished=true;
  const rows=[[],[]];report=[];
  for(const person of played){
   const {club,i,name,no}=person,side=club===players[0].person.club?0:1;
   const g=goals.filter(e=>e.scorer===person).length,a=goals.filter(e=>e.assist===person).length;
   const sv=i===4?goalieStats?.teams[side]?.totalSaves||0:0;
   const record=totals[club][i];
   record[0]++;record[1]+=g;record[2]+=a;record[3]+=sv;
   develop(person);
   if(!side)report.push({name,g,a,sv});
   rows[side].push('<div><span>#'+no+' '+name+'</span><b>'+g+' G · '+a+' A'+(i===4?' · '+sv+' SV':record[0]<=15&&record[0]%5===0?' · Level up!':'')+'</b></div>');
  }
  live=null;
  customPairs=null;
  save();
  el('skaterReport').innerHTML=[0,1].map(side=>'<strong>'+League.club(side).name+'</strong>'+rows[side].join('')).join('')+(saved?'':'Player records could not be saved');
 }
 function mod(p,stat){return 1+((p.person?.skills[stat]??3)-3)*.02}
 function allPlayers(){
  return originals.map(p=>{
   const rec=totals[p.club]?.[p.i]||[0,0,0,0];
   return {uid:p.uid,name:p.name,no:p.no,club:p.club,i:p.i,role:p.role,skills:p.skills.slice(),gp:rec[0],g:rec[1],a:rec[2],sv:rec[3]};
  });
 }
 function setCustomMatchPair(homePair,awayPair){
  customPairs=[Array.isArray(homePair)?homePair.slice(0,2):null,Array.isArray(awayPair)?awayPair.slice(0,2):null];
 }
 function clearCustomMatchPair(){customPairs=null}
 function getFatigue(person){return person?(fatigue.get(person)||0):0}
 function getGoals(){return goals.slice()}
 function refreshDevelop(){originals.forEach(develop);if(active())paint()}
 function getClubRoster(clubId){
  const list=roster[clubId]||roster[0];
  return list.map(p=>{
   const rec=totals[p.club]?.[p.i]||[0,0,0,0];
   return {uid:p.uid,name:p.name,no:p.no,club:p.club,i:p.i,role:p.role,skills:p.skills.slice(),gp:rec[0],g:rec[1],a:rec[2],sv:rec[3]};
  });
 }
 return {starter(p){const id=League.clubs.indexOf(League.club(p.team));return {...p,person:roster[id][p.team?0:lineups[id][0]]}},shift,stop,bench,trade,market,report:()=>report,bind,preview,mod,init,active,close,begin,credit,finish,open,allPlayers,setCustomMatchPair,clearCustomMatchPair,getFatigue,getGoals,refreshDevelop,getClubRoster,swapFreshPair,isPicking:()=>picking};
})();
