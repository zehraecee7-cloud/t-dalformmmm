
import {GestureEngine,normalizedDistance} from './gestures.js';
const $=id=>document.getElementById(id);
const status=$('webxr-status'),note=$('webxr-note'),video=$('wx-video'),overlay=$('wx-overlay'),vctx=overlay.getContext('2d');
const engine=new GestureEngine();
const state={session:null,source:null,stream:null,landmarker:null,desktop:false,gesture:'STOP',fps:0,last:0,origin:null,initialWorld:null};
const mx=()=>window.MX;
function say(t){note.textContent=t;note.style.display='block';clearTimeout(say.timer);say.timer=setTimeout(()=>note.style.display='none',3500);}
function report(extra=''){
 status.textContent=`XR: ${state.session?'immersive-vr': 'idle'}\nHands: ${state.session?'native WebXR':state.desktop?'MediaPipe desktop':'not tracking'}\nGesture: ${state.gesture}\nScale: 1:1 real-world\n${extra}`;
}
function world(){return mx()?.world}
function resetWorld(){
 const w=world();if(!w)return;
 if(state.initialWorld){w.position.copy(state.initialWorld.position);w.rotation.copy(state.initialWorld.rotation);}
 else {w.position.set(0,0,0);w.rotation.set(0,0,0);}
}
function moveWorld(gesture,dt,headDir){
 const w=world();if(!w)return;
 const speed=gesture==='WALK'?1.15:0,turn=gesture==='RIGHT'?-0.75:gesture==='LEFT'?0.75:0;
 if(speed){
  const d=new THREE.Vector3(headDir.x,0,headDir.z);if(d.lengthSq()>1e-6)d.normalize();
  // Move the environment opposite to the user's forward direction.
  w.position.x-=d.x*speed*dt/(mx().REAL||1);
  w.position.z-=d.z*speed*dt/(mx().REAL||1);
 }
 if(turn){
  const cam=mx().camera, p=new THREE.Vector3();cam.getWorldPosition(p);
  const pivot=new THREE.Vector3(p.x,0,p.z);
  w.position.sub(pivot).applyAxisAngle(new THREE.Vector3(0,1,0),turn*dt).add(pivot);
  w.rotation.y+=turn*dt;
 }
}
function jointDistance(frame,hand,from,to,palmA,palmB){
 const a=frame.getJointPose(hand.get(from),state.session.renderState?state.session.renderState.baseLayer?.framebufferSpace:undefined);
 return a;
}
function handDistances(frame,hand,ref){
 const get=n=>{const j=hand.get(n);if(!j)return null;const p=frame.getJointPose(j,ref);return p?.transform?.position||null;};
 const wrist=get('wrist'),index=get('index-finger-metacarpal')||get('index-finger-knuckle'),thumb=get('thumb-tip'),idx=get('index-finger-tip'),pink=get('pinky-finger-tip'),ring=get('ring-finger-tip');
 if(!wrist||!index||!thumb||!idx||!pink||!ring)return null;
 const palm=Math.hypot(index.x-wrist.x,index.y-wrist.y,index.z-wrist.z);
 return {walk:normalizedDistance(thumb,idx,palm),right:normalizedDistance(thumb,pink,palm),left:normalizedDistance(thumb,ring,palm)};
}
function xrFrame(time,frame){
 if(!state.session||!frame)return;
 const ref=state.refSpace;let best={walk:Infinity,right:Infinity,left:Infinity},found=0;
 const inputs=state.session.inputSources||[];
 for(const src of inputs){if(!src.hand)continue;const d=handDistances(frame,src.hand,ref);if(!d)continue;found++;
  for(const k of Object.keys(best))best[k]=Math.min(best[k],d[k]);
 }
 state.gesture=found?engine.update(best):engine.stop();
 const pose=frame.getViewerPose(ref);
 const view=pose?.views?.[0];const q=view?.transform?.orientation;
 const dir=q?new THREE.Vector3(0,0,-1).applyQuaternion(new THREE.Quaternion(q.x,q.y,q.z,q.w)):{x:0,y:0,z:-1};
 const dt=state.last?Math.min(.05,(time-state.last)/1000):0;state.last=time;
 moveWorld(state.gesture,dt,dir);
 report(`Tracked hands: ${found}`);
}
async function enterVR(){
 const M=mx();if(!M){say('3D scene is not ready yet.');return;}
 if(!navigator.xr){say('WebXR is not available. Open this page in Quest Browser over HTTPS.');return;}
 try{
  const supported=await navigator.xr.isSessionSupported('immersive-vr');
  if(!supported){say('This browser does not support immersive-vr.');return;}
  const session=await navigator.xr.requestSession('immersive-vr',{optionalFeatures:['hand-tracking','local-floor']});
  state.session=session;state.last=0;state.initialWorld={position:M.world.position.clone(),rotation:M.world.rotation.clone()};
  M.renderer.xr.enabled=true;
  try{state.refSpace=await session.requestReferenceSpace('local-floor');}
  catch{state.refSpace=await session.requestReferenceSpace('local');say('local-floor unavailable; using local reference space.');}
  await M.renderer.xr.setSession(session);
  M.setXRMode(true);document.body.classList.add('xr');
  session.addEventListener('end',()=>{state.session=null;state.gesture=engine.stop();document.body.classList.remove('xr');M.setXRMode(false);report();});
  M.onXRHandFrame=xrFrame;
  say('VR started. Use hand tracking gestures to move.');
  report();
 }catch(e){state.session=null;document.body.classList.remove('xr');say(`Could not start VR: ${e.message||e}`);report();}
}
async function startDesktop(){
 if(state.session){say('Stop VR before starting desktop camera.');return;}
 try{
  state.stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:'user',width:640,height:480},audio:false});
  video.srcObject=state.stream;await video.play();overlay.width=640;overlay.height=480;
  $('webxr-video').style.display='block';
  const vision=await import('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/+esm');
  const fileset=await vision.FilesetResolver.forVisionTasks('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm');
  state.landmarker=await vision.HandLandmarker.createFromOptions(fileset,{baseOptions:{modelAssetPath:'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',delegate:'GPU'},runningMode:'VIDEO',numHands:2});
  state.desktop=true;state.last=0;desktopLoop();report();
 }catch(e){stopDesktop();say(`Camera/hand tracking unavailable: ${e.message||e}`);}
}
function stopDesktop(){
 state.desktop=false;if(state.stream)state.stream.getTracks().forEach(t=>t.stop());state.stream=null;video.srcObject=null;
 if(state.landmarker){state.landmarker.close();state.landmarker=null;}
 $('webxr-video').style.display='none';vctx.clearRect(0,0,overlay.width,overlay.height);state.gesture=engine.stop();report();
}
function desktopLoop(){
 if(!state.desktop)return;
 if(video.readyState>=2&&state.landmarker){
  const now=performance.now(),res=state.landmarker.detectForVideo(video,now);
  vctx.clearRect(0,0,overlay.width,overlay.height);
  let best={walk:Infinity,right:Infinity,left:Infinity},found=0;
  for(const hand of (res.landmarks||[])){
   found++;const p=i=>hand[i];const wrist=p(0),index=p(5),thumb=p(4),idx=p(8),ring=p(16),pink=p(20);
   const palm=Math.hypot(index.x-wrist.x,index.y-wrist.y);
   const d={walk:Math.hypot(thumb.x-idx.x,thumb.y-idx.y)/palm,right:Math.hypot(thumb.x-pink.x,thumb.y-pink.y)/palm,left:Math.hypot(thumb.x-ring.x,thumb.y-ring.y)/palm};
   for(const k of Object.keys(best))best[k]=Math.min(best[k],d[k]);
   for(const pt of hand){vctx.beginPath();vctx.arc(pt.x*overlay.width,pt.y*overlay.height,3,0,Math.PI*2);vctx.fillStyle='#43e3c0';vctx.fill();}
  }
  state.gesture=found?engine.update(best):engine.stop();
  const M=mx(),cam=M?.camera,controls=M?.controls;
  if(cam&&controls){
   const dt=state.last?Math.min(.05,(now-state.last)/1000):0;
   if(state.gesture==='WALK'){const d=new THREE.Vector3();cam.getWorldDirection(d);d.y=0;d.normalize();cam.position.addScaledVector(d,1.15*dt);controls.target.addScaledVector(d,1.15*dt);}
   else if(state.gesture==='RIGHT'||state.gesture==='LEFT'){const a=(state.gesture==='RIGHT'?-1:1)*.75*dt;const off=cam.position.clone().sub(controls.target);off.applyAxisAngle(new THREE.Vector3(0,1,0),a);cam.position.copy(controls.target).add(off);controls.update();}
  }
  state.last=now;report(`Tracked hands: ${found}`);
 }
 requestAnimationFrame(desktopLoop);
}
$('wx-enter').addEventListener('click',enterVR);
$('wx-camera').addEventListener('click',startDesktop);
$('wx-stop').addEventListener('click',stopDesktop);
$('wx-reset').addEventListener('click',()=>{resetWorld();if(mx()?.camera&&mx()?.controls)mx().controls.reset();say('Position reset.');});
const M=mx();
if(M?.renderer){
 const prior=M.renderer.setAnimationLoop.bind(M.renderer);
 // Source application owns its animation loop; wrap its XR frame callback through the exposed hook.
 const old=window.__tidalformXRFrame;
 window.__tidalformXRFrame=(time,frame)=>{if(state.session)xrFrame(time,frame);};
}
report('World geometry remains at real-world scale; WebXR head pose is not scaled.');
