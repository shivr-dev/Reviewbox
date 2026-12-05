'use client';

import { useEffect, useRef, useState } from 'react';
import type { Board, GeometryElement } from 'jsxgraph';
import { evaluateExpression } from '@/lib/diagram-expression';
import type { ConstructionBoard, ConstructionObject, Coordinates } from '@/lib/question-registry';
import { Minus, Plus, RotateCcw } from 'lucide-react';

type Props = {
  spec:ConstructionBoard;
  objects:ConstructionObject[];
  onPoint?:(point:Coordinates)=>void;
  plot?:'line'|'bar';
};
export default function AnswerCoordinateBoard({spec,objects,onPoint,plot}:Props) {
  const host=useRef<HTMLDivElement>(null);
  const board=useRef<Board | undefined>(undefined);
  const layers=useRef<GeometryElement[]>([]);
  const handler=useRef(onPoint);
  handler.current=onPoint;
  const [status,setStatus]=useState<'loading'|'ready'|'failed'>('loading');
  const [x1,x2]=spec.xRange,[y1,y2]=spec.yRange;
  const start:[number,number,number,number]=[x1,y2,x2,y1];
  useEffect(()=>{
    let mounted=true;
    let dispose=()=>{};
    setStatus('loading');
    void import('jsxgraph').then(({default:JXG})=>{
      if(!mounted||!host.current)return;
      const surface=host.current;
      function initialize(){
      const next=JXG.JSXGraph.initBoard(surface,{
        renderer:'svg',boundingbox:start,axis:true,grid:false,keepaspectratio:false,
        showNavigation:false,showCopyright:false,showInfobox:false,
        pan:{enabled:false},zoom:{wheel:false},
      });
      board.current=next;
      let origin:Coordinates|undefined;
      const down=(event:PointerEvent)=>{
        origin=[event.clientX,event.clientY];
      };
      const up=(event:PointerEvent)=>{
        if(!origin||!handler.current||Math.hypot(event.clientX-origin[0],event.clientY-origin[1])>10)return;
        const [x,y]=next.getUsrCoordsOfMouse(event);
        if(Number.isFinite(x)&&Number.isFinite(y))handler.current([x,y]);
      };
      surface.addEventListener('pointerdown',down);
      surface.addEventListener('pointerup',up);
      dispose=()=>{
        surface.removeEventListener('pointerdown',down);
        surface.removeEventListener('pointerup',up);
        JXG.JSXGraph.freeBoard(next);
        board.current=undefined;
        layers.current=[];
      };
      setStatus('ready');
      }
      if(surface.clientWidth&&surface.clientHeight)initialize();
      else{
        const observer=new ResizeObserver(()=>{
          if(!mounted||!surface.clientWidth||!surface.clientHeight)return;
          observer.disconnect();
          try{initialize();}catch{setStatus('failed');}
        });
        observer.observe(surface);
        dispose=()=>observer.disconnect();
      }
    }).catch(()=>{if(mounted)setStatus('failed');});
    return ()=>{mounted=false;dispose();};
  },[x1,x2,y1,y2]);
  useEffect(()=>{
    const b=board.current;
    if(status!=='ready'||!b)return;
    b.suspendUpdate();
    for(const element of layers.current.reverse())b.removeObject(element);
    layers.current=[];
    const add=(kind:'point'|'segment'|'line'|'circle'|'angle'|'text'|'curve'|'functiongraph',parents:unknown[],style:Record<string,unknown>)=>{
      const create=b.create as (kind:string,parents:unknown[],attributes:Record<string,unknown>)=>GeometryElement;
      const el=create.call(b,kind,parents,style);layers.current.push(el);return el;
    };
    const draw=(o:ConstructionObject,given:boolean)=>{
      const color=given?'#596173':'#55428a';
      const style={fixed:true,highlight:false,strokeColor:color,strokeWidth:2,withLabel:false};
      const invisible={visible:false,fixed:true,withLabel:false};
      const [a,c,d]=o.points;
      if(o.kind==='function'){
        if(o.expression)add('functiongraph',[(x:number)=>evaluateExpression(o.expression!,x),x1,x2],style);
        return;
      }
      if(!a)return;
      if(o.kind==='point')add('point',a,{...style,fillColor:color,size:3,name:o.label??'',withLabel:!!o.label});
      else if(o.kind==='label')add('text',[...a,()=>o.label??''],{...style,display:'internal',parse:false});
      else if(o.kind==='angle'&&c&&d){
        const parents=[a,c,d].map(p=>add('point',p,invisible));
        add('angle',parents,{...style,radius:.7,fillColor:color,fillOpacity:.12});
      }else if(c){
        const parents=[a,c].map(p=>add('point',p,invisible));
        if(o.kind==='circle')add('circle',parents,{...style,fillOpacity:0});
        else add(o.kind==='line'||o.kind==='ray'?'line':'segment',parents,{...style,
          straightFirst:o.kind==='line',straightLast:o.kind==='line'||o.kind==='ray',lastArrow:o.kind==='vector',
          dash:o.auxiliary?2:0});
      }
      if(o.label&&o.kind!=='point'&&o.kind!=='label'){
        const [x,y]=c??a;
        add('text',[x+.1,y+.1,()=>o.label??''],{...style,display:'internal',parse:false});
      }
    };
    try {
      spec.given.forEach(o=>draw(o,true));objects.forEach(o=>draw(o,false));
      if(plot){
        const all=[...spec.given,...objects].filter(o=>o.kind==='point'&&o.points[0]).map(o=>o.points[0])
          .sort((a,b)=>a[0]-b[0]);
        if(plot==='line'&&all.length>1)
          add('curve',[all.map(p=>p[0]),all.map(p=>p[1])],{fixed:true,strokeColor:'#55428a',highlight:false,strokeWidth:2});
        if(plot==='bar')for(const [x,y] of all)
          draw({id:'bar',kind:'segment',points:[[x,0],[x,y]]},false);
      }
    } finally {b.unsuspendUpdate();}
  },[objects,spec,plot,status,x1,x2]);
  return <div className="answer-coordinate-panel">
    <div className="answer-coordinate-board" ref={host} role="img" aria-label="作图坐标平面" />
    <div className="answer-board-tools" aria-label="图形缩放">
      <button type="button" className="quiet" disabled={status!=='ready'} onClick={()=>board.current?.zoomIn()} aria-label="放大"><Plus size={17}/></button>
      <button type="button" className="quiet" disabled={status!=='ready'} onClick={()=>board.current?.zoomOut()} aria-label="缩小"><Minus size={17}/></button>
      <button type="button" className="quiet" disabled={status!=='ready'} onClick={()=>board.current?.setBoundingBox(start)} aria-label="重置视图"><RotateCcw size={17}/></button>
    </div>
    {status==='failed'&&<p role="status">图形暂未显示，可继续通过坐标输入作答。</p>}
  </div>;
}
