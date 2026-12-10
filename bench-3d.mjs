import * as THREE from './vendor/three/three.module.js';
import { OrbitControls } from './vendor/three/OrbitControls.js';
import { CATALOG } from './catalog.mjs';
import { createModule } from './bench-models.mjs';
import { mountPoint,nearestMount,portPoint,connectionPoints } from './bench-layout.mjs';

const kinds={air:0x4a91ad,fuel:0xbb965d,hydrogen:0x9481b5,shaft:0x667c70,electric:0xd28051,coolant:0x4d9e8e};
const vec=p=>new THREE.Vector3(...p);
const material=(color,extra={})=>new THREE.MeshStandardMaterial({color,roughness:.55,metalness:.35,...extra});

/** The existing graph owns all state. This view only requests the same checked edits. */
export function mountBench(host,callbacks){
 const renderer=new THREE.WebGLRenderer({antialias:true,alpha:false});
 renderer.setPixelRatio(Math.min(devicePixelRatio,1.5));
 renderer.outputColorSpace=THREE.SRGBColorSpace;
 renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFSoftShadowMap;
 const canvas=renderer.domElement;
 canvas.tabIndex=0;canvas.setAttribute('role','application');
 canvas.setAttribute('aria-label','3D assembly. Drag empty space to orbit. Use Move parts mode to drag modules. Selected parts move with arrow keys; Delete removes.');
 host.append(canvas);
 const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(38,1,.1,100);
 const controls=new OrbitControls(camera,canvas);
 controls.enableDamping=false;controls.minDistance=6;controls.maxDistance=45;
 controls.maxPolarAngle=Math.PI*.47;controls.minPolarAngle=.06;
 const hemi=new THREE.HemisphereLight(0xffffff,0x71826f,2.4);scene.add(hemi);
 const sun=new THREE.DirectionalLight(0xfff4de,3.1);sun.position.set(-6,13,8);sun.castShadow=true;
 Object.assign(sun.shadow.camera,{left:-9,right:9,top:7,bottom:-7,near:.1,far:35});
 sun.shadow.mapSize.set(1024,1024);sun.shadow.bias=-.001;scene.add(sun);
 const fill=new THREE.DirectionalLight(0xd9ebff,1.6);fill.position.set(8,8,-8);scene.add(fill);
 const bed=new THREE.Group(),assembly=new THREE.Group();scene.add(bed,assembly);
 const groundMat=material(0xcdd4c9),padMat=material(0xe1e5db),boltMat=material(0x607268);
 const mesh=(geometry,mat,parent,pos)=>{const o=new THREE.Mesh(geometry,mat);o.position.copy(vec(pos));o.castShadow=true;o.receiveShadow=true;parent.add(o);return o;};
 mesh(new THREE.BoxGeometry(12, .18,8),groundMat,bed,[0,-.16,0]);
 for(const x of [-5.2,5.2])for(const z of [-3.1,3.1])mesh(new THREE.CylinderGeometry(.21,.26,.2,16),boltMat,bed,[x,-.35,z]);
 const pads=[];
 for(let col=0;col<5;col++)for(let row=0;row<4;row++){
  const [x,,z]=mountPoint(col,row);
  const pad=mesh(new THREE.BoxGeometry(1.85,.06,1.48),padMat,bed,[x,-.04,z]);
  pad.userData={kind:'mount',col,row};pads.push(pad);
  for(const dx of [-.81,.81])for(const dz of [-.61,.61])mesh(new THREE.CylinderGeometry(.034,.034,.018,6),boltMat,bed,[x+dx,0,z+dz]);
 }
 const ray=new THREE.Raycaster(),pointer=new THREE.Vector2(),plane=new THREE.Plane(new THREE.Vector3(0,1,0),-.1);
 let graph=null,options={},active=true,mode='orbit',disposed=false,down=null,drag=null,selected=null;
 let picks=[],groups=new Map(),aspectFit=1;
 const status=text=>{host.dataset.status=text;callbacks.onStatus?.(text);};
 function render(){if(!disposed&&active&&host.clientWidth&&host.clientHeight)renderer.render(scene,camera);}
 function resize(){if(!host.clientWidth||!host.clientHeight)return;renderer.setSize(host.clientWidth,host.clientHeight,false);camera.aspect=host.clientWidth/host.clientHeight;const fit=Math.max(1,1.6/camera.aspect);camera.position.sub(controls.target).multiplyScalar(fit/aspectFit).add(controls.target);aspectFit=fit;camera.updateProjectionMatrix();controls.update();render();}
 const resizeObserver=new ResizeObserver(resize);resizeObserver.observe(host);
 controls.addEventListener('change',render);
 function setView(view='iso'){
  controls.target.set(0,.3,0);
  camera.position.set(...(view==='top'?[0,16,.02]:view==='front'?[0,6,17]:[8,11,13]));
  camera.position.sub(controls.target).multiplyScalar(aspectFit).add(controls.target);
  camera.zoom=1;camera.updateProjectionMatrix();controls.update();render();
 }
 function rayAt(e){const r=canvas.getBoundingClientRect();pointer.set((e.clientX-r.left)/r.width*2-1,-(e.clientY-r.top)/r.height*2+1);ray.setFromCamera(pointer,camera);}
 function hitAt(e){rayAt(e);return ray.intersectObjects(picks,true).map(h=>{let o=h.object;while(o&&!o.userData.kind)o=o.parent;return o?.userData;}).find(Boolean);}
 function floorAt(e){rayAt(e);const p=new THREE.Vector3();return ray.ray.intersectPlane(plane,p)?p:null;}
 function clearGroup(group){group.traverse(o=>{if(o.userData.sharedResource)return;o.geometry?.dispose();if(o.material){for(const m of Array.isArray(o.material)?o.material:[o.material]){m.map?.dispose();m.dispose();}}});group.clear();}
 function cylinderBetween(a,b,r,mat,parent){const d=b.clone().sub(a);if(d.length()<.0001)return;const o=mesh(new THREE.CylinderGeometry(r,r,d.length(),12),mat,parent,a.clone().add(b).multiplyScalar(.5).toArray());o.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),d.normalize());return o;}
 function setGraph(value,next={}){
  graph=value;options=next;selected=next.selected;
  clearGroup(assembly);groups=new Map();picks=[...pads];
  const dark=next.theme==='dark';scene.background=new THREE.Color(dark?0x19271f:0xf1f1e8);
  groundMat.color.setHex(dark?0x35463b:0xcdd4c9);padMat.color.setHex(dark?0x4a5c4f:0xe1e5db);
  for(const n of graph.nodes){
   const root=new THREE.Group();root.userData={kind:'node',id:n.id};root.position.copy(vec(mountPoint(n.col,n.row)));assembly.add(root);groups.set(n.id,root);
   const baseMat=material(n.id===selected?0x408b69:(dark?0x6b7f70:0xb7c4b6));
   mesh(new THREE.BoxGeometry(1.62,.055,1.26),baseMat,root,[0,.025,0]);
   const body=createModule(n.type);body.traverse(o=>{o.userData.sharedResource=true;});body.position.y=.055;root.add(body);
   picks.push(root);
   for(const p of CATALOG[n.type].ports){
    const world=vec(portPoint(n,p)),local=world.clone().sub(root.position);
    const pending=next.pending?.node===n.id&&next.pending?.port===p.id;
    const pm=material(kinds[p.kind],{emissive:pending?kinds[p.kind]:0,emissiveIntensity:pending?.65:0});
    const socket=mesh(new THREE.CylinderGeometry(.095,.095,.11,20),pm,root,local.toArray());socket.rotation.z=Math.PI/2;
    socket.userData={kind:'port',node:n.id,port:p.id};
    const inner=mesh(new THREE.CylinderGeometry(.046,.046,.114,16),material(0x203329),root,local.toArray());inner.rotation.z=Math.PI/2;inner.userData=socket.userData;
    cylinderBetween(new THREE.Vector3(local.x*.72,local.y,0),local,.045,pm,root);
   }
  }
  graph.edges.forEach((e,i)=>{
   const points=connectionPoints(graph,e,i);if(!points)return;
   const node=graph.nodes.find(n=>n.id===e.from),port=CATALOG[node.type].ports.find(p=>p.id===e.out);
   const route=new THREE.Group();route.userData={kind:'edge',id:e.id};assembly.add(route);
   const rm=material(kinds[port.kind],{roughness:.75,metalness:.1});
   for(let j=1;j<points.length;j++)cylinderBetween(vec(points[j-1]),vec(points[j]),.028,rm,route);
   for(const p of points.slice(1,-1))mesh(new THREE.SphereGeometry(.028,10,8),rm,route,p);
   picks.push(route);
  });
  canvas.dataset.nodes=graph.nodes.length;canvas.dataset.edges=graph.edges.length;
  canvas.dataset.selected=selected||'';canvas.dataset.revision=String(Number(canvas.dataset.revision||0)+1);
  resize();
 }
 function onDown(e){
  if(e.button!==0)return;
  const hit=hitAt(e);down={x:e.clientX,y:e.clientY,hit};
  const canDrag=mode==='move'&&hit?.kind==='node'&&!options.drawer;
  if(canDrag){const p=floorAt(e),node=graph.nodes.find(n=>n.id===hit.id);if(!p||!node)return;controls.enabled=false;const g=groups.get(hit.id);drag={id:hit.id,origin:g.position.clone(),offset:g.position.clone().sub(p)};canvas.setPointerCapture(e.pointerId);e.stopImmediatePropagation();}
  else if(options.drawer||hit?.kind==='port'){controls.enabled=false;canvas.setPointerCapture(e.pointerId);e.stopImmediatePropagation();}
 }
 function onMove(e){
  if(drag){const p=floorAt(e);if(!p)return;const g=groups.get(drag.id);g.position.set(p.x+drag.offset.x,drag.origin.y+.15,p.z+drag.offset.z);const cell=nearestMount(g.position.x,g.position.z);const occupied=cell&&graph.nodes.some(n=>n.id!==drag.id&&n.col===cell.col&&n.row===cell.row);status(cell&&!occupied?`Release to latch at mount ${cell.col+1}.${cell.row+1}`:'No free mount here — release to return');render();return;}
  if(!down){const hit=hitAt(e);canvas.style.cursor=hit?.kind==='port'?'crosshair':hit?.kind==='node'?(mode==='move'?'grab':'pointer'):'grab';if(hit?.kind==='node')status(`${CATALOG[graph.nodes.find(n=>n.id===hit.id).type].name} · ${hit.id}`);else if(hit?.kind==='port')status(`${hit.node} / ${hit.port} · click output, then input`);}
 }
 function finish(e){
  if(!down)return;const click=Math.hypot(e.clientX-down.x,e.clientY-down.y)<5;
  const hit=down.hit;down=null;
  if(drag){const g=groups.get(drag.id),cell=nearestMount(g.position.x,g.position.z),id=drag.id;g.position.copy(drag.origin);drag=null;if(e.type==='pointercancel'){render();}else if(click)callbacks.onSelect(id);else if(cell)callbacks.onMove(id,cell.col,cell.row);else{status('Outside the mounting deck. Part returned to its original mount.');render();}}
  else if(click&&e.type!=='pointercancel'){
   if(options.drawer){if(hit?.kind==='node')callbacks.onSelect(hit.id);else{const p=floorAt(e),cell=p&&nearestMount(p.x,p.z);if(cell)callbacks.onPlace(options.drawer,cell.col,cell.row);}}
   else if(hit?.kind==='port')callbacks.onPort(hit.node,hit.port);
   else if(hit?.kind==='node')callbacks.onSelect(hit.id);
   else if(hit?.kind==='edge')callbacks.onUnlatch(hit.id);
  }
  controls.enabled=true;if(canvas.hasPointerCapture(e.pointerId))canvas.releasePointerCapture(e.pointerId);
 }
 function onKey(e){if(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Delete','Backspace'].includes(e.key)&&selected){e.preventDefault();const n=graph.nodes.find(n=>n.id===selected);if(!n)return;if(['Delete','Backspace'].includes(e.key))callbacks.onRemove(selected);else callbacks.onMove(selected,n.col+(e.key==='ArrowRight'?1:e.key==='ArrowLeft'?-1:0),n.row+(e.key==='ArrowDown'?1:e.key==='ArrowUp'?-1:0));}}
 function onDrop(e){e.preventDefault();const p=floorAt(e),cell=p&&nearestMount(p.x,p.z);if(cell)callbacks.onPlace(e.dataTransfer.getData('text/plain'),cell.col,cell.row);}
 const preventDrop=e=>e.preventDefault();
 const listeners=[['pointerdown',onDown,true],['pointermove',onMove,false],['pointerup',finish,false],['pointercancel',finish,false],['keydown',onKey,false],['dragover',preventDrop,false],['drop',onDrop,false]];
 listeners.forEach(([name,fn,capture])=>canvas.addEventListener(name,fn,capture));
 function contextLost(e){e.preventDefault();callbacks.onError?.('3D graphics context was lost. The schematic remains available.');}
 canvas.addEventListener('webglcontextlost',contextLost);
 setView();resize();status('Drag empty space to orbit · scroll to zoom · click a module to inspect');
 return {setGraph,setView,setMode(value){mode=value;canvas.dataset.mode=mode;},setActive(value){active=value;if(value)resize();},zoom(factor){camera.position.sub(controls.target).multiplyScalar(factor).add(controls.target);controls.update();render();},destroy(){disposed=true;resizeObserver.disconnect();controls.dispose();listeners.forEach(([name,fn,capture])=>canvas.removeEventListener(name,fn,capture));canvas.removeEventListener('webglcontextlost',contextLost);clearGroup(assembly);clearGroup(bed);renderer.dispose();canvas.remove();}};
}
