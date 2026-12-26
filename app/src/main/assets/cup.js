'use strict';
window.FrozenCup=(()=>{
 const key='pocketpuck.frozenCup.v1';
 const rounds=['Quarter-final','Semi-final','Final'];
 const el=id=>document.getElementById(id);
 const name=i=>League.clubs[i].name, crest=i=>League.badge(League.clubs[i]);
 const winner=m=>m.teams[m.score[0]>m.score[1]?0:1];
 const fixture=(a,b)=>({teams:[a,b],score:null,ot:false});
 const roundDraw=ids=>Array.from({length:ids.length/2},(_,i)=>fixture(ids[2*i],ids[2*i+1]));
 let data=null,screen='board',chosen=0,saved=true,playing=false,callbacks;
 function valid(d){
  if(!d || ![0,1,2,3].includes(d.level)||!Array.isArray(d.rounds)||d.rounds.length<1||d.rounds.length>3)return false;
  let entrants=d.rounds[0].flatMap(m=>m.teams);
  if(new Set(entrants).size!==8||!entrants.every(i=>Number.isInteger(i)&&i>=0&&i<8))return false;
  for(let r=0;r<d.rounds.length;r++){
   const row=d.rounds[r],finished=row[0].score!==null;
   if(row.length!==4>>r)return false;
   for(const [j,m] of row.entries()){
    if(m.teams.length!==2||m.teams[0]!==entrants[2*j]||m.teams[1]!==entrants[2*j+1])return false;
    if(finished){
     if(!Array.isArray(m.score)||m.score.length!==2||m.score[0]===m.score[1]||!m.score.every(n=>Number.isInteger(n)&&n>=0))return false;
    }else if(m.score!==null)return false;
   }
   if(!finished)return r===d.rounds.length-1&&row[0].teams[0]===d.rounds[0][0].teams[0];
   entrants=row.map(winner);
  }
  return d.rounds.length===3;
 }
 try{const d=JSON.parse(localStorage.getItem(key));if(valid(d))data=d}catch{}
 const team=()=>data.rounds[0][0].teams[0];
 const latest=()=>data.rounds[data.rounds.length-1];
 const done=()=>!!latest()[0].score;
 const champion=()=>winner(data.rounds[2][0]);
 const venue=()=>[team(),latest()[0].teams[1],3][data.rounds.length-1];
 function button(){
  el('menuCupBtn').textContent=data&&!done()?'Resume Cup':'Frozen Cup';
 }
 function save(){
  try{localStorage.setItem(key,JSON.stringify(data));saved=true}catch{saved=false}
  button();
 }
 function draw(){
  const ids=League.clubs.map((_,i)=>i).filter(i=>i!==chosen);
  for(let i=ids.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[ids[i],ids[j]]=[ids[j],ids[i]]}
  data={level:Number(el('cupLevel').value),rounds:[roundDraw([chosen,...ids])]};
  save();board();
 }
 function simulate(m){
  const skills=m.teams.map(i=>League.clubs[i].ratings);
  m.score=skills.map(([speed,shot,,power],i)=>{
    const p=.24+.014*(speed+shot*2+power-12)-.024*(skills[1-i][2]-3);
    let n=0;for(let chance=0;chance<9;chance++)if(Math.random()<p)n++;
    return n;
  });
  if(m.score[0]===m.score[1]){m.score[Math.random()<.5?0:1]++;m.ot=true}
 }
 function complete(score,ot){
  if(!playing||done()||score[0]===score[1])return;
  const r=data.rounds.length-1,match=latest()[0];
  match.score=score.slice();match.ot=ot;
  const won=winner(match)===team();
  do{
   const row=latest();
   for(const m of row)if(!m.score)simulate(m);
   if(row.length===1)break;
   data.rounds.push(roundDraw(row.map(winner)));
  }while(!won);
  save();
  const gold=won&&r===2;
  el('finishTitle').textContent=gold?name(team())+' lift the Frozen Cup!':won?'Through to the '+rounds[r+1].toLowerCase()+'!':rounds[r]+' defeat';
  el('cupSummary').textContent=rounds[r]+'  ·  '+(gold?'Champions':won?'Next up against the '+name(latest()[0].teams[1]):name(champion())+' win the cup');
  el('cupAward').hidden=!gold;
  el('cupReport').hidden=false;
  el('cupReport').classList.toggle('gold',gold);
  el('cupReport').style.setProperty('--ribbon',League.clubs[team()].kits[0][0]);
  el('finishedOverlay').querySelector('.finish-card').scrollTop=0;
  return gold;
 }
 function picker(){
  screen='pick';
  el('cupBody').innerHTML='<div class="cupTeams">'+League.clubs.map((c,i)=>'<button class="cupClub" data-club="'+i+'">'+crest(i)+'<span>'+c.name+'<small>'+c.style+'</small></span></button>').join('')+'</div>';
  function select(i){
   chosen=i;
   el('cupBody').querySelectorAll('button').forEach((b,j)=>b.setAttribute('aria-pressed',j===i?'true':'false'));
   el('cupInfo').textContent=League.clubs[i].town+' '+name(i)+' · Win three matches to lift the cup';
  }
  el('cupBody').querySelectorAll('button').forEach((b,i)=>b.onclick=()=>select(i));
  select(chosen);
  el('cupLevel').hidden=false;el('newDraw').hidden=true;
  el('cupAction').textContent='Draw fixtures';el('cupAction').onclick=draw;
  el('cupBack').textContent='Back';
 }
 function board(){
  screen='board';
  const end=done(),r=data.rounds.length-1;
  const my=team();
  el('cupBody').innerHTML='<div class="tree">'+rounds.map((title,k)=>{
   const matches=data.rounds[k];
   let html='';
   for(let i=0;i<(4>>k);i++){
    const m=matches?.[i];
    html+='<div class="tie '+(m?.teams.includes(my)?'mine':'')+'">';
    for(let side=0;side<2;side++){
     const id=m?.teams[side],victory=m?.score&&winner(m)===id;
     html+='<div class="'+(victory?'victor':'')+'">'+(m?crest(id)+'<span>'+name(id)+'</span>'+(m.ot&&victory?'<small>OT</small>':'')+'<b>'+(m.score?.[side]??'')+'</b>':'<span>Winner '+(k===1?'QF':'SF')+(i*2+side+1)+'</span>')+'</div>';
    }
    html+='</div>';
   }
   return '<section><strong>'+title+(k<2?'s':'')+'</strong><div>'+html+'</div></section>';
  }).join('')+'</div>';
  el('cupInfo').textContent=(end?'Champions · '+League.clubs[champion()].town+' '+name(champion()):name(my)+' v '+name(latest()[0].teams[1])+' · '+League.places[venue()])+' · '+el('cupLevel').options[data.level].text+(saved?'':' · Save unavailable');
  el('cupLevel').hidden=true;el('newDraw').hidden=end;
  el('cupBack').textContent='Main menu';
  el('cupAction').textContent=end?'New cup':'Play '+rounds[r].toLowerCase();
  el('cupAction').onclick=end?picker:()=>{
   if(playing)return;
   playing=true;League.cupMatch(my,latest()[0].teams[1],venue());
   callbacks.play(data.level);
  };
 }
 function back(){
  if(screen!=='board'&&data){board();return}
  callbacks.home();
 }
 function open(level){
  chosen=data?team():League.clubs.indexOf(League.club(0));
  el('cupLevel').value=String(data?data.level:level);
  if(data)board();else picker();
 }
 function leave(){
  if(playing)League.restoreMatch();
  playing=false;
 }
 function init(actions){
  callbacks=actions;button();
  el('cupBack').onclick=back;
  el('newDraw').onclick=()=>{
   screen='reset';
   el('cupInfo').textContent='A new draw will replace your current cup. Continue?';
   el('newDraw').hidden=true;el('cupBack').textContent='Cancel';
   el('cupAction').textContent='Choose team';el('cupAction').onclick=picker;
  };
 }
 return {roundLabel:()=>rounds[data.rounds.length-1],init,open,back,complete,leave,simulate,playing:()=>playing};
})();
