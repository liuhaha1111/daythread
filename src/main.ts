import {MarkdownView, Notice, Plugin, type WorkspaceLeaf} from 'obsidian';
import {EditorView} from '@codemirror/view';
import {AxisView, openCalendar, VIEW_TYPE, type AxisHost} from './axis';
import {cardExtension,postProcess,refreshCards,type CardHost} from './cards';
import {type Card, type Note, parseNote, hasMarker, newId, ensureDay, logicalDate, makeRaw} from './model';
import {change,append,lineBelow,nearDate,replace,retitle,unwrap,merge,repairProposal,proposedId} from './edits';
import {LocalBin,type Entry} from './bin';
import {OptionsTab,Panel,defaults,type Options,type Mode} from './ui';

type Snapshot={view:MarkdownView;path:string;source:string;note:Note};
type Bookmark={view:MarkdownView;path:string;id?:string;offset:number;a:number;b:number;y:number;current:string;overrides:Map<string,boolean>;preview:boolean};
function cm(view:MarkdownView):EditorView|undefined{
  return (view.editor as unknown as {cm?:EditorView}).cm;
}
const notice=(s:string)=>new Notice(s,5500);
const err=(e:unknown)=>notice(e instanceof Error?e.message:String(e));
const pad=(n:number)=>String(n).padStart(2,'0');
const clean=(s:string)=>s.replace(/\r\n/g,'\n');
const textOf=(v:MarkdownView)=>v.getMode()==='preview'?clean(v.getViewData()):v.editor.getValue();
const atCard=(n:Note,pos:number)=>n.cards.find(c=>c.start<=pos&&pos<c.end);
function report(e:unknown){console.error('Daythread',e);notice('操作未完成，请检查笔记内容和权限。')}

export default class Daythread extends Plugin implements AxisHost, CardHost {
  options:Options={...defaults};
  private last?:WorkspaceLeaf;
  private lastPath='';
  private cache?:Snapshot;
  private ids=new Map<string,string>();
  private overrides=new Map<string,Map<string,boolean>>();
  private mark?:Bookmark;
  private exited?:{view:MarkdownView;id:string;pos:number};
  private bar=new Map<MarkdownView,HTMLElement[]>();
  private timer=0;
  private stamp=0;
  private nav=0;
  private date=logicalDate(new Date());
  private opened=false;
  private stopped=false;
  private bin!:LocalBin;
  private queue:Promise<void>=Promise.resolve();

  async onload(){
    this.stopped=false;
    const stored:unknown=await this.loadData();
    const saved:Partial<Options>=stored && typeof stored==='object' ? stored : {};
    this.options={...defaults,...saved};
    for(const key of ['ascending','exitOnEmptyLine','timestamp','recycle'] as const){
      if(typeof this.options[key]!=='boolean')this.options[key]=defaults[key];
    }
    if(!['smart','open','all','focus'].includes(this.options.mode))this.options.mode=defaults.mode;
    for(const [key,min,max] of [['days',1,3650],['cutoff',0,23],['retention',1,3650]] as const){
      const v=this.options[key];
      if(!Number.isInteger(v)||v<min||v>max)this.options[key]=defaults[key];
    }
    this.date=logicalDate(new Date(),this.options.cutoff);
    const adapter=this.app.vault.adapter as unknown as {getBasePath?:()=>string};
    this.bin=new LocalBin(adapter.getBasePath?.()??this.app.vault.getName());
    void this.bin.list(this.options.retention).catch(()=>notice('本机回收区暂不可用，启用回收时无法删除日期框。'));
    const w=this.app.workspace;
    this.registerView(VIEW_TYPE,leaf=>new AxisView(leaf,this));
    this.registerEditorExtension(cardExtension(this));
    this.registerMarkdownPostProcessor((el,ctx)=>postProcess(this,el,ctx));
    this.addSettingTab(new OptionsTab(this.app,this));
    this.addRibbonIcon('list-tree','日笺 · 打开时间轴',()=>void this.openAxis().catch(report));
    this.addCommand({id:'open-axis',name:'打开时间轴',callback:()=>void this.openAxis().catch(report)});
    this.addCommand({id:'write-today',name:'记录今天',callback:()=>this.writeToday()});
    this.addCommand({id:'pick-day',name:'插入日期框 / 补记',callback:()=>this.pick()});
    this.addCommand({id:'here',name:'在光标处插入日期框',editorCallback:()=>this.pick(true)});
    this.addCommand({id:'back',name:'返回上次编辑位置',callback:()=>this.back()});
    this.addCommand({id:'issues',name:'检查日期框与冲突',callback:()=>this.diagnose()});
    this.addCommand({id:'recycle',name:'打开本机回收区',callback:()=>void this.recovery().catch(report)});
    this.addCommand({id:'manage',name:'管理当前日期框',editorCallback:ed=>{
      const snap=this.snapshot(),c=snap&&atCard(snap.note,ed.posToOffset(ed.getCursor()));
      if(c)this.more(c.id);else notice('请把光标放进要操作的日期框。');
    }});
    this.addCommand({id:'append',name:'在当前框追加记录',editorCallback:ed=>{
      const snap=this.snapshot(),c=snap&&atCard(snap.note,ed.posToOffset(ed.getCursor()));
      if(snap&&c)this.action(snap.path,c.id,'append');else notice('请先将光标放入日期框。');
    }});
    this.registerEvent(w.on('editor-menu',(menu,ed,info)=>{
      if(!(info instanceof MarkdownView)||!info.file)return;
      const path=info.file.path,source=ed.getValue(),pos=ed.posToOffset(ed.getCursor());
      const c=atCard(parseNote(source),pos);
      menu.addItem(i=>i.setTitle('日笺 · 记录今天').setIcon('calendar-plus').onClick(()=>{
        if(this.target()===info&&info.file?.path===path)this.writeToday();
      }));
      menu.addItem(i=>i.setTitle(c?'管理日期框':'在此插入日期框').setIcon('calendar-days').onClick(()=>{
        if(this.target()!==info||info.file?.path!==path||ed.getValue()!==source){notice('笔记已变化，请重新操作。');return}
        if(c)this.more(c.id);else this.pick(true,pos);
      }));
    }));
    this.registerEvent(w.on('active-leaf-change',leaf=>this.activate(leaf)));
    this.registerEvent(w.on('file-open',()=>this.activate(w.getActiveViewOfType(MarkdownView)?.leaf??null)));
    this.registerEvent(w.on('layout-change',()=>this.schedule()));
    this.registerEvent(w.on('editor-change',(_ed,info)=>{
      if(info===this.exited?.view)this.exited=undefined;
      if(info.file?.path===this.lastPath){this.cache=undefined;this.mark=undefined;this.schedule(125)}
    }));
    this.registerEvent(this.app.vault.on('modify',file=>{
      if(file.path===this.lastPath&&this.target()?.getMode()==='preview'){this.cache=undefined;this.schedule(120)}
    }));
    this.registerEvent(this.app.vault.on('rename',(file,old)=>{
      if(old===this.lastPath){this.lastPath=file.path;this.mark=undefined;this.cache=undefined;this.schedule()}
    }));
    this.registerInterval(window.setInterval(()=>this.checkDay(),15000));
    this.registerDomEvent(window,'focus',()=>this.checkDay());
    w.onLayoutReady(()=>{if(!this.stopped)this.activate(w.getActiveViewOfType(MarkdownView)?.leaf??null)});
  }
  onunload(){
    this.stopped=true;this.nav++;window.clearTimeout(this.timer);
    this.bar.forEach(nodes=>nodes.forEach(n=>n.remove()));this.bar.clear();
    // The host owns the view slot and restores its position when re-enabled.
    this.bin?.close();
    this.app.workspace.getLeavesOfType('markdown').forEach(l=>{
      const v=l.view;if(v instanceof MarkdownView&&v.getMode()==='preview')v.previewMode.rerender(true);
    });
  }
  private checkDay(){
    const d=logicalDate(new Date(),this.options.cutoff);
    if(d===this.date)return;
    const active=this.snapshot();
    if(active&&active.view.getMode()==='source'){
      if(cm(active.view)?.composing)return;
      const ed=active.view.editor;
      const card=atCard(active.note,ed.posToOffset(ed.getCursor()));
      if(card&&!this.folded(active.path,card))this.manual(active.path).set(card.id,false);
    }
    this.date=d;
    if(active?.note.cards.length){
      const el=createFragment();el.createDiv({text:'已进入新的一天 · '+d});
      const buttons=el.createDiv('tb-buttons');
      const n=new Notice(el,13000);
      buttons.createEl('button',{text:'继续当前记录'}).onclick=()=>n.hide();
      const path=this.lastPath;
      buttons.createEl('button',{text:'记录今天',cls:'mod-cta'}).onclick=()=>{n.hide();if(path===this.lastPath)this.writeToday()};
    }
    this.refresh();this.schedule();
  }
  today(){return this.date}
  settingsChanged(){
    const saved={...this.options};
    this.queue=this.queue.then(()=>this.saveData(saved)).catch(report);
    this.date=logicalDate(new Date(),this.options.cutoff);this.refresh();this.schedule();
  }
  private target(){
    const w=this.app.workspace;
    const current=w.getActiveViewOfType(MarkdownView);
    if(current?.file)return current;
    if(this.last&&w.getLeavesOfType('markdown').includes(this.last)&&this.last.view instanceof MarkdownView&&this.last.view.file)return this.last.view;
    return null;
  }
  private activate(leaf:WorkspaceLeaf|null){
    if(this.stopped)return;
    if(leaf?.view instanceof MarkdownView&&leaf.view.file){
      if(leaf!==this.last||this.lastPath!==leaf.view.file.path){
        this.mark=undefined;this.exited=undefined;this.cache=undefined;this.nav++;this.stamp=0;
      }
      this.last=leaf;this.lastPath=leaf.view.file.path;
    }else if(leaf&&leaf.view.getViewType()!==VIEW_TYPE&&leaf.getRoot()===this.app.workspace.rootSplit){
      this.last=undefined;this.lastPath='';this.mark=undefined;this.exited=undefined;this.cache=undefined;
    }
    this.schedule(35);
  }
  private snapshot():Snapshot|null{
    const view=this.target(),path=view?.file?.path;
    if(!view||!path)return null;
    const source=textOf(view);
    if(this.cache?.path===path&&this.cache.view===view&&this.cache.source===source)return this.cache;
    const note=hasMarker(source)?parseNote(source):{cards:[],groups:[],issues:[]};
    return this.cache={path,view,source,note};
  }
  private valid(s:Snapshot){
    if(this.stopped||this.target()!==s.view||s.view.file?.path!==s.path||textOf(s.view)!==s.source){
      notice('文档或编辑窗口已经改变，原操作已取消。');return false
    }
    return true;
  }
  private editable(s:Snapshot,run:(next:Snapshot)=>void){
    if(!this.valid(s))return;
    if(s.view.getMode()!=='preview'){run(s);return}
    const leaf=s.view.leaf,state=leaf.getViewState();
    void leaf.setViewState({...state,state:{...state.state,mode:'source',source:false}}).then(()=>{
      const next=this.snapshot();
      if(!next||next.path!==s.path||next.view.leaf!==leaf||next.source!==s.source||next.view.getMode()!=='source'){
        notice('未能安全切换到编辑视图，请切换后重试。');return;
      }
      run(next);
    }).catch(report);
  }
  private views(fn:(v:AxisView)=>void){
    for(const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE))if(leaf.view instanceof AxisView)fn(leaf.view);
  }
  private schedule(ms=50){
    if(this.stopped)return;
    window.clearTimeout(this.timer);
    this.timer=window.setTimeout(()=>{
      if(this.stopped)return;
      const snap=this.snapshot();
      const leaves=this.app.workspace.getLeavesOfType('markdown');
      for(const [v,nodes] of this.bar)if(!leaves.some(l=>l.view===v)){nodes.forEach(n=>n.remove());this.bar.delete(v)}
      if(snap){
        const {view,note,path}=snap;
        if(!this.bar.has(view)){
          const activate=(fn:()=>void)=>{this.app.workspace.setActiveLeaf(view.leaf,{focus:false});this.activate(view.leaf);fn()};
          const write=view.addAction('calendar-plus','日笺 · 记录今天',()=>activate(()=>this.writeToday()));
          const axis=view.addAction('list-tree','日笺 · 打开时间轴',()=>activate(()=>void this.openAxis().catch(report)));
          write.addClass('tb-write');axis.addClass('tb-show-axis');this.bar.set(view,[write,axis]);
        }
        if(note.cards.length&&!this.opened){
          this.opened=true;
          if(!this.app.workspace.getLeavesOfType(VIEW_TYPE).length)void this.openAxis(false).catch(report);
        }
        if(!note.cards.some(c=>c.id===this.ids.get(path))){
          this.ids.set(path,(note.cards.find(c=>c.date===this.date)??note.cards[0])?.id??'');
          if(this.options.mode==='focus')this.refresh(path);
        }
      }
      this.views(v=>v.render());
    },ms);
  }
  private async openAxis(reveal=true){
    const w=this.app.workspace;
    let leaf=w.getLeavesOfType(VIEW_TYPE)[0]??null;
    if(!leaf){
      const other=w.getRightLeaf(false);
      if(!other){notice('请先展开右侧栏。');return}
      leaf=other;await leaf.setViewState({type:VIEW_TYPE,active:reveal});
    }
    this.opened=true;
    if(reveal||w.rightSplit.collapsed||!this.app.workspace.getLeavesOfType(VIEW_TYPE).some(l=>l.view.containerEl.isShown()))await w.revealLeaf(leaf);
    this.views(v=>v.render());
  }
  state(){
    const s=this.snapshot();if(!s)return null;
    return {path:s.path,cards:s.note.cards,issues:s.note.issues,current:this.ids.get(s.path)??'',today:this.today(),canReturn:this.mark?.path===s.path,mode:this.options.mode};
  }
  private manual(path:string){
    if(!this.overrides.has(path))this.overrides.set(path,new Map());
    return this.overrides.get(path)!;
  }
  folded(path:string,c:Card){
    const state=this.overrides.get(path)?.get(c.id);
    if(state!==undefined)return state;
    switch(this.options.mode){
      case 'all':return true;
      case 'open':return false;
      case 'focus':return (this.ids.get(path)||c.id)!==c.id;
      default:return c.date<nearDate(this.date,1-this.options.days);
    }
  }
  private refresh(path?:string){
    for(const leaf of this.app.workspace.getLeavesOfType('markdown')){
      const v=leaf.view;
      if(!(v instanceof MarkdownView)||!v.file||path&&v.file.path!==path)continue;
      if(v.getMode()==='source')cm(v)?.dispatch({effects:refreshCards.of(null)});
    }
  }
  setMode(m:Mode){
    const s=this.snapshot();
    if(s&&s.view.getMode()==='source'){
      const ed=s.view.editor,c=atCard(s.note,ed.posToOffset(ed.getCursor()));
      if(c&&m==='focus')this.ids.set(s.path,c.id);
      if(c&&m!=='open'&&m!=='focus')ed.setCursor(ed.offsetToPos(c.start));
    }
    this.overrides.clear();this.options.mode=m;this.settingsChanged();
  }
  onViewport(path:string,id:string){
    if(this.stopped||path!==this.lastPath||Date.now()<this.stamp||this.ids.get(path)===id)return;
    if(this.options.mode==='focus')return;
    this.ids.set(path,id);this.views(v=>v.highlight(id));
  }
  private bookmark(s:Snapshot):Bookmark{
    const ed=s.view.editor,p=s.view.getMode()==='preview';
    const a=p?0:ed.posToOffset(ed.getCursor('anchor')),b=p?0:ed.posToOffset(ed.getCursor('head'));
    const c=atCard(s.note,a);
    return {view:s.view,path:s.path,id:c?.id,offset:c?a-c.bodyStart:0,a,b,
      y:p?s.view.previewMode.getScroll():ed.getScrollInfo().top,current:this.ids.get(s.path)??'',overrides:new Map(this.manual(s.path)),preview:p};
  }
  private reveal(s:Snapshot,c:Card){
    if(this.options.mode==='focus')this.manual(s.path).clear();
    this.manual(s.path).set(c.id,false);this.stamp=Date.now()+450;this.ids.set(s.path,c.id);
    this.refresh(s.path);this.views(v=>v.highlight(c.id));
  }
  private later(s:Snapshot,run:()=>void){
    const token=++this.nav;
    const win=s.view.containerEl.ownerDocument.defaultView??window;
    win.requestAnimationFrame(()=>win.requestAnimationFrame(()=>{
      if(!this.stopped&&this.nav===token&&this.target()===s.view&&s.view.file?.path===s.path&&s.source===textOf(s.view))run()
    }));
  }
  private visit(s:Snapshot,c:Card,write=false,query=''){
    if(!this.valid(s))return;
    this.exited=undefined;
    if(write)this.mark=undefined;
    else if(!this.mark)this.mark=this.bookmark(s);
    this.reveal(s,c);
    const editor=s.view.editor,preview=s.view.getMode()==='preview';
    const match=query?c.body.toLowerCase().indexOf(query.toLowerCase()):-1;
    const pos=write?c.bodyEnd:c.bodyStart+Math.max(0,match);
    const place=()=>{
      if(preview){s.view.previewMode.applyScroll(match>=0?s.source.slice(0,pos).split('\n').length-1:c.line+1);return}
      const p=editor.offsetToPos(pos),q=editor.offsetToPos(Math.min(c.bodyEnd,pos+(match>=0?query.length:0)));
      if(write){editor.setCursor(p);editor.focus()}
      else if(match>=0)editor.setSelection(p,q);
      const v=cm(s.view);
      if(v)v.dispatch({effects:EditorView.scrollIntoView(pos,{y:write||match>=0?'center':'start',yMargin:104})});
      else editor.scrollIntoView({from:p,to:q},true);
    };
    place();
    this.later(s,()=>{
      const root=s.view.containerEl;
      const hit=root.querySelector<HTMLElement>('[data-tb-id="'+c.id+'"]');
      if(hit){hit.classList.remove('tb-arrived');void hit.offsetWidth;hit.classList.add('tb-arrived')}
    });
    this.schedule(15);
  }
  go(id:string,query=''){
    const s=this.snapshot(),c=s?.note.cards.find(c=>c.id===id);
    if(!s||!c){notice('记录已变化，请重新选择。');return}
    if(s.note.issues.some(i=>i.code==='DUPLICATE_ID')){this.diagnose();return}
    this.visit(s,c,false,query);
  }
  back(){
    const mark=this.mark,s=this.snapshot();
    if(!mark||!s||mark.path!==s.path||mark.view!==s.view){notice('这篇笔记没有可返回的位置。');return}
    this.mark=undefined;this.stamp=Date.now()+450;
    this.overrides.set(s.path,mark.overrides);this.ids.set(s.path,mark.current);
    this.refresh(s.path);
    const c=s.note.cards.find(c=>c.id===mark.id);
    if(mark.id&&!c){notice('原记录已移除。');this.schedule();return}
    const ed=s.view.editor;
    const a=c?c.bodyStart+mark.offset:mark.a;
    if(s.view.getMode()==='preview'){
      s.view.previewMode.applyScroll(mark.preview?mark.y:c?.line??0);
    }else if(mark.preview){
      ed.scrollIntoView({from:{line:Math.floor(mark.y),ch:0},to:{line:Math.floor(mark.y),ch:0}});
    }else{
      ed.setSelection(ed.offsetToPos(a),ed.offsetToPos(a+mark.b-mark.a));ed.focus();
      ed.scrollTo(null,mark.y);this.later(s,()=>ed.scrollTo(null,mark.y));
    }
    this.schedule(10);
  }

  // Every plugin change uses a checked snapshot and one narrow edit. Never save an old whole file.
  private commit(s:Snapshot,source:string,allowRepair=false){
    if(!this.valid(s)||s.view.getMode()!=='source')return false;
    if(s.source===source)return true;
    const check=parseNote(source);
    if((s.note.issues.length&&!allowRepair)||(check.issues.length&&(!allowRepair||check.issues.length>=s.note.issues.length))){
      notice('写入已停止。'+(check.issues[0]?.message??'请先检查日期框。'));return false;
    }
    const op=change(s.source,source),ed=s.view.editor;
    const v=cm(s.view);if(v?.composing){notice('正在输入文字，请选字后再操作。');return false}
    if(v&&v.state.doc.toString()===s.source){
      v.dispatch({changes:op});
    }else ed.replaceRange(op.insert,ed.offsetToPos(op.from),ed.offsetToPos(op.to));
    if(ed.getValue()!==source){notice('编辑器状态发生变化，请核对原文。');return false}
    this.nav++;this.mark=undefined;this.cache={...s,note:check,source};this.schedule(15);return true;
  }
  private afterWrite(id:string){
    const snap=this.snapshot(),card=snap?.note.cards.find(c=>c.id===id);
    if(snap&&card)this.visit(snap,card,true);
  }
  exitCard(view:EditorView,id:string){
    if(!this.options.exitOnEmptyLine)return false;
    const s=this.snapshot();
    if(!s||cm(s.view)!==view||s.note.issues.length)return false;
    const c=s.note.cards.find(card=>card.id===id);
    if(!c||c.bodyEnd!==view.state.selection.main.head)return false;
    this.leaveCard(s,c);
    return true;
  }
  private leaveCard(s:Snapshot,c:Card){
    const next=lineBelow(s.source,c);
    if(!this.commit(s,next.source))return;
    const ed=s.view.editor,p=ed.offsetToPos(next.pos);
    ed.setCursor(p);ed.focus();ed.scrollIntoView({from:p,to:p});
    this.exited={view:s.view,id:c.id,pos:next.pos};
  }
  // Only an intentional exit can override automatic sorting. An arbitrary
  // blank line in a newly opened note must not choose a group for the user.
  private afterExit(s:Snapshot){
    const slot=this.exited;
    if(!slot||slot.view!==s.view||s.view.getMode()!=='source')return;
    const ed=s.view.editor,p=ed.getCursor();
    if(!ed.somethingSelected()&&ed.posToOffset(p)===slot.pos&&!ed.getLine(p.line)){
      return s.note.cards.find(c=>c.id===slot.id&&c.end+1===slot.pos);
    }
    this.exited=undefined;
  }
  writeToday(){
    this.checkDay();
    const s=this.snapshot();if(!s){notice('请先打开一篇 Markdown 笔记。');return}
    const at=this.afterExit(s)?.end;
    this.editable(s,snap=>this.insert(snap,this.date,undefined,at));
  }
  pick(here=false,position?:number){
    const s=this.snapshot();if(!s){notice('请先打开一篇 Markdown 笔记。');return}
    const at=here?(position??s.view.editor.posToOffset(s.view.editor.getCursor())):undefined;
    this.chooseDate(s,at,here?undefined:this.afterExit(s));
  }
  private chooseDate(s:Snapshot,at?:number,below?:Card){
    const anchor=below?.end??at;
    const selected=below&&below.date!=='9999-12-31'?nearDate(below.date,1):this.today();
    openCalendar(this.app,this.today(),s.note.cards,date=>{
      if(!this.valid(s))return;
      const c=s.note.cards.find(x=>x.date===date);
      if(c){this.go(c.id);return}
      this.editable(s,snap=>this.insert(snap,date,undefined,anchor));
    },below?{date:below.date,selected}:undefined);
  }
  private insert(s:Snapshot,date:string,group?:number,at?:number,entry?:Entry){
    if(!this.valid(s))return;
    if(s.note.issues.length){this.diagnose();return}
    const ed=s.view.editor;
    if(!s.note.cards.length&&at===undefined&&group===undefined&&!entry){
      const pos=ed.posToOffset(ed.getCursor());
      if(!ed.getLine(ed.getCursor().line).trim())at=pos;
      else if(s.source.trim()&&pos!==s.source.length){
        new Panel(this.app,'选择首框位置').text('当前光标在已有段落内。可在文末新建，或取消后在框外空行插入。')
          .buttons('在文末创建',()=>this.insert(s,date,0));return;
      }
    }
    const res=ensureDay(s.source,{date,id:entry?.id??newId(),ascending:this.options.ascending,
      group:s.note.groups.length?group:undefined,at,raw:entry?.raw});
    if(res.status==='blocked'){
      if(res.reason==='CHOOSE_GROUP'){
        const p=new Panel(this.app,'把 '+date+' 放在哪一段？').text('日期框之间有普通正文。仅在选中的一段里按日期插入。');
        s.note.groups.forEach((g,i)=>p.choose('第 '+(i+1)+' 段 · '+g[0].date+' 至 '+g[g.length-1].date,
          ()=>this.insert(s,date,i,undefined,entry),'第 '+(g[0].line+1)+' 行起，共 '+g.length+' 天'));
        p.open();
      }else if(res.reason==='UNSORTED_GROUP'){
        const g=s.note.groups[group??0];
        const p=new Panel(this.app,'这段的日期顺序与设置不同').text('请选择插入位置。原有内容不会重新排序。');
        p.choose('放在 '+g[0].date+' 之前',()=>this.insert(s,date,undefined,g[0].start,entry));
        for(const c of g)p.choose('放在 '+c.date+' 之后',()=>this.insert(s,date,undefined,c.end,entry));
        p.open();
      }else notice(res.reason);
      return;
    }
    if(res.status==='created'&&!this.commit(s,res.source))return;
    this.afterWrite(res.card.id);
    if(entry&&res.status==='created')notice('已恢复到笔记，回收副本保留至到期，便于撤销后重新恢复。');
  }
  action(path:string,id:string,action:Parameters<CardHost['action']>[2]){
    const s=this.snapshot();if(!s||s.path!==path){notice('请先选中这篇笔记。');return}
    const c=s.note.cards.find(c=>c.id===id);if(!c)return;
    if(s.note.issues.length){this.diagnose();return}
    if(action==='more'){this.more(id);return}
    if(action==='insert-below'){this.chooseDate(s,undefined,c);return}
    if(action==='toggle'){
      const closing=!this.folded(path,c);
      if(closing&&s.view.getMode()==='source'){
        const ed=s.view.editor,pos=ed.posToOffset(ed.getCursor());
        if(pos>=c.start&&pos<c.end)ed.setCursor(ed.offsetToPos(c.start));
      }
      if(!closing&&this.options.mode==='focus')this.manual(path).clear();
      this.manual(path).set(id,closing);this.ids.set(path,id);this.stamp=Date.now()+200;
      this.refresh(path);this.views(v=>v.highlight(id));return;
    }
    this.editable(s,snap=>{
      if(action==='edit-title'){this.editCard(snap,c);return}
      const t=new Date();
      const next=append(snap.source,c,this.options.timestamp?pad(t.getHours())+':'+pad(t.getMinutes()):'');
      if(this.commit(snap,next.source))this.afterWrite(id);
    });
  }
  more(id:string){
    const s=this.snapshot(),c=s?.note.cards.find(x=>x.id===id);
    if(!s||!c)return;
    if(s.note.issues.length){this.diagnose();return}
    const use=(fn:(snap:Snapshot)=>void)=>()=>this.editable(s,fn);
    const p=new Panel(this.app,c.date+' · '+c.title);
    p.choose('继续写作',use(snap=>this.visit(snap,c,true)))
      .choose('追加记录',use(()=>this.action(s.path,id,'append')))
      .choose('下方插入日期',()=>this.chooseDate(s,undefined,c))
      .choose('修改日期或标题',use(snap=>this.editCard(snap,c)))
      .choose('在框后继续写',use(snap=>this.leaveCard(snap,c)))
      .choose('移除边框',use(snap=>this.confirmRemove(snap,c,true)),'保留日期、标题、块引用和正文')
      .choose('删除记录…',use(snap=>this.confirmRemove(snap,c,false)),'需要再次确认')
      .choose('本机回收区',()=>void this.recovery().catch(report));
    p.open();
  }
  private confirmRemove(s:Snapshot,c:Card,keep:boolean){
    const count=Array.from(c.body.replace(/\s/gu,'')).length;
    const attachments=(c.body.match(/!\[\[|!\[[^\]]*\]\(/g)??[]).length;
    const p=new Panel(this.app,keep?'移除边框':'确认删除整条记录？')
      .text(c.date+' · '+c.title+'　'+count+' 字，'+attachments+' 个嵌入引用。不会删除附件文件。')
      .text(keep?'保留原始日期、标题、固定块标识和正文。':this.options.recycle?
        '删除后可在本机回收区恢复，保留 '+this.options.retention+' 天。':'回收区已关闭。删除后没有插件恢复副本。');
    if(keep)p.buttons('仅移除边框',()=>this.commit(s,replace(s.source,c,unwrap(c))));
    else p.buttons('删除记录',()=>void this.remove(s,c).catch(report),true,['仅移除边框',()=>this.commit(s,replace(s.source,c,unwrap(c)))]);
  }
  private async remove(s:Snapshot,c:Card){
    if(!this.valid(s))return;
    const key=newId();
    const recovery=this.options.recycle;
    if(recovery){
      try{
        await this.bin.list(this.options.retention);
        await this.bin.save({path:s.path,key,id:c.id,raw:c.raw,date:c.date,when:Date.now(),hint:c.group});
      }catch{notice('回收副本写入失败，未删除原文。');return}
    }
    // A vetoed or externally modified transaction cannot prove the frame is still on disk.
    // Retain the safety copy until expiry even if the user undoes or cancels a write.
    if(!this.commit(s,replace(s.source,c,'')))return;
    notice(recovery?'记录已移入本机回收区，可撤销。':'记录已删除，可立即撤销。');
  }
  private async recovery(){
    const s=this.snapshot();if(!s){notice('请先打开需要恢复记录的笔记。');return}
    const rows=await this.bin.list(this.options.retention);
    if(!this.valid(s))return;
    const p=new Panel(this.app,'本机回收区');
    p.text('已恢复或撤销的副本也会保留至到期。若原笔记已改名，可预览并手动复制原文。');
    if(!rows.length)p.text('没有可恢复的记录。');
    for(const e of rows)p.choose(e.date+' · '+e.path,()=>{
      const q=new Panel(this.app,'恢复 '+e.date).text('来源 · '+e.path).preview(e.raw);
      if(s.path!==e.path){q.text('请打开来源笔记后再恢复。').open();return}
      const other=s.note.cards.find(c=>c.date===e.date||c.id===e.id);
      if(other?.raw===e.raw){
        q.text('相同记录已在笔记中，无需再次恢复。').buttons('查看原记录',()=>{if(this.valid(s))this.go(other.id)});
      }else if(other){
        q.text('存在相同日期或标识。为防止覆盖，恢复将保留两份正文并使用你另选的日期和新标识。').preview(other.raw);
        q.buttons('选择其他日期',()=>openCalendar(this.app,this.date,s.note.cards,d=>{
          if(s.note.cards.some(c=>c.date===d)){notice('请另选空白日期。回收副本仍保留。');return}
          const old=parseNote(e.raw).cards[0];if(!old){notice('回收标记异常，请从预览复制原文。');return}
          const id=newId(),raw=makeRaw(d,id,old.title,old.body,old.star);
          new Panel(this.app,'保留原记录，另存到 '+d).preview(raw).buttons('恢复到该日期',()=>this.editable(s,snap=>this.insert(snap,d,undefined,undefined,{...e,id,date:d,raw})));
        }));
      }else q.buttons('恢复到原笔记',()=>this.editable(s,snap=>this.insert(snap,e.date,undefined,undefined,e)));
    },'删除于 '+new Date(e.when).toLocaleString());
    p.open();
  }
  purge(){
    new Panel(this.app,'清空本机回收区？').text('将永久移除此库在本机的所有插件回收副本。原笔记不变。')
      .buttons('永久清空',()=>void this.bin.clear().then(()=>notice('已清空本机回收区。')).catch(report),true);
  }
  private editCard(s:Snapshot,c:Card){
    if(!this.valid(s))return;
    const p=new Panel(this.app,'修改日期与标题');
    p.text('保留固定块引用。改期后旧的日期标题链接可能失效，记录保留在原位置。');
    p.fields(c.date,c.title,(d,t)=>{
      const same=s.note.cards.find(a=>a.date===d&&a.start!==c.start);
      if(same){notice('该日期已有记录，未覆盖任何内容。请另选日期。');return}
      try{
        const id=proposedId(s.source,c),next=retitle(s.source,c,t,d,id);
        const q=new Panel(this.app,'核对改动').text(c.date+' → '+d+'　'+(t.trim()||'当日记录'));
        if(id!==c.id)q.text('检测到重复的块标识。此框将使用新标识，原来的链接可能定位到另一条。');
        q.preview(next.slice(c.start,c.start+next.length-s.source.length+c.raw.length));
        q.buttons('保存更改',()=>{
          if(this.commit(s,next,true)){
            const snap=this.snapshot();
            if(snap?.note.issues.length)this.diagnose();else this.go(id);
          }
        });
      }catch(e){err(e)}
    });
  }
  diagnose(){
    const s=this.snapshot();if(!s){notice('请先打开一篇 Markdown 笔记。');return}
    const {issues,cards}=s.note;
    if(!issues.length){notice('检查完毕，识别到 '+cards.length+' 条日期记录。');return}
    const p=new Panel(this.app,'检查日期框').text('已暂停自动写入。可定位到原文，或预览明确的修复方案。');
    const shown=new Set<string>();
    for(const issue of issues){
      const line=issue.line;
      p.choose('第 '+(line+1)+' 行 · '+issue.message,()=>this.editable(s,snap=>{
        const pos={line,ch:0};snap.view.editor.setCursor(pos);snap.view.editor.scrollIntoView({from:pos,to:pos},true);snap.view.editor.focus();
      }),'定位原文');
      const fix=repairProposal(s.source,line);
      if(fix)p.choose('预览修复标识',()=>{
        new Panel(this.app,'核对两份原文').text('改动前').preview(fix.old).text('改动后').preview(fix.edited)
          .buttons('应用修复',()=>this.editable(s,snap=>this.commit(snap,fix.source,true)));
      });
      const c=cards.find(x=>x.line===line);
      if(!c)continue;
      const a=cards.find(x=>x.line<line&&(x.id===c.id||x.date===c.date));
      if(!a||shown.has(c.id+line))continue;
      shown.add(c.id+line);
      p.choose('对比两条记录',()=>this.editable(s,snap=>{
        const q=new Panel(this.app,'比较记录').text('第 '+(a.line+1)+' 行').preview(a.raw)
          .text('第 '+(c.line+1)+' 行').preview(c.raw);
        q.choose('修改第二条的日期或分配新标识',()=>this.editCard(snap,c));
        if(a.date===c.date)q.choose('预览合并到第一条',()=>{
          const merged=merge(s.source,a,c);
          const preview=parseNote(merged).cards.find(x=>x.start===a.start);
          if(!preview){notice('无法验证合并结果，保留原文。');return}
          new Panel(this.app,'核对合并结果').text('将按原文顺序合并正文，保留第一条标识。指向第二条的引用可能失效。原有框外段落留在原处。')
            .preview(preview.raw).buttons('确认合并',()=>{
              if(this.commit(snap,merged,true))notice('合并完成，可撤销。');
            });
        });q.open()
      }));
    }
    p.open();
  }
}
