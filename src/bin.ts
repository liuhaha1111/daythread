// Recovery entries stay in the app's local IndexedDB, outside of syncable plugin settings.
export interface Entry {key:string; path:string; when:number; date:string; id:string; raw:string; hint:number}
export class LocalBin {
  private pending?:Promise<IDBDatabase>;
  constructor(private scope:string){}
  // On upgrade keep deleted entries in their original, vault-scoped database.
  private async databaseName(){
    const key='daythread-recovery-v1:'+this.scope;
    const previous='timebox-recovery-v1:'+this.scope;
    if(typeof indexedDB.databases!=='function')return previous;
    const databases=await indexedDB.databases();
    return databases.some(db=>db.name===previous) && !databases.some(db=>db.name===key) ? previous : key;
  }
  private db(){
    if(!this.pending)this.pending=this.databaseName().then(key=>new Promise<IDBDatabase>((resolve,reject)=>{
      const req=indexedDB.open(key,1);
      req.onupgradeneeded=()=>req.result.createObjectStore('entries',{keyPath:'key'});
      req.onsuccess=()=>{req.result.onversionchange=()=>req.result.close();resolve(req.result)};
      req.onerror=()=>reject(new Error('无法打开本机回收区。',{cause:req.error}));
      req.onblocked=()=>reject(new Error('回收区暂时不可用。'));
    })).catch(e=>{this.pending=undefined;throw e});
    return this.pending;
  }
  private async run<T>(mode:IDBTransactionMode,task:(s:IDBObjectStore)=>IDBRequest<T>){
    const db=await this.db();
    return new Promise<T>((resolve,reject)=>{
      const tx=db.transaction('entries',mode);
      const req=task(tx.objectStore('entries'));
      tx.oncomplete=()=>resolve(req.result);
      tx.onabort=()=>reject(new Error('本机回收区写入失败。',{cause:tx.error}));
    });
  }
  save(entry:Entry){return this.run('readwrite',s=>s.add(entry))}
  clear(){return this.run('readwrite',s=>s.clear())}
  async list(days:number){
    const cutoff=Date.now()-days*86400000;
    const db=await this.db();
    return new Promise<Entry[]>((resolve,reject)=>{
      const tx=db.transaction('entries','readwrite');
      const cursor=tx.objectStore('entries').openCursor(),rows:Entry[]=[];
      cursor.onsuccess=()=>{
        const c=cursor.result;
        if(!c)return;
        const e=c.value as Entry;
        if(e.when<cutoff)c.delete();
        else rows.push(e);
        c.continue();
      };
      tx.oncomplete=()=>resolve(rows.sort((a,b)=>b.when-a.when));
      tx.onabort=()=>reject(new Error('本机回收区读取失败。',{cause:tx.error}));
    });
  }
  close(){this.pending?.then(db=>db.close(),()=>{});this.pending=undefined}
}
