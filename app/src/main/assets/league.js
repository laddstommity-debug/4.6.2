'use strict';
window.League=(()=>{
 // Ratings affect skating, shot velocity, poke reach and body check force.
 const clubs=[
 ['Frostpine','Pines','Balanced','05bfbb','ffdf68','f6ffff',[3,3,3,3],[16,56,124,56,124,254,511,56,56]],
 ['Emberwood','Foxes','Counterattack','ff613c','172950','192d51',[4,4,2,2],[257,387,455,511,341,238,124,56,16]],
 ['Glacier','Bears','Physical','84ceff','14243e','223855',[1,3,3,5],[198,511,254,254,186,254,198,238,124]],
 ['Midnight','Wolves','Aggressive','9750ed','d9e2ff','dce3f1',[3,4,1,4],[257,387,455,495,511,170,124,108,56]],
 ['Snowcap','Owls','Defensive','fffbec','e9a324','bf790b',[2,2,5,3],[257,511,511,341,511,238,254,124,40]],
 ['Timber','Beavers','Possession','a02c49','ffe5b3','ffe1a1',[3,2,4,3],[130,254,511,443,511,455,254,108,108]],
 ['Arctic','Hares','Fast breaks','ff62b4','fff8fe','fffafa',[5,3,2,2],[198,198,198,108,254,254,186,254,108]],
 ['Blackwater','Orcas','Technical','182437','3aead7','38decb',[3,5,3,1],[8,24,56,125,255,487,449,128,256]]
 ].map(([town,name,style,a,b,d,ratings,mask])=>({town,name,style,ratings,mask,kits:[['#'+a,'#'+b],['#'+d,'#'+(a==='fffbec'?'263b54':a)]]}));
 const ids=[0,1],shirts=[0,0],key='pocketpuck.favourite';
 try{const fav=Number(localStorage.getItem(key));if(Number.isInteger(fav)&&clubs[fav])ids[0]=fav}catch{}
 if(ids[0]===1)ids[1]=0;
 const club=i=>clubs[ids[i]],kit=i=>club(i).kits[shirts[i]],mod=(i,j)=>1+(club(i).ratings[j]-3)*.035;
 const el=id=>document.getElementById(id);
 function distance(){
  const rgb=i=>kit(i)[0].slice(1).match(/../g).map(v=>parseInt(v,16));
  return Math.hypot(...rgb(0).map((v,j)=>v-rgb(1)[j]));
 }
 function separate(i){
  if(distance()>=115)return;
  const old=distance();shirts[i]^=1;
  if(distance()<=old)shirts[i]^=1;
 }
 function badge(c){
  const [base,accent]=c.kits[0];
  let path='';
  c.mask.forEach((row,y)=>{for(let x=0;x<9;x++)if(row&(256>>x))path+='M'+(x+3)+' '+(y+3)+'h1v1h-1z'});
  return '<svg viewBox="0 0 15 17" aria-hidden="true" shape-rendering="crispEdges"><path fill="'+accent+'" d="M0 0h15v11h-2v2h-2v2H9v2H6v-2H4v-2H2v-2H0z"/><path fill="#102237" d="M1 1h13v9h-2v2h-2v2H8v1H7v-1H5v-2H3v-2H1z"/><path fill="'+(base==='#182437'?accent:base)+'" d="'+path+'"/></svg>';
 }
 const places=['Frostpine Lake','Emberwood Pond','Glacier Bay','Midnight Lake','Snowcap Summit','Timber Creek','Arctic Meadows','Blackwater Harbour'];
 let arena=ids[0],weather='dynamic',lighting='venue';
 function chooseVenue(){
  weather=el('sky').value;lighting=el('sun').value;
  const mode=el('venue').value;
  arena=/^[0-7]$/.test(mode)?Number(mode):mode==='random'?Math.floor(Math.random()*places.length):ids[mode==='away'?1:0];
  el('finishVenue').textContent=places[arena];
 }
 function refresh(){
  const opts=el('venue').options;
  opts[0].textContent='Home · '+places[ids[0]];
  opts[1].textContent='Away · '+places[ids[1]];
  for(const i of [0,1]){
   const c=club(i),card=el('club'+i);
   card.style.setProperty('--club',kit(i)[0]);
   card.style.setProperty('--trim',kit(i)[1]);
   card.style.setProperty('--ink',kit(i)[0]==='#182437'?kit(i)[1]:kit(i)[0]);
   card.querySelector('.owner').textContent=(i?'RIVAL':'YOUR TEAM')+'  ·  '+(ids[i]+1)+' / 8';
   card.querySelector('.crest').innerHTML=badge(c);
   card.querySelector('.identity').innerHTML='<small>'+c.town+'</small><strong>'+c.name+'</strong>';
   card.querySelector('.styleTag').textContent=c.style;
   card.querySelector('.kit').textContent=shirts[i]?'Away kit':'Home kit';
   card.querySelector('.ratings').innerHTML=c.ratings.map((n,j)=>'<div>'+['Speed','Shooting','Defence','Physical'][j]+'<span aria-label="'+n+' out of 5">'+[1,2,3,4,5].map(k=>'<i class="'+(k<=n?'lit':'')+'"></i>').join('')+'</span></div>').join('');
  }
 }
 function pick(i,step){
  const old=ids[i];ids[i]=(old+step+clubs.length)%clubs.length;if(ids[i]===ids[1-i]){if(i===0)ids[1]=old;else ids[1]=(ids[1]+step+clubs.length)%clubs.length;}
  shirts[i]=0;separate(i);refresh();
 }
 function mount(){
  for(const [i,name] of places.entries())el('venue').add(new window.Option(name,String(i)));
  for(const i of [0,1]){
   const card=el('club'+i);
   card.innerHTML='<div class="owner">'+(i?'OPPONENT':'YOUR TEAM')+'</div><div class="clubRow"><button aria-label="Previous team">‹</button><div class="crest"></div><div class="identity"></div><button aria-label="Next team">›</button></div><div class="catalog"><canvas width="200" height="154"></canvas><div class="ratings"></div></div><div class="clubFoot"><span class="styleTag"></span><button class="kit"></button></div>';
   const [left,right,kitButton]=card.querySelectorAll('button');
   left.onclick=()=>pick(i,-1);right.onclick=()=>pick(i,1);
   kitButton.onclick=()=>{shirts[i]^=1;separate(1-i);refresh()};
  }
  el('shuffle').onclick=()=>{const options=clubs.map((_,i)=>i).filter(i=>!ids.includes(i));ids[1]=options[Math.floor(Math.random()*options.length)];shirts[1]=0;separate(1);refresh()};
  separate(1);refresh();apply();
 }
 function apply(){
  for(const i of [0,1]){
   const team=el(i?'away':'home').parentElement,name=club(i).name.toUpperCase();
   team.querySelector('span').textContent=name;
   const color=kit(i)[0]==='#182437'?kit(i)[1]:kit(i)[0];
   team.style.setProperty('--flash',color);team.querySelector('i').style.background=color;
   document.querySelectorAll('.gk-stats-header').forEach(row=>row.children[i+1].textContent=name);
  }
 }
 function remember(){apply();try{localStorage.setItem(key,ids[0])}catch{}}
 let previous;
 function cupMatch(a,b,rink,season=false){
  previous={teams:ids.slice(),kits:shirts.slice(),arena,weather,lighting};
  ids[0]=a;ids[1]=b;shirts.fill(0);
  if(season)shirts[rink===a?1:0]=1;
  separate(rink===b?0:1);
  arena=rink;weather='dynamic';lighting='venue';
  el('finishVenue').textContent=places[arena];apply();
 }
 function restoreMatch(){
  if(!previous)return;
  ids.splice(0,2,...previous.teams);shirts.splice(0,2,...previous.kits);
  arena=previous.arena;weather=previous.weather;lighting=previous.lighting;
  previous=null;refresh();apply();
 }
 mount();
 return {clubs,places,badge,cupMatch,restoreMatch,club,kit,mod,remember,chooseVenue,weather:()=>weather,lighting:()=>lighting,venue:()=>arena};
})();
