import { CATALOG } from './catalog.mjs';

// Display-space coordinates only. A mount is not a metre or an OEM fixture.
export const GRID={columns:5,rows:4,pitchX:2.35,pitchZ:1.9,deckY:0};
export const mountPoint=(col,row)=>[(col-2)*GRID.pitchX,GRID.deckY,(1.5-row)*GRID.pitchZ];
export function nearestMount(x,z){
  const col=Math.round(x/GRID.pitchX+2),row=Math.round(1.5-z/GRID.pitchZ);
  return col>=0&&col<5&&row>=0&&row<4?{col,row}:null;
}
export function portPoint(node,port){
  const peers=CATALOG[node.type].ports.filter(p=>p.direction===port.direction);
  const [x,y,z]=mountPoint(node.col,node.row);
  return [x+(port.direction==='out'?.84:-.84),y+.55+peers.findIndex(p=>p.id===port.id)*.23,z];
}
export function connectionPoints(graph,edge,index=0){
  const from=graph.nodes.find(n=>n.id===edge.from),to=graph.nodes.find(n=>n.id===edge.to);
  if(!from||!to)return null;
  const out=CATALOG[from.type]?.ports.find(p=>p.id===edge.out),input=CATALOG[to.type]?.ports.find(p=>p.id===edge.in);
  if(!out||!input)return null;
  const a=portPoint(from,out),b=portPoint(to,input);
  // Elevated schematic harness lanes keep routes visually distinct. Not a routing solver.
  const h=1.7+index*.075;
  return [a,[a[0]+.17,a[1],a[2]],[a[0]+.3,h,a[2]],[b[0]-.3,h,b[2]],[b[0]-.17,b[1],b[2]],b];
}
