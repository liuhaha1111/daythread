import {App, Modal, Notice, PluginSettingTab, Setting} from 'obsidian';
import type Daythread from './main';
import {validDate} from './model';

export type Mode='smart'|'open'|'focus'|'all';
export interface Options {ascending:boolean;timestamp:boolean;mode:Mode;days:number;cutoff:number;recycle:boolean;retention:number}
export const defaults:Options={ascending:false,timestamp:true,mode:'smart',days:7,cutoff:0,recycle:true,retention:30};

export class Panel extends Modal {
  root:HTMLElement;
  constructor(app:App,title:string){
    super(app);this.setTitle(title);this.root=this.contentEl;this.root.addClass('tb-dialog');
  }
  text(s:string){this.root.createEl('p',{text:s});return this}
  preview(s:string){this.root.createEl('pre',{text:s});return this}
  choose(label:string,fn:()=>void,desc?:string){
    const b=this.root.createEl('button',{cls:'tb-choice'});
    b.createEl('strong',{text:label});if(desc)b.createEl('small',{text:desc});
    b.onclick=()=>{this.close();fn()};return this;
  }
  buttons(label:string,fn:()=>void,warning=false,other?:[string,()=>void]){
    const row=this.root.createDiv('tb-buttons');
    const cancel=row.createEl('button',{text:'取消'});
    cancel.onclick=()=>this.close();
    if(other){row.createEl('button',{text:other[0]}).onclick=()=>{this.close();other[1]()}}
    const b=row.createEl('button',{text:label,cls:warning?'mod-warning':'mod-cta'});
    b.onclick=()=>{this.close();fn()};
    this.open();
    if(warning)cancel.focus();
  }
  fields(date:string,title:string,save:(d:string,t:string)=>void){
    const l=this.root.createEl('label',{text:'记录日期'}),d=l.createEl('input',{type:'date',value:date});
    const l2=this.root.createEl('label',{text:'标题'}),t=l2.createEl('input',{type:'text',value:title==='当日记录'?'':title,placeholder:'留空时使用正文摘要'});
    const row=this.root.createDiv('tb-buttons');
    row.createEl('button',{text:'取消'}).onclick=()=>this.close();
    const submit=()=>{if(!validDate(d.value)){new Notice('请选择有效日期。');return}
      this.close();save(d.value,t.value)};
    row.createEl('button',{text:'预览更改',cls:'mod-cta'}).onclick=submit;
    t.onkeydown=ev=>{if(ev.key==='Enter'&&!ev.isComposing)submit()};
    this.open();t.focus();t.select();
  }
  onClose(){this.contentEl.empty()}
}

export class OptionsTab extends PluginSettingTab {
  constructor(app:App,private host:Daythread){super(app,host)}
  display(){
    const el=this.containerEl;el.empty();const s=this.host.options;
    const redraw=()=>this.host.settingsChanged();
    new Setting(el).setName('写作与导航').setHeading();
    new Setting(el).setName('新日期排在下方').setDesc('默认最新在上。改变设置只影响后续插入，不移动现有正文。')
      .addToggle(x=>x.setValue(s.ascending).onChange(v=>{s.ascending=v;redraw()}));
    new Setting(el).setName('追加时插入时间').setDesc('仅点「追加记录」时加入当前时分。')
      .addToggle(x=>x.setValue(s.timestamp).onChange(v=>{s.timestamp=v;redraw()}));
    new Setting(el).setName('换日时间').setDesc('按本机时间计算今天，跨日不会中断当前输入。')
      .addDropdown(x=>{for(let i=0;i<24;i++)x.addOption(String(i),String(i).padStart(2,'0')+':00');
        x.setValue(String(s.cutoff)).onChange(v=>{s.cutoff=Number(v);redraw()})});
    new Setting(el).setName('折叠模式').addDropdown(x=>x.addOptions({smart:'智能折叠',open:'全部展开',focus:'专注模式',all:'全部折叠'})
      .setValue(s.mode).onChange(v=>this.host.setMode(v as Mode)));
    this.numeric('智能展开天数','含今天，未来计划默认展开。','days',3650);
    new Setting(el).setName('本机回收区').setHeading();
    new Setting(el).setName('保留从插件菜单删除的记录').setDesc('保存在本机应用数据中，不随库同步。关闭后新删除的内容不再保留，已有副本仍按期限到期。直接修改源码不经过回收区。')
      .addToggle(x=>x.setValue(s.recycle).onChange(v=>{s.recycle=v;redraw()}));
    this.numeric('保留天数','缩短期限会在下次清理时移除过期内容。','retention',3650);
    new Setting(el).setName('清空本库回收区').setDesc('如需卸载并移除删除副本，请先清空。')
      .addButton(x=>x.setButtonText('清空…').onClick(()=>this.host.purge()));
    new Setting(el).setName('开始记录').setDesc('命令面板搜索 Daythread 或「记录今天」。在普通笔记的空行创建首框，或点击左侧时间轴图标。快捷键请在 Obsidian 快捷键设置中分配。');
  }
  private numeric(name:string,desc:string,k:'days'|'retention',max:number){
    new Setting(this.containerEl).setName(name).setDesc(desc).addText(x=>{
      x.setValue(String(this.host.options[k]));x.inputEl.type='number';x.inputEl.min='1';x.inputEl.max=String(max);
      x.inputEl.onchange=()=>{const n=Number(x.getValue());
        if(Number.isInteger(n)&&n>=1&&n<=max){this.host.options[k]=n;this.host.settingsChanged()}
        else {new Notice('请输入 1 至 '+max+' 的整数。');x.setValue(String(this.host.options[k]))}
      };
    });
  }
}
