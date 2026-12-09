/**
 * Sky Jellies GLB viewer (private prototype).
 * Three.js/GLTFLoader handle the native glTF skins, morph targets, materials and actions.
 * This module owns only UI integration, scene framing and playback. Shading and expression playback are separate modules.
 * See README.md for the graphics/data pipeline and published-asset security note.
 */
window.startSkyJelliesGLBViewer = async ({THREE, OrbitControls, GLTFLoader}) => {
  const $ = id => document.getElementById(id);
  const stage=$('viewer-stage'), canvas=$('model-canvas');
  window.__sjViewerStarted=true;
  const fallback=$('stage-error'), loader=$('stage-loader');
  
  let renderer,scene,camera,controls;
  let currentIndex=0,model=null,playing=false,playTime=0;
  let autoSpin=false,wireframe=false,follow=false,lastTime=performance.now(),isDraggingScrub=false;
  const cache=[null,null,null];
  const modelNames=['The Astronaut','The Drone','Desk Environment'];
  const modelKinds=['astronaut','drone','environment'];
  let selectionSerial=0, environment, environmentLights, environmentLighting;
  const clipDuration=info=>info?.clips.length?Math.max(...info.clips.map(clip=>clip.duration)):12.75;
  const gltfLoader=new GLTFLoader();
  let legacyLook, facialMotion;
  function setError(message){loader.hidden=true;fallback.hidden=false;fallback.textContent=message;console.error('[Sky Jellies 3D Viewer]',message);}
  const setPressed=(id,on)=>{const b=$(id);if(!b)return;b.classList.toggle('is-active',!!on);b.setAttribute('aria-pressed',String(!!on));};
  const decodedBytes=raw=>{const text=atob(raw),bytes=new Uint8Array(text.length);for(let i=0;i<text.length;i++)bytes[i]=text.charCodeAt(i);return bytes.buffer;};
  const parseGLB=(kind)=>new Promise((resolve,reject)=>gltfLoader.parse(decodedBytes(window.SJ_MODELS[kind]),'',resolve,reject));

  function modelTriangleCount(obj){let count=0;obj.traverse(child=>{if(child.isMesh){const g=child.geometry;count+=(g.index?g.index.count:g.getAttribute('position').count)/3;}});return Math.round(count);}

  // Animation and scanner alignment
  function setExpressionByTime(t){
    if(currentIndex===1 && model) facialMotion.update(t);
  }
  let followAnchor=null;
  function setFollow(on){
    follow=on;followAnchor=null;
    setPressed('follow-motion',on);
    $('follow-motion').textContent='Follow: '+(on?'on':'off');
  }
  function isScanner(mesh){
    for(let n=mesh;n;n=n.parent){if(/scanner/i.test(n.name||''))return true;}
    return false;
  }
  function bodyBounds(info){
    info.scene.updateMatrixWorld(true);
    const box=new THREE.Box3();
    info.scene.traverse(child=>{
      if(child.isMesh && !isScanner(child)) box.expandByObject(child,true);
    });
    if(box.isEmpty())box.setFromObject(info.scene,true);
    return box;
  }
  function headPosition(){
    const head=model?.scene.getObjectByName('Head');
    return head?head.getWorldPosition(new THREE.Vector3()):bodyBounds(model).getCenter(new THREE.Vector3());
  }

  // Renderer initialization and sizing
  function initialize(){
    scene=new THREE.Scene();
    environment=new window.SJEnvironment(THREE,gltfLoader,fitDistance);
    environmentLights=new THREE.Group();
    environmentLights.visible=false;scene.add(environmentLights);
    camera=new THREE.PerspectiveCamera(43,1,.01,5000);
    renderer=new THREE.WebGLRenderer({canvas,antialias:true,alpha:true,powerPreference:'high-performance'});
    renderer.outputColorSpace=THREE.SRGBColorSpace;
    // V7 shading writes display-space values directly, without PBR tone mapping.
    renderer.toneMapping=THREE.NoToneMapping;
    renderer.toneMappingExposure=1;
    renderer.setClearColor(0x061218,0);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,2));
    environmentLighting=new window.SJEnvironmentLighting(THREE,scene,renderer,environmentLights);
    controls=new OrbitControls(camera,canvas);
    controls.enableDamping=true;controls.dampingFactor=.075;
    controls.enablePan=true;controls.minDistance=.1;controls.maxDistance=500;
    controls.mouseButtons={LEFT:THREE.MOUSE.ROTATE,MIDDLE:THREE.MOUSE.DOLLY,RIGHT:THREE.MOUSE.PAN};
    const ro=new ResizeObserver(resize);ro.observe(stage);
    window.addEventListener('resize',resize);
    resize();
  }
  function resize(){if(!renderer)return;const box=stage.getBoundingClientRect();const w=Math.max(250,Math.round(box.width)),h=Math.max(200,Math.round(box.height));renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix();}

  // Model loading and playback
  async function getModel(index){
    if(cache[index])return cache[index];
    const gltf=index===2?await environment.load(decodedBytes):await parseGLB(index===0?'astronaut':'drone');
    const group=gltf.scene;
    if(index!==2)legacyLook.apply(gltf,index===0?'astronaut':'drone');
    const mixer=new THREE.AnimationMixer(group);
    const clips=index===1?gltf.animations:[];
    const actions=clips.map(clip=>{const a=mixer.clipAction(clip);a.setLoop(THREE.LoopOnce,1);a.clampWhenFinished=true;a.play();return a;});
    const scannerAlignment=index===1?new window.SJScannerAlignment(THREE,group):null;
    group.updateMatrixWorld(true);
    const sceneBounds=index===2?new THREE.Box3().setFromObject(group,true):null;
    return cache[index]={scene:group,mixer,clips,actions,scannerAlignment,triangles:modelTriangleCount(group),box:null,sceneBounds,referenceCamera:gltf.cameras?.find(c=>c.name==='SJ_ReferenceCamera')||gltf.cameras?.[0]};
  }

  function evaluatePose(info,t){
    info.mixer.setTime(t);
    info.scene.updateMatrixWorld(true);
    info.scannerAlignment?.update();
  }
  function applyPose(info,t){
    // Reset before a random seek: an action clamped at the end must be enabled again.
    for(const action of info.actions){action.reset();action.setLoop(THREE.LoopOnce,1);action.clampWhenFinished=true;action.play();}
    evaluatePose(info,t);
  }
  function getEnvelope(info){
    if(info.box)return info.box;
    const box=new THREE.Box3();
    if(info.clips.length){
      const end=clipDuration(info);
      for(let i=0;i<=48;i++){
        applyPose(info,end*i/48);
        box.union(bodyBounds(info));
      }
      applyPose(info,playTime);
    }else box.copy(bodyBounds(info));
    return info.box=box;
  }
  // Camera framing and tracking
  // Shared perspective fit for characters and desk camera presets.
  function fitDistance(box,center,dir,fill,minimum){
    const right=new THREE.Vector3().crossVectors(new THREE.Vector3(0,1,0),dir).normalize();
    const up=new THREE.Vector3().crossVectors(dir,right).normalize();
    const tanV=Math.tan(THREE.MathUtils.degToRad(camera.fov)/2),tanH=tanV*camera.aspect;
    let dist=minimum;
    for(const x of [box.min.x,box.max.x])for(const y of [box.min.y,box.max.y])for(const z of [box.min.z,box.max.z]){
      const v=new THREE.Vector3(x,y,z).sub(center),depth=v.dot(dir);
      dist=Math.max(dist,depth+Math.abs(v.dot(right))/(tanH*fill),depth+Math.abs(v.dot(up))/(tanV*fill));
    }
    return dist;
  }
  function fitCamera(wide=false){
    if(!model)return;
    camera.fov=43;camera.updateProjectionMatrix();
    const box=currentIndex===2?model.sceneBounds:(wide===true?getEnvelope(model):bodyBounds(model));
    if(box.isEmpty())return;
    const size=box.getSize(new THREE.Vector3()),center=box.getCenter(new THREE.Vector3());
    // Drone presentation: a slightly wider, more elevated three-quarter view.
    // Keep the original astronaut and full-room camera angles unchanged.
    const yaw=currentIndex===1?-.78:-.58, pitch=currentIndex===2?.42:(currentIndex===1?.24:.14);
    const dir=new THREE.Vector3(Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch),Math.cos(yaw)*Math.cos(pitch));
    const fill=currentIndex===1?(wide===true?.72:.68):(wide===true?.72:.81);
    const dist=fitDistance(box,center,dir,fill,.1);
    const maxSize=Math.max(size.x,size.y,size.z,.1);
    controls.target.copy(center);camera.position.copy(center).addScaledVector(dir,dist);
    camera.near=Math.max(.001,dist/1000);camera.far=Math.max(150,dist*30);camera.updateProjectionMatrix();
    controls.minDistance=currentIndex===2?.06:Math.max(.04,maxSize*.12);controls.maxDistance=Math.max(150,maxSize*20);
    controls.update();followAnchor=follow?headPosition():null;
  }

  function resetView(){
    if(currentIndex===2&&model&&environment.presetView(model,camera,controls,'figures'))return;
    fitCamera();
  }
  function resetAnimation(){
    if(!model)return;
    playTime=0;applyPose(model,0);setExpressionByTime(0);
  }
  const stamp=n=>`${Math.floor(n/60)}:${String(Math.floor(n%60)).padStart(2,'0')}`;
  function syncTimeline(){
    const d=clipDuration(model);
    if(!isDraggingScrub)$('motion-scrub').value=Math.round(playTime/Math.max(.1,d)*1000);
    $('motion-time').textContent=stamp(playTime)+' / '+stamp(d);
  }
  function setPlaying(on){playing=!!on&&currentIndex===1;const b=$('motion-play');b.textContent=playing?'Pause motion':'Play motion';b.setAttribute('aria-pressed',String(playing));}

  // Model selection and UI state
  async function selectModel(next){
    const index=((next%3)+3)%3,serial=++selectionSerial;currentIndex=index;playing=false;
    stage.closest('.viewer-layout').classList.toggle('is-environment',index===2);
    if(model)scene.remove(model.scene);model=null;environmentLighting.deactivate();
    window.__skyViewerReady=null;
    for(const id of ['environment-import','original-view','environment-camera-presets','motion-controls','follow-motion','frame-motion'])$(id).hidden=true;
    $('model-stats').textContent='';
    $('stage-loader').hidden=false;fallback.hidden=true;stage.classList.remove('is-ready','has-motion');
    $('viewer-title').textContent=modelNames[index];
    $('stage-kicker').textContent=`MODEL 00${index+1}`;
    $('stage-model-count').textContent=`0${index+1}`;
    $('aside-model-name').textContent='Sky Jellies · '+(['Astronaut','Drone','Desk Environment'][index]);
    $('aside-model-summary').textContent=['Orbit the astronaut model, then use the side arrows to see the animated drone.','Explore the drone with native skeleton and shape-key deformation, while orbiting freely.','Explore a still product-visualization environment with its original geometry, surface textures and materials.'][index];
    $('aside-model-detail').textContent=['Character geometry · materials','Native GLB · rig · morph targets','Static GLB · environment · PBR'][index];
    const poster=stage.querySelector('.stage-poster');poster.hidden=index===2;
    if(index!==2)poster.src=index===0?'assets/astronaut_static_preview.png':'assets/drone_static_preview.png';
    follow=false;followAnchor=null;setPlaying(false);
    if(index===2&&!environment.available){$('stage-loader').hidden=true;$('environment-import').hidden=false;return;}
    try{
      const nextModel=await getModel(index);
      if(serial!==selectionSerial)return; // ignore stale async loads
      if(index===2)await environmentLighting.prepare();
      if(serial!==selectionSerial)return;
      model=nextModel;scene.add(model.scene);
      if(index===2)environmentLighting.activate(model.scene);
      model.scene.updateMatrixWorld(true);
      setFollow(false);$('follow-motion').hidden=index!==1; $('frame-motion').hidden=index===0;$('frame-motion').textContent=index===2?'Frame room':'Frame motion';
      $('motion-controls').hidden=index!==1;stage.classList.toggle('has-motion',index===1);
      resetAnimation();resetView();$('environment-camera-presets').hidden=index!==2;$('original-view').hidden=index!==2||!model.referenceCamera;setWireframe(wireframe);setPlaying(index===1);syncTimeline();
      $('model-stats').textContent=model.triangles.toLocaleString()+' TRIANGLES';
      $('stage-loader').hidden=true;stage.classList.add('is-ready');
      window.__skyViewerReady={model:modelKinds[index],triangles:model.triangles,animationClips:model.clips.map(c=>c.name),morphTargets:model.scene.children.length};
    }catch(e){if(serial!==selectionSerial)return;setError('Could not load the '+modelNames[index]+' GLB: '+e.message);if(index===2){$('environment-import').hidden=false;$('environment-status').textContent=e.message;}}
  }

  function setWireframe(on){
    wireframe=on;setPressed('wireframe',on);
    for(const m of cache){if(!m)continue;m.scene.traverse(o=>{if(!o.isMesh)return;for(const mat of (Array.isArray(o.material)?o.material:[o.material])){if(mat)mat.wireframe=on;}});}
  }
  function setMode(mode){controls.mouseButtons.LEFT=mode==='pan'?THREE.MOUSE.PAN:THREE.MOUSE.ROTATE;setPressed('mode-orbit',mode==='orbit');setPressed('mode-pan',mode==='pan');}
  function zoom(factor){const v=camera.position.clone().sub(controls.target).multiplyScalar(factor);camera.position.copy(controls.target).add(v);controls.update();}
  function followStep(){
    if(!follow||currentIndex!==1||!model)return;
    const anchor=headPosition();
    if(followAnchor){const change=anchor.clone().sub(followAnchor);controls.target.add(change);camera.position.add(change);}
    followAnchor=anchor;
  }

  // User controls
  function connectUI(){
    environmentLighting.connectUI();
    $('choose-environment').addEventListener('click',()=>$('environment-file').click());
    $('environment-file').addEventListener('change',async e=>{
      const file=e.target.files?.[0];if(!file)return;
      try{await environment.read(file);cache[2]=null;$('environment-status').textContent='';await selectModel(2);}
      catch(error){$('environment-status').textContent=error.message;}
      finally{e.target.value='';}
    });
    for(const button of document.querySelectorAll('[data-environment-camera]'))button.addEventListener('click',()=>{if(currentIndex===2&&model)environment.presetView(model,camera,controls,button.dataset.environmentCamera);});
    $('original-view').addEventListener('click',()=>{if(currentIndex===2&&model)environment.originalView(model,camera,controls);});
    $('prev-model').addEventListener('click',()=>selectModel(currentIndex-1));
    $('next-model').addEventListener('click',()=>selectModel(currentIndex+1));
    $('mode-orbit').addEventListener('click',()=>setMode('orbit'));
    $('mode-pan').addEventListener('click',()=>setMode('pan'));
    $('zoom-in').addEventListener('click',()=>zoom(.8));$('zoom-out').addEventListener('click',()=>zoom(1.25));
    $('auto-spin').addEventListener('click',()=>{autoSpin=!autoSpin;controls.autoRotate=autoSpin;controls.autoRotateSpeed=.9;setPressed('auto-spin',autoSpin);});
    $('wireframe').addEventListener('click',()=>setWireframe(!wireframe));
    $('reset-view').addEventListener('click',resetView);
    $('frame-motion').addEventListener('click',()=>{if(currentIndex===2){fitCamera();return;}setFollow(false);fitCamera(true);});
    $('follow-motion').addEventListener('click',()=>{setFollow(!follow);fitCamera();});
    $('motion-play').addEventListener('click',()=>setPlaying(!playing));
    $('motion-restart').addEventListener('click',()=>{resetAnimation();setPlaying(true);syncTimeline();});
    $('motion-scrub').addEventListener('pointerdown',()=>isDraggingScrub=true);
    for(const evt of ['pointerup','change','blur'])$('motion-scrub').addEventListener(evt,()=>isDraggingScrub=false);
    $('motion-scrub').addEventListener('input',e=>{
      if(!model||currentIndex!==1)return;const d=clipDuration(model);playTime=d*Number(e.target.value)/1000;
      applyPose(model,playTime);setExpressionByTime(playTime);syncTimeline();
    });
    $('fullscreen').addEventListener('click',async()=>{
      try{if(document.fullscreenElement)await document.exitFullscreen();else await stage.requestFullscreen();}
      catch(e){console.warn('Fullscreen permission unavailable',e);}
    });
    document.addEventListener('fullscreenchange',()=>{resize();$('fullscreen').querySelector('span').textContent=document.fullscreenElement?'Close':'Expand';});
    stage.addEventListener('keydown',e=>{
      if(e.target.closest('button,input'))return;
      if(e.key==='[')selectModel(currentIndex-1);
      if(e.key===']')selectModel(currentIndex+1);
      if(e.key===' ')setPlaying(!playing);
      if(e.key.toLowerCase()==='w')setWireframe(!wireframe);
      if(['[',']',' '].includes(e.key))e.preventDefault();
    });
    stage.addEventListener('contextmenu',e=>e.preventDefault());
  }
  // Render loop
  function render(now){
    requestAnimationFrame(render);
    const dt=Math.min((now-lastTime)/1000,.06);lastTime=now;
    if(playing&&model&&currentIndex===1){
      const d=clipDuration(model);
      playTime+=dt;
      if(playTime>=d){const excess=playTime%d;resetAnimation();playTime=excess;}
      for(const action of model.actions)action.paused=false;
      evaluatePose(model,playTime);
      setExpressionByTime(playTime);syncTimeline();
    }
    followStep();controls.update();renderer.render(scene,camera);
  }
  try{
    initialize();
    facialMotion=await window.SJFaceAnimation.create(THREE,window.SJ_FACE_DATA);
    legacyLook=new window.SJLegacyMaterials(THREE,facialMotion);
    connectUI();await selectModel(0);requestAnimationFrame(render);
  }catch(e){setError(e.message||String(e));}
};
