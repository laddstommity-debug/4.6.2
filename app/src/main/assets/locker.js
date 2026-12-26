'use strict';
window.Locker=(()=>{
 const key='pocketpuck.locker.v1',el=id=>document.getElementById(id);
 // Name, career counter, target, label and two preview colours.
 const catalog={
  Jerseys:[['Club standard'],['Heritage hoops','played',1,'match','#faf0ca','#953f32'],['Northern lights','assists',5,'assists','#63ffc9','#6335b0'],['League stars','titles',1,'league title','#ffd453','#24344b'],['Classic crown','classicTitles',1,'Classic title','#52ead3','#fff4b8'],['MVP gold','mvpCount',3,'Match MVPs','#ffe653','#172a3e']],
  Helmets:[['Club standard'],['Polar stripe','goals',3,'goals','#ffffff','#3b7aa4'],['Midnight visor','clean',2,'clean sheets','#132544','#67e9ff'],['Cup gold','cups',1,'cup win','#ffb021','#fff4a6'],['Shootout ace','shootoutWins',3,'shootout wins','#ff6f91','#ffe653'],['OT hero','otWins',1,'OT win','#52ead3','#ff7a45']],
  Sticks:[['Club standard'],['Candy cane','wins',1,'win','#fb4658','#fff8ee'],['Thunderbolt','hits',15,'body checks','#f7ff55','#222949'],['Solar flare','goals',25,'goals','#ff8844','#ff3763'],['Dynasty gold','dynastySeasons',1,'Dynasty season','#52ead3','#ffd453'],['Hat-trick blade','hatTricks',1,'Hat-trick','#fff3a1','#2b3b55']],
  Trails:[['No trail'],['Glacier mist','played',3,'matches','#bafaff','#298ddd'],['Berry ice','wins',5,'wins','#ff5b9e','#8c48cd'],['Stardust','played',14,'matches','#ffb400','#fffac2'],['Aurora ribbon','bestStreak',5,'win streak','#63ffc9','#9750ed'],['Gauntlet aurora','gauntletWins',1,'Gauntlet run','#52ead3','#ffe653']]
 };
 const categories=Object.keys(catalog);
 const worn=[0,0,0,0],plain=[0,0,0,0];
 const totalUnlockables=Object.values(catalog).reduce((s,arr)=>s+arr.length-1,0);
 let category=0,selected=0,progress={},draft=plain,storage=true;
 const items=()=>catalog[categories[category]];
 const unlocked=entry=>!entry[1]||(progress[entry[1]]||0)>=entry[2];
 const prizes=()=>Object.values(catalog).flat().filter(e=>e[1]&&unlocked(e)).map(e=>e[0]);
 function mergeExtra(){
  const extra=(typeof window!=='undefined'&&window.SlapshotV4&&typeof window.SlapshotV4.getExtraStats==='function')?window.SlapshotV4.getExtraStats():{};
  const s42=(typeof window!=='undefined'&&window.SlapshotV42&&typeof window.SlapshotV42.getStats==='function')?window.SlapshotV42.getStats():null;
  const s43=(typeof window!=='undefined'&&window.SlapshotV43&&typeof window.SlapshotV43.getExtraStats==='function')?window.SlapshotV43.getExtraStats():{};
  return Object.assign({},progress,extra||{},{
   mvpCount:s42?.mvpCount||0,
   otWins:s42?.otWins||0,
   hatTricks:s42?.badges?.hattrick?1:0
  },s43||{});
 }
 function update(stats,first=false,before=prizes()){
  progress=stats?{...stats}:{...progress};
  progress=mergeExtra();
  const all=prizes(),added=all.filter(n=>!before.includes(n));
  el('lockerBtn').textContent='Locker '+all.length+'/'+totalUnlockables;
  if(first){
   try{
    const data=JSON.parse(localStorage.getItem(key));
    if(Array.isArray(data))categories.forEach((name,i)=>{
     const n=data[i];if(Number.isInteger(n)&&n>0&&n<catalog[name].length&&unlocked(catalog[name][n]))worn[i]=n;
    });
   }catch{}
  }
  el('earned').hidden=first||!added.length;
  el('earned').textContent='Unlocked · '+added.join(' · ');
 }
 function paint(){
  progress=mergeExtra();
  draft=worn.slice();draft[category]=selected;
  el('gearTabs').querySelectorAll('button').forEach((btn,i)=>btn.setAttribute('aria-pressed',String(category===i)));
  const list=items();
  const container=el('gearList');
  while(container.children.length<list.length){
   const idx=container.children.length;
   const option=document.createElement('button');
   option.onclick=()=>{selected=idx;paint()};
   container.append(option);
  }
  container.querySelectorAll('button').forEach((b,i)=>{
    const e=list[i];if(!e){b.hidden=true;return}b.hidden=false;
    const ready=unlocked(e),pair=League.kit(0);
    b.setAttribute('aria-pressed',String(selected===i));
    b.style.setProperty('--a',e[4]||pair[0]);b.style.setProperty('--b',e[5]||pair[1]);
    const msg=worn[category]===i?'Equipped':ready?'Available':(progress[e[1]]||0)+' / '+e[2]+' '+e[3];
    b.innerHTML='<i></i><span>'+e[0]+'</span><small>'+msg+'</small>';
  });
  const e=list[selected]||list[0],ready=unlocked(e);
  const btn=el('equip');
  btn.disabled=!ready||selected===worn[category];
  btn.textContent=!ready?'Locked':btn.disabled?'Equipped':'Equip';
  el('gearHint').textContent=!storage?'Could not save on this device':!ready?'Earn with '+e[2]+' '+e[3]:'Applies to your team in every mode';
 }
 function equip(n){
  if(!unlocked(items()[n]))return;
  worn[category]=n;
  try{localStorage.setItem(key,JSON.stringify(worn));storage=true}catch{storage=false}
  paint();
 }
 function init(stats){
  // The career screen initialises before the additional progression modules.
  if(document.readyState==='loading'){
   update(stats,false);
   document.addEventListener('DOMContentLoaded',()=>update(null,true),{once:true});
  }else update(stats,true);
  categories.forEach((name,i)=>{
   const tab=document.createElement('button');tab.textContent=name;
   tab.onclick=()=>{category=i;selected=worn[i];paint()};
   el('gearTabs').append(tab);
  });
  for(let i=0;i<5;i++){
   const option=document.createElement('button');
   option.onclick=()=>{selected=i;paint()};
   el('gearList').append(option);
  }
  el('equip').onclick=()=>equip(selected);
 }
 function open(){category=0;selected=worn[0];update(null,false);paint()}
 function applyWorn(arr){
  if(!Array.isArray(arr)||arr.length!==4)return false;
  progress=mergeExtra();
  categories.forEach((name,i)=>{
   const n=arr[i]|0;
   if(n>=0&&n<catalog[name].length&&unlocked(catalog[name][n]))worn[i]=n;
  });
  try{localStorage.setItem(key,JSON.stringify(worn));storage=true}catch{storage=false}
  selected=worn[category];
  paint();
  return true;
 }
 return {init,update,open,prizes,preview:()=>draft,look:p=>p.team===0?(p.previewLook||worn):plain,
  colors:(slot,n)=>catalog[categories[slot]][n]||catalog[categories[slot]][0],
  getWorn:()=>worn.slice(),applyWorn,totalUnlockables};
})();
