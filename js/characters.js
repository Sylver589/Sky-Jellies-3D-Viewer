/** Character materials, expression playback and scanner correction. */
(() => {
  'use strict';

  // Facial expression sampling
  const keys=['normal','blink','happy','half','x'];
  const props=['Blink','Happy','Half_Lid','X','Off'];
  class FaceAnimation {
    static async create(THREE,data){
      const loader=new THREE.TextureLoader();
      const textures=await Promise.all(keys.map(async key=>{
        const texture=await loader.loadAsync(data.textures[key]);
        // Legacy shader expects display-space RGB, exactly as in V7.
        texture.colorSpace=THREE.NoColorSpace;
        texture.flipY=true;
        texture.wrapS=texture.wrapT=THREE.ClampToEdgeWrapping;
        texture.needsUpdate=true;
        return texture;
      }));
      return new FaceAnimation(data,textures);
    }
    constructor(data,textures){
      this.data=data;
      this.uniforms={
        uEyeNormal:{value:textures[0]},uEyeBlink:{value:textures[1]},
        uEyeHappy:{value:textures[2]},uEyeHalf:{value:textures[3]},uEyeX:{value:textures[4]},
        uEyeWeights:{value:new Float32Array([1,0,0,0,0])},
      };
    }
    sample(property,seconds){
      const values=this.data.channels[`Eye.["${property}"].0`];
      if(!values?.length)return 0;
      const f=Math.max(0,Math.min(values.length-1,seconds*this.data.fps));
      const a=Math.floor(f),b=Math.min(a+1,values.length-1);
      return Math.max(0,Math.min(1,values[a]+(values[b]-values[a])*(f-a)));
    }
    update(seconds,reaction=0){
      const [blink,happy,half,x,off]=props.map(p=>this.sample(p,seconds));
      // Use the same layered source weights as V7, rather than guessed time windows.
      const weights=this.uniforms.uEyeWeights.value;
      weights.set([1-Math.max(blink,happy,half,x,off),blink,happy,half,x]);
      // A short visitor-triggered expression; the original timeline keeps running.
      if(reaction>0){for(let i=0;i<weights.length;i++)weights[i]*=1-reaction;weights[2]+=reaction;}
    }
  }
  window.SJFaceAnimation=FaceAnimation;

  // Character shaders and material conversion
  const vertexShader=`
#include <common>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>
varying vec3 vWorld;
varying vec3 vWorldNormal;
varying vec3 vRestPosition;
varying vec2 vPaintUV;
uniform mat3 uPaintTransform;
void main(){
  #include <beginnormal_vertex>
  #include <morphnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <defaultnormal_vertex>
  #include <begin_vertex>
  #include <morphtarget_vertex>
  #include <skinning_vertex>
  vec4 world=modelMatrix*vec4(transformed,1.0);
  vWorld=world.xyz;
  vWorldNormal=inverseTransformDirection(transformedNormal,viewMatrix);
  vRestPosition=position;
  vPaintUV=(uPaintTransform*vec3(uv,1.0)).xy;
  gl_Position=projectionMatrix*viewMatrix*world;
}`;
  const fragmentShader=`
varying vec3 vWorld;
varying vec3 vWorldNormal;
varying vec3 vRestPosition;
varying vec2 vPaintUV;
uniform vec3 uColor;
uniform vec3 uEmissive;
uniform sampler2D uPaint;
uniform bool uHasPaint;
uniform bool uVisor;
uniform bool uFace;
uniform bool uScanner;
uniform vec4 uEyeBounds;
uniform sampler2D uEyeNormal;
uniform sampler2D uEyeBlink;
uniform sampler2D uEyeHappy;
uniform sampler2D uEyeHalf;
uniform sampler2D uEyeX;
uniform float uEyeWeights[5];
vec3 overlayEye(vec3 base, vec4 face, float weight, bool red){
  // The original source images have some nonzero alpha in their black margins.
  // Use cyan chroma as coverage so only the artwork affects the visor.
  float coverage=smoothstep(.035,.42,min(face.g,face.b)-face.r)*face.a;
  vec3 ink=red?vec3(1.0,.12,.08):clamp(face.rgb*1.15+vec3(.015,.07,.07),0.0,1.0);
  return mix(base,ink,coverage*weight);
}
void main(){
  vec3 n=normalize(vWorldNormal);
  if(!gl_FrontFacing)n=-n;
  vec3 light=normalize(vec3(.40,.82,.45));
  vec3 viewDir=normalize(cameraPosition-vWorld);
  float diffuse=max(dot(n,light),0.0);
  float fill=.49+.13*clamp(n.y,0.0,1.0);
  vec3 halfWay=normalize(light+viewDir);
  float sparkle=pow(max(dot(n,halfWay),0.0),44.0)*.18;
  vec3 paint=uHasPaint?texture2D(uPaint,vPaintUV).rgb:uColor;
  vec3 col=paint*(fill+diffuse*.78)+vec3(sparkle)+uEmissive;
  if(uVisor){
    float facing=abs(dot(n,viewDir));
    float rim=pow(1.0-facing,2.6);
    col=uColor*(.42+diffuse*.14)+vec3(.01,.20,.21)*rim+vec3(pow(max(dot(n,halfWay),0.0),90.0)*.45)+uEmissive;
  }
  col=clamp(pow(max(col,vec3(0.0)),vec3(.89)),0.0,1.0);
  if(uFace){
    // Screen vertices use local X/Y in the supplied drone GLB (front is +Z).
    // A single projection is evaluated in the undeformed rest coordinates;
    // native skinning moves the whole screen with the eyes already on it.
    vec2 screenUV=(vRestPosition.xy-uEyeBounds.xy)/uEyeBounds.zw;
    vec2 eyeUV=(screenUV-vec2(.5))*1.35+vec2(.5);
    // One shared, clockwise-rotated atlas transform for every original image.
    // The open eye is the reference (249 px long in its original 2047x2048 canvas).
    // Its projected size stays approximately the same as V10's 251 px / 512 px eye.
    // No expression is individually cropped, stretched or recentered.
    vec2 delta=eyeUV-vec2(.5);
    vec2 sourceUV=vec2(1675.5/2047.0,1.0-1693.5/2048.0)
      +vec2(-delta.y,delta.x)*(512.0/2048.0)*(249.0/251.0);
    if(all(greaterThanEqual(eyeUV,vec2(0.0)))&&all(lessThanEqual(eyeUV,vec2(1.0)))){
      col=overlayEye(col,texture2D(uEyeNormal,sourceUV),uEyeWeights[0],false);
      col=overlayEye(col,texture2D(uEyeBlink,sourceUV),uEyeWeights[1],false);
      col=overlayEye(col,texture2D(uEyeHappy,sourceUV),uEyeWeights[2],false);
      col=overlayEye(col,texture2D(uEyeHalf,sourceUV),uEyeWeights[3],false);
      col=overlayEye(col,texture2D(uEyeX,sourceUV),uEyeWeights[4],true);
    }
  }
  if(uScanner){
    // A simple translucent display approximation of the Blender hologram.
    // Its geometry and morph animation are untouched.
    gl_FragColor=vec4(.08,.73,.84,.27);
  }else{
    gl_FragColor=vec4(col,1.0);
  }
}`;
  class LegacyMaterials {
    constructor(THREE,face){
      this.THREE=THREE;this.face=face;
      this.white=new THREE.DataTexture(new Uint8Array([255,255,255,255]),1,1);
      this.white.needsUpdate=true;
    }
    apply(gltf,kind){
      const THREE=this.THREE;
      const source=new Map(gltf.parser.json.materials.map(m=>[m.name,m]));
      gltf.scene.traverse(mesh=>{
        if(!mesh.isMesh)return;
        mesh.frustumCulled=false;
        const convert=mat=>{
          const name=mat.name||'',raw=source.get(name)||{};
          let color=(raw.pbrMetallicRoughness?.baseColorFactor||[.65,.8,.8]).slice(0,3);
          let emissive=(raw.emissiveFactor||[0,0,0]).slice(0,3);
          const isFace=kind==='drone'&&name==='Screen';
          const isVisor=isFace||(kind==='astronaut'&&name==='Blue Edge Glow');
          const scanner=kind==='drone'&&name==='Procedural Hologram effect';
          if(isVisor){color=kind==='astronaut'?[.014,.062,.079]:[.014,.065,.086];if(isFace)emissive=[0,0,0];}
          if(kind==='drone'&&name==='Material.003'){color=[.15,.85,.77];emissive=[.015,.15,.16];}
          if(kind==='drone'&&name==='Material.002'){color=[.13,.15,.20];emissive=[0,0,0];}
          const map=mat.map?mat.map.clone():this.white;
          map.colorSpace=THREE.NoColorSpace;
          if(mat.map){map.needsUpdate=true;map.updateMatrix();}
          let bounds=new THREE.Vector4(0,0,1,1);
          if(isFace){
            mesh.geometry.computeBoundingBox();
            const b=mesh.geometry.boundingBox;
            bounds.set(b.min.x,b.min.y,Math.max(1e-6,b.max.x-b.min.x),Math.max(1e-6,b.max.y-b.min.y));
          }
          const uniforms={...this.face.uniforms,
            uColor:{value:new THREE.Vector3(...color)},uEmissive:{value:new THREE.Vector3(...emissive)},
            uPaint:{value:map},uPaintTransform:{value:map.matrix},uHasPaint:{value:!!mat.map&&!isVisor},
            uVisor:{value:isVisor},uFace:{value:isFace},uScanner:{value:scanner},uEyeBounds:{value:bounds},
          };
          const replacement=new THREE.ShaderMaterial({name,uniforms,vertexShader,fragmentShader,
            side:THREE.DoubleSide,toneMapped:false,transparent:scanner,depthWrite:!scanner});
          replacement.userData.eyePreview=isFace;
          return replacement;
        };
        mesh.material=Array.isArray(mesh.material)?mesh.material.map(convert):convert(mesh.material);
      });
    }
  }
  window.SJLegacyMaterials=LegacyMaterials;

  // Scanner alignment after pose evaluation
  class ScannerAlignment {
    constructor(THREE, group) {
      this.THREE = THREE;
      this.scanner = group.getObjectByName('Scanner');
      this.screen = null;
      group.traverse(mesh => {
        if (mesh.isMesh && mesh.material?.name === 'Screen') this.screen = mesh;
      });
      if (!this.scanner?.isMesh || !this.screen) throw new Error('Drone scanner/visor geometry unavailable');
      const geometry = this.screen.geometry;
      geometry.computeBoundingBox();
      const center = geometry.boundingBox.getCenter(new THREE.Vector3());
      const vertices = geometry.attributes.position;
      // Find the actual curved surface near the center of the screen, rather than
      // its bounding-box depth midpoint. The screen is entirely weighted to Head.
      let best = Infinity;
      this.eyeVertex = 0;
      for (let i=0; i<vertices.count; i++) {
        const score = (vertices.getX(i)-center.x)**2 + (vertices.getY(i)-center.y)**2;
        if (score < best) {best=score; this.eyeVertex=i;}
      }
      const beam = this.scanner.geometry.attributes.position;
      const ids = Array.from({length:beam.count}, (_,i)=>i);
      ids.sort((a,b)=>beam.getZ(a)-beam.getZ(b));
      this.rootVertices = ids.slice(0,2);
      this.anchor=new THREE.Vector3();
      this.origin=new THREE.Vector3();
      this.temp=new THREE.Vector3();
    }
    update() {
      const {scanner,screen,anchor,origin,temp}=this;
      // The mixer must have evaluated transforms and morph influences first.
      screen.getVertexPosition(this.eyeVertex,anchor);
      screen.localToWorld(anchor);
      scanner.parent.worldToLocal(anchor);
      // Near edge midpoint, including the authored scanner morphs. Convert only
      // rotation and scale to parent space; translation is what we solve for.
      origin.set(0,0,0);
      for (const id of this.rootVertices) {
        scanner.getVertexPosition(id,temp);
        origin.add(temp);
      }
      origin.multiplyScalar(.5).multiply(scanner.scale).applyQuaternion(scanner.quaternion);
      scanner.position.copy(anchor).sub(origin);
      scanner.updateMatrixWorld(true);
    }
  }
  window.SJScannerAlignment=ScannerAlignment;
})();
