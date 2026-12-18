/**
 * Sky Jellies GLB viewer (private prototype).
 * Three.js/GLTFLoader handle the native glTF skins, morph targets, materials and actions.
 * This module owns only UI integration, scene framing and playback. Shading and expression playback are separate modules.
 * See README.md for the graphics/data pipeline and published-asset security note.
 */
window.startSkyJelliesGLBViewer = async ({THREE, OrbitControls, GLTFLoader}) => {
  const $ = id => document.getElementById(id);
  const stage=$('viewer-stage'), viewport=$('model-viewport'), canvas=$('model-canvas');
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
  let cameraTransition=null, hotspots=[], reactionStart=-Infinity, clickOrigin=null;
  const raycaster=new THREE.Raycaster();
  function setError(message){loader.hidden=true;fallback.hidden=false;fallback.textContent=message;console.error('[Sky Jellies 3D Viewer]',message);}
  const setPressed=(id,on)=>{const b=$(id);if(!b)return;b.classList.toggle('is-active',!!on);b.setAttribute('aria-pressed',String(!!on));};
  const decodedBytes=raw=>{const text=atob(raw),bytes=new Uint8Array(text.length);for(let i=0;i<text.length;i++)bytes[i]=text.charCodeAt(i);return bytes.buffer;};
  const parseGLB=(kind)=>new Promise((resolve,reject)=>gltfLoader.parse(decodedBytes(window.SJ_MODELS[kind]),'',resolve,reject));

  function modelTriangleCount(obj){let count=0;obj.traverse(child=>{if(child.isMesh){const g=child.geometry;count+=(g.index?g.index.count:g.getAttribute('position').count)/3;}});return Math.round(count);}

  // Animation and scanner alignment
  function setExpressionByTime(t){
    if(currentIndex===1 && model){
      const elapsed=(performance.now()-reactionStart)/1000;
      const reaction=elapsed>=0&&elapsed<1.6?Math.min(1,elapsed/.15,(1.6-elapsed)/.25):0;
      facialMotion.update(t,reaction);
    }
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
    controls.enableZoom=true;canvas.style.touchAction="none";
    controls.mouseButtons={LEFT:THREE.MOUSE.ROTATE,MIDDLE:THREE.MOUSE.DOLLY,RIGHT:THREE.MOUSE.PAN};
    const ro=new ResizeObserver(resize);ro.observe(viewport);
    window.addEventListener('resize',resize);
    resize();
  }
  function resize(){if(!renderer)return;const box=viewport.getBoundingClientRect();const w=Math.max(250,Math.round(box.width)),h=Math.max(200,Math.round(box.height));renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix();}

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
    let dir=new THREE.Vector3(Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch),Math.cos(yaw)*Math.cos(pitch));
    if(currentIndex===1&&model.scannerAlignment){
      // Match the source video: look toward the visor at the start of the scan,
      // not toward the world axes. Keep the original animation and camera pitch.
      const saved=playTime;applyPose(model,Math.min(2,clipDuration(model)));
      const screen=model.scannerAlignment.screen;
      const surface=screen.getVertexPosition(model.scannerAlignment.eyeVertex,new THREE.Vector3());
      screen.localToWorld(surface);
      const forward=surface.sub(bodyBounds(model).getCenter(new THREE.Vector3()));forward.y=0;
      if(forward.lengthSq()>1e-8){forward.normalize().applyAxisAngle(new THREE.Vector3(0,1,0),.24);dir.set(forward.x*Math.cos(pitch),Math.sin(pitch),forward.z*Math.cos(pitch));}
      applyPose(model,saved);
    }
    const fill=currentIndex===1?(wide===true?.72:.68):(wide===true?.72:.81);
    const dist=fitDistance(box,center,dir,fill,.1);
    const maxSize=Math.max(size.x,size.y,size.z,.1);
    controls.target.copy(center);camera.position.copy(center).addScaledVector(dir,dist);
    camera.near=Math.max(.001,dist/1000);camera.far=Math.max(150,dist*30);camera.updateProjectionMatrix();
    controls.minDistance=currentIndex===2?.06:Math.max(.04,maxSize*.12);controls.maxDistance=Math.max(150,maxSize*20);
    controls.update();followAnchor=follow?headPosition():null;
  }

  function resetView(smooth=false){
    if(currentIndex===2&&model){if(smooth===true)moveEnvironment('figures');else environment.presetView(model,camera,controls,'figures');return;}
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
    reactionStart=-Infinity;$('reaction-status').textContent='';cameraTransition=null;clearHotspots();
    if(model)scene.remove(model.scene);model=null;environmentLighting.deactivate();
    window.__skyViewerReady=null;
    for(const id of ['environment-import','original-view','environment-camera-presets','motion-controls','follow-motion','frame-motion','desk-settings'])$(id).hidden=true;
    $('model-stats').textContent='';
    $('stage-loader').hidden=false;fallback.hidden=true;stage.classList.remove('is-ready','has-motion');
    $('viewer-title').textContent=modelNames[index];
    $('stage-kicker').textContent=`MODEL 00${index+1}`;
    $('stage-model-count').textContent=`0${index+1}`;
    $('aside-model-name').textContent='Sky Jellies · '+(['Astronaut','Drone','Desk Environment'][index]);
    $('aside-heading').textContent=['The astronaut','The drone','Desk environment'][index];
    $('aside-model-summary').textContent=['Orbit the astronaut to inspect the helmet and suit from every angle. Turn on Wireframe to see the mesh.','Scrub through my drone animation to see how the eye and scanner move together. Click the drone to trigger a separate reaction.','I staged both characters as desktop figures. Select a numbered marker for a closer look, then change the sunlight to see how it falls across the models.'][index];
    $('aside-tip').textContent=['Use the arrows to switch between the three displays.','Follow tracks the drone; Frame motion shows its full flight. The timeline controls the original animation.','Use the camera presets or Original view for the Blender composition. Frame room shows the wider scene.'][index];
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
      $('desk-settings').hidden=index!==2;
      resize();
      resetAnimation();$('environment-camera-presets').hidden=index!==2;$('original-view').hidden=index!==2||!model.referenceCamera;resize();resetView();if(index===2)createHotspots();setWireframe(wireframe);setPlaying(index===1);syncTimeline();
      $('model-stats').textContent=model.triangles.toLocaleString()+' TRIANGLES';
      $('stage-loader').hidden=true;stage.classList.add('is-ready');
      window.__skyViewerReady={model:modelKinds[index],triangles:model.triangles,animationClips:model.clips.map(c=>c.name),morphTargets:model.scene.children.length};
    }catch(e){if(serial!==selectionSerial)return;setError('Could not load the '+modelNames[index]+' GLB: '+e.message);if(index===2){$('environment-import').hidden=false;$('environment-status').textContent=e.message;}}
  }

  const wireMaterials=new WeakMap();
  function setWireframe(on){wireframe=on;setPressed('wireframe',on);}
  function wireMaterial(mat){
    if(wireMaterials.has(mat))return wireMaterials.get(mat);
    let overlay;
    if(mat.isShaderMaterial){
      overlay=new THREE.ShaderMaterial({uniforms:mat.uniforms,vertexShader:mat.vertexShader.replace('gl_Position=projectionMatrix*viewMatrix*world;','gl_Position=projectionMatrix*viewMatrix*world; gl_Position.z-=0.00008*gl_Position.w;'),fragmentShader:'void main(){gl_FragColor=vec4(0.42,0.94,0.85,0.85);}',side:THREE.FrontSide,wireframe:true,transparent:true,depthWrite:false,toneMapped:false});
    }else{
      overlay=new THREE.MeshBasicMaterial({color:0x70e5cf,wireframe:true,transparent:true,opacity:.82,depthWrite:false,toneMapped:false});
      overlay.onBeforeCompile=shader=>{shader.vertexShader=shader.vertexShader.replace('#include <project_vertex>','#include <project_vertex>\n gl_Position.z-=0.00008*gl_Position.w;');};
    }
    wireMaterials.set(mat,overlay);return overlay;
  }
  function renderWireframe(){
    if(!wireframe||!model)return;
    // Draw the same posed mesh a second time, retaining the solid materials and depth.
    const swaps=[];model.scene.traverse(o=>{if(!o.isMesh)return;swaps.push([o,o.material,o.visible]);if(isScanner(o)){o.visible=false;return;}o.material=Array.isArray(o.material)?o.material.map(wireMaterial):wireMaterial(o.material);});
    const oldClear=renderer.autoClear,oldShadow=renderer.shadowMap.enabled;
    try{renderer.autoClear=false;renderer.shadowMap.enabled=false;renderer.render(scene,camera);}
    finally{renderer.autoClear=oldClear;renderer.shadowMap.enabled=oldShadow;for(const [o,mat,visible] of swaps){o.material=mat;o.visible=visible;}}
  }
  function clearHotspots(){hotspots=[];const layer=$('scene-hotspots');layer.replaceChildren();layer.hidden=true;}
  function createHotspots(){
    clearHotspots();const layer=$('scene-hotspots');
    for(const [key,label] of [['astronaut','Astronaut'],['drone','Drone'],['plant','Plant'],['desk','Desk composition']]){
      const bounds=environment.subjectBounds(model,key);if(!bounds||bounds.isEmpty())continue;
      const point=bounds.getCenter(new THREE.Vector3());point.y=bounds.max.y+.015;
      const button=document.createElement('button');button.type='button';button.className='scene-hotspot';button.textContent=String(hotspots.length+1);button.title=label;button.setAttribute('aria-label','View '+label);button.addEventListener('click',()=>moveEnvironment(key));layer.append(button);hotspots.push({button,point});
    }
    layer.hidden=!hotspots.length;
  }
  function updateHotspots(){
    if(currentIndex!==2||!model)return;
    camera.updateMatrixWorld();const eye=new THREE.Vector3();
    for(const {button,point} of hotspots){eye.copy(point).project(camera);const visible=eye.z>=-1&&eye.z<=1&&Math.abs(eye.x)<.94&&Math.abs(eye.y)<.90;button.hidden=!visible;if(visible){button.style.left=(eye.x*.5+.5)*100+'%';button.style.top=(.5-eye.y*.5)*100+'%';}}
  }
  function moveEnvironment(preset){
    if(currentIndex!==2||!model)return;
    const destination=camera.clone(), target={target:controls.target.clone(),update(){}};
    if(!environment.presetView(model,destination,target,preset))return;
    autoSpin=false;controls.autoRotate=false;setPressed('auto-spin',false);
    controls.minDistance=target.minDistance;controls.maxDistance=target.maxDistance;
    cameraTransition={start:performance.now(),duration:850,from:camera.position.clone(),to:destination.position.clone(),targetFrom:controls.target.clone(),targetTo:target.target.clone(),fovFrom:camera.fov,fovTo:destination.fov,near:destination.near,far:destination.far};
  }
  function transitionStep(now){
    if(!cameraTransition)return;
    const t=cameraTransition,u=Math.min(1,Math.max(0,(now-t.start)/t.duration)),e=u*u*(3-2*u);
    camera.position.lerpVectors(t.from,t.to,e);controls.target.lerpVectors(t.targetFrom,t.targetTo,e);camera.fov=THREE.MathUtils.lerp(t.fovFrom,t.fovTo,e);camera.near=t.near;camera.far=t.far;camera.updateProjectionMatrix();
    if(u===1)cameraTransition=null;
  }
  function followStep(){
    if(!follow||currentIndex!==1||!model)return;
    const anchor=headPosition();
    if(followAnchor){const change=anchor.clone().sub(followAnchor);controls.target.add(change);camera.position.add(change);}
    followAnchor=anchor;
  }

  function sayHello(){
    if(currentIndex!==1||!model)return;
    reactionStart=performance.now();
    $('reaction-status').textContent='The drone reacts with a happy expression.';
    setExpressionByTime(playTime);
  }
  function clickDrone(event){
    if(!clickOrigin||clickOrigin.id!==event.pointerId)return;
    const distance=Math.hypot(event.clientX-clickOrigin.x,event.clientY-clickOrigin.y);
    clickOrigin=null;
    if(distance>6||currentIndex!==1||!model||event.button!==0)return;
    const rect=canvas.getBoundingClientRect();
    raycaster.setFromCamera(new THREE.Vector2((event.clientX-rect.left)/rect.width*2-1,1-(event.clientY-rect.top)/rect.height*2),camera);
    model.scene.updateMatrixWorld(true);
    const meshes=[];
    model.scene.traverse(mesh=>{if(mesh.isMesh&&!isScanner(mesh)){if(mesh.isSkinnedMesh)mesh.computeBoundingSphere();meshes.push(mesh);}});
    if(raycaster.intersectObjects(meshes,false).length)sayHello();
  }

  // User controls
  function connectUI(){
    environmentLighting.connectUI();
    controls.addEventListener('start',()=>{cameraTransition=null;});
    $('desk-settings').addEventListener('click',async()=>{
      if(document.fullscreenElement)await document.exitFullscreen().catch(()=>{});
      const panel=$('model-settings');panel.scrollIntoView({block:'nearest'});
      panel.querySelector('[data-environment-camera]')?.focus({preventScroll:true});
    });
    canvas.addEventListener('pointerdown',e=>{
      if(e.isPrimary&&e.button===0)clickOrigin={x:e.clientX,y:e.clientY,id:e.pointerId};
    },true);
    canvas.addEventListener('pointerup',clickDrone);
    canvas.addEventListener('pointercancel',()=>{clickOrigin=null;});
    document.addEventListener('sj:select-model',e=>selectModel(e.detail));
    $('choose-environment').addEventListener('click',()=>$('environment-file').click());
    $('environment-file').addEventListener('change',async e=>{
      const file=e.target.files?.[0];if(!file)return;
      try{await environment.read(file);cache[2]=null;$('environment-status').textContent='';await selectModel(2);}
      catch(error){$('environment-status').textContent=error.message;}
      finally{e.target.value='';}
    });
    for(const button of document.querySelectorAll('[data-environment-camera]'))button.addEventListener('click',()=>{if(currentIndex===2&&model)moveEnvironment(button.dataset.environmentCamera);});
    $('original-view').addEventListener('click',()=>{if(currentIndex===2&&model)moveEnvironment('original');});
    $('prev-model').addEventListener('click',()=>selectModel(currentIndex-1));
    $('next-model').addEventListener('click',()=>selectModel(currentIndex+1));
    $('auto-spin').addEventListener('click',()=>{cameraTransition=null;autoSpin=!autoSpin;controls.autoRotate=autoSpin;controls.autoRotateSpeed=.9;setPressed('auto-spin',autoSpin);});
    $('wireframe').addEventListener('click',()=>setWireframe(!wireframe));
    $('reset-view').addEventListener('click',()=>resetView(true));
    $('frame-motion').addEventListener('click',()=>{if(currentIndex===2){moveEnvironment('room');return;}setFollow(false);fitCamera(true);});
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
      syncTimeline();
    }
    if(currentIndex===1&&model)setExpressionByTime(playTime);
    followStep();transitionStep(now);controls.update();renderer.render(scene,camera);renderWireframe();updateHotspots();
  }
  try{
    initialize();
    facialMotion=await window.SJFaceAnimation.create(THREE,window.SJ_FACE_DATA);
    legacyLook=new window.SJLegacyMaterials(THREE,facialMotion);
    connectUI();await selectModel(window.__sjRequestedModel??0);requestAnimationFrame(render);
  }catch(e){setError(e.message||String(e));}
};

// Development timeline: stays functional even if the 3D library cannot load.
(() => {
  const $=id=>document.getElementById(id);
  const steps=[
    ['LAYOUT','Start with the artwork.','I planned the layout around a large model viewport, with the information beside it rather than on top of the artwork. The sketch also included navigation arrows and a separate story section.','The final page keeps that structure, with a dedicated control area and a smaller sidebar on laptops.','process-sketch.webp','Original hand-drawn website wireframe','Original layout sketch',0],
    ['MODEL','Show the actual geometry.','I started with the astronaut, exporting the model so visitors could rotate it, zoom in and inspect its shape instead of watching a fixed turnaround.','The original materials needed some adjustments for the browser. The wireframe mode makes the geometry visible.','astronaut_static_preview.png','Astronaut model preview','Astronaut mesh preview',0],
    ['MOTION','Bring the drone to life.','I revisited the drone in Blender, cleaned up the animation curves and exported the rig, scanner and shape keys as a GLB.','The web version uses the exported motion and separate eye textures. You can play, pause, scrub, follow the drone or click it for a reaction.','drone_poster.webp','Frame from the original drone animation','Original drone motion study',1],
    ['LIGHTING','Put the models in a scene.','I arranged the figures on a desk and rendered them in Blender. I then exported the static scene so it could be explored from other angles.','The web lighting uses an HDR sky and directional shadows, with adjustable controls to approximate the original render.','process-render.webp','Original Blender render of figures on a desk','Blender lighting reference',2],
    ['TESTING','Make it easier to use.','Peer feedback pointed out that the viewer and information panels were too large on some laptops, the settings were easy to miss and scrolling could interfere with exploration.','I refined the layout, made the controls more visible, enabled direct viewport zooming and added this process timeline. The web implementation was developed with AI assistance.','process-test.webp','Earlier desk viewer and lighting controls','Earlier browser lighting test',2]
  ];
  const tabs=[...document.querySelectorAll('[data-process]')];
  function selectStep(index){
    const [label,title,description,detail,src,alt,caption,model]=steps[index];
    tabs.forEach((button,i)=>button.setAttribute('aria-pressed',String(i===index)));
    $('process-step').textContent=`0${index+1} / ${label}`;
    $('process-stage-title').textContent=title;$('process-description').textContent=description;
    $('process-detail').textContent=detail;$('process-image').src='assets/'+src;
    $('process-image').alt=alt;$('process-caption').textContent=caption;
    $('process-view').dataset.model=model;
  }
  tabs.forEach((button,i)=>button.addEventListener('click',()=>selectStep(i)));
  $('process-view').addEventListener('click',()=>{
    const index=Number($('process-view').dataset.model);
    window.__sjRequestedModel=index;
    document.dispatchEvent(new CustomEvent('sj:select-model',{detail:index}));
    $('viewer').scrollIntoView({block:'start'});
  });
})();
