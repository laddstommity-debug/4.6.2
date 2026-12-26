'use strict';

/**
 * Pocket Puck v2.5 isometric renderer & voxel sprite animator.
 * Preserves the miniature winter pond diorama aesthetic while adding:
 *  - Multi-stage wind-up & follow-through slap shot animations (knee bend, weight shift, twist, blade flash)
 *  - Goalkeeper diving save & recoil poses
 *  - Curved 4-color ground charge indicator beneath controlled skater
 *  - Velocity-dependent puck trails + air displacement effect
 *  - Board vibration, goalpost metallic flash, net stretch/recoil & directional camera shake
 */
(function initRenderer(global) {
  const CFG = global.GAME_CONFIG;
  const W = CFG.rink.width;
  const H = CFG.rink.height;
  const GW = CFG.rink.goalWidth;

  const cv = document.querySelector('#game');
  let c = cv.getContext('2d', { alpha: false }) || cv.getContext('2d');
  let R = 1.5, lowPerf = false;
  const C = 0.947, S = 0.321, K = 0.585, A = 0.74, Z = 0.60;
  cv.width = Math.round(720 * R);
  cv.height = Math.round(416 * R);
  c.scale(R, R);

  // Reuse one local surface per resolution, independent of screen size.
  // Store height as depth: at fixed projected x,y higher points are nearer.
  let modelDepth=null, portraitBuffer=null, rinkBuffer;
  function makeDepthBuffer(preview=false){
    const surface=document.createElement('canvas'),W=preview?384:256,H=preview?304:224;
    const scale=preview?4:2;
    let left,topY;
    surface.width=W;surface.height=H;
    const ctx=surface.getContext('2d'),image=ctx.createImageData(W,H);
    if(!image?.data)return null;
    const rgba=new Uint32Array(image.data.buffer),depth=new Float32Array(W*H);
    const colors=new Map();
    function paint(col){
      if(colors.has(col))return colors.get(col);
      const [r,g,b]=col[0]==='#'?[1,3,5].map(i=>parseInt(col.slice(i,i+2),16)):col.match(/\d+/g).map(Number);
      const result=0xff000000|(b<<16)|(g<<8)|r;
      if(colors.size>512)colors.clear();
      colors.set(col,result);return result;
    }
    const pixel=([x,y,z])=>[(x-left)*scale,(y-topY)*scale,z];
    function face(points,col){
      const pts=points.map(pixel),color=paint(col);
      let top=H,bottom=0;
      for(const p of pts){top=Math.min(top,p[1]);bottom=Math.max(bottom,p[1])}
      for(let y=Math.max(0,Math.ceil(top-.5));y<Math.min(H,bottom-.5);y++){
        let l=Infinity,r=-Infinity,zl,zr;
        for(let i=0;i<pts.length;i++){
          const a=pts[i],b=pts[(i+1)%pts.length];
          if((a[1]>y+.5)===(b[1]>y+.5))continue;
          const t=(y+.5-a[1])/(b[1]-a[1]);
          const x=a[0]+t*(b[0]-a[0]),z=a[2]+t*(b[2]-a[2]);
          if(x<l){l=x;zl=z}if(x>r){r=x;zr=z}
        }
        if(r<=l)continue;
        const slope=(zr-zl)/(r-l);
        for(let x=Math.max(0,Math.ceil(l-.5));x<Math.min(W,r-.5);x++){
          const z=zl+(x+.5-l)*slope,k=y*W+x;
          if(z>=depth[k]-.0001){depth[k]=z;rgba[k]=color}
        }
      }
    }
    function rod(a,b,col,width){
      const dx=b[0]-a[0],dy=b[1]-a[1],n=Math.hypot(dx,dy)||1;
      const edge=(p,d)=>[p[0]-dy*d/n,p[1]+dx*d/n,p[2]];
      const w=width/2;
      face([edge(a,w),edge(b,w),edge(b,-w),edge(a,-w)],col);
    }
    return {preview,face,rod,reset(x=360,y=207){
      left=x-W/(2*scale);topY=y-(preview?52.5:76);
      depth.fill(-Infinity);rgba.fill(0)},flush(){
      ctx.putImageData(image,0,0);
      c.imageSmoothingEnabled=true;
      c.drawImage(surface,left,topY,W/scale,H/scale);
    }};
  }
  function shirtDigits(Q,x,z,no){
    const glyphs=[31599,11415,29671,29647,23497,31183,31215,29257,31727,31695];
    const digits=String(no);
    for(let i=0;i<digits.length;i++)for(let j=0;j<15;j++){
      if(!(glyphs[+digits[i]]&(1<<(14-j))))continue;
      const y=(i*4+j%3-digits.length*2+.5)*1.35,h=z+3.4-Math.floor(j/3)*1.35;
      poly([Q(x,y,h),Q(x,y+1.35,h),Q(x,y+1.35,h-1.35),Q(x,y,h-1.35)],'#f5fbff');
    }
  }
  const P = (x, y, z = 0) => {const point=[
    360 + A * (C * (x - 380) - S * (y - 200)),
    207 + A * K * (S * (x - 380) + C * (y - 200)) - z * Z,
  ];if(modelDepth)point.push(z);return point};
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const len = Math.hypot;

  function poly(points, color, stroke) {
    if(modelDepth)return modelDepth.face(points,color);
    c.beginPath();
    points.forEach((p, i) => (i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1])));
    c.closePath();
    if (color) { c.fillStyle = color; c.fill(); }
    if (stroke) { c.strokeStyle = stroke; c.lineWidth = 1; c.stroke(); }
  }
  function rect(x, y, w, h, color) {
    c.fillStyle = color;
    c.fillRect(Math.round(x), Math.round(y), w, h);
  }
  function line(a, b, color, width = 1) {
    if(modelDepth&&a.length===3&&b.length===3)return modelDepth.rod(a,b,color,width);
    c.beginPath();
    c.moveTo(a[0], a[1]);
    c.lineTo(b[0], b[1]);
    c.strokeStyle = color;
    c.lineWidth = width;
    c.stroke();
  }
  function ellipse(x, y, rx, ry, col) {
    c.beginPath();
    c.ellipse(Math.round(x), Math.round(y), rx, ry, 0, 0, 7);
    c.fillStyle = col;
    c.fill();
  }
  function ovalWorld(x, y, rx, ry, color, stroke) {
    const pts = [];
    for (let i = 0; i < 48; i++) {
      const a = (i * Math.PI) / 24;
      pts.push(P(x + Math.cos(a) * rx, y + Math.sin(a) * ry));
    }
    poly(pts, color, stroke);
  }
  function beam(a, b, color, w) { line(P(...a), P(...b), color, w); }
  function disc(x, y, r, col) { ovalWorld(x, y, r, r, col); }

  let seed = 392;
  function rand() {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  }

  function shade(col, f) {
    const n = parseInt(col.slice(1), 16);
    return 'rgb(' + [n >> 16, (n >> 8) & 255, n & 255].map(v => Math.min(255, Math.round(v * f))).join(',') + ')';
  }

  function block(x, y, z, w, d, h, col, angle = 0) {
    const u = Math.cos(angle), v = Math.sin(angle);
    const base = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) =>
      P(x + (u * w * i - v * d * j) / 2, y + (v * w * i + u * d * j) / 2, z)
    );
    const top = base.map(([a, b]) => modelDepth?[a,b-h*Z,z+h]:[a,b-h*Z]);
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      const dx = base[j][0] - base[i][0];
      const dy = base[j][1] - base[i][1];
      if (dx < 0) {
        const color = shade(col, 0.78 - 0.19 * dy / Math.hypot(dx * K, dy));
        poly([base[i], base[j], top[j], top[i]], color);
      }
    }
    poly(top, col);
  }

  function pine(x, y, s) {
    const [a, b] = P(x, y);
    ellipse(a + 10 * s, b, 22 * s, 6 * s, '#7699bd70');
    block(x, y, 0, 9 * s, 9 * s, 26 * s, '#674c44');
    for (let j = 0; j < 3; j++) {
      const z = (12 + j * 22) * s, r = (33 - j * 6) * s, h = (47 - j * 3) * s;
      for (let k = 0; k < 2; k++) {
        const ring = [], q = k ? 0.94 : 1;
        for (let i = 0; i < 10; i++) {
          const t = (i * Math.PI) / 5;
          ring.push(P(x + r * q * Math.cos(t), y + r * q * Math.sin(t), z + (k ? 10 : 0) * s + (i % 2) * 4 * s));
        }
        for (const i of [5, 6, 7, 8, 9, 0, 4, 1, 3, 2]) {
          poly(
            [ring[i], ring[(i + 1) % 10], P(x, y, z + h + k * 4 * s)],
            (k ? ['#a5c6e2', '#bfdbef', '#e7f6fe', '#ffffff', '#f6fcff'] : ['#174757', '#1b5360', '#286978', '#367f83', '#408887'])[i % 5]
          );
        }
      }
    }
  }

  function lodge(x, y) {
    block(x, y, 0, 126, 84, 60, '#ad6142');
    for (let j = 0; j < 7; j++) block(x, y, j * 8, 128, 86, 2, '#774034');
    for (const i of [-41, 39]) {
      block(x + i, y + 44, 18, 25, 3, 28, '#542e32');
      block(x + i, y + 46, 21, 21, 2, 22, '#ffbe49');
      beam([x + i, y + 48, 21], [x + i, y + 48, 43], '#78432d', 1.6);
      beam([x + i - 10, y + 48, 32], [x + i + 10, y + 48, 32], '#78432d', 1.6);
    }
    block(x, y + 44, 0, 25, 4, 42, '#355261');
    block(x, y + 48, 0, 35, 15, 5, '#916b60');
    for (const sign of [-1, 1]) {
      const roof = [[x - 75, y, 102], [x + 75, y, 102], [x + 75, y + sign * 55, 53], [x - 75, y + sign * 55, 53]];
      poly(roof.map(p => P(...p)), '#6a4551');
      poly(roof.map(([a, b, h]) => P(a, b, h + 8)), sign === 1 ? '#f6fcff' : '#b8d2e9');
      beam([x - 75, y + sign * 55, 57], [x + 75, y + sign * 55, 57], '#c3dcef', 4);
    }
    poly([P(x + 65, y - 48, 57), P(x + 65, y, 102), P(x + 65, y + 48, 57)], '#733d32');
    block(x + 37, y - 14, 82, 14, 14, 36, '#99504a');
    block(x + 37, y - 14, 118, 18, 18, 5, '#efffff');
  }

  function lamp(x, y) {
    block(x, y, 0, 6, 6, 74, '#344563');
    block(x, y, 70, 17, 17, 5, '#344563');
    block(x, y, 75, 12, 12, 16, '#ffcc62');
    block(x, y, 91, 19, 19, 4, '#314668');
    block(x, y, 95, 15, 15, 4, '#ffffff');
    const [a, b] = P(x, y, 82);
    const g = c.createRadialGradient(a, b, 0, a, b, 26);
    g.addColorStop(0, '#fff8b6ee');
    g.addColorStop(1, '#ffb65100');
    ellipse(a, b, 26, 26, g);
  }

  const bg = document.createElement('canvas');
  bg.width = cv.width;
  bg.height = cv.height;

  // Snow or water, ambient wash and three colours of reflected light.
  const themes=[
    ['#c7ddf1','#ffffff00','#74bddc','#bfeaf8','#88cee7'],
    ['#ffd9ae','#ff72322b','#edab98','#ffedce','#98cde3'],
    ['#478fc3','#5476d31c','#56b5dc','#c6ffff','#78bcec'],
    ['#243862','#13184e57','#6182be','#a8d4ed','#798fc9'],
    ['#acc9ed','#8171cb18','#91b6e0','#e4efff','#9dcdeb'],
    ['#c2d9cc','#6249271e','#6ebabc','#d3f4e5','#85cbd6'],
    ['#ffe3ed','#ffacc928','#beb2e5','#ffedf4','#a6d5ec'],
    ['#175576','#12395b1a','#649fba','#c1ecef','#8fc5de']
  ];
  const glowCache = new Map();
  function glow(x,y,r,color){
    const qr=Math.max(4,Math.round(r*0.5)*2);
    const key=qr+'|'+color;
    let sprite=glowCache.get(key);
    if(!sprite){
      if(glowCache.size>=36)glowCache.clear();
      const s=document.createElement('canvas');
      s.width=qr*2;s.height=qr*2;
      const gx=s.getContext('2d');
      const g=gx.createRadialGradient(qr,qr,0,qr,qr,qr);
      const fade=color.startsWith('#')?color.slice(0,7)+'00':color.replace(/[\d.]+\)$/, '0)');
      g.addColorStop(0,color);g.addColorStop(1,fade);
      gx.fillStyle=g;gx.beginPath();gx.arc(qr,qr,qr,0,Math.PI*2);gx.fill();
      sprite=s;glowCache.set(key,sprite);
    }
    c.drawImage(sprite,Math.round(x-r),Math.round(y-r),r*2,r*2);
  }
  function floes(){
    for(let i=0;i<95;i++){
      const x=rand()*720,y=rand()*416;
      rect(x,y,4+rand()*24,1,'#c5fcff80');
      if(i%3)continue;
      const r=5+rand()*20;
      const rim=Array.from({length:7},(_,k)=>[x+r*Math.cos(k*.9),y+r*.45*Math.sin(k*.9)]);
      poly(rim.map(([u,v])=>[u,v+4]),'#6faec9');poly(rim,'#dbf6ff');
    }
  }
  function peaks(x,y,r){
    const top=[x,y-r],k=[x-r*.08,y-r*.35];
    poly([[x-r,y],top,k,[x,y]],'#7895b8');
    poly([top,[x+r,y],[x,y],k],'#4a668c');
    poly([[x-r*.63,y-r*.37],top,[x+r*.57,y-r*.43],[x+r*.17,y-r*.62],k,[x-r*.26,y-r*.55]],'#f5fcff');
    poly([top,[x+r*.57,y-r*.43],[x+r*.17,y-r*.62],k],'#bdd2eb');
  }
  function logs(x,y){
    for(let j=0;j<3;j++)for(let i=0;i<4-j;i++){
      const a=x+i*15+j*7,b=j*13;
      block(a,y,b,14,68,13,'#9c5939');
      block(a,y+35,b+1,12,2,11,'#efb977');
      block(a,y+37,b+4,5,1,5,'#a86945');
      if(j===2)block(a,y,b+13,15,66,3,'#ffffff');
    }
  }
  function launch(x,y,col){
    ovalWorld(x,y,64,28,'#081e433b');
    block(x,y,0,94,35,14,col);
    block(x,y,14,101,38,4,'#faf7dc');
    block(x+12,y,18,35,29,23,'#dfecf6');
    for(let i=0;i<3;i++)block(x+i*11,y+15,26,8,2,10,'#264662');
    block(x+12,y,41,42,35,5,col);
    block(x-14,y,18,3,3,57,'#393743');
    beam([x-14,y,65],[x-47,y,19],'#eadad4',1);
    block(x-6,y,65,16,2,9,'#ffac34');
  }
  function landscape(id,trees){
    if([2,7].includes(id))floes();
    if(id===0||id===5){
      for(const t of trees)if(t[3]<250 && (!id||rand()<.35))pine(...t);
      lodge(545,-114);
      if(id===5){
        block(658,-139,0,24,24,125,'#954536');
        for(let j=0;j<3;j++)block(658,-139,95+j*13,25,25,5,'#fbe8cf');
        for(let i=0;i<16;i++){
          block(102+i*18,-114,0,17,58,22+(i%3)*5,'#91603b');
          block(102+i*18,-114,22+(i%3)*5,18,60,4,'#f9ffff');
        }
        logs(388,-133);logs(700,-111);
      }
    }
    if(id===1||id===6){
      const dusk=id===1;
      if(League.lighting()!=='night'){glow(531,40,160,'#fff1b6ee');ellipse(531,40,24,24,'#fff6c6')}
      for(let i=0;i<8;i++)ellipse(i*110,104+Math.sin(i)*18,113,44,dusk?'#ca7874':'#edbddb');
      for(let i=0;i<7;i++)ellipse(i*120,133+Math.cos(i)*20,110,50,dusk?'#965771':'#fff5fb');
      if(dusk){
        for(let i=0;i<25;i++){
          const x=242+i*19,z=15+40*Math.sin(i*Math.PI/24);
          if(i%4===0)block(x,-129,0,9,67,z+29,'#573343');
          block(x,-129,z,19,64,7,'#bb6940');
          block(x,-98,z+25,20,4,5,'#723747');
          if(i%4===0){const [u,v]=P(x,-98,z+36);ellipse(u,v,4,6,'#fff5ad');glow(u,v,14,'#ffb52bee')}
        }
      }else{
        for(let i=0;i<14;i++)pine(300+i*38,-155+rand()*60,.24+rand()*.46);
      }
      pine(757,-114,1.4);pine(815,-90,1.05);
    }
    if(id===2){
      for(let i=0;i<24;i++){
        const x=150+i*28,h=38+rand()*82;
        block(x,-155,0,30,95,h,'#77cbe5');
        block(x,-155,h,32,97,9,'#ecffff');
      }
      for(let j=0;j<16;j++){
        const x=476+j*9,h=82+9*Math.sin(j*.45);
        block(x,-122,0,10,60,h,['#b8faff','#75dcff','#dcffff'][j%3]);
        block(x,-122,h,10,61,4,'#faffff');
        disc(x,-85,9+rand()*12,'#dffcff');
      }
    }
    if(id===3){
      if(League.lighting()==='day'||League.lighting()==='dusk')rect(0,0,720,416,'#90bad5');
      else{
      for(let i=0;i<100;i++)rect(rand()*720,rand()*150,1.5,1.5,'#ffffff');
      for(let i=0;i<720;i+=2){
        const y=42+23*Math.sin(i/68)+11*Math.sin(i/25);
        const g=c.createLinearGradient(i,y-62,i,y+18);
        g.addColorStop(0,'#a557ff00');g.addColorStop(.68,'#4affce88');g.addColorStop(1,'#4affce00');
        rect(i,y-62,2,80,g);
      }
      glow(568,42,55,'#cbecffff');ellipse(568,42,19,19,'#fffee1');
      }
      for(let i=0;i<26;i++)pine(290+22*i,-132,.36+rand()*.42);
      for(const x of [390,695]){
        block(x,-94,0,7,7,120,'#212643');
        block(x,-94,115,50,10,25,'#293659');
        for(let i=-1;i<2;i++)block(x+i*15,-88,119,11,3,17,'#f5ffff');
        glow(...P(x,-90,126),44,'#cffbffff');
      }
    }
    if(id===4){
      for(const t of [[310,100,85],[437,116,97],[661,145,139],[538,137,120],[742,164,108]])peaks(...t);
      for(let i=0;i<17;i++)pine(310+33*i,-95,.24+rand()*.55);
      line([346,0],[720,84],'#203960',2);
      for(const x of [488,644]){
        const y=(x-346)*84/374;
        rect(x,y,2,10,'#132943');rect(x-12,y+9,26,20,'#cd393a');rect(x-10,y+11,22,10,'#294464');rect(x,y+11,2,10,'#ed7858');
      }
    }
    if(id===7){
      launch(392,-125,'#c24b3a');launch(674,-121,'#ec8b37');
      const x=545,y=-144;
      ovalWorld(x,y,62,47,'#92aebe');
      for(let j=0;j<5;j++)block(x,y,j*20,47-j*4,47-j*4,20,j%2?'#bc3834':'#ffffff');
      block(x,y,100,44,44,7,'#273c4b');block(x,y,107,29,29,21,'#ffda72');
      block(x,y,128,40,40,8,'#bd4337');block(x,y,136,24,24,6,'#802d35');
      glow(...P(x,y,116),35,'#fffcd5ff');
    }
  }
  function foreground(id,trees){
    if([0,3,4,5].includes(id))for(const t of trees)if(t[3]>=250&&(id===0||rand()<.46))pine(...t);
    if(id===1){
      for(let j=0;j<25;j++)pine(70+j*28,550+rand()*94,.64+rand()*.72);
      for(let j=0;j<6;j++){
        const x=130+j*89;lamp(x,620);
        if(j===5)break;
        for(let n=0;n<8;n++){
          const point=i=>P(x+i*89/8,620,78-Math.sin(i*Math.PI/8)*23);
          line(point(n),point(n+1),'#77402e',1);
          if(n%2){ellipse(...point(n),3,4,'#fff497');glow(...point(n),10,'#ffbd54aa')}
        }
      }
    }
    if(id===2)for(let i=0;i<19;i++){
      const h=30+rand()*66,x=10+i*23;
      const y=577+rand()*70;block(x,y,0,25,58,h,'#8dcce9');block(x,y,h,25,58,7,'#efffff');
    }
    if(id===5){logs(104,516);logs(175,520);logs(247,530)}
    if(id===6){
      for(let j=0;j<13;j++)pine(100+j*54,655+rand()*48,.4+rand()*.72);
      for(let j=0;j<12;j++){
        const x=70+j*35;block(x,519,0,5,5,25,'#a88291');block(x+17,519,17,36,4,6,'#fffcff');
      }
      for(const x of [123,179,249,375]){
        disc(x,563,16,"#b78cbb55");block(x,563,0,23,16,14,'#fffafa');block(x+9,563,9,14,14,14,'#ffffff');
        for(const j of [-4,4])block(x+7,563+j,23,5,4,14,'#fffcfa');
        block(x+12,571,16,3,2,3,'#302346');
      }
    }
    if(id===7){launch(192,552,'#0eb6ab');launch(343,572,'#e45338')}
  }

  // A deterministic field, independent of the gameplay random stream.
  const flakes=Array.from({length:300},(_,i)=>{
    const r=n=>((Math.sin(n*64.32+9.8)*71451)%1+1)%1;
    return {x:r(i*5)*720,y:r(i*5+1)*416,d:.3+.7*r(i*5+2),phase:r(i*5+3)*6.28,threshold:r(i*5+4)};
  });
  function snowStrength(mode,id,t){
    if(mode==='clear')return 0;
    if(mode==='light')return .31;
    if(mode==='heavy')return 1;
    const shift=t*.113+id*2.12;
    return clamp([.38,.18,.62,.33,.68,.43,.22,.47][id]+.31*Math.sin(shift)+.13*Math.sin(.42*shift),0,1);
  }
  function skyLight(light,id){
    return light==='venue'?['day','dusk','day','night','day','day','dawn','dusk'][id]:light;
  }
  function winterLight(id,light){
    const dark=light==='night',warm=light==='dusk'||light==='dawn';
    if(dark){
      rect(0,0,720,416,id===3?'#09143622':'#0b174daf');
      for(let i=0;i<64;i++)rect(flakes[i].x,flakes[i].y*.11,1.3,1.3,'#effaff9c');
    }else if(warm){
      const wash=c.createLinearGradient(550,0,430,380);
      wash.addColorStop(0,light==='dawn'?'#ffdcd588':'#ff923d86');
      wash.addColorStop(1,'#50277958');rect(0,0,720,416,wash);
    }else{
      glow(560,8,218,'#fff5c976');
    }
  }
  function lightIce(light){
    const dark=light==='night',day=light==='day';
    const wash=c.createLinearGradient(460,52,260,363);
    wash.addColorStop(0,dark?'#163c8b95':day?'#fffbdf33':'#ffab716d');
    wash.addColorStop(.5,dark?'#253b7852':'#fff5ee0d');
    wash.addColorStop(1,dark?'#22347682':day?'#7cd3ff15':'#8967bd5a');
    rect(0,0,720,416,wash);
    if(!day){
      for(const [x,y] of [[38,24],[320,18],[706,24],[124,380],[652,378]]){
        const [u,v]=P(x,y);
        glow(u,v,70,dark?'#ffe7a8aa':'#ffedab68');
        for(let i=0;i<13;i++){
          const n=flakes[i];rect(u+(n.phase-3)*5,v+(n.y%55-26),3+n.d*9,1,'#fff7c766');
        }
      }
    }
  }
  function plume(x,y,t,wind){
    for(let i=0;i<8;i++){
      const f=(i/8+t*.27)%1;
      c.globalAlpha=(1-f)*.68;
      const a=x+wind*f*24+Math.sin(6*f+t*1.4)*f*5,b=y-f*49;
      ellipse(a,b,3+f*10,3+f*6,'#f2f6ff');
      rect(a-4-f*6,b-3,7+9*f,5,'#f8fcff');
    }
    c.globalAlpha=1;
  }
  function atmosphere(t,id,light,strength,snowBudget=1){
    const wind=.9+.48*Math.sin(.76*t)+.32*Math.sin(1.6*t);
    if(id===0||id===5){
      plume(...P(582,-128,123),t,wind);
      if(id===5)plume(...P(658,-139,126),t+1.4,wind);
      for(const x of [504,584])glow(...P(x,-66,32),17+Math.sin(4*t+x),'#ffb32d88');
    }
    if(id===7){
      const [x,y]=P(545,-144,116),angle=Math.sin(t*.73);
      poly([[x,y],[x+190*angle,y-45],[x+220*angle+38,y-3]],'#fff4ae49');
      glow(x,y,22+7*Math.cos(t*1.46),'#fff7bcff');
    }
    if(light==='night'&&!options.flashes){
      if(lowPerf){
        rect(0,18,720,22,id===3?'#5bffe31e':'#52ead312');
        rect(0,6,720,16,'#9d7cff0e');
      }else{
        const strong=id===3;
        const step=strong?5:10;
        const count=strong?135:72;
        const driftT=options.motion?0:t;
        for(let i=0;i<count;i++){
          const x=i*step,y=(strong?36:30)+Math.sin(x*.017+driftT*.38)*(strong?19:14)+Math.cos(x*.04-driftT*.48)*7;
          rect(x,y-9,step,strong?13:9,strong?'#5bffe326':'#52ead316');
          rect(x,y-21,step,strong?13:8,strong?'#69eaff14':'#9d7cff10');
        }
      }
    }
    if(light==='dusk'&&!options.flashes){
      rect(0,0,720,44,'#ff9a5b14');
      rect(0,44,720,38,'#ffd08a0b');
    }
    if(light!=='day'){
      for(const [x,y] of [[15,-55],[310,-55],[715,-55],[110,463],[650,463]])
        glow(...P(x,y,82),28+Math.sin(x+t*2),'#ffdf7fd9');
    }
    if(strength===0)return;
    // Depth layers share a gust, with stronger crosswind near the camera.
    const gust=Math.sin(.52*t)*13+Math.sin(1.37*t)*4;
    const drift=8*t+gust;
    const effBudget=lowPerf?Math.min(snowBudget,0.42):snowBudget;
    const flakeLimit=Math.max(48,Math.floor(flakes.length*clamp(effBudget,0.32,1)));
    for(let fi=0;fi<flakeLimit;fi++){
      const f=flakes[fi];
      if(f.threshold>strength)continue;
      const wave=Math.sin(t*.9+f.phase);
      const x=(f.x+drift*f.d*2+wave*8+720)%720;
      const y=(f.y+t*(12+31*f.d)+f.d*wave*5+416)%416;
      const fade=clamp((strength-f.threshold)*16,0,1);
      c.globalAlpha=fade*(.78+.2*wave);
      const near=f.d>.82;
      rect(x,y,near?2:1,near?2:1,near?'#fff':'#edfbffbf');
      if(near&&!lowPerf){
        rect(x-wind,y-2,1,2,'#ffffff86');
        if(strength>.6)rect(x-2*wind,y-4,1,2,'#ffffff51');
      }
    }
    c.globalAlpha=1;
    // Low streamers on the snowbanks outside the playing surface.
    const streamLim=lowPerf?strength*14:strength*36;
    for(let i=0;i<streamLim;i++){
      const f=flakes[i],x=(f.x+drift*4)%720,y=389+Math.sin(i)*22+Math.sin(t+i)*3;
      rect(x,y,7+wind*f.d*17,1,'#ffffff80');
    }
    // Angled heavy-snow gust wisps across the pond rim
    if(!lowPerf&&strength>.65&&!options.motion){
      c.globalAlpha=clamp((strength-.65)*.9,0,.32);
      for(let i=0;i<10;i++){
        const x=((i*97+drift*6.5)%780)-40,y=28+i*34+Math.sin(t*1.2+i)*8;
        rect(x,y,24+wind*12,1,'#e9faff');
      }
      c.globalAlpha=1;
    }
  }
  function breath(p,t){
    if(p.status==='knockdown')return;
    const f=(t*.71+p.id*.371)%1;
    if(f>.53)return;
    const [x,y]=P(p.x+p.fx*14,p.y+p.fy*14,p.role==='goalie'?41:36);
    const k=f/.53;
    c.globalAlpha=Math.sin(k*Math.PI)*.62;
    for(let i=0;i<3;i++){
      const u=k*(7+4*i);
      ellipse(x+u*(p.fx+.55),y+u*(p.fy*.42-.65),1.5+k*3,1+k*2.5,'#fff');
    }
    c.globalAlpha=1;
  }

  function bank(id) {
    const light=skyLight(League.lighting(),id);
    seed = 298;
    const theme=themes[id];
    rect(0,0,720,416,theme[0]);
    const trees = [];
    for (let y = -530; y < 900; y += 48) {
      for (let x = -340; x < 1190; x += 48) {
        const a = x + rand() * 37, b = y + rand() * 37;
        const [u, v] = P(a, b);
        if (u < -40 || u > 760 || v < 0 || v > 510 || (a > -105 && a < 865 && b > -97 && b < 540)) continue;
        if (Math.abs(a - 545) < 110 && Math.abs(b + 118) < 90) continue;
        trees.push([a, b, 0.65 + rand() * 0.83, v]);
      }
    }
    for (let i = 0; i < 1250; i++) {
      ellipse(rand() * 720, rand() * 416, rand() * 3 + 0.3, 0.8, rand() < 0.5 ? '#10426d16' : '#ffffff46');
    }
    trees.sort((a, b) => a[3] - b[3]);
    landscape(id,trees);
    for (let x = -60; x <= 830; x += 44) {
      block(x, -68, 0, 6, 6, 32, '#895745');
      block(x, -68, 32, 8, 8, 4, '#ffffff');
      block(x + 22, -68, 16, 44, 4, 8, '#aa7254');
    }
    for (const x of [15, 310, 715]) lamp(x, -55);
    foreground(id,trees);
    for (const x of [110, 650]) lamp(x, 463);
    for (const [x, y] of [[-55, 280], [810, 110], [238, 453], [536, 466]]) {
      for (const j of [-1, 1]) block(x + j * 26, y, 0, 5, 13, 13, '#704538');
      block(x, y, 12, 65, 16, 5, '#bd7950');
      block(x, y + 8, 15, 65, 3, 16, '#955e48');
      block(x, y + 8, 31, 66, 5, 3, '#ffffff');
    }
    // A timber path between the benches, including over open harbour water.
    for(let j=0;j<21;j++){
      block(280+j*10,470,-3,10,37,3,j%2?'#966445':'#af795b');
      block(280+j*10,489,0,10,4,3,'#edf9ff');
    }
    rect(0,0,720,416,theme[1]);
    winterLight(id,light);
    for (const z of [-20, -10, -4]) {
      block(380, 200, z, 794, 434, 6, z === -20 ? '#779cbd' : z === -10 ? '#95bdd6' : '#f6fbff');
    }
    const g = c.createLinearGradient(0, 70, 100, 340);
    g.addColorStop(0, theme[2]);
    g.addColorStop(.55,theme[3]);
    g.addColorStop(1,theme[4]);
    poly([[0, 0], [W, 0], [W, H], [0, H]].map(p => P(...p)), g, '#589ec7');
    c.save();
    c.clip();
    for (let i = 0; i < 85; i++) {
      const x = rand() * W, y = rand() * H;
      beam([x, y], [x + 110, y - 90], '#ffffff12', rand() * 20);
    }
    for (let i = 0; i < 1250; i++) {
      const x = rand() * W, y = rand() * H;
      beam([x, y], [x + rand() * 33, y + rand() * 22 - 11], i % 3 ? '#ffffff50' : '#427faf29', 0.6);
    }
    for (const x of [W / 3, (W * 2) / 3]) beam([x, 0], [x, H], '#3e93ce99', 3);
    for (const x of [0, W / 2, W]) beam([x, 0], [x, H], '#d4647f99', 2.5);
    ovalWorld(380, 200, 67, 67, '#e6faff44', '#568ebd');
    disc(380, 200, 6, '#518cb5');
    for (const x of [125, 635]) {
      for (const y of [97, 303]) {
        ovalWorld(x, y, 47, 47, null, '#cb8599');
        disc(x, y, 5, '#cd8498');
      }
    }
    for (const x of [0, W]) ovalWorld(x, 200, 57, 70, '#439cc75c', '#cc6078');
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3;
      beam([380 + 12 * Math.cos(a), 200 + 12 * Math.sin(a)], [380 + 48 * Math.cos(a), 200 + 48 * Math.sin(a)], '#67a6c7', 2);
      for (const d of [-1, 1]) {
        beam(
          [380 + 31 * Math.cos(a), 200 + 31 * Math.sin(a)],
          [380 + 31 * Math.cos(a) + 14 * Math.cos(a + d), 200 + 31 * Math.sin(a) + 14 * Math.sin(a + d)],
          '#67a6c7', 2
        );
      }
    }
    lightIce(light);
    c.restore();
    for (let i = 0; i < 38; i++) {
      const x = 10 + i * 20;
      block(x, -5, 0, 20, 10, 21, '#e6f5ff');
      block(x, -5, 20, 20, 11, 5, League.kit(i<19?0:1)[0]);
      block(x, -5, 25, 20, 8, 2, '#ffffff');
    }
    for (const x of [-5, 765]) {
      for (let i = 0; i < 20; i++) {
        if (i >= 7 && i < 13) continue;
        block(x, 10 + i * 20, 0, 10, 20, 10, '#ecfaff');
        block(x, 10 + i * 20, 10, 10, 20, 4, League.kit(x<0?0:1)[0]);
      }
    }
    for (let i = 0; i < 38; i++) {
      const x = 10 + i * 20;
      block(x, 405, -7, 20, 10, 10, '#eaf6ff');
      block(x, 405, 3, 20, 10, 3, League.kit(i<19?0:1)[0]);
    }
  }
  // Cache the far stand separately so its animation cadence never gates play.
  const stand=document.createElement('canvas');
  stand.width=cv.width;stand.height=190*R;
  let standKey='';
  function fans(t,goal,age,hit,hitX,info){
    const heat=options.motion?0:info.heat||0;
    const ink='#182c44',snow='#fffaf0';
    for(let i=0;i<24;i++){
      if(i===9||i===15)continue;
      const side=i<12?0:1,[coat,trim]=League.kit(side);
      const wx=48+27*i, [x,ground]=P(wx,-52-(i%3)*2);
      const phase=i*2.39, beat=Math.sin(t*2.8+phase);
      const delay=(i*7%11)*.014;
      const offset=info.eventAge-delay;
      const response=goal<0&&offset>0&&offset<.78;
      const roar=response&&side===info.eventSide&&(info.event==='save'||info.event==='hit');
      const wave=response?Math.sin(Math.PI*offset/.78):0;
      const cheering=(side===goal && age>=delay)||roar;
      const lost=(goal>=0&&!cheering&&side!==goal)||(response&&side!==info.eventSide&&info.event!=='hit');
      const shock=hit-Math.abs(wx-hitX)*.00045;
      const gasp=goal<0 && shock>0 && shock<.46 ? Math.sin(shock*6.83):0;
      const arc=roar?wave*(.55+.38*Math.sin(offset*17)):cheering?Math.max(0,Math.sin((age-delay)*(13+i%3))):0;
      const chant=heat*Math.max(0,Math.sin(t*8-i*.38));
      const y=ground-Math.round(arc*(8+i%4)+gasp*3+chant*4+wave*2);
      const lean=Math.round(beat*.8+(wx<hitX?-2:2)*gasp);
      const h=23+i%4+(cheering?2:0)-(lost?3:0)+Math.round(beat*.6);
      const skin=['#f9ba87','#b96c46','#ffdbac','#8f553d','#e9a273'][i%5];
      const box=(u,z,w,d,col)=>rect(x+lean+u,y-z,w,d,col);
      ellipse(x,ground,8,2,'#132c4c55');
      for(const sign of [-1,1])box(sign*3-2,6,5,6,ink);
      box(-6,h-10,12,h-14,coat);box(3,h-10,3,h-14,'#13203644');
      box(-5,h-2,10,9,skin);box(3,h-2,2,9,'#7e462b44');
      box(-4,h-5,1.6,2,ink);box(1,h-5,1.6,2,ink);
      if(gasp||cheering)box(-2,h-8,2,2,ink);
      box(-6,h+3,12,5,coat);box(3,h+3,3,5,'#102d4544');box(-7,h,14,3,trim);box(-4,h+4,9,2,coat);
      if(i%3)box(-1,h+7,4,4,snow);
      box(-6,h-10,13,3,trim);box(-4,h-12,3,5,trim);
      const flag=i===5||i===10||i===14||i===20;
      const cocoa=i%5===3;
      const scarf=!flag&&!cocoa&&(i%4===0||i===17);
      const sip=cocoa&&!cheering&&!lost?Math.max(0,Math.sin(t*1.5+phase)*3-2):0;
      const up=cheering?1:Math.max(gasp,wave*(lost?.36:.86),chant,!lost&&scarf?Math.max(0,beat):0);
      const level=scarf?12+up*(h+1):7+up*(h-6);
      for(const sign of [-1,1]){
        const z=sign===1&&flag?17+up*6:sign===-1&&cocoa&&!cheering?10+sip*7:level;
        const hand=x+lean+sign*(8+(sign===-1?-sip*4:0));
        line([x+lean+sign*6,y-h+13],[hand,y-z],coat,3);
        rect(hand-2,y-z-2,4,4,trim);
        if(sign===-1&&cocoa&&!cheering){
          rect(hand-2,y-z-5,5,5,'#af372a');rect(hand-2,y-z-6,5,2,snow);
          const w=(t*7+i)%7;rect(hand+Math.sin(w),y-z-7-w,2,2,'#ffffff99');
        }
      }
      if(scarf){
        box(-10,level+2,21,5,trim);
        for(let j=-9;j<10;j+=5)box(j,level+2,3,5,coat);
        box(8,level,3,7,trim);
      }
      if(flag){
        const wave=Math.sin(t*4+phase)*(cheering?6:3);
        line([x+lean+8,y-10],[x+8+wave,y-45],ink,1.6);
        for(let j=0;j<6;j++){
          const a=x+8+wave+3*j,b=y-45+Math.sin(t*6-j*.8+phase)*1.7;
          rect(a,b,3,11,coat);rect(a,b+4,3,3,trim);
        }
      }
    }
  }
  function pup(t){
    const phase=t*.78, x=380-86*Math.cos(phase), sign=Math.sin(phase)<0?-1:1;
    const run=Math.sin(phase)*Math.sin(t*16),y=470;
    const [u,v]=P(x,y);ellipse(u,v,11,3,'#0b315b44');
    const z=4+Math.abs(run)*3;
    for(const i of [-1,1])for(const j of [-1,1])
      block(x+i*6+j*run*4,y+j*3,0,4,4,z+1,'#f6e7ce');
    block(x,y,z,19,10,10,'#d98844');
    block(x+sign*7,y,z,4,12,12,'#e33e40');
    block(x+sign*11,y,z+6,12,12,10,'#f7a450');
    for(const j of [-1,1])block(x+sign*9,y+j*4,z+15,4,4,5,'#9d5029');
    block(x+sign*17,y,z+6,6,9,5,'#fff2dd');
    block(x+sign*20,y,z+9,3,5,3,'#162e42');
    block(x+sign*14,y+6,z+12,2,2,2,'#162e42');
    line(P(x-sign*8,y,z+6),P(x-sign*14,y+Math.sin(12*t)*6,z+12),'#fff2dd',3);
  }
  function drawCrowd(info){
    const {time,goal,age,hit,hitX}=info;
    const hz=lowPerf?6:15;
    const key=baked+':'+Math.floor(time*hz)+':'+goal+':'+Math.floor(hit*hz)+':'+info.event+':'+info.eventSide;
    if(key!==standKey){
      const main=c;c=stand.getContext('2d');c.save();
      try{
        c.clearRect(0,0,stand.width,stand.height);c.scale(R,R);
        fans(time,goal,age,hit,hitX,info);standKey=key;
      }finally{c.restore();c=main}
    }
    c.drawImage(stand,0,0,720,190);
    pup(time);
  }

  let baked='';
  function ensureVenue(){
    const id=League.venue(), key=id+League.lighting()+League.kit(0)[0]+League.kit(1)[0];
    if(key===baked)return;
    const main=c;
    c=bg.getContext('2d',{alpha:false})||bg.getContext('2d');c.save();
    try{c.scale(R,R);bank(id);baked=key}finally{c.restore();c=main}
  }

  function chargeColorForRatio(ratio) {
    if (ratio >= 0.90) return '#ff3c2e'; // Bright Red: 90–100%
    if (ratio >= 0.70) return '#ff8e33'; // Orange: 70–90%
    if (ratio >= 0.40) return '#ffe047'; // Yellow: 40–70%
    return '#f5fbff';                    // White: 0–40%
  }

  const idleNets=[];
  function net(side, front = false, effects = null, now = 0, impact = null) {
    const x = side === 0 ? 0 : W, dir = side === 0 ? -1 : 1, d = dir * 24;
    const y1 = H / 2 - GW / 2, y2 = H / 2 + GW / 2;
    const recoil = effects && effects.netRecoil ? effects.netRecoil[side] || 0 : 0;
    const shake = recoil > .01 ? Math.sin(now*68)*recoil*2.2 : 0;
    const fy1=y1+shake,fy2=y2+shake;
    const a=P(x,fy1),b=P(x,fy2);
    if (!front) {
      // Pin the corners and bar. The fabric stretches around the crossing point.
      const hit=impact?.side===side?impact:null;
      const rows=hit?20:10;
      if(!hit&&!shake&&idleNets[side]){
        const cached=idleNets[side];c.drawImage(cached.layer,cached.x,cached.y,cached.w,cached.h);return;
      }
      const cacheable=!hit&&!shake&&typeof OffscreenCanvas!=='undefined';
      const live=c;
      let surface,left,top;
      if(cacheable){
        left=Math.floor(Math.min(P(x,fy2)[0],P(x+d,fy2)[0]))-4;
        top=Math.floor(Math.min(P(x,fy1,34)[1],P(x+d,fy1,24)[1]))-4;
        surface=new OffscreenCanvas(180,240);c=surface.getContext('2d');
        if(c){c.scale(3,3);c.translate(-left,-top)}else c=live;
      }
      const mesh=[];
      for(let i=0;i<=rows;i++){
        const y=fy1+GW*i/rows;
        const dy=hit?(y-hit.y)/21:0;
        const bulge=hit&&i>0&&i<rows?hit.depth*Math.exp(-dy*dy):0;
        const col=[P(x,y,34)];
        for(const [z,bend] of [[24,.48],[16,.85],[8,1],[0,.84]])
          col.push(P(x+d+dir*bulge*bend,y,z));
        mesh.push(col);
      }
      for(let i=1;i<=rows;i++){
        const l=mesh[i-1],r=mesh[i];
        poly([l[0],r[0],r[1],l[1]],'#dcecefbf');
        poly([l[1],r[1],r[2],r[3],r[4],l[4],l[3],l[2]],'#a8cbd9');
      }
      for(let i=0;i<=rows;i++){
        const col=mesh[i];
        if(!hit||i%2===0)for(let j=1;j<5;j++)line(col[j-1],col[j],'#63869e',.95);
        if(i)for(let j=1;j<5;j++)line(mesh[i-1][j],col[j],j===4?'#975651':'#f2ffff',j===4?1.6:1);
      }
      if(c!==live){
        c=live;idleNets[side]={layer:surface,x:left,y:top,w:60,h:80};
        c.drawImage(surface,left,top,60,80);
      }
    } else {
      line(a, P(x, fy1, 34), '#dc3929', 2);
      line(b, P(x, fy2, 34), '#dc3929', 2);
      line(P(x, fy1, 34), P(x, fy2, 34), '#dc3929', 2);
      line(a, P(x, fy1, 33), '#f4b195');
      line(P(x, fy1, 35), P(x, fy2, 35), '#f4b195');

      // Metallic goalpost flash sparks on post clang
      if (!options.flashes && effects && effects.postFlashes && effects.postFlashes.length) {
        for (const pf of effects.postFlashes) {
          if (pf.side !== side) continue;
          const [fx, fy] = P(pf.x, pf.y, 14);
          const r = 4 + (1 - pf.t) * 9;
          c.save();
          c.globalAlpha = clamp(pf.t, 0, 1);
          rect(fx - r * 0.5, fy - 1.5, r, 3, '#fff9d6');
          rect(fx - 1.5, fy - r * 0.5, 3, r, '#ffffff');
          ellipse(fx, fy, 6 * pf.t, 6 * pf.t, '#ffe066');
          c.restore();
        }
      }
    }
  }

  function drawBoardVibrations(effects, now) {
    if (!effects || !effects.boardVib) return;
    const bv = effects.boardVib;
    const jitter = Math.sin(now * 85) * 1.8;
    const drawEdge = (a, b, mag) => {
      if (mag <= 0.01) return;
      c.save();
      c.globalAlpha = clamp(mag * 1.6, 0, 0.9);
      line(a, b, '#ffffff', 1.8 + mag * 2.5);
      c.restore();
    };
    if (bv.top > 0) drawEdge(P(0, jitter * bv.top, 20), P(W, jitter * bv.top, 20), bv.top);
    if (bv.bottom > 0) drawEdge(P(0, H + jitter * bv.bottom, 6), P(W, H + jitter * bv.bottom, 6), bv.bottom);
    if (bv.left > 0) drawEdge(P(jitter * bv.left, 0, 12), P(jitter * bv.left, H, 12), bv.left);
    if (bv.right > 0) drawEdge(P(W + jitter * bv.right, 0, 12), P(W + jitter * bv.right, H, 12), bv.right);
  }

  function drawPuckTrail(puck) {
    const tr = puck.trail;
    if (!tr || tr.length < 2) return;
    const isPassTransit = puck.state === 'PASS_IN_TRANSIT';
    for (let i = 1; i < tr.length; i++) {
      const a = tr[i - 1];
      const b = tr[i];
      const t = i / (tr.length - 1); // 0 = tail, 1 = head
      const spd = b.speed || 0;
      if (spd < 110) continue;
      const pa = P(a.x, a.y, 1.5);
      const pb = P(b.x, b.y, 1.5);

      if(!isPassTransit && b.tier!=null){
        // A short white flick, an icy blue snap, then amber for a full slap shot.
        if(b.tier<2){
          if(t>(b.tier===0?.7:.48))line(pa,pb,'rgba(255,255,255,'+(.72*t)+')',b.tier===0?1.6:2.7);
        }else{
          const max=b.tier===3;
          const fade=t*t*clamp(spd/560,0,1);
          line(pa,pb,(max?'rgba(255,138,36,':'rgba(49,138,235,')+.75*fade+')',1+t*(max?8:5));
          line(pa,pb,(max?'rgba(255,239,156,':'rgba(209,251,255,')+.96*t+')',1+t*(max?4:2));
          if(max&&t>.35){
            line(pa,pb,'#fffdf4',1.7);
            if(i%3===0)rect(pa[0],pa[1]+(i%2?5:-5),2,2,'#ffe58b');
          }
        }
      }else if (isPassTransit && spd >= 385) {
        // Driven / Max pass crisp cyan-white ice trail (visually distinct from slap shots)
        const alphaScale = spd >= 460 ? 0.72 : 0.48;
        line(pa, pb, `rgba(82,232,255,${(t * alphaScale).toFixed(3)})`, 2.0 + t * 2.6);
        line(pa, pb, `rgba(235,252,255,${(t * 0.76).toFixed(3)})`, 0.9 + t * 1.4);
      } else if (spd < 260) {
        // Low speed: short translucent streak
        if (t < 0.45) continue;
        line(pa, pb, `rgba(245,251,255,${(t * 0.24).toFixed(3)})`, 2.0 * t);
      } else if (spd < 600) {
        // Medium speed: crisp thin white ice streak
        if (t < 0.22) continue;
        line(pa, pb, `rgba(245,251,255,${(t * 0.48).toFixed(3)})`, 1.4 + t * 2.1);
      } else if (spd < 880) {
        // High speed: longer blue-white streak
        line(pa, pb, `rgba(140,224,255,${(t * 0.42).toFixed(3)})`, 2.2 + t * 4.2);
        line(pa, pb, `rgba(255,255,255,${(t * 0.72).toFixed(3)})`, 1.0 + t * 2.2);
      } else {
        // Max slap shot: bright white core + pale cyan glow + pixelated edge flecks
        line(pa, pb, `rgba(122,238,255,${(t * 0.52).toFixed(3)})`, 3.4 + t * 6.4);
        line(pa, pb, `rgba(255,255,255,${(t * 0.92).toFixed(3)})`, 1.6 + t * 3.0);
        if (i % 2 === 0 && t > 0.25) {
          rect(pa[0] + (i % 4 === 0 ? -3 : 2), pa[1] + (i % 3 === 0 ? -2 : 2), 2, 2, 'rgba(205,248,255,0.75)');
        }
      }
    }

    // Air displacement chevron at max slap shot velocity
    const curSpeed = len(puck.vx, puck.vy);
    if (curSpeed >= 880 && !puck.owner) {
      const nx = puck.vx / curSpeed, ny = puck.vy / curSpeed;
      const px = -ny, py = nx;
      const tip = P(puck.x + nx * 12, puck.y + ny * 12, 2.5);
      const wingL = P(puck.x - nx * 10 + px * 11, puck.y - ny * 10 + py * 11, 2.5);
      const wingR = P(puck.x - nx * 10 - px * 11, puck.y - ny * 10 - py * 11, 2.5);
      c.save();
      c.globalAlpha = 0.52;
      line(wingL, tip, '#e2faff', 1.8);
      line(wingR, tip, '#e2faff', 1.8);
      c.restore();
    }
  }

  function drawGoalieSprite(p, now, isMenuIdle) {
    const gk = p.gk || null;
    let pose = (gk && gk.pose) || {
      butterfly: 0, gloveExtend: 0, blockerExtend: 0, stickSweep: 0,
      padFlare: 0, diveRoll: 0, diveDir: 0, crouch: 0.35, recoil: 0,
      celebrate: 0, slump: 0, holdTuck: 0, shuffleCycle: 0,
    };
    const st = gk ? gk.state : 'IDLE';
    const {reach,brace,turnBack,visual}=global.PocketPuckGoalie.savePose(p,pose);
    pose=visual;
    const scale = (CFG.goalie && CFG.goalie.modelScale) || 1.13;
    const isDown = p.status === 'knockdown';
    const isStumble = p.status === 'stumble' || p.status === 'vulnerable';

    const baseA = p.angle != null ? p.angle : (p.team === 0 ? 0 : Math.PI);
    const idleSway = (isMenuIdle || st === 'IDLE') ? Math.sin(now * 2.1 + p.phase) * 0.05 : 0;
    const slumpTwist = pose.slump > 0.05 ? Math.sin(now * 2.4) * 0.16 * pose.slump : 0;
    const a = isDown
      ? baseA + p.tumbleSpin
      : baseA + idleSway + slumpTwist;
    const u = Math.cos(a), v = Math.sin(a), front = S * u + C * v, side = C * u - S * v;

    // Keep the skates planted while the shoulders absorb a hard save.
    const shock=pose.recoil*(1-(pose.visualDive||0)*.55);
    const recoilShift = -pose.recoil * 4.0 + (isStumble ? -3.5 : 0);
    const recoilAt=z=>recoilShift-shock*clamp((z-12)/34,0,1)*8;
    // Dive direction is rink-relative. Mirror it for the opposite goal.
    const roll=clamp(pose.visualDive||0,0,1);
    const dd=(pose.visualSide||1)*(p.team===0?1:-1);
    const push=Math.sin(Math.PI*roll)*(st.startsWith('DIVE')?1:0);
    const rise=Math.sin(Math.PI*roll)*(st==='RECOVERING'?1:0);
    const core=dd*1.14*roll+reach*.37;
    const pivot=17-pose.butterfly*6.5;
    // Each segment rotates about its own joint in the lateral / vertical plane.
    function joint(theta,j0,z0,dj,dz){
      const co=Math.cos(theta),si=Math.sin(theta);
      return (i,j,z)=>{
        const y=j0+dj+co*(j-j0)+si*(z-z0);
        const h=z0+dz+co*(z-z0)-si*(j-j0);
        return P(p.x+(i+recoilAt(z))*u-y*v,p.y+(i+recoilAt(z))*v+y*u,h);
      };
    }
    const hip=-dd*roll*5;
    const lift=(15-pivot)*roll+push*3-rise*2;
    const body=joint(core,0,pivot,hip,lift);
    let Q=body;
    function B(i,j,z,w,d,h,col){
      if(roll<.001 && !reach && !turnBack)return block(p.x+(i+recoilAt(z))*u-j*v,p.y+(i+recoilAt(z))*v+j*u,z,w*scale,d*scale,h,col,a);
      const points=[];
      for(const dh of [0,h])for(const [di,dj] of [[-1,-1],[1,-1],[1,1],[-1,1]])
        points.push(Q(i+di*w*scale/2,j+dj*d*scale/2,z+dh));
      for(const [a0,b0,c0,d0,f] of [[0,1,2,3,.62],[4,7,6,5,1],[0,4,5,1,.77],[1,5,6,2,.92],[2,6,7,3,.81],[3,7,4,0,.72]]){
        const a1=points[a0],b1=points[b0],c1=points[c0];
        if((b1[0]-a1[0])*(c1[1]-a1[1])<(b1[1]-a1[1])*(c1[0]-a1[0]))
          poly([a1,b1,c1,points[d0]],f===1?col:shade(col,f));
      }
    }
    const ink = '#223553';
    const darkInk = '#16243a';
    const [pattern,helmet,stick]=Locker.look(p);
    const coat = (p.previewKit||League.kit(p.team))[0];
    const shell=helmet?Locker.colors(1,helmet)[4]:coat;
    const stripe=helmet?Locker.colors(1,helmet)[5]:'#f5fbff';
    const trim = (p.previewKit||League.kit(p.team))[1];
    const padCol = '#f5fbff';
    const padStripe = (p.previewKit||League.kit(p.team))[0];
    const padTrim = (p.previewKit||League.kit(p.team))[1];
    const leather = '#2d445f';
    const white = '#f5fbff';
    const [x, y] = Q(0, 0, 0);
    const order = side > 0 ? [-1, 1] : [1, -1];

    c.save();
    if(p.protectTimer>0&&!isDown)ellipse(x,y,14,5,'#fff6a04d');

    if (isDown) {
      const hop = Math.abs(Math.sin(p.tumbleSpin * 2)) * 4;
      B(-13, -6, 3 + hop, 15, 11, 7, padCol);
      B(-13, 6, 5 + hop, 15, 11, 7, padCol);
      B(-2, 0, 4 + hop, 24, 24, 12, coat);
      B(-2, 0, 9 + hop, 25, 25, 3, white);
      B(13, 0, 6 + hop, 20, 22, 12, coat);
      B(19, 0, 7 + hop, 5, 16, 8, white);
      line(Q(-4, -10, 10 + hop), Q(16, -24, 4 + hop), '#182942', 2.8);
      c.restore();
      return;
    }

    const speed = Math.min(1, len(p.vx, p.vy) / 130);
    const shuffleSway = Math.sin(pose.shuffleCycle || 0) * speed;
    const hop = pose.celebrate > 0.1 ? Math.abs(Math.sin(now * 10)) * 7 * pose.celebrate : 0;
    const bob = hop - pose.crouch * 5.2 - pose.butterfly * 4.5 - pose.slump * 3.8 + (isMenuIdle ? Math.sin(now * 2.8 + p.phase) * 0.9 : 0);
    const lean = pose.crouch * 2.8 + pose.holdTuck * 2.0 - pose.slump * 3.2;

    // 1. Oversized rectangular leg pads (standing stance -> butterfly flare!)
    const padLatBase = 8.4 + pose.padFlare * 7.2 + pose.crouch * 1.4;
    const padHeight = Math.max(10, 21 - pose.butterfly * 9.5 - 9*roll);
    const padWidth = 7.5 + pose.butterfly * 4.0;
    const padDepth = 13.5 + pose.butterfly * 5.5;
    for (const d of order) {
      const shuff = shuffleSway * d * 3.4;
      const pj = d * padLatBase + shuff * 0.35 + d*Math.max(0,d*reach)*5;
      const pi = 4.5 + pose.butterfly * 2.2 + (st === 'PAD_SAVE' && d * gk.saveDirY > 0 ? 4.5 : 0);
      const trailing=d!==dd;
      Q=joint(-d*roll*(trailing?.77:.42),pj,8,hip+(trailing?-dd*10:0)*roll,roll*6+(trailing?push*5:0));
      // Skate steel + boot under pad
      B(pi - 3, pj, 0 + hop, 15, 3, 3, '#637b97');
      B(pi - 2, pj, 2 + hop, 14, 9, 6, ink);
      // Main oversized white rectangular leg pad
      B(pi, pj, 3 + hop, padWidth, padDepth, padHeight, padCol);
      // Contrasting team vertical/horizontal pad stripes & knee block
      B(pi + padWidth * 0.36, pj, 5 + hop, 2.2, padDepth * 0.56, Math.max(6, padHeight - 5), padStripe);
      B(pi + padWidth * 0.38, pj + d * 2, 7 + hop, 2.2, 3.2, Math.max(4, padHeight - 9), padTrim);
      B(pi - 1, pj, 3 + padHeight + hop, 8, 10, 4, ink);
    }

    Q=body;
    function glove(d){
      const leading=d===dd;
      // Extend the upper arm towards the save, tuck the trailing hand.
      return joint(core*.38,d*15,pivot+4,hip+dd*roll*(leading?24:13)+reach*(d*reach>0?9:3),lift+(leading?-10:1)*roll-Math.max(0,d*reach)*6);
    }
    function goalieStick(){
    // 4. Wider Goalie Stick (broad paddle + wide blade resting on ice)
    const sweep = pose.stickSweep;
    const stickShiftI = 18 + sweep * 8 - pose.butterfly * 2;
    const stickShiftJ = 5 + sweep * (gk && gk.saveDirY ? gk.saveDirY * 9 : 8) - pose.holdTuck * 6;
    const stickZ = 1.5 + pose.celebrate * 15 + hop;
    const gripPt = glove(1)(9+lean+pose.blockerExtend*7,16+pose.blockerExtend*6.5,torsoZ+3+pose.celebrate*14+pose.blockerExtend*8-pose.butterfly*3);
    const ice=joint(0,0,0,dd*roll*17+reach*10,0);
    const heelPt=ice(stickShiftI,stickShiftJ,stickZ);
    const toePt=ice(stickShiftI+15,stickShiftJ+10,stickZ);
    const paddlePt=gripPt.map((v,i)=>v+(heelPt[i]-v)*.48);
    line(gripPt, paddlePt, '#182942', 3.0);
    // Wide goalie paddle shaft
    line(paddlePt, heelPt, '#e7f4fb', 4.8);
    line(paddlePt, heelPt, padStripe, 2.2);
    tapeStick(gripPt,heelPt,stick);
    // Wide goalie blade on ice
    const stickFlash = st === 'STICK_SAVE' || st === 'DISTRIBUTING';
    hockeyBlade(heelPt,toePt,stickFlash?'#7efaff':white,true);

    }
    // 2. Broader goalie pants & protective chest/shoulder rig
    const torsoZ = Math.max(10, 17 - pose.butterfly * 6.5) + hop;
    if(front<0)goalieStick();
    B(lean * 0.4, 0, Math.max(7, torsoZ - 6), 19, 25, 9, ink);
    if(front<0)drawGoalieArm(order[0]);
    B(lean, 0, torsoZ, 21, 28, 18, coat);
    jersey(B,lean,torsoZ+5,pattern);
    // Chest protector padding plates & team striping
    B(lean + 4, 0, torsoZ + 2, 16, 29, 13, padCol);
    B(lean + 4.5, 0, torsoZ + 5, 16.5, 29.5, 4, coat);
    B(lean + 4.5, 0, torsoZ + 1, 16.5, 29.5, 2.5, trim);
    if (front < 0) B(lean - 9, 0, torsoZ + 8, 2, 8, 6, white);

    // 3. Catching Glove (-1 side) and Blocker (+1 side)
    function drawGoalieArm(d) {
      const isGlove = d < 0;
      const ext = isGlove ? pose.gloveExtend : pose.blockerExtend;
      const raise = (isGlove ? pose.gloveExtend * 9 : pose.blockerExtend * 8)
        + pose.celebrate * 14
        - pose.slump * 4
        - pose.butterfly * 3;
      const tuck = isGlove ? pose.holdTuck * 5.0 : 0;
      const armI = 4 + lean + ext * 7 - tuck;
      const armJ = d * (14.5 + ext * 6.5 - tuck * 0.65);
      const armZ = torsoZ + 2 + raise;

      Q=glove(d);
      if(roll>0||Math.abs(reach)>.12)line(body(lean,d*10,torsoZ+11),Q(armI,armJ,armZ+5),coat,8);
      // Upper sleeve
      B(armI - 1, armJ, armZ, 11, 9, 11, coat);
      B(armI, armJ, armZ, 11.5, 9.5, 3.5, trim);

      if (isGlove) {
        // Large baseball-style catching glove / trapper
        B(armI + 5, armJ - 1.5, armZ - 3, 10, 13, 11, leather);
        B(armI + 6.5, armJ - 2, armZ - 2, 7, 11, 9, padCol);
        B(armI + 7, armJ - 2.5, armZ, 5, 7, 5, padStripe);
      } else {
        // Rectangular goalie blocker board
        B(armI + 5, armJ + 1.5, armZ - 3, 12, 10, 12, padCol);
        B(armI + 6, armJ + 2.0, armZ - 1, 11, 8, 4, padStripe);
        B(armI + 6, armJ + 2.0, armZ + 4, 11, 8, 2, trim);
      }
      Q=body;
    }

    if(front>=0)drawGoalieArm(order[0]);
    drawGoalieArm(order[1]);

    if(front>=0)goalieStick();

    // 5. Detailed Goalie Mask & Visible Face Cage
    const headZ = torsoZ + 17 - pose.slump * 4 + pose.celebrate * 2;
    const headI = 4 + lean + (pose.slump * 2);
    if(turnBack)Q=joint(core+turnBack*.22,0,headZ,hip+turnBack*3,lift);
    B(headI, 0, headZ, 23, 25, 18, padCol);
    // Mask team crown & side striping
    B(headI - 1, 0, headZ + 11, 24, 25, 7, shell);
    B(headI, 0, headZ + 17, 17, 7, 2, helmet?stripe:trim);
    if(front>0){
      const mask=(j,z,w,h,color)=>{
        const q=(d,v)=>Q(headI+11.5*scale,j+d,headZ+z+v);
        poly([q(-w/2,0),q(w/2,0),q(w/2,h),q(-w/2,h)],color);
      };
      mask(0,0,22,11,'#cfdce8');
      for(const z of [1,5,9])mask(0,z,22,1.5,darkInk);
      for(const j of [-7,0,7])mask(j,0,1.5,11,darkInk);
    }

    // Brief subtle celebration / concede visual cue
    if (st === 'CONCEDED' && !options.flashes && Math.floor(now * 6) % 2 === 0) {
      rect(x - 1, y - 54, 2, 5, '#ff8e66');
    } else if (st === 'CELEBRATING') {
      const sy = y - 54 - hop;
      rect(x - 4, sy, 2, 2, '#ffe653');
      rect(x + 3, sy - 2, 2, 2, '#ffffff');
    }

    c.restore();
  }


  function jersey(B,x,z,pattern){
    if(!pattern)return;
    const [,,,,light,dark]=Locker.colors(0,pattern);
    B(x,0,z,22,28,3,dark);
    B(x,0,z+3,22,28,2,light);
    if(pattern===1)B(x,0,z+7,22,28,2,light);
    if(pattern===2)for(let k=-2;k<=2;k++)B(x,k*5,z+3+Math.abs(k)*2,22,5,3,light);
    if(pattern===3){
      for(const sign of [-1,1]){
        B(x+sign*11,0,z+6,2,10,3,light);B(x+sign*11,0,z+3,2,3,10,light);
        B(x,sign*13,z+9,17,4,3,light);
      }
    }
  }
  // The heel meets the shaft. The toe curves gently up and away from it.
  function hockeyBlade(heel,toe,color,keeper=false){
    const width=keeper?5.3:4.1;
    function at(t,lift=0){
      return heel.map((v,i)=>v+t*(toe[i]-v)+(i===1?-lift*Z:i===2?lift:0));
    }
    const base=at(-.035),bend=at(.74),end=at(.98,1.2);
    line(base,bend,'#0b1c31',width+.9);
    line(at(.67),end,'#0b1c31',width+.9);
    line(base,bend,color,width);
    line(at(.67),end,color,width-.35);
    line(at(.16,1.4),at(.68,1.4),keeper?'#92b3c9':'#63819b',.78);
    for(const t of [.61,.73])line(at(t,-1.9),at(t+.025,2.4),keeper?'#344b61':'#f2ecda',1.15);
  }
  function tapeStick(a,b,style){
    if(!style)return;
    const [,,,,base,wrap]=Locker.colors(2,style);
    const at=f=>a.map((v,i)=>v+f*(b[i]-v));
    line(a,b,'#14293f',3.5);line(a,b,base,2.2);
    for(let n=0;n<4;n++)line(at(.11+n*.22),at(.20+n*.22),wrap,2.4);
  }
  let v42SurgeTeam=-1,v42Overtime=false;
  function iceSurface(marks,t,players,light,wearEvents){
    c.save();
    poly([P(0,0),P(W,0),P(W,H),P(0,H)]);
    c.clip();
    // 4.2 subtle match wear: capped frosted crease spray & board scuff marks
    if(wearEvents&&wearEvents.length){
      c.save();
      for(let i=0;i<wearEvents.length;i++){
        const w=wearEvents[i];
        const [wx,wy]=P(w.x,w.y);
        if(w.kind==='crease'){
          c.globalAlpha=0.14;
          ellipse(wx,wy,w.r*0.9,w.r*0.42,'#e9f6f5');
        }else{
          c.globalAlpha=0.16;
          ellipse(wx,wy,w.r*0.7,w.r*0.28,'#c8e6f5');
        }
      }
      c.restore();
    }
    // Project each paired scratch once. Camera zoom is applied by the canvas.
    for(let band=0;band<3;band++){
      c.beginPath();
      for(const m of marks){
        const age=t-m.t;
        if(age<0||age>=14||(age<1?0:age<5?1:2)!==band)continue;
        if(!m.pairs){
          m.pairs=[];
          for(const side of [-1,1]){
            m.pairs.push(...P(m.ax+m.nx*side,m.ay+m.ny*side),
                         ...P(m.bx+m.nx*side,m.by+m.ny*side));
          }
        }
        const v=m.pairs;
        c.moveTo(v[0],v[1]);c.lineTo(v[2],v[3]);
        c.moveTo(v[4],v[5]);c.lineTo(v[6],v[7]);
      }
      c.lineWidth=band===0?1:.8;
      c.strokeStyle=['#faffffa3','#faffff53','#efffff28'][band];
      c.stroke();
    }
    const night=light==='night',warm=light==='dusk'||light==='dawn';
    for(const p of players){
      const [x,y]=P(p.x,p.y),height=(p.hop||0)/13;
      const prone=p.status==='knockdown';
      const shift=night?-5:warm?12:6;
      // Broken bands of reflected jersey colour on the rough ice.
      const kit=League.kit(p.team);
      c.globalAlpha=(night?.22:.14)*(1-height*.55);
      const reach=prone?8:20;
      if(lowPerf){
        rect(x-8,y+5,16,3,kit[0]);
        rect(x-6,y+10,12,2,kit[1]);
      }else{
        for(let j=0;j<6;j++){
          const ripple=Math.sin(t*2+j*3+p.id)*1.6;
          const w=19-j*1.5;
          rect(x-w/2+ripple,y+4+j*reach/6,w,2,j===2?kit[1]:kit[0]);
        }
      }
      c.globalAlpha=1;
      ellipse(x+shift,y+2,prone?26:warm?22:17,6,night?'#20336460':'#3663a246');
      c.globalAlpha=1-height*.65;
      ellipse(x,y,prone?20:12,4,'#193d656e');
      c.globalAlpha=1;
    }
    // Deterministic spray arcs share the recording clock with the cut.
    for(let j=marks.length-1;j>=0;j--){
      const m=marks[j],age=t-m.t;
      if(age>.4)break;
      if(age<0||m.power<=0)continue;
      const u=age/.4;
      c.globalAlpha=(1-u)*.93;
      const sprayCount=lowPerf?(1+3*m.power):(2+7*m.power);
      for(let i=0;i<sprayCount;i++){
        const spread=((i*7)%11-5)*.14;
        const d=u*(14+28*m.power)*(1+(i%3)*.19);
        const z=4*u*(1-u)*(3+(i%4)*2+6*m.power);
        const [x,y]=P(m.x+d*(m.sx-m.sy*spread),m.y+d*(m.sy+m.sx*spread),z);
        rect(x,y,i%2?1:2,2,i%3?'#fff':'#b9eaff');
      }
    }
    c.restore();
  }

  function skateDust(p,t){
    const style=Locker.look(p)[3],speed=Math.hypot(p.vx,p.vy);
    if(!style||speed<78||p.role==='goalie'||p.status==='knockdown')return;
    const item=Locker.colors(3,style),dx=p.vx/speed,dy=p.vy/speed;
    const lim=lowPerf?8:18;
    for(let i=0;i<lim;i++){
      const f=(t*2.4+i*(lowPerf?.24:.137))%1,d=12+f*45,l=(i%2?1:-1)*(6+Math.sin(i*17)*f*8);
      const [x,y]=P(p.x-d*dx-l*dy,p.y-d*dy+l*dx,Math.sin(f*3.14)*(i%4));
      c.globalAlpha=(1-f)*.85;
      rect(x,y,2.4,1.8,item[4+i%2]);
      if(style===3&&i%4===1){rect(x+.5,y-1,1,4,item[5]);rect(x-1,y,4,1,item[5])}
    }
    c.globalAlpha=1;
  }
  // Local x points along the skater's chest, local y across the shoulders.
  // Use the hit clock for the whole pose so replay and pause stay in sync.
  function fallen(p,base){
    const t=clamp(1-p.statusTimer/(p.fallDuration||1),0,1);
    function ease(start,end){
      const q=clamp((t-start)/(end-start),0,1);
      return q*q*(3-2*q);
    }
    const impact=p.fallAngle??base, dir=Math.cos(impact-base)>=0?1:-1;
    const delta=impact-base+(dir<0?Math.PI:0);
    const down=ease(0,.30)*(1-ease(.56,.98));
    const yaw=base+Math.atan2(Math.sin(delta),Math.cos(delta))*down;
    const u=Math.cos(yaw),v=Math.sin(yaw),front=S*u+C*v,side=C*u-S*v;
    const brace=ease(.52,.76)*(1-ease(.76,1));
    const kick=ease(.06,.26)*(1-ease(.28,.53));
    const thump=ease(.28,.35)*(1-ease(.35,.46));
    const pitch=dir*(1.49*ease(.015,.30)*(1-ease(.55,.92))-.13*thump)-.4*brace;
    const hip=[-dir*9*down-4*brace,0,18-10*down-4*brace+2*thump];
    const [pattern,helmet,stick]=Locker.look(p);
    const [coat,trim]=League.kit(p.team),ink='#223553',white='#f5fbff';
    const shell=helmet?Locker.colors(1,helmet)[4]:coat;
    const stripe=helmet?Locker.colors(1,helmet)[5]:white;
    const project=([x,y,z])=>P(p.x+x*u-y*v,p.y+x*v+y*u,z);
    const depth=([x,y,z])=>front*x+side*y+z*A*K/Z;
    const queue=[];
    function local([x,y,z],angle){
      const co=Math.cos(angle),si=Math.sin(angle);
      return (i,j,h)=>[x+i*co+h*si,y+j,z+h*co-i*si];
    }
    // Paint only camera-facing planes of each pitched voxel.
    function box(pos,w,d,h,col,r=0,bias=0){
      const point=local(pos,r),co=Math.cos(r),si=Math.sin(r);
      const pieces=[];
      for(const [axis,view,light] of [[0,front*co-si*A*K/Z,.78-.22*si],[1,side,.73],[2,front*si+co*A*K/Z,.82+.21*co]]){
        if(Math.abs(view)<.001)continue;
        const sign=Math.sign(view),dim=[w/2,d/2,h/2];
        const face=[[-1,-1],[1,-1],[1,1],[-1,1]].map(([a,b])=>{
          const s=[sign,a,b];return project(point(...dim.map((n,k)=>n*s[(k-axis+3)%3])));
        });
        pieces.push([face,shade(col,Math.min(1,light))]);
      }
      queue.push([depth(pos)+bias,()=>{for(const [face,color] of pieces)poly(face,color)}]);
    }
    function limb(a,b,width,color){
      const mid=a.map((n,i)=>(n+b[i])/2);
      box(mid,width,width+Math.abs(a[1]-b[1]),len(a[0]-b[0],a[2]-b[2])+2,color,Math.atan2(b[0]-a[0],b[2]-a[2]));
    }
    const trunk=local(hip,pitch);
    box(hip,17,22,9,ink,pitch);
    box(trunk(0,0,11),20,25,17,coat,pitch);
    box(trunk(0,0,5),21,26,4,white,pitch,4);
    box(trunk(0,0,8),21,26,2,trim,pitch,4);
    if(pattern)box(trunk(0,0,14),21,26,3,Locker.colors(0,pattern)[4],pitch,3);
    for(const s of [-1,1]){
      const j=s*(7+4*down+3*kick);
      const skate=[hip[0]-dir*(17+3*s)*down+s*7*brace,j,6+(s>0?11:5)*kick+2*down];
      const knee=[hip[0]-dir*8*down+5*brace,j,12-4*down+kick*3+(s>0?3:-6)*brace];
      limb([hip[0],s*7,hip[2]],knee,9,ink);
      limb(knee,skate,8,coat);
      box(knee,10,10,4,white);
      const foot=-dir*(.95*down+.35*kick);
      box(skate,16,9,7,ink,foot);
      box(local(skate,foot)(0,0,-4),17,3,2,'#8ca9bc',foot);
      const shoulder=trunk(0,s*12,14);
      const glove=[hip[0]+6+dir*down*(s>0?14:2)+6*brace,s*(13+9*down+4*kick),17-12*down-9*brace+kick*(s>0?2:10)];
      glove[2]=Math.max(4,glove[2]);
      const elbow=[(shoulder[0]+glove[0])/2-3,s*(14+6*down),Math.max(5,(shoulder[2]+glove[2])/2-2)];
      limb(shoulder,elbow,9,coat);limb(elbow,glove,7,white);
      box(glove,11,9,9,ink,pitch*.45);
      if(s===1){
        const tip=[glove[0]+21-18*down,glove[1]+5+16*down,2];
        const end=[tip[0]+16,tip[1]+4,2];
        queue.push([depth(glove)-1,()=>{
          line(project(glove),project(tip),stick?Locker.colors(2,stick)[4]:'#b68451',2.7);
          hockeyBlade(project(tip),project(end),ink);
        }]);
      }
    }
    const r=pitch*.89,head=trunk(4*(1-down),0,31);
    head[2]=Math.max(15,head[2]);
    const H=local(head,r),faceView=front*Math.cos(r)-Math.sin(r)*A*K/Z;
    box(head,27,29,15,coat,r);
    // Decals sit on the visible surface, never on the back of the helmet.
    function patch(x,y,z,w,h,col){
      queue.push([depth(head)+.2,()=>poly([[-1,-1],[1,-1],[1,1],[-1,1]].map(([a,b])=>project(H(x,y+a*w/2,z+b*h/2))),col)]);
    }
    if(faceView>0){
      patch(13.5,0,0,24,14,p.person?.skin||'#ffcd9c');
      for(const s of [-1,1]){
        patch(13.5,6*s,1,down>.36?5:3,down>.36?2:6,ink);
        patch(13.5,8*s,-3,4,2,'#ff8466');
      }
    }else patch(-13.5,0,0,26,12,p.person?.hair||ink);
    box(H(0,Math.sign(side)*14,1),10,3,8,ink,r,2);
    box(H(0,0,11),32,32,8,shell,r,1);
    box(H(0,0,17),26,27,5,shell,r,1);
    box(H(0,0,20),19,6,1,stripe,r,1);
    const [x,y]=project([0,0,0]);
    c.save();c.translate(x,y);c.rotate(Math.atan2(K*front,side));
    ellipse(0,0,12+14*down,6+2*down,'#12355933');c.restore();
    queue.sort((a,b)=>a[0]-b[0]).forEach(entry=>entry[1]());
  }

  function onIce(p,selected,now,isMenuIdle,puck){
    if(rinkBuffer===undefined)rinkBuffer=makeDepthBuffer();
    if(!rinkBuffer)return sprite(p,selected,now,isMenuIdle,puck);
    const [x,y]=P(p.x,p.y);
    rinkBuffer.reset(x,y);
    modelDepth=rinkBuffer;
    try{
      sprite(p,selected,now,isMenuIdle,puck);
    }finally{modelDepth=null}
    c.save();
    rinkBuffer.flush();
    c.restore();
  }
  function sprite(p, selected, now, isMenuIdle, puck) {
    if (p.role === 'goalie') {
      drawGoalieSprite(p, now, isMenuIdle);
      return;
    }
    const isDown = p.status === 'knockdown';
    const isStumble = p.status === 'stumble' || p.status === 'vulnerable';
    const isFatigued = p.role === 'skater' && p.stamina < CFG.stamina.lowThreshold;
    const goalie = false;
    const isDiving = false;

    const chargeRatio = p.chargeRatio || 0;
    const chargeMode = p.chargeMode;
    const windUp = chargeMode === 'shoot' ? chargeRatio : p.celebrating?0:(p.releaseLoad||0);
    const load=windUp*windUp;
    const heavy=p.strikeLeft>0&&!p.strikePass&&!p.celebrating&&p.shotTier>=2;
    const finish=heavy?(p.shotTier===3?1:.55):0;
    const ftTotal = CFG.shot.followThroughSec || 0.24;
    const followT = p.followThroughTimer > 0 ? clamp(p.followThroughTimer / ftTotal, 0, 1) : 0; // 1 -> 0
    const followProg = p.followThroughTimer > 0 ? 1 - followT : 0; // 0 -> 1

    const otTotal = (CFG.passing && CFG.passing.oneTimer && CFG.passing.oneTimer.swingDurationSec) || 0.28;
    const otT = p.oneTimerSwingTimer > 0 ? clamp(p.oneTimerSwingTimer / otTotal, 0, 1) : 0;
    const otProg = p.oneTimerSwingTimer > 0 ? 1 - otT : 0;

    const passTotal = (CFG.passing && CFG.passing.reception && CFG.passing.reception.passSwingDurationSec) || 0.18;
    const passT = p.passSwingTimer > 0 ? clamp(p.passSwingTimer / passTotal, 0, 1) : 0;
    const passProg = p.passSwingTimer > 0 ? 1 - passT : 0;

    const isReceivingPass = !isDown && puck && !puck.owner && puck.state === 'PASS_IN_TRANSIT' && puck.passTarget === p;

    const baseA = p.angle != null ? p.angle : Math.atan2(p.fy, p.fx);
    if(isDown)return fallen(p,baseA);
    const idleSway = isMenuIdle ? Math.sin(now * 1.8 + p.phase) * 0.08 : 0;
    // Rotate upper body back during wind-up, twist sharply through one-timers / slap shots
    const torsoTwist = windUp > 0
      ? -0.40 * windUp-.22*load
      : otProg > 0
        ? 0.56 * Math.sin(otProg * Math.PI * 0.78)
        : followProg > 0
          ? (.42+.26*finish)*Math.sin(followProg*Math.PI)
          : passProg > 0
            ? 0.22 * Math.sin(passProg * Math.PI)
            : 0;
    const a = isStumble
        ? baseA + Math.sin(now * 28 + p.phase) * 0.28
        : baseA + idleSway + torsoTwist;
    const u = Math.cos(a), v = Math.sin(a), front = S * u + C * v, side = C * u - S * v;

    // Subtle body vibration at max shot charge
    const vibX = !options.motion && windUp >= 0.85 ? Math.sin(now * 72 + p.phase) * 1.25 : 0;
    const vibY = !options.motion && windUp >= 0.85 ? Math.cos(now * 64 + p.phase) * 0.9 : 0;
    const B = (i, j, z, w, d, h, col) => block(p.x + vibX + i * u - j * v, p.y + vibY + i * v + j * u, z, w, d, h, col, a);
    const Q = (i, j, z) => P(p.x + vibX + i * u - j * v, p.y + vibY + i * v + j * u, z);

    const speed = Math.min(1, len(p.vx, p.vy) / 160);
    const drive = speed*(p.drive??1);
    const step = Math.sin(p.phase)*drive;
    const lift=p.lift||0, pump=p.pump||0;
    const relaxed=!modelDepth?.preview&&!p.celebrating&&!isStumble&&!isFatigued&&!chargeMode&&
      !isReceivingPass&&!p.strikeLeft&&!followT&&!otT&&!passT&&!p.pokeTimer&&!p.lungeTimer;
    const rest=relaxed?(1-speed)**2:0;
    const breathPhase=now*2.6+p.phase+(p.id||0)*1.7;
    const sway=rest*Math.sin(breathPhase*.58)*1.65+step*1.8;
    const sink=(p.crouch||0)*3.8+drive*1.4;
    const glide=speed-drive;
    const fatiguedBob = isFatigued ? Math.sin(now * 7.5 + p.phase) * 1.4 : 0;
    const menuBob=rest*Math.sin(breathPhase)*(isMenuIdle?1.1:.75);
    const lungePush = p.lungeTimer > 0 ? 7 : 0;
    const pokeTotal = CFG.poke.durationSec || 0.18;
    const pokeRatio = p.pokeTimer > 0 ? Math.sin(clamp(p.pokeTimer / pokeTotal, 0, 1) * Math.PI) : 0;

    // Knee bend & rear/front skate weight transfer for charged shooting / one-timer / receive prep
    const kneeBend = windUp * 4.2 + load*2.5
      + (otProg > 0 ? Math.sin(otProg * Math.PI) * 3.6 : 0)
      + (followProg > 0 ? Math.sin(followProg * Math.PI) * 2.4 : 0)
      + pokeRatio * 1.4
      + (isReceivingPass ? 1.5 : 0);
    const weightShift = windUp > 0
      ? -4.5 * windUp-3*load
      : otProg > 0
        ? 5.6 * Math.sin(otProg * Math.PI * 0.82)
        : followProg > 0
          ? 4.4 * Math.sin(followProg * Math.PI * 0.78)
          : 0;
    const gesture=!options.motion&&p.reactionLeft>0&&p.status==='normal'&&!p.celebrating&&
      !chargeMode&&!p.strikeLeft&&!p.lungeTimer&&!p.pokeTimer&&!isReceivingPass&&!p.scrum&&puck?.owner!==p?
      Math.sin(Math.PI*p.reactionLeft/.68):0;
    const frustration=p.gesture==='miss'?gesture:0;
    const cheer=p.gesture==='pump'?gesture:0;
    const goalieRecoil = frustration*6-cheer*3+(p.scrum>0?3:0);
    const sprintLean = p.sprinting ? 3.8 * drive : 0;
    const lean = (isDown ? -12 : 3 * speed + sprintLean + lungePush + pokeRatio * 4.2 + goalieRecoil + (chargeMode === 'check' ? -4 * chargeRatio : 0) + (windUp > 0 ? 3.2 * windUp : 0) + (otProg > 0 ? 6.4 * otT : 0) + (followProg > 0 ? 5.2 * followT : 0));
    const bob = isDown ? 0 : Math.abs(step) * 2 + Math.max(0, fatiguedBob) + menuBob - frustration*4+cheer*2 - sink - kneeBend - (chargeMode === 'check' ? 3 * chargeRatio : 0);

    const ink = '#223553';
    const [pattern,helmet,stick]=Locker.look(p);
    const coat = (p.previewKit||League.kit(p.team))[0];
    const shell=helmet?Locker.colors(1,helmet)[4]:coat;
    const stripe=helmet?Locker.colors(1,helmet)[5]:'#f5fbff';
    const trim = (p.previewKit||League.kit(p.team))[1];
    const white = '#f5fbff';
    const [x, y] = Q(0, 0, 0);
    const order = side > 0 ? [-1, 1] : [1, -1];

    // Mark brief hit protection under the skates to keep overlapping faces opaque.
    c.save();
    if(p.protectTimer>0&&!isDown)ellipse(x,y,14,5,'#fff6a04d');

    // A single blade centre drives the heel, toe and both hands.
    const held=puck?.owner===p;
    const strike=p.strikeLeft>0&&!held&&!p.celebrating;
    const progress=strike?1-clamp(p.strikeLeft/p.strikeDuration,0,1):0;
    const swing=Math.sin(Math.PI*Math.pow(progress,.76));
    const settle=progress*progress*(3-2*progress);
    const power=p.strikePower||0;
    let bi=27,bj=12,bz=2;
    if(held||strike||isReceivingPass){
      let dx=held||isReceivingPass?puck.x-p.x:p.contactX;
      let dy=held||isReceivingPass?puck.y-p.y:p.contactY;
      const dist=len(dx,dy)||1;
      const reach=isReceivingPass?Math.min(1,25/dist):1;
      const nx=strike?p.strikeX:dx/dist,ny=strike?p.strikeY:dy/dist;
      const f=nx*u+ny*v,l=ny*u-nx*v;
      const arc=swing*(p.strikePass?12:14+power*9+finish*4);
      bi=((dx*u+dy*v)*reach-3*f)*(1-settle)+27*settle+arc*f;
      bj=((dy*u-dx*v)*reach-3*l)*(1-settle)+12*settle+arc*l;
      bz=2+swing*(p.strikePass?3:8+power*14+finish*9);

    }else if(pokeRatio>0){
      const dx=p.pokeDirX??u,dy=p.pokeDirY??v;
      bi+=((dx*u+dy*v)*44-bi)*pokeRatio;
      bj+=((dy*u-dx*v)*44-bj)*pokeRatio;
    }else if(p.scrum>0&&puck&&!puck.owner){
      const dx=puck.x-p.x,dy=puck.y-p.y;
      const scale=Math.min(1,38/(len(dx,dy)||1));
      bi=(dx*u+dy*v)*scale;bj=(dy*u-dx*v)*scale+Math.sin(now*40+p.id)*2;
    }
    // Swing the shaft about the glove at constant length. The free hand
    // separates from the stick as it comes up for the salute.
    const salute=p.style===2;
    const torsoTilt = isStumble ? Math.sin(now * 26) * 2.5 : sway;
    const chest=weightShift*.55+lean+torsoTilt;
    const raised=[chest+15-lift*6,-14-lift*(salute?12:6),30+bob+lift*(salute?9:6)];
    if(p.celebrating){
      const pitch=-.84+lift*(salute?1.85:2.15);
      const yaw=.62-lift*(salute?1.84:1.08);
      const length=38*Math.cos(pitch);
      bi=raised[0]+length*Math.cos(yaw);
      bj=raised[1]+length*Math.sin(yaw);
      bz=raised[2]+38*Math.sin(pitch);
    }
    // Keep the contact point on the blade as the puck crosses the skater.
    // A positive radial component keeps the toe farther out than the heel.
    const approach=held||isReceivingPass?1:strike?1-settle:pokeRatio;
    const bladeAngle=Math.atan2(bj,bi)-(p.celebrating?-.6:.36+.64*approach);
    const reach=9-1.5*approach;
    const heel=[bi-Math.cos(bladeAngle)*reach,bj-Math.sin(bladeAngle)*reach,bz];
    if(p.celebrating){
      heel[0]=bi;heel[1]=bj;
      const dir=salute?-1:1;
      bi+=dir*8;bj-=3;
    }
    const toe=[2*bi-heel[0],2*bj-heel[1],bz];
    const grip=p.celebrating?raised:[chest+16+5*windUp+3*swing+3*pokeRatio,-13+4*swing+12*windUp,28+bob+5*windUp+3*load+(4+finish*4)*swing];
    if(modelDepth?.preview&&!p.celebrating){grip[0]=15;grip[1]=-13;grip[2]=28}
    if(!p.celebrating){
      const length=len(...grip.map((v,i)=>v-heel[i]));
      const ratio=clamp(38/length,.76,1.25);
      for(let i=0;i<3;i++)grip[i]=heel[i]+(grip[i]-heel[i])*ratio;
    }
    // Keep the top glove clear of the chest after the shaft length correction.
    grip[0]=Math.max(grip[0],chest+15+6*windUp-7*lift);
    if(windUp>0&&!modelDepth?.preview&&!p.celebrating){
      // Rotate the shaft on the outside of the torso, retaining blade length.
      const dx=heel[0]-grip[0],dy=heel[1]-grip[1],dz=heel[2]-grip[2];
      const start=Math.atan2(Math.max(1,dy),dx);
      const turn=Math.atan2(Math.sin(2.02-start),Math.cos(2.02-start));
      const yaw=Math.min(2.02,start+turn*windUp-.24*Math.sin(Math.PI*windUp));
      const pitch=Math.atan2(dz,len(dx,dy))*(1-windUp)+.17*load;
      const length=38*windUp+len(dx,dy,dz)*(1-windUp);
      heel[0]=grip[0]+length*Math.cos(pitch)*Math.cos(yaw);
      heel[1]=grip[1]+length*Math.cos(pitch)*Math.sin(yaw);
      heel[2]=grip[2]+length*Math.sin(pitch);
      const edge=bladeAngle+Math.atan2(Math.sin(2.48-bladeAngle),Math.cos(2.48-bladeAngle))*windUp;
      toe[0]=heel[0]+2*reach*Math.cos(edge);
      toe[1]=heel[1]+2*reach*Math.sin(edge);
      toe[2]=heel[2];
    }
    const lower=grip.map((v,i)=>v+(heel[i]-v)*.45);
    if(cheer>0){
      lower[0]+=(12-lower[0])*cheer;
      lower[1]+=(24-lower[1])*cheer;
      lower[2]+=(49+bob-lower[2])*cheer;
    }
    if(p.celebrating){
      const fist=[salute?2:10,salute?30:20,(salute?35:51)-pump*17+bob];
      for(let i=0;i<3;i++)lower[i]+=(fist[i]-lower[i])*lift;
    }
    function hand(d) {
      const [i,j,z]=d<0?grip:lower;
      // Anchor the sleeve to the moving jersey and bend out past the ribs.
      const shoulderX=chest+1, shoulderY=d*14, shoulderZ=32+bob;
      const elbowX=chest+3+clamp((i-chest-12)*.48,-5,10)-d*step*1.5;
      const elbowY=d*(20+2*windUp+1.3*drive);
      const elbowZ=shoulderZ-8+clamp((z-25-bob)*.48,-4,13);
      const sleeve=coat;
      const elbow=Q(elbowX,elbowY,elbowZ);
      B(shoulderX,shoulderY,shoulderZ-5,12,9,10,coat);
      line(Q(shoulderX,shoulderY,shoulderZ),elbow,sleeve,7);
      B(elbowX,elbowY,elbowZ-4,9,8,9,sleeve);
      B(elbowX,elbowY,elbowZ,9.5,8.5,3,white);
      B(elbowX,elbowY,elbowZ-2,9.5,8.5,2,trim);
      // Wrap the forearm round the front of the jersey to the stick.
      const wrist=Q((i+elbowX)*.5+3,(j+elbowY)*.5+d*2,(z+elbowZ)*.5);
      line(elbow,wrist,sleeve,6.5);
      line(wrist,Q(i,j,z),sleeve,6);
      B(i,j,z-4,10,9,9,ink);
    }
    // Subtle speed streaks trailing behind skates while sprinting
    if (p.sprinting && !isDown && speed > 0.35) {
      const pulse = 0.55 + Math.sin(now * 28 + p.phase) * 0.25;
      c.save();
      c.globalAlpha *= 0.52 * pulse;
      for (const sd of [-1, 1]) {
        const s0 = Q(-10, sd * 8, 2);
        const s1 = Q(-26 - 8 * speed, sd * 8.5, 2);
        line(s0, s1, p.team ? '#ffd2ba' : '#8affc7', 1.6);
      }
      c.restore();
    }

    const behind=(bi*front+bj*side)<0&&!p.celebrating;
    function drawStick(){
    const gripPt=Q(...grip),bladePt=Q(...heel),bladeTipPt=Q(...toe);
    line(gripPt,bladePt,'#182942',2.8);
    line(gripPt,bladePt,'#ffca76',1.15);
    tapeStick(gripPt,bladePt,stick);
    // Brief crisp blade flash at max charge crossing, full wind-up hold, active poke check, or one-timer strike
    const flashWhite = !options.flashes && (p.maxChargeFlashTimer>0 || (windUp>=.85 && Math.floor(now*18)%2===0));
    const otGlow = otProg > 0 && otT > 0.25;
    const bladeCol = otGlow
      ? '#ffe653'
      : pokeRatio > 0.25
        ? (p.pokeSucceeded ? '#7efaff' : '#e6f6ff')
        : isReceivingPass
          ? '#6eefff'
          : (flashWhite ? '#ffffff' : stick?Locker.colors(2,stick)[5]:'#172539');
    hockeyBlade(bladePt,bladeTipPt,bladeCol);
    if (!options.flashes && (windUp >= 0.85 || otGlow)) {
      const sparkCol = otGlow ? '#7efaff' : (windUp >= 0.90 && Math.floor(now * 24) % 2 ? '#ffffff' : chargeColorForRatio(windUp));
      rect(bladePt[0] - 2.5, bladePt[1] - 2.5, 5, 5, sparkCol);
    }

    }
    if(behind)drawStick();
    hand(order[0]);
    for (const d of order) {
      const stride = step * d * 7 + (windUp > 0 ? d * -3.2 * windUp : followProg > 0 ? d * 2.5 * followT : 0);
      const recovery=Math.max(0,-Math.sin(p.phase)*d)*drive;
      const skateZ=3.5*recovery*Math.max(0,Math.cos(p.phase)*d);
      const k=d*(7+Math.max(0,-stride*.5)+windUp*2+glide*1.6);
      const edge=stride+weightShift*.35+d*glide*3;
      B(edge, k, skateZ, 17, 3, 3, '#637b97');
      B(edge, k, 3+skateZ, 16, 9, 7, ink);
      B(stride * 0.5 + weightShift * 0.35, k, 9, 9, 9, Math.max(5, 9 - kneeBend * 0.4), goalie ? white : coat);
      B(stride * 0.5 + weightShift * 0.35, k, 11, 10, 10, 3, white);
      if (goalie) B(6, k, 3, 7, 13, 20, white);
    }


    B(weightShift * 0.55 + torsoTilt, 0, 14 - kneeBend * 0.35, 17, 23, 9, ink);
    B(weightShift * 0.55 + lean + torsoTilt, 0, 20 + bob, 20, 25, 18, coat);
    B(weightShift * 0.55 + lean + torsoTilt, 0, 21 + bob, 21, 26, 4, white);
    B(weightShift * 0.55 + lean + torsoTilt, 0, 25 + bob, 21, 26, 2, trim);
    jersey(B,weightShift*.55+lean+torsoTilt,24+bob,pattern);
    const _isCap=window.SlapshotV43&&typeof window.SlapshotV43.isCaptain==='function'?window.SlapshotV43.isCaptain(p):(p.id===0||p.id===3);
    if(front>0.1 && _isCap && p.role==='skater'){
      const [cx,cy]=Q(weightShift*.55+lean+torsoTilt+10.6,-6,30+bob);
      c.save();c.fillStyle='#ffe653';c.font='900 5.5px monospace';c.textAlign='center';c.fillText('C',cx,cy+1.5);c.restore();
    }
    if(modelDepth&&front<0&&p.person){
      const back=weightShift*.55+lean+torsoTilt-12;
      B(back,0,26+bob,1.2,13,10,ink);
      shirtDigits(Q,back-.64,31+bob,p.person.no);
    }
    else if(front<-.01 && p.person){
      const [nx,ny]=Q(weightShift*.55+lean-11+torsoTilt,0,31+bob);
      c.save();c.translate(nx,ny);c.transform(-front,-side*K,0,1,0,0);
      c.fillStyle=white;c.font='900 7px monospace';c.textAlign='center';c.fillText(String(p.person.no),0,2);c.restore();
    }
    hand(order[1]);

    if(!behind)drawStick();
    if(!options.flashes&&heavy&&strike&&!windUp&&progress<.48){
      // Keep the contact glint at the release point as both objects move away.
      const [cx,cy]=P(p.impactX,p.impactY,2);
      const f=progress/.48;
      c.save();c.globalAlpha=1-f;
      for(let j=0;j<8;j++){
        const theta=j*Math.PI/4+.2;
        const dx=Math.cos(theta),dy=.73*Math.sin(theta);
        const r=6+f*15;
        const end=r+(j%2?4:10)*finish;
        line([cx+dx*r,cy+dy*r],[cx+dx*end,cy+dy*end],j%2?'#ffffff':p.shotTier===3?'#ffb32a':'#5cbdff',2);
      }
      c.restore();
    }

    const headDrop = isFatigued ? 2 : 0;
    const m = 4 + weightShift * 0.55 + lean + torsoTilt;
    const h = 36 + bob - headDrop;
    const identity=p.person, hair=identity?.hair||ink;
    // Surface details use the same projection as the underlying head.
    // Their projected widths go to zero at the silhouette.
    function panel(i,j,z,width,height,col,flank=false){
      const point=(d,r)=>Q(m+i+(flank?d:0),j+(flank?0:d),h+z+r);
      const w=width/2;
      poly([point(-w,0),point(w,0),point(w,height),point(-w,height)],col);
    }
    function ponytail(){
      B(m-15,0,h-1,7,10,10,hair);
      B(m-19,0,h-4,7,8,8,hair);
    }
    if(identity?.cut===1&&front>=-.2)ponytail();
    B(m,0,h,27,29,14,coat);
    if(front>0){
      panel(13.5,0,0,24,14,identity?.skin||'#ffcd9c');
      for(const d of [-1,1]){
        panel(13.5,d*6,6,2.7,6,ink);
        panel(13.5,d*8,3,4,2,isFatigued?'#e8685c':'#ff8466');
        panel(13.5,d*11,9,2,5,hair);
      }
      if(identity?.cut===2)panel(13.5,0,1,9,2,hair);
      panel(13.5,0,12,28,2,helmet===2?stripe:ink);
    }else{
      panel(-13.5,0,2,27,11,hair);
      if(identity?.cut===1&&front<-.2)ponytail();
    }
    const flank=side>=0?14.5:-14.5;
    panel(-9,flank,1,9,12,hair,true);
    if(identity?.cut===3)panel(-7,flank,-2,6,11,hair,true);
    panel(-1,flank,5,10,9,ink,true);
    panel(-1,flank,7,6,5,trim,true);
    if(helmet===2){
      B(m,0,h+14,33,33,3,stripe);
      B(m,0,h+17,32,32,5,shell);
    }else if(helmet===3){
      B(m,0,h+14,32,32,5,shell);
      B(m,0,h+19,32,33,3,stripe);
    }else B(m, 0, h + 14, 32, 32, 8, shell);
    B(m, 0, h + 22, 26, 27, 5, shell);
    if(helmet===1)for(const d of [-1,1])B(m,d*9,h+27,19,3,1,stripe);
    B(m,0,h+27,19,helmet===1?14:21,2,shell);
    if(!helmet && identity && identity.cut===1){
      for(const d of [-1,1])B(m,d*6,h+29,19,4,1,white);
    }else if(!helmet && identity && identity.cut===2){
      B(m,0,h+29,19,12,1,trim);
      B(m,0,h+30,19,4,1,ink);
    }else if(!helmet && identity && identity.cut===3){
      for(const d of [-1,1])B(m+d*5,0,h+29,4,21,1,ink);
    }else B(m, 0, h + 29, 19, 5, 1, stripe);


    if(helmet===3){

      for(const sign of [-1,1])B(m+sign*7,0,h+28,3,14,2,stripe);
    }
    // 4.2 subtle golden helmet sheen during a 2+ goal Momentum Surge (strictly 8-digit hex safe)
    if(!options.flashes && v42SurgeTeam===p.team && p.role==='skater'){
      const [gx,gy]=Q(m,0,h+31);
      const sp=options.motion?0.65:(0.5+0.5*Math.sin(now*8+p.id));
      const aHex=Math.round((0.28+0.28*sp)*255).toString(16).padStart(2,'0');
      glow(gx,gy,10,'#ffe653'+aHex);
    }
    // Subtle charge shoulder glow ring when charging a body check
    if (chargeMode === 'check' && chargeRatio > 0.05) {
      const col = chargeColorForRatio(chargeRatio);
      ellipse(x, y, 16 + chargeRatio * 8, 7 + chargeRatio * 3, col + '55');
    }

    // Vulnerable / missed heavy check marker
    if (p.status === 'vulnerable' && (options.flashes||Math.floor(now * 14) % 2 === 0)) {
      rect(x - 1, y - 55, 2, 6, '#ff9863');
    }

    c.restore();
  }

  function drawStaminaBar(p, alpha, now) {
    if (!p || p.role !== 'skater' || alpha <= 0.02) return;
    const [x, y] = P(p.x, p.y);
    const barW = 28;
    const barH = 4;
    const bx = Math.round(x - barW / 2);
    // Positioned cleanly beneath the selection ring so it never obscures the puck or ring
    const by = Math.round(y + 13);
    const pct = clamp(p.stamina / CFG.stamina.max, 0, 1);

    let fillCol = '#4ce89f'; // Green: 60–100%
    if (p.stamina < CFG.stamina.lowThreshold) {
      fillCol = p.sprintLocked && !options.flashes && Math.floor(now * 10) % 2 === 0 ? '#ff9b8f' : '#ff5a4a'; // Red: < 25%
    } else if (p.stamina < CFG.stamina.greenThreshold) {
      fillCol = '#ffbf47'; // Amber: 25–59%
    }

    c.save();
    c.globalAlpha = clamp(alpha, 0, 1);
    rect(bx - 1, by - 1, barW + 2, barH + 2, '#0b1d29');
    rect(bx, by, barW, barH, '#1e3947');
    const fw = Math.round(barW * pct);
    if (fw > 0) {
      rect(bx, by, fw, barH, fillCol);
      rect(bx, by, fw, 1, 'rgba(255,255,255,0.45)');
    }
    c.restore();
  }

  function drawGroundChargeArc(p, now, invZ) {
    if (!p || p.chargeMode !== 'shoot' || !(p.chargeRatio > 0.01)) return;
    const ratio = clamp(p.chargeRatio, 0, 1);
    const [x, y] = P(p.x, p.y);
    const cx = x, cy = y + 5 * invZ;
    const rx = 26 * invZ, ry = 17.5 * invZ;
    const startA = Math.PI * 0.84;
    const sweep = Math.PI * 0.68;
    const endA = startA - sweep * ratio;
    const col = chargeColorForRatio(ratio);
    const pulse = !options.flashes && ratio >= 0.90 ? 1 + Math.sin(now * 28) * 0.25 : 1;

    c.save();
    c.lineCap = 'round';
    // Dark backing track placed cleanly beneath selection ring & stamina bar
    c.beginPath();
    c.ellipse(cx, cy, rx, ry, 0, startA - sweep, startA, false);
    c.strokeStyle = 'rgba(11,29,41,0.78)';
    c.lineWidth = 4.6 * invZ;
    c.stroke();
    // Colored curved fill arc
    c.beginPath();
    c.ellipse(cx, cy, rx, ry, 0, endA, startA, false);
    c.strokeStyle = col;
    c.lineWidth = (2.8 * pulse) * invZ;
    c.stroke();
    c.restore();
  }

  function drawPrimaryIndicator(p, hasPossession, now, invZ) {
    if (!p) return;
    const [x, y] = P(p.x, p.y);
    const speed = Math.min(1, len(p.vx, p.vy) / 160);
    const bob = p.status === 'knockdown' ? 0 : Math.abs(Math.sin(p.phase) * speed) * 2;
    const floatY = options.motion?0:Math.sin(now * 6.5) * 2.5 * invZ;
    // Constant readable screen size regardless of camera zoom (~50% larger than old 12x7 arrow)
    const halfW = 9.5 * invZ;
    const height = 12.5 * invZ;
    const tipY = y - 45 - bob + floatY;
    const topY = tipY - height;

    c.save();
    c.beginPath();
    c.moveTo(x - halfW, topY);
    c.lineTo(x + halfW, topY);
    c.lineTo(x, tipY);
    c.closePath();
    c.fillStyle = '#ffe640';
    c.fill();
    c.strokeStyle = '#0d1e2b';
    c.lineWidth = 2.4 * invZ;
    c.lineJoin = 'round';
    c.stroke();

    if(options.contrast){
      const k=invZ;
      for(const [color,width] of [['#071525',5],['#ffffff',2.3]]){
        line([x-9*k,topY-7*k],[x,topY-2*k],color,width*k);
        line([x,topY-2*k],[x+9*k,topY-7*k],color,width*k);
      }
    }
    if(p.person){
      const label='#'+p.person.no;
      const u=x+19*invZ,v=topY+4*invZ;
      rect(u-10*invZ,v-6*invZ,20*invZ,12*invZ,'#0d213bf0');
      c.font='bold '+(9*invZ)+'px monospace';c.fillStyle='#ffe873';c.textAlign='center';c.fillText(label,u,v+3*invZ);
    }
    // Small crisp puck emblem directly above primary triangle when in possession
    if (hasPossession) {
      const py = topY - (options.contrast?15:7.5)*invZ;
      c.beginPath();
      c.ellipse(x, py, 6.2 * invZ, 3.6 * invZ, 0, 0, Math.PI * 2);
      c.fillStyle = '#0c1824';
      c.fill();
      c.strokeStyle = '#f5fbff';
      c.lineWidth = 1.6 * invZ;
      c.stroke();
      c.beginPath();
      c.ellipse(x, py - 1.1 * invZ, 4.4 * invZ, 2.0 * invZ, 0, 0, Math.PI * 2);
      c.fillStyle = '#384c66';
      c.fill();
    }
    c.restore();
  }

  function drawNextPlayerIndicator(p, now, invZ) {
    if (!p || p.status === 'knockdown') return;
    const [x, y] = P(p.x, p.y);
    const floatY = options.motion?0:Math.sin(now * 5.0 + 1.5) * 1.6 * invZ;
    const halfW = 6.2 * invZ;
    const height = 8.2 * invZ;
    const tipY = y - 44 + floatY;
    const topY = tipY - height;

    c.save();
    c.beginPath();
    c.moveTo(x - halfW, topY);
    c.lineTo(x + halfW, topY);
    c.lineTo(x, tipY);
    c.closePath();
    c.fillStyle = 'rgba(255,255,255,0.74)';
    c.fill();
    c.strokeStyle = 'rgba(13,30,43,0.68)';
    c.lineWidth = 1.5 * invZ;
    c.lineJoin = 'round';
    c.stroke();
    c.restore();
  }

  function drawSelectionRing(p, pulseRatio, isSprinting, invZ) {
    const pulseScale = 1 + pulseRatio * 0.28;
    const rx = 25 * pulseScale;
    const ry = 25 * pulseScale;

    // Soft outer glow
    ovalWorld(p.x, p.y, rx + 4, ry + 4, isSprinting ? '#66ffe538' : '#ffe64038', null);
    // Dark contrasting outer border
    c.lineWidth = 3.6 * invZ;
    ovalWorld(p.x, p.y, rx, ry, null, '#0d1e2b');
    // Bright golden-yellow ring (subtle cyan tint inner fill when sprinting)
    c.lineWidth = 2.2 * invZ;
    ovalWorld(p.x, p.y, rx, ry, isSprinting ? '#66ffe52c' : '#ffe64028', '#ffe640');
  }

  let camZoom = 1, camX = 360, camY = 208;

  function drawPuckHaloAndPulse(puck, effects, humanTeamId, invZ) {
    const pv = CFG.puckVisual || { scale: 1.15, haloRadiusX: 11.8, haloRadiusY: 6.4, colorHuman: '#38f2ff', colorOpponent: '#ff5c4d', colorLoose: '#f5fbff', dashSegments: 6 };
    const [px, py] = P(puck.x, puck.y);
    const rx = pv.haloRadiusX * (0.9 + 0.1 * invZ);
    const ry = pv.haloRadiusY * (0.9 + 0.1 * invZ);

    c.save();
    if (puck.owner) {
      const ownerTeam = puck.owner.teamId !== undefined ? puck.owner.teamId : puck.owner.team;
      const isHumanTeam = ownerTeam === humanTeamId;
      if(options.contrast){
        for(const [color,width] of [['#06162f',6],[isHumanTeam?'#5adfff':'#ffac38',3.4]]){
          c.lineWidth=width*invZ;
          if(isHumanTeam){
            c.beginPath();c.ellipse(px,py,rx*1.22,ry*1.28,0,0,Math.PI*2);
            c.strokeStyle=color;c.stroke();
          }else poly([[px-17,py],[px,py-11],[px+17,py],[px,py+11]],null,color);
        }
        c.restore();return;
      }
      // Dark contrasting backdrop under halo for bright-ice readability
      c.beginPath();
      c.ellipse(px, py + 0.5, rx, ry, 0, 0, Math.PI * 2);
      c.strokeStyle = 'rgba(9,22,39,0.72)';
      c.lineWidth = (isHumanTeam ? 3.8 : 3.4) * invZ;
      if (!isHumanTeam) c.setLineDash([4.2 * invZ, 3.2 * invZ]);
      c.stroke();

      // Primary ownership halo: continuous cyan (human team) vs segmented red (opponent)
      c.beginPath();
      c.ellipse(px, py + 0.5, rx, ry, 0, 0, Math.PI * 2);
      c.strokeStyle = isHumanTeam ? pv.colorHuman : pv.colorOpponent;
      c.lineWidth = (isHumanTeam ? 2.2 : 2.1) * invZ;
      if (!isHumanTeam) c.setLineDash([3.6 * invZ, 3.2 * invZ]);
      c.stroke();
      c.setLineDash([]);
    } else {
      // Loose / pass / shot / deflected: thin crisp white outline ring
      c.beginPath();
      c.ellipse(px, py + 0.5, rx * 0.88, ry * 0.88, 0, 0, Math.PI * 2);
      c.strokeStyle = 'rgba(9,22,39,0.45)';
      c.lineWidth = 2.4 * invZ;
      c.stroke();
      c.beginPath();
      c.ellipse(px, py + 0.5, rx * 0.88, ry * 0.88, 0, 0, Math.PI * 2);
      c.strokeStyle = pv.colorLoose;
      c.lineWidth = 1.2 * invZ;
      c.stroke();
    }

    // Brief 150ms expanding pulse on ownership change / release
    if (!options.flashes && effects && effects.possessionPulse && effects.possessionPulse.timer > 0) {
      const pp = effects.possessionPulse;
      const prog = 1 - clamp(pp.timer / Math.max(0.01, pp.max || 0.15), 0, 1);
      const [ex, ey] = P(pp.x, pp.y);
      const scale = 1 + prog * 1.15;
      const col = pp.team === humanTeamId ? pv.colorHuman : pp.team >= 0 ? pv.colorOpponent : pv.colorLoose;
      c.globalAlpha = clamp(1 - prog, 0, 1) * 0.85;
      c.beginPath();
      c.ellipse(ex, ey + 0.5, rx * scale, ry * scale, 0, 0, Math.PI * 2);
      c.strokeStyle = col;
      c.lineWidth = (2.4 * (1 - prog * 0.5)) * invZ;
      c.stroke();
    }
    c.restore();
  }

  function drawPassingGuide(passGuide, invZ) {
    if (!passGuide || !passGuide.points || passGuide.points.length < 2) return;
    c.save();
    const pts = passGuide.points.map(pt => P(pt[0], pt[1], 1.5));
    c.setLineDash([5 * invZ, 4 * invZ]);
    c.lineCap = 'round';
    c.strokeStyle = passGuide.isBank ? 'rgba(255,230,83,0.72)' : 'rgba(110,239,255,0.68)';
    c.lineWidth = 2.0 * invZ;
    c.beginPath();
    c.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) c.lineTo(pts[i][0], pts[i][1]);
    c.stroke();
    c.setLineDash([]);

    // Bank wall bounce diamond marker
    if (passGuide.isBank && pts.length >= 3) {
      const bw = pts[1];
      rect(bw[0] - 3 * invZ, bw[1] - 3 * invZ, 6 * invZ, 6 * invZ, '#ffe653');
    }
    const end = passGuide.points[passGuide.points.length - 1];
    ovalWorld(end[0], end[1], 9, 9, 'rgba(110,239,255,0.14)', passGuide.isBank ? '#ffe653cc' : '#6eefffcc');
    c.restore();
  }


  function referee(r,now){
    const {x,y}=r, ink='#182335',ice='#f3fcff',skin='#efa977';
    const squat=6*(r.duck||0);
    const b=(i,j,z,w,d,h,c)=>block(x+i,y+j,z,w,d,h,c);
    const [a,v]=P(x,y);
    ellipse(a,v,17,6,'#26456755');
    for(const side of [-1,1]){
      const stride=side*Math.sin(now*14)*(r.fade===.45?0:3);
      b(side*5,stride,0,5,14,2,'#98b4c8');
      b(side*5,stride,2,7,12,6,ink);
      b(side*5,0,7,8,8,11-squat,'#283549');
    }
    const z=16-squat;
    b(0,0,z,21,13,17,ink);
    for(let i=-8;i<=8;i+=5)b(i,0,z+2,2.7,14,15,ice);
    for(const side of [-1,1]){
      const h=r.signal?16:side===1?10*(r.lift||0):0;
      b(side*13,1,z+5+h*.5,6,8,11,ink);
      b(side*13,1,z+10+h*.5,6.5,9,4,'#ff751e');
      b(side*13,5,z+2+h,7,8,7,ink);
      if(r.signal)b(side*13,4,z+22,6,7,13,ink);
    }
    b(0,1,z+17,17,15,13,skin);
    for(const i of [-4,4])b(i,9,z+22,2,2,3,ink);
    b(0,11,z+18,4,6,3,'#657589');
    b(0,0,z+27,21,19,7,ink);
    b(0,0,z+34,16,15,3,'#34445b');
    b(0,10,z+27,18,3,2,'#455977');
  }
  let options={};
  function renderFrame(world, now) {
    options=world.comfort||{};
    ensureVenue();
    const {
      players, puck, selected, nextSwitchCandidate,
      marks, particles, closeUp, shakeMag, shakeX, shakeY,
      effects, staminaBarAlpha, selectPulseRatio, showHudIndicators, isMenuIdle,
      passGuide = null, passPreview = null,
      humanTeamId = 0,
    } = world;

    // Camera & visual indicators are strictly read-only and never show human indicators on opponents or goalies
    const validSelected = selected && (selected.teamId !== undefined ? selected.teamId : selected.team) === humanTeamId && selected.role !== 'goalie'
      ? selected
      : null;
    const validNext = nextSwitchCandidate && (nextSwitchCandidate.teamId !== undefined ? nextSwitchCandidate.teamId : nextSwitchCandidate.team) === humanTeamId && nextSwitchCandidate.role !== 'goalie' && nextSwitchCandidate !== validSelected
      ? nextSwitchCandidate
      : null;

    let targetZoom = world.replay && !options.motion ? 1.62 : closeUp ? CFG.camera.closeUpZoom : 1;
    if(world.replay && world.cameraShakeEnabled){
      // Bias the lens toward contact without changing playback time.
      const striker=players.find(p=>p.strikeLeft>0&&!p.strikePass&&p.shotTier>=2);
      if(striker)targetZoom+=.18*striker.strikeLeft/striker.strikeDuration;
      if(world.impact)targetZoom+=.24*world.impact.depth/40;
    }
    let targetX, targetY;
    if(options.motion&&isMenuIdle){targetZoom=1;targetX=360;targetY=208}
    else if (isMenuIdle) {
      // Subtle animated diorama pan on main menu
      targetZoom = 1.06;
      targetX = 360 + Math.sin(now * 0.28) * 28;
      targetY = 204 + Math.cos(now * 0.21) * 9;
    } else {
      const fx = validSelected ? validSelected.x * 0.42 + puck.x * 0.58 : puck.x;
      const fy = validSelected ? validSelected.y * 0.42 + puck.y * 0.58 : puck.y;
      const focus = P(fx, fy);
      targetX = focus[0];
      targetY = focus[1] - 12;
    }

    if(world.highlightFocus){
      const focus=P(world.highlightFocus.x,world.highlightFocus.y);
      targetX=focus[0];targetY=focus[1]-12;
      camZoom=targetZoom;
      camX=clamp(targetX,360/camZoom,720-360/camZoom);
      camY=clamp(targetY,208/camZoom,416-208/camZoom);
    }
    camZoom += (targetZoom - camZoom) * (isMenuIdle ? 0.04 : CFG.camera.followLerp);
    camX += (clamp(targetX, 360 / camZoom, 720 - 360 / camZoom) - camX) * (isMenuIdle ? 0.04 : CFG.camera.followLerp);
    camY += (clamp(targetY, 208 / camZoom, 416 - 208 / camZoom) - camY) * (isMenuIdle ? 0.04 : CFG.camera.followLerp);

    const invZ = 1 / camZoom;
    let sx = 0, sy = 0;
    if (typeof shakeX === 'number' && typeof shakeY === 'number') {
      sx = clamp(shakeX, -CFG.camera.maxShakeOffset, CFG.camera.maxShakeOffset);
      sy = clamp(shakeY, -CFG.camera.maxShakeOffset, CFG.camera.maxShakeOffset);
    } else if (shakeMag > 0.05) {
      sx = (Math.random() * 2 - 1) * Math.min(CFG.camera.maxShakeOffset, shakeMag);
      sy = (Math.random() * 2 - 1) * Math.min(CFG.camera.maxShakeOffset, shakeMag);
    }

    if (sx || sy) {
      c.fillStyle = '#0d2430';
      c.fillRect(0, 0, 720, 416);
    }
    c.save();
    c.translate(360 + sx, 208 + sy);
    c.scale(camZoom, camZoom);
    c.translate(-clamp(camX, 360 / camZoom, 720 - 360 / camZoom), -clamp(camY, 208 / camZoom, 416 - 208 / camZoom));
    c.imageSmoothingEnabled = false;
    c.drawImage(bg, 0, 0, 720, 416);
    drawCrowd(world.crowd);
    const t=world.crowd.time,id=League.venue();
    atmosphere(t,id,skyLight(League.lighting(),id),snowStrength(League.weather(),id,t),world.snowBudget??1);

    v42SurgeTeam = typeof world.surgeTeam === 'number' ? world.surgeTeam : -1;
    v42Overtime = !!world.overtime;
    iceSurface(marks,t,players,skyLight(League.lighting(),id),world.wearEvents);

    drawBoardVibrations(effects, now);
    net(0, false, effects, now,world.impact);
    net(1, false, effects, now,world.impact);
    if(v42Overtime && !options.flashes){
      // Subtle Sudden Death OT amber lantern warmth at center pond (strictly 8-digit hex)
      const otp=options.motion?0.5:(0.45+0.25*Math.sin(now*3.2));
      const otHex=Math.round((0.06+0.05*otp)*255).toString(16).padStart(2,'0');
      glow(...P(CFG.rink.width*0.5,CFG.rink.height*0.5,24),260,'#f79460'+otHex);
    }
    if(typeof world.goalLamp==='number'&&world.goalLamp>=0&&!options.flashes){
      const lx=world.goalLamp===1?CFG.rink.width+8:-8;
      const pulse=options.motion?0.65:(0.5+0.5*Math.sin(now*18));
      const alphaHex=Math.round((0.22+0.34*pulse)*255).toString(16).padStart(2,'0');
      glow(...P(lx,CFG.rink.height*0.5,48),46+18*pulse,'#ff423a'+alphaHex);
    }

    // Optional projected passing guide line (only shown when enabled in Settings & actively charging a pass)
    if(showHudIndicators && passPreview?.target){
      const m=passPreview.target,col=passPreview.isBank?'#ffe653':'#5cfde1';
      ovalWorld(m.x,m.y,21,21,'#08293a40',col);
      if(!passGuide)ovalWorld(passPreview.finalTx,passPreview.finalTy,5,5,col,'#102b37');
    }
    if (showHudIndicators && passGuide) {
      drawPassingGuide(passGuide, invZ);
    }

    for(const p of players)skateDust(p,t);
    // Keep selection above shadows and spray.
    for (const p of players) {
      if (showHudIndicators && validSelected && p === validSelected) {
        drawSelectionRing(p, selectPulseRatio || 0, !!p.sprinting, invZ);
      }
    }

    // Velocity-dependent puck trail behind skaters/puck
    drawPuckTrail(puck);
    const ref=world.official;
    if(ref){c.save();c.globalAlpha=ref.fade||1;referee(ref,now);c.restore()}

    for (const p of [...players].sort((a, b) => P(a.x, a.y)[1] - P(b.x, b.y)[1])) {
      if(p.hop){c.save();c.translate(0,-p.hop)}
      onIce(p, showHudIndicators ? validSelected : null, world.crowd?.time ?? now, isMenuIdle, puck);
      breath(p,t);
      if(p.hop)c.restore();
    }

    net(0, true, effects, now);
    net(1, true, effects, now);

    // Elliptical ownership halo & 150ms expanding pulse beneath the puck
    if (showHudIndicators) {
      drawPuckHaloAndPulse(puck, effects, humanTeamId, invZ);
    }

    // Puck rendered 1.15x larger for improved mobile readability (collision radius unchanged)
    const pScale = (CFG.puckVisual && CFG.puckVisual.scale) || 1.15;
    const reach=ref?.reach||0;
    const [px, ground] = reach ? P(puck.x+(ref.x+13-puck.x)*reach,puck.y+(ref.y+9-puck.y)*reach) : P(puck.x,puck.y);
    const py=ground-(ref?.drop||0)*Z;
    ellipse(px, ground, 6.4 * pScale, 4.0 * pScale, 'rgba(13,30,43,0.45)');
    ellipse(px, py, 5.7 * pScale, 3.5 * pScale, '#f5fbff');
    ellipse(px, py, 4.5 * pScale, 2.8 * pScale, '#091627');
    ellipse(px, py - 1.5 * pScale, 4.5 * pScale, 2.4 * pScale, '#2c415e');

    for (const pt of particles) {
      if (pt.life <= 0) continue;
      const [x, y] = P(pt.x, pt.y);
      const sz = pt.size || 2;
      if(Math.abs(x-px)<9 && Math.abs(y-pt.z-py)<7)continue;
      rect(x, y - pt.z, sz, sz, pt.color);
    }
    if (Array.isArray(world.confetti) && world.confetti.length && !options.flashes) {
      for (let i = 0; i < world.confetti.length; i++) {
        const cf = world.confetti[i];
        const [cx, cy] = P(cf.x, cf.y);
        c.globalAlpha = clamp(cf.life / cf.maxLife, 0, 1);
        rect(cx, cy - cf.z, cf.w || 3, cf.h || 2, cf.color);
      }
      c.globalAlpha = 1;
    }

    if(world.diagnostics){
      const {regions,path,touches}=world.diagnostics;
      c.save();
      for(const reg of regions){
        const col=reg.high?'#bdbac6':reg.id==='stick'?'#ffc64d':'#22ffcf';
        ovalWorld(reg.x,reg.y,reg.r,reg.r,col+'55','#08213a');
        ovalWorld(reg.x,reg.y,reg.r-.7,reg.r-.7,'#0000',col);
      }
      for(let i=1;i<path.length;i++){
        const a=P(path[i-1].x,path[i-1].y),b=P(path[i].x,path[i].y);
        line(a,b,'#14223b',3.5*invZ);line(a,b,'#ffcf4b',1.9*invZ);
      }
      for(const hit of touches)ovalWorld(hit.x,hit.y,4,4,'#ff4769','#ffffff');
      c.restore();
    }
    // Top-most player identification pass (always above characters & scenery)
    if (showHudIndicators) {
      if (puck.passTarget && puck.state === 'PASS_IN_TRANSIT') {
        const pt = puck.passTarget;
        const ptTeam = pt.teamId !== undefined ? pt.teamId : pt.team;
        if (ptTeam === humanTeamId && pt.role !== 'goalie') {
          const [rx, ry] = P(pt.x, pt.y);
          const pulse = options.flashes ? 0.95 : (0.7 + 0.3 * Math.sin(now * 16));
          const oneTimerReady = !options.flashes && Math.hypot(puck.x - pt.x, puck.y - pt.y) < 110;
          const col = oneTimerReady ? '#ffe653' : (options.contrast ? '#5adfff' : '#6eefff');
          c.save();
          c.globalAlpha = pulse;
          if (options.contrast) {
            c.strokeStyle = '#06162f';
            c.lineWidth = 4.6 * invZ;
            c.beginPath();
            c.ellipse(rx, ry + 1, (oneTimerReady ? 18 : 15) * invZ, (oneTimerReady ? 9 : 7.5) * invZ, 0, 0, Math.PI * 2);
            c.stroke();
          }
          c.strokeStyle = col;
          c.lineWidth = (oneTimerReady ? 2.6 : (options.contrast ? 2.6 : 1.8)) * invZ;
          c.beginPath();
          c.ellipse(rx, ry + 1, (oneTimerReady ? 17 : 14) * invZ, (oneTimerReady ? 8.5 : 7) * invZ, 0, 0, Math.PI * 2);
          c.stroke();
          // Crisp down chevron above target skate position
          const cy = ry - 48 * invZ;
          const sz = options.contrast ? 6.5 : 5;
          poly([[rx - sz * invZ, cy - sz * invZ], [rx + sz * invZ, cy - sz * invZ], [rx, cy]], col, '#06162f');
          c.restore();
        }
      }
      if (validNext && validSelected && puck.owner !== validSelected) {
        drawNextPlayerIndicator(validNext, now, invZ);
      }
      if (validSelected) {
        drawPrimaryIndicator(validSelected, puck.owner === validSelected, now, invZ);
        drawStaminaBar(validSelected, staminaBarAlpha, now);
        drawGroundChargeArc(validSelected, now, invZ);
      }
    }


    c.restore();

  }

  global.PocketPuckRenderer = {
    preview(canvas,p,t,previewLook,cheer=0){
      const main=c;
      c=canvas.getContext('2d');c.save();
      try{
        c.clearRect(0,0,canvas.width,canvas.height);
        const goalie=p.role==='goalie';
        const scale=Math.min(canvas.width/96,canvas.height/(goalie?75:77));
        c.translate(canvas.width/2,canvas.height*(goalie?.665:.71));
        c.scale(scale,scale);c.translate(-360,-207);
        ellipse(360,207,23,6,'#06192888');
        const model={team:p.team,person:p.person,role:p.role,previewKit:p.previewKit,previewLook,
          x:380,y:200,angle:t*.8+p.team*Math.PI,phase:0,vx:0,vy:0,status:'normal',stamina:CFG.stamina.max};
        if(cheer)Object.assign(model,{celebrating:true,style:3,lift:cheer,pump:0});
        if(previewLook)skateDust({...model,vx:104,vy:-35},t);
        modelDepth=portraitBuffer||(portraitBuffer=makeDepthBuffer(true));
        try{
          modelDepth?.reset();
          sprite(model,null,0,false,null);
          modelDepth?.flush();
        }finally{modelDepth=null}
      }finally{c.restore();c=main}
    },
    setPerfMode(low) {
      const nextLow = !!low;
      const targetR = nextLow ? 1.0 : 1.5;
      if (lowPerf === nextLow && R === targetR) return;
      lowPerf = nextLow;
      if (R !== targetR) {
        R = targetR;
        cv.width = Math.round(720 * R);
        cv.height = Math.round(416 * R);
        c = cv.getContext('2d', { alpha: false }) || cv.getContext('2d');
        c.setTransform(R, 0, 0, R, 0, 0);
        bg.width = cv.width;
        bg.height = cv.height;
        stand.width = cv.width;
        stand.height = Math.round(190 * R);
        baked = '';
        standKey = '';
      }
    },
    isLowPerf: () => lowPerf,
    renderFrame,
    C, S, K,
  };
})(window);
