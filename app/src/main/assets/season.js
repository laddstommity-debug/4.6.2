'use strict';
window.Season=(()=>{
 const key='pocketpuck.seasonCareer.v1',el=id=>document.getElementById(id);
 const clubs=League.clubs, name=id=>clubs[id].name,crest=id=>League.badge(clubs[id]);
 const fresh=()=>({played:0,wins:0,draws:0,goals:0,against:0,assists:0,cups:0,titles:0,hits:0,clean:0,best:[0,0],teams:clubs.map(()=>0)});
 let stats=fresh(),season=null,playing=false,screen='',callbacks,chosen=0,page=0,saved=true;
 const nonneg=n=>Number.isSafeInteger(n)&&n>=0;
 const pair=v=>Array.isArray(v)&&v.length===2&&v.every(nonneg);
 function valid(s){
  if(!s||!nonneg(s.team)||s.team>=8||!nonneg(s.level)||s.level>3||!Array.isArray(s.days)||s.days.length!==14||!nonneg(s.round)||s.round>14)return false;
  const seen=new Set();
  for(const [r,row] of s.days.entries()){
   if(!Array.isArray(row)||row.length!==4)return false;
   const today=new Set();
   for(const m of row){
    if(!pair(m.teams)||m.teams.some(i=>i>=8))return false;
    m.teams.forEach(i=>today.add(i));seen.add(m.teams.join('/'));
    if(r<s.round){
     if(!pair(m.score)||m.score[0]===m.score[1]||!pair(m.hits)||typeof m.ot!=='boolean')return false;
    }else if(m.score!==null)return false;
   }
   if(today.size!==8)return false;
  }
  return seen.size===56;
 }
 try{
  const d=JSON.parse(localStorage.getItem(key));
  if(d){
   if(valid(d.season))season=d.season;
   const p=d.stats;
   if(p&&Object.keys(stats).every(k=>k==='best'?pair(p.best):k==='teams'?Array.isArray(p.teams)&&p.teams.length===8&&p.teams.every(nonneg):nonneg(p[k])))stats=p;
  }
 }catch{saved=false}
 function save(){
  try{localStorage.setItem(key,JSON.stringify({season,stats}));saved=true}catch{saved=false}
  menu();
 }
 function menu(){
  el('seasonBtn').textContent=season&&season.round<14?'Resume league':'Frozen League';
  el('saveWarning').hidden=saved;
 }
 // Rotate seven teams around one fixed slot, then reverse every fixture.
 function schedule(){
  const ring=clubs.map((_,i)=>i);
  for(let i=7;i;i--){const j=Math.floor(Math.random()*(i+1));[ring[i],ring[j]]=[ring[j],ring[i]]}
  const days=[];
  for(let r=0;r<7;r++){
   const day=[];
   for(let i=0;i<4;i++){
    const teams=[ring[i],ring[7-i]];
    if(i===0?r%2:i%2)teams.reverse();
    day.push({teams,score:null,ot:false});
   }
   days.push(day);ring.splice(1,0,ring.pop());
  }
  return days.concat(days.map(row=>row.map(m=>({teams:m.teams.slice().reverse(),score:null,ot:false}))));
 }
 const mine=m=>m.teams.includes(season.team);
 const fixture=()=>season.days[season.round].find(mine);
 const over=()=>season.round===14;
 function standings(s=season){
  const table=clubs.map((_,id)=>({id,w:0,l:0,gf:0,ga:0,pts:0,hits:0,run:0,best:0,form:[]}));
  for(const row of s.days.slice(0,s.round))for(const m of row){
   m.teams.forEach((id,i)=>{
    const t=table[id],won=m.score[i]>m.score[1-i];
    t.gf+=m.score[i];t.ga+=m.score[1-i];t.hits+=m.hits[i];
    t.pts+=won?(m.ot?2:3):(m.ot?1:0);
    t[won?'w':'l']++;t.run=won?t.run+1:0;t.best=Math.max(t.best,t.run);
    t.form.push(won?'W':'L');
   });
  }
  return table.sort((a,b)=>b.pts-a.pts||(b.gf-b.ga)-(a.gf-a.ga)||b.gf-a.gf||b.w-a.w||name(a.id).localeCompare(name(b.id)));
 }
 function complete(score,ot,hits,assists,cup){
  const won=score[0]>score[1];
  stats.played++;stats.wins+=Number(won);stats.draws+=Number(score[0]===score[1]);
  stats.goals+=score[0];stats.against+=score[1];stats.assists+=assists;stats.hits+=hits[0];
  stats.teams[clubs.indexOf(League.club(0))]++;stats.clean+=Number(!score[1]);
  if(cup)stats.cups++;
  if(score[0]-score[1]>stats.best[0]-stats.best[1])stats.best=score.slice();
  if(playing){
   for(const m of season.days[season.round]){
    if(mine(m)){
     const home=m.teams[0]===season.team;
     m.score=home?score.slice():score.slice().reverse();
     m.hits=home?hits.slice():hits.slice().reverse();m.ot=ot;
    }else{
     FrozenCup.simulate(m);
     m.hits=m.teams.map(i=>Math.floor(Math.random()*8)+clubs[i].ratings[3]);
    }
   }
   season.records??={};
   for(const p of Squad.report()){
    const r=season.records[p.name]??={g:0,a:0,sv:0};
    r.g+=p.g;r.a+=p.a;r.sv+=p.sv;
   }
   season.round++;
   const table=standings(),rank=table.findIndex(t=>t.id===season.team)+1;
   const gold=over()&&rank===1;
   if(gold){stats.titles++;el('finishTitle').textContent=name(season.team)+' win the Frozen League!'}
   el('cupReport').hidden=false;el('cupAward').hidden=!gold;
   el('cupReport').style.setProperty('--ribbon',clubs[season.team].kits[0][0]);
   el('cupSummary').textContent='Round '+season.round+' / 14 · '+(won?(ot?'+2':'+3'):(ot?'+1':'+0'))+' pts · Position '+rank+' of 8';
   el('viewBracket').textContent=over()?'Season awards':'League table';
  }
  save();Locker.update(stats);
 }
 function action(label,fn){
  el('seasonAction').textContent=label;el('seasonAction').onclick=fn;el('seasonAction').hidden=!label;
 }
 function panel(title,info,body,mode){
  screen=mode;
  el('seasonTitle').textContent=title;el('seasonInfo').textContent=info;
  el('seasonBody').innerHTML=body;el('seasonBody').scrollTop=0;
  el('seasonLevel').hidden=mode!=='pick';
  el('seasonNav').hidden=!['table','fixtures','awards'].includes(mode);
  el('seasonBack').textContent=mode==='reset'?'Cancel':mode==='pick'&&season?'Back':'Main menu';
  el('seasonAwards').hidden=!season||!over();
  el('replaceSeason').hidden=!season||over();
  for(const b of el('seasonNav').querySelectorAll('button'))b.classList.toggle('current',b.dataset.tab===mode);
 }
 function pick(){
  panel('Frozen League','14 matches · Home and away','<div class="cupTeams">'+clubs.map((c,i)=>'<button class="cupClub">'+crest(i)+'<span>'+c.name+'<small>'+c.style+'</small></span></button>').join('')+'</div>','pick');
  function select(id){
   chosen=id;el('seasonBody').querySelectorAll('button').forEach((b,i)=>b.setAttribute('aria-pressed',String(i===id)));
  }
  el('seasonBody').querySelectorAll('button').forEach((b,i)=>b.onclick=()=>select(i));select(chosen);
  action('Start season',()=>{
   season={token:String(Date.now()),team:chosen,level:Number(el('seasonLevel').value),days:schedule(),round:0};save();hub();
  });
 }
 function tableView(){
  return '<table class="standings"><thead><tr><th>#</th><th>Club</th><th>P</th><th>W</th><th>L</th><th>GF</th><th>GA</th><th>GD</th><th>Last five</th><th>Pts</th></tr></thead><tbody>'+
   standings().map((t,i)=>'<tr class="'+(t.id===season.team?'ourClub':'')+'"><td>'+(i+1)+'</td><td>'+crest(t.id)+name(t.id)+'</td><td>'+season.round+'</td><td>'+t.w+'</td><td>'+t.l+'</td><td>'+t.gf+'</td><td>'+t.ga+'</td><td>'+(t.gf-t.ga)+'</td><td>'+t.form.slice(-5).map(v=>'<i class="form'+v+'">'+v+'</i>').join('')+'</td><td>'+t.pts+'</td></tr>').join('')+
   '</tbody></table><div class="fine">Win 3 · OT win 2 · OT loss 1 · Loss 0 &nbsp; | &nbsp; Ranked by points, GD, GF, wins, then name</div>';
 }
 function fixtures(){
  return '<div class="roundNav"><button id="earlier" '+(!page?'disabled':'')+'>‹ Previous</button><b>Round '+(page+1)+' / 14</b><button id="later" '+(page===13?'disabled':'')+'>Next ›</button></div>'+
   season.days[page].map(m=>'<div class="fixture '+(mine(m)?'ourClub':'')+'"><span>'+name(m.teams[0])+crest(m.teams[0])+'</span><b>'+(m.score?m.score.join(' · ')+(m.ot?' OT':''):'v')+'</b><span>'+crest(m.teams[1])+name(m.teams[1])+'</span></div>').join('')+
   '<div class="fine">Home team listed first · '+(14-season.round)+' matches left per club</div>';
 }
 function awards(){
  const rows=standings();
  return [['League champions','pts',-1],['Most goals','gf',-1],['Best defence','ga',1],['Longest winning streak','best',-1],['Most body checks','hits',-1]].map(([label,k,d],i)=>{
   const top=rows.slice().sort((a,b)=>d*(a[k]-b[k]))[0];
   const leaders=i?rows.filter(t=>t[k]===top[k]):[top];
   return '<div class="award"><span>'+label+'</span><strong>'+leaders.map(t=>name(t.id)).join(' / ')+'</strong><b>'+top[k]+'</b></div>';
  }).join('');
 }
 function hub(tab='table'){
  const next=over()?null:fixture(),home=next&&next.teams[0]===season.team;
  const info=next?'R'+(season.round+1)+' · '+(home?'Home':'Away')+' v '+name(next.teams[home?1:0])+' · '+League.places[next.teams[0]]:'Final standings · '+name(standings()[0].id)+' win';
  panel(name(season.team)+' · League',info,tab==='table'?tableView():tab==='fixtures'?fixtures():awards(),tab);
  if(tab==='awards'){
   if(!season.token){season.token=String(Date.now());save()}
   const rows=Object.entries(season.records||{});
   const box=document.createElement('div');box.className='offSeason';
   box.innerHTML='<h3>Club honours</h3>';
   for(const [title,score] of [['Top scorer',r=>r.g],['Playmaker',r=>r.a],['Goalkeeper saves',r=>r.sv],['Skater of the season · points',r=>r.g+r.a]]){
    const best=Math.max(0,...rows.map(([,r])=>score(r)));
    const line=document.createElement('p');
    line.textContent=title+' · '+(best?rows.filter(([,r])=>score(r)===best).map(([n])=>n).join(' / ')+' ('+best+')':'No record');
    box.appendChild(line);
   }
   box.insertAdjacentHTML('beforeend',Squad.market(season.team,season.token));
   el('seasonBody').appendChild(box);Squad.trade(season.team,season.token);
   el('seasonInfo').textContent='Final standings · Scroll for club honours and transfers';
   chosen=season.team;
  }
  if(tab==='fixtures'){
   el('earlier').onclick=()=>{page--;hub(tab)};el('later').onclick=()=>{page++;hub(tab)};
  }
  action(over()?'New season':'Play R'+(season.round+1),over()?pick:()=>{
   if(playing)return;
   playing=true;
   League.cupMatch(season.team,next.teams[home?1:0],next.teams[0],true);
   callbacks.play(season.level);
  });
 }
 function career(){
  const s=stats,fav=s.teams.indexOf(Math.max(...s.teams));
  const values=[['Played',s.played],['Won',s.wins],['Drawn',s.draws],['Lost',s.played-s.draws-s.wins],['Win rate',(s.played?Math.round(s.wins*100/s.played):0)+'%'],['Goals',s.goals],['Conceded',s.against],['Assists',s.assists],['Clean sheets',s.clean],['Body checks',s.hits],['Biggest win',s.wins?s.best.join(' · '):'None'],['Frozen Cups',s.cups],['League titles',s.titles],['Most played',s.played?name(fav):'None']];
  panel('Career','All modes · Since v3.5.1','<div class="careerGrid">'+values.map(([label,v])=>'<div><strong>'+v+'</strong>'+label+'</div>').join('')+'</div>','career');
  action('Trophy cabinet',cabinet);
 }
 function cabinet(){
  const medalNames=['Face-offs','Breakaways','One-timers'];
  let best=[];
  try{best=JSON.parse(localStorage.getItem('pocketpuck.drills.v1'))||[]}catch{}
  const cup=el('cupAward').querySelector('svg').outerHTML;
  const trophies=[['Frozen Cup',stats.cups,'#52ead3'],['League title',stats.titles,'#f79460']].map(([label,n,color])=>
   '<div class="prize '+(n?'won':'')+'" style="--ribbon:'+color+'">'+cup+'<b>'+label+'</b><span>'+(n?'× '+n:'Still to win')+'</span></div>').join('');
  const medals=medalNames.map((label,i)=>{
   const n=[1,2,3,4,5].includes(best[i])?best[i]:0;
   return '<div class="prize '+(n>=3?'won':'')+'"><i style="--medal:'+(['#db925b','#d3edff','#ffda62'][n-3]||'#61788a')+'">'+n+'/5</i><b>'+label+'</b><span>'+(['Bronze','Silver','Gold'][n-3]||'Aim for 3')+'</span></div>';
  }).join('');
  panel('Trophy cabinet','Career titles and training medals','<div class="shelf">'+trophies+'</div><div class="shelf">'+medals+'</div>','cabinet');
  el('seasonBack').textContent='Career';action('Main menu',callbacks.home);
 }
 function open(level,profile=false,results=false){
  chosen=season?season.team:clubs.indexOf(League.club(0));
  el('seasonLevel').value=String(season?season.level:level);
  page=season?Math.min(season.round,13):0;
  if(profile)career();else if(!season)pick();else hub(results&&over()?'awards':'table');
 }
 function back(){
  if(screen==='cabinet'){career();return}
  if(season&&['reset','pick'].includes(screen))hub();else callbacks.home();
 }
 function init(actions){
  callbacks=actions;menu();Locker.init(stats);
  el('seasonBack').onclick=back;
  el('seasonTable').onclick=()=>hub();
  el('seasonGames').onclick=()=>{page=Math.max(0,season.round-1);hub('fixtures')};
  el('seasonAwards').onclick=()=>hub('awards');
  el('replaceSeason').onclick=()=>{
   panel('New season','Round '+(season.round+1)+' / 14','<p>Starting a new season will replace this league. Your career totals and Frozen Cup stay saved.</p>','reset');
   action('Choose team',pick);
  };
 }
 function leave(){if(playing)League.restoreMatch();playing=false}
 return {roundLabel:()=> 'Round '+(season.round+1)+' / 14',init,open,back,complete,leave,playing:()=>playing,standings,valid,schedule};
})();
