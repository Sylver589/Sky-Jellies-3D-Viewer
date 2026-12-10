/** Desk scene loading, camera presets, PBR materials and lighting. */
(() => {
  'use strict';

  const ENVIRONMENT_SOURCE = 'data/environment-model.js';

  // Environment loading and camera presets
  class Environment {
    constructor(THREE,loader,fitDistance){this.THREE=THREE;this.loader=loader;this.fitDistance=fitDistance;this.bytes=null;this.pending=null;}
    get available(){return !!(this.bytes || window.SJ_ENVIRONMENT || ENVIRONMENT_SOURCE);}
    async read(file){
      const bytes=await file.arrayBuffer();
      const v=new DataView(bytes);
      if(bytes.byteLength<20 || v.getUint32(0,true)!==0x46546c67 || v.getUint32(4,true)!==2 || v.getUint32(8,true)!==bytes.byteLength) throw Error('Choose a complete glTF 2.0 binary (.glb) file.');
      this.bytes=bytes;
    }
    async embedded(){
      if(window.SJ_ENVIRONMENT)return window.SJ_ENVIRONMENT;
      if(!this.pending)this.pending=new Promise((resolve,reject)=>{
        const script=document.createElement('script');
        script.src=ENVIRONMENT_SOURCE;
        script.onload=()=>{script.remove();if(window.SJ_ENVIRONMENT)resolve(window.SJ_ENVIRONMENT);else reject(Error('Environment data was empty.'));};
        script.onerror=()=>{script.remove();reject(Error('Bundled environment could not be loaded. Choose the original GLB instead.'));};
        document.head.appendChild(script);
      }).catch(error=>{this.pending=null;throw error;});
      return this.pending;
    }
    async load(decode){
      const bytes=this.bytes || decode(await this.embedded());
      const gltf=await this.loader.parseAsync(bytes,'');
      if(!gltf.scene)throw Error('No scene in the GLB.');
      // Keep authored glTF PBR materials, maps and transforms. Do not apply the character shader.
      const lights=[];gltf.scene.traverse(o=>{if(o.isLight)lights.push(o);});
      // Use a predictable neutral inspection rig; Blender area lights do not export as glTF punctual lights.
      for(const light of lights)light.visible=false;
      return gltf;
    }
    subjectBounds(info,key){
      const T=this.THREE,box=new T.Box3();info.scene.updateMatrixWorld(true);
      const figure=info.scene.getObjectByName('SJ_Head');
      if(key==='astronaut'||key==='drone'){
        const droneNames=new Set(['Material','Material.010','Blue Edge Glow.001','Material.011']);
        figure?.traverse(o=>{if(!o.isMesh)return;const isDrone=droneNames.has(o.material?.name);if(isDrone===(key==='drone'))box.expandByObject(o,true);});
      }else if(key==='plant'){
        const plant=info.scene.getObjectByName('SJ_G-cactus_gasteria_1');if(plant)box.expandByObject(plant,true);
      }else if(key==='desk'){
        // Anchor the wide composition hotspot at the phone, rather than floating over the figures.
        const phone=info.scene.getObjectByName('SJ_Phone Frame.001');if(phone)box.expandByObject(phone,true);
      }
      return box;
    }
    /** Fit a named subject, not the room or the old camera's tabletop intersection. */
    presetView(info,camera,controls,preset='figures'){
      const T=this.THREE;
      if(preset==='original')return this.originalView(info,camera,controls);
      if(preset==='room'){
        const bounds=info.sceneBounds,center=bounds.getCenter(new T.Vector3()),dir=new T.Vector3(-.42,.42,.78).normalize();
        camera.fov=43;const dist=this.fitDistance(bounds,center,dir,.72,.1);controls.target.copy(center);camera.position.copy(center).addScaledVector(dir,dist);controls.minDistance=.06;controls.maxDistance=Math.max(30,dist*2);camera.near=.005;camera.far=150;camera.updateProjectionMatrix();controls.update();return true;
      }
      const figure=info.scene.getObjectByName('SJ_Head');
      if(!figure)return this.originalView(info,camera,controls);
      info.scene.updateMatrixWorld(true);
      const close=['astronaut','drone','plant'].includes(preset);
      const bounds=close?this.subjectBounds(info,preset):new T.Box3().setFromObject(figure,true);
      if(bounds.isEmpty())return false;
      const figureBox=bounds.clone();
      if(preset==='desk'||preset==='overhead'){
        for(const name of ['SJ_G-cactus_gasteria_1','SJ_Phone Frame.001','SJ_Top cover','SJ_Plume_Final']){
          const object=info.scene.getObjectByName(name);
          if(object)bounds.expandByObject(object,true);
        }
      }
      // Include a small amount of the table beneath the figures for context.
      bounds.min.y=Math.min(bounds.min.y,figureBox.min.y-.012);
      bounds.expandByScalar(close?.006:.012);
      const center=bounds.getCenter(new T.Vector3());
      const directions={figures:[-.42,.25,.87],desk:[-.42,.52,.74],side:[.68,.24,.69],overhead:[-.12,.94,.32],astronaut:[-.22,.16,.96],drone:[.16,.12,.98],plant:[-.35,.28,.89]};
      const dir=new T.Vector3(...(directions[preset]||directions.figures)).normalize();
      camera.fov=43;
      const dist=this.fitDistance(bounds,center,dir,close?.67:preset==='figures'?.74:.77,.05);
      controls.minDistance=.06;controls.maxDistance=30;
      camera.near=.005;camera.far=150;
      controls.target.copy(center);camera.position.copy(center).addScaledVector(dir,dist);
      camera.updateProjectionMatrix();controls.update();return true;
    }
    originalView(info,camera,controls){
      const source=info.referenceCamera;if(!source)return false;
      info.scene.updateMatrixWorld(true);
      source.getWorldPosition(camera.position);
      const direction=source.getWorldDirection(new this.THREE.Vector3());
      // The exported camera is aimed at the tabletop, not at the room centre.
      // Use the tabletop intersection for a useful orbit pivot while preserving the camera ray.
      const tableY=.76;
      const tableDistance=(tableY-camera.position.y)/direction.y;
      const fallbackDistance=info.sceneBounds.getCenter(new this.THREE.Vector3()).sub(camera.position).dot(direction);
      const distance=Number.isFinite(tableDistance)&&tableDistance>.08?tableDistance:Math.max(.15,fallbackDistance);
      controls.minDistance=.06;controls.maxDistance=30;
      camera.near=.005;camera.far=150;
      controls.target.copy(camera.position).addScaledVector(direction,distance);
      if(source.isPerspectiveCamera)camera.fov=source.fov;
      camera.updateProjectionMatrix();controls.update();return true;
    }
  }
  window.SJEnvironment=Environment;

  // HDR lighting, shadows and controls
  const defaults = {'sky-strength':0.49,'sky-rotation':-49,'sun-strength':12,'sun-angle':43,'sun-elevation':21,'scene-exposure':0.7};
  class EnvironmentLighting {
    constructor(THREE, scene, renderer, group) {
      this.THREE=THREE;this.scene=scene;this.renderer=renderer;this.group=group;
      this.active=false;this.values={...defaults};this.pending=null;this.map=null;
      this.hemi=new THREE.HemisphereLight(0xc8dcff,0x6e5746,.12);
      this.sun=new THREE.DirectionalLight(0xfff1db,3);
      this.sun.castShadow=true;
      // Keep a fixed, high-resolution shadow map for the static scene.
      const shadowSize=Math.min(4096,renderer.capabilities.maxTextureSize);
      this.sun.shadow.mapSize.set(shadowSize,shadowSize);
      Object.assign(this.sun.shadow.camera,{left:-1.15,right:1.15,top:1.15,bottom:-1.15,near:.05,far:8});
      this.sun.shadow.camera.updateProjectionMatrix();
      this.sun.shadow.bias=-.0003;this.sun.shadow.normalBias=.002;this.sun.shadow.radius=2.5;
      this.sun.target.position.set(1.23,.85,-1.25);
      group.add(this.hemi,this.sun,this.sun.target);
    }
    async prepare(){
      if(this.map)return;
      if(!this.pending)this.pending=(async()=>{
        if(!window.SJ_ENV_LIGHT)await new Promise((resolve,reject)=>{
          const script=document.createElement('script');script.src='data/environment-light-data.js';
          script.onload=()=>{script.remove();resolve();};script.onerror=()=>{script.remove();reject(Error('HDR sky could not load'));};
          document.head.appendChild(script);
        });
        const d=window.SJ_ENV_LIGHT,T=this.THREE;
        if(!d||!d.pixels)throw Error('HDR data is missing');
        const decoded=atob(d.pixels),bytes=new Uint8Array(decoded.length);
        for(let i=0;i<decoded.length;i++)bytes[i]=decoded.charCodeAt(i);
        if(bytes.length!==d.width*d.height*8)throw Error('HDR pixel count mismatch');
        const texture=new T.DataTexture(new Uint16Array(bytes.buffer),d.width,d.height,T.RGBAFormat,T.HalfFloatType);
        texture.mapping=T.EquirectangularReflectionMapping;texture.colorSpace=T.LinearSRGBColorSpace;
        texture.minFilter=T.LinearFilter;texture.magFilter=T.LinearFilter;texture.flipY=false;texture.needsUpdate=true;
        const pmrem=new T.PMREMGenerator(this.renderer);
        this.target=pmrem.fromEquirectangular(texture);this.map=this.target.texture;
        texture.dispose();pmrem.dispose();
        // The user-approved scene preset takes precedence over HDR metadata.
      })().catch(e=>{console.warn('HDR lighting fallback:',e);this.pending=null;});
      await this.pending;
    }
    activate(model){
      const T=this.THREE;this.active=true;this.group.visible=true;
      this.scene.environment=this.map;
      this.renderer.toneMapping=T.AgXToneMapping;
      this.renderer.shadowMap.enabled=true;this.renderer.shadowMap.type=T.PCFShadowMap;
      this.renderer.shadowMap.autoUpdate=false;
      model.traverse(o=>{
        if(!o.isMesh)return;
        const mats=Array.isArray(o.material)?o.material:[o.material];
        // Glass should not turn the window into an opaque shadow blocker.
        o.castShadow=mats.some(m=>m&&!m.transparent&&(m.transmission??0)<.1&&!/^sklo$/i.test(m.name));
        o.receiveShadow=true;
        for(const m of mats){
          if(!m)continue;
          // The exported white fabric-sheen lobes are inappropriate on these
          // solid painted/metal/glass surfaces. Keep their authored PBR maps.
          if(['Black Metal Paint','Material.001','Blue Edge Glow','Grey','Material.008','Material','Blue Edge Glow.001'].includes(m.name) && 'sheen' in m)m.sheen=0;
          if(m.name==='Blue Edge Glow.001'){m.color.setRGB(.0065,.0091,.0185);m.map=null;m.emissive?.setRGB(0,0,0);m.emissiveMap=null;m.metalness=1;m.roughness=.276; m.metalnessMap=null;m.roughnessMap=null;}
          if(m.name==='Black Metal Paint' && 'anisotropy' in m)m.anisotropy=Math.min(m.anisotropy,.2);
          for(const key of ['map','normalMap','roughnessMap','metalnessMap','aoMap']){
            const tex=m[key];if(tex){tex.anisotropy=Math.min(8,this.renderer.capabilities.getMaxAnisotropy());tex.needsUpdate=true;}
          }
          m.needsUpdate=true;
        }
      });
      this.hemi.intensity=this.map ? .12 : .75;
      document.getElementById('environment-lighting').hidden=false;
      document.getElementById('lighting-source').textContent=this.map?(window.SJ_ENV_LIGHT?.source||'HDR sky')+' + sunlight':'Fallback sunlight (HDR unavailable)';
      this.lastShadowKey=null;this.update();
    }
    deactivate(){
      this.active=false;this.group.visible=false;this.scene.environment=null;
      this.renderer.toneMapping=this.THREE.NoToneMapping;this.renderer.toneMappingExposure=1;
      this.renderer.shadowMap.enabled=false;
      document.getElementById('environment-lighting').hidden=true;
    }
    update(){
      const T=this.THREE,v=this.values;
      for(const [id,value] of Object.entries(v)){
        document.getElementById(id).value=value;
        document.getElementById(id+'-value').value=['sky-rotation','sun-angle','sun-elevation'].includes(id)?value+'°':value.toFixed(2);
      }
      if(!this.active)return;
      this.scene.environmentIntensity=v['sky-strength'];
      this.scene.environmentRotation.set(0,T.MathUtils.degToRad(v['sky-rotation']),0);
      this.renderer.toneMappingExposure=v['scene-exposure'];
      this.sun.intensity=v['sun-strength'];
      const az=T.MathUtils.degToRad(v['sun-angle']),el=T.MathUtils.degToRad(v['sun-elevation']);
      this.sun.position.copy(this.sun.target.position).add(new T.Vector3(Math.cos(el)*Math.cos(az),Math.sin(el),Math.cos(el)*Math.sin(az)).multiplyScalar(4));
      this.sun.target.updateMatrixWorld();this.sun.updateMatrixWorld();
      const shadowKey=`${v['sun-angle']}:${v['sun-elevation']}`;
      if(this.lastShadowKey!==shadowKey){this.lastShadowKey=shadowKey;this.sun.shadow.needsUpdate=true;this.renderer.shadowMap.needsUpdate=true;}
    }
    connectUI(){
      for(const id of Object.keys(defaults))document.getElementById(id).addEventListener('input',e=>{this.values[id]=Number(e.target.value);this.update();});
      document.getElementById('lighting-reset').addEventListener('click',()=>{this.values={...defaults};this.update();});
    }
  }
  window.SJEnvironmentLighting=EnvironmentLighting;
})();
