import {tau, rad} from './core.js';

const art = {
  crew:'M5 8a3.4 3.4 0 1 1 6.8 0a3.4 3.4 0 1 1-6.8 0 M2 19v-1a6.4 4.7 0 0 1 12.8 0v1 M15 5.1a3.1 3.1 0 0 1 0 6.1 M17 13.6q5 .7 5 5.4',
  pause: 'M9 5L9 19 M15 5L15 19',
  back: 'M12 5v14l-10-7Z M22 5v14l-10-7Z',
  play: 'M7 4L19 12L7 20Z',
  restart: 'M4 11a8 8 0 1 1 2 6 M4 5v6h6',
  sun: 'M7 12a5 5 0 1 1 10 0a5 5 0 1 1-10 0 M12 2v2 M12 20v2 M2 12h2 M20 12h2 M5 5l1.5 1.5 M17.5 17.5L19 19 M5 19l1.5-1.5 M17.5 6.5L19 5',
  sound: 'M3 9h4l5-5v16l-5-5H3Z M16 8q4 4 0 8 M18 5q7 7 0 14',
  mute: 'M2 9h4l5-5v16l-5-5H2Z M16 9l6 6 M16 15l6-6',
  eye: 'M1 12Q12-3 23 12Q12 27 1 12Z M9 12a3 3 0 1 0 6 0a3 3 0 1 0-6 0',
  full: 'M3 9V4h5 M16 4h5v5 M21 15v5h-5 M8 20H3v-5',
  close: 'M5 5l14 14 M5 19L19 5',
  helm:'M6 12a6 6 0 1 1 12 0a6 6 0 1 1-12 0 M10.4 12a1.6 1.6 0 1 0 3.2 0a1.6 1.6 0 1 0-3.2 0 M12 2v8.4 M12 13.6V22 M2 12h8.4 M13.6 12H22 M4.9 4.9l6 6 M13.1 13.1l6 6 M19.1 4.9l-6 6 M10.9 13.1l-6 6',
  log:'M12 6Q7 3 2 5v14q5-2 10 1q5-3 10-1V5q-5-2-10 1v14',
};
export function icon(button,key){
  const cv=document.createElement('canvas');
  cv.width=72;cv.height=72;
  const pen=cv.getContext('2d');
  pen.scale(3,3);pen.lineJoin='round';pen.lineCap='round';
  pen.strokeStyle=button.id==='pause'?'#15242a':'#fff7e8';
  pen.lineWidth=key==='pause'?3.8:1.6;
  const path=new Path2D(art[key]);
  if(key==='play'){pen.fillStyle=pen.strokeStyle;pen.fill(path);}
  else pen.stroke(path);
  cv.setAttribute('aria-hidden','true');
  button.replaceChildren(cv);
}
const line = (p,x1,y1,x2,y2)=>{p.beginPath();p.moveTo(x1,y1);p.lineTo(x2,y2);p.stroke();};
const arc = (p,r)=>{p.beginPath();p.arc(0,0,r,0,tau);p.stroke();};
export function rose(cv) {
  const p=cv.getContext('2d');
  p.translate(58,58);
  p.strokeStyle='#fde2a5';p.lineWidth=1.45;
  arc(p,43);arc(p,37);
  for(let i=0;i<32;i++){
    p.rotate(tau/32);
    line(p,0,37,0,i%4===3?48:41);
  }
  for(let j=0;j<8;j++){
    const h=j%2?28:55;
    p.beginPath();p.moveTo(0,-h);p.lineTo(7,-7);p.lineTo(0,0);p.lineTo(-7,-7);p.closePath();
    p.fillStyle='#193039';p.fill();p.stroke();
    p.beginPath();p.moveTo(0,-h);p.lineTo(7,-7);p.lineTo(0,0);p.fillStyle='#ffe5b6';p.fill();
    p.rotate(tau/8);
  }
  p.fillStyle='#152428';arc(p,7);p.fill();arc(p,3);
}
export function dial(cv,c) {
  const p=cv.getContext('2d');
  p.resetTransform();p.clearRect(0,0,228,228);p.translate(114,114);
  p.lineWidth=2;p.strokeStyle='#fff5da9c';
  arc(p,91);
  p.rotate(-c.hdg*rad);
  for(let i=0;i<72;i++){
    p.strokeStyle=i%3?'#ffffff85':'#ffefd9';
    line(p,0,-90,0,i%9===0?-74:i%3===0?-79:-85);
    if(i%18===0){
      p.save();p.translate(0,-57);p.rotate((c.hdg-i*5)*rad);
      p.font='600 22px sans-serif';p.textAlign='center';p.textBaseline='middle';
      p.fillStyle=i===0?'#ffdc92':'#fff5e1';p.fillText('NESW'[i/18],0,0);p.restore();
    }
    p.rotate(tau/72);
  }
  if(c.from!=null){
    p.save();p.rotate(c.from*rad);
    p.fillStyle='#ffbe68';p.beginPath();p.moveTo(-9,-108);p.lineTo(9,-108);p.lineTo(0,-85);p.fill();p.restore();
  }
  p.rotate(c.hdg*rad);
  p.fillStyle='#ffe7b1';p.beginPath();p.moveTo(0,-32);p.lineTo(13,17);p.lineTo(0,9);p.lineTo(-13,17);p.fill();
}
