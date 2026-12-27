import {parseNote,makeRaw,validDate,newId,START_MARKER,END_MARKER,TITLE_ANCHOR,type Card} from './model';

export interface Splice {from:number;to:number;insert:string}
export function change(old:string,next:string):Splice {
  let from=0, i=old.length, j=next.length;
  while(from<i && from<j && old[from]===next[from])from++;
  while(i>from&&j>from&&old[i-1]===next[j-1]){i--;j--}
  return {from,to:i,insert:next.slice(from,j)};
}
export function replace(source:string,c:Card,replacement:string){
  if(source.slice(c.start,c.end)!==c.raw)throw new Error('记录已改变，请重新打开操作。');
  return source.slice(0,c.start)+replacement+source.slice(c.end);
}
/** Focus the first empty line outside this frame, adding only a missing line break. */
export function lineBelow(source:string,c:Card){
  if(source.slice(c.start,c.end)!==c.raw)throw new Error('记录已改变，请重新打开操作。');
  const rest=source.slice(c.end);
  const nl=rest.startsWith('\r\n')?'\r\n':rest.startsWith('\n')?'\n':c.raw.includes('\r\n')?'\r\n':'\n';
  const hasLine=/^\r?\n(?:\r?\n|$)/.test(rest);
  return {source:hasLine?source:source.slice(0,c.end)+nl+rest,pos:c.end+nl.length};
}
export function append(source:string,c:Card,stamp:string){
  if(source.slice(c.start,c.end)!==c.raw)throw new Error('记录已改变，请重新打开操作。');
  const left=c.body.trim().length>0 ? '\n\n' : '';
  const text=left+(stamp?stamp+'　':'');
  const addition=text||'\n';
  return {source:source.slice(0,c.bodyEnd)+addition+source.slice(c.bodyEnd),pos:c.bodyEnd+addition.length};
}
export function unwrap(c:Card){
  // Leave the heading, title paragraph, anchor, and every original body character.
  return c.raw.slice(c.raw.indexOf('\n')+1,c.raw.lastIndexOf('\n')).replace(/\r$/,'');
}
export function retitle(source:string,c:Card,title:string,date:string,id=c.id){
  if(!validDate(date))throw new Error('日期无效。');
  title=title.trim()||'当日记录';
  if(/[\n\r]|%%|\^(?:dt|tb)-|^([#>`~]|---|\$\$)/.test(title))throw new Error('请使用单行纯文本标题。');
  return replace(source,c,makeRaw(date,id,title,c.body,c.star));
}
export function merge(source:string,a:Card,b:Card){
  if(a.date!==b.date || a.start===b.start)throw new Error('只能合并同一天的不同记录。');
  if(b.start<a.start)[a,b]=[b,a];
  const otherTitle=b.title!=='当日记录' && a.title!==b.title ? b.title+'\n\n':'';
  const body=a.body+(a.body?'\n\n':'')+otherTitle+b.body;
  // Work backwards to leave every non-card slice in its original order.
  const one=replace(source,b,'');
  return replace(one,a,makeRaw(a.date,a.id,a.title,body,a.star||b.star));
}

// Suggest only local, reversible repairs. Never infer where an unterminated block ends.
export function repairProposal(source:string,line:number){
  const rows=source.split('\n');
  if(!Number.isInteger(line)||line<0||line>=rows.length)return null;
  const field=(n:number)=>rows[n].slice(n===0&&source.startsWith('\uFEFF')?1:0).replace(/\r$/,'');
  let i=line;
  while(i>=0&&!START_MARKER.test(field(i)))i--;
  if(i<0)return null;
  const begin=START_MARKER.exec(field(i))!;
  let j=i+5;
  while(j<rows.length&&!END_MARKER.test(field(j))&&!START_MARKER.test(field(j)))j++;
  if(j>=rows.length||line>j)return null;
  const end=END_MARKER.exec(field(j));
  if(!end||begin[1]!==end[1])return null;
  const old=rows.slice(i,j+1).join('\n');
  const title=field(i+3),anchor=TITLE_ANCHOR.exec(title)?.[2];
  if(!title.trim()||title.includes('%%'))return null;
  // Only fix the odd one out. Never guess the intended target of an unrelated anchor.
  if(begin[2]===end[2]){
    if(anchor===begin[2])return null;
    if(anchor)rows[i+3]=rows[i+3].replace(/\^\S+(?=[ \t]*\r?$)/,'^'+begin[2]);
    else {
      if(/(?:^|\s)\^\S+/.test(title))return null;
      rows[i+3]=rows[i+3].replace(/[ \t]*\r?$/,' ^'+begin[2]+'$&');
    }
  }else if(anchor===begin[2])rows[j]=rows[j].replace('id='+end[2],'id='+anchor);
  else if(anchor===end[2])rows[i]=rows[i].replace('id='+begin[2],'id='+anchor);
  else return null;
  const next=rows.join('\n');
  const checked=parseNote(next);
  if(checked.issues.length||!checked.cards.some(c=>c.line===i&&c.endLine===j))return null;
  return {source:next,old,edited:rows.slice(i,j+1).join('\n')};
}
export function proposedId(source:string,c:Card){
  return parseNote(source).cards.some(x=>x!==c&&x.id===c.id&&x.start!==c.start)?newId():c.id;
}
export function nearDate(d:string,n:number) {
  const date=new Date(d+'T12:00:00Z'); date.setUTCDate(date.getUTCDate()+n);
  return date.toISOString().slice(0,10);
}
