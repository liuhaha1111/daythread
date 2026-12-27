import {App, Modal, Notice, PluginSettingTab, type SettingDefinitionItem, type SettingDefinitionRender} from 'obsidian';
import type Daythread from './main';
import {validDate} from './model';

export type Mode='smart'|'open'|'focus'|'all';
export interface Options {ascending:boolean;exitOnEmptyLine:boolean;timestamp:boolean;mode:Mode;days:number;cutoff:number;recycle:boolean;retention:number}
export const defaults:Options={ascending:false,exitOnEmptyLine:true,timestamp:true,mode:'smart',days:7,cutoff:0,recycle:true,retention:30};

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
  getSettingDefinitions(): SettingDefinitionItem[] {
    const options = this.host.options;
    const toggle = (key:'ascending'|'exitOnEmptyLine'|'timestamp'|'recycle',name:string,desc:string):SettingDefinitionRender=>({
      name,desc,
      render: row => {
        row.addToggle(input=>input.setValue(options[key]).onChange(enabled=>{
          options[key]=enabled;
          this.host.settingsChanged();
        }));
      }
    });
    const days = (key:'days'|'retention',name:string,desc:string):SettingDefinitionRender=>({
      name,desc,
      render: row => {
        row.addText(field=>{
          field.setValue(String(options[key]));
          const input=field.inputEl;
          input.type='number';input.min='1';input.max='3650';
          input.onchange=()=>{
            const number=Number(field.getValue());
            if(Number.isInteger(number) && number>=1 && number<=3650) {
              options[key]=number;
              this.host.settingsChanged();
            } else {
              new Notice('请输入 1 至 3650 的整数。');
              field.setValue(String(options[key]));
            }
          };
        });
      }
    });
    return [
      {type:'group',heading:'写作与导航',items:[
        toggle('ascending','新日期排在下方','打开后，自动插入按日期从早到晚排列，例如 26 日、27 日。关闭后最新在上。已有正文不会重排。'),
        toggle('exitOnEmptyLine','末尾空行回车跳出日期框','实时预览中，在框内最后一个空行按 Enter 到框外。按 Shift+Enter 可继续在框内换行。'),
        toggle('timestamp','追加时插入时间','仅点「追加记录」时加入当前时分。'),
        {name:'换日时间',desc:'按本机时间计算今天，跨日不会中断当前输入。',render:row=>{
          row.addDropdown(menu=>{
            for(let i=0;i<24;i++)menu.addOption(String(i),String(i).padStart(2,'0')+':00');
            menu.setValue(String(options.cutoff)).onChange(value=>{
              options.cutoff=Number(value);
              this.host.settingsChanged();
            });
          });
        }},
        {name:'折叠模式',render:row=>{
          row.addDropdown(menu=>menu.addOptions({smart:'智能折叠',open:'全部展开',focus:'专注模式',all:'全部折叠'})
            .setValue(options.mode).onChange(value=>this.host.setMode(value as Mode)));
        }},
        days('days','智能展开天数','含今天，未来计划默认展开。')
      ]},
      {type:'group',heading:'本机回收区',items:[
        toggle('recycle','保留从插件菜单删除的记录','保存在本机应用数据中，不随库同步。关闭后新删除的内容不再保留，已有副本仍按期限到期。直接修改源码不经过回收区。'),
        days('retention','保留天数','缩短期限会在下次清理时移除过期内容。'),
        {name:'清空本库回收区',desc:'如需卸载并移除删除副本，请先清空。',render:row=>{
          row.addButton(button=>button.setButtonText('清空…').onClick(()=>this.host.purge()));
        }}
      ]},
      {name:'开始记录',desc:'命令面板搜索 Daythread 或「记录今天」。在普通笔记的空行创建首框，或点击左侧时间轴图标。快捷键请在 Obsidian 快捷键设置中分配。'}
    ];
  }
}
